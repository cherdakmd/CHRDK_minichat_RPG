/*
 * Chat RPG — серверный демо-мост (node server/server.js --demo).
 *
 * Имитация чата вместо MiniChat: «зрители-боты» играют сами, донаты иногда
 * прилетают. Работает без DOM — в отличие от js/demo.js (браузерная версия).
 * Тот же интерфейс, что у MinichatBridge: reply/broadcast/live/stop/status.
 */
'use strict';

var BOTS = [
	{ name: 'ProstoMax', service: 'Twitch', cls: 'воин' },
	{ name: 'NightOwl', service: 'VKPlay', cls: 'маг' },
	{ name: 'xX_Kotik_Xx', service: 'Twitch', cls: 'лучник' },
	{ name: 'Мария', service: 'YouTube', cls: 'жрец' },
	{ name: 'Ded_INSIDE', service: 'VKPlay', cls: 'воин' },
	{ name: 'l33t_h4x0r', service: 'Twitch', cls: 'маг' },
	{ name: 'Зритель_№1', service: 'YouTube', cls: 'лучник' },
];
var CHATTER = ['го рейд!', 'ахах', 'кто со мной в поход?', 'GG', 'это лучшая игра', 'почти 5 лвл', 'хилл плиз!', 'LOL'];

function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function DemoBridge(opts) {
	var self = this;
	this.opts = opts;
	this.status = 'demo';
	this.url = 'демо-режим (боты-зрители)';
	this.services = {};
	BOTS.forEach(function (b) { self.services[b.service] = Date.now(); });
	this.voted = {};
	this.created = {};
	this.lastVoteKey = '';
	this.timer = setInterval(function () { self.loop(); }, 2500 + Math.floor(Math.random() * 2500));
	if (opts.onStatus) opts.onStatus('demo', this.url);
	setTimeout(function () { self.user('ДедWS', 'Twitch', '!рейд', ['Owner']); }, 1500);
}

DemoBridge.prototype.user = function (name, service, text, roles) {
	if (this.opts.onMessage) this.opts.onMessage({ service: service, userId: name.toLowerCase(), name: name, text: text, roles: roles || [] });
};

DemoBridge.prototype.reply = function (service, text) {
	if (this.opts.serviceAllowed && !this.opts.serviceAllowed(service)) return;
	if (this.opts.onSent) this.opts.onSent(service, text);
};
DemoBridge.prototype.broadcast = function (text) {
	var allowed = this.opts.serviceAllowed || function () { return true; }, s;
	for (s in this.services) if (allowed(s) && this.opts.onSent) this.opts.onSent(s, text);
};
DemoBridge.prototype.live = function (title, message) {
	// Live-события в демо никуда не уходят — только счётчик для статуса
};

DemoBridge.prototype.loop = function () {
	var self = this;
	if (!this.opts.onMessage) return;
	var bot = pick(BOTS);

	// донат примерно раз в минуту
	if (Math.random() < 0.04 && this.opts.onDonation) {
		return this.opts.onDonation({
			service: 'DonationAlerts', name: pick(BOTS).name,
			amount: pick([50, 100, 150, 300]), text: 'держись, герой!',
		});
	}

	// первый заход — создать героя
	if (!this.created[bot.name]) {
		this.created[bot.name] = 1;
		return this.user(bot.name, bot.service, '!герой ' + bot.cls);
	}

	// голосование
	var st = this.lastView;
	if (st && st.vote) {
		var vk = st.vote.title;
		if (vk !== this.lastVoteKey) { this.lastVoteKey = vk; this.voted = {}; }
		if (!this.voted[bot.name] && Math.random() < 0.8) {
			this.voted[bot.name] = 1;
			var n = 1 + Math.floor(Math.random() * st.vote.options.length);
			return this.user(bot.name, bot.service, Math.random() < 0.5 ? String(n) : '!' + n);
		}
	}

	if (st && st.boss) {
		var r = Math.random();
		return this.user(bot.name, bot.service, r < 0.7 ? '!удар' : r < 0.92 ? '!навык' : '!босс');
	}

	var r2 = Math.random();
	if (r2 < 0.08) return this.user(bot.name, bot.service, CHATTER[Math.floor(Math.random() * CHATTER.length)]);
	if (r2 < 0.14) return this.user(bot.name, bot.service, '!топ');
	if (r2 < 0.2) return this.user(bot.name, bot.service, '!дуэль ' + pick(BOTS).name + (Math.random() < 0.4 ? ' 20' : ''));
	if (r2 < 0.26) return this.user(bot.name, bot.service, '!купить ' + pick(['зелье', 'оружие', 'броню']));
	if (r2 < 0.34) return this.user(bot.name, bot.service, '!отдых');
	if (r2 < 0.4) return this.user(bot.name, bot.service, '!зелье');
	this.user(bot.name, bot.service, '!поход');
};

DemoBridge.prototype.setView = function (v) { this.lastView = v; };
DemoBridge.prototype.stop = function () { clearInterval(this.timer); };

module.exports = DemoBridge;
