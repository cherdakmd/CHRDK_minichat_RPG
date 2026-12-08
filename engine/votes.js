/*
 * Chat RPG v2 — события с голосованием: !событие, голоса «!1/!2/!3»
 * и «1/2/3» без префикса, эффекты (бафф/награда/урон/азарт/босс).
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGVotes = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, rnd = env.rnd, S = env.S, io = env.io;
		var heroes = env.heroes, buffs = env.buffs;
		var fmtSec = U.fmtSec, dict = U.dict;
		var pick = heroes.pick, heroOf = heroes.heroOf, newHero = heroes.newHero;
		var maxHp = heroes.maxHp, addXp = heroes.addXp, addGold = heroes.addGold;
		var addBuff = buffs.addBuff, buffDesc = buffs.buffDesc;

		function startVote(idx) {
			if (S.vote) return false;
			if (idx === undefined || idx === null || !C.events[idx]) {
				var pool = [];
				for (var i = 0; i < C.events.length; i++) if (S.lastEvents.indexOf(i) < 0) pool.push(i);
				idx = pick(pool.length ? pool : [0]);
			}
			io.eventEmit('vote', '📜 ' + C.events[idx].title, 'Голосование началось — !1 !2 !3');
			S.lastEvents.push(idx);
			if (S.lastEvents.length > Math.min(5, C.events.length - 1)) S.lastEvents.shift();
			var ev = C.events[idx];
			S.vote = {
				idx: idx, title: ev.title, text: ev.text,
				options: ev.options.map(function (o) { return { label: o.label, votes: 0 }; }),
				voters: dict(), endsAt: now() + cfg.voteDuration * 1000,
			};
			io.broadcast('📜 Событие «' + ev.title + '»: ' + ev.text + ' Голосуйте: ' +
				ev.options.map(function (o, i) { return '!' + (i + 1) + ' ' + o.label; }).join(' · ') + ' (' + fmtSec(cfg.voteDuration) + ')');
			io.live('Событие: ' + ev.title, ev.text);
			io.log('vote', '📜 Событие: ' + ev.title);
			io.changed();
			return true;
		}

		function castVote(ctx, n) {
			var v = S.vote;
			if (!v || n < 1 || n > v.options.length) return;
			var h = heroOf(ctx);
			if (!h) {
				h = newHero(ctx, 'warrior');
				io.log('hero', '🆕 ' + h.name + ' вступает в игру (голосованием)');
			}
			var prev = v.voters[h.key];
			if (prev === n - 1) return;
			if (prev !== undefined) v.options[prev].votes--;
			v.voters[h.key] = n - 1;
			v.options[n - 1].votes++;
			io.changed();
		}

		function applyEffect(eff, keys) {
			if (!eff) return '';
			var heroesList = keys.map(function (k) { return S.heroes[k]; }).filter(Boolean);
			switch (eff.type) {
				case 'buff': {
					var b = addBuff(eff.buff);
					io.log('buff', '✨ Эффект «' + b.name + '»: ' + buffDesc(b));
					return 'Эффект «' + b.name + '» на ' + eff.buff.minutes + ' мин: ' + buffDesc(b) + '.';
				}
				case 'reward': {
					var bits = [], xpShown = 0;
					heroesList.forEach(function (h) {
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
				}
				case 'hurt':
					heroesList.forEach(function (h) {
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
				io.broadcast('📜 Никто не проголосовал — событие «' + v.title + '» прошло мимо.');
				io.log('vote', '📜 «' + v.title + '»: без голосов');
				io.changed();
				return;
			}
			var win = pick(best), opt = C.events[v.idx].options[win];
			var winners = [], others = [];
			for (var k in v.voters) (v.voters[k] === win ? winners : others).push(k);
			var res = applyEffect(opt.effect, winners);
			others.forEach(function (k) { if (S.heroes[k]) addXp(S.heroes[k], 5); });
			io.broadcast('📜 «' + v.title + '»: выбрали «' + opt.label + '» (' + max + ' из ' + total + '). ' + opt.result + (res ? ' ' + res : ''));
			io.log('vote', '📜 «' + v.title + '» → ' + opt.label);
			if (opt.effect && opt.effect.type === 'boss') env.bosses.spawnBoss(opt.effect.bossId, 'по итогам голосования');
			io.changed();
		}

		var H = {};
		H.event = function (ctx) {
			if (!env.commands.isAdmin(ctx)) return;
			if (!startVote()) io.reply(ctx, 'голосование уже идёт');
		};

		return { H: H, startVote: startVote, castVote: castVote, finishVote: finishVote };
	}

	return { create: create };
}));
