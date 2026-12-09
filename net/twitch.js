/*
 * Chat RPG v2 — прямой коннектор Twitch IRC (без MiniChat).
 *
 * Чтение чата — анонимно (justinfan); для ответов нужен OAuth-токен
 * бот-аккаунта (https://twitchtokengenerator.com, scope chat:edit).
 * Протокол: IRC over WebSocket wss://irc-ws.chat.twitch.tv:443.
 * Сервис «Twitch» — тот же ключ платформы, что и у MiniChat:
 * тумблеры «Платформы» работают для обоих путей.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./bridge.js'));
	else
		root.ChatRPGTwitch = factory(root.ChatRPGBridge);
}(typeof self !== 'undefined' ? self : this, function (Bridge) {
	'use strict';

	var SERVICE = 'Twitch';

	// разобрать строку IRC: @tags :nick!user@host PRIVMSG #chan :текст
	// → { tags, nick, command, params, text } | null
	function parseIrcLine(line) {
		if (!line) return null;
		var tags = {}, rest = line;
		if (rest.charAt(0) === '@') {
			var sp = rest.indexOf(' ');
			var tagStr = rest.slice(1, sp);
			rest = rest.slice(sp + 1);
			tagStr.split(';').forEach(function (t) {
				var eq = t.indexOf('=');
				if (eq > 0) tags[t.slice(0, eq)] = t.slice(eq + 1);
			});
		}
		if (rest.charAt(0) === ':') {
			var sp2 = rest.indexOf(' ');
			var prefix = rest.slice(1, sp2);
			rest = rest.slice(sp2 + 1);
		}
		var text = null;
		var idx = rest.indexOf(' :');
		if (idx >= 0) {
			text = rest.slice(idx + 2);
			rest = rest.slice(0, idx + 1);
		}
		var parts = rest.trim().split(/\s+/);
		var command = (parts.shift() || '').toUpperCase();
		if (!command) return null;
		return { tags: tags, nick: (prefix || '').split('!')[0], command: command, params: parts, text: text };
	}

	// роли из бейджей Twitch (для админ-команд !рпг, !рейд)
	function rolesFromBadges(badges) {
		var r = [];
		if (!badges) return r;
		if (/broadcaster/.test(badges)) r.push('owner');
		if (/moderator/.test(badges)) r.push('moderator');
		return r;
	}

	function TwitchConnector(opts) {
		var self = this;
		this.opts = opts || {};
		this.service = SERVICE;
		this.channel = String(this.opts.channel || '').replace(/^#/, '').toLowerCase();
		this.nick = String(this.opts.nick || '').toLowerCase();
		this.token = String(this.opts.token || '').trim();
		this.canWrite = !!(this.token && this.nick);
		this.maxLen = opts.maxLen || 450;
		this.limitOk = Bridge.rateLimiter(opts.rateLimitPerMin || 0);
		this.status = 'connecting';
		this.services = Object.create(null); // для «Платформ» пульта
		this.ws = null;
		this.retry = 1000;
		this.stopped = false;
		this.connect();
	}

	TwitchConnector.prototype.setStatus = function (s, info) {
		this.status = s;
		if (this.opts.onStatus) this.opts.onStatus(s, info);
	};

	TwitchConnector.prototype.connect = function () {
		var self = this;
		if (this.stopped) return;
		this.setStatus('connecting', 'irc-ws.chat.twitch.tv/' + this.channel);
		var ws;
		try {
			ws = new WebSocket('wss://irc-ws.chat.twitch.tv:443');
		} catch (e) {
			return this.reconnect();
		}
		this.ws = ws;
		ws.onopen = function () {
			if (self.token) ws.send('PASS oauth:' + self.token.replace(/^oauth:/i, ''));
			ws.send('NICK ' + (self.nick || 'justinfan' + Math.floor(Math.random() * 1e5)));
			ws.send('CAP REQ :twitch.tv/tags');
			ws.send('JOIN #' + self.channel);
			self.retry = 1000;
			self.setStatus('online', 'Twitch #' + self.channel + (self.canWrite ? ' (чтение+ответы)' : ' (только чтение)'));
		};
		ws.onclose = function () {
			if (self.ws === ws) self.reconnect();
		};
		ws.onerror = function () { /* onclose переподключит */ };
		ws.onmessage = function (ev) {
			String(ev.data || '').split(/\r?\n/).forEach(function (line) { self.line(line); });
		};
	};

	TwitchConnector.prototype.reconnect = function () {
		var self = this;
		this.setStatus('offline', 'Twitch #' + this.channel);
		if (this.stopped) return;
		var t = setTimeout(function () { self.connect(); }, this.retry);
		if (t.unref) t.unref(); // не держать процесс в тестах (урок CI)
		this.retry = Math.min(this.retry * 2, 15000);
	};

	TwitchConnector.prototype.line = function (raw) {
		if (!raw) return;
		var m = parseIrcLine(raw);
		if (!m) return;
		if (m.command === 'PING') {
			if (this.ws && this.ws.readyState === 1) this.ws.send('PONG ' + (m.text ? ':' + m.text : ':tmi.twitch.tv'));
			return;
		}
		if (m.command !== 'PRIVMSG' || m.text == null) return;
		// собственные сообщения бота не обрабатываем
		if (this.nick && m.nick.toLowerCase() === this.nick) return;
		this.services[SERVICE] = Date.now();
		if (this.opts.onMessage) this.opts.onMessage({
			service: SERVICE,
			userId: m.tags['user-id'] || m.nick,
			name: m.tags['display-name'] || m.nick,
			text: m.text.trim(),
			roles: rolesFromBadges(m.tags.badges),
		});
	};

	TwitchConnector.prototype.reply = function (service, text) {
		if (!this.canWrite) return false; // аноним — только чтение
		if (!text) return false;
		var msg = String(text).slice(0, this.maxLen);
		if (!this.limitOk(SERVICE, Date.now())) return false; // сверх лимита молчим (Twitch и так режет)
		if (this.ws && this.ws.readyState === 1) {
			this.ws.send('PRIVMSG #' + this.channel + ' :' + msg);
			if (this.opts.onSent) this.opts.onSent(SERVICE, msg);
			return true;
		}
		return false;
	};

	TwitchConnector.prototype.broadcast = function (text) { return this.reply(SERVICE, text); };

	TwitchConnector.prototype.stop = function () {
		this.stopped = true;
		if (this.ws) { try { this.ws.close(); } catch (e) { /* ок */ } }
		this.setStatus('offline', 'остановлен');
	};

	return { TwitchConnector: TwitchConnector, parseIrcLine: parseIrcLine, rolesFromBadges: rolesFromBadges };
}));
