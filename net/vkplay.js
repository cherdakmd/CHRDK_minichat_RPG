/*
 * Chat RPG v2 — прямой коннектор VK Play Live (live.vkvideo.ru, бывш. vkplay.live).
 *
 * Чтение чата — анонимно: токен ws/connect + Centrifugo pubsub.
 * Отправка — только с OAuth-токеном (accessToken из localStorage
 * live.vkvideo.ru, поле auth; лучше отдельный аккаунт бота).
 * Протокол выверен по open-source клиенту vkplay-live-message-client.
 * Сервис «VKPlay» — тот же ключ платформы, что и у MiniChat.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./bridge.js'));
	else
		root.ChatRPGVKPlay = factory(root.ChatRPGBridge);
}(typeof self !== 'undefined' ? self : this, function (Bridge) {
	'use strict';

	var SERVICE = 'VKPlay';
	var API = 'https://api.live.vkvideo.ru/v1';
	var PUBSUB = 'wss://pubsub.live.vkvideo.ru/connection/websocket?cf_protocol_version=v2';

	// массив блоков сообщения → текст ({type:'text',content:'["…"]'}, smile, link)
	function blockText(blocks) {
		if (!Array.isArray(blocks)) return '';
		return blocks.map(function (b) {
			if (!b) return ' ';
			if (b.type === 'text' && typeof b.content === 'string') {
				try { var a = JSON.parse(b.content); return Array.isArray(a) ? a.join('') : String(a); }
				catch (e) { return b.content || ''; }
			}
			if (b.type === 'smile' || b.type === 'emote') return b.name || '🙂';
			if (b.type === 'link' || b.type === 'url') return b.url || '';
			return ' ';
		}).join(' ').replace(/\s+/g, ' ').trim();
	}

	// найти поле в глубине объекта (структура ответа API меняется)
	function deepFind(o, key, depth) {
		if (!o || typeof o !== 'object' || depth > 4) return undefined;
		if (o[key] !== undefined && o[key] !== null && o[key] !== '') return o[key];
		for (var k in o) {
			if (o[k] && typeof o[k] === 'object') {
				var r = deepFind(o[k], key, depth + 1);
				if (r !== undefined) return r;
			}
		}
		return undefined;
	}

	function VKPlayConnector(opts) {
		var self = this;
		this.opts = opts || {};
		this.service = SERVICE;
		this.channel = String(this.opts.channel || '').trim().toLowerCase();
		this.token = String(this.opts.token || '').trim();
		this.canWrite = !!this.token;
		this.maxLen = opts.maxLen || 450;
		this.limitOk = Bridge.rateLimiter(opts.rateLimitPerMin || 0);
		this.status = 'connecting';
		this.services = Object.create(null);
		this.subChannel = '';      // publicWebSocketChannel канала
		this.wsToken = '';
		this.ws = null;
		this.methodId = 0;
		this.retry = 1000;
		this.stopped = false;
		this.start();
	}

	VKPlayConnector.prototype.setStatus = function (s, info) {
		this.status = s;
		if (this.opts.onStatus) this.opts.onStatus(s, info);
	};

	VKPlayConnector.prototype.start = function () {
		var self = this;
		this.setStatus('connecting', 'api.live.vkvideo.ru/' + this.channel);
		Promise.all([
			fetch(API + '/blog/' + encodeURIComponent(this.channel)).then(function (r) { return r.json(); }),
			fetch(API + '/ws/connect').then(function (r) { return r.json(); }),
		]).then(function (res) {
			if (self.stopped) return;
			self.subChannel = String(deepFind(res[0], 'publicWebSocketChannel', 0) || '');
			self.wsToken = String(deepFind(res[1], 'token', 0) || '');
			if (!self.subChannel) throw new Error('канал не найден (publicWebSocketChannel пуст)');
			self.openWs();
		}).catch(function (e) {
			self.setStatus('offline', 'VKPlay ' + self.channel + ': ' + (e && e.message || e));
			self.reconnect();
		});
	};

	VKPlayConnector.prototype.openWs = function () {
		var self = this;
		var ws;
		try {
			ws = new WebSocket(PUBSUB);
		} catch (e) {
			return this.reconnect();
		}
		this.ws = ws;
		ws.onopen = function () {
			if (self.stopped) return ws.close();
			self.methodId = 0;
			self.send({ connect: { token: self.wsToken, name: 'js' } });
			self.send({ subscribe: { channel: 'public-chat:' + self.subChannel } });
			self.retry = 1000;
			self.setStatus('online', 'VKPlay ' + self.channel + (self.canWrite ? ' (чтение+ответы)' : ' (только чтение)'));
		};
		ws.onclose = function () {
			if (self.ws === ws) self.reconnect();
		};
		ws.onerror = function () { /* onclose переподключит */ };
		ws.onmessage = function (ev) { self.frame(ev.data); };
	};

	// Centrifugo-кадр: {} = ping → отвечаем {}; публикации push.*
	VKPlayConnector.prototype.frame = function (raw) {
		if (raw === '{}') {
			if (this.ws && this.ws.readyState === 1) this.ws.send('{}');
			return;
		}
		var msg;
		try { msg = JSON.parse(raw); } catch (e) { return; }
		if (!msg) return;
		if (msg.push && msg.push.pub && msg.push.pub.data) return this.chat(msg.push.pub.data);
	};

	VKPlayConnector.prototype.chat = function (d) {
		var author = d.author || d.user || {};
		var nick = author.nick || author.nikname || author.name || 'Аноним';
		this.services[SERVICE] = Date.now();
		var text = blockText(d.data) || String(d.text || d.message || '').trim();
		if (!text || d.isPrivate) return;
		if (this.opts.onMessage) this.opts.onMessage({
			service: SERVICE,
			userId: String(author.id || author.userId || nick),
			name: nick,
			text: text,
			roles: (author.roles && Array.isArray(author.roles)) ? author.roles.map(function (r) {
				return String(r.role || r).toLowerCase();
			}) : [],
		});
	};

	VKPlayConnector.prototype.send = function (payload) {
		if (!this.ws || this.ws.readyState !== 1) return;
		payload.id = ++this.methodId;
		this.ws.send(JSON.stringify(payload));
	};

	VKPlayConnector.prototype.reply = function (service, text) {
		var self = this;
		if (!this.canWrite || !text) return Promise.resolve(false);
		if (!this.limitOk(SERVICE, Date.now())) return Promise.resolve(false);
		var msg = String(text).slice(0, this.maxLen);
		return fetch(API + '/blog/' + encodeURIComponent(this.channel) + '/public_video_stream/chat', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				'Authorization': 'Bearer ' + this.token,
			},
			body: 'data=' + encodeURIComponent(JSON.stringify([{ type: 'text', content: JSON.stringify([msg]) }])),
		}).then(function (r) {
			if (r.ok) { if (self.opts.onSent) self.opts.onSent(SERVICE, msg); return true; }
			return false;
		}).catch(function () { return false; });
	};

	VKPlayConnector.prototype.broadcast = function (text) { return this.reply(SERVICE, text); };

	VKPlayConnector.prototype.reconnect = function () {
		var self = this;
		this.setStatus('offline', 'VKPlay ' + this.channel);
		if (this.stopped) return;
		var t = setTimeout(function () { self.start(); }, this.retry);
		if (t.unref) t.unref(); // не держать процесс в тестах (урок CI)
		this.retry = Math.min(this.retry * 2, 15000);
	};

	VKPlayConnector.prototype.stop = function () {
		this.stopped = true;
		if (this.ws) { try { this.ws.close(); } catch (e) { /* ок */ } }
		this.setStatus('offline', 'остановлен');
	};

	return { VKPlayConnector: VKPlayConnector, blockText: blockText, deepFind: deepFind };
}));
