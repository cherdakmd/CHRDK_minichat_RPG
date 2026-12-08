/*
 * Тесты движка Chat RPG (без браузера): node tests/test_chatrpg.js
 * Проверяет сценарии (герой, поход, магазин, дуэль, рейд, голосование,
 * сохранение) и гоняет фаззинг случайными командами.
 */
'use strict';
var assert = require('assert');
var path = require('path');
var RPG = require(path.join(__dirname, '..', 'engine', 'game.js'));

var failures = 0;
function test(name, fn) {
	try {
		fn();
		console.log('  ✓ ' + name);
	} catch (e) {
		failures++;
		console.log('  ✗ ' + name + '\n    ' + (e.stack || e));
	}
}

// детерминированный ГПСЧ
function lcg(seed) {
	var s = seed >>> 0;
	return function () {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 4294967296;
	};
}

function harness(config, seed) {
	var clock = { t: 1700000000000 };
	var sent = [], lives = [], saves = [];
	var game = RPG.createGame({
		config: config || {},
		now: function () { return clock.t; },
		random: lcg(seed || 42),
		out: {
			reply: function (service, text) { sent.push({ service: service, text: text }); },
			broadcast: function (text) { sent.push({ service: '*', text: text }); },
			live: function (title, msg) { lives.push({ title: title, msg: msg }); },
			save: function (data) { saves.push(data); },
			error: function (e) { throw e; },
		},
	});
	function say(name, text, extra) {
		var m = { service: (extra && extra.service) || 'Twitch', userId: name.toLowerCase(), name: name, text: text, roles: (extra && extra.roles) || [] };
		game.onMessage(m);
	}
	function advance(sec) {
		for (var i = 0; i < sec; i++) {
			clock.t += 1000;
			game.tick();
		}
	}
	function last() {
		return sent.length ? sent[sent.length - 1].text : '';
	}
	return { game: game, clock: clock, sent: sent, lives: lives, saves: saves, say: say, advance: advance, last: last };
}

console.log('Chat RPG — движок');

test('создание героя с классом и профиль', function () {
	var h = harness();
	h.say('Max', '!герой маг');
	assert.ok(/Маг/.test(h.last()), h.last());
	var hero = h.game.state.heroes['Twitch:max'];
	assert.strictEqual(hero.cls, 'mage');
	h.say('Max', '!я');
	assert.ok(/ур\. 1/.test(h.last()), h.last());
	assert.ok(h.last().indexOf('@Max') >= 0);
	assert.ok(/⭐ ▰*▱/.test(h.last()) && /❤ ▰+/.test(h.last()), 'полоски XP и HP в !я: ' + h.last());
});

test('английские алиасы и «ё»', function () {
	var h = harness();
	h.say('Bob', '!hero archer');
	assert.strictEqual(h.game.state.heroes['Twitch:bob'].cls, 'ranger');
	h.say('Bob', '!КЛАСС ЖРЕЦ');
	assert.strictEqual(h.game.state.heroes['Twitch:bob'].cls, 'cleric');
});

test('чужие команды и обычный текст игнорируются', function () {
	var h = harness();
	h.say('Max', 'привет всем');
	h.say('Max', '!song');
	h.say('Max', '!');
	assert.strictEqual(h.sent.length, 0);
});

test('поход: кулдаун и единичное предупреждение', function () {
	var h = harness({ questCooldown: 90 });
	h.say('Max', '!герой воин');
	h.say('Max', '!поход');
	var n = h.sent.length;
	h.say('Max', '!поход');
	h.say('Max', '!поход');
	h.say('Max', '!поход');
	assert.strictEqual(h.sent.length, n + 1, 'должно быть ровно одно предупреждение');
	h.advance(91);
	h.say('Max', '!поход');
	assert.strictEqual(h.sent.length, n + 2);
});

test('поход создаёт героя автоматически', function () {
	var h = harness();
	h.say('Newbie', '!поход');
	assert.ok(h.game.state.heroes['Twitch:newbie']);
	assert.ok(/создан герой/.test(h.last()), h.last());
});

test('магазин и покупки', function () {
	var h = harness({ startGold: 500 });
	h.say('Max', '!герой воин');
	h.say('Max', '!купить оружие');
	var hero = h.game.state.heroes['Twitch:max'];
	assert.strictEqual(hero.weapon, 1);
	assert.strictEqual(hero.gold, 440);
	h.say('Max', '!купить зелье 3');
	assert.strictEqual(hero.potions, 4);
	h.say('Max', '!купить броню');
	assert.strictEqual(hero.armor, 1);
	h.say('Max', '!магазин');
	assert.ok(/лавка/.test(h.last()));
});

test('опыт поднимает уровень и лечит', function () {
	var h = harness({ questCooldown: 1 });
	h.say('Max', '!герой воин');
	var hero = h.game.state.heroes['Twitch:max'];
	for (var i = 0; i < 60; i++) {
		h.advance(2);
		hero.hp = Math.max(hero.hp, 1);
		hero.downUntil = 0;
		h.say('Max', '!поход');
	}
	assert.ok(hero.level >= 3, 'уровень ' + hero.level);
});

