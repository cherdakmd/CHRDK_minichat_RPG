/*
 * Chat RPG v2 — снимок для оверлея и пульта: view(state).
 * Ежесекундно уходит по SSE, поэтому только лёгкие проекции.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGView = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, S = env.S;
		var heroes = env.heroes, progress = env.progress, bosses = env.bosses;
		var dict = U.dict;
		var cls = heroes.cls, maxHp = heroes.maxHp, topHeroes = heroes.topHeroes;

		function view() {
			var t = now(), b = S.boss, v = S.vote;
			var total = v ? v.options.reduce(function (s, o) { return s + o.votes; }, 0) : 0;
			var heroCount = Object.keys(S.heroes).length;
			return {
				paused: S.paused,
				heroCount: heroCount,
				active: bosses.activeHeroes().length,
				stats: S.stats,
				boss: b ? {
					id: b.id, name: b.name, icon: b.icon, intro: b.intro, hp: Math.max(0, b.hp), maxHp: b.maxHp,
					pct: Math.max(0, b.hp) / b.maxHp, left: Math.max(0, (b.endsAt - t) / 1000),
					top: bosses.bossTop(3), hits: b.hits.slice(0, 8), fighters: Object.keys(b.damage).length,
					quote: b.quote || null, raged: !!b.raged, aura: b.aura || '', spr: b.spr || '', rare: !!b.rare,
				} : null,
				vote: v ? {
					title: v.title, text: v.text, left: Math.max(0, (v.endsAt - t) / 1000), total: total,
					options: v.options.map(function (o, i) {
						return { n: i + 1, label: o.label, votes: o.votes, pct: total ? o.votes / total : 0 };
					}),
				} : null,
				buffs: S.buffs.filter(function (x) { return x.until > t; }).map(function (x) {
					return { name: x.name, desc: env.buffs.buffDesc(x), left: (x.until - t) / 1000 };
				}),
				top: topHeroes(5).map(function (h) {
					var best = progress.bestAch(h);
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

		return { view: view };
	}

	return { create: create };
}));
