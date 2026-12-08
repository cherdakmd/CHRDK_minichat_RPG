/*
 * Chat RPG v2 — мост к MiniChat.
 *
 * Подключается к локальному API MiniChat (ws://localhost:4848/Chat),
 * принимает сообщения и донаты, отправляет ответы обратно в чат той
 * платформы, откуда пришла команда, и создаёт Live-события.
 * Формат API: https://github.com/MegaXa/MiniChatAPI
 *
 * Возможности:
 *  - очередь на платформу со склейкой коротких ответов в пачку;
 *  - лимит ответов в минуту (сверх лимита — «⚔ дайджест» вместо спама);
 *  - запасной путь отправки через REST /api и Service из нескольких полей;
 *  - Service='MiniChat' — полноценный чат (тест из окна MiniChat).
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('../engine/platforms.js'));
	else
		root.ChatRPGBridge = factory(root.ChatRPGPlatforms);
}(typeof self !== 'undefined' ? self : this, function (P) {
	'use strict';

	var NO_CHAT = P.NO_CHAT;
	var DONATION_TYPES = P.DONATION_TYPES;

	function lower(s) {
		return String(s || '').toLowerCase();
	}

	// ключи, в которых ищем текст (последняя надежда), и мусорные (ID, ссылки…)
	var TEXT_KEY = /text|message|msg|content|body|caption|value|comment/i;
	var JUNK_KEY = /guid|id$|^id|color|url|date|avatar|image|badge|service|name|user|title|token|hash|key/i;

	// поиск строки-текста в глубине объекта: MiniChat у части площадок кладёт
	// сообщение в нестандартные поля (MessageKit пуст, Message/Text отсутствуют)
	function scanText(o, depth) {
		if (!o || typeof o !== 'object' || depth > 3) return '';
		var best = '';
		for (var k in o) {
			var v = o[k];
			if (typeof v === 'string') {
				if (TEXT_KEY.test(k) && !JUNK_KEY.test(k)) {
					var s = v.trim();
					if (s && s.length <= 500 && s.length > best.length) best = s;
				}
			} else if (v && typeof v === 'object') {
				var r = scanText(v, depth + 1);
				if (r.length > best.length) best = r;
			}
		}
		return best;
	}

	// текст сообщения из MessageKit (Text/Mention/URL), смайлики пропускаются
	function messageText(d) {
		if (Array.isArray(d.MessageKit) && d.MessageKit.length) {
			var s = d.MessageKit.map(function (p) {
				var t = lower(p && p.Type);
				if (t === 'text' || t === 'mention' || t === 'url' || t === 'unknown')
					return (p.Data && (p.Data.Text || p.Data.Message)) || p.Text || p.Message || '';
				return ' ';
			}).join('').replace(/\s+/g, ' ').trim();
			if (s) return s; // MessageKit разобрался — ок
		}
		// запасные пути: у части сборок MiniChat текст лежит не в MessageKit
		var direct = String(d.Message || d.Text || (d.Data && (d.Data.Text || d.Data.Message)) || '').trim();
		if (direct) return direct;
		// последняя надежда: скан всех полей на предмет текста
		return scanText(d, 0).trim();
	}

	// платформа сообщения: основное поле Service, затем запасные варианты
	function serviceOf(d) {
		return d.Service || d.Platform || d.Source || d.Network ||
			(d.Meta && (d.Meta.Service || d.Meta.Platform || d.Meta.Source)) || 'Unknown';
	}

	// ищем сумму доната в известных местах (структура зависит от площадки)
	function findAmount(o, depth) {
		if (!o || typeof o !== 'object' || depth > 3) return NaN;
		var keys = ['Amount', 'amount', 'AmountConverted', 'Sum', 'sum'];
		for (var i = 0; i < keys.length; i++) {
			var v = o[keys[i]];
			if (typeof v === 'number' && v > 0) return v;
			if (typeof v === 'string' && parseFloat(v) > 0) return parseFloat(v.replace(',', '.'));
		}
		for (var k in o) {
			if (o[k] && typeof o[k] === 'object') {
				var r = findAmount(o[k], depth + 1);
				if (r > 0) return r;
			}
		}
		return NaN;
	}

	/* лимитер ответов: не больше limit сообщений на платформу за минуту
	   (0 — без лимита). Сверх лимита текст копится в дайджест и уходит одной
	   сводкой «⚔ дайджест (N): …», когда минутное окно освободится. */
	function rateLimiter(limit) {
		var sent60 = {};
		return function ok(s, t) {
			if (!(limit > 0)) return true;
			var arr = sent60[s] || (sent60[s] = []);
			while (arr.length && t - arr[0] > 60000) arr.shift();
			if (arr.length >= limit) return false;
			arr.push(t);
			return true;
		};
	}

	function MinichatBridge(opts) {
		var self = this;
		this.opts = opts;
		this.host = opts.host || 'localhost';
		this.port = opts.port || 4848;
		this.url = 'ws://' + this.host + ':' + this.port + '/Chat';
		this.api = 'http://' + this.host + ':' + this.port + '/api';
		this.sendInterval = opts.sendInterval || 1500;
		this.maxLen = opts.maxLen || 450;
		this.limitOk = rateLimiter(opts.rateLimitPerMin || 0);
		this.digests = {};       // сервис -> [тексты сверх лимита]
		this.digestAt = {};      // сервис -> время первого текста дайджеста
		this.status = 'connecting';
		this.services = Object.create(null); // сервис -> время последнего сообщения
		this.queues = Object.create(null);
		this.ws = null;
		this.retry = 1000;
		this.stopped = false;
		this.connect();
		this.timer = setInterval(function () { self.flush(); }, this.sendInterval);
	}

	MinichatBridge.prototype.setStatus = function (s, info) {
		this.status = s;
		if (this.opts.onStatus) this.opts.onStatus(s, info);
	};

	MinichatBridge.prototype.connect = function () {
		var self = this;
		if (this.stopped) return;
		this.setStatus('connecting', this.url);
		var ws;
		try {
			ws = new WebSocket(this.url);
		} catch (e) {
			return this.reconnect();
		}
		this.ws = ws;
		ws.onopen = function () {
			self.retry = 1000;
			self.setStatus('online', self.url);
		};
		ws.onclose = function () {
			if (self.ws === ws) self.reconnect();
		};
		ws.onerror = function () { /* onclose сделает переподключение */ };
		ws.onmessage = function (ev) {
			var msg;
			try {
				msg = JSON.parse(ev.data);
			} catch (e) {
				return;
			}
			self.handle(msg);
		};
	};

	MinichatBridge.prototype.reconnect = function () {
		var self = this;
		this.setStatus('offline', this.url);
		if (this.stopped) return;
		setTimeout(function () { self.connect(); }, this.retry);
		this.retry = Math.min(this.retry * 2, 15000);
	};

	MinichatBridge.prototype.handle = function (msg) {
		if (!msg || !msg.Data) return;
		var type = lower(msg.Type), d = msg.Data;
		if (type === 'message') {
			var service = serviceOf(d);
			if (NO_CHAT.indexOf(lower(service)) < 0) this.services[service] = Date.now();
			var text = messageText(d);
			if (this.opts.onDiag) this.opts.onDiag({
				kind: text ? 'message' : 'no-text',
				service: service, name: d.UserName || 'Аноним', text: text,
				keys: Object.keys(d || {}).join(','),
				// сырой JSON — единственный способ увидеть реальный формат MiniChat
				sample: JSON.stringify(d).slice(0, 220),
			});
			if (!text) return;
			this.opts.onMessage && this.opts.onMessage({
				service: service,
				userId: d.UserID || (d.Meta && d.Meta.Login) || '',
				name: d.UserName || 'Аноним',
				text: text,
				roles: d.Roles || [],
			});
		} else if (type === 'live') {
			var lt = lower(d.Type || d.LiveType);
			if (DONATION_TYPES.indexOf(lt) < 0) return;
			var amount = findAmount(d, 0);
			if (!(amount > 0)) return;
			this.opts.onDonation && this.opts.onDonation({
				service: d.Service,
				name: d.UserName || d.Title || 'Аноним',
				amount: amount,
				text: messageText(d),
			});
		}
	};

	MinichatBridge.prototype.raw = function (payload) {
		var json = JSON.stringify(payload);
		if (this.opts.sendVia !== 'rest' && this.ws && this.ws.readyState === 1) {
			this.ws.send(json);
			return;
		}
		// запасной путь — REST API MiniChat
		try {
			// reject промиса (нет сети) не должен ронять процесс — глушим молча
			fetch(this.api, { method: 'POST', mode: 'no-cors', body: json }).catch(function () {});
		} catch (e) { /* нет сети — ничего не поделать */ }
	};

	MinichatBridge.prototype.reply = function (service, text) {
		if (!service || NO_CHAT.indexOf(lower(service)) >= 0) return this.broadcast(text);
		if (this.opts.serviceAllowed && !this.opts.serviceAllowed(service)) return false;
		var q = this.queues[service] || (this.queues[service] = []);
		q.push(String(text));
		if (q.length > 25) q.splice(0, q.length - 25); // не копим бесконечно
	};

	// во все чаты, где были сообщения за последние 30 минут
	MinichatBridge.prototype.broadcast = function (text) {
		var t = Date.now() - 30 * 60000, any = false;
		for (var s in this.services) {
			if (this.services[s] >= t) {
				if (this.opts.serviceAllowed && !this.opts.serviceAllowed(s)) continue;
				this.reply(s, text);
				any = true;
			}
		}
		return any;
	};

	MinichatBridge.prototype.live = function (title, message) {
		this.raw({ Type: 'Live', Data: { Type: 'Custom', Service: 'MiniChat', Title: title, Message: message, Data: { Source: 'ChatRPG' } } });
	};

	// склеиваем очередь в одно сообщение (лимиты платформ на частоту);
	// тихий режим: сверх минутного лимита тексты ждут в дайджесте и уходят одной сводкой
	MinichatBridge.prototype.flush = function () {
		var self = this, t = Date.now();
		// дайджесты платформ, в которых сейчас тихо — выплёвываем, когда окно освобождается
		for (var ds in this.digests) {
			if (this.queues[ds] && this.queues[ds].length) continue; // сначала обычная очередь
			var d = this.digests[ds];
			if (d && d.length && (d.length >= 4 || t - this.digestAt[ds] > 20000) && this.limitOk(ds, t)) {
				this.sendDigest(ds, d);
			}
		}
		for (var s in this.queues) {
			var q = this.queues[s];
			if (!q.length) continue;
			var msg = q.shift();
			while (q.length && (msg + ' | ' + q[0]).length <= this.maxLen) msg += ' | ' + q.shift();
			if (msg.length > this.maxLen) msg = msg.slice(0, this.maxLen - 1) + '…';
			if (!this.limitOk(s, t)) {
				// тихий режим: копим дайджест вместо спама
				var dig = this.digests[s] || (this.digests[s] = []);
				if (!dig.length) this.digestAt[s] = t;
				dig.push(msg);
				continue;
			}
			if (this.digests[s] && this.digests[s].length) {
				var d2 = this.digests[s];
				msg = '⚔ дайджест (' + d2.length + '): ' + d2.join(' | ') + ' | ' + msg;
				this.digests[s] = [];
				if (msg.length > this.maxLen) msg = msg.slice(0, this.maxLen - 1) + '…';
			}
			this.raw({ Type: 'Message', Data: { Service: s, Message: msg, Hide: false } });
			if (this.opts.onSent) this.opts.onSent(s, msg);
		}
	};

	MinichatBridge.prototype.sendDigest = function (s, d) {
		var msg = '⚔ дайджест (' + d.length + '): ' + d.join(' | ');
		if (msg.length > this.maxLen) msg = msg.slice(0, this.maxLen - 1) + '…';
		this.digests[s] = [];
		this.raw({ Type: 'Message', Data: { Service: s, Message: msg, Hide: false } });
		if (this.opts.onSent) this.opts.onSent(s, msg);
	};

	MinichatBridge.prototype.stop = function () {
		this.stopped = true;
		clearInterval(this.timer);
		if (this.ws) this.ws.close();
	};

	return { MinichatBridge: MinichatBridge, messageText: messageText, serviceOf: serviceOf, findAmount: findAmount, rateLimiter: rateLimiter };
}));