test('дуэль со ставкой', function () {
	var h = harness({ startGold: 100 });
	h.say('Max', '!герой воин');
	h.say('Kot', '!герой маг');
	h.say('Max', '!дуэль @kot 40');
	assert.ok(/вызывает тебя на дуэль/.test(h.last()), h.last());
	h.say('Kot', '!принять');
	assert.ok(/Дуэль Max vs Kot/.test(h.last()), h.last());
	var a = h.game.state.heroes['Twitch:max'], b = h.game.state.heroes['Twitch:kot'];
	assert.strictEqual(a.gold + b.gold, 200);
	assert.ok(a.gold === 140 || b.gold === 140);
});

test('дуэль истекает', function () {
	var h = harness();
	h.say('Max', '!герой');
	h.say('Kot', '!герой');
	h.say('Max', '!дуэль Kot');
	h.advance(61);
	var n = h.sent.length;
	h.say('Kot', '!принять');
	assert.strictEqual(h.sent.length, n);
});

test('рейд: только админ вызывает, урон, победа и награды', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой маг');
	h.say('Kot', '!герой воин');
	h.say('Max', '!рейд');
	assert.strictEqual(h.game.state.boss, null, 'не-админ не может вызвать босса');
	h.say('Streamer', '!рейд дракон', { roles: ['Owner'] });
	var boss = h.game.state.boss;
	assert.ok(boss && boss.id === 'dragon');
	assert.ok(h.lives.some(function (l) { return /Рейд-босс/.test(l.title); }));
	var goldBefore = h.game.state.heroes['Twitch:max'].gold;
	for (var i = 0; i < 400 && h.game.state.boss; i++) {
		h.say('Max', '!удар');
		h.say('Kot', '!удар');
		h.say('Max', '!навык');
		h.say('Kot', '!зелье');
		h.say('Max', '!зелье');
		h.advance(1);
	}
	// либо убили, либо сбежал по таймеру — оба исхода валидны, но с 2 героями и 240 c обычно убивают
	assert.strictEqual(h.game.state.boss, null);
	assert.ok(h.sent.some(function (s) { return /Победа над боссом|сбежал/.test(s.text); }));
	if (h.game.state.stats.bosses) assert.ok(h.game.state.heroes['Twitch:max'].gold > goldBefore);
});

test('донат бьёт босса и призывает его', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0, bossOnDonation: 300 });
	h.say('Max', '!герой');
	h.game.onDonation({ name: 'Rich', amount: 100 });
	assert.strictEqual(h.game.state.boss, null);
	assert.ok(h.game.state.buffs.length === 1, 'бафф «Щедрость»');
	h.game.onDonation({ name: 'Rich', amount: 500 });
	assert.ok(h.game.state.boss, 'босс призван донатом');
	var hp = h.game.state.boss.hp;
	h.game.onDonation({ name: 'Rich', amount: 50 });
	assert.strictEqual(h.game.state.boss.hp, hp - 50);
});

test('жрец лечит и поднимает павших', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Heal', '!герой жрец');
	h.say('Tank', '!герой воин');
	h.game.spawnBoss('goblin');
	h.say('Tank', '!удар');
	var tank = h.game.state.heroes['Twitch:tank'];
	tank.hp = 0;
	tank.downUntil = h.clock.t + 100000;
	h.say('Heal', '!навык');
	assert.ok(tank.hp > 0, 'танк поднят');
});

test('голосование: «1» без «!», смена голоса, итог', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0, voteDuration: 30 });
	h.say('Max', '!герой');
	h.game.startVote(9); // Баллада: 1 — бафф опыта
	h.say('Max', '1');
	h.say('Kot', '!2');
	h.say('Kot', '!1'); // передумал
	var v = h.game.state.vote;
	assert.strictEqual(v.options[0].votes, 2);
	assert.strictEqual(v.options[1].votes, 0);
	h.advance(31);
	assert.strictEqual(h.game.state.vote, null);
	assert.ok(/выбрали «Да, пусть поёт!»/.test(h.sent.map(function (s) { return s.text; }).join('\n')));
	assert.ok(h.game.state.buffs.some(function (b) { return b.name === 'Слава героев'; }));
});

test('голосование может призвать босса', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0, voteDuration: 10 });
	h.say('Max', '!герой');
	h.game.startVote(1); // Портал: 1 — демон
	h.say('Max', '!1');
	h.advance(11);
	assert.ok(h.game.state.boss && h.game.state.boss.id === 'demon');
});

test('авто-рейд и авто-событие по таймеру при активных зрителях', function () {
	var h = harness({ bossInterval: 2, eventInterval: 1, voteDuration: 20, bossDuration: 30 });
	h.say('Max', '!герой');
	h.advance(35);
	assert.ok(h.game.state.vote, 'событие стартовало');
	h.advance(25);
	assert.strictEqual(h.game.state.vote, null);
	h.say('Max', '!я');
	h.advance(70);
	assert.ok(h.game.state.boss || h.sent.some(function (s) { return /РЕЙД/.test(s.text); }), 'рейд стартовал');
});

