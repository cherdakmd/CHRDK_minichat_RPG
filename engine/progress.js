/*
 * Chat RPG v2 — прогресс: 🏅 ачивки героев, 💎 трофеи MVP, 🏆 сезоны
 * (недельный лидерборд с подиумом и наградами).
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGProgress = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, rnd = env.rnd, S = env.S, io = env.io;
		var dict = U.dict;

		/* ---------------- 🏅 ачивки */
		function grantAch(h, id) {
			h.ach = h.ach || {};
			if (h.ach[id]) return;
			var def = null;
			C.achievements.forEach(function (a) { if (a.id === id) def = a; });
			if (!def) return;
			h.ach[id] = now();
			io.broadcast('🏅 ' + h.name + ' получает ачивку ' + def.icon + ' «' + def.name + '»! (' + def.desc + ')');
			io.log('ach', '🏅 ' + h.name + ' — ' + def.icon + ' ' + def.name);
			io.eventEmit('ach', def.icon + ' Новая ачивка!', h.name + ' — ' + def.name);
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

		// лучшая ачивка героя (для карточки в «Топе» оверлея)
		function bestAch(h) {
			var best = null;
			C.achievements.forEach(function (a) { if (h.ach && h.ach[a.id] && (!best || a.tier > best.tier)) best = a; });
			return best;
		}

		/* ---------------- 🏆 сезоны */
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
				if (r.h) env.heroes.addGold(r.h, rewards[i]); // 🏆 награда сезона
				return medals[i] + ' ' + (r.h ? r.h.name : r.key) + ' — ' + r.pts + ' очк.';
			});
			if (rows.length) {
				io.broadcast('🏆 Сезон ' + S.season.week + ' завершён! ' + lines.join(' · ') +
					'. Награда: 500/300/150 💰 — новый сезон начался!');
				io.eventEmit('season', '🏆 Сезон завершён!', rows.length ? (rows[0].h ? rows[0].h.name : rows[0].key) + ' — чемпион недели' : '');
				io.log('season', '🏆 Сезон ' + S.season.week + ': ' + lines.join(', '));
			}
			S.season.week++;
			S.season.endAt = t + seasonEndMs();
			S.season.pts = dict();
			io.changed();
		}

		/* ---------------- 🏅 команда !ачивки */
		var H = {};
		H.achs = function (ctx) {
			var h = env.heroes.heroOf(ctx);
			if (!h) return;
			var list = [];
			C.achievements.forEach(function (a) { if (h.ach && h.ach[a.id]) list.push(a.icon + ' ' + a.name); });
			io.reply(ctx, '🏅 ' + h.name + ': ' + (list.length ? list.join(', ') : 'ачивок пока нет — вперёд за «Первой кровью»!') +
				(h.trophies ? ' · 💎 трофеев: ' + h.trophies : ''));
		};

		return { H: H, grantAch: grantAch, achCheck: achCheck, bestAch: bestAch, seasonEndMs: seasonEndMs, seasonPts: seasonPts, seasonTick: seasonTick };
	}

	return { create: create };
}));
