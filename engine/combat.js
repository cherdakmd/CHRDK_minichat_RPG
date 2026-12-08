/*
 * Chat RPG v2 — дуэли: !дуэль Ник [ставка], !принять, !отказ.
 * Матч до двух побед в раундах, ставка золотом, очки сезона.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGCombat = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var cfg = env.cfg, now = env.now, rnd = env.rnd, S = env.S, io = env.io;
		var heroes = env.heroes, progress = env.progress;
		var fmtSec = U.fmtSec;
		var cls = heroes.cls, atk = heroes.atk;
		var ensureHero = heroes.ensureHero, heroOf = heroes.heroOf, isDown = heroes.isDown;
		var checkRevive = heroes.checkRevive, findHeroByName = heroes.findHeroByName;
		var cdLeft = heroes.cdLeft, startCd = heroes.startCd, warnOnce = heroes.warnOnce;
		var downWarn = heroes.downWarn, addXp = heroes.addXp, levelNote = heroes.levelNote;

		var H = {};

		H.duel = function (ctx, args) {
			var e = ensureHero(ctx), h = e.hero;
			if (!args[0]) return io.reply(ctx, 'кого вызываем? Пример: !дуэль Ник 50 (ставка необязательна)');
			if (isDown(h)) return downWarn(ctx, h);
			var target = findHeroByName(args[0], ctx.service);
			if (!target) return io.reply(ctx, 'героя «' + String(args[0]).replace(/^@/, '') + '» нет. Пусть сначала напишет !герой');
			if (target.key === h.key) return io.reply(ctx, 'с собой драться — только в зеркале 🪞');
			var left = cdLeft(h, 'duel', cfg.duelCooldown);
			if (left > 0) {
				if (warnOnce(h, 'duel')) io.reply(ctx, 'следующий вызов через ' + fmtSec(left));
				return;
			}
			checkRevive(target);
			if (isDown(target)) return io.reply(ctx, target.name + ' сейчас без сознания — нечестно');
			var stake = Math.max(0, parseInt(args[1], 10) || 0);
			if (stake > h.gold) return io.reply(ctx, 'ставка больше твоего золота (' + h.gold + ' 💰)');
			if (stake > target.gold) return io.reply(ctx, 'у ' + target.name + ' столько нет (' + target.gold + ' 💰)');
			startCd(h, 'duel');
			S.duels[target.key] = { from: h.key, stake: stake, expires: now() + 60000 };
			io.log('duel', '⚔ ' + h.name + ' вызывает ' + target.name + (stake ? ' (ставка ' + stake + ' 💰)' : ''));
			io.say(target.service, '@' + target.name + ' ' + h.name + ' (' + cls(h).icon + ' ур. ' + h.level + ') вызывает тебя на дуэль' +
				(stake ? ', ставка ' + stake + ' 💰' : '') + '! !принять или !отказ — 60 с');
			io.changed();
		};

		H.accept = function (ctx) {
			var h = heroOf(ctx);
			var d = h && S.duels[h.key];
			if (!d) return;
			delete S.duels[h.key];
			var a = S.heroes[d.from];
			if (!a) return;
			checkRevive(a);
			if (isDown(h) || isDown(a)) return io.reply(ctx, 'дуэль сорвалась: кто-то из бойцов без сознания');
			var stake = Math.min(d.stake, a.gold, h.gold);
			var wa = 0, wb = 0, rounds = [];
			while (wa < 2 && wb < 2) {
				var ra = atk(a) * (0.7 + rnd() * 0.6) + heroes.def(a) * 0.5 + (rnd() < cls(a).crit ? atk(a) : 0);
				var rb = atk(h) * (0.7 + rnd() * 0.6) + heroes.def(h) * 0.5 + (rnd() < cls(h).crit ? atk(h) : 0);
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
			progress.seasonPts(win.key, 8); // 🏆 очки сезона за дуэль
			progress.achCheck(win); // 🤺 Мастер дуэлей
			S.stats.duels++;
			var score = Math.max(wa, wb) + ':' + Math.min(wa, wb);
			var text = '⚔ Дуэль ' + a.name + ' vs ' + h.name + ' — ' + score + ', побеждает ' + win.name + '! +' + r.amount + ' XP' +
				(stake ? ', +' + stake + ' 💰' : '') + levelNote(win, r);
			io.log('duel', '🏅 ' + win.name + ' победил ' + lose.name + ' в дуэли (' + score + ')');
			io.eventEmit('duel', '🏅 Дуэль!', win.name + ' победил ' + lose.name + ' (' + score + ')');
			io.say(ctx.service, text);
			if (a.service !== ctx.service) io.say(a.service, text);
			if (stake >= 100) io.live('Дуэль: ' + win.name + ' победил!', 'Выигрыш ' + stake + ' золота у ' + lose.name);
			io.changed();
		};

		H.decline = function (ctx) {
			var h = heroOf(ctx);
			var d = h && S.duels[h.key];
			if (!d) return;
			delete S.duels[h.key];
			var a = S.heroes[d.from];
			if (a) io.say(a.service, '@' + a.name + ' ' + h.name + ' отказался от дуэли 🐔');
			io.changed();
		};

		// тик: дуэли, которые никто не принял
		function expire(t) {
			for (var k in S.duels) if (S.duels[k].expires <= t) { delete S.duels[k]; io.changed(); }
		}

		return { H: H, expire: expire };
	}

	return { create: create };
}));
