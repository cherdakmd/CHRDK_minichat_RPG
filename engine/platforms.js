/*
 * Chat RPG v2 — платформы MiniChatAPI.
 * Единый источник списков для моста (net/bridge.js) и сервера (server.js):
 * раньше список дублировался и расходился — v2 убирает этот класс ошибок.
 * Формат API: https://github.com/MegaXa/MiniChatAPI
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory();
	else
		root.ChatRPGPlatforms = factory();
}(typeof self !== 'undefined' ? self : this, function () {
	'use strict';

	// Сервисы, в чат которых бот не пишет: донатные площадки и заглушка Unknown
	// (нет платформы — некуда адресовать). MiniChat — нормальный чат:
	// стример тестирует команды прямо из окна MiniChat (v1.8.0-rc6).
	var NO_CHAT = ['unknown', 'donationalerts', 'donatepay', 'qiwidonate', 'donatty',
		'donatestream', 'oda', 'streamengine', 'boosty', 'streamer.bot'];

	// Live-события, которые считаются донатами
	var DONATION_TYPES = ['donation', 'support'];

	return { NO_CHAT: NO_CHAT, DONATION_TYPES: DONATION_TYPES };
}));