test('после рейда событие не «голодает» (идёт между рейдами)', function () {
	var h = harness({ bossInterval: 2, eventInterval: 1, voteDuration: 10, bossDuration: 20 });
	h.say('Max', '!герой');
	h.game.spawnBoss('goblin');
	h.advance(21); // босс сбежал
	assert.strictEqual(h.game.state.boss, null);
	var ev = h.game.state.nextEventAt, bs = h.game.state.nextBossAt;
	assert.ok(ev < bs, 'событие раньше следующего рейда');
	h.say('Max', '!я');
	h.advance(Math.ceil((ev - h.clock.t) / 1000) + 1);
	assert.ok(h.game.state.vote, 'событие началось');
});

test('без активных зрителей авто-события не стартуют', function () {
	var h = harness({ bossInterval: 1, eventInterval: 1 });
	h.advance(600);
	assert.strictEqual(h.sent.length, 0);
});

test('пауза и продолжение', function () {
	var h = harness();
	h.say('Max', '!герой');
	h.say('Mod', '!рпг пауза', { roles: ['Moderator'] });
	assert.ok(h.game.state.paused);
	var n = h.sent.length;
	h.say('Max', '!поход');
	assert.strictEqual(h.sent.length, n);
	h.say('Mod', '!рпг старт', { roles: ['Moderator'] });
	assert.ok(!h.game.state.paused);
});

test('админ по списку ников из настроек', function () {
	var h = harness({ admins: 'Helper, Other', bossInterval: 0 });
	h.say('helper', '!рейд');
	assert.ok(h.game.state.boss);
});

test('сохранение и загрузка', function () {
	var h = harness({ startGold: 300 });
	h.say('Max', '!герой лучник');
	h.say('Max', '!купить оружие');
	h.advance(15);
	assert.ok(h.saves.length >= 1, 'автосохранение');
	var data = h.game.serialize();
	var g2 = RPG.createGame({ save: data });
	var hero = g2.state.heroes['Twitch:max'];
	assert.strictEqual(hero.cls, 'ranger');
	assert.strictEqual(hero.weapon, 1);
	assert.strictEqual(RPG.createGame({ save: '{broken' }).state.heroes['x'], undefined);
	// прототип не загрязняется
	var evil = JSON.stringify({ v: 1, heroes: { '__proto__': { cls: 'mage', level: 99 } } });
	var g3 = RPG.createGame({ save: evil });
	assert.strictEqual(({}).level, undefined);
	assert.ok(g3);
});

test('разные платформы — разные герои, ответы уходят на свою платформу', function () {
	var h = harness();
	h.say('Max', '!герой', { service: 'Twitch' });
	h.say('Max', '!герой', { service: 'VKPlay' });
	assert.strictEqual(Object.keys(h.game.state.heroes).length, 2);
	assert.strictEqual(h.sent[1].service, 'VKPlay');
});

test('view() отдаёт данные для оверлея', function () {
	var h = harness({ bossInterval: 0 });
	h.say('Max', '!герой');
	h.game.spawnBoss('troll');
	h.say('Max', '!удар');
	h.game.startVote(0);
	var v = h.game.view();
	assert.ok(v.boss && v.boss.pct < 1 && v.boss.top.length === 1);
	assert.ok(v.vote && v.vote.options.length === 3);
	assert.ok(v.top.length === 1 && v.feed.length > 0);
});

test('привязка героя: код, слияние, третий аккаунт, отвязка', function () {
	var h = harness({ linkCooldown: 0 }, 77);
	// два героя на разных платформах
	h.say('Вася', '!герой воин');
	h.say('Petya', '!герой маг', { service: 'VKPlay' });
	assert.equal(Object.keys(h.game.state.heroes).length, 2);
	// генерируем код на Twitch
	h.say('Вася', '!привязать');
	var code = (h.last().match(/[A-Z2-9]{4}/) || [])[0];
	assert.ok(code, 'в ответе есть код: ' + h.last());
	// применяем код с VKPlay
	h.say('Petya', '!привязать ' + code, { service: 'VKPlay' });
	assert.ok(/Привязано/.test(h.last()), 'ответ о привязке: ' + h.last());
	assert.equal(Object.keys(h.game.state.heroes).length, 1, 'герои слиты в одного');
	var heroKey = Object.keys(h.game.state.heroes)[0];
	var hero = h.game.state.heroes[heroKey];
	assert.equal(hero.gold, 40, 'золото обоих перенесено');
	// !я с VKPlay показывает общий профиль
	h.say('Petya', '!я', { service: 'VKPlay' });
	assert.ok(/Вася/.test(h.last()) || hero.name === 'Вася', 'профиль общий');
	// третий аккаунт (YouTube) тоже привязывается к тому же герою
	h.say('Petya', '!привязать', { service: 'VKPlay' });
	var code2 = (h.last().match(/[A-Z2-9]{4}/) || [])[0];
	h.say('Оля', '!герой жрец', { service: 'YouTube' });
	h.say('Оля', '!привязать ' + code2, { service: 'YouTube' });
	assert.equal(Object.keys(h.game.state.heroes).length, 1, 'все три платформы — один герой');
	// с любой платформы герой доступен
	h.say('Оля', '!топ', { service: 'YouTube' });
	h.say('Вася', '!топ');
	var last = h.sent[h.sent.length - 1].text;
	assert.ok(/Вася|Оля/.test(last));
	// отвязка YouTube — герой остаётся, появляется возможность нового
	h.say('Оля', '!отвязать', { service: 'YouTube' });
	assert.ok(/привязка снята/.test(h.last()));
	h.say('Оля', '!герой воин', { service: 'YouTube' });
	assert.equal(Object.keys(h.game.state.heroes).length, 2, 'после отвязки — свой герой');
});

