/*
 * Chat RPG — демо-режим (index.html?demo=1).
 * Вместо MiniChat — имитация чата: можно писать команды самому,
 * а «зрители-боты» играют сами. Ответы бота видны в демо-чате.
 */
(function (root) {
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
	var CHATTER = ['го рейд!', 'ахах', 'кто со мной в поход?', 'GG', 'это лучшая игра', 'я почти 5 уровень', 'хилл плиз!', 'LOL'];

	function esc(s) {
		return String(s).replace(/[&<>"']/g, function (c) {
			return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
		});
	}

	function DemoBridge(opts) {
		var self = this;
		this.opts = opts;
		this.status = 'demo';
		this.log = document.getElementById('demo-log');
		this.botsOn = true;
		this.voted = {};
		this.lastVoteKey = '';
		document.getElementById('demo').hidden = false;
		document.documentElement.classList.add('demo-mode');
		document.body.classList.add('demo-mode');

		document.getElementById('demo-form').addEventListener('submit', function (e) {
			e.preventDefault();
			var input = document.getElementById('demo-text');
			var text = input.value.trim();
			if (!text) return;
			input.value = '';
			var name = document.getElementById('demo-name').value.trim() || 'Вы';
			var owner = document.getElementById('demo-owner').checked;
			self.user(name, 'Twitch', text, owner ? ['Owner'] : []);
		});

		Array.prototype.forEach.call(document.querySelectorAll('.demo-tools button'), function (b) {
			b.addEventListener('click', function () { self.tool(b.dataset.act, b); });
		});

		this.line('live', '', 'Демо-режим: MiniChat не нужен. Напиши <b>!герой маг</b>, потом <b>!поход</b> — или просто смотри, как играют боты. ' +
			'Галочка «стример» открывает команды <b>!рейд</b>, <b>!событие</b>, <b>!рпг пауза</b>.', true);

		setTimeout(function () { self.botLoop(); }, 1200);
		setTimeout(function () { if (opts.status) opts.status('demo'); }, 0);
	}

	DemoBridge.prototype.line = function (kind, who, html, raw, service) {
		var div = document.createElement('div');
		div.className = 'ln ' + kind;
		var svc = service ? '<span class="svc ' + esc(service) + '">' + esc(service === 'VKPlay' ? 'VK' : service === 'YouTube' ? 'YT' : 'TW') + '</span>' : '';
		div.innerHTML = svc + (who ? '<span class="nick">' + esc(who) + ':</span> ' : '') + (raw ? html : esc(html));
		this.log.appendChild(div);
		while (this.log.children.length > 200) this.log.removeChild(this.log.firstChild);
		this.log.scrollTop = this.log.scrollHeight;
	};

	DemoBridge.prototype.user = function (name, service, text, roles) {
		this.line('user', name, text, false, service);
		this.opts.onMessage({ service: service, userId: name.toLowerCase(), name: name, text: text, roles: roles || [] });
	};

	/* ---- интерфейс моста ---- */
	DemoBridge.prototype.reply = function (service, text) {
		this.line('bot', 'Стример (бот)', text, false, service === '*' ? null : service);
	};
	DemoBridge.prototype.broadcast = function (text) {
		this.line('bot', 'Стример (бот)', text, false, null);
		return true;
	};
	DemoBridge.prototype.live = function (title, message) {
		this.line('live', '', '⚡ <b>' + esc(title) + '</b> — ' + esc(message), true);
	};

	/* ---- кнопки ---- */
	DemoBridge.prototype.tool = function (act, btn) {
		var o = this.opts;
		if (act === 'bots') {
			this.botsOn = !this.botsOn;
			btn.classList.toggle('on', this.botsOn);
		} else if (act === 'raid') {
			this.user('Стример', 'Twitch', '!рейд', ['Owner']);
		} else if (act === 'event') {
			this.user('Стример', 'Twitch', '!событие', ['Owner']);
		} else if (act === 'donate') {
			var who = BOTS[Math.floor(Math.random() * BOTS.length)].name;
			this.line('donate', '', '💸 <b>' + esc(who) + '</b> задонатил 300 ₽', true);
			o.onDonation({ service: 'DonationAlerts', name: who, amount: 300 });
		} else if (act === 'ff') {
			o.fastForward(60);
			this.line('live', '', '⏩ Время перемотано на минуту вперёд', true);
		} else if (act === 'reset') {
			if (confirm('Сбросить демо-прогресс?')) o.reset();
		}
	};

	/* ---- зрители-боты ---- */
	DemoBridge.prototype.botLoop = function () {
		var self = this;
		setTimeout(function () { self.botLoop(); }, 900 + Math.random() * 2200);
		if (!this.botsOn) return;
		var game = this.opts.game();
		if (!game) return;
		var st = game.state, bot = BOTS[Math.floor(Math.random() * BOTS.length)];
		var key = bot.service + ':' + bot.name.toLowerCase();
		var hero = st.heroes[key], text;

		if (st.vote) {
			var vk = st.vote.title + st.vote.endsAt;
			if (vk !== this.lastVoteKey) { this.lastVoteKey = vk; this.voted = {}; }
			if (!this.voted[key] && Math.random() < 0.8) {
				this.voted[key] = 1;
				var n = 1 + Math.floor(Math.random() * st.vote.options.length);
				return this.user(bot.name, bot.service, Math.random() < 0.5 ? String(n) : '!' + n);
			}
		}
		if (!hero) return this.user(bot.name, bot.service, '!герой ' + bot.cls);
		if (st.boss) {
			var r = Math.random();
			text = hero.hp <= 0 ? (hero.potions > 0 ? '!зелье' : '!удар') : r < 0.68 ? '!удар' : r < 0.9 ? '!навык' : '!босс';
			return this.user(bot.name, bot.service, text);
		}
		if (st.duels[key] && Math.random() < 0.85) return this.user(bot.name, bot.service, '!принять');
		var r2 = Math.random();
		if (r2 < 0.07) text = CHATTER[Math.floor(Math.random() * CHATTER.length)];
		else if (r2 < 0.45) text = '!поход';
		else if (r2 < 0.52) text = '!я';
		else if (r2 < 0.58) text = hero.hp < 40 ? '!отдых' : '!магазин';
		else if (r2 < 0.66) text = hero.gold > 70 ? '!купить ' + (Math.random() < 0.5 ? 'оружие' : 'броню') : '!купить зелье';
		else if (r2 < 0.72) text = '!топ';
		else if (r2 < 0.8) {
			var other = BOTS[Math.floor(Math.random() * BOTS.length)];
			text = other.name === bot.name ? '!поход' : '!дуэль ' + other.name + (Math.random() < 0.4 ? ' 20' : '');
		} else text = '!поход';
		this.user(bot.name, bot.service, text);
	};

	root.ChatRPGDemo = { DemoBridge: DemoBridge };
}(this));
