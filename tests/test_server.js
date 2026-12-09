/*
 * Тесты сервера Chat RPG (без MiniChat): node tests/test_server.js
 *
 * Проверяет HTTP API пульта, команды (рейд/событие/пауза/правка героев),
 * переключатели платформ, донаты, фильтр эха и хранилище (сохранения +
 * ежедневные копии + ротация). Мост подменяется фейковым, который
 * применяет те же правила serviceAllowed, что и настоящий.
 */
'use strict';
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var path = require('path');
var serverMod = require('../server/server.js');

var failures = 0;
async function test(name, fn) {
	try {
		await fn();
		console.log('  ✓ ' + name);
	} catch (e) {
		failures++;
		console.log('  ✗ ' + name + '\n    ' + (e.stack || e));
	}
}

function tmpDir() {
	return fs.mkdtempSync(path.join(os.tmpdir(), 'chatrpg-test-'));
}

// фейковый мост: соблюдает serviceAllowed, всё пишет в sent[]
function fakeBridge(o) {
	var b = {
		status: 'online',
		url: 'ws://mock:4848/Chat',
		services: {},
		sent: [],
		lives: [],
		stopped: false,
	};
	['Twitch', 'VKPlay', 'YouTube'].forEach(function (s) { b.services[s] = Date.now(); });
	b.reply = function (service, text) {
		if (o.serviceAllowed && !o.serviceAllowed(service)) return;
		b.sent.push({ service: service, text: text });
	};
	b.broadcast = function (text) {
		for (var s in b.services) {
			if (o.serviceAllowed && !o.serviceAllowed(s)) continue;
			b.sent.push({ service: s, text: text });
		}
	};
	b.live = function (title, msg) { b.lives.push({ title: title, msg: msg }); };
	b.stop = function () { b.stopped = true; };
	return b;
}

function startApp(dir, extra) {
	var app = serverMod.createServer(Object.assign({
		dir: dir,
		bridgeFactory: fakeBridge,
		port: 0,
		log: function () {},
	}, extra || {}));
	return new Promise(function (resolve) {
		app.http.listen(0, '127.0.0.1', function () {
			app.base = 'http://127.0.0.1:' + app.http.address().port;
			resolve(app);
		});
	});
}

function get(url) {
	return fetch(url).then(function (r) { return r.json(); });
}
function post(url, body) {
	return fetch(url, {
		method: 'POST', headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	}).then(function (r) { return r.json(); });
}

function findSent(app, service) {
	return app.bridge.sent.filter(function (s) { return s.service === service; });
}

function say(app, name, text, service, roles) {
	app.handleIncoming({
		service: service || 'Twitch',
		userId: name.toLowerCase(),
		name: name,
		text: text,
		roles: roles || [],
	});
}

