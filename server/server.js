/*
 * Chat RPG v2 — сервер-компоновщик.
 *
 * Маленькая Node-программа, которая:
 *  - держит связь с MiniChat через мост (net/bridge.js);
 *  - крутит игровой движок (engine/game.js — модульная сборка v2);
 *  - хранит героев в saves/heroes.json с ежедневными копиями (server/store.js);
 *  - отдаёт пульт (/panel) и оверлей (/overlay) по http://localhost:PORT.
 *
 * Запуск: node server/server.js [--port 8090] [--host 0.0.0.0] [--demo] [--dir saves]
 *   --demo  — имитация чата с ботами-зрителями (MiniChat не нужен).
 *
 * API: /api/state, /api/stream (SSE), /api/export, POST /api/cmd.
 */
'use strict';
var http = require('http');
var fs = require('fs');
var path = require('path');

var ROOT = path.join(__dirname, '..');
var ChatRPG = require(path.join(ROOT, 'engine', 'game.js'));
var Bridge = require(path.join(ROOT, 'net', 'bridge.js'));
var Twitch = require(path.join(ROOT, 'net', 'twitch.js'));
var VKPlay = require(path.join(ROOT, 'net', 'vkplay.js'));
var YouTube = require(path.join(ROOT, 'net', 'youtube.js'));
var Platforms = require(path.join(ROOT, 'engine', 'platforms.js'));
var U = require(path.join(ROOT, 'engine', 'util.js'));
var createStore = require('./store.js');
var DemoBridge = require('./demo.js');

var SERVER_DEFAULTS = {
	httpPort: 8090,        // порт, на котором сервер отдаёт пульт и оверлей
	httpHost: '0.0.0.0',   // адрес
	mcHost: 'localhost',   // где слушает MiniChat
	mcPort: 4848,
	sendVia: 'ws',         // 'ws' | 'rest' (POST /api MiniChat)
	botName: '',           // имя, под которым бот пишет в чат (для фильтра эха)
	platforms: {},         // «Сервис» -> { replies: true|false } — переключатели пульта
	sendInterval: 1500,    // мс между отправками бота (склейка пачки)
	maxLen: 450,           // макс. длина одного сообщения бота
	rateLimitPerMin: 10,   // ответов в минуту на платформу (0 — без лимита; сверх — дайджест)
	// оверлей: пульт собирает готовый URL для источника OBS
	overlayTheme: 'classic', // classic | pixel | neon | parchment | terminal | winter
	overlayScale: 1,       // масштаб текста (?scale=), если выключена автоподгонка
	overlayWidth: 560,     // ширина макета (?w=), если выключена автоподгонка
	overlayFit: true,      // автоподгонка под размер источника (?fit=1)
	overlaySound: true,    // звуки событий (иначе ?sound=0)
	overlayFont: 'game',   // game | pixel | arial | verdana | system (?font=)
	overlaySize: 100,      // размер текста, % (?size=1.2 → 120%)
	overlayToastSize: 100, // размер всплывашек, % (?tsize=1.3)
	overlayToastTime: 5,   // секунд до исчезновения всплывашки (?toast=8)
	overlayHide: '',       // скрытые блоки через запятую: boss,vote,ritual,buffs,top,feed,idle,count (?hide=)
	overlayParticles: '',  // частицы атмосферы: '' | snow | embers | stars
	customBosses: [],      // боссы из конструктора пульта
	// прямые платформы (без MiniChat): заполнен канал — платформа включена
	twitchChannel: '',     // канал Twitch (без #) — чтение чата анонимно
	twitchNick: '',        // ник бот-аккаунта (для ответов)
	twitchToken: '',       // OAuth-токен бот-аккаунта (chat:edit)
	vkPlayChannel: '',     // канал live.vkvideo.ru (имя из адреса)
	vkPlayToken: '',       // accessToken (localStorage «auth») для ответов
	youtubeTarget: '',     // YouTube: ID видео/канала (UC…)/@хэндл/ссылка — только чтение
	youtubeApiKey: '',     // YouTube: API-ключ (необязателен; надёжнее скрейпа)
	twitchClientId: '',    // Client ID приложения Twitch (для кнопки «Войти через Twitch»)
};