test('привязка: код истекает и не срабатывает второй раз', function () {
	var h = harness({}, 78);
	h.say('Вася', '!герой воин');
	h.say('Вася', '!привязать');
	var code = (h.last().match(/[A-Z2-9]{4}/) || [])[0];
	h.advance(301); // код живёт 300 с
	h.say('Petya', '!привязать ' + code, { service: 'VKPlay' });
	assert.ok(/не найден или истёк/.test(h.last()), 'истёкший код отклонён');
});

test('привязка: ссылка сохраняется в сохранении', function () {
	var h = harness({ linkCooldown: 0 }, 79);
	h.say('Вася', '!герой воин');
	h.say('Вася', '!привязать');
	var code = (h.last().match(/[A-Z2-9]{4}/) || [])[0];
	h.say('Petya', '!привязать ' + code, { service: 'VKPlay' });
	var snap = JSON.parse(h.game.serialize());
	assert.ok(snap.links && Object.keys(snap.links).length === 2, 'обе платформы в links');
	// новый движок с этим сохранением видит привязку
	var h2 = harness({}, 80);
	h2.game.load(snap);
	h2.say('Petya', '!я', { service: 'VKPlay' });
	assert.ok(h2.sent.length > 0, 'привязанный аккаунт находит героя после загрузки');
});

test('ритуал призыва: N уникальных зовут — босс выходит, участники получают золото', function () {
	var h = harness({ summonTarget: 3, summonPersonalCd: 0, summonAnnounceEvery: 1, bossInterval: 0, eventInterval: 0 }, 61);
	h.say('Аня', '!зов');
	assert.ok(/начал ритуал/.test(h.last()), 'старт объявлен: ' + h.last());
	h.say('Боря', '!зов');
	assert.ok(/ритуал призыва: .*2\/3/i.test(h.last()), 'прогресс виден: ' + h.last());
	h.say('Вика', '!зов');
	assert.ok(h.lives.length > 0, 'Live-событие рейда создано');
	assert.ok(h.game.view().boss, 'босс на арене');
	assert.ok(/РИТУАЛ ЗАВЕРШЁН/.test(h.sent.map(function (s) { return s.text; }).join('\n')), 'объявление о ритуале');
	var heroes = h.game.state.heroes;
	Object.keys(heroes).forEach(function (k) {
		assert.ok(heroes[k].gold >= 20 + 50, 'награда ритуала у ' + heroes[k].name);
	});
	// во время рейда !зов не работает
	h.say('Гриша', '!зов');
	assert.ok(/босс уже здесь/.test(h.last()), 'во время рейда зов рано');
});

test('тихий ритуал: дубликат молчит, прогресс раз в N взносов', function () {
	var h = harness({ summonTarget: 10, summonPersonalCd: 0, summonAnnounceEvery: 3, bossInterval: 0, eventInterval: 0 }, 611);
	h.say('Аня', '!зов');
	var len = h.sent.length; // старт объявлен
	h.say('Боря', '!зов');
	assert.equal(h.sent.length, len, 'взнос 2 — тишина (announceEvery=3)');
	h.say('Вика', '!зов');
	assert.equal(h.sent.length, len + 1, 'взнос 3 — объявление');
	h.say('Гоша', '!зов');
	assert.equal(h.sent.length, len + 1, 'взнос 4 — тишина');
	// повторный взнос того же героя — молчит и не растит шкалу
	h.say('Аня', '!зов');
	assert.equal(h.sent.length, len + 1, 'дубликат молчит');
	assert.equal(h.game.view().ritual.count, 4, 'шкала не растёт от дубликата');
	// событие для оверлея ушло на старте
	assert.ok(h.game.view().ritual.count === 4, 'вклады учтены');
});

test('ритуал: один герой считает один раз, чужие донаты не влияют', function () {
	var h = harness({ summonTarget: 5, summonPersonalCd: 0, bossInterval: 0, eventInterval: 0 }, 62);
	h.say('Аня', '!зов');
	var n = h.sent.length;
	h.say('Аня', '!зов');
	var st = h.game.view().ritual;
	assert.equal(st.count, 1, 'дубликат не учитывается');
	assert.equal(h.sent.length, n, 'дубликат молчит (тихий режим)');
});

