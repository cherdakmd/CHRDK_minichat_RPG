/*
 * Chat RPG v2 — прямой коннектор YouTube (ТОЛЬКО ЧТЕНИЕ чата, без MiniChat).
 *
 * Зрители YouTube создают героев и играют; бот в чат YouTube не пишет
 * (Google требует OAuth-канала) — ответы им не доставляются, это известно.
 *
 * Два режима:
 *  - с API-ключом (официальный Data API): видео → liveChatMessages.list;
 *  - без ключа (скрейп): страница трансляции → continuation → Innertube.
 *
 * Цель: ID видео, ID канала (UC…), @хэндл или любая ссылка на трансляцию.
 * Сервис «YouTube» — тот же ключ платформы, что и у MiniChat.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./bridge.js'));
	else
		root.ChatRPGYouTube = factory(root.ChatRPGBridge);
}(typeof self !== 'undefined' ? self : this, function (Bridge) {
	'use strict';

	var SERVICE = 'YouTube';
	var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

	// цель → {type:'video'|'channel'|'handle', id}
	function parseTarget(raw) {
		var s = String(raw || '').trim();
		if (!s) return null;
		var m = s.match(/(?:[?&]v=|\/live\/|youtu\.be\/|\/shorts\/)([\w-]{11})/);
		if (m) return { type: 'video', id: m[1] };
		m = s.match(/channel\/(UC[\w-]{20,})/);
		if (m) return { type: 'channel', id: m[1] };
		m = s.match(/@([\w.-]{3,})/);
		if (m) return { type: 'handle', id: m[1] };
		if (/^UC[\w-]{20,}$/.test(s)) return { type: 'channel', id: s };
		if (/^[\w-]{11}$/.test(s) && /[\w]/.test(s)) return { type: 'video', id: s };
		if (/^@?[\w.-]{3,}$/.test(s)) return { type: 'handle', id: s.replace(/^@/, '') };
		return null;
	}

	// официальные элементы liveChatMessages.list → сообщения и донаты (SuperChat)
	function parseApiItems(json) {
		var out = { messages: [], donations: [] };
		var items = (json && json.items) || [];
		items.forEach(function (it) {
			var sn = it.snippet || {}, ad = it.authorDetails || {};
			var name = ad.displayName || 'Аноним';
			var roles = [];
			if (ad.isChatOwner) roles.push('owner');
			if (ad.isChatModerator) roles.push('moderator');
			if (sn.type === 'textMessageEvent' && sn.textMessageDetails && sn.textMessageDetails.messageText) {
				out.messages.push({
					userId: ad.channelId || sn.authorChannelId || name,
					name: name, text: String(sn.textMessageDetails.messageText).trim(), roles: roles,
				});
			} else if (sn.type === 'superChatEvent' && sn.superChatDetails) {
				var amount = parseFloat(String(sn.superChatDetails.amountDisplayString || '').replace(/[^\d.,]/g, '').replace(',', '.'));
				if (amount > 0) out.donations.push({ name: name, amount: amount });
			}
		});
		return out;
	}

	// следующая страница чата Innertube: timed/invalidation continuation
	function innertubeNextToken(lc) {
		if (!lc || !Array.isArray(lc.continuations)) return '';
		for (var i = 0; i < lc.continuations.length; i++) {
			var c = lc.continuations[i] || {};
			var t = (c.timedContinuationData && c.timedContinuationData.continuation) ||
				(c.invalidationContinuationData && c.invalidationContinuationData.continuation) || '';
			if (t) return t;
		}
		return '';
	}

	// Innertube-ответ (get_live_chat) → сообщения и донаты (Super Chat)
	function parseInnertube(json) {
		var out = { messages: [], donations: [] };
		var lc = json && json.continuationContents && json.continuationContents.liveChatContinuation;
		var actions = (lc && lc.actions) || [];
		actions.forEach(function (a) {
			var item = a && (a.addChatItemAction && a.addChatItemAction.item);
			if (!item) return;
			var r = item.liveChatTextMessageRenderer || item.liveChatPaidMessageRenderer;
			if (!r) return;
			var name = (r.authorName && (r.authorName.simpleText || r.authorName.textContent)) || 'Аноним';
			var text = (r.message && (r.message.runs || []).map(function (x) { return x.text || ' '; }).join('').replace(/\s+/g, ' ').trim()) || '';
			if (item.liveChatPaidMessageRenderer) {
				var amount = parseFloat(String((r.purchaseAmountText && r.purchaseAmountText.simpleText) || '').replace(/[^\d.,]/g, '').replace(',', '.'));
				if (amount > 0) out.donations.push({ name: name, amount: amount });
			} else if (text) {
				out.messages.push({ userId: r.authorExternalChannelId || name, name: name, text: text, roles: [] });
			}
		});
		out.next = innertubeNextToken(lc);
		return out;
	}

	// вытащить continuation чата и публичный ключ Innertube из HTML страницы
	function extractFromPage(html) {
		var m = html.match(/"sectionIdentifier":"chat-item-section"[\s\S]{0,4000}?"continuation":"([%\w-]+)"/) ||
			html.match(/"liveChatRenderer"[\s\S]{0,2000}?"continuation":"([%\w-]+)"/);
		var key = (html.match(/"INNERTUBE_API_KEY":"([\w-]+)"/) || [])[1] || '';
		return m ? { continuation: m[1], key: key } : null;
	}

	function YouTubeConnector(opts) {
		var self = this;
		this.opts = opts || {};
		this.service = SERVICE;
		this.target = parseTarget(opts.channel);
		this.apiKey = String(opts.apiKey || '').trim();
		this.mode = this.apiKey ? 'api' : 'scrape';
		this.status = 'connecting';
		this.services = Object.create(null);
		this.chatId = '';        // liveChatId (api) или continuation (scrape)
		this.videoId = '';
		this.pageToken = '';
		this.retry = 1000;
		this.stopped = false;
		this.failures = 0;
		this.pollTimer = null;
		if (this.opts.onStatus) this.opts.onStatus('connecting', 'YouTube ' + (this.target ? this.target.id : 'цель не задана'));
		if (this.target) this.start();
		else this.setStatus('offline', 'YouTube: цель не задана (ID видео/канала/@хэндл)');
	}

	YouTubeConnector.prototype.setStatus = function (s, info) {
		this.status = s;
		if (this.opts.onStatus) this.opts.onStatus(s, info);
	};

	YouTubeConnector.prototype.fetchJSON = function (url, opts2) {
		return fetch(url, Object.assign({ headers: { 'User-Agent': UA, 'Accept-Language': 'ru' } }, opts2 || {}))
			.then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
	};

	YouTubeConnector.prototype.start = function () {
		var self = this;
		if (this.mode === 'api') return this.resolveApi();
		this.resolveScrape();
	};

	// официальный путь: видео/канал → liveChatId → polling
	YouTubeConnector.prototype.resolveApi = function () {
		var self = this, t = this.target, key = this.apiKey;
		var p;
		if (t.type === 'video') {
			p = this.fetchJSON('https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=' + t.id + '&key=' + key);
		} else {
			// канал/@хэндл → текущая трансляция через search
			var chan = t.type === 'channel' ? ('channelId=' + t.id) : ('q=' + encodeURIComponent(t.id));
			p = this.fetchJSON('https://www.googleapis.com/youtube/v3/search?part=snippet&' + chan + '&eventType=live&type=video&maxResults=1&key=' + key)
				.then(function (sr) {
					var vid = sr && sr.items && sr.items[0] && sr.items[0].id && sr.items[0].id.videoId;
					if (!vid) throw new Error('трансляция не найдена');
					return self.fetchJSON('https://www.googleapis.com/youtube/v3/videos?part=liveStreamingDetails&id=' + vid + '&key=' + key);
				});
		}
		p.then(function (vr) {
			if (self.stopped) return;
			var v = vr && vr.items && vr.items[0];
			self.videoId = v ? v.id : '';
			var chat = v && v.liveStreamingDetails && v.liveStreamingDetails.activeLiveChatId;
			if (!chat) throw new Error('чат трансляции недоступен');
			self.chatId = chat;
			self.pageToken = '';
			self.failures = 0;
			self.setStatus('online', 'YouTube ' + self.videoId + ' (API, только чтение)');
			self.poll();
		}).catch(function (e) {
			self.scheduleRetry('YouTube API: ' + (e && e.message || e));
		});
	};

	// скрейп: страница трансляции → continuation чата + ключ Innertube
	YouTubeConnector.prototype.resolveScrape = function () {
		var self = this, t = this.target;
		var pageUrl = t.type === 'video' ? ('https://www.youtube.com/watch?v=' + t.id + '&hl=ru')
			: ('https://www.youtube.com/' + (t.type === 'channel' ? 'channel/' + t.id : '@' + t.id) + '/live?hl=ru');
		fetch(pageUrl, { headers: { 'User-Agent': UA, 'Accept-Language': 'ru' } })
			.then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); })
			.then(function (html) {
				if (self.stopped) return;
				var vid = (html.match(/"videoId":"([\w-]{11})"/) || [])[1] || '';
				var ext = extractFromPage(html);
				if (!ext) throw new Error('чат трансляции не найден на странице (стрим не идёт?)');
				self.videoId = vid;
				self.chatId = ext.continuation;
				self.apiKeyFallback = ext.key;
				self.failures = 0;
				self.setStatus('online', 'YouTube ' + (vid || t.id) + ' (скрейп, только чтение)');
				self.poll();
			})
			.catch(function (e) {
				self.scheduleRetry('YouTube скрейп: ' + (e && e.message || e));
			});
	};

	YouTubeConnector.prototype.scheduleRetry = function (info) {
		var self = this;
		this.setStatus('offline', info);
		if (this.stopped) return;
		this.failures++;
		var delay = Math.min(this.retry * Math.pow(2, Math.min(this.failures, 4)), 60000);
		var t = setTimeout(function () {
			if (self.stopped) return;
			if (self.mode === 'api') self.resolveApi(); else self.resolveScrape();
		}, delay);
		if (t.unref) t.unref(); // не держать процесс в тестах (урок CI)
	};

	YouTubeConnector.prototype.poll = function () {
		var self = this;
		if (this.stopped) return;
		var p;
		if (this.mode === 'api') {
			p = this.fetchJSON('https://www.googleapis.com/youtube/v3/liveChatMessages?liveChatId=' + this.chatId +
				'&part=snippet,authorDetails&maxResults=200' + (this.pageToken ? '&pageToken=' + this.pageToken : '') + '&key=' + this.apiKey)
				.then(function (json) {
					if (self.stopped) return;
					self.pageToken = (json && json.nextPageToken) || '';
					self.emitParsed(parseApiItems(json));
					self.schedulePoll(Math.max(5000, (json && json.pollingIntervalMillis) || 8000));
				});
		} else {
			var key = this.apiKeyFallback || '';
			p = fetch('https://www.youtube.com/youtubei/v1/live_chat/get_live_chat' + (key ? '?key=' + key : ''), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'User-Agent': UA, 'Accept-Language': 'ru' },
				body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: '2.0' } }, continuation: this.chatId }),
			}).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
				.then(function (json) {
					if (self.stopped) return;
					var parsed = parseInnertube(json);
					if (parsed.next) self.chatId = parsed.next;
					self.emitParsed(parsed);
					self.schedulePoll(5000);
				});
		}
		p.catch(function (e) {
			if (self.stopped) return;
			self.failures++;
			// чат умер (стрим кончился) — пере-резолвим цель
			if (self.mode === 'api') self.resolveApi(); else self.resolveScrape();
			if (self.opts.onStatus) self.opts.onStatus('connecting', 'YouTube: повторное подключение (' + (e && e.message || e) + ')');
		});
	};

	YouTubeConnector.prototype.schedulePoll = function (ms) {
		var self = this;
		if (this.stopped) return;
		this.pollTimer = setTimeout(function () { self.poll(); }, ms);
		if (this.pollTimer.unref) this.pollTimer.unref(); // не держать процесс в тестах (урок CI)
	};

	YouTubeConnector.prototype.emitParsed = function (parsed) {
		var self = this;
		this.services[SERVICE] = Date.now();
		(parsed.donations || []).forEach(function (d) {
			if (self.opts.onDonation) self.opts.onDonation({ service: SERVICE, name: d.name, amount: d.amount, text: '' });
		});
		(parsed.messages || []).forEach(function (m) {
			if (self.opts.onMessage && m.text) self.opts.onMessage({
				service: SERVICE, userId: m.userId, name: m.name, text: m.text, roles: m.roles || [],
			});
		});
	};

	// читать-то читаем, но писать в чат YouTube бот не может — тишина
	YouTubeConnector.prototype.reply = function () { return false; };
	YouTubeConnector.prototype.broadcast = function () { return false; };

	YouTubeConnector.prototype.stop = function () {
		this.stopped = true;
		if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
		this.setStatus('offline', 'остановлен');
	};

	return {
		YouTubeConnector: YouTubeConnector,
		parseTarget: parseTarget, parseApiItems: parseApiItems,
		parseInnertube: parseInnertube, innertubeNextToken: innertubeNextToken,
		extractFromPage: extractFromPage,
	};
}));
