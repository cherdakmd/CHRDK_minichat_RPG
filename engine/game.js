/*
 * Chat RPG v2 — игровой движок (фасад).
 *
 * Чистая логика без DOM и сети: на вход — сообщения чата и донаты,
 * на выход — вызовы out.reply / out.broadcast / out.live / out.log.
 * Время и случайность подставляются снаружи (удобно для тестов).
 *
 * Архитектура v2: подсистемы собираются в общем контексте env
 * (engine/heroes.js, buffs.js, progress.js, quests.js, combat.js,
 * bosses.js, votes.js, commands.js, state.js, view.js). Каждая
 * регистрирует свои команды чата в env.handlers.
 *
 *   var game = ChatRPG.createGame({ config, save, out, now, random });
 *   game.onMessage({ service, userId, name, text, roles });  // → вердикт
 *   game.onDonation({ service, name, amount, text });
 *   setInterval(game.tick, 1000);
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(
			require('./util.js'), require('./content.js'), require('./buffs.js'),
			require('./heroes.js'), require('./progress.js'), require('./quests.js'),
			require('./combat.js'), require('./bosses.js'), require('./votes.js'),
			require('./commands.js'), require('./state.js'), require('./view.js'));
	else
		root.ChatRPG = factory(root.ChatRPGUtil, root.ChatRPGContent, root.ChatRPGBuffs,
			root.ChatRPGHeroes, root.ChatRPGProgress, root.ChatRPGQuests,
			root.ChatRPGCombat, root.ChatRPGBosses, root.ChatRPGVotes,
			root.ChatRPGCommands, root.ChatRPGState, root.ChatRPGView);
}(typeof self !== 'undefined' ? self : this, function (U, C, Buffs, Heroes, Progress, Quests, Combat, Bosses, Votes, Commands, State, View) {
	'use strict';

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
		greetNewHero: true,       // отвечать на !герой при создании героя
		summonTarget: 12,         // сколько уникальных зрителей нужно для ритуала
		summonPersonalCd: 120,    // сек между взносами !зов одного героя
		summonStaleMin: 30,       // мин без взносов — ритуал остывает и сбрасывается
		summonReward: 50,         // золото каждому участнику удачного ритуала
		summonAnnounceEvery: 4,   // объявлять прогресс ритуала каждые N взносов (0 — только итог)
		admins: '',               // доп. админы через запятую (владелец и модеры — всегда)
	};

	function createGame(opts) {
		opts = opts || {};
		var cfg = U.merge(DEFAULTS, opts.config);
		var now = opts.now || function () { return Date.now(); };
		var rnd = opts.random || Math.random;
		var out = opts.out || {};

		var env = {
			C: C, cfg: cfg, now: now, rnd: rnd, out: out,
			S: {},          // состояние заполнит state.init() ниже
			handlers: {},   // сюда подсистемы кладут свои команды
		};

		/* ---------------- вывод (единая точка) */
		var io = {
			tagged: function (text) { return cfg.tag ? cfg.tag + ' ' + text : text; },
			reply: function (ctx, text) { if (out.reply) out.reply(ctx.service, io.tagged('@' + ctx.name + ' ' + text)); },
			say: function (service, text) { if (out.reply) out.reply(service, io.tagged(text)); },
			broadcast: function (text) { if (out.broadcast) out.broadcast(io.tagged(text)); },
			live: function (title, message) { if (out.live) out.live(title, message); },
			log: function (kind, text) {
				var e = { kind: kind, text: text, ts: now() };
				env.S.feed.unshift(e);
				if (env.S.feed.length > 40) env.S.feed.length = 40;
				if (out.log) out.log(e);
				io.changed();
			},
			// событие для всплывашек оверлея (крупные моменты)
			eventEmit: function (type, title, text) {
				if (out.event) out.event({ type: type, title: title, text: text, ts: now() });
			},
			changed: function () {
				env.S.dirty = true;
				if (out.changed) out.changed();
			},
		};
		env.io = io;

		/* ---------------- подсистемы (порядок = зависимости) */
		env.buffs = Buffs.create(env);
		env.heroes = Heroes.create(env);
		env.progress = Progress.create(env);
		env.quests = Quests.create(env);
		env.combat = Combat.create(env);
		env.bosses = Bosses.create(env);
		env.votes = Votes.create(env);
		env.state = State.create(env);
		env.state.init(now());          // заполнить S начальными полями
		env.commands = Commands.create(env);
		env.view = View.create(env);

		// реестр команд: все подсистемы складывают сюда свои обработчики
		[env.heroes, env.quests, env.combat, env.bosses, env.votes, env.progress, env.commands]
			.forEach(function (m) { if (m.H) Object.keys(m.H).forEach(function (k) { env.handlers[k] = m.H[k]; }); });

		if (opts.save) env.state.load(opts.save);

		/* ---------------- пульс игры */
		function tick() {
			var t = now(), S = env.S;
			env.progress.seasonTick(t); // 🏆 неделя закончилась → подиум и новая неделя
			env.combat.expire(t);       // дуэли, которые никто не принял
			env.buffs.expire(t);        // истёкшие баффы
			// коды привязки живут недолго
			for (var ck in S.linkCodes) if (S.linkCodes[ck].expires <= t) delete S.linkCodes[ck];
			env.bosses.expireRitual(t); // остывший ритуал призыва

			if (!S.paused) {
				var b = S.boss;
				if (b) {
					if (t >= b.endsAt) env.bosses.finishBoss(false);
					else {
						if (t >= b.nextAttackAt) {
							b.nextAttackAt = t + cfg.bossAttackEvery * 1000;
							env.bosses.bossAttack();
						}
						if (S.boss && t >= b.nextSummaryAt) {
							b.nextSummaryAt = t + cfg.summaryEvery * 1000;
							if (b.hitsSinceSummary > 0) io.broadcast(env.bosses.bossSummary());
							else io.broadcast(b.icon + ' Босс «' + b.name + '» всё ещё здесь (❤ ' + U.bar(b.hp, b.maxHp) + ')! Пишите !удар — осталось ' + U.fmtSec((b.endsAt - t) / 1000));
							b.hitsSinceSummary = 0;
						}
					}
				}
				if (S.vote && t >= S.vote.endsAt) env.votes.finishVote();

				if (!S.boss && !S.vote) {
					var act = env.bosses.activeHeroes().length;
					if (cfg.bossInterval > 0 && t >= S.nextBossAt) {
						if (act > 0) env.bosses.spawnBoss(null, '');
						else S.nextBossAt = t + 60000;
					} else if (cfg.eventInterval > 0 && t >= S.nextEventAt) {
						if (act > 0) env.votes.startVote();
						else S.nextEventAt = t + 60000;
					}
				}
			}

			if (S.dirty && t - S.lastSave > 10000 && out.save) {
				S.lastSave = t;
				S.dirty = false;
				out.save(env.state.serialize());
			}
		}

		/* ---------------- публичный API */
		return {
			onMessage: env.commands.onMessage,
			onDonation: env.commands.onDonation,
			tick: tick,
			view: env.view.view,
			serialize: env.state.serialize,
			load: env.state.load,
			spawnBoss: env.bosses.spawnBoss,
			startVote: env.votes.startVote,
			setCustomBosses: env.bosses.setCustomBosses,
			config: cfg,
			state: env.S,
			_internal: { maxHp: env.heroes.maxHp, atk: env.heroes.atk, def: env.heroes.def, xpNeed: env.heroes.xpNeed, keyOf: env.heroes.keyOf },
		};
	}

	return {
		createGame: createGame,
		DEFAULTS: DEFAULTS,
		ALIASES: Commands.ALIASES,   // словарь синонимов (для документации и тестов)
		content: C,
		fmtSec: U.fmtSec,
		version: '2.5.0',
	};
}));