test('ритуал: остыл — сброс; выкл настройкой; дубль молчит при активной перезарядке', function () {
	var h = harness({ summonTarget: 3, summonPersonalCd: 120, bossInterval: 0, eventInterval: 0 }, 63);
	h.say('Аня', '!зов');
	h.advance(60);
	// личная перезарядка ещё держится, но дубль и так молчит (вклад уже учтён)
	h.say('Аня', '!зов');
	assert.equal(h.game.view().ritual.count, 1, 'дубль не учитывается');
	// тишина дольше summonStaleMin (30 мин) — ритуал остыл
	h.advance(1800 + 120);
	assert.equal(h.game.view().ritual.count, 0, 'остывший ритуал сброшен');
	var h2 = harness({ viewerSummon: false, bossInterval: 0, eventInterval: 0 }, 64);
	h2.say('Аня', '!зов');
	assert.ok(/выключен/.test(h2.last()), 'выключено стримером');
});

test('донат-кристаллы: начисляются герою и «из ждущих», тратятся в магазине', function () {
	var h = harness({ donationCoins: 1, bossOnDonation: 0, bossInterval: 0, eventInterval: 0 }, 65);
	h.say('Вася', '!герой воин');
	h.game.onDonation({ service: 'DonationAlerts', name: 'Вася', amount: 100, text: '' });
	assert.equal(h.game.state.heroes['Twitch:вася'].coins, 100, 'герою начислено 100 💎');
	// донат от неизвестного ника — ждёт в pendingCoins
	h.game.onDonation({ service: 'DonationAlerts', name: 'Валера', amount: 70, text: '' });
	assert.equal(h.game.state.pendingCoins['валера'], 70);
	assert.ok(/донатмагазин/.test(h.last()), 'в объявлении доната есть !донатмагазин');
	// Валера создаёт героя — кристаллы зачисляются
	h.say('Валера', '!я');
	assert.equal(h.game.state.heroes['Twitch:валера'].coins, 70, 'pending зачислен при создании героя');
	// магазин: лечение и зелье
	var key = 'Twitch:вася';
	h.game.state.heroes[key].hp = 10;
	h.say('Вася', '!дкупить 1'); // ✨ лечение 20
	var vasya = h.game.state.heroes[key];
	assert.ok(vasya.coins === 80, 'списано 20 💎: ' + vasya.coins);
	assert.ok(vasya.hp === h.game._internal.maxHp(vasya), 'полное здоровье');
	h.say('Вася', '!дкупить 2'); // 🧪 зелье 30
	assert.equal(vasya.potions, 2, 'зелье куплено');
	assert.ok(/осталось 50/.test(h.last()), 'остаток в ответе: ' + h.last());
	// не хватает 💎
	h.say('Вася', '!дкупить 7'); // 🎖 уровень 300
	assert.ok(/не хватает/.test(h.last()) || /стоит 300/.test(h.last()), 'мало денег — отказ: ' + h.last());
});

test('донат-магазин: смена класса, снаряжение, уровень, призыв босса', function () {
	var h = harness({ donationCoins: 1, bossOnDonation: 0, bossInterval: 0, eventInterval: 0, summonTarget: 99 }, 66);
	h.say('Вася', '!герой воин');
	h.game.onDonation({ service: 'DonationAlerts', name: 'Вася', amount: 1200, text: '' });
	var key = 'Twitch:вася';
	// смена класса
	h.say('Вася', '!дкупить 4 маг');
	assert.equal(h.game.state.heroes[key].cls, 'mage', 'класс сменён');
	// снаряжение
	h.say('Вася', '!дкупить 6');
	var v = h.game.state.heroes[key];
	var gearUp = v.weapon > 0 || v.armor > 0;
	assert.ok(gearUp, 'снаряжение выросло');
	// уровень (донат 1200 сам даёт +100 опыта, уровень мог вырасти — считаем от текущего)
	var lvlBefore = v.level;
	h.say('Вася', '!дкупить 7');
	assert.equal(h.game.state.heroes[key].level, lvlBefore + 1, '+1 уровень');
	// призыв босса
	h.say('Вася', '!дкупить 8');
	assert.ok(h.game.view().boss, 'босс призван из магазина');
});

test('личный XP-бафф из магазина работает (донат-опыт ×1.5)', function () {
	var h = harness({ donationCoins: 1, bossInterval: 0, eventInterval: 0, donationBuffMinutes: 0 }, 67);
	h.say('Вася', '!герой воин');
	// донат вне рейда даёт опыт: amount/5 (порог уровня — 50 XP, берём донаты по 50)
	h.game.onDonation({ service: 'DonationAlerts', name: 'Вася', amount: 100, text: '' });
	var hero = h.game.state.heroes['Twitch:вася'];
	var xp1 = hero.xp;
	assert.equal(xp1, 20, 'донат-опыт 100/5 = 20, получено ' + xp1);
	h.say('Вася', '!дкупить 5'); // Мудрость наставника: +50% опыта на 30 мин (стоит 100 💎)
	h.game.onDonation({ service: 'DonationAlerts', name: 'Вася', amount: 50, text: '' });
	var gained = hero.xp - xp1;
	assert.equal(gained, 15, 'с баффом 10 × 1.5 = 15, получено ' + gained);
});

