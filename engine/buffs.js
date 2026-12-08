/*
 * Chat RPG v2 — баффы («Щедрость мецената», эффекты событий).
 * Модуль получает общий контекст env и возвращает API баффов.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGBuffs = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var cfg = env.cfg, now = env.now, S = env.S, io = env.io;

		// множитель всех активных баффов по полю (xpMul/goldMul/dmgMul/shopMul)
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

		// добавить бафф или продлить существующий с тем же именем
		function addBuff(src) {
			var t = now(), until = t + (src.minutes || 5) * 60000;
			for (var i = 0; i < S.buffs.length; i++) {
				if (S.buffs[i].name === src.name) {
					S.buffs[i].until = Math.max(S.buffs[i].until, until);
					io.changed();
					return S.buffs[i];
				}
			}
			var b = { name: src.name, until: until };
			['xpMul', 'goldMul', 'dmgMul', 'shopMul'].forEach(function (f) { if (src[f]) b[f] = src[f]; });
			S.buffs.push(b);
			io.changed();
			return b;
		}

		// цена с учётом скидок (shopMul), минимум 1
		function price(base) {
			return Math.max(1, Math.round(base * buffMul('shopMul')));
		}

		// тик: убрать истёкшие баффы
		function expire(t) {
			var before = S.buffs.length;
			S.buffs = S.buffs.filter(function (b) { return b.until > t; });
			if (S.buffs.length !== before) io.changed();
		}

		return { buffMul: buffMul, buffDesc: buffDesc, addBuff: addBuff, price: price, expire: expire };
	}

	return { create: create, merge: U.merge };
}));
