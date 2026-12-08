/*
 * Chat RPG — игровой движок.
 *
 * Чистая логика без DOM и сети: на вход — сообщения чата и донаты,
 * на выход — вызовы out.reply / out.broadcast / out.live / out.log.
 * Время и случайность подставляются снаружи (удобно для тестов).
 *
 *   var game = ChatRPG.createGame({ config, save, out, now, random });
 *   game.onMessage({ service, userId, name, text, roles });
 *   game.onDonation({ service, name, amount, text });
 *   setInterval(game.tick, 1000);
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./content.js'));
	else
		root.ChatRPG = factory(root.ChatRPGContent);
}(typeof self !== 'undefined' ? self : this, function (C) {
	'use strict';

	var SAVE_VERSION = 1;

	var DEFAULTS = {
		tag: '⚔',                 // префикс ответов бота в чате ('' — без префикса)
		questCooldown: 90,        // сек между походами одного героя
		restCooldown: 180,        // сек между !отдых
		hitCooldown: 8,           // сек между !удар
		skillCooldown: 30,        // сек между !навык
		duelCooldown: 120,        // сек между вызовами на дуэль
		downTime: 120,            // сек «без сознания» после поражения
		bossInterval: 20,         // мин между авто-рейдами (0 — только по команде)
		bossDuration: 240,        // сек на убийство босса
		bossAttackEvery: 20,      // сек между атаками босса
		summaryEvery: 45,         // сек между сводками рейда в чат
		eventInterval: 12,        // мин между событиями-голосованиями (0 — только по команде)
		voteDuration: 60,         // сек на голосование
		voteWithoutPrefix: true,  // принимать «1», «2», «3» без «!» во время голосования
		donationDamage: 1,        // урона по боссу за единицу валюты доната
		bossOnDonation: 0,        // донат от этой суммы призывает босса (0 — выкл.)
		donationBuffMinutes: 5,   // длительность «Щедрости мецената» (донат вне рейда)
		activeMinutes: 10,        // кто писал за N минут — считается активным
		startGold: 20,
		allowLink: true,          // связывать героя с другими платформами (!привязать)
		linkCooldown: 60,         // сек между генерациями кода привязки
		linkCodeTtl: 300,         // сек жизни кода привязки
		donationCoins: 1,         // 💎 кристаллов за 1 единицу доната (0 — не начислять)
		coinShop: true,           // донат-магазин: !донатмагазин / !дкупить N
		viewerSummon: true,       // ритуал призыва босса силами чата (!зов)
		summonAnnounceEvery: 4,   // объявлять прогресс ритуала каждые N взносов (0 — только итог)
		greetNewHero: true,       // отвечать на !герой при создании героя
		summonTarget: 12,         // сколько уникальных зрителей нужно для ритуала
		summonPersonalCd: 120,    // сек между взносами !зов одного героя
		summonStaleMin: 30,       // мин без взносов — ритуал остывает и сбрасывается
		summonReward: 50,         // золото каждому участнику удачного ритуала
		summonAnnounceEvery: 4,   // объявлять прогресс ритуала каждые N взносов (0 — только итог)
		admins: '',               // доп. админы через запятую (владелец и модеры — всегда)
	};

	/* ============================================================ утилиты */
	function merge(a, b) {
		var o = {}, k;
		for (k in a) o[k] = a[k];
		if (b) for (k in b) if (b[k] !== undefined && b[k] !== null && b[k] !== '') o[k] = b[k];
		return o;
	}

	function norm(s) {
		return String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
	}

	function dict() {
		return Object.create(null);
	}

	function clamp(v, a, b) {
		return v < a ? a : v > b ? b : v;
	}

	function fmtSec(s) {
		s = Math.max(0, Math.ceil(s));
		var m = Math.floor(s / 60), r = s % 60;
		return m ? m + ':' + (r < 10 ? '0' : '') + r : r + ' с';
	}

	function plural(n, one, few, many) {
		var a = Math.abs(n) % 100, b = a % 10;
		if (a > 10 && a < 20) return many;
		if (b > 1 && b < 5) return few;
		if (b === 1) return one;
		return many;
	}

	/* ============================================================ команды */
	var ALIASES = {
		hero: ['герой', 'hero', 'старт', 'start', 'join', 'играть'],
		cls: ['класс', 'class'],
		me: ['я', 'профиль', 'стат', 'статы', 'me', 'profile', 'stats', 'инфо', 'info'],
		quest: ['поход', 'квест', 'quest', 'adventure', 'приключение', 'q'],
		rest: ['отдых', 'rest', 'спать', 'привал'],
		potion: ['зелье', 'potion', 'хилка', 'pot'],
		shop: ['магазин', 'shop', 'лавка', 'store'],
		buy: ['купить', 'buy'],
		duel: ['дуэль', 'duel', 'вызов'],
		accept: ['принять', 'accept'],
		decline: ['отказ', 'decline', 'отказаться'],
		top: ['топ', 'top', 'лидеры', 'leaders'],
		achs: ['ачивки', 'ач', 'achievements'],
		hit: ['удар', 'атака', 'бей', 'бить', 'hit', 'attack', 'a'],
		skill: ['навык', 'скилл', 'skill', 'умение', 'ульт', 'ult'],
		boss: ['босс', 'boss'],
		help: ['rpg', 'рпг', 'помощь', 'команды', 'help', 'игра'],
		raid: ['рейд', 'raid'],
		event: ['событие', 'event'],
		link: ['привязать', 'link', 'связать'],
		unlink: ['отвязать', 'unlink', 'разъединить'],
		summon: ['зов', 'summon', 'зовём', 'ритуал'],
		dshop: ['донатмагазин', 'дмагазин', 'dshop', 'донат-магазин'],
		dbuy: ['дкупить', 'dbuy', 'купитьдонат'],
	};
	var CMD = dict();
	Object.keys(ALIASES).forEach(function (k) {
		ALIASES[k].forEach(function (a) { CMD[norm(a)] = k; });
	});

	var CLASS_BY_ALIAS = dict();
	C.classOrder.forEach(function (id) {
		C.classes[id].aliases.forEach(function (a) { CLASS_BY_ALIAS[norm(a)] = id; });
	});

	var ADMIN_ROLES = ['owner', 'broadcaster', 'moderator', 'admin', 'streamer', 'editor'];

	/* ============================================================ игра */
	function createGame(opts) {
		opts = opts || {};
		var cfg = merge(DEFAULTS, opts.config);
		var now = opts.now || function () { return Date.now(); };
		var rnd = opts.random || Math.random;
		var out = opts.out || {};

		var t0 = now();
		var S = {
			heroes: dict(),
			stats: { bosses: 0, quests: 0, duels: 0, events: 0 },
			buffs: [],
			boss: null,
			vote: null,
			duels: dict(),         // ключ вызванного -> { from, stake, expires }
			links: dict(),         // аккаунт 'Service:userId' -> ключ героя другой платформы
			linkCodes: dict(),     // код привязки -> { key, raw, expires } (не сохраняется)
			ritual: { count: 0, who: [], lastAt: 0 },  // ритуал призыва босса чатом
			pendingCoins: dict(),  // 💎 донатов от неизвестных героев: norm(ник) -> сумма
			season: { week: 1, endAt: t0 + seasonEndMs(), pts: dict() }, // 🏆 недельный лидерборд
			feed: [],
			lastEvents: [],
			paused: false,
			nextBossAt: t0 + cfg.bossInterval * 60000,
			nextEventAt: t0 + Math.max(1, cfg.eventInterval) * 60000 / 2,
			dirty: false,
			lastSave: t0,
		};

		if (opts.save) load(opts.save);

		/* ---------------- случайность */
		function rint(a, b) {
			return a + Math.floor(rnd() * (b - a + 1));
		}
		function pick(arr) {
			return arr[Math.floor(rnd() * arr.length) % arr.length];
		}
		function rrange(r) {
			return Array.isArray(r) ? rint(r[0], r[1]) : (r || 0);
		}

		/* ---------------- вывод */
		function tagged(text) {
			return cfg.tag ? cfg.tag + ' ' + text : text;
		}
		function reply(ctx, text) {
			if (out.reply) out.reply(ctx.service, tagged('@' + ctx.name + ' ' + text));
		}
		function say(service, text) {
			if (out.reply) out.reply(service, tagged(text));
		}
		function broadcast(text) {
			if (out.broadcast) out.broadcast(tagged(text));
		}
		function live(title, message) {
			if (out.live) out.live(title, message);
		}
		function log(kind, text) {
			var e = { kind: kind, text: text, ts: now() };
			S.feed.unshift(e);
			if (S.feed.length > 40) S.feed.length = 40;
			if (out.log) out.log(e);
			changed();
		}
		// событие для всплывашек оверлея (крупные моменты)
		function eventEmit(type, title, text) {
			if (out.event) out.event({ type: type, title: title, text: text, ts: now() });
		}
		function changed() {
			S.dirty = true;
			if (out.changed) out.changed();
		}

		/* ---------------- баффы */
		function buffMul(field) {
			var m = 1, t = now();
			S.buffs.forEach(function (b) {
				if (b.until > t && b[field]) m *= b[field];
			});
			return m;
		}
		function buffDesc(b) {
			var parts = [];
			if (b.xpMul) parts.push('+' + Math.round((b.xpMul - 1) * 100) + '% опыта');
			if (b.goldMul) parts.push('+' + Math.round((b.goldMul - 1) * 100) + '% золота');
			if (b.dmgMul) parts.push('+' + Math.round((b.dmgMul - 1) * 100) + '% урона');
			if (b.shopMul) parts.push('−' + Math.round((1 - b.shopMul) * 100) + '% к ценам');
			return parts.join(', ');
		}
		function addBuff(src) {
			var t = now(), until = t + (src.minutes || 5) * 60000;
			for (var i = 0; i < S.buffs.length; i++) {
				if (S.buffs[i].name === src.name) {
					S.buffs[i].until = Math.max(S.buffs[i].until, until);
					changed();
					return S.buffs[i];
				}
			}
			var b = { name: src.name, until: until };
			['xpMul', 'goldMul', 'dmgMul', 'shopMul'].forEach(function (f) { if (src[f]) b[f] = src[f]; });
			S.buffs.push(b);
			changed();
			return b;
		}

		/* ---------------- герои */
		function rawKeyOf(ctx) {
			return (ctx.service || 'Chat') + ':' + norm(ctx.userId || ctx.name);
		}
		function keyOf(ctx) {
			var k = rawKeyOf(ctx);
			// привязка: аккаунт другой платформы играет тем же героем
			return (S.links[k] && S.heroes[S.links[k]]) ? S.links[k] : k;
		}
		function cls(h) {
			return C.classes[h.cls] || C.classes.warrior;
		}
		function maxHp(h) {
			return cls(h).hp + 12 * (h.level - 1) + 10 * h.armor;
		}
		function atk(h) {
			return cls(h).atk + 2 * (h.level - 1) + 4 * h.weapon;
		}
		function def(h) {
			return cls(h).def + (h.level - 1) + 3 * h.armor;
		}
		function xpNeed(level) {
			return 20 + 30 * level;
		}
		function newHero(ctx, clsId) {
			var h = {
				key: keyOf(ctx), name: ctx.name, service: ctx.service, cls: clsId,
				level: 1, xp: 0, hp: 0, gold: cfg.startGold, potions: 1, weapon: 0, armor: 0,
				kills: 0, quests: 0, duelsWon: 0, bossDamage: 0, bossKills: 0, coins: 0,
				created: now(), lastSeen: now(), downUntil: 0, cd: {}, cdw: {}, xpBuffUntil: 0, xpBuffMul: 1,
			};
			h.hp = maxHp(h);
			S.heroes[h.key] = h;
			changed();
			return h;
		}
		function heroOf(ctx) {
			var h = S.heroes[keyOf(ctx)];
			if (h) {
				h.lastSeen = now();
				// ник обновляется только со своего ключа: связанная платформа не переименовывает чужого героя
				if (ctx.name && h.name !== ctx.name && rawKeyOf(ctx) === h.key) h.name = ctx.name;
				checkRevive(h);
			}
			return h;
		}
		// герой есть — вернуть; нет — создать (воин по умолчанию) и вернуть пометку
		function ensureHero(ctx) {
			var h = heroOf(ctx);
			if (h) return { hero: claimPending(ctx, h), note: '' };
			h = newHero(ctx, 'warrior');
			log('hero', '🆕 ' + h.name + ' вступает в игру (' + cls(h).name + ')');
			return { hero: claimPending(ctx, h), note: ' (создан герой: ' + cls(h).icon + ' ' + cls(h).name + '; сменить — !класс маг/лучник/жрец)' };
		}

		/* ---------------- донат-кристаллы 💎 */
		function creditCoins(hero, name, amount) {
			var coins = Math.round(amount * cfg.donationCoins);
			if (!(coins > 0)) return 0;
			if (hero) {
				hero.coins = (hero.coins || 0) + coins;
				changed();
			} else {
				// донат от ника без героя — ждём его в чате
				S.pendingCoins[norm(name)] = (S.pendingCoins[norm(name)] || 0) + coins;
				changed();
			}
			return coins;
		}
		function claimPending(ctx, h) {
			var n = norm(ctx.name), p = S.pendingCoins[n];
			if (p > 0 && h) {
				delete S.pendingCoins[n];
				h.coins = (h.coins || 0) + p;
				changed();
			}
			return h;
		}
		function findHeroByName(name, preferService) {
			var n = norm(String(name || '').replace(/^@/, '')), best = null;
			if (!n) return null;
			for (var k in S.heroes) {
				var h = S.heroes[k];
				if (norm(h.name) === n) {
					if (h.service === preferService) return h;
					if (!best || h.lastSeen > best.lastSeen) best = h;
				}
			}
			return best;
		}
		function isDown(h) {
			return h.hp <= 0;
		}
		function knockOut(h) {
			h.hp = 0;
			h.downUntil = now() + cfg.downTime * 1000;
		}
		function checkRevive(h) {
			if (h.hp <= 0 && h.downUntil && now() >= h.downUntil) {
				h.hp = Math.ceil(maxHp(h) * 0.3);
				h.downUntil = 0;
			}
		}
		function addXp(h, amount) {
			var mul = amount > 0 ? buffMul('xpMul') : 1;
			// личный бафф из донат-магазина («Мудрость наставника»)
			if (amount > 0 && h.xpBuffUntil > now()) mul *= h.xpBuffMul || 1;
			amount = Math.round(amount * mul);
			h.xp = Math.max(0, h.xp + amount);
			var ups = 0;
			while (h.xp >= xpNeed(h.level)) {
				h.xp -= xpNeed(h.level);
				h.level++;
				ups++;
			}
			if (ups) {
				h.hp = maxHp(h);
				h.downUntil = 0;
				log('level', '🎉 ' + h.name + ' достиг ' + h.level + '-го уровня!');
				eventEmit('level', '🎉 ' + h.name, 'Достиг ' + h.level + '-го уровня!');
				if (h.level % 5 === 0)
					live(h.name + ' — ' + h.level + ' уровень!', cls(h).icon + ' ' + cls(h).name + ' растёт в силе');
			}
			if (ups) achCheck(h); // 🌟 Легенда чата и т.п.
			return { amount: amount, ups: ups };
		}
		function addGold(h, amount) {
			if (amount > 0) amount = Math.round(amount * buffMul('goldMul'));
			var before = h.gold;
			h.gold = Math.max(0, h.gold + amount);
			if (h.gold !== before) achCheck(h); // 🤑 Золотая гора
			return h.gold - before;
		}

		/* ---------------- 🏆 сезоны: недельный лидерборд (v1.8) ---------------- */
		function seasonEndMs() { // до ближайшего понедельника 00:00 (7 дней минимум)
			var dow = new Date(now()).getDay();
			return (((8 - dow) % 7) || 7) * 86400000;
		}
		function seasonPts(key, pts) {
			if (!S.season || !key || !(pts > 0)) return;
			S.season.pts[key] = (S.season.pts[key] || 0) + Math.round(pts);
		}
		function seasonTick(t) { // неделя кончилась → подиум, награды, новая неделя
			if (!S.season || S.season.endAt > t) return;
			var rows = Object.keys(S.season.pts).map(function (k) {
				return { key: k, pts: S.season.pts[k], h: S.heroes[k] };
			}).filter(function (r) { return r.pts > 0; })
				.sort(function (a, b) { return b.pts - a.pts; })
				.slice(0, 3);
			var medals = ['🥇', '🥈', '🥉'], rewards = [500, 300, 150];
			var lines = rows.map(function (r, i) {
				if (r.h) addGold(r.h, rewards[i]); // 🏆 награда сезона
				return medals[i] + ' ' + (r.h ? r.h.name : r.key) + ' — ' + r.pts + ' очк.';
			});
			if (rows.length) {
				broadcast('🏆 Сезон ' + S.season.week + ' завершён! ' + lines.join(' · ') +
					'. Награда: 500/300/150 💰 — новый сезон начался!');
				eventEmit('season', '🏆 Сезон завершён!', rows.length ? (rows[0].h ? rows[0].h.name : rows[0].key) + ' — чемпион недели' : '');
				log('season', '🏆 Сезон ' + S.season.week + ': ' + lines.join(', '));
			}
			S.season.week++;
			S.season.endAt = t + seasonEndMs();
			S.season.pts = dict();
			changed();
		}

		/* ---------------- ачивки героев (v1.8) ---------------- */
		function grantAch(h, id) {
			h.ach = h.ach || {};
			if (h.ach[id]) return;
			var def = null;
			C.achievements.forEach(function (a) { if (a.id === id) def = a; });
			if (!def) return;
			h.ach[id] = now();
			broadcast('🏅 ' + h.name + ' получает ачивку ' + def.icon + ' «' + def.name + '»! (' + def.desc + ')');
			log('ach', '🏅 ' + h.name + ' — ' + def.icon + ' ' + def.name);
			eventEmit('ach', def.icon + ' Новая ачивка!', h.name + ' — ' + def.name);
		}
		function achCheck(h) {
			if (!h) return;
			C.achievements.forEach(function (a) {
				if (h.ach && h.ach[a.id]) return;
				var ok = false;
				if (a.id === 'raider') ok = h.bossKills >= 10;
				else if (a.id === 'rich') ok = h.gold >= 5000;
				else if (a.id === 'legend') ok = h.level >= 25;
				else if (a.id === 'duelist') ok = h.duelsWon >= 5;
				if (ok) grantAch(h, a.id);
			});
		}
		function bar(cur, max, len) {
			// ▰▰▰▱▱ 32/50 — визуальная шкала для чата (видна и без оверлея)
			len = len || 10;
			cur = Math.max(0, Math.min(cur || 0, max));
			var fill = Math.round(cur / Math.max(1, max) * len);
			if (cur > 0 && fill === 0) fill = 1; // герой жив — хотя бы сегмент
			var s = '';
			for (var i = 0; i < len; i++) s += i < fill ? '▰' : '▱';
			return s + ' ' + Math.round(cur) + '/' + Math.round(max);
		}
		function hpStr(h) {
			return '❤ ' + bar(Math.max(0, h.hp), maxHp(h));
		}
		function levelNote(h, r) {
			return r.ups ? ' 🎉 Уровень ' + h.level + '!' : '';
		}

		/* ---------------- кулдауны */
		// осталось секунд; 0 — можно
		function cdLeft(h, key, sec) {
			var t = h.cd[key] || 0;
			return Math.max(0, (t + sec * 1000 - now()) / 1000);
		}
		function startCd(h, key) {
			h.cd[key] = now();
		}
		// предупреждать о кулдауне только один раз за период
		function warnOnce(h, key) {
			if (h.cdw[key] === h.cd[key]) return false;
			h.cdw[key] = h.cd[key];
			return true;
		}
		function downWarn(ctx, h) {
			if (h.cdw.down !== h.downUntil) {
				h.cdw.down = h.downUntil;
				reply(ctx, '💤 без сознания ещё ' + fmtSec((h.downUntil - now()) / 1000) + '. Поднимут !зелье или !отдых');
			}
		}

		/* ================================================= обработчики */
		var H = {};

		H.help = function (ctx) {
			var h = heroOf(ctx) || { cd: {}, cdw: {} };
			if (cdLeft(h, 'help', 60) > 0 && h.key) return;
			if (h.key) startCd(h, 'help');
			reply(ctx, 'Chat RPG: !герой [воин/маг/лучник/жрец] · !поход · !я · !отдых · !зелье · !магазин · ' +
				'!купить · !дуэль ник [ставка] · !топ · в рейде: !удар, !навык · в событиях: !1 !2 !3' +
				(cfg.viewerSummon ? ' · зови босса: !зов' : '') +
				(cfg.coinShop ? ' · донаты: !донатмагазин' : '') +
				(cfg.allowLink ? ' · один герой везде: !привязать' : ''));
		};

		H.hero = function (ctx, args) {
			var want = CLASS_BY_ALIAS[norm(args[0])];
			var h = heroOf(ctx);
			if (h) {
				if (want && want !== h.cls) return H.cls(ctx, args);
				return H.me(ctx);
			}
			var id = want || pick(C.classOrder);
			h = newHero(ctx, id);
			var c = cls(h);
			log('hero', '🆕 ' + h.name + ' — новый герой: ' + c.icon + ' ' + c.name);
			eventEmit('hero', '🆕 ' + h.name, 'Новый герой: ' + c.icon + ' ' + c.name);
			if (!cfg.greetNewHero) return;
			reply(ctx, 'рождён герой ' + c.icon + ' ' + c.name + ' ' + h.name + '! ' + hpStr(h) + ', ⚔ ' + atk(h) +
				', навык — ' + c.skill.name + '. Дальше: !поход, !я, !магазин' +
				(want ? '' : ' (класс выпал случайно, сменить — !класс маг)'));
		};

		/* ---------------- привязка героя к другой платформе */
		var CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
		function betterHero(a, b) {
			if (!a) return b;
			if (!b) return a;
			if (b.level !== a.level) return b.level > a.level ? b : a;
			if (b.xp !== a.xp) return b.xp > a.xp ? b : a;
			return b.gold > a.gold ? b : a;
		}

		H.link = function (ctx, args) {
			if (!cfg.allowLink) return reply(ctx, 'привязка героев выключена стримером');
			var raw = rawKeyOf(ctx);
			if (!args.length) {
				var already = !!(S.links[raw] && S.heroes[S.links[raw]]);
				var h = heroOf(ctx);
				if (!h) return reply(ctx, 'сначала создай героя: !герой');
				if (cdLeft(h, 'link', cfg.linkCooldown) > 0) {
					if (warnOnce(h, 'link')) reply(ctx, 'код привязки уже выдан — ищи его выше или подожди ' + fmtSec(cdLeft(h, 'link', cfg.linkCooldown)));
					return;
				}
				var code = '';
				for (var i = 0; i < 4; i++) code += CODE_ABC[rint(0, CODE_ABC.length - 1)];
				S.linkCodes[code] = { key: h.key, raw: raw, expires: now() + cfg.linkCodeTtl * 1000 };
				startCd(h, 'link');
				changed();
				return reply(ctx, (already ? 'этот аккаунт уже играет общим героем — код для ещё одной платформы: ' : 'код привязки: ') +
					code + ' — напиши !привязать ' + code +
					' в чате другой платформы (действует ' + fmtSec(cfg.linkCodeTtl) + ')');
			}
			var code = norm(args.join('')).toUpperCase();
			var c = S.linkCodes[code];
			if (!c || c.expires <= now() || !S.heroes[c.key]) {
				delete S.linkCodes[code];
				return reply(ctx, 'код не найден или истёк — сгенерируй новый: ' + ('!привязать'));
			}
			if (c.raw === raw) return reply(ctx, 'это код твоей же платформы — открой чат другой платформы и напиши код там');
			var mine = S.heroes[keyOf(ctx)];
			if (mine && mine.key === c.key) return reply(ctx, 'уже привязан ✓');
			var target = S.heroes[c.key];
			var winner = betterHero(target, mine);
			var loser = (winner === target) ? mine : target;
			if (loser) {
				winner.gold += loser.gold;
				winner.potions += loser.potions;
				winner.bossDamage = (winner.bossDamage || 0) + (loser.bossDamage || 0);
				winner.kills += loser.kills;
				winner.duelsWon += loser.duelsWon;
				delete S.heroes[loser.key];
				for (var lk in S.links) if (S.links[lk] === loser.key) S.links[lk] = winner.key;
			}
			S.links[raw] = winner.key;
			S.links[c.raw] = winner.key;
			delete S.linkCodes[code];
			changed();
			log('buff', '🔗 ' + ctx.name + ' связал платформы — герой «' + winner.name + '» теперь один');
			reply(ctx, '✅ Привязано! Теперь у тебя один герой «' + winner.name + '» (ур. ' + winner.level + ')' +
				(loser ? ' — золото и зелья перенесены' : '') + '. Отвязать: ' + ('!отвязать'));
		};

		H.unlink = function (ctx) {
			if (!cfg.allowLink) return reply(ctx, 'привязка героев выключена стримером');
			var raw = rawKeyOf(ctx);
			if (!S.links[raw]) return reply(ctx, 'этот аккаунт ни к чему не привязан');
			var heroName = (S.heroes[S.links[raw]] || {}).name || '';
			delete S.links[raw];
			changed();
			reply(ctx, 'привязка снята' + (heroName ? ' — герой «' + heroName + '» остался на других платформах. ' : '. ') +
				'Здесь можно создать своего: ' + ('!герой'));
		};

		/* ---------------- ритуал призыва босса чатом */
		function ritualJoin(ctx, h) {
			if (!cfg.viewerSummon) return reply(ctx, 'ритуал призыва выключен стримером');
			if (S.boss) return reply(ctx, 'босс уже здесь — бей !удар!');
			if (S.vote) return reply(ctx, 'сначала голосование — !1 !2 !3, потом зовите босса');
			if (S.ritual.who.indexOf(h.key) >= 0) return; // тихо: вклад уже учтён, прогресс виден в оверлее
			if (cdLeft(h, 'summon', cfg.summonPersonalCd) > 0) {
				if (warnOnce(h, 'summon')) reply(ctx, 'ты уже ворожил — следующий взнос через ' + fmtSec(cdLeft(h, 'summon', cfg.summonPersonalCd)));
				return;
			}
			var t = now();
			if (S.ritual.count > 0 && t - S.ritual.lastAt > cfg.summonStaleMin * 60000) {
				S.ritual.count = 0;
				S.ritual.who = [];
				log('buff', '🔥 Ритуал остыл и сброшен');
			}
			S.ritual.who.push(h.key);
			S.ritual.count = S.ritual.who.length;
			startCd(h, 'summon');
			S.ritual.lastAt = t;
			changed();
			if (S.ritual.count >= cfg.summonTarget) {
				var names = S.ritual.who.slice(0, 5).map(function (k) { return (S.heroes[k] || {}).name || '?'; }).join(', ');
				var extra = S.ritual.count > 5 ? ' и ещё ' + (S.ritual.count - 5) : '';
				var reward = cfg.summonReward;
				S.ritual.who.forEach(function (k) { var p = S.heroes[k]; if (p) p.gold += reward; });
				S.ritual = { count: 0, who: [], lastAt: 0 };
				changed();
				log('boss', '🔥 Босса призвали ритуалом чата');
				broadcast('🔥 РИТУАЛ ЗАВЕРШЁН! Босса позвали: ' + names + extra + ' — каждому участнику +' + reward + ' 💰');
				eventEmit('ritual', '🔥 Ритуал завершён!', 'Чат собрал шкалу — босс на подходе!');
				spawnBoss(null, 'ритуал чата');
				return;
			}
			// тихий режим: первый взнос объявляет старт, дальше прогресс только каждые N взносов
			if (S.ritual.count === 1) {
				broadcast('🔥 Чат начал ритуал призыва босса! Все вместе: !зов ' + bar(S.ritual.count, cfg.summonTarget));
				eventEmit('ritual_start', '🔥 Ритуал начался!', ctx.name + ' сделал первый взнос — !зов');
			} else if (cfg.summonAnnounceEvery > 0 && S.ritual.count % cfg.summonAnnounceEvery === 0) {
				broadcast('🔥 Ритуал призыва: ' + bar(S.ritual.count, cfg.summonTarget) + ' — зови чат: !зов');
				eventEmit('ritual_progress', '🔥 Ритуал ' + S.ritual.count + '/' + cfg.summonTarget, 'Чат зовёт босса');
			}
		}
		H.summon = function (ctx) {
			var e = ensureHero(ctx), h = e.hero;
			ritualJoin(ctx, h);
		};

		/* ---------------- донат-магазин (!донатмагазин / !дкупить N [класс]) */
		H.dshop = function (ctx) {
			if (!cfg.coinShop) return reply(ctx, 'донат-магазин выключен стримером');
			var h = heroOf(ctx);
			var menu = C.coinShop.map(function (it, i) { return (i + 1) + it.icon + it.price; }).join(' ');
			reply(ctx, '💎 Донат-магазин (кристаллы начисляются за донаты' +
				(cfg.donationCoins > 0 ? ', 1 единица = ' + cfg.donationCoins + ' 💎' : '') + '): ' + menu +
				'. Покупка: !дкупить N' + (h ? ' · у тебя ' + (h.coins || 0) + ' 💎' : ''));
		};

		H.dbuy = function (ctx, args) {
			if (!cfg.coinShop) return reply(ctx, 'донат-магазин выключен стримером');
			var e = ensureHero(ctx), h = e.hero;
			var n = Number(args[0]);
			var it = C.coinShop[n - 1];
			if (!it) return H.dshop(ctx);
			if ((h.coins || 0) < it.price) {
				return reply(ctx, it.icon + ' «' + it.name + '» стоит ' + it.price + ' 💎, у тебя ' + (h.coins || 0) +
					' 💎. Кристаллы начисляются за донаты автоматически.');
			}
			if (it.id === 'boss' && (S.boss || S.vote)) {
				return reply(ctx, 'босса звать некуда — сейчас ' + (S.boss ? 'уже идёт рейд' : 'голосование') + '. Попробуй позже');
			}
			h.coins -= it.price;
			var done;
			switch (it.id) {
				case 'heal':
					h.hp = maxHp(h);
					h.downUntil = 0;
					done = hpStr(h);
					break;
				case 'potion':
					h.potions += 1;
					done = 'в сумке зелий: ' + h.potions;
					break;
				case 'gold':
					h.gold += 300;
					done = '💰 ' + h.gold;
					break;
				case 'class': {
					var want = CLASS_BY_ALIAS[norm(args[1])];
					if (!want) {
						h.coins += it.price; // возврат — не потратили
						return reply(ctx, 'укажи класс: !дкупить 4 маг/лучник/жрец (воин — ' + C.classes.warrior.icon + ')');
					}
					h.cls = want;
					h.hp = Math.min(maxHp(h), Math.max(h.hp, 1));
					done = 'теперь ты ' + cls(h).icon + ' ' + cls(h).name;
					break;
				}
				case 'xpboost':
					h.xpBuffUntil = now() + 30 * 60000;
					h.xpBuffMul = 1.5;
					done = '+50% опыта на 30 минут';
					break;
				case 'gear': {
					var weaponFirst = rnd() < 0.5 || h.armor >= C.armors.length - 1;
					if (weaponFirst && h.weapon < C.weapons.length - 1) h.weapon++;
					else if (h.armor < C.armors.length - 1) h.armor++;
					else if (h.weapon < C.weapons.length - 1) h.weapon++;
					else {
						h.coins += it.price; // всё уже легендарное
						return reply(ctx, 'снаряжение уже максимального уровня, ' + it.icon + ' возвращены в счёт (' + h.coins + ' 💎)');
					}
					h.hp = Math.min(maxHp(h), Math.max(h.hp, 1));
					done = '⚔ ' + C.weapons[h.weapon] + ' · 🛡 ' + C.armors[h.armor];
					break;
				}
				case 'level':
					h.level += 1;
					h.hp = maxHp(h);
					h.downUntil = 0;
					log('level', '🎖 ' + h.name + ' купил ' + h.level + '-й уровень!');
					done = 'ур. ' + h.level;
					break;
				case 'boss':
					log('boss', '🐉 ' + h.name + ' призвал босса за донат-кристаллы');
					broadcast('🐉 ' + h.name + ' призвал рейд-босса силой донат-кристаллов!');
					spawnBoss(null, 'призван ' + h.name + ' (донат-магазин)');
					break;
			}
			changed();
			eventEmit('shop', '🛒 ' + it.icon + ' ' + h.name, '«' + it.name + '» за ' + it.price + ' 💎');
			reply(ctx, '🛒 ' + it.icon + ' «' + it.name + '» куплено: ' + (done || 'готово') + ' · осталось ' + h.coins + ' 💎');
		};

		H.cls = function (ctx, args) {
			var want = CLASS_BY_ALIAS[norm(args[0])];
			var e = ensureHero(ctx), h = e.hero;
			if (!want) {
				reply(ctx, 'классы: ' + C.classOrder.map(function (id) {
					var c = C.classes[id];
					return c.icon + ' ' + c.aliases[0] + ' (' + c.skill.desc + ')';
				}).join(' · ') + '. Пример: !класс маг');
				return;
			}
			if (want === h.cls) {
				reply(ctx, 'ты уже ' + cls(h).name.toLowerCase() + e.note);
				return;
			}
			var price = h.level <= 2 ? 0 : 30;
			if (h.gold < price) {
				reply(ctx, 'смена класса стоит ' + price + ' 💰, у тебя ' + h.gold);
				return;
			}
			var ratio = h.hp / maxHp(h);
			h.gold -= price;
			h.cls = want;
			if (h.hp > 0) h.hp = Math.max(1, Math.round(maxHp(h) * ratio));
			changed();
			var c = cls(h);
			reply(ctx, 'теперь ты ' + c.icon + ' ' + c.name + '! Навык: ' + c.skill.name + ' — ' + c.skill.desc +
				(price ? ' (−' + price + ' 💰)' : ''));
		};

		H.me = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, c = cls(h);
			var s = c.icon + ' ' + c.name + ', ур. ' + h.level + ' (⭐ ' + bar(h.xp, xpNeed(h.level)) + ') · ' +
				hpStr(h) + ' · ⚔ ' + atk(h) + ' 🛡 ' + def(h) + ' · 💰 ' + h.gold + ' · 🧪 ' + h.potions + ' · 💎 ' + (h.coins || 0) + ' · ' +
				C.weapons[h.weapon] + ' / ' + C.armors[h.armor];
			if (isDown(h)) s += ' · 💤 без сознания (' + fmtSec((h.downUntil - now()) / 1000) + ')';
			reply(ctx, s + e.note);
		};

		H.quest = function (ctx) {
			var e = ensureHero(ctx), h = e.hero;
			if (isDown(h)) return downWarn(ctx, h);
			var left = cdLeft(h, 'quest', cfg.questCooldown);
			if (left > 0) {
				if (warnOnce(h, 'quest')) reply(ctx, 'герой ещё отдыхает после похода: ' + fmtSec(left));
				return;
			}
			startCd(h, 'quest');
			h.quests++;
			S.stats.quests++;
			var where = pick(C.locations), mh = maxHp(h), r, gold, text;

			if (rnd() < 0.25) {
				// мирная находка
				var f = pick(C.finds), bits = [];
				if (f.gold) { gold = addGold(h, rrange(f.gold)); bits.push('+' + gold + ' 💰'); }
				if (f.xp) { r = addXp(h, rrange(f.xp)); bits.push('+' + r.amount + ' XP'); }
				if (f.heal) h.hp = mh;
				if (f.potion) { h.potions += f.potion; bits.push('+🧪'); }
				if (f.hurt) {
					h.hp = Math.max(1, h.hp - Math.round(mh * f.hurt));
					bits.push('−' + Math.round(f.hurt * 100) + '% HP');
				}
				text = where + ' ' + f.text + '. ' + (bits.length ? bits.join(', ') + ' · ' : '') + hpStr(h) + (r ? levelNote(h, r) : '');
				log('quest', '🧭 ' + h.name + ' ' + where + ' ' + f.text);
				reply(ctx, text + e.note);
				changed();
				return;
			}

			var tier = clamp(Math.floor((h.level - 1) / 3) + rint(-1, 1), 0, C.monsters.length - 1);
			var mLevel = Math.max(1, h.level + rint(-1, 2));
			var monster = pick(C.monsters[tier]);
			var heroScore = atk(h) + def(h) + 5 * (h.hp / mh);
			var monsterScore = 13 + (mLevel - 1) * 3 + tier * 2;
			var p = clamp(0.55 + (heroScore - monsterScore) * 0.03, 0.15, 0.93);
			var head = where + ': ' + monster + ' (ур. ' + mLevel + ') — ';

			if (rnd() < p) {
				var crit = rnd() < cls(h).crit;
				var xp = 10 + mLevel * 4 + tier * 3 + rint(0, 5);
				if (crit) xp = Math.round(xp * 1.5);
				r = addXp(h, xp);
				gold = addGold(h, 5 + mLevel * 2 + rint(0, 8));
				if (!r.ups) h.hp = Math.max(1, h.hp - Math.max(0, Math.round(mh * (0.05 + rnd() * 0.2)) - def(h)));
				var drop = rnd() < 0.15;
				if (drop) h.potions++;
				h.kills++;
				text = head + (crit ? 'критический удар! ' : '') + pick(C.winLines) + ' +' + r.amount + ' XP, +' + gold + ' 💰' +
					(drop ? ', +🧪' : '') + ' · ' + hpStr(h) + levelNote(h, r);
				log('quest', '⚔ ' + h.name + ' победил: ' + monster);
			} else {
				var loss = Math.round(mh * (0.35 + rnd() * 0.25));
				h.hp -= loss;
				r = addXp(h, 3 + mLevel);
				if (h.hp <= 0) {
					knockOut(h);
					text = head + pick(C.loseLines) + ' Герой без сознания на ' + fmtSec(cfg.downTime) + ' (+' + r.amount + ' XP за опыт). !зелье поднимет сразу';
				} else {
					text = head + pick(C.loseLines) + ' −' + loss + ' HP, +' + r.amount + ' XP · ' + hpStr(h);
				}
				log('quest', '💥 ' + h.name + ' проиграл: ' + monster);
			}
			reply(ctx, text + e.note);
			changed();
		};

		H.rest = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, mh = maxHp(h);
			var left = cdLeft(h, 'rest', cfg.restCooldown);
			if (left > 0) {
				if (warnOnce(h, 'rest')) reply(ctx, 'костёр ещё не разгорелся: ' + fmtSec(left));
				return;
			}
			if (h.hp >= mh) {
				reply(ctx, 'герой полон сил, отдых не нужен · ' + hpStr(h) + e.note);
				return;
			}
			startCd(h, 'rest');
			h.hp = Math.min(mh, Math.max(h.hp, 0) + Math.round(mh * 0.6));
			h.downUntil = 0;
			changed();
			reply(ctx, '🔥 привал у костра: ' + hpStr(h) + e.note);
		};

		H.potion = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, mh = maxHp(h);
			if (h.potions <= 0) {
				reply(ctx, 'зелий нет. Купить — !купить зелье (' + price(C.potionPrice) + ' 💰)' + e.note);
				return;
			}
			if (h.hp >= mh) {
				reply(ctx, 'здоровье и так полное · ' + hpStr(h));
				return;
			}
			h.potions--;
			h.hp = mh;
			h.downUntil = 0;
			changed();
			log('info', '🧪 ' + h.name + ' выпил зелье');
			reply(ctx, '🧪 глоток — и как новенький! ' + hpStr(h) + ' · зелий: ' + h.potions);
		};

		function price(base) {
			return Math.max(1, Math.round(base * buffMul('shopMul')));
		}

		H.shop = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, parts = ['🧪 зелье — ' + price(C.potionPrice) + ' 💰'];
			if (h.weapon < C.weapons.length - 1)
				parts.push('⚔ оружие: ' + C.weapons[h.weapon + 1] + ' — ' + price(C.weaponPrice[h.weapon + 1]) + ' 💰');
			if (h.armor < C.armors.length - 1)
				parts.push('🛡 броня: ' + C.armors[h.armor + 1] + ' — ' + price(C.armorPrice[h.armor + 1]) + ' 💰');
			reply(ctx, 'лавка: ' + parts.join(' · ') + ' · у тебя ' + h.gold + ' 💰. Купить: !купить зелье / оружие / броню' + e.note);
		};

		H.buy = function (ctx, args) {
			var what = norm(args[0]), e = ensureHero(ctx), h = e.hero, cost;
			var kind = /^(зел|pot|хил)/.test(what) ? 'potion'
				: /^(оруж|меч|wea|клин)/.test(what) ? 'weapon'
				: /^(брон|доспе|arm|лат)/.test(what) ? 'armor' : '';
			if (!kind) return H.shop(ctx);
			if (kind === 'potion') {
				cost = price(C.potionPrice);
				var n = clamp(parseInt(args[1], 10) || 1, 1, 10);
				if (h.gold < cost * n) n = Math.floor(h.gold / cost);
				if (n < 1) return reply(ctx, 'зелье стоит ' + cost + ' 💰, у тебя ' + h.gold);
				h.gold -= cost * n;
				h.potions += n;
				changed();
				return reply(ctx, 'куплено зелий: ' + n + ' (−' + cost * n + ' 💰). Всего 🧪 ' + h.potions + ' · 💰 ' + h.gold);
			}
			var lvl = kind === 'weapon' ? h.weapon : h.armor;
			var names = kind === 'weapon' ? C.weapons : C.armors;
			if (lvl >= names.length - 1) return reply(ctx, 'у тебя уже лучшее: ' + names[lvl]);
			cost = price((kind === 'weapon' ? C.weaponPrice : C.armorPrice)[lvl + 1]);
			if (h.gold < cost) return reply(ctx, names[lvl + 1] + ' стоит ' + cost + ' 💰, у тебя ' + h.gold + '. Сходи в !поход');
			var ratio = h.hp / maxHp(h);
			h.gold -= cost;
			if (kind === 'weapon') h.weapon++; else h.armor++;
			if (h.hp > 0) h.hp = Math.max(1, Math.round(maxHp(h) * ratio));
			changed();
			log('info', '🛒 ' + h.name + ' купил: ' + names[lvl + 1]);
			reply(ctx, 'новинка — ' + names[lvl + 1] + '! ⚔ ' + atk(h) + ' 🛡 ' + def(h) + ' · ' + hpStr(h) + ' · 💰 ' + h.gold);
		};

		H.top = function (ctx) {
			var h = heroOf(ctx);
			if (h) {
				if (cdLeft(h, 'top', 30) > 0) return;
				startCd(h, 'top');
			}
			var list = topHeroes(5);
			if (!list.length) return reply(ctx, 'героев пока нет — стань первым: !герой');
			reply(ctx, '🏆 ' + list.map(function (x, i) {
				return (i + 1) + '. ' + x.name + ' ' + cls(x).icon + ' ур. ' + x.level;
			}).join(' · '));
		};

		H.achs = function (ctx) { // 🏅 личные ачивки и трофеи
			var h = heroOf(ctx);
			if (!h) return;
			var list = [];
			C.achievements.forEach(function (a) { if (h.ach && h.ach[a.id]) list.push(a.icon + ' ' + a.name); });
			reply(ctx, '🏅 ' + h.name + ': ' + (list.length ? list.join(', ') : 'ачивок пока нет — вперёд за «Первой кровью»!') +
				(h.trophies ? ' · 💎 трофеев: ' + h.trophies : ''));
		};

		/* ---------------- дуэли */
		H.duel = function (ctx, args) {
			var e = ensureHero(ctx), h = e.hero;
			if (!args[0]) return reply(ctx, 'кого вызываем? Пример: !дуэль Ник 50 (ставка необязательна)');
			if (isDown(h)) return downWarn(ctx, h);
			var target = findHeroByName(args[0], ctx.service);
			if (!target) return reply(ctx, 'героя «' + String(args[0]).replace(/^@/, '') + '» нет. Пусть сначала напишет !герой');
			if (target.key === h.key) return reply(ctx, 'с собой драться — только в зеркале 🪞');
			var left = cdLeft(h, 'duel', cfg.duelCooldown);
			if (left > 0) {
				if (warnOnce(h, 'duel')) reply(ctx, 'следующий вызов через ' + fmtSec(left));
				return;
			}
			checkRevive(target);
			if (isDown(target)) return reply(ctx, target.name + ' сейчас без сознания — нечестно');
			var stake = Math.max(0, parseInt(args[1], 10) || 0);
			if (stake > h.gold) return reply(ctx, 'ставка больше твоего золота (' + h.gold + ' 💰)');
			if (stake > target.gold) return reply(ctx, 'у ' + target.name + ' столько нет (' + target.gold + ' 💰)');
			startCd(h, 'duel');
			S.duels[target.key] = { from: h.key, stake: stake, expires: now() + 60000 };
			log('duel', '⚔ ' + h.name + ' вызывает ' + target.name + (stake ? ' (ставка ' + stake + ' 💰)' : ''));
			say(target.service, '@' + target.name + ' ' + h.name + ' (' + cls(h).icon + ' ур. ' + h.level + ') вызывает тебя на дуэль' +
				(stake ? ', ставка ' + stake + ' 💰' : '') + '! !принять или !отказ — 60 с');
			changed();
		};

		H.accept = function (ctx) {
			var h = heroOf(ctx);
			var d = h && S.duels[h.key];
			if (!d) return;
			delete S.duels[h.key];
			var a = S.heroes[d.from];
			if (!a) return;
			checkRevive(a);
			if (isDown(h) || isDown(a)) return reply(ctx, 'дуэль сорвалась: кто-то из бойцов без сознания');
			var stake = Math.min(d.stake, a.gold, h.gold);
			var wa = 0, wb = 0, rounds = [];
			while (wa < 2 && wb < 2) {
				var ra = atk(a) * (0.7 + rnd() * 0.6) + def(a) * 0.5 + (rnd() < cls(a).crit ? atk(a) : 0);
				var rb = atk(h) * (0.7 + rnd() * 0.6) + def(h) * 0.5 + (rnd() < cls(h).crit ? atk(h) : 0);
				if (ra >= rb) wa++; else wb++;
				rounds.push(ra >= rb ? 'A' : 'B');
			}
			var win = wa > wb ? a : h, lose = wa > wb ? h : a;
			var r = addXp(win, 15 + lose.level * 2);
			addXp(lose, 5);
			if (stake) {
				lose.gold -= stake;
				win.gold += stake;
			}
			win.duelsWon++;
			seasonPts(win.key, 8); // 🏆 очки сезона за дуэль
			achCheck(win); // 🤺 Мастер дуэлей
			S.stats.duels++;
			var score = Math.max(wa, wb) + ':' + Math.min(wa, wb);
			var text = '⚔ Дуэль ' + a.name + ' vs ' + h.name + ' — ' + score + ', побеждает ' + win.name + '! +' + r.amount + ' XP' +
				(stake ? ', +' + stake + ' 💰' : '') + levelNote(win, r);
			log('duel', '🏅 ' + win.name + ' победил ' + lose.name + ' в дуэли (' + score + ')');
			eventEmit('duel', '🏅 Дуэль!', win.name + ' победил ' + lose.name + ' (' + score + ')');
			say(ctx.service, text);
			if (a.service !== ctx.service) say(a.service, text);
			if (stake >= 100) live('Дуэль: ' + win.name + ' победил!', 'Выигрыш ' + stake + ' золота у ' + lose.name);
			changed();
		};

		H.decline = function (ctx) {
			var h = heroOf(ctx);
			var d = h && S.duels[h.key];
			if (!d) return;
			delete S.duels[h.key];
			var a = S.heroes[d.from];
			if (a) say(a.service, '@' + a.name + ' ' + h.name + ' отказался от дуэли 🐔');
			changed();
		};

		/* ---------------- рейд-босс */
		function activeHeroes() {
			var t = now() - cfg.activeMinutes * 60000, list = [];
			for (var k in S.heroes) if (S.heroes[k].lastSeen >= t) list.push(S.heroes[k]);
			return list;
		}

		/* ---------------- боссы из конструктора пульта ---------------- */
		var customBosses = [];
		function setCustomBosses(list) {
			if (!Array.isArray(list)) list = [];
				customBosses = list.slice(0, 30).map(function (c, i) {
					c = c && typeof c === 'object' ? c : {};
					var taunts = String(c.taunt || 'РРРААВ!').split('|').slice(0, 3).map(function (t) {
						return t.trim().slice(0, 80);
					}).filter(function (t) { return t; });
					if (!taunts.length) taunts = ['РРРААВ!'];
					return {
						id: String(c.id || 'custom-' + (i + 1)).slice(0, 40),
						name: String(c.name || 'Безымянный босс').slice(0, 40),
						icon: String(c.icon || '👹').slice(0, 8),
						hp: Math.max(50, Math.min(500000, Math.round(Number(c.hp) || 500))),
						atk: Math.max(1, Math.min(1000, Math.round(Number(c.atk) || 20))),
						intro: String(c.intro || 'вышел из тени и жаждет боя!').slice(0, 200),
						rage: String(c.rage || 'РААААВ!').slice(0, 120),
						death: String(c.death || 'Это… не конец…').slice(0, 120),
						taunts: taunts,
					aura: /^#[0-9a-fA-F]{6}$/.test(String(c.aura || '')) ? String(c.aura) : '#B967FF',
					spr: String(c.spr || '').slice(0, 30),
					weekendOnly: !!c.weekendOnly,
					custom: true,
				};
			});
			return customBosses.length;
		}
		function spawnPool() { // «боссы выходных» попадают в общий пул только в субботу и воскресенье
			var d = new Date().getDay();
			return C.bosses.concat(customBosses.filter(function (c) { return !c.weekendOnly || d === 0 || d === 6; }));
		}

		function spawnBoss(bossId, reason, forceRare) {
			if (S.boss) return false;
			S.victory = null; // прошлая карточка победы уходит
			var act = activeHeroes();
			var avg = act.length ? act.reduce(function (s, h) { return s + h.level; }, 0) / act.length : 1;
			var pool = spawnPool();
			var base = null;
			if (bossId) {
				C.bosses.forEach(function (b) { if (b.id === bossId) base = b; });
				if (!base) customBosses.forEach(function (c) { if (c.id === bossId) base = c; });
			}
			if (!base) {
				var idx = clamp(Math.floor(avg / 3) + rint(-1, 2), 0, pool.length - 1);
				base = pool[idx];
			}
			var maxHpB = Math.round(base.hp * (0.5 + 0.35 * Math.max(1, act.length)) * (1 + (avg - 1) * 0.15));
			var rare = !!forceRare || rnd() < 0.10; // ~10% спавнов — 💎 редкий: ×1.5 HP и награда
			if (rare) maxHpB = Math.round(maxHpB * 1.5);
			var t = now();
			S.boss = {
				id: base.id, name: base.name, icon: base.icon, intro: base.intro,
				rageLine: base.rage || '', deathLine: base.death || '',
				taunts: base.taunts || ['…'], aura: base.aura || '', spr: base.spr || '',
				atkHit: base.atkHit || null, rare: rare,
				hp: maxHpB, maxHp: maxHpB, atk: Math.round(base.atk * 0.7 + avg * 2),
				startedAt: t, endsAt: t + cfg.bossDuration * 1000,
				nextAttackAt: t + cfg.bossAttackEvery * 1000,
				nextSummaryAt: t + cfg.summaryEvery * 1000,
				damage: dict(), hits: [], lastHitter: '', reason: reason || '', hitsSinceSummary: 0,
			};
			broadcast((rare ? '💎 РЕДКИЙ! ' : '') + base.icon + ' РЕЙД! ' + base.name + ' ' + base.intro + (reason ? ' (' + reason + ')' : '') +
				' ❤ ' + bar(maxHpB, maxHpB) + '. Все в бой: !удар и !навык — у вас ' + fmtSec(cfg.bossDuration) + '!');
			live('Рейд-босс: ' + base.name + (rare ? ' 💎' : ''), base.intro + ' Пишите !удар');
			log('boss', (rare ? '💎 Редкий босс: ' : '') + base.icon + ' Появился босс: ' + base.name + ' (❤ ' + maxHpB + ')');
			eventEmit('boss', (rare ? '💎 ' : '') + base.icon + ' ' + base.name, 'РЕЙД! ' + (reason || base.intro) + ' · ❤ ' + maxHpB);
			changed();
			return true;
		}

		function bossDamage(key, name, dmg, label, crit) {
			var b = S.boss;
			if (!b || dmg <= 0) return;
			dmg = Math.round(dmg);
			b.hp -= dmg;
			var pctHp = Math.max(0, b.hp) / b.maxHp;
			if (b.hp > 0 && !b.raged && pctHp <= 0.25) { // ярость: босс кричит
				b.raged = true;
				b.quote = { text: b.rageLine || 'РААААВ!', ts: now() };
				log('boss', '🗯 ' + b.name + ': «' + b.quote.text + '»');
			} else if (b.hp > 0 && !b.dying && pctHp <= 0.10) { // предсмертная реплика
				b.dying = true;
				b.quote = { text: b.deathLine || 'Это… не конец…', ts: now() };
				log('boss', '🗯 ' + b.name + ': «' + b.quote.text + '»');
			}
			var rec = b.damage[key] || (b.damage[key] = { name: name, dmg: 0, heal: 0 });
			if (!rec.hits) { var hb = S.heroes[key]; if (hb) grantAch(hb, 'first_blood'); } // 🩸 первый удар
			rec.hits = (rec.hits || 0) + 1;
			rec.dmg += dmg;
			rec.name = name;
			b.hits.unshift({ name: name, dmg: dmg, label: label || '', crit: !!crit, ts: now() });
			if (b.hits.length > 8) b.hits.length = 8;
			b.lastHitter = name;
			b.hitsSinceSummary++;
			changed();
			if (b.hp <= 0) finishBoss(true);
		}

		function bossTop(n) {
			var b = S.boss, arr = [];
			if (!b) return arr;
			for (var k in b.damage) arr.push({ key: k, name: b.damage[k].name, dmg: b.damage[k].dmg, heal: b.damage[k].heal });
			arr.sort(function (x, y) { return (y.dmg + y.heal / 2) - (x.dmg + x.heal / 2); });
			return n ? arr.slice(0, n) : arr;
		}

		function needBoss(ctx) {
			if (S.boss) return true;
			var h = heroOf(ctx);
			if (h && cdLeft(h, 'noboss', 60) <= 0) {
				startCd(h, 'noboss');
				reply(ctx, 'сейчас нет босса. Следующий рейд — ' + (cfg.bossInterval ? 'через ' + fmtSec((S.nextBossAt - now()) / 1000) : 'по команде стримера') +
					'. Пока можно в !поход');
			}
			return false;
		}

		H.hit = function (ctx) {
			if (!needBoss(ctx)) return;
			var e = ensureHero(ctx), h = e.hero;
			if (isDown(h)) return downWarn(ctx, h);
			if (cdLeft(h, 'hit', cfg.hitCooldown) > 0) return; // в рейде молчим, чтобы не спамить
			startCd(h, 'hit');
			var crit = rnd() < cls(h).crit;
			var dmg = atk(h) * (0.8 + rnd() * 0.4) * (crit ? 2 : 1) * buffMul('dmgMul');
			if (e.note) reply(ctx, 'в бой!' + e.note);
			bossDamage(h.key, h.name, dmg, crit ? 'крит!' : '', crit);
		};

		H.skill = function (ctx) {
			if (!needBoss(ctx)) return;
			var e = ensureHero(ctx), h = e.hero, c = cls(h), b = S.boss;
			if (isDown(h)) return downWarn(ctx, h);
			var left = cdLeft(h, 'skill', cfg.skillCooldown);
			if (left > 0) {
				if (warnOnce(h, 'skill')) reply(ctx, c.skill.name + ' будет готов через ' + fmtSec(left));
				return;
			}
			startCd(h, 'skill');
			var m = buffMul('dmgMul'), a = atk(h);
			if (h.cls === 'warrior') {
				bossDamage(h.key, h.name, a * 2.5 * (0.9 + rnd() * 0.2) * m, c.skill.name);
			} else if (h.cls === 'mage') {
				bossDamage(h.key, h.name, a * 3.5 * (0.85 + rnd() * 0.3) * m, c.skill.name);
			} else if (h.cls === 'ranger') {
				var total = 0, crits = 0;
				for (var i = 0; i < 3; i++) {
					var cr = rnd() < c.crit + 0.2;
					if (cr) crits++;
					total += a * (0.8 + rnd() * 0.4) * (cr ? 2 : 1) * m;
				}
				bossDamage(h.key, h.name, total, c.skill.name + (crits ? ' ×' + crits + ' крит' : ''), crits > 0);
			} else {
				// жрец: лечит участников рейда и поднимает павших
				var healed = 0, raised = 0;
				for (var k in b.damage) {
					var p = S.heroes[k];
					if (!p) continue;
					var mh = maxHp(p);
					if (p.hp <= 0) { p.hp = Math.round(mh * 0.35); p.downUntil = 0; raised++; healed += p.hp; }
					else { var add = Math.min(mh - p.hp, Math.round(mh * 0.35)); p.hp += add; healed += add; }
				}
				var heal = h.hp > 0 ? Math.min(maxHp(h) - h.hp, Math.round(maxHp(h) * 0.35)) : 0;
				h.hp += heal;
				healed += heal;
				var rec = b.damage[h.key] || (b.damage[h.key] = { name: h.name, dmg: 0, heal: 0 });
				rec.heal += healed;
				log('boss', '✨ ' + h.name + ': Исцеление' + (healed || raised ? ' (+' + healed + ' HP' + (raised ? ', поднято: ' + raised : '') + ')' : ' — все целы'));
				bossDamage(h.key, h.name, a * m, c.skill.name);
			}
		};

		H.boss = function (ctx) {
			var h = heroOf(ctx);
			if (h) {
				if (cdLeft(h, 'bossinfo', 30) > 0) return;
				startCd(h, 'bossinfo');
			}
			if (!S.boss) return needBoss(ctx);
			reply(ctx, bossSummary());
		};

		function bossSummary() {
			var b = S.boss;
			var top = bossTop(3).map(function (x) { return x.name + ' ' + x.dmg; }).join(', ');
			return b.icon + ' ' + b.name + ': ❤ ' + bar(Math.max(0, b.hp), b.maxHp) + ' · осталось ' +
				fmtSec((b.endsAt - now()) / 1000) + (top ? ' · лидеры: ' + top : ' · пишите !удар');
		}

		function bossAttack() {
			var b = S.boss, list = [];
			var sp = b.atkHit || {}; // уникальная атака босса: цели, пробитие брони, глагол
			for (var k in b.damage) {
				var h = S.heroes[k];
				if (h && h.hp > 0) list.push(h);
			}
			if (!list.length) return;
			for (var i = list.length - 1; i > 0; i--) {
				var j = Math.floor(rnd() * (i + 1)) % (i + 1), t = list[i];
				list[i] = list[j];
				list[j] = t;
			}
			var hitList = list.slice(0, Math.min(sp.targets || 3, list.length)), bits = [];
			hitList.forEach(function (h) {
				var dmg = Math.max(4, Math.round(b.atk * (0.7 + rnd() * 0.6) - def(h) * (1 - (sp.pierce || 0))));
				h.hp -= dmg;
				if (h.hp <= 0) {
					knockOut(h);
					bits.push(h.name + ' 💀');
					say(h.service, '@' + h.name + ' ' + b.icon + ' босс «' + b.name + '» отправил тебя в нокаут! !зелье — вернуться в бой');
				} else {
					bits.push(h.name + ' −' + dmg);
				}
			});
			log('boss', b.icon + ' ' + pick(bossTaunts(b)) + (sp.verb ? ' — ' + sp.verb + ': ' : ' Удар по: ') + bits.join(', '));
		}

		function bossTaunts(b) {
			return b.taunts && b.taunts.length ? b.taunts : ['…'];
		}

		function finishBoss(win) {
			var b = S.boss;
			if (!b) return;
			S.boss = null;
			var all = (function () {
				var arr = [];
				for (var k in b.damage) arr.push({ key: k, name: b.damage[k].name, dmg: b.damage[k].dmg, heal: b.damage[k].heal });
				arr.sort(function (x, y) { return (y.dmg + y.heal / 2) - (x.dmg + x.heal / 2); });
				return arr;
			}());
			var t = now();
			S.nextBossAt = t + Math.max(1, cfg.bossInterval) * 60000;
			// событие — между рейдами, но не сразу после боя
			S.nextEventAt = Math.max(t + 60000, Math.min(Math.max(S.nextEventAt, t + 120000), t + (S.nextBossAt - t) / 2));

			if (win) {
				S.stats.bosses++;
				var total = all.reduce(function (s, x) { return s + x.dmg + x.heal / 2; }, 0) || 1;
				var xpPool = Math.round(b.maxHp * 0.25), goldPool = Math.round(b.maxHp * 0.15), n = 0;
				all.forEach(function (x, i) {
					var h = S.heroes[x.key];
					if (!h) return;
					var share = (x.dmg + x.heal / 2) / total;
					addXp(h, 10 + Math.max(5, Math.round(xpPool * share)));
					addGold(h, Math.max(5, Math.round(goldPool * share)) + (x.name === b.lastHitter ? 20 : 0));
					if (i === 0) h.potions++;
					h.bossDamage += x.dmg;
					h.bossKills++;
					seasonPts(x.key, Math.max(1, Math.round(x.dmg / 100)) * (b.rare ? 2 : 1) + (i === 0 ? 10 : 0)); // 🏆 очки сезона
					if (b.id === 'dragon') grantAch(h, 'dragonslayer'); // 🐉
					achCheck(h); // ⚔ Ветеран рейдов и т.п.
					n++;
				});
				if (b.rare && all[0]) { // 💎 MVP редкого рейда получает трофей
					var mvp = S.heroes[all[0].key];
					if (mvp) {
						mvp.trophies = (mvp.trophies || 0) + 1;
						broadcast('💎 ' + mvp.name + ' забирает ТРОФЕЙ редкого рейда! Всего трофеев: ' + mvp.trophies);
						log('boss', '💎 ' + mvp.name + ' получает трофей редкого босса (' + b.name + ')');
						eventEmit('trophy', '💎 Трофей рейда!', mvp.name + ' — MVP редкого босса');
					}
				}
				var medals = ['🥇', '🥈', '🥉'];
				var top = all.slice(0, 3).map(function (x, i) { return medals[i] + x.name + ' ' + x.dmg; }).join(' · ');
				broadcast('🏆 ' + b.icon + ' Победа над боссом «' + b.name + '»! ' + (top ? 'Лучшие: ' + top + '. ' : '') +
					'Добил — ' + b.lastHitter + '. Награда разделена между ' + n + ' ' + plural(n, 'героем', 'героями', 'героями') + '!');
				live('Босс побеждён: ' + b.name, all.length ? 'MVP: ' + all[0].name + ' · героев в рейде: ' + all.length : 'Победа!');
				log('boss', '🏆 Победа над боссом «' + b.name + '»! MVP: ' + (all[0] ? all[0].name : '—'));
				S.victory = { // карточка победы для оверлея: держится 10 с на клиенте
					id: b.id, name: b.name, icon: b.icon, mvp: all[0] ? all[0].name : '', ts: now(),
					top: all.slice(0, 3).map(function (x) { return { name: x.name, dmg: x.dmg, heal: x.heal }; }),
				};
				eventEmit('boss_kill', '🏆 Босс повержен!', (b.rare ? '💎 ' : '') + b.icon + ' ' + b.name + (all.length ? ' · MVP: ' + all[0].name : ''));
			} else {
				all.forEach(function (x) {
					var h = S.heroes[x.key];
					if (h) addXp(h, 10);
				});
				broadcast('⌛ ' + b.icon + ' Босс «' + b.name + '» сбежал, у него оставалось ❤ ' + bar(b.hp, b.maxHp) + '. Участники получают по 10 XP — в следующий раз!');
				log('boss', '⌛ Босс «' + b.name + '» сбежал (❤ ' + b.hp + ')');
				eventEmit('boss_leave', '⌛ ' + b.name + ' сбежал', 'Осталось ❤ ' + b.hp + ' — в следующий раз!');
			}
			changed();
		}

		/* ---------------- события с голосованием */
		function startVote(idx) {
			if (S.vote) return false;
			if (idx === undefined || idx === null || !C.events[idx]) {
				var pool = [];
				for (var i = 0; i < C.events.length; i++) if (S.lastEvents.indexOf(i) < 0) pool.push(i);
				idx = pick(pool.length ? pool : [0]);
			}
			eventEmit('vote', '📜 ' + C.events[idx].title, 'Голосование началось — !1 !2 !3');
			S.lastEvents.push(idx);
			if (S.lastEvents.length > Math.min(5, C.events.length - 1)) S.lastEvents.shift();
			var ev = C.events[idx];
			S.vote = {
				idx: idx, title: ev.title, text: ev.text,
				options: ev.options.map(function (o) { return { label: o.label, votes: 0 }; }),
				voters: dict(), endsAt: now() + cfg.voteDuration * 1000,
			};
			broadcast('📜 Событие «' + ev.title + '»: ' + ev.text + ' Голосуйте: ' +
				ev.options.map(function (o, i) { return '!' + (i + 1) + ' ' + o.label; }).join(' · ') + ' (' + fmtSec(cfg.voteDuration) + ')');
			live('Событие: ' + ev.title, ev.text);
			log('vote', '📜 Событие: ' + ev.title);
			changed();
			return true;
		}

		function castVote(ctx, n) {
			var v = S.vote;
			if (!v || n < 1 || n > v.options.length) return;
			var h = heroOf(ctx);
			if (!h) {
				h = newHero(ctx, 'warrior');
				log('hero', '🆕 ' + h.name + ' вступает в игру (голосованием)');
			}
			var prev = v.voters[h.key];
			if (prev === n - 1) return;
			if (prev !== undefined) v.options[prev].votes--;
			v.voters[h.key] = n - 1;
			v.options[n - 1].votes++;
			changed();
		}

		function applyEffect(eff, keys) {
			if (!eff) return '';
			var heroes = keys.map(function (k) { return S.heroes[k]; }).filter(Boolean);
			switch (eff.type) {
				case 'buff':
					var b = addBuff(eff.buff);
					log('buff', '✨ Эффект «' + b.name + '»: ' + buffDesc(b));
					return 'Эффект «' + b.name + '» на ' + eff.buff.minutes + ' мин: ' + buffDesc(b) + '.';
				case 'reward':
					var bits = [], xpShown = 0;
					heroes.forEach(function (h) {
						if (eff.xp) xpShown = addXp(h, eff.xp).amount;
						if (eff.gold) addGold(h, eff.gold);
						if (eff.potion) h.potions += eff.potion;
						if (eff.heal) { h.hp = Math.min(maxHp(h), Math.max(h.hp, 0) + Math.round(maxHp(h) * eff.heal)); h.downUntil = 0; }
					});
					if (eff.xp) bits.push('+' + (xpShown || eff.xp) + ' XP');
					if (eff.gold) bits.push((eff.gold > 0 ? '+' : '−') + Math.abs(eff.gold) + ' 💰');
					if (eff.potion) bits.push('+🧪');
					if (eff.heal) bits.push(eff.heal >= 1 ? 'полное исцеление' : '+' + Math.round(eff.heal * 100) + '% HP');
					return bits.length ? bits.join(', ') + ' голосовавшим.' : '';
				case 'hurt':
					heroes.forEach(function (h) {
						if (h.hp > 0) h.hp = Math.max(1, h.hp - Math.round(maxHp(h) * eff.pct));
					});
					return '−' + Math.round(eff.pct * 100) + '% HP голосовавшим.';
				case 'gamble':
					return rnd() < eff.chance ? 'Удача! ' + applyEffect(eff.win, keys) : 'Неудача! ' + applyEffect(eff.lose, keys);
				case 'boss':
					return '';
				default:
					return '';
			}
		}

		function finishVote() {
			var v = S.vote;
			if (!v) return;
			S.vote = null;
			S.stats.events++;
			S.nextEventAt = now() + Math.max(1, cfg.eventInterval) * 60000;
			var total = 0, best = [], max = -1;
			v.options.forEach(function (o, i) {
				total += o.votes;
				if (o.votes > max) { max = o.votes; best = [i]; }
				else if (o.votes === max) best.push(i);
			});
			if (!total) {
				broadcast('📜 Никто не проголосовал — событие «' + v.title + '» прошло мимо.');
				log('vote', '📜 «' + v.title + '»: без голосов');
				changed();
				return;
			}
			var win = pick(best), opt = C.events[v.idx].options[win];
			var winners = [], others = [];
			for (var k in v.voters) (v.voters[k] === win ? winners : others).push(k);
			var res = applyEffect(opt.effect, winners);
			others.forEach(function (k) { if (S.heroes[k]) addXp(S.heroes[k], 5); });
			broadcast('📜 «' + v.title + '»: выбрали «' + opt.label + '» (' + max + ' из ' + total + '). ' + opt.result + (res ? ' ' + res : ''));
			log('vote', '📜 «' + v.title + '» → ' + opt.label);
			if (opt.effect && opt.effect.type === 'boss') spawnBoss(opt.effect.bossId, 'по итогам голосования');
			changed();
		}

		/* ---------------- админ-команды */
		function isAdmin(ctx) {
			var roles = (ctx.roles || []).map(norm);
			for (var i = 0; i < ADMIN_ROLES.length; i++) if (roles.indexOf(ADMIN_ROLES[i]) >= 0) return true;
			var list = String(cfg.admins || '').split(',').map(norm).filter(Boolean);
			return list.indexOf(norm(ctx.name)) >= 0;
		}

		H.raid = function (ctx, args) {
			if (!isAdmin(ctx)) return;
			var id = null, q = norm(args.join(' '));
			if (q) C.bosses.forEach(function (b) { if (norm(b.name).indexOf(q) >= 0 || b.id === q) id = b.id; });
			if (!spawnBoss(id, 'вызвал ' + ctx.name)) reply(ctx, 'босс уже на поле боя!');
		};

		H.event = function (ctx) {
			if (!isAdmin(ctx)) return;
			if (!startVote()) reply(ctx, 'голосование уже идёт');
		};

		// !рпг пауза | старт | сброс-кулдаунов
		function adminRpg(ctx, args) {
			var a = norm(args[0]);
			if (!isAdmin(ctx) || !a) return false;
			if (/^(пауза|pause|стоп|stop)/.test(a)) {
				S.paused = true;
				changed();
				broadcast('⏸ Игра на паузе. Вернёмся скоро!');
				return true;
			}
			if (/^(старт|start|play|продолж)/.test(a)) {
				S.paused = false;
				var t = now();
				S.nextBossAt = Math.max(S.nextBossAt, t + 60000);
				S.nextEventAt = Math.max(S.nextEventAt, t + 60000);
				changed();
				broadcast('▶ Игра продолжается! Команды: !rpg');
				return true;
			}
			return false;
		}

		/* ================================================= вход */
		function onMessage(m) { // возвращает вердикт для диагностики связи (v1.8-rc3)
			if (!m || !m.text) return 'empty';
			var text = String(m.text).trim();
			var ctx = {
				service: m.service || 'Chat', userId: m.userId || '', name: String(m.name || 'Аноним').trim() || 'Аноним',
				roles: m.roles || [],
			};
			// сообщения самого бота (на всякий случай: они не начинаются с «!»)
			if (cfg.tag && text.indexOf(cfg.tag) === 0) return 'echo';

			// «1» / «2» / «3» без восклицательного знака во время голосования
			if (S.vote && !S.paused && cfg.voteWithoutPrefix && /^[1-9]$/.test(text)) {
				castVote(ctx, +text);
				return 'vote';
			}
			if (text.charAt(0) !== '!') return 'plain';
			var parts = text.slice(1).trim().split(/\s+/);
			var name = norm(parts.shift());
			if (!name) return 'empty';

			if (/^[1-9]$/.test(name)) {
				if (!S.paused) castVote(ctx, +name);
				return 'vote';
			}
			var cmd = CMD[name];
			if (!cmd) return 'not-cmd';
			if (cmd === 'help' && parts.length && adminRpg(ctx, parts)) return 'ok';
			if (S.paused) {
				if (cmd === 'help' && heroOf(ctx) && cdLeft(heroOf(ctx), 'paused', 60) <= 0) {
					startCd(heroOf(ctx), 'paused');
					reply(ctx, 'игра на паузе ⏸');
				}
				return 'paused';
			}
			try {
				H[cmd](ctx, parts);
			} catch (err) {
				if (out.error) out.error(err);
			}
			return 'ok';
		}

		function onDonation(d) {
			if (!d || S.paused) return;
			var amount = Number(d.amount);
			if (!(amount > 0)) return;
			var name = String(d.name || 'Аноним');
			var hero = findHeroByName(name);
			var coins = creditCoins(hero, name, amount);
			if (S.boss) {
				var dmg = Math.round(amount * cfg.donationDamage * buffMul('dmgMul'));
				if (dmg <= 0) return;
				var b = S.boss;
				broadcast('💸 Донат-удар от ' + name + ': −' + dmg + ' ❤ боссу «' + b.name + '»!' +
					(coins ? ' +' + coins + ' 💎' : ''));
				log('boss', '💸 ' + name + ': ' + dmg + ' урона донатом');
				bossDamage(hero ? hero.key : 'donor:' + norm(name), hero ? hero.name : name, dmg, 'донат');
				return;
			}
			if (cfg.bossOnDonation > 0 && amount >= cfg.bossOnDonation) {
				spawnBoss(null, 'призван донатом ' + name);
				return;
			}
			var buff = addBuff({ name: 'Щедрость мецената', goldMul: 1.25, minutes: cfg.donationBuffMinutes });
			if (hero) addXp(hero, Math.min(100, Math.round(amount / 5)));
			broadcast('💸 Спасибо, ' + name + '! «' + buff.name + '»: ' + buffDesc(buff) +
				' всем на ' + cfg.donationBuffMinutes + ' мин.' +
				(coins ? ' На счёт героя: +' + coins + ' 💎 (потратить: !донатмагазин)' : ''));
			log('buff', '💸 ' + name + ': «Щедрость мецената»');
			eventEmit('donation', '💸 ' + name, amount + ' на счёт героев чата' + (coins ? ' · +' + coins + ' 💎' : ''));
		}

		function tick() {
			var t = now();
			seasonTick(t); // 🏆 неделя закончилась → подиум и новая неделя
			// дуэли, которые никто не принял
			for (var k in S.duels) if (S.duels[k].expires <= t) { delete S.duels[k]; changed(); }
			// истёкшие баффы
			var before = S.buffs.length;
			S.buffs = S.buffs.filter(function (b) { return b.until > t; });
			if (S.buffs.length !== before) changed();
			// коды привязки живут недолго
			for (var ck in S.linkCodes) if (S.linkCodes[ck].expires <= t) delete S.linkCodes[ck];
			// остывший ритуал призыва сбрасывается сам
			if (S.ritual.count > 0 && t - S.ritual.lastAt > cfg.summonStaleMin * 60000) {
				S.ritual = { count: 0, who: [], lastAt: 0 };
				changed();
			}

			if (!S.paused) {
				var b = S.boss;
				if (b) {
					if (t >= b.endsAt) finishBoss(false);
					else {
						if (t >= b.nextAttackAt) {
							b.nextAttackAt = t + cfg.bossAttackEvery * 1000;
							bossAttack();
						}
						if (S.boss && t >= b.nextSummaryAt) {
							b.nextSummaryAt = t + cfg.summaryEvery * 1000;
							if (b.hitsSinceSummary > 0) broadcast(bossSummary());
							else broadcast(b.icon + ' Босс «' + b.name + '» всё ещё здесь (❤ ' + bar(b.hp, b.maxHp) + ')! Пишите !удар — осталось ' + fmtSec((b.endsAt - t) / 1000));
							b.hitsSinceSummary = 0;
						}
					}
				}
				if (S.vote && t >= S.vote.endsAt) finishVote();

				if (!S.boss && !S.vote) {
					var act = activeHeroes().length;
					if (cfg.bossInterval > 0 && t >= S.nextBossAt) {
						if (act > 0) spawnBoss(null, '');
						else S.nextBossAt = t + 60000;
					} else if (cfg.eventInterval > 0 && t >= S.nextEventAt) {
						if (act > 0) startVote();
						else S.nextEventAt = t + 60000;
					}
				}
			}

			if (S.dirty && t - S.lastSave > 10000 && out.save) {
				S.lastSave = t;
				S.dirty = false;
				out.save(serialize());
			}
		}

		/* ================================================= сохранение */
		function serialize() {
			var heroes = {};
			for (var k in S.heroes) heroes[k] = S.heroes[k];
			return JSON.stringify({
				v: SAVE_VERSION, savedAt: now(), heroes: heroes, stats: S.stats,
				buffs: S.buffs, lastEvents: S.lastEvents, links: S.links,
				ritual: { count: S.ritual.count, who: S.ritual.who.slice(), lastAt: S.ritual.lastAt },
				pendingCoins: S.pendingCoins,
				season: { week: S.season.week, endAt: S.season.endAt, pts: S.season.pts },
			});
		}

		function load(data) {
			try {
				var o = typeof data === 'string' ? JSON.parse(data) : data;
				if (!o || o.v !== SAVE_VERSION) return false;
				S.heroes = dict();
				Object.keys(o.heroes || {}).forEach(function (k) {
					var h = o.heroes[k];
					if (!h || typeof h !== 'object' || !C.classes[h.cls]) return;
					h.cd = h.cd || {};
					h.cdw = h.cdw || {};
					['level', 'xp', 'hp', 'gold', 'potions', 'weapon', 'armor'].forEach(function (f) {
						h[f] = Number(h[f]) || 0;
					});
					h.level = Math.max(1, h.level);
					h.weapon = clamp(h.weapon, 0, C.weapons.length - 1);
					h.armor = clamp(h.armor, 0, C.armors.length - 1);
					h.key = k;
					S.heroes[k] = h;
				});
				if (o.stats) for (var s in S.stats) S.stats[s] = Number(o.stats[s]) || 0;
				S.buffs = Array.isArray(o.buffs) ? o.buffs.filter(function (b) { return b && b.until > now(); }) : [];
				S.lastEvents = Array.isArray(o.lastEvents) ? o.lastEvents.filter(function (i) { return C.events[i]; }) : [];
				S.links = dict();
				Object.keys(o.links || {}).forEach(function (k) {
					if (typeof o.links[k] === 'string' && o.links[k]) S.links[k] = o.links[k];
				});
				S.linkCodes = dict();
				S.ritual = o.ritual && typeof o.ritual === 'object' && Array.isArray(o.ritual.who)
					? { count: Math.max(0, Number(o.ritual.count) || 0), who: o.ritual.who.slice(), lastAt: Number(o.ritual.lastAt) || 0 }
					: { count: 0, who: [], lastAt: 0 };
				S.pendingCoins = dict();
				Object.keys(o.pendingCoins || {}).forEach(function (k) {
					var v = Number(o.pendingCoins[k]);
					if (v > 0) S.pendingCoins[k] = Math.round(v);
				});
				if (o.season && typeof o.season === 'object') {
					S.season = {
						week: Math.max(1, Number(o.season.week) || 1),
						endAt: Number(o.season.endAt) || now() + seasonEndMs(),
						pts: dict(),
					};
					Object.keys(o.season.pts || {}).forEach(function (k) {
						var v = Number(o.season.pts[k]);
						if (v > 0) S.season.pts[k] = Math.round(v);
					});
				}
				return true;
			} catch (e) {
				return false;
			}
		}

		/* ================================================= для оверлея */
		function topHeroes(n) {
			var arr = [];
			for (var k in S.heroes) arr.push(S.heroes[k]);
			arr.sort(function (a, b) { return b.level - a.level || b.xp - a.xp || b.gold - a.gold; });
			return arr.slice(0, n);
		}

		function view() {
			var t = now(), b = S.boss, v = S.vote;
			var total = v ? v.options.reduce(function (s, o) { return s + o.votes; }, 0) : 0;
			var heroCount = Object.keys(S.heroes).length;
			return {
				paused: S.paused,
				heroCount: heroCount,
				active: activeHeroes().length,
				stats: S.stats,
				boss: b ? {
					id: b.id, name: b.name, icon: b.icon, intro: b.intro, hp: Math.max(0, b.hp), maxHp: b.maxHp,
				pct: Math.max(0, b.hp) / b.maxHp, left: Math.max(0, (b.endsAt - t) / 1000),
				top: bossTop(3), hits: b.hits.slice(0, 8), fighters: Object.keys(b.damage).length,
				quote: b.quote || null, raged: !!b.raged, aura: b.aura || '', spr: b.spr || '', rare: !!b.rare,
				} : null,
				vote: v ? {
					title: v.title, text: v.text, left: Math.max(0, (v.endsAt - t) / 1000), total: total,
					options: v.options.map(function (o, i) {
						return { n: i + 1, label: o.label, votes: o.votes, pct: total ? o.votes / total : 0 };
					}),
				} : null,
				buffs: S.buffs.filter(function (x) { return x.until > t; }).map(function (x) {
					return { name: x.name, desc: buffDesc(x), left: (x.until - t) / 1000 };
				}),
		top: topHeroes(5).map(function (h) {
				var best = null;
				C.achievements.forEach(function (a) { if (h.ach && h.ach[a.id] && (!best || a.tier > best.tier)) best = a; });
				return { name: h.name, icon: cls(h).icon, cls: cls(h).name, clsId: h.cls, level: h.level, gold: h.gold, down: h.hp <= 0,
					hp: Math.max(0, h.hp), maxHp: maxHp(h), achN: h.ach ? Object.keys(h.ach).length : 0,
					title: best ? best.name : '', trophies: h.trophies || 0 };
			}),
				feed: S.feed.slice(0, 8),
				victory: S.victory || null,
				season: (function () {
					var s = S.season, rows = [];
					Object.keys(s.pts).forEach(function (k) {
						var h = S.heroes[k];
						if (s.pts[k] > 0) rows.push({ key: k, name: h ? h.name : k, pts: s.pts[k], clsId: h ? h.cls : '', level: h ? h.level : 0, gold: h ? h.gold : 0 });
					});
					rows.sort(function (a, b) { return b.pts - a.pts; });
					return { week: s.week, left: Math.max(0, (s.endAt - t) / 1000), top: rows.slice(0, 5) };
				})(),
				ritual: cfg.viewerSummon && !b && !v && cfg.summonTarget > 0 ? {
					count: S.ritual.count,
					target: cfg.summonTarget,
					pct: cfg.summonTarget ? S.ritual.count / cfg.summonTarget : 0,
				} : null,
				nextBossIn: cfg.bossInterval > 0 && !b ? Math.max(0, (S.nextBossAt - t) / 1000) : null,
				raidEvery: cfg.bossInterval || 0,
				nextEventIn: cfg.eventInterval > 0 && !v ? Math.max(0, (S.nextEventAt - t) / 1000) : null,
			};
		}

		return {
			onMessage: onMessage,
			onDonation: onDonation,
			tick: tick,
			view: view,
			serialize: serialize,
			load: load,
			spawnBoss: spawnBoss,
			startVote: startVote,
			setCustomBosses: setCustomBosses,
			config: cfg,
			state: S,
			_internal: { maxHp: maxHp, atk: atk, def: def, xpNeed: xpNeed, keyOf: keyOf },
		};
	}

	return {
		createGame: createGame,
		DEFAULTS: DEFAULTS,
		ALIASES: ALIASES,
		content: C,
		fmtSec: fmtSec,
		version: '1.8.0-rc5',
	};
}));