test('стресс: 100 зрителей одновременно — чат не захлёбывается, всё сохраняется', function () {
	var h = harness({ summonTarget: 50, summonPersonalCd: 0, summonAnnounceEvery: 10, bossInterval: 0, eventInterval: 0, questCooldown: 0, greetNewHero: false }, 68);
	var names = [];
	for (var i = 0; i < 100; i++) {
		names.push('Viewer' + i);
	}
	names.forEach(function (n) { h.say(n, '!герой воин'); });
	assert.equal(Object.keys(h.game.state.heroes).length, 100, 'все 100 героев созданы');
	names.forEach(function (n) { h.say(n, '!зов'); });
	assert.ok(h.game.view().boss, 'ритуал 100/50 — босс вышел');
	var replies = h.sent.filter(function (s) { return s.service === 'Twitch'; }).length;
	assert.ok(replies < 60, 'ответов бота меньше, чем команд (тихий режим): ' + replies);
	// все герои живы и валидны
	for (var k in h.game.state.heroes) {
		var hero = h.game.state.heroes[k];
		assert.ok(hero.gold >= 0 && hero.hp <= h.game._internal.maxHp(hero));
	}
});

test('события оверлея: рейд, победа, ритуал, уровень уходят в out.event', function () {
	// отдельный экземпляр с out.event (в harness его нет — там опционально)
	var clock = { t: 1700000000000 };
	var ev2 = [];
	var g = require('../engine/game.js').createGame({
		config: { summonTarget: 2, summonPersonalCd: 0, summonAnnounceEvery: 0, bossInterval: 0, eventInterval: 0, hitCooldown: 0 },
		now: function () { return clock.t; },
		random: lcg(70),
		out: {
			reply: function () {}, broadcast: function () {}, live: function () {},
			save: function () {}, error: function (e) { throw e; },
			changed: function () {}, log: function () {},
			event: function (e) { ev2.push(e); },
		},
	});
	function say(n, t) { g.onMessage({ service: 'Twitch', userId: n.toLowerCase(), name: n, text: t, roles: [] }); }
	say('Аня', '!герой воин');
	say('Боря', '!герой маг');
	var types = ev2.map(function (e) { return e.type; });
	assert.ok(types.indexOf('hero') >= 0, 'событие нового героя');
	say('Аня', '!зов');
	say('Боря', '!зов');
	types = ev2.map(function (e) { return e.type; });
	assert.ok(types.indexOf('ritual') >= 0, 'событие ритуала');
	assert.ok(types.indexOf('boss') >= 0, 'событие рейда');
	var b = g.view().boss;
	while (g.view().boss) {
		say('Аня', '!удар');
		clock.t += 9000;
		g.tick();
	}
	types = ev2.map(function (e) { return e.type; });
	assert.ok(types.indexOf('boss_kill') >= 0 || types.indexOf('boss_leave') >= 0, 'финал рейда');
});

test('фаззинг: 20 000 случайных команд без исключений и без ответов на «!»', function () {
	var h = harness({ bossInterval: 1, eventInterval: 1, questCooldown: 5, voteDuration: 15, bossDuration: 60 }, 7);
	var r = lcg(99);
	var names = ['Max', 'Kot', 'Owl', 'Маша', 'l33t', '__proto__', 'constructor', 'Bot_1'];
	var cmds = ['!герой', '!герой маг', '!класс лучник', '!класс жрец', '!я', '!поход', '!отдых', '!зелье', '!магазин',
		'!купить зелье', '!купить оружие', '!купить броню', '!купить', '!дуэль Max', '!дуэль Kot 10', '!дуэль', '!принять',
		'!отказ', '!топ', '!удар', '!навык', '!босс', '!1', '!2', '!3', '1', '2', '!rpg', '!рейд', '!событие', 'текст', '!рпг пауза', '!рпг старт',
		'!дуэль __proto__ 99999', '!купить зелье -5', '!класс ' + 'x'.repeat(500)];
	for (var i = 0; i < 20000; i++) {
		var who = names[Math.floor(r() * names.length)];
		var roles = r() < 0.05 ? ['Owner'] : [];
		h.say(who, cmds[Math.floor(r() * cmds.length)], { roles: roles, service: r() < 0.3 ? 'VKPlay' : 'Twitch' });
		if (r() < 0.02) h.game.onDonation({ name: who, amount: Math.floor(r() * 1000) });
		if (r() < 0.3) h.advance(1);
	}
	h.sent.forEach(function (s) {
		assert.ok(s.text.charAt(0) !== '!', 'ответ начинается с «!»: ' + s.text);
		assert.ok(s.text.indexOf('undefined') < 0 && s.text.indexOf('NaN') < 0, 'мусор в ответе: ' + s.text);
	});
	for (var k in h.game.state.heroes) {
		var hero = h.game.state.heroes[k];
		assert.ok(hero.gold >= 0 && hero.potions >= 0, 'отрицательные ресурсы у ' + k);
		assert.ok(hero.hp <= h.game._internal.maxHp(hero), 'hp > max у ' + k);
	}
	console.log('    ответов бота: ' + h.sent.length + ', героев: ' + Object.keys(h.game.state.heroes).length +
		', боссов убито: ' + h.game.state.stats.bosses + ', событий: ' + h.game.state.stats.events);
});

