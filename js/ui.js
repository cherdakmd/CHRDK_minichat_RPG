/*
 * Chat RPG — запуск: настройки, мост к MiniChat (или демо), панель для OBS.
 */
(function () {
	'use strict';

	var params = new URLSearchParams(location.search);
	var DEMO = params.has('demo') && params.get('demo') !== '0';
	var LS_SETTINGS = 'chatrpg.settings';
	var LS_SAVE = DEMO ? 'chatrpg.demo.save' : 'chatrpg.save';
	var LS_LEADER = 'chatrpg.leader';

	/* ------------------------------------------------------------ настройки */
	var UI_DEFAULTS = {
		host: 'localhost', port: 4848, sendVia: 'ws', chatReplies: true, liveEvents: true,
		side: 'right', compact: false, scale: 1, showFeed: true, showTop: true,
		theme: 'classic',
	};
	var THEMES = [
		['classic', 'Классика — золото'],
		['pixel', 'Пиксель — 8-bit'],
		['neon', 'Неон — cyberpunk'],
		['parchment', 'Пергамент — светлая'],
		['terminal', 'Терминал — Матрица'],
		['winter', 'Зима ❄ — морозная'],
	];
	var FIELDS = [
		['host', 'Адрес MiniChat', 'text'],
		['port', 'Порт MiniChat (по умолчанию 4848)', 'number'],
		['sendVia', 'Отправка ответов', 'select', [['ws', 'WebSocket (по умолчанию)'], ['rest', 'REST /api']]],
		['chatReplies', 'Отвечать в чат', 'bool'],
		['liveEvents', 'Live-события в MiniChat (видны в теме чата)', 'bool'],
		['tag', 'Префикс ответов бота', 'text'],
		['admins', 'Доп. админы игры (ники через запятую)', 'text'],
		['bossInterval', 'Авто-рейд каждые, мин (0 — выкл.)', 'number'],
		['bossDuration', 'Время на босса, с', 'number'],
		['bossAttackEvery', 'Босс бьёт каждые, с', 'number'],
		['eventInterval', 'Событие каждые, мин (0 — выкл.)', 'number'],
		['voteDuration', 'Длительность голосования, с', 'number'],
		['questCooldown', 'Перезарядка похода, с', 'number'],
		['hitCooldown', 'Перезарядка удара, с', 'number'],
		['skillCooldown', 'Перезарядка навыка, с', 'number'],
		['donationDamage', 'Урон по боссу за 1 ед. доната', 'number'],
		['bossOnDonation', 'Донат, призывающий босса (0 — выкл.)', 'number'],
		['startGold', 'Стартовое золото', 'number'],
		['allowLink', 'Привязка героя между платформами (!привязать)', 'bool'],
		['donationCoins', '💎 за 1 единицу доната (0 — выкл.)', 'number'],
		['coinShop', 'Донат-магазин (!донатмагазин)', 'bool'],
		['viewerSummon', 'Ритуал призыва чатом (!зов)', 'bool'],
		['summonTarget', 'Сколько нужно для ритуала', 'number'],
		['summonPersonalCd', 'Перезарядка !зов, сек', 'number'],
		['summonReward', 'Награда за ритуал, золото', 'number'],
		['summonAnnounceEvery', 'Прогресс ритуала каждые N взносов (0 — только итог)', 'number'],
		['greetNewHero', 'Приветствие новым героям в чате', 'bool'],
		['side', 'Панель', 'select', [['right', 'справа'], ['left', 'слева']]],
		['theme', 'Тема оформления', 'select', THEMES],
		['scale', 'Масштаб панели', 'number'],
		['showFeed', 'Лента событий', 'bool'],
		['showTop', 'Таблица лидеров', 'bool'],
	];

	function loadSettings() {
		var s = {}, k;
		var base = Object.assign({}, ChatRPG.DEFAULTS, UI_DEFAULTS);
		for (k in base) s[k] = base[k];
		try {
			var saved = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}');
			for (k in saved) if (k in base) s[k] = saved[k];
		} catch (e) { /* битые настройки — используем умолчания */ }
		// параметры адресной строки важнее сохранённых
		params.forEach(function (v, key) {
			if (!(key in base)) return;
			var d = base[key];
			s[key] = typeof d === 'number' ? Number(v) : typeof d === 'boolean' ? !/^(0|false|no|нет|off)$/i.test(v) : v;
		});
		if (DEMO) {
			// в демо всё быстрее, чтобы сразу увидеть рейд и событие
			if (!params.has('bossInterval')) s.bossInterval = 2;
			if (!params.has('eventInterval')) s.eventInterval = 1;
			if (!params.has('questCooldown')) s.questCooldown = 25;
			if (!params.has('summaryEvery')) s.summaryEvery = 30;
		}
		return s;
	}

	var settings = loadSettings();
	document.body.classList.add('side-' + (settings.side === 'left' ? 'left' : 'right'));
	document.body.dataset.theme = THEMES.some(function (t) { return t[0] === settings.theme; }) ? settings.theme : 'classic';
	var panelEl = document.getElementById('panel');
	if (settings.scale && settings.scale !== 1) panelEl.style.transform = 'scale(' + settings.scale + ')';

	/* ------------------------------------------------------------ одна копия на браузер */
	var instanceId = Math.random().toString(36).slice(2);
	var passive = false;
	function leaderCheck() {
		if (DEMO) return;
		var t = Date.now(), cur = null;
		try { cur = JSON.parse(localStorage.getItem(LS_LEADER) || 'null'); } catch (e) { cur = null; }
		if (!cur || cur.id === instanceId || t - cur.ts > 6000) {
			localStorage.setItem(LS_LEADER, JSON.stringify({ id: instanceId, ts: t }));
			setPassive(false);
		} else {
			setPassive(true);
		}
	}
	function setPassive(p) {
		if (p === passive) return;
		passive = p;
		var b = document.getElementById('banner');
		b.hidden = !p;
		b.textContent = p ? 'Chat RPG уже открыт в другой вкладке/источнике этого браузера — эта копия не отвечает в чат, чтобы не было дублей.' : '';
	}
	window.addEventListener('beforeunload', function () {
		try {
			var cur = JSON.parse(localStorage.getItem(LS_LEADER) || 'null');
			if (cur && cur.id === instanceId) localStorage.removeItem(LS_LEADER);
		} catch (e) { /* ничего */ }
	});

	/* ------------------------------------------------------------ игра + мост */
	var clockOffset = 0;
	function now() {
		return Date.now() + clockOffset;
	}

	var bridge = null, game = null, status = DEMO ? 'demo' : 'connecting', offlineSince = 0;
	var out = {
		reply: function (s, t) { if (bridge && !passive && settings.chatReplies) bridge.reply(s, t); },
		broadcast: function (t) { if (bridge && !passive && settings.chatReplies) bridge.broadcast(t); },
		live: function (a, b) { if (bridge && !passive && settings.liveEvents) bridge.live(a, b); },
		changed: function () { scheduleRender(); },
		save: function (data) { try { localStorage.setItem(LS_SAVE, data); } catch (e) { /* квота */ } },
		error: function (e) { if (window.console) console.error('[ChatRPG]', e); },
	};

	game = ChatRPG.createGame({ config: settings, save: localStorage.getItem(LS_SAVE), out: out, now: now });

	function onStatus(s) {
		status = s;
		if (s === 'offline' && !offlineSince) offlineSince = Date.now();
		if (s !== 'offline') offlineSince = 0;
		scheduleRender();
	}

	if (DEMO) {
		bridge = new ChatRPGDemo.DemoBridge({
			onMessage: game.onMessage, onDonation: game.onDonation, status: onStatus,
			game: function () { return game; },
			fastForward: function (sec) { clockOffset += sec * 1000; game.tick(); render(); },
			reset: function () { localStorage.removeItem(LS_SAVE); location.reload(); },
		});
	} else {
		bridge = new ChatRPGBridge.MinichatBridge({
			host: settings.host, port: settings.port, sendVia: settings.sendVia,
			onMessage: function (m) { game.onMessage(m); },
			onDonation: function (d) { game.onDonation(d); },
			onStatus: onStatus,
		});
	}

	setInterval(function () {
		leaderCheck();
		game.tick();
		render();
	}, 1000);
	leaderCheck();

	window.addEventListener('beforeunload', function () {
		try { localStorage.setItem(LS_SAVE, game.serialize()); } catch (e) { /* ничего */ }
	});

	/* ------------------------------------------------------------ отрисовка */
	function esc(s) {
		return String(s).replace(/[&<>"']/g, function (c) {
			return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
		});
	}
	var fmt = ChatRPG.fmtSec;
	var renderQueued = false, lastHtml = '', lastHitTs = 0;

	function scheduleRender() {
		if (renderQueued) return;
		renderQueued = true;
		setTimeout(function () { renderQueued = false; render(); }, 120);
	}

	function cmd(c) {
		return '<span class="cmd">' + esc(c) + '</span>';
	}

	function render() {
		var v = game.view(), h = [];
		var stTitle = { online: 'подключено к MiniChat', connecting: 'подключение…', offline: 'нет связи с MiniChat', demo: 'демо-режим' }[status] || status;

		h.push('<div class="card hdr"><span class="logo">⚔</span><span class="ttl">Chat RPG</span>' +
			'<span class="meta">' + (v.paused ? '⏸ пауза · ' : '') + 'героев: ' + v.heroCount +
			'<span class="st s-' + esc(status) + '" title="' + esc(stTitle) + '"></span></span></div>');
		if (status === 'offline' && offlineSince && Date.now() - offlineSince > 4000)
			h.push('<div class="offline-note">Нет связи с MiniChat (' + esc(settings.host + ':' + settings.port) + '). Запущен ли MiniChat?</div>');

		if (v.buffs.length) {
			h.push('<div class="chips">' + v.buffs.map(function (b) {
				return '<span class="chip">✨ ' + esc(b.name) + ' <small>' + esc(b.desc) + ' · ' + fmt(b.left) + '</small></span>';
			}).join('') + '</div>');
		}

		if (v.boss) {
			var b = v.boss, medals = ['🥇', '🥈', '🥉'];
			h.push('<div class="card boss"><div class="boss-top"><div class="boss-ico" id="boss-ico">' + esc(b.icon) + '</div>' +
				'<div><div class="label">Рейд-босс</div><div class="boss-name">' + esc(b.name) + '</div>' +
				'<div class="boss-sub">⏳ ' + fmt(b.left) + ' · бойцов: ' + b.fighters + '</div></div></div>' +
				'<div class="hpbar"><div class="hpfill" style="width:' + (b.pct * 100).toFixed(1) + '%"></div>' +
				'<div class="hptext">❤ ' + b.hp + ' / ' + b.maxHp + '</div></div>' +
				(b.top.length ? '<ol class="rank">' + b.top.map(function (x, i) {
					return '<li><span class="n">' + medals[i] + '</span><span class="nm">' + esc(x.name) + '</span><span class="v">' + x.dmg + '</span></li>';
				}).join('') + '</ol>' : '') +
				'<div class="cta">Пиши в чат ' + cmd('!удар') + ' и ' + cmd('!навык') + '</div></div>');
		}

		if (v.vote) {
			var vt = v.vote, max = 0;
			vt.options.forEach(function (o) { if (o.votes > max) max = o.votes; });
			h.push('<div class="card vote"><div class="label">Событие · голосование</div>' +
				'<div class="vote-ttl">📜 ' + esc(vt.title) + '<span class="timer' + (vt.left <= 10 ? ' urgent' : '') + '">' + fmt(vt.left) + '</span></div>' +
				'<div class="vote-txt">' + esc(vt.text) + '</div>' +
				vt.options.map(function (o) {
					return '<div class="opt' + (max && o.votes === max ? ' lead' : '') + '"><div class="bar" style="width:' + (o.pct * 100).toFixed(1) + '%"></div>' +
						'<span class="num">!' + o.n + '</span><span class="lbl">' + esc(o.label) + '</span><span class="cnt">' + o.votes + '</span></div>';
				}).join('') + '</div>');
		}

		if (!v.boss && !v.vote) {
			var rows = [];
			if (v.ritual && v.ritual.count > 0) rows.push('<div class="row"><span>🔥 Ритуал призыва</span><b>' + v.ritual.count + ' / ' + v.ritual.target + ' · !зов</b></div>');
			if (v.nextBossIn !== null) rows.push('<div class="row"><span>🐉 Следующий рейд</span><b>' + (v.active ? fmt(v.nextBossIn) : 'ждём зрителей') + '</b></div>');
			if (v.nextEventIn !== null) rows.push('<div class="row"><span>📜 Следующее событие</span><b>' + (v.active ? fmt(v.nextEventIn) : 'ждём зрителей') + '</b></div>');
			h.push('<div class="card idle">' + rows.join('') +
				'<div class="help">' + ['!герой маг', '!поход', '!я', '!магазин', '!дуэль ник', '!топ'].map(cmd).join(' ') + '</div></div>');
		}

		if (settings.showFeed && v.feed.length) {
			h.push('<div class="card feed"><div class="title-sm">Летопись</div>' + v.feed.slice(0, 6).map(function (e) {
				return '<div class="row k-' + esc(e.kind) + '">' + esc(e.text) + '</div>';
			}).join('') + '</div>');
		}

		if (settings.showTop && v.top.length) {
			h.push('<div class="card top"><div class="title-sm">🏆 Герои</div><ol class="rank">' + v.top.map(function (x, i) {
				return '<li class="' + (x.down ? 'down' : '') + '"><span class="n">' + (i + 1) + '</span><span class="nm">' + esc(x.icon) + ' ' + esc(x.name) +
					' <small>' + esc(x.cls) + '</small></span><span class="v">ур. ' + x.level + '</span></li>';
			}).join('') + '</ol></div>');
		}

		var html = h.join('');
		if (html !== lastHtml) {
			// карточки анимируются при появлении — не перерисовываем то, что не изменилось
			patch(panelEl, html);
			lastHtml = html;
		}
		if (v.boss) floatHits(v.boss.hits);
	}

	// перерисовка по карточкам: неизменённые узлы остаются (нет мигания анимаций)
	function patch(root, html) {
		var tmp = document.createElement('div');
		tmp.innerHTML = html;
		var next = Array.prototype.slice.call(tmp.children);
		var cur = Array.prototype.slice.call(root.children);
		for (var i = 0; i < next.length; i++) {
			var c = cur[i];
			if (c && c.className === next[i].className) {
				if (c.innerHTML !== next[i].innerHTML) c.innerHTML = next[i].innerHTML;
			} else if (c) {
				root.replaceChild(next[i], c);
			} else {
				root.appendChild(next[i]);
			}
		}
		for (var j = cur.length - 1; j >= next.length; j--) root.removeChild(cur[j]);
	}

	function floatHits(hits) {
		var fresh = hits.filter(function (x) { return x.ts > lastHitTs; });
		if (!fresh.length) return;
		lastHitTs = hits[0].ts;
		var ico = document.getElementById('boss-ico');
		if (!ico) return;
		var r = ico.getBoundingClientRect(), layer = document.getElementById('fx-layer');
		ico.classList.remove('hit');
		void ico.offsetWidth;
		ico.classList.add('hit');
		fresh.slice(0, 4).forEach(function (x, i) {
			var d = document.createElement('div');
			d.className = 'dmg' + (x.crit ? ' crit' : '');
			d.innerHTML = '−' + x.dmg + ' <small>' + esc(x.name) + (x.label ? ' · ' + esc(x.label) : '') + '</small>';
			d.style.left = (r.left + r.width / 2 + (Math.random() * 60 - 10)) + 'px';
			d.style.top = (r.top + 8 - i * 14) + 'px';
			d.style.animationDelay = (i * 0.12) + 's';
			layer.appendChild(d);
			setTimeout(function () { d.remove(); }, 1600 + i * 120);
		});
	}

	render();

	/* ------------------------------------------------------------ окно настроек */
	var settingsEl = document.getElementById('settings');
	var fieldsEl = document.getElementById('settings-fields');

	function openSettings() {
		fieldsEl.innerHTML = FIELDS.map(function (f) {
			var k = f[0], val = settings[k], input;
			if (f[2] === 'bool') input = '<input type="checkbox" name="' + k + '"' + (val ? ' checked' : '') + '>';
			else if (f[2] === 'select') input = '<select name="' + k + '">' + f[3].map(function (o) {
				return '<option value="' + o[0] + '"' + (String(val) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
			}).join('') + '</select>';
			else input = '<input type="' + f[2] + '" name="' + k + '" value="' + esc(val === undefined ? '' : val) + '"' + (f[2] === 'number' ? ' step="any" min="0"' : '') + '>';
			return '<label class="field"><span>' + esc(f[1]) + '</span>' + input + '</label>';
		}).join('');
		settingsEl.hidden = false;
	}

	document.getElementById('gear').addEventListener('click', openSettings);

	document.getElementById('settings-form').addEventListener('submit', function (e) {
		e.preventDefault();
		var saved = {};
		try { saved = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}'); } catch (err) { saved = {}; }
		FIELDS.forEach(function (f) {
			var el = fieldsEl.querySelector('[name="' + f[0] + '"]');
			if (!el) return;
			saved[f[0]] = f[2] === 'bool' ? el.checked : f[2] === 'number' ? Number(el.value) || 0 : el.value;
		});
		localStorage.setItem(LS_SETTINGS, JSON.stringify(saved));
		localStorage.setItem(LS_SAVE, game.serialize());
		location.reload();
	});

	settingsEl.addEventListener('click', function (e) {
		var act = e.target && e.target.dataset && e.target.dataset.act;
		if (e.target === settingsEl || act === 'close') settingsEl.hidden = true;
		if (act === 'export') {
			var blob = new Blob([game.serialize()], { type: 'application/json' });
			var a = document.createElement('a');
			a.href = URL.createObjectURL(blob);
			a.download = 'chatrpg-save-' + new Date().toISOString().slice(0, 10) + '.json';
			document.body.appendChild(a);
			a.click();
			a.remove();
		}
		if (act === 'wipe' && confirm('Удалить всех героев и прогресс? Это не отменить (сначала можно сделать экспорт).')) {
			localStorage.removeItem(LS_SAVE);
			window.onbeforeunload = null;
			game.load(JSON.stringify({ v: 1, heroes: {} }));
			location.reload();
		}
	});

	document.getElementById('import-file').addEventListener('change', function (e) {
		var file = e.target.files && e.target.files[0];
		if (!file) return;
		var reader = new FileReader();
		reader.onload = function () {
			if (game.load(String(reader.result))) {
				localStorage.setItem(LS_SAVE, game.serialize());
				alert('Прогресс загружен: героев — ' + Object.keys(game.state.heroes).length);
				settingsEl.hidden = true;
				render();
			} else {
				alert('Не похоже на сохранение Chat RPG');
			}
		};
		reader.readAsText(file);
	});

	window.ChatRPGApp = { game: game, bridge: function () { return bridge; }, settings: settings };
}());