var NO_CHAT = Platforms.NO_CHAT; // единый список с мостом — дублирования больше нет

/* ================================================================== сервер */
function createServer(opts) {
	opts = opts || {};
	var log = opts.log || function () {};
	var cfgDir = path.resolve(opts.dir || path.join(ROOT, 'saves'));
	var store = createStore(cfgDir);

	var saved = store.readConfig() || {};
	var settings = U.mergeHard(SERVER_DEFAULTS, saved.server || {});
	if (process.env.PORT) settings.httpPort = Number(process.env.PORT) || settings.httpPort;
	if (opts.port) settings.httpPort = opts.port;
	if (opts.host) settings.httpHost = opts.host;

	var sseClients = [];
	var sentLog = [];     // что бот написал в чаты (последние 25) — для пульта
	var incomingLog = []; // что писали зрители (последние 30) — для пульта
	var eventLog = [];    // события для всплывашек оверлея (последние 20)
	var demoMode = !!opts.demo; // режим теста с ботами (переключается с пульта, не сохраняется)

	/* 📢 диагностика связи: сколько сообщений пришло и что с ними стало */
	var diag = { msg: 0, cmd: 0, notCmd: 0, plain: 0, echo: 0, paused: 0, vote: 0, noText: 0, donations: 0, unk: 0 };
	var diagLog = [];
	function diagPush(verdict, m) {
		diagLog.unshift({
			ts: Date.now(), verdict: verdict,
			service: m.service || '?', name: m.name || '?',
			text: String(m.text || '').slice(0, 60),
		});
		if (diagLog.length > 16) diagLog.length = 16;
	}

	function persistConfig() {
		store.writeConfig({ server: settings, game: game.config });
	}

	/* ---------------- игра */
	var game = ChatRPG.createGame({
		config: saved.game || {},
		out: {
			reply: function (s, t) { hubReply(s, t); },
			broadcast: function (t) { hubBroadcast(t); },
			live: function (title, msg) { bridge.live(title, msg); },
			log: function () {},
			changed: function () {},
			event: function (e) { eventLog.push(e); if (eventLog.length > 20) eventLog.shift(); },
			save: function (json) { store.writeSave(json); },
			error: function (e) { log('ошибка движка: ' + (e && e.message || e)); },
		},
	});
	var savedGame = store.readSave();
	if (savedGame) log('сохранение загружено: ' + cfgDir);
	game.setCustomBosses(settings.customBosses); // боссы из конструктора — в пул спавна

	function markDirty() { game.state.dirty = true; }

	/* ---------------- платформы */
	function platformReplies(service) {
		var p = settings.platforms[U.lower(service)];
		return p ? p.replies !== false : true;
	}
	function serviceAllowed(service) {
		if (!service || NO_CHAT.indexOf(U.lower(service)) >= 0) return false;
		return platformReplies(service);
	}
	function serviceInfo() {
		var seen = {};
		for (var s in bridge.services) seen[s] = bridge.services[s];
		// прямые коннекторы тоже живут — берём максимум времени обоих путей
		connectors.forEach(function (c) {
			var ts = c.services[c.service] || 0;
			if (!seen[c.service] || ts > seen[c.service]) seen[c.service] = ts;
		});
		for (var p in settings.platforms) {
			var canon = Object.keys(seen).filter(function (x) { return U.lower(x) === p; })[0];
			seen[canon || p] = seen[canon || p] || 0;
		}
		var out = {};
		for (var name in seen) {
			out[name] = {
				lastMsg: seen[name] || 0,
				recent: Date.now() - (seen[name] || 0) < 30 * 60000,
				replies: platformReplies(name),
				writable: NO_CHAT.indexOf(U.lower(name)) < 0,
			};
		}
		return out;
	}

	/* ---------------- хаб: MiniChat + прямые платформы как один конвейер
	   Ответ адресуется прямому коннектору, если платформа у него; иначе —
       в мост MiniChat. Broadcast идёт во всё живое без дублей. */
	var dupRecent = U.dict(), dupCount = 0;
	function hubReply(service, text) {
		var s = U.lower(service);
		for (var i = 0; i < connectors.length; i++) {
			if (U.lower(connectors[i].service) === s) {
				if (serviceAllowed(service)) connectors[i].reply(service, text);
				return; // прямому коннектору отдано — в MiniChat не дублируем
			}
		}
		bridge.reply(service, text);
	}
	function hubBroadcast(text) {
		var owned = {};
		connectors.forEach(function (c) { owned[U.lower(c.service)] = c; });
		var t30 = Date.now() - 30 * 60000;
		for (var s in bridge.services) { // активные платформы MiniChat
			if (bridge.services[s] < t30 || owned[U.lower(s)]) continue;
			bridge.reply(s, text);
		}
		connectors.forEach(function (c) {
			if (serviceAllowed(c.service)) c.reply(c.service, text);
		});
	}

	/* ---------------- мост */
	var bridge = null;
	function makeBridge() {
		var o = {
			host: settings.mcHost,
			port: settings.mcPort,
			sendVia: settings.sendVia,
			sendInterval: settings.sendInterval,
			maxLen: settings.maxLen,
			rateLimitPerMin: settings.rateLimitPerMin,
			onMessage: handleIncoming,
			onDiag: function (d) { // 📢 от моста: сообщение без текста — опасный признак формата
				if (d.kind === 'no-text') {
					diag.noText++;
					diagLog.unshift({
						ts: Date.now(), verdict: 'no-text',
						service: d.service, name: d.name,
						text: '⚠ без текста (поля: ' + String(d.keys || '').slice(0, 70) + ')' +
							(d.sample ? ' JSON: ' + d.sample : ''),
					});
					if (diagLog.length > 16) diagLog.length = 16;
				}
			},
			onDonation: function (d) {
				log('донат: ' + d.name + ' — ' + d.amount);
				diag.donations++;
				incomingLog.unshift({ service: d.service, name: d.name, text: '💰 ' + d.amount, ts: Date.now() });
				if (incomingLog.length > 30) incomingLog.length = 30;
				game.onDonation(d);
			},
			onStatus: function (s, info) { log('мост: ' + s + ' (' + info + ')'); },
			onSent: function (s, t) { sentLog.unshift({ service: s, text: t, ts: Date.now() }); if (sentLog.length > 25) sentLog.length = 25; },
			serviceAllowed: serviceAllowed,
		};
		if (demoMode) return new DemoBridge(o);
		if (opts.bridgeFactory) return opts.bridgeFactory(o);
		return new Bridge.MinichatBridge(o);
	}
	function startBridge() {
		bridge = makeBridge();
		log('мост запущен: ' + (demoMode ? 'ДЕМО — боты-зрители' : bridge.url));
	}

	/* ---------------- прямые платформы (без MiniChat) */
	var connectors = [];
	function makeConnectors() {
		connectors.forEach(function (c) { try { c.stop(); } catch (e) { /* ок */ } });
		connectors = [];
		var common = {
			maxLen: settings.maxLen,
			rateLimitPerMin: settings.rateLimitPerMin,
			onMessage: handleIncoming,
			onStatus: function (s, info) { log('прямая платформа: ' + s + ' (' + info + ')'); },
			onSent: function (s, t) { sentLog.unshift({ service: s, text: t, ts: Date.now() }); if (sentLog.length > 25) sentLog.length = 25; },
		};
		if (settings.twitchChannel) {
			connectors.push(new Twitch.TwitchConnector(U.merge(common, {
				channel: settings.twitchChannel, nick: settings.twitchNick, token: settings.twitchToken,
			})));
		}
		if (settings.vkPlayChannel) {
			connectors.push(new VKPlay.VKPlayConnector(U.merge(common, {
				channel: settings.vkPlayChannel, token: settings.vkPlayToken,
			})));
		}
		if (settings.youtubeTarget) {
			connectors.push(new YouTube.YouTubeConnector(U.merge(common, {
				channel: settings.youtubeTarget, apiKey: settings.youtubeApiKey,
			})));
		}
		connectors.forEach(function (c) {
			log('прямая платформа: ' + c.service + ' → ' + c.channel + (c.canWrite ? ' (ответы вкл)' : ' (только чтение)'));
		});
	}
	function makeConnectorsSafe() { try { makeConnectors(); } catch (e) { log('ошибка коннекторов: ' + (e && e.message || e)); } }

	function restartNetwork() {
		startBridge();
		makeConnectorsSafe();
	}
	startBridge();
	makeConnectorsSafe();

	function handleIncoming(m) {
		diag.msg++;
		// дедупликация: одна команда через MiniChat и прямой коннектор = одна
		if (m && m.text) {
			var dkey = U.lower(m.service) + '|' + U.lower(m.name) + '|' + m.text;
			var t = Date.now();
			if (dupRecent[dkey] && t - dupRecent[dkey] < 4000) {
				diag.dup = (diag.dup || 0) + 1;
				diagPush('dup', m);
				return 'dup';
			}
			dupRecent[dkey] = t;
			if (++dupCount % 50 === 0) for (var k in dupRecent) if (t - dupRecent[k] > 15000) delete dupRecent[k];
		}
		// эхо собственных ответов и «пустые» имена пропускаем
		if (settings.botName && U.lower(m.name) === U.lower(settings.botName)) {
			diag.echo++;
			diagPush('echo', m);
			return 'echo';
		}
		incomingLog.unshift({ service: m.service, name: m.name, text: m.text, ts: Date.now() });
		if (incomingLog.length > 30) incomingLog.length = 30;
		var v = game.onMessage(m) || 'ok';
		if (v === 'ok') diag.cmd++;
		else if (v === 'not-cmd') diag.notCmd++;
		else if (v === 'plain') diag.plain++;
		else if (v === 'paused') diag.paused++;
		else if (v === 'vote') diag.vote++;
		else if (v === 'echo') diag.echo++;
		if (String(m.service || '').toLowerCase() === 'unknown') { // MiniChat не передал платформу
			diag.unk = (diag.unk || 0) + 1;
			v = 'ok';
		}
		diagPush(v, m);
		return v;
	}

	/* ---------------- данные для пульта */
	function heroList() {
		var cls = ChatRPG.content.classes, wp = ChatRPG.content.weapons, ar = ChatRPG.content.armors;
		return Object.keys(game.state.heroes).map(function (k) {
			var h = game.state.heroes[k], c = cls[h.cls] || {};
			return {
				key: k, name: h.name, service: h.service, cls: h.cls,
				clsIcon: c.icon || '', clsName: c.name || h.cls,
				level: h.level, xp: h.xp, xpNeed: game._internal.xpNeed(h),
				hp: Math.max(0, h.hp), maxHp: game._internal.maxHp(h),
				gold: h.gold, potions: h.potions, coins: h.coins || 0,
				weapon: wp[h.weapon] || '', armor: ar[h.armor] || '',
				kills: h.kills, duelsWon: h.duelsWon, bossDamage: h.bossDamage || 0,
				down: h.hp <= 0, lastSeen: h.lastSeen,
			};
		}).sort(function (a, b) { return b.level - a.level || b.xp - a.xp || b.gold - a.gold; });
	}

	// общий статус сети: MiniChat или любой прямой коннектор
	function netStatus() {
		if (demoMode) return 'demo';
		var st = [bridge.status || 'offline'].concat(connectors.map(function (c) { return c.status; }));
		if (st.indexOf('online') >= 0) return 'online';
		if (st.indexOf('connecting') >= 0) return 'connecting';
		return 'offline';
	}

	function stateSnapshot() {
		return {
			view: game.view(),
			status: netStatus(),
			url: demoMode ? 'режим теста (боты)' : ('ws://' + settings.mcHost + ':' + settings.mcPort + '/Chat'),
			demo: demoMode,
			services: serviceInfo(),
			heroes: heroList(),
			bosses: ChatRPG.content.bosses.map(function (b) { return { id: b.id, name: b.name, icon: b.icon }; })
				.concat((settings.customBosses || []).map(function (c) { return { id: c.id, name: c.name, icon: c.icon, custom: true }; })),
			settings: { server: settings, game: game.config },
			sentLog: sentLog,
			incomingLog: incomingLog,
			diag: diag,
			diagLog: diagLog,
			events: eventLog,
			backups: store.listBackups(),
			stats: game.state.stats,
			version: ChatRPG.version,
			now: Date.now(),
		};
	}

	/* ---------------- команды пульта */
	async function cmd(body) {
		var t = body && body.type;
		switch (t) {
			case 'raid':
				game.spawnBoss(body.bossId || null, 'пульт', !!body.rare);
				return { ok: true };
			case 'event':
				game.startVote();
				return { ok: true };
			case 'demo':
				demoMode = !!body.value;
				restartNetwork();
				return { ok: true, demo: demoMode };
			case 'pause':
				game.state.paused = !!body.value;
				markDirty();
				return { ok: true };
			case 'heroEdit': {
				var h = game.state.heroes[body.key];
				if (!h) return { ok: false, error: 'герой не найден' };
				if (body.del) {
					delete game.state.heroes[body.key];
				} else {
					if (typeof body.addGold === 'number') h.gold = Math.max(0, h.gold + body.addGold);
					if (typeof body.setGold === 'number') h.gold = Math.max(0, body.setGold);
					if (typeof body.addPotions === 'number') h.potions = Math.max(0, h.potions + body.addPotions);
					if (typeof body.setHp === 'number') h.hp = Math.max(0, Math.min(game._internal.maxHp(h), body.setHp));
				}
				markDirty();
				store.writeSave(game.serialize());
				return { ok: true };
			}
			case 'announce':
				if (!body.text) return { ok: false, error: 'пустой текст' };
				bridge.broadcast(String(body.text).slice(0, 400));
				return { ok: true };
			case 'platform':
				settings.platforms[U.lower(body.service)] = { replies: !!body.replies };
				persistConfig();
				return { ok: true };
			case 'diagTest': { // 🧪 самопроверка входа: сообщение движку как будто от зрителя
				var v = handleIncoming({ service: 'minichat', userId: 'diag-test', name: 'Тест связи', text: '!рпг' });
				return { ok: true, verdict: v };
			}
			case 'oauthTwitch': { // 🔑 токен из браузера: валидируем и сохраняем (ник — сам)
				var tk = String(body.token || '').trim().replace(/^oauth:/i, '');
				if (!tk) return { ok: false, error: 'пустой токен' };
				var vr;
				try {
					vr = await (fetch('https://id.twitch.tv/oauth2/validate', {
						headers: { 'Authorization': 'OAuth ' + tk },
						signal: AbortSignal.timeout(8000),
					}).then(function (r) { return r.json(); }));
				} catch (e) {
					return { ok: false, error: 'Twitch не ответил: ' + String(e.message || e) };
				}
				if (!vr || !vr.login) return { ok: false, error: 'Twitch отклонил токен' };
				settings.twitchToken = tk;
				settings.twitchNick = vr.login; // ник бот-аккаунта — автоматически
				persistConfig();
				if (!demoMode) restartNetwork();
				log('twitch: токен сохранён, бот «' + vr.login + '»');
				return { ok: true, login: vr.login, scopes: vr.scopes || [], expiresIn: vr.expires_in || 0 };
			}
			case 'oauthVKPlay': { // 🔑 токен VKPlay из помощника (JSON из localStorage «auth» или голый токен)
				var raw = body.data;
				var token = '';
				if (raw && typeof raw === 'object') token = String(raw.accessToken || raw.access_token || '');
				else if (typeof raw === 'string') {
					var s0 = raw.trim();
					if (s0.charAt(0) === '{' || s0.charAt(0) === '"') {
						try {
							var po = JSON.parse(s0);
							if (typeof po === 'string') token = po;
							else token = String(po.accessToken || po.access_token || '');
						} catch (e) { /* не JSON — попробуем как голый токен */ }
					}
					if (!token && /^[A-Za-z0-9_-]{20,}$/.test(s0)) token = s0;
				}
				if (!token) return { ok: false, error: 'токен не найден во вставке' };
				settings.vkPlayToken = token;
				persistConfig();
				if (!demoMode) restartNetwork();
				log('vkplay: токен сохранён из помощника');
				return { ok: true };
			}
			case 'bosses': // конструктор боссов: полный список с пульта
				if (!Array.isArray(body.list)) return { ok: false, error: 'нужен массив list' };
				if (body.list.length > 30) return { ok: false, error: 'не больше 30 боссов' };
				settings.customBosses = body.list;
				game.setCustomBosses(settings.customBosses);
				persistConfig();
				return { ok: true, count: settings.customBosses.length };
			case 'settings': {
				if (body.game) for (var k in body.game) {
					if (k in ChatRPG.DEFAULTS) game.config[k] = body.game[k];
				}
				var mcChanged = ['mcHost', 'mcPort', 'sendVia', 'sendInterval', 'maxLen', 'rateLimitPerMin',
					'twitchChannel', 'twitchNick', 'twitchToken', 'vkPlayChannel', 'vkPlayToken',
					'youtubeTarget', 'youtubeApiKey'].some(function (f) {
					return body.server && body.server[f] !== undefined && String(body.server[f]) !== String(settings[f]);
				});
				if (body.server) for (var k2 in SERVER_DEFAULTS) {
					if (body.server[k2] !== undefined) settings[k2] = body.server[k2];
				}
				persistConfig();
				if (mcChanged && !demoMode) restartNetwork();
				return { ok: true };
			}
			case 'import': {
				var data = typeof body.data === 'string' ? body.data : JSON.stringify(body.data);
				if (!game.load(data)) return { ok: false, error: 'файл не подходит (требуется формат v=2)' };
				store.writeSave(game.serialize());
				return { ok: true };
			}
			case 'reset': {
				var S = game.state, k;
				for (k in S.heroes) delete S.heroes[k];
				S.stats = { bosses: 0, quests: 0, duels: 0, events: 0 };
				S.buffs.length = 0; S.feed.length = 0; S.lastEvents.length = 0;
				S.duels = {};
				markDirty();
				store.writeSave(game.serialize());
				return { ok: true };
			}
			default:
				return { ok: false, error: 'неизвестная команда: ' + t };
		}
	}

	/* ---------------- http */
	function json(res, code, obj, headers) {
		var body = JSON.stringify(obj);
		res.writeHead(code, U.mergeHard({
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
		}, headers || {}));
		res.end(body);
	}

	function readBody(req) {
		return new Promise(function (resolve, reject) {
			var chunks = [], size = 0;
			req.on('data', function (c) {
				size += c.length;
				if (size > 8 * 1024 * 1024) { reject(new Error('слишком большой запрос')); req.destroy(); return; }
				chunks.push(c);
			});
			req.on('end', function () {
				try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
				catch (e) { reject(e); }
			});
			req.on('error', reject);
		});
	}

	var MIME = {
		'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
		'.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
		'.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8',
		'.png': 'image/png', '.ico': 'image/x-icon',
	};

	function sendFile(res, p, cache) {
		fs.readFile(p, function (err, data) {
			if (err) return json(res, 404, { error: 'нет файла: ' + p });
			res.writeHead(200, {
				'Content-Type': MIME[path.extname(p)] || 'application/octet-stream',
				'Cache-Control': cache ? 'max-age=3600' : 'no-store',
			});
			res.end(data);
		});
	}

	function public_(name) { return path.join(__dirname, 'public', name); }
	function repo(name) { return path.join(ROOT, name); }

	var server = http.createServer(function (req, res) {
		var u = (req.url || '/').split('?')[0];
		Promise.resolve().then(function () {
			if (req.method === 'GET' || req.method === 'HEAD') {
				if (u === '/') { res.writeHead(302, { Location: '/panel' }); return res.end(); }
				if (u === '/panel') return sendFile(res, public_('panel.html'));
				if (u === '/overlay') return sendFile(res, public_('overlay.html'));
				// страница приёма OAuth-токена Twitch (redirect_uri приложения)
				if (u === '/oauth/twitch') return sendFile(res, public_('oauth.html'));
				if (u === '/boss') return sendFile(res, public_('boss.html'));
				if (u === '/boss.css') return sendFile(res, public_('boss.css'));
				if (u === '/boss.js') return sendFile(res, public_('boss.js'));
				if (u === '/panel.css') return sendFile(res, public_('panel.css'));
				if (u === '/panel.js') return sendFile(res, public_('panel.js'));
				if (u === '/themes.css') return sendFile(res, repo('themes.css'));
				if (u === '/overlay.css') return sendFile(res, public_('overlay.css'));
				if (u === '/overlay.js') return sendFile(res, public_('overlay.js'));
				if (u === '/fonts/fonts.css') return sendFile(res, repo('fonts/fonts.css'), true);
				if (u.slice(0, 8) === '/fonts/' && /^[.\w-]+$/.test(u.slice(8))) return sendFile(res, repo(u.slice(1)), true);
				// классическая версия для OBS без сервера — /classic
				if (u === '/classic' || u === '/index.html') return sendFile(res, repo('index.html'));
				if (/^\/docs\/[\w.-]+\.svg$/.test(u)) return sendFile(res, repo(u.slice(1)), true);
				if (/^\/sprites\/[\w-]+\.svg$/.test(u)) return sendFile(res, public_(u.slice(1)), true);
				if (u === '/style.css') return sendFile(res, repo('style.css'));
				// классическое приложение грузит модули движка напрямую
				if (/^\/engine\/[\w.-]+\.js$/.test(u)) return sendFile(res, repo(u.slice(1)), true);
				if (/^\/net\/[\w.-]+\.js$/.test(u)) return sendFile(res, repo(u.slice(1)), true);
				if (/^\/js\/[\w.-]+\.js$/.test(u)) return sendFile(res, repo(u.slice(1)));
				if (u === '/api/state') return json(res, 200, stateSnapshot());
				if (u === '/api/export') {
					return json(res, 200, { ok: true, data: JSON.parse(game.serialize()) }, {
						'Content-Disposition': 'attachment; filename="chatrpg-heroes.json"',
					});
				}
				if (u === '/api/stream') return sse(res);
				return json(res, 404, { error: 'нет такого пути' });
			}
			if (req.method === 'POST' && (u === '/api/cmd' || u === '/api/import')) {
				return readBody(req).then(async function (body) {
					var r = await (u === '/api/import' ? cmd({ type: 'import', data: body && (body.data || body) }) : cmd(body));
					json(res, r.ok === false ? 400 : 200, r);
				}).catch(function (e) { json(res, 400, { ok: false, error: String(e.message || e) }); });
			}
			return json(res, 405, { error: 'метод не поддерживается' });
		}).catch(function (e) {
			log('ошибка http: ' + (e && e.stack || e));
			try { json(res, 500, { error: String(e.message || e) }); } catch (e2) { /* ответ уже ушёл */ }
		});
	});

	function sse(res) {
		res.writeHead(200, {
			'Content-Type': 'text/event-stream; charset=utf-8',
			'Cache-Control': 'no-store',
			'Connection': 'keep-alive',
		});
		res.write('retry: 3000\n\n');
		sseClients.push(res);
		res.on('close', function () {
			var i = sseClients.indexOf(res);
			if (i >= 0) sseClients.splice(i, 1);
		});
	}

	var timers = [];
	// пульс игры: тик движка раз в секунду (рейды, атаки босса, автосохранение)
	timers.push(setInterval(function () { game.tick(); }, 1000));
	// SSE-поток состояния раз в секунду
	var ovInfo = function () {
		return {
			theme: settings.overlayTheme, font: settings.overlayFont,
			size: Math.max(0.6, Math.min(1.9, (Number(settings.overlaySize) || 100) / 100)),
			tsize: Math.max(0.6, Math.min(2, (Number(settings.overlayToastSize) || 100) / 100)),
			toast: Math.max(2, Math.min(30, Number(settings.overlayToastTime) || 5)),
			hide: settings.overlayHide || '', fit: !!settings.overlayFit,
			scale: Math.max(0.3, Math.min(3, Number(settings.overlayScale) || 1)),
			width: Math.max(260, Math.min(1100, Number(settings.overlayWidth) || 560)),
			sound: !!settings.overlaySound,
			particles: ['snow', 'embers', 'stars'].indexOf(settings.overlayParticles) >= 0 ? settings.overlayParticles : '',
		};
	};
	timers.push(setInterval(function () {
		if (bridge && bridge.setView) bridge.setView(game.view());
		if (!sseClients.length) return;
		var payload = 'data: ' + JSON.stringify({
			view: game.view(),
			status: netStatus(),
			url: demoMode ? 'режим теста (боты)' : ('ws://' + settings.mcHost + ':' + settings.mcPort + '/Chat'),
			demo: demoMode,
			services: serviceInfo(),
			events: eventLog,
			ov: ovInfo(),
		}) + '\n\n';
		sseClients = sseClients.filter(function (r) { return !r.destroyed && r.writableLength < 1e6; });
		sseClients.forEach(function (r) { try { r.write(payload); } catch (e) { /* закроется сама */ } });
	}, 1000));

	return {
		http: server,
		game: game,
		get bridge() { return bridge; },
		store: store,
		settings: settings,
		handleIncoming: handleIncoming,
		restartNetwork: restartNetwork,
		snapshot: stateSnapshot,
		cmd: cmd,
		listen: function (cb) {
			server.listen(settings.httpPort, settings.httpHost, function () {
				log('пульт:  http://localhost:' + settings.httpPort + '/panel');
				log('оверлей: http://localhost:' + settings.httpPort + '/overlay');
				if (cb) cb();
			});
		},
		close: function () {
			timers.forEach(clearInterval);
			sseClients.forEach(function (r) { try { r.end(); } catch (e) { /* ок */ } });
			try { store.writeSave(game.serialize()); } catch (e) { /* ок */ }
			if (bridge && bridge.stop) { try { bridge.stop(); } catch (e) { /* ок */ } }
			server.close();
		},
	};
}

/* ================================================================== запуск */
function parseArgs(argv) {
	var o = {};
	for (var i = 2; i < argv.length; i++) {
		var a = argv[i];
		if (a === '--demo') o.demo = true;
		else if (a === '--port' || a === '--host' || a === '--dir') o[a.slice(2)] = argv[++i];
	}
	return o;
}

if (require.main === module) {
	var args = parseArgs(process.argv);
	var ts = function () { return new Date().toLocaleTimeString('ru-RU'); };
	var app = createServer({
		port: args.port, host: args.host, dir: args.dir, demo: args.demo,
		log: function (msg) { console.log('[' + ts() + '] ' + msg); },
	});
	console.log('⚔ Chat RPG v' + ChatRPG.version + (args.demo ? ' — ДЕМО (боты-зрители)' : ''));
	app.listen();
	process.on('SIGINT', function () {
		console.log('\nСохраняю прогресс…');
		app.close();
		process.exit(0);
	});
}

module.exports = { createServer: createServer, SERVER_DEFAULTS: SERVER_DEFAULTS };