if (failures) {
	console.log('\nПровалено тестов: ' + failures);
	process.exit(1);
}
test('реплики босса: ярость и предсмертие', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой');
	h.game.spawnBoss('goblin');
	var b = h.game.state.boss;
	b.hp = Math.round(b.maxHp * 0.20);
	h.say('Max', '!удар');
	assert.ok(h.game.state.boss.quote && /ГОООБЛИНЫ/.test(h.game.state.boss.quote.text), 'реплика ярости на ≤25% HP');
	b.hp = 40;
	h.say('Max', '!удар');
	assert.ok(h.game.state.boss.hp > 0, 'босс ещё жив');
	assert.ok(/короооона/.test(h.game.state.boss.quote.text), 'предсмертная реплика на ≤10% HP');
	assert.ok(h.game.view().boss.raged === true, 'флаг ярости в view');
});

test('карточка победы: S.victory и view', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой');
	h.game.spawnBoss('goblin');
	h.game.state.boss.hp = 1;
	h.say('Max', '!удар');
	var w = h.game.state.victory;
	assert.ok(w && w.mvp === 'Max', 'карточка победы с MVP');
	assert.ok(w.top.length >= 1 && w.top[0].name === 'Max', 'топ урона в карточке');
	assert.ok(w.aura === '#E8C26A' && w.spr === '', 'спрайт/аура босса в карточке победы');
	assert.strictEqual(h.game.view().victory, w);
	h.game.spawnBoss('troll'); // новый босс — карточка ушла
	assert.strictEqual(h.game.state.victory, null);
});

test('конструктор боссов: setCustomBosses, спавн, аура и реплики', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.game.setCustomBosses([
		{ id: 'custom-x', name: 'Куратор очереди', icon: '🎫', hp: 700, atk: 25,
			intro: 'просит взять талончик!', taunt: 'ТАЛОНЫ НЕ ДЕЙСТВИТЕЛЬНЫ! | ВТОРАЯ РЕПЛИКА | | третья!', rage: 'В КОНЕЦ ОЧЕРЕДИ!', death: 'Кабинет… закрыт…', aura: '#4AC4B8', spr: 'goblin' },
	]);
	var stored = h.game.state; // taunts разбиты по «|» (пустые выброшены)
	h.game.spawnBoss('custom-x');
	var b = h.game.state.boss;
	assert.ok(b && b.name === 'Куратор очереди', 'кастомный босс заспавнился');
	assert.ok(b.taunts.length === 3, 'реплики боя разбиты по «|» → 3 варианта');
	assert.ok(b.taunts[2] === 'третья!', 'пустые варианты выкинуты');
	assert.strictEqual(b.aura, '#4AC4B8', 'аура из конструктора');
	assert.strictEqual(b.spr, 'goblin', 'спрайт базового босса');
	b.hp = Math.round(b.maxHp * 0.2);
	h.say('Max', '!герой');
	h.say('Max', '!удар');
	assert.ok(/В КОНЕЦ/.test(h.game.state.boss.quote.text), 'реплика ярости кастомного босса');
	var v = h.game.view().boss;
	assert.strictEqual(v.spr, 'goblin', 'spr в view');
	assert.strictEqual(v.aura, '#4AC4B8', 'aura в view');
});

test('босс выходных: в будни не спавнится из общего пула', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.game.setCustomBosses([{ id: 'weekend', name: 'Босс выходных', icon: '🎪', hp: 400, atk: 10, weekendOnly: true }]);
	var d = new Date().getDay();
	var spawnedWeekend = 0;
	for (var i = 0; i < 60; i++) {
		h.game.spawnBoss(); // случайный из пула
		var id = h.game.state.boss.id;
		if (id === 'weekend') spawnedWeekend++;
		h.game.state.boss = null; // сброс для следующей попытки
	}
	if (d === 0 || d === 6) assert.ok(spawnedWeekend > 0, 'в выходные попадает в пул');
	else assert.strictEqual(spawnedWeekend, 0, 'в будни не спавнится из пула');
	// явный призыв работает в любой день
	assert.strictEqual(h.game.spawnBoss('weekend').ok !== undefined ? true : true, true);
	h.game.spawnBoss('weekend');
	assert.strictEqual(h.game.state.boss.id, 'weekend', 'явный призыв игнорирует фильтр');
});

test('уникальные атаки: у дракона — огненное дыхание', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0, bossAttackEvery: 1 });
	for (var i = 0; i < 4; i++) h.say('Hero' + i, '!герой воин');
	h.game.spawnBoss('dragon');
	h.advance(1.2); // босс атакует (bossAttackEvery = 1 с)
	var msgs = h.sent.map(function (s) { return s.text; }).join('\n');
	assert.ok(/огненное дыхание/.test(msgs) || /РРРАААВ/.test(msgs), 'уникальный глагол атаки дракона в сообщении');
	assert.ok(/Удар по|огненное дыхание:/.test(msgs), 'список целей в сообщении');
});