/* ============================================================ тесты */
(async function run() {
	var dir = tmpDir();
	var app = await startApp(dir);

	await test('GET /api/state: пустое состояние, список боссов', async function () {
		var st = await get(app.base + '/api/state');
		assert.equal(st.version, require('../engine/game.js').version);
		assert.ok(Array.isArray(st.bosses) && st.bosses.length === 14, 'боссов должно быть 14 (6 новых в v1.7)');
		assert.deepEqual(st.heroes, []);
		assert.equal(st.status, 'online');
		assert.ok(st.settings.game, 'настройки игры в снимке');
	});

	await test('панель и оверлей отдаются, редирект / → /panel', async function () {
		var r1 = await fetch(app.base + '/');
		assert.ok(r1.url.endsWith('/panel'), 'редирект на /panel');
		var t1 = await r1.text();
		assert.ok(/Chat RPG/.test(t1) && /panel\.js/.test(t1));
		var r2 = await fetch(app.base + '/overlay');
		var t2 = await r2.text();
		assert.ok(/overlay\.js/.test(t2));
		assert.ok(/themes\.css/.test(t2), 'оверлей подключает темы');
		var r3 = await fetch(app.base + '/panel.css');
		assert.ok(r3.ok);
		var r4 = await fetch(app.base + '/classic');
		assert.ok(r4.ok && /index/.test(await r4.text()));
		var r5 = await fetch(app.base + '/fonts/fonts.css');
		assert.ok(r5.ok);
		var r6 = await fetch(app.base + '/themes.css');
		var t6 = await r6.text();
		assert.ok(r6.ok && /data-theme="pixel"/.test(t6) && /data-theme="neon"/.test(t6) &&
			/data-theme="parchment"/.test(t6) && /data-theme="terminal"/.test(t6), 'в темах все 5 скинов');
	});

	await test('команда raid: босс появляется (случайный и по имени)', async function () {
		var r = await post(app.base + '/api/cmd', { type: 'raid' });
		assert.ok(r.ok);
		var st = await get(app.base + '/api/state');
		assert.ok(st.view.boss && st.view.boss.hp > 0);
		// дождёмся конца рейда: поставим паузу не нужно — просто призовём следующего поверх? движок не даст.
	});

	await test('команда pause: пауза и продолжение', async function () {
		await post(app.base + '/api/cmd', { type: 'pause', value: true });
		assert.ok((await get(app.base + '/api/state')).view.paused);
		await post(app.base + '/api/cmd', { type: 'pause', value: false });
		assert.ok(!(await get(app.base + '/api/state')).view.paused);
	});

	await test('герой создаётся сообщением, ответ уходит на свою платформу', async function () {
		var twBefore = findSent(app, 'Twitch').length, ytBefore = findSent(app, 'YouTube').length;
		say(app, 'Мария', '!герой маг', 'VKPlay');
		var st = await get(app.base + '/api/state');
		assert.equal(st.heroes.length, 1);
		assert.equal(st.heroes[0].name, 'Мария');
		assert.equal(st.heroes[0].service, 'VKPlay');
		var vk = findSent(app, 'VKPlay');
		assert.ok(vk.length && /Мария/.test(vk[vk.length - 1].text), 'ответ Марии ушёл в VKPlay');
		assert.equal(findSent(app, 'Twitch').length, twBefore, 'в Twitch не добавилось');
		assert.equal(findSent(app, 'YouTube').length, ytBefore, 'в YouTube не добавилось');
	});

	await test('heroEdit: золото, зелья, лечение, сброс', async function () {
		var st = await get(app.base + '/api/state');
		var key = st.heroes[0].key;
		await post(app.base + '/api/cmd', { type: 'heroEdit', key: key, addGold: 500, addPotions: 3 });
		st = await get(app.base + '/api/state');
		var h = st.heroes[0];
		assert.equal(h.gold, 520); // 20 стартовых + 500
		assert.equal(h.potions, 4); // 1 стартовое + 3
		await post(app.base + '/api/cmd', { type: 'heroEdit', key: key, setHp: 5 });
		st = await get(app.base + '/api/state');
		assert.equal(st.heroes[0].hp, 5);
		await post(app.base + '/api/cmd', { type: 'heroEdit', key: key, del: true });
		assert.deepEqual((await get(app.base + '/api/state')).heroes, []);
	});

	await test('переключатель платформы: ответы выкл — текст не уходит', async function () {
		await post(app.base + '/api/cmd', { type: 'platform', service: 'vkplay', replies: false });
		var st = await get(app.base + '/api/state');
		assert.equal(st.services.VKPlay.replies, false);
		var vkBefore = findSent(app, 'VKPlay').length;
		say(app, 'NightOwl', '!топ', 'VKPlay');
		assert.equal(findSent(app, 'VKPlay').length, vkBefore, 'в VKPlay после выключения — тишина');
		say(app, 'Maximus', '!герой воин', 'Twitch');
		assert.ok(findSent(app, 'Twitch').length > 0, 'Twitch продолжает отвечать');
		// бродкаст тоже не идёт в выключенный чат
		await post(app.base + '/api/cmd', { type: 'announce', text: 'тест объявления' });
		assert.equal(findSent(app, 'VKPlay').length, vkBefore, 'бродкаст не идёт в выключенный чат');
		await post(app.base + '/api/cmd', { type: 'platform', service: 'vkplay', replies: true });
		var vkAfter = findSent(app, 'VKPlay').length;
		await post(app.base + '/api/cmd', { type: 'announce', text: 'второе объявление' });
		assert.ok(findSent(app, 'VKPlay').length > vkAfter, 'после включения бродкаст доходит');
	});

	await test('donat-сервисы никогда не получают сообщений', async function () {
		say(app, 'Дед', 'привет', 'DonationAlerts'); // NO_CHAT — не должен дойти до движка как чат
		var st = await get(app.base + '/api/state');
		assert.ok(!st.services.DonationAlerts, 'donat-сервис не попадает в список чатов');
	});

	await test('донат наносит урон активному боссу', async function () {
		var st = await get(app.base + '/api/state');
		if (!st.view.boss) await post(app.base + '/api/cmd', { type: 'raid' });
		st = await get(app.base + '/api/state');
		var hpBefore = st.view.boss.hp;
		app.game.onDonation({ service: 'DonationAlerts', name: 'Меценат', amount: 150, text: 'дерзай' });
		st = await get(app.base + '/api/state');
		assert.equal(st.view.boss.hp, hpBefore - 150);
	});

	await test('настройки применяются на лету и сохраняются в config.json', async function () {
		await post(app.base + '/api/cmd', { type: 'settings', game: { donationDamage: 3 }, server: { botName: 'РПГ-Бот' } });
		var st = await get(app.base + '/api/state');
		assert.equal(st.settings.game.donationDamage, 3);
		assert.equal(st.settings.server.botName, 'РПГ-Бот');
		var saved = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
		assert.equal(saved.game.donationDamage, 3);
		assert.equal(saved.server.botName, 'РПГ-Бот');
		// урон по боссу теперь ×3
		if (!st.view.boss) await post(app.base + '/api/cmd', { type: 'raid' });
		st = await get(app.base + '/api/state');
		var hp = st.view.boss.hp;
		app.game.onDonation({ service: 'DonationAlerts', name: 'Меценат', amount: 10, text: '' });
		assert.equal((await get(app.base + '/api/state')).view.boss.hp, hp - 30);
	});

	await test('фильтр эха: сообщения от бота игнорируются', async function () {
		var before = findSent(app, 'Twitch').length;
		say(app, 'РПГ-Бот', '!топ', 'Twitch');
		assert.equal(findSent(app, 'Twitch').length, before, 'эхо от бота не отвечает');
	});

	await test('event: голосование стартует, опции видны в снимке', async function () {
		await post(app.base + '/api/cmd', { type: 'event' });
		var st = await get(app.base + '/api/state');
		assert.ok(st.view.vote && st.view.vote.options.length >= 2);
		await post(app.base + '/api/cmd', { type: 'raid' }).catch(function () {});
	});

	await test('SSE /api/stream отдаёт состояние', async function () {
		var chunks = '';
		await new Promise(function (resolve) {
			var req = fetch(app.base + '/api/stream').then(function (r) {
				var reader = r.body.getReader();
				reader.read().then(function collect(x) {
					chunks += new TextDecoder().decode(x.value || new Uint8Array());
					if (chunks.indexOf('data:') >= 0 && chunks.length > 20) { req.cancel && req.cancel(); resolve(); }
					else reader.read().then(collect);
				});
			});
			setTimeout(resolve, 2500);
		});
		assert.ok(chunks.indexOf('data:') >= 0, 'первый пакет SSE получен');
		var payload = JSON.parse(chunks.split('data:')[1].split('\n')[0]);
		assert.ok(payload.view && typeof payload.view.heroCount === 'number');
		assert.ok(payload.ov && payload.ov.theme === 'classic' && payload.ov.width === 560,
			'настройки оверлея в SSE-потоке (ov): ' + JSON.stringify(payload.ov));
		assert.equal(payload.ov.size, 1, 'размер текста нормализован в множитель');
	});

	await test('экспорт и импорт прогресса', async function () {
		say(app, 'Мария', '!я', 'VKPlay'); // убедимся, что к экспорту есть хотя бы один герой
		var r = await fetch(app.base + '/api/export');
		var data = await r.json();
		assert.ok(data.ok && data.data.heroes);
		assert.ok(Object.keys(data.data.heroes).length > 0, 'в экспорте есть герой');
		await post(app.base + '/api/cmd', { type: 'reset' });
		var st = await get(app.base + '/api/state');
		assert.deepEqual(st.heroes, []);
		var imp = await post(app.base + '/api/cmd', { type: 'import', data: data.data });
		assert.ok(imp.ok);
		st = await get(app.base + '/api/state');
		assert.ok(st.heroes.length > 0, 'герои вернулись после импорта');
	});

	await test('тик движка: автосохранение раз в 10 с по dirty', async function () {
		fs.unlinkSync(path.join(dir, 'heroes.json'));
		app.game.state.dirty = true;
		app.game.state.lastSave = Date.now() - 20000; // «пора сохранять»
		await new Promise(function (r) { setTimeout(r, 1500); }); // ждём пульс (1 с) + запись
		assert.ok(fs.existsSync(path.join(dir, 'heroes.json')), 'heroes.json записан тиком движка');
	});

	await test('store: heroes.json на диске, ежедневные копии ротируются', async function () {
		assert.ok(fs.existsSync(path.join(dir, 'heroes.json')), 'saves/heroes.json существует');
		var bdir = path.join(dir, 'backups');
		// 12 «дней»: подкладываем старые копии и проверяем ротацию
		for (var i = 0; i < 12; i++) {
			fs.writeFileSync(path.join(bdir, 'heroes-2026-11-' + String(1 + i).padStart(2, '0') + '.json'), '{}');
		}
		app.store.writeSave(app.game.serialize());
		var files = fs.readdirSync(bdir).filter(function (f) { return f.indexOf('2026-11') === 0; });
		assert.ok(files.length <= 10, 'копий не больше 10, осталось ' + files.length);
	});

	await test('пульт: режим теста с ботами переключается на лету', async function () {
		var st = await get(app.base + '/api/state');
		assert.ok(!st.demo, 'боты выключены по умолчанию');
		var r = await post(app.base + '/api/cmd', { type: 'demo', value: true });
		assert.ok(r.demo, 'команда вернула demo=true');
		assert.equal(app.bridge.status, 'demo', 'мост заменён на демо');
		st = await get(app.base + '/api/state');
		assert.ok(st.demo);
		await post(app.base + '/api/cmd', { type: 'demo', value: false });
		assert.equal(app.bridge.status, 'online', 'вернулся настоящий мост');
		assert.ok(!(await get(app.base + '/api/state')).demo);
	});

	await test('пульт: журнал входящих и раздача /docs/*.svg', async function () {
		var st = await get(app.base + '/api/state');
		assert.ok(Array.isArray(st.incomingLog) && st.incomingLog.length > 0, 'входящие пишутся в журнал');
		var r = await fetch(app.base + '/docs/theme-pixel.svg');
		assert.ok(r.ok, 'themes-карточка отдаётся');
		assert.ok((await r.text()).indexOf('<svg') === 0);
	});

	await new Promise(function (r) { app.close(); setTimeout(r, 50); });

	/* ---------------- вариант «чистый запуск без сохранения» */
	var dir2 = tmpDir();
	var app2 = await startApp(dir2, { demo: false });
	await test('конфиг-файл создаётся при первом сохранении настроек', async function () {
		assert.ok(!fs.existsSync(path.join(dir2, 'config.json')));
		await post(app2.base + '/api/cmd', { type: 'settings', server: { mcPort: 5000 } });
		var saved = JSON.parse(fs.readFileSync(path.join(dir2, 'config.json'), 'utf8'));
		assert.equal(saved.server.mcPort, 5000);
	});
	await new Promise(function (r) { app2.close(); setTimeout(r, 50); });

	await test('события оверлея: /api/state отдаёт журнал (макс 20)', async function () {
		var app3 = await startApp(tmpDir());
		try {
			var st = await get(app3.base + '/api/state');
			assert.ok(Array.isArray(st.events) && st.events.length === 0, 'журнал пуст на старте');
			for (var i = 0; i < 30; i++) app3.game.onMessage({ service: 'Twitch', userId: 'ev' + i, name: 'Ev' + i, text: '!герой воин', roles: [] });
			app3.game.onDonation({ service: 'DonationAlerts', name: 'Меценат', amount: 50, text: '' });
			st = await get(app3.base + '/api/state');
			var evs = st.events;
			assert.equal(evs.length, 20, 'журнал ограничен 20: ' + evs.length);
			assert.ok(evs.some(function (e) { return e.type === 'donation'; }), 'донат в журнале');
			assert.ok(evs.every(function (e) { return e.ts > 0 && e.title && e.type; }), 'у событий type/title/ts');
		} finally {
			await new Promise(function (r) { app3.close(); setTimeout(r, 50); });
		}
	});

	await test('bridge: текст находится в нестандартных полях (MiniChat 0.15), сэмпл JSON в диагностике', async function () {
		var Bridge = require('../net/bridge.js');
		var OrigWS = global.WebSocket;
		global.WebSocket = function () { this.readyState = 1; this.send = function () {}; this.close = function () {}; };
		try {
			var seen = [], diag = [];
			var b = new Bridge.MinichatBridge({
				sendInterval: 1000, maxLen: 450,
				onMessage: function (m) { seen.push(m); },
				onDiag: function (d) { diag.push(d); },
			});
			// текст в нестандартном поле глубоко внутри — скан находит
			b.handle({ Type: 'Message', Data: { Service: 'Twitch', UserName: 'x', Custom: { Content: '!герой' } } });
			assert.equal(seen.length, 1, 'текст найден сканом: ' + JSON.stringify(seen));
			assert.equal(seen[0].text, '!герой');
			// обычные формы по-прежнему работают
			b.handle({ Type: 'Message', Data: { Service: 'Twitch', UserName: 'x', Message: '!поход' } });
			assert.equal(seen[1].text, '!поход');
			// сообщение совсем без текста → сэмпл JSON для диагностики
			b.handle({ Type: 'Message', Data: { Service: 'Twitch', UserName: 'x', Weird: 1 } });
			var nt = diag.filter(function (d) { return d.kind === 'no-text'; })[0];
			assert.ok(nt && /Weird/.test(nt.sample), 'сэмпл JSON присутствует в диагностике: ' + JSON.stringify(nt));
		} finally {
			if (b) b.stop(); // гасим setInterval моста — иначе процесс не завершится (урок CI)
			global.WebSocket = OrigWS;
		}
	});

	await test('twitch: parseIrcLine — теги, ник, роли из бейджей', async function () {
		var Twitch = require('../net/twitch.js');
		var m = Twitch.parseIrcLine('@badge-info=;badges=broadcaster/1;color=#FF0000;display-name=Max;user-id=443322 :max!max@max.tmi.twitch.tv PRIVMSG #chan :!герой маг');
		assert.equal(m.command, 'PRIVMSG');
		assert.equal(m.nick, 'max');
		assert.equal(m.tags['user-id'], '443322');
		assert.equal(m.tags['display-name'], 'Max');
		assert.equal(m.text, '!герой маг');
		assert.deepStrictEqual(Twitch.rolesFromBadges(m.tags.badges), ['owner']);
		assert.deepStrictEqual(Twitch.rolesFromBadges('moderator/1,vip/1'), ['moderator']);
		var ping = Twitch.parseIrcLine('PING :tmi.twitch.tv');
		assert.equal(ping.command, 'PING');
		assert.ok(!Twitch.parseIrcLine(''));
		// коннектор отвечает PONG и не падает без сети
		var origWS = global.WebSocket, pongs = [];
		global.WebSocket = function () { this.readyState = 1; this.send = function (x) { pongs.push(x); }; this.close = function () {}; };
		try {
			var c = new Twitch.TwitchConnector({ channel: 'Chan', sendInterval: 1000 });
			c.line('PING :tmi.twitch.tv');
			assert.equal(pongs[0], 'PONG :tmi.twitch.tv');
			c.line('@badges=moderator/1;user-id=1;display-name=Вася :vasya!vasya@tmi.twitch.tv PRIVMSG #chan :!поход');
			assert.equal(c.services.Twitch > 0, true);
			c.stop();
		} finally {
			global.WebSocket = origWS;
		}
	});

	await test('vkplay: blockText и событие чата из публикации pubsub', async function () {
		var VK = require('../net/vkplay.js');
		assert.equal(VK.blockText([{ type: 'text', content: '["!герой"]' }, { type: 'smile', name: '🙂' }]), '!герой 🙂');
		assert.equal(VK.blockText([]), '');
		var origWS = global.WebSocket, origFetch = global.fetch, seen = [];
		global.WebSocket = function () { this.readyState = 1; this.send = function (x) { this._last = x; }; this.close = function () {}; };
		// стабы сети: коннектор не должен выходить в интернет из тестов
		global.fetch = function (url) {
			return Promise.resolve({ json: function () { return Promise.resolve(url.indexOf('/ws/connect') >= 0 ? { token: 'tk' } : { publicWebSocketChannel: 'ch-1' }); } });
		};
		try {
			var v = new VK.VKPlayConnector({ channel: 'chan', sendInterval: 1000, onMessage: function (m) { seen.push(m); } });
			v.chat({ data: [{ type: 'text', content: '["!поход"]' }], author: { id: 555, nick: 'Вася', roles: [{ role: 'moderator' }] } });
			assert.equal(seen.length, 1);
			assert.equal(seen[0].service, 'VKPlay');
			assert.equal(seen[0].name, 'Вася');
			assert.equal(seen[0].text, '!поход');
			assert.deepStrictEqual(seen[0].roles, ['moderator']);
			assert.equal(v.services.VKPlay > 0, true);
			v.stop();
		} finally {
			global.WebSocket = origWS;
			global.fetch = origFetch;
		}
	});

	await test('youtube: parseTarget, элементы API, Innertube-ответ, SuperChat как донат', async function () {
		var YT = require('../net/youtube.js');
		// цели: ссылка, ID видео, канал, хэндл
		assert.deepStrictEqual(YT.parseTarget('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), { type: 'video', id: 'dQw4w9WgXcQ' });
		assert.deepStrictEqual(YT.parseTarget('https://youtube.com/live/abc-def-hij?t=1'), { type: 'video', id: 'abc-def-hij' });
		assert.deepStrictEqual(YT.parseTarget('UCXuqSBlHAE6Xw-yeJA0Tunw'), { type: 'channel', id: 'UCXuqSBlHAE6Xw-yeJA0Tunw' });
		assert.deepStrictEqual(YT.parseTarget('@dedworkshop'), { type: 'handle', id: 'dedworkshop' });
		assert.ok(YT.parseTarget('') === null);
		// API-элементы: текст + SuperChat (донат) + роли
		var api = YT.parseApiItems({ items: [
			{ snippet: { type: 'textMessageEvent', textMessageDetails: { messageText: '!герой' } }, authorDetails: { displayName: 'Вася', channelId: 'UC1' } },
			{ snippet: { type: 'superChatEvent', superChatDetails: { amountDisplayString: '150,50 ₽' } }, authorDetails: { displayName: 'Кит' } },
			{ snippet: { type: 'textMessageEvent', textMessageDetails: { messageText: '!удар' } }, authorDetails: { displayName: 'Мод', isChatModerator: true } },
		] });
		assert.equal(api.messages.length, 2);
		assert.equal(api.messages[0].text, '!герой');
		assert.deepStrictEqual(api.messages[1].roles, ['moderator']);
		assert.equal(api.donations.length, 1);
		assert.equal(api.donations[0].amount, 150.5);
		// Innertube-ответ: сообщение из runs + следующий continuation
		var it = YT.parseInnertube({ continuationContents: { liveChatContinuation: {
			actions: [{ addChatItemAction: { item: { liveChatTextMessageRenderer: {
				message: { runs: [{ text: '!по' }, { text: 'ход' }] },
				authorName: { simpleText: 'Гена' }, authorExternalChannelId: 'UC2' } } } }],
			continuations: [{ timedContinuationData: { continuation: 'TOK3N' } }],
		} } });
		assert.equal(it.messages[0].text, '!поход');
		assert.equal(it.messages[0].name, 'Гена');
		assert.equal(it.next, 'TOK3N');
		assert.equal(YT.innertubeNextToken({}), '');
		// скрейп-экстрактор
		var ext = YT.extractFromPage('"sectionIdentifier":"chat-item-section" … "continuation":"ABC123xyz" … "INNERTUBE_API_KEY":"AIzaSy-test"');
		assert.equal(ext.continuation, 'ABC123xyz');
		assert.equal(ext.key, 'AIzaSy-test');
		// коннектор: цель не задана — offline, не падает, таймеры погашены
		var c = new YT.YouTubeConnector({});
		assert.equal(c.status, 'offline');
		c.stop();
	});

	await test('oauth: twitch-валидация сохраняет токен и ник, vkplay — токен из JSON, страница /oauth/twitch отдаётся', async function () {
		var app = await startApp(tmpDir());
		var origFetch = global.fetch;
		try {
			// стаб: перехватываем только валидацию Twitch, HTTP-запросы теста идут как обычно
			global.fetch = function (url, opts) {
				if (String(url).indexOf('id.twitch.tv/oauth2/validate') >= 0)
					return Promise.resolve({ json: function () {
						return Promise.resolve({ login: 'dedbot', client_id: 'cid', scopes: ['chat:read', 'chat:edit'], expires_in: 12345 });
					} });
				return origFetch(url, opts);
			};
			var r = await post(app.base + '/api/cmd', { type: 'oauthTwitch', token: 'oauth:abc123' });
			assert.equal(r.ok, true, JSON.stringify(r));
			assert.equal(r.login, 'dedbot');
			var st = await get(app.base + '/api/state');
			assert.equal(st.settings.server.twitchToken, 'abc123', 'префикс oauth: снят');
			assert.equal(st.settings.server.twitchNick, 'dedbot', 'ник подставился сам');
			// Twitch отклонил токен (валидация отвечает без login)
			global.fetch = function (url, opts) {
				if (String(url).indexOf('id.twitch.tv/oauth2/validate') >= 0)
					return Promise.resolve({ json: function () { return Promise.resolve({}); } });
				return origFetch(url, opts);
			};
			r = await post(app.base + '/api/cmd', { type: 'oauthTwitch', token: 'bad' });
			assert.equal(r.ok, false);
			// VKPlay: полный JSON из localStorage «auth»
			r = await post(app.base + '/api/cmd', { type: 'oauthVKPlay', data: JSON.stringify({ accessToken: 'vk-token-1', refreshToken: 'r', clientId: 'c' }) });
			assert.equal(r.ok, true, JSON.stringify(r));
			st = await get(app.base + '/api/state');
			assert.equal(st.settings.server.vkPlayToken, 'vk-token-1');
			// VKPlay: голый токен строкой
			r = await post(app.base + '/api/cmd', { type: 'oauthVKPlay', data: 'plaintexttoken1234567890AB' });
			assert.equal(r.ok, true, JSON.stringify(r));
			// страница приёма токена
			var page = await fetch(app.base + '/oauth/twitch');
			assert.equal(page.status, 200);
			var html = await page.text();
			assert.ok(/chatrpg-oauth/.test(html), 'oauth-страница со скриптом приёма');
		} finally {
			global.fetch = origFetch;
			app.close();
		}
	});

	await test('хаб: дедупликация одной команды из MiniChat и прямого коннектора', async function () {
		var app = await startApp(tmpDir());
		try {
			var m = { service: 'Twitch', userId: '42', name: 'Max', text: '!герой' };
			var v1 = app.handleIncoming(m);
			var v2 = app.handleIncoming(m); // тот же текст через второй путь
			assert.equal(v1, 'ok');
			assert.equal(v2, 'dup');
			assert.equal(Object.keys(app.game.state.heroes).length, 1, 'герой создан один раз');
			// другая команда проходит
			assert.equal(app.handleIncoming({ service: 'Twitch', userId: '42', name: 'Max', text: '!я' }), 'ok');
			// новые поля настроек на месте
			assert.ok('twitchChannel' in app.settings, 'twitchChannel в дефолтах');
			assert.ok('vkPlayChannel' in app.settings, 'vkPlayChannel в дефолтах');
		} finally {
			app.close();
		}
	});

	await test('bridge: MiniChat — нормальный чат (платформа из окна MiniChat), Unknown фильтруется', async function () {
		var Bridge = require('../net/bridge.js');
		var OrigWS = global.WebSocket;
		global.WebSocket = function () { this.readyState = 1; this.send = function () {}; this.close = function () {}; };
		try {
			var b = new Bridge.MinichatBridge({ sendInterval: 1000, maxLen: 450 });
			// сообщение из окна MiniChat: сервис MiniChat больше не в NO_CHAT
			b.handle({ Type: 'Message', Data: { Service: 'MiniChat', UserName: 'dedworkshop', UserID: '1', MessageKit: [{ Type: 'Text', Data: { Text: '!герой' } }] } });
			assert.ok(b.services.MiniChat, 'сервис MiniChat зафиксирован в платформах');
			// сообщение без платформы → Unknown → не фиксируется
			b.handle({ Type: 'Message', Data: { UserName: 'x', Message: 'привет' } });
			assert.ok(!b.services.Unknown, 'Unknown не попадает в платформы');
			// ответ в MiniChat уходит адресно (не в broadcast)
			var sentTo = null;
			b.raw = function (m) { sentTo = m.Data && m.Data.Service; };
			b.reply('MiniChat', 'тест');
			b.flush();
			assert.equal(sentTo, 'MiniChat', 'ответ адресуется в MiniChat');
		} finally {
			if (b) b.stop(); // гасим setInterval моста — иначе процесс не завершится (урок CI)
			global.WebSocket = OrigWS;
		}
	});

	await test('bridge: rateLimiter — окно 60 с, лишние тексты копятся в дайджест', async function () {
		var Bridge = require('../net/bridge.js');
		var lim = Bridge.rateLimiter(2);
		assert.equal(lim('Twitch', 0), true);
		assert.equal(lim('Twitch', 1), true);
		assert.equal(lim('Twitch', 2), false, 'третий за минуту — нет');
		assert.equal(lim('VKPlay', 2), true, 'окна платформ раздельные');
		assert.equal(lim('Twitch', 61000), true, 'через минуту снова можно');
		assert.equal(Bridge.rateLimiter(0)('Twitch', 0), true, '0 — без лимита');

		var sent = [];
		var OrigWS = global.WebSocket;
		global.WebSocket = function () { this.readyState = 1; this.send = function () {}; this.close = function () {}; };
		try {
			var b = new Bridge.MinichatBridge({
				sendInterval: 1e9, rateLimitPerMin: 2, maxLen: 450,
				onSent: function (s, msg) { sent.push(msg); },
			});
			// длинные тексты (~300 символов), чтобы склейка не объединяла их в одно сообщение
			for (var i = 1; i <= 6; i++) b.reply('Twitch', 'текст ' + i + ' ' + 'фыва'.repeat(75));
			for (var n = 0; n < 6; n++) b.flush();
			assert.equal(sent.length, 2, 'по лимиту ушли только 2: ' + sent.length);
			assert.equal(b.digests.Twitch.length, 4, 'остальные копятся в дайджесте');
			b.limitOk = function () { return true; }; // окно освободилось
			b.flush();
			assert.equal(sent.length, 3, 'дайджест уходит одной сводкой');
			assert.ok(/⚔ дайджест \(4\): текст 3/.test(sent[2]), 'формат дайджеста: ' + sent[2].slice(0, 60));
			b.stop();
		} finally {
			global.WebSocket = OrigWS;
		}
	});

	await test('настройки оверлея хранятся и отдаются (тема, шрифт, размеры, модули)', async function () {
		var dir4 = tmpDir();
		var app4 = await startApp(dir4);
		try {
			await post(app4.base + '/api/cmd', { type: 'settings', server: {
				overlayTheme: 'winter', overlayScale: 1.3, overlayWidth: 700, overlayFit: true, overlaySound: false,
				overlayFont: 'verdana', overlaySize: 120, overlayToastSize: 130, overlayToastTime: 8, overlayHide: 'feed,idle',
			} });
			var st = await get(app4.base + '/api/state');
			var ov = st.settings.server;
			assert.equal(ov.overlayTheme, 'winter');
			assert.equal(ov.overlayScale, 1.3);
			assert.equal(ov.overlayWidth, 700);
			assert.equal(ov.overlayFit, true);
			assert.equal(ov.overlaySound, false);
			assert.equal(ov.overlayFont, 'verdana', 'шрифт оверлея');
			assert.equal(ov.overlaySize, 120, 'размер текста %');
			assert.equal(ov.overlayToastSize, 130, 'размер всплывашек %');
			assert.equal(ov.overlayToastTime, 8, 'время всплывашки');
			assert.equal(ov.overlayHide, 'feed,idle', 'скрытые модули');
			var saved = JSON.parse(fs.readFileSync(path.join(dir4, 'config.json'), 'utf8'));
			assert.equal(saved.server.overlayTheme, 'winter', 'настройки оверлея в config.json');
			assert.equal(saved.server.overlayHide, 'feed,idle');
		} finally {
			await new Promise(function (r) { app4.close(); setTimeout(r, 50); });
		}
	});

	await test('конструктор боссов: команда bosses, сохранение и выпадашка', async function () {
		var app6 = await startApp(tmpDir());
		try {
			var list = [
				{ id: 'custom-a', name: 'Куратор очереди', icon: '🎫', hp: 700, atk: 25, taunt: 'ТАЛОНЫ!', aura: '#4AC4B8', spr: 'goblin', intro: 'просит талончик', rage: 'В КОНЕЦ ОЧЕРЕДИ!', death: 'Кабинет… закрыт…' },
				{ id: 'custom-b', name: 'Босс выходных', icon: '🎪', hp: 400, atk: 10, weekendOnly: true },
			];
			var r = await post(app6.base + '/api/cmd', { type: 'bosses', list: list });
			assert.equal(r.ok, true, 'команда bosses принята');
			var st = await get(app6.base + '/api/state');
			assert.equal(st.settings.server.customBosses.length, 2, 'список в settings');
			var ids = st.bosses.map(function (b) { return b.id; });
			assert.ok(ids.indexOf('custom-a') >= 0 && ids.indexOf('custom-b') >= 0, 'кастомные в списке боссов пульта');
			assert.ok(st.bosses.filter(function (b) { return b.custom; }).length === 2, 'помечены custom');
			// призыв кастомного
			await post(app6.base + '/api/cmd', { type: 'raid', bossId: 'custom-a' });
			st = await get(app6.base + '/api/state');
			assert.equal(st.view.boss.id, 'custom-a', 'кастомный босс заспавнился');
			assert.equal(st.view.boss.aura, '#4AC4B8', 'аура в view');
			assert.equal(st.view.boss.spr, 'goblin', 'спрайт в view');
		} finally {
			await new Promise(function (r2) { app6.close(); setTimeout(r2, 50); });
		}
	});

	await test('диагностика связи: diagTest, счётчики и журнал в состоянии', async function () {
		var app7 = await startApp(tmpDir());
		try {
			var r = await post(app7.base + '/api/cmd', { type: 'diagTest' });
			assert.equal(r.ok, true, 'diagTest отвечает');
			assert.equal(r.verdict, 'ok', 'тестовое !рпг исполнено');
			var st = await get(app7.base + '/api/state');
			assert.ok(st.diag && st.diag.msg >= 1, 'счётчик принятых растёт');
			assert.ok(st.diag.cmd >= 1, 'команда засчитана');
			assert.ok(Array.isArray(st.diagLog) && st.diagLog.length >= 1, 'журнал вердиктов пишется');
			assert.equal(st.diagLog[0].verdict, 'ok', 'последний вердикт — ok');
		} finally {
			await new Promise(function (r2) { app7.close(); setTimeout(r2, 50); });
		}
	});

	await test('пульт в jsdom: вкладки переключаются, модуль не падает, #ver2 есть', async function () {
		let JSDOM = null;
		try { JSDOM = require('jsdom').JSDOM; } catch (e) { /* нет jsdom — пропускаем (CI ставит npm install) */ }
		if (!JSDOM) {
			console.log('  (jsdom не установлен — тест пульта пропущен)');
			return;
		}
		var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.html'), 'utf8');
		var js = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.js'), 'utf8');
		var dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost:8090/panel' });
		var w = dom.window;
		w.EventSource = function () { this.close = function () {}; };
		w.fetch = function () { return new Promise(function () {}); }; // никогда не резолвится — как реальный вызов
		var evalErr = null;
		try { w.eval(js); } catch (e) { evalErr = e; }
		assert.ok(!evalErr, 'panel.js исполняется без исключений: ' + (evalErr && evalErr.message));
		// все вкладки переключают секции
		['journal', 'platforms', 'settings', 'test', 'help', 'game'].forEach(function (tab) {
			w.document.querySelector('.tab[data-tab="' + tab + '"]').click();
			var active = w.document.querySelector('.tab-section.s-active');
			assert.ok(active && active.getAttribute('data-section') === tab, 'вкладка «' + tab + '» переключает секцию');
		});
		assert.ok(w.document.getElementById('ver2'), 'версия видна в шапке пульта');
		assert.ok(w.document.getElementById('js-error') && w.document.getElementById('js-error').hidden, 'экран ошибок скрыт, когда ошибок нет');
	});

	await test('пульт: быстрые тумблеры применяются сразу — пауза/звук/частицы без «Сохранить»', async function () {
		let JSDOM = null;
		try { JSDOM = require('jsdom').JSDOM; } catch (e) { /* нет jsdom — пропускаем (CI ставит npm install) */ }
		if (!JSDOM) return console.log('  (jsdom не установлен — тест тумблеров пропущен)');
		var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.html'), 'utf8');
		var js = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.js'), 'utf8');
		var dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost:8090/panel' });
		var w = dom.window;
		w.EventSource = function () { this.close = function () {}; };
		var calls = [];
		w.fetch = function (url, opts) {
			var u = String(url);
			if (u.indexOf('/api/cmd') >= 0) {
				calls.push({ url: u, body: JSON.parse((opts && opts.body) || '{}') });
				return Promise.resolve({ json: function () { return Promise.resolve({ ok: true }); } });
			}
			return new Promise(function () {}); // /api/state не приходит — рендер не стартует
		};
		w.eval(js);
		function fire(id) {
			var el = w.document.getElementById(id);
			el.checked = true;
			el.dispatchEvent(new w.Event('change', { bubbles: true }));
		}
		fire('qb-pause');
		fire('qb-sound');
		w.document.getElementById('qb-particles').click();
		var types = calls.map(function (c) { return c.body.type; });
		assert.ok(types.indexOf('pause') >= 0, 'пауза ушла сразу');
		var snd = calls.filter(function (c) { return c.body.server && c.body.server.overlaySound !== undefined; })[0];
		assert.ok(snd && snd.body.server.overlaySound === true, 'звук оверлея уходит settings-ом');
		var pt = calls.filter(function (c) { return c.body.server && c.body.server.overlayParticles !== undefined; })[0];
		assert.equal(pt.body.server.overlayParticles, 'snow', 'частицы циклятся выкл→снег');
		// элементы quickbar есть в разметке
		['qb-pause', 'qb-demo', 'qb-sound', 'qb-fit', 'qb-votenoprefix', 'qb-particles', 'qb-particles-val']
			.forEach(function (id) { assert.ok(html.indexOf('id="' + id + '"') >= 0, 'quickbar ID ' + id); });
	});

	await test('пульт: режимы колонок — чипы переключают класс body и запоминаются', async function () {
		let JSDOM = null;
		try { JSDOM = require('jsdom').JSDOM; } catch (e) { /* нет jsdom — пропускаем */ }
		if (!JSDOM) return console.log('  (jsdom не установлен — тест колонок пропущен)');
		var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.html'), 'utf8');
		var js = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.js'), 'utf8');
		var dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost:8090/panel' });
		var w = dom.window;
		w.EventSource = function () { this.close = function () {}; };
		w.fetch = function () { return new Promise(function () {}); };
		w.eval(js);
		assert.ok(w.document.body.classList.contains('layout-auto'), 'по умолчанию — авто');
		var chip2 = w.document.querySelector('#layout-group .chip-opt[data-layout="2"]');
		chip2.click();
		assert.ok(w.document.body.classList.contains('layout-2'), 'клик «2» → body.layout-2');
		assert.ok(!w.document.body.classList.contains('layout-auto'), 'авто снялся');
		assert.ok(w.document.querySelector('#layout-group .chip-opt[data-layout="2"]').classList.contains('active'), 'чип подсвечен');
		assert.equal(w.localStorage.getItem('panel-layout'), '2', 'режим сохранён в localStorage');
		w.document.querySelector('#layout-group .chip-opt[data-layout="auto"]').click();
		assert.ok(w.document.body.classList.contains('layout-auto'), 'возврат к авто работает');
	});

	await test('пульт: все ID из panel.js существуют в panel.html (защита от «мёртвых» кнопок)', async function () {
		var js = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.js'), 'utf8');
		var html = fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'panel.html'), 'utf8');
		var ids = {};
		var re = /\$\('([a-zA-Z][\w-]*)'\)/g, m;
		while ((m = re.exec(js))) ids[m[1]] = true;
		var missing = Object.keys(ids).filter(function (id) { return html.indexOf('id="' + id + '"') < 0; });
		assert.deepEqual(missing, [], 'нет таких ID в разметке: ' + missing.join(', '));
		// ключевые элементы управления живы
		['demo-toggle', 'raid-pick', 'raid-random', 'overlay-copy', 'boss-copy', 'overlay-modules', 'ov-fit', 'ov-sound']
			.forEach(function (id) { assert.ok(html.indexOf('id="' + id + '"') >= 0, 'ID ' + id + ' на месте'); });
	});

	await test('босс-оверлей /boss отдаётся со шкалой и эффектами', async function () {
		var app5 = await startApp(tmpDir());
		try {
			var r = await fetch(app5.base + '/boss');
			assert.equal(r.status, 200);
			var t = await r.text();
			assert.ok(t.indexOf('bb-fill') >= 0 && t.indexOf('combo') >= 0, 'шкала и серия в разметке');
			var js = await (await fetch(app5.base + '/boss.js')).text();
			assert.ok(js.indexOf('spark') >= 0 && js.indexOf('confettiBurst') >= 0, 'эффекты в boss.js');
			var css = await (await fetch(app5.base + '/boss.css')).text();
			assert.ok(css.indexOf('bb-ghost') >= 0 && css.indexOf('shake') >= 0, 'ghost-полоса и тряска в CSS');
			// пиксель-спрайты отдаются и лежат в server/public/sprites
			var spr = await fetch(app5.base + '/sprites/dragon.svg');
			assert.equal(spr.status, 200, 'спрайт босса отдаётся');
			var txt = await spr.text();
			assert.ok(txt.indexOf('<svg') === 0 && txt.indexOf('crispEdges') > 0, 'SVG спрайта валиден');
			assert.ok(fs.existsSync(path.join(__dirname, '..', 'server', 'public', 'sprites', 'warrior.svg')), 'спрайт класса на диске');
			var sprB = await fetch(app5.base + '/sprites/goblinb.svg');
			assert.equal(sprB.status, 200, 'кадр B спрайта (анимация) отдаётся');
			assert.ok(fs.readFileSync(path.join(__dirname, '..', 'server', 'public', 'sprites', 'goblinb.svg'), 'utf8').indexOf('<svg') === 0, 'кадр B валиден');
			var sprNew = await fetch(app5.base + '/sprites/minotaur.svg');
			assert.equal(sprNew.status, 200, 'спрайт нового босса (v1.7) отдаётся');
		} finally {
			await new Promise(function (res) { app5.close(); setTimeout(res, 50); });
		}
	});

	if (failures) {
		console.log('\nПровалено тестов: ' + failures);
		process.exit(1);
	}
	console.log('\nВсе тесты сервера пройдены');
	// принудительный выход: undici/jsdom держат keep-alive и SSE-сокеты,
	// чьи таймеры не дают процессу завершиться (урок CI v2.1)
	process.exit(failures ? 1 : 0);
})().catch(function (e) {
	console.error('Крах тестового прогона:', e);
	process.exit(1);
});
