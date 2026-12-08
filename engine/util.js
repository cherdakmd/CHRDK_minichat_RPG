/*
 * Chat RPG v2 — чистые утилиты без состояния.
 * Используются всеми модулями движка и сервером.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory();
	else
		root.ChatRPGUtil = factory();
}(typeof self !== 'undefined' ? self : this, function () {
	'use strict';

	// дополнение конфига значениями по умолчанию: пустые строки/null игнорируются
	function merge(a, b) {
		var o = {}, k;
		for (k in a) o[k] = a[k];
		if (b) for (k in b) if (b[k] !== undefined && b[k] !== null && b[k] !== '') o[k] = b[k];
		return o;
	}

	// жёсткое дополнение (для настроек сервера: пустая строка — тоже значение)
	function mergeHard(a, b) {
		var o = {}, k;
		for (k in a) o[k] = a[k];
		if (b) for (k in b) o[k] = b[k];
		return o;
	}

	function lower(s) { return String(s || '').toLowerCase(); }

	// нормализация имён и команд: нижний регистр, ё→е, без краевых пробелов
	function norm(s) {
		return String(s || '').toLowerCase().replace(/ё/g, 'е').trim();
	}

	// словарь без прототипа: безопасен для пользовательских ключей («__proto__» и т.п.)
	function dict() { return Object.create(null); }

	function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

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

	// ▰▰▰▱▱ 32/50 — визуальная шкала для чата (видна и без оверлея)
	function bar(cur, max, len) {
		len = len || 10;
		cur = Math.max(0, Math.min(cur || 0, max));
		var fill = Math.round(cur / Math.max(1, max) * len);
		if (cur > 0 && fill === 0) fill = 1; // герой жив — хотя бы сегмент
		var s = '';
		for (var i = 0; i < len; i++) s += i < fill ? '▰' : '▱';
		return s + ' ' + Math.round(cur) + '/' + Math.round(max);
	}

	return {
		merge: merge, mergeHard: mergeHard, lower: lower, norm: norm,
		dict: dict, clamp: clamp, fmtSec: fmtSec, plural: plural, bar: bar,
	};
}));