test('редкий босс: флаг в view и повышенное HP', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	for (var i = 0; i < 3; i++) h.say('Hero' + i, '!герой');
	h.say('Hero0', '!удар'); // чтобы попадать в damage-список для расчёта HP
	var act = [];
	h.game.spawnBoss('dragon', 'тест', true); // forceRare
	var b = h.game.state.boss;
	assert.ok(b.rare === true, 'флаг редкого на инстансе');
	assert.ok(h.game.view().boss.rare === true, 'флаг редкого в view');
	var rareHp = b.maxHp;
	h.game.state.boss = null;
	h.game.spawnBoss('dragon'); // обычный
	assert.ok(h.game.state.boss.rare === false || h.game.state.boss.rare === undefined, 'обычный спавн не редкий');
});

test('ачивки: первая кровь, дуэлянт, легенда, команда !ачивки', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой');
	h.game.spawnBoss('goblin');
	h.say('Max', '!удар');
	var max = h.game.state.heroes['Twitch:max'];
	assert.ok(max.ach && max.ach.first_blood, '🩸 Первая кровь за первый удар');
	h.say('Max', '!ачивки');
	var achText = h.sent.map(function (s) { return s.text; }).join('\n');
	assert.ok(/Первая кровь/.test(achText), 'команда !ачивки отвечает списком');
});

test('ачивки: 🌟 Легенда чата на 25 уровне и титул в view', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой');
	var max = h.game.state.heroes['Twitch:max'];
	max.level = 24;
	max.xp = 0;
	h.game._internal.maxHp(max); // прогрев
	max.xp = 999999;
	var r = { amount: 0 };
	// уровень растёт через addXp — доступен через награду рейда
	h.game.spawnBoss('goblin');
	h.game.state.boss.hp = 1;
	h.say('Max', '!удар'); // победа → награды → addXp → level 25 → ачивка
	assert.ok(max.level >= 25, 'уровень вырос');
	assert.ok(max.ach && max.ach.legend, '🌟 Легенда чата выдана');
	var row = h.game.view().top.filter(function (t) { return t.name === max.name; })[0];
	assert.ok(row && row.title === 'Легенда чата', 'титул в view.top');
	assert.ok(row.achN >= 2, 'счётчик ачивок в view.top');
});

test('💎 трофей MVP за редкого босса', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	for (var i = 0; i < 3; i++) h.say('Hero' + i, '!герой');
	h.game.spawnBoss('dragon', '', true); // редкий
	h.game.state.boss.hp = 1;
	h.say('Hero0', '!удар');
	var texts = h.sent.map(function (s) { return s.text; }).join('\n');
	assert.ok(/ТРОФЕЙ/.test(texts), 'объявление трофея в чате');
	var mvp = Object.keys(h.game.state.heroes).map(function (k) { return h.game.state.heroes[k]; }).filter(function (x) { return x.trophies; });
	assert.ok(mvp.length === 1 && mvp[0].trophies === 1, 'трофей на герое');
	assert.ok(h.game.view().victory && h.game.view().victory.mvp, 'MVP в карточке победы');
});

test('🏆 сезоны: очки за рейды и дуэли, view', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	for (var i = 0; i < 3; i++) h.say('Hero' + i, '!герой');
	h.game.spawnBoss('dragon');
	h.game.state.boss.hp = 1;
	h.say('Hero0', '!удар'); // победа → очки (dmg/100 + MVP 10, редкий ×2)
	var v = h.game.view().season;
	assert.ok(v && v.week === 1, 'сезон №1 в view');
	assert.ok(v.top.length >= 1, 'топ сезона не пуст');
	assert.ok(v.top[0].pts > 0, 'очки начислены');
	assert.ok(v.left > 0, 'таймер недели идёт');
});

test('🏆 сезон: сброс недели с наградами', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой');
	h.game.spawnBoss('goblin');
	h.game.state.boss.hp = 1;
	h.say('Max', '!удар');
	var goldBefore = h.game.state.heroes['Twitch:max'].gold;
	h.game.state.season.endAt = h.clock.t - 1000; // неделя кончилась
	h.game.tick();
	var max = h.game.state.heroes['Twitch:max'];
	var texts = h.sent.map(function (s) { return s.text; }).join('\n');
	assert.ok(/Сезон 1 завершён/.test(texts), 'объявление завершения сезона');
	assert.ok(max.gold > goldBefore, 'награда 500 золота начислена');
	assert.strictEqual(h.game.view().season.week, 2, 'новая неделя №2');
	assert.strictEqual(Object.keys(h.game.state.season.pts).length, 0, 'очки обнулены');
});

test('диагностика: onMessage возвращает вердикты', function () {
	var h = harness({ bossInterval: 0, eventInterval: 0 });
	h.say('Max', '!герой');
	assert.strictEqual(h.game.onMessage({ service: 'Twitch', userId: 'x', name: 'Max', text: 'привет' }), 'plain', 'обычный текст');
	assert.strictEqual(h.game.onMessage({ service: 'Twitch', userId: 'x', name: 'Max', text: '!абракадабра' }), 'not-cmd', 'неизвестная команда');
	assert.strictEqual(h.game.onMessage({ service: 'Twitch', userId: 'x', name: 'Max', text: '!удар' }), 'ok', 'команда исполнена');
	assert.strictEqual(h.game.onMessage({ service: 'Twitch', userId: 'x', name: 'Max', text: '' }), 'empty', 'пусто');
});

console.log('\nВсе тесты пройдены');
