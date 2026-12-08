/*
 * Chat RPG v2 — состояние игры: инициализация, сериализация и загрузка.
 * Формат сохранения v2 (v1 от времён 1.x не загружается — чистый лист v2).
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGState = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	var SAVE_VERSION = 2;

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, S = env.S;
		var dict = U.dict, clamp = U.clamp;

		// первичное состояние (вызывается из game.js до load)
		function init(t0) {
			S.heroes = dict();
			S.stats = { bosses: 0, quests: 0, duels: 0, events: 0 };
			S.buffs = [];
			S.boss = null;
			S.vote = null;
			S.victory = null;
			S.duels = dict();         // ключ вызванного -> { from, stake, expires }
			S.links = dict();         // аккаунт 'Service:userId' -> ключ героя другой платформы
			S.linkCodes = dict();     // код привязки -> { key, raw, expires } (не сохраняется)
			S.ritual = { count: 0, who: [], lastAt: 0 };  // ритуал призыва босса чатом
			S.pendingCoins = dict();  // 💎 донатов от неизвестных героев: norm(ник) -> сумма
			S.season = { week: 1, endAt: t0 + env.progress.seasonEndMs(), pts: dict() }; // 🏆 недельный лидерборд
			S.feed = [];
			S.lastEvents = [];
			S.paused = false;
			S.nextBossAt = t0 + cfg.bossInterval * 60000;
			S.nextEventAt = t0 + Math.max(1, cfg.eventInterval) * 60000 / 2;
			S.dirty = false;
			S.lastSave = t0;
		}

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
					if (k === '__proto__') return; // защита от подмены прототипа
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
					if (k === '__proto__') return;
					if (typeof o.links[k] === 'string' && o.links[k]) S.links[k] = o.links[k];
				});
				S.linkCodes = dict();
				S.ritual = o.ritual && typeof o.ritual === 'object' && Array.isArray(o.ritual.who)
					? { count: Math.max(0, Number(o.ritual.count) || 0), who: o.ritual.who.slice(), lastAt: Number(o.ritual.lastAt) || 0 }
					: { count: 0, who: [], lastAt: 0 };
				S.pendingCoins = dict();
				Object.keys(o.pendingCoins || {}).forEach(function (k) {
					if (k === '__proto__') return;
					var v = Number(o.pendingCoins[k]);
					if (v > 0) S.pendingCoins[k] = Math.round(v);
				});
				if (o.season && typeof o.season === 'object') {
					S.season = {
						week: Math.max(1, Number(o.season.week) || 1),
						endAt: Number(o.season.endAt) || now() + env.progress.seasonEndMs(),
						pts: dict(),
					};
					Object.keys(o.season.pts || {}).forEach(function (k) {
						if (k === '__proto__') return;
						var v = Number(o.season.pts[k]);
						if (v > 0) S.season.pts[k] = Math.round(v);
					});
				}
				return true;
			} catch (e) {
				return false;
			}
		}

		return { SAVE_VERSION: SAVE_VERSION, init: init, serialize: serialize, load: load };
	}

	return { create: create, SAVE_VERSION: SAVE_VERSION };
}));
