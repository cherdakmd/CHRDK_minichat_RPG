/* Пульт Chat RPG: SSE-поток состояния + команды на POST /api/cmd. Vanilla JS. */
'use strict';

var S = null;            // полный снимок /api/state
var lastHeroes = '';     // для сравнения, чтобы не перерисовывать таблицу во время правки
var lastPlatforms = '';
var settingsShown = false;

function $(id) { return document.getElementById(id); }

/* безопасный слушатель: отсутствие элемента не должно ронять весь пульт
   (одна упавшая строка раньше убивала вкладки и SSE) */
function on(id, ev, fn) {
	var el = document.getElementById(id);
	if (!el) {
		if (window.console && console.warn) console.warn('пульт: нет элемента #' + id + ' — слушатель «' + ev + '» не повешен');
		return;
	}
	el.addEventListener(ev, fn);
}

/* вкладки: делегирование на document, регистрируется САМЫМ ПЕРВЫМ —
   переключение работает, даже если дальше по файлу что-то сломалось */
document.addEventListener('click', function (e) {
	var t = e.target.closest && e.target.closest('.tab');
	if (!t || !t.dataset.tab) return;
	document.querySelectorAll('.tab').forEach(function (x) { x.classList.remove('t-active'); });
	document.querySelectorAll('.tab-section').forEach(function (x) { x.classList.remove('s-active'); });
	t.classList.add('t-active');
	var sec = document.querySelector('[data-section="' + t.dataset.tab + '"]');
	if (sec) sec.classList.add('s-active');
});
function esc(s) {
	return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
		return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
	});
}
function fmtSec(s) {
	s = Math.max(0, Math.ceil(s));
	var m = Math.floor(s / 60), r = s % 60;
	return m + ':' + (r < 10 ? '0' : '') + r;
}
function timeStr(ts) { return new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }

function toast(msg, err) {
	var t = $('toast');
	t.textContent = msg;
	t.className = 'toast' + (err ? ' toast-err' : '');
	t.hidden = false;
	clearTimeout(toast._t);
	toast._t = setTimeout(function () { t.hidden = true; }, 3200);
}

function api(url, body) {
	return fetch(url, {
		method: body === undefined ? 'GET' : 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: body === undefined ? undefined : JSON.stringify(body),
	}).then(function (r) {
		return r.json().then(function (j) {
			if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status));
			return j;
		});
	});
}
function cmd(body) {
	return api('/api/cmd', body).then(function (r) {
		refresh();
		return r;
	}).catch(function (e) { toast(e.message, true); });
}
function refresh() { return api('/api/state').then(function (st) { S = st; render(st); }).catch(function (e) { toast(e.message, true); }); }

/* ------------------------------------------------------------ статус */
function renderStatus(st) {
	var dot = $('status').querySelector('.dot');
	var txt = $('status-text');
	if (st.demo) { dot.className = 'dot d-demo'; txt.textContent = 'режим теста (боты)'; }
	else if (st.status === 'online') { dot.className = 'dot d-on'; txt.textContent = st.url.replace('ws://', ''); }
	else if (st.status === 'connecting') { dot.className = 'dot d-idle'; txt.textContent = 'подключение…'; }
	else { dot.className = 'dot d-off'; txt.textContent = 'нет связи с MiniChat'; }
	$('pause-btn').textContent = st.view.paused ? '▶ Старт' : '⏸ Пауза';
	var ver = $('ver') || $('ver2');
	if (ver) ver.textContent = 'v' + st.version;
}

/* ------------------------------------------------------------ босс */
function renderBoss(view) {
	var has = !!view.boss;
	$('boss-frame').hidden = !has;
	$('boss-empty').hidden = has;
	if (!has) {
		var r = view.ritual;
		$('boss-empty').innerHTML = r && r.count > 0
			? '🔥 <b>Ритуал призыва: ' + r.count + ' / ' + r.target + '</b> — зрители зовут босса командой !зов' +
				'<div class="bar" style="margin-top:6px"><div class="bar-fill bar-vote-opt" style="width:' + Math.round(r.pct * 100) + '%"></div></div>'
			: 'Рейда нет. Босс появится сам — или призывайте.';
		return;
	}
	var b = view.boss;
	$('boss-icon').textContent = b.icon || '👺';
	$('boss-name').textContent = b.name;
	$('boss-timer').textContent = fmtSec(b.left);
	$('boss-fighters').textContent = '⚔ ' + b.fighters;
	$('boss-hp').style.width = Math.max(0, Math.min(100, b.pct * 100)) + '%';
	var top = (b.top || []).map(function (t, i) {
		return '<span>' + (i + 1) + '. <b>' + esc(t.name) + '</b> — ' + t.dmg + ' урона</span>';
	}).join('');
	$('boss-top').innerHTML = top || '<span>Бить пока никто не успел — напишите !удар</span>';
}

/* ------------------------------------------------------------ голосование */
function renderVote(view) {
	var has = !!view.vote;
	$('vote-frame').hidden = !has;
	$('vote-empty').hidden = has;
	$('event-start').disabled = has;
	if (!has) return;
	var v = view.vote;
	$('vote-title').textContent = v.title;
	$('vote-text').textContent = v.text;
	$('vote-total').textContent = 'Голосов: ' + v.total;
	$('vote-timer').textContent = fmtSec(v.left);
	$('vote-options').innerHTML = v.options.map(function (o) {
		return '<div class="vote-opt"><div class="vote-label"><span>!'

 + o.n + ' — ' + esc(o.label) + '</span><span>' + o.votes + '</span></div>' +
			'<div class="bar"><div class="bar-fill bar-vote-opt" style="width:' + Math.round(o.pct * 100) + '%"></div></div></div>';
	}).join('');
}

/* ------------------------------------------------------------ летопись */
function renderFeed(view) {
	$('feed').innerHTML = (view.feed || []).map(function (e) {
		return '<div class="feed-item"><span class="feed-time">' + timeStr(e.ts) + '</span><span class="feed-kind">' + esc(e.kind) + '</span>' + esc(e.text) + '</div>';
	}).join('') || '<div class="muted-sm">Пока тихо…</div>';
}
function renderSentLog(st) {
	$('sent-log').innerHTML = (st.sentLog || []).map(function (e) {
		return '<div class="feed-item">[' + esc(e.service) + '] ' + esc(e.text) + '</div>';
	}).join('') || '<div class="muted-sm">Бот ещё ничего не отправлял.</div>';
}

/* ------------------------------------------------------------ игроки */
function heroRow(h) {
	var hpPct = Math.round(Math.max(0, h.hp) / h.maxHp * 100);
	return '<div class="hero' + (h.down ? ' hero-down' : '') + '" data-key="' + esc(h.key) + '">' +
		'<div class="hero-line">' +
			'<span>' + h.clsIcon + '</span>' +
			'<span class="hero-name">' + esc(h.name) + '</span>' +
			'<span class="hero-lvl">' + h.level + ' ур</span>' +
			'<span class="hero-svc">' + esc(h.service) + '</span>' +
			'<span class="hero-hp"><div class="bar"><div class="bar-fill bar-hp" style="width:' + hpPct + '%"></div></div></span>' +
			'<span class="hero-stat">❤ ' + Math.max(0, h.hp) + '/' + h.maxHp + '</span>' +
			(h.down ? '<span class="hero-stat" style="color:var(--red)">в нокауте</span>' : '') +
		'</div>' +
		'<div class="hero-line hero-gear">⚔ ' + esc(h.weapon) + ' · 🛡 ' + esc(h.armor) + ' · 🧪 ' + h.potions + ' · 💰 ' + h.gold +
			' · 💎 ' + (h.coins || 0) + ' · убито ' + h.kills + ' · дуэлей ' + h.duelsWon + ' · урон по боссам ' + h.bossDamage + '</div>' +
		'<div class="hero-actions">' +
			'<span class="hero-stat">золото</span>' +
			'<input class="mini-input" type="number" data-edit="gold" value="' + h.gold + '">' +
			'<span class="hero-stat">зелья</span>' +
			'<input class="mini-input" type="number" data-edit="potions" value="' + h.potions + '">' +
			'<button class="mini-btn" data-act="hp" title="Полное исцеление">❤ 100%</button>' +
			'<button class="mini-btn" data-act="del">🗑 сброс героя</button>' +
		'</div>' +
	'</div>';
}

function renderHeroes(st, force) {
	var heroes = st.heroes || [];
	var q = ($('hero-search').value || '').trim().toLowerCase();
	var shown = q ? heroes.filter(function (h) {
		return h.name.toLowerCase().indexOf(q) >= 0 || h.service.toLowerCase().indexOf(q) >= 0;
	}) : heroes;
	var key = JSON.stringify(shown);
	if (!force && key === lastHeroes) return;
	var editing = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.edit;
	if (editing && !force) return; // не мешаем правке
	lastHeroes = key;
	$('heroes-list').innerHTML = shown.map(heroRow).join('') ||
		'<div class="muted-sm">Героев ещё нет — они появятся, когда зрители напишут !герой.</div>';
	$('players-count').textContent = heroes.length;
	$('heroes-meta').textContent = 'всего ' + heroes.length + ' · активных за 10 мин: ' + st.view.active;
}

function heroAction(card, act, value, btn) {
	var key = card.dataset.key;
	if (act === 'del') {
		if (btn.dataset.confirm !== '1') {
			btn.dataset.confirm = '1';
			btn.classList.add('confirm');
			btn.textContent = 'точно сбросить?';
			setTimeout(function () { btn.dataset.confirm = ''; btn.classList.remove('confirm'); btn.textContent = '🗑 сброс героя'; }, 4000);
			return;
		}
		return cmd({ type: 'heroEdit', key: key, del: true }).then(function () { toast('Герой сброшен'); });
	}
	var body = { type: 'heroEdit', key: key };
	if (act === 'hp') body.setHp = 99999;
	if (act === 'gold') body.setGold = Math.max(0, Number(value) || 0);
	if (act === 'potions') body.addPotions = (Number(value) || 0);
	return cmd(body);
}

/* ------------------------------------------------------------ платформы */
function renderPlatforms(st, force) {
	var svcs = st.services || {};
	var names = Object.keys(svcs);
	var key = JSON.stringify(svcs);
	if (!force && key === lastPlatforms) return;
	lastPlatforms = key;
	$('platforms-list').innerHTML = names.map(function (name) {
		var p = svcs[name];
		var state = !p.writable
			? 'только чтение (донат-сервис)'
			: (p.recent ? 'активен недавно' : 'тишина');
		var seen = p.lastMsg ? 'писал в ' + timeStr(p.lastMsg) : 'пока не писал';
		return '<div class="plat">' +
			'<span class="plat-name">' + esc(name) + '</span>' +
			'<span class="plat-state">' + state + ' · ' + seen + '</span>' +
			'<label class="switch" title="Ответы бота в этот чат">' +
				'<input type="checkbox" data-plat="' + esc(name) + '"' + (p.replies ? ' checked' : '') + (!p.writable ? ' disabled' : '') + '>' +
				'<i></i>' +
			'</label>' +
		'</div>';
	}).join('') || '<div class="muted-sm">Платформы появятся, когда в подключённых чатах придут первые сообщения.</div>';
}

/* ------------------------------------------------------------ настройки */
var GAME_FIELDS = [
	['tag', 'Префикс ответов бота'],
	['admins', 'Доп. админы (через запятую)'],
	['bossInterval', 'Рейды каждые N минут (0 — выкл.)'],
	['bossDuration', 'Секунд на убийство босса'],
	['bossAttackEvery', 'Секунд между атаками босса'],
	['summaryEvery', 'Секунд между сводками рейда'],
	['eventInterval', 'События каждые N минут (0 — выкл.)'],
	['voteDuration', 'Секунд на голосование'],
	['questCooldown', 'Перезарядка похода, сек'],
	['restCooldown', 'Перезарядка отдыха, сек'],
	['hitCooldown', 'Перезарядка удара, сек'],
	['skillCooldown', 'Перезарядка навыка, сек'],
	['duelCooldown', 'Перезарядка дуэлей, сек'],
	['downTime', 'Секунд без сознания'],
	['donationDamage', 'Урон боссу за 1 единицу доната'],
	['bossOnDonation', 'Донат от суммы N призывает босса (0 — выкл.)'],
	['donationBuffMinutes', 'Минут «Щедрости мецената»'],
	['activeMinutes', 'Минут активности зрителя'],
	['startGold', 'Стартовое золото героя'],
	['allowLink', 'Привязка героя между платформами (!привязать)', 'bool'],
	['donationCoins', '💎 за 1 единицу доната (0 — не начислять)'],
	['coinShop', 'Донат-магазин (!донатмагазин)', 'bool'],
	['viewerSummon', 'Ритуал призыва босса чатом (!зов)', 'bool'],
	['summonTarget', 'Сколько нужно для ритуала призыва'],
	['summonPersonalCd', 'Перезарядка !зов, сек'],
	['summonReward', 'Награда участникам ритуала, золото'],
	['summonAnnounceEvery', 'Объявлять прогресс ритуала каждые N взносов (0 — только итог)'],
	['greetNewHero', 'Приветствовать нового героя в чате'],
];
var SERVER_FIELDS = [
	['mcHost', 'Хост MiniChat'],
	['mcPort', 'Порт MiniChat'],
	['botName', 'Имя бота в чате (фильтр эха)'],
	['sendInterval', 'Пауза между сообщениями бота, мс'],
	['maxLen', 'Макс. длина сообщения бота'],
	['rateLimitPerMin', 'Ответов в минуту на платформу (0 — без лимита)'],
	['twitchChannel', '🟣 Twitch: канал (без #) — прямое подключение'],
	['twitchNick', '🟣 Twitch: ник бот-аккаунта (для ответов)'],
	['twitchToken', '🟣 Twitch: OAuth-токен (chat:edit), пусто — только чтение'],
	['vkPlayChannel', '🔵 VKPlay: канал live.vkvideo.ru (имя из адреса)'],
	['vkPlayToken', '🔵 VKPlay: accessToken (localStorage «auth»), пусто — только чтение'],
	['youtubeTarget', '🔴 YouTube: ID видео/канала (UC…)/@хэндл/ссылка — только чтение'],
	['youtubeApiKey', '🔴 YouTube: API-ключ (необязателен, надёжнее скрейпа)'],
	['twitchClientId', '🟣 Twitch: Client ID приложения (для кнопки «Войти») '],
];

function renderSettings(st, force) {
	if (settingsShown && !force && !oauthDirty) return;
	settingsShown = true;
	oauthDirty = false;
	var g = st.settings.game, sv = st.settings.server;
	// булевы правила — тумблерами в отдельной сетке, числовые — полями
	$('game-settings').innerHTML = '<div class="qgrid" style="grid-column:1/-1">' +
		GAME_FIELDS.filter(function (f) { return f[2] === 'bool'; }).map(function (f) {
			return '<label class="qrow"><span>' + esc(f[1]) + '</span>' +
				'<span class="switch"><input type="checkbox" data-set="game:' + esc(f[0]) + '"' + (g[f[0]] ? ' checked' : '') + '><i></i></span></label>';
		}).join('') + '</div>' +
		GAME_FIELDS.filter(function (f) { return f[2] !== 'bool'; }).map(function (f) {
			return '<div class="field"><label>' + esc(f[1]) + '</label>' +
				'<input class="input" data-set="game:' + esc(f[0]) + '" value="' + esc(g[f[0]]) + '"></div>';
		}).join('');
	$('server-settings').innerHTML = SERVER_FIELDS.map(function (f) {
		return '<div class="field"><label>' + esc(f[1]) + '</label>' +
			'<input class="input" data-set="server:' + esc(f[0]) + '" value="' + esc(sv[f[0]]) + '"></div>';
	}).join('');
	twitchOauthHint(sv);
	var fieldHtml = function (f) {
		if (f[2] === 'select') {
			return '<div class="field"><label>' + esc(f[1]) + '</label>' +
				'<select class="input" data-set="server:' + esc(f[0]) + '">' +
				f[3].map(function (t) { return '<option value="' + esc(t[0]) + '"' + (sv[f[0]] === t[0] ? ' selected' : '') + '>' + esc(t[1]) + '</option>'; }).join('') +
				'</select></div>';
		}
		return '<div class="field"><label>' + esc(f[1]) + '</label>' +
			'<input class="input" type="number" step="any" data-set="server:' + esc(f[0]) + '" value="' + esc(sv[f[0]]) + '"></div>';
	};
	$('ov-look').innerHTML = OV_LOOK_FIELDS.map(fieldHtml).join('');
	$('ov-size').innerHTML = OV_SIZE_FIELDS.map(fieldHtml).join('');
	$('set-voteWithoutPrefix').checked = !!g.voteWithoutPrefix;
	$('set-sendVia').checked = sv.sendVia === 'rest';
	$('ov-fit').checked = sv.overlayFit !== false;
	$('ov-sound').checked = sv.overlaySound !== false;
	var hiddenList = (sv.overlayHide || '').split(',');
	$('overlay-modules').innerHTML = OVERLAY_MODULES.map(function (m) {
		return '<label class="modchip"><input type="checkbox" id="ov-hide-' + m[0] + '"' +
			(hiddenList.indexOf(m[0]) < 0 ? ' checked' : '') + '><i class="dot2"></i><span>' + esc(m[1]) + '</span></label>';
	}).join('');
	$('backups-note').textContent = 'Копий прогресса: ' + (st.backups.length || 0) +
		(st.backups.length ? ' (последняя: ' + st.backups[0] + ')' : '');
	updateOverlayUrl();
}

/* ------------------------------------------------------------ оверлей для OBS */
var OV_LOOK_FIELDS = [
	['overlayTheme', 'Тема оверлея', 'select', [
		['classic', 'Классика'], ['pixel', 'Пиксель'], ['neon', 'Неон'],
		['parchment', 'Пергамент'], ['terminal', 'Терминал'], ['winter', 'Зима ❄'],
	]],
	['overlayFont', 'Шрифт', 'select', [
		['game', 'Игра (Kurale + Inter)'], ['pixel', 'Пиксель (Pixelify Sans)'],
		['arial', 'Arial — компактный'], ['verdana', 'Verdana — крупный, для телефона'],
		['system', 'Системный'],
	]],
	['overlayParticles', 'Частицы атмосферы', 'select', [
		['', 'Выключены'], ['snow', 'Снег ❄'], ['embers', 'Угли 🔥'], ['stars', 'Звёзды ✦'],
	]],
];
var OV_SIZE_FIELDS = [
	['overlaySize', 'Размер текста, % (100 = как есть, 120 — крупнее)'],
	['overlayToastSize', 'Размер всплывашек, %'],
	['overlayToastTime', 'Всплывашка висит, секунд'],
	['overlayWidth', 'Ширина макета (?w=), если без автоподгонки'],
	['overlayScale', 'Масштаб (?scale=), если без автоподгонки'],
];
var OV_NUM = ['overlaySize', 'overlayToastSize', 'overlayToastTime', 'overlayWidth', 'overlayScale'];

var OVERLAY_MODULES = [
	['boss', 'Босс'], ['vote', 'Голосование'], ['ritual', 'Ритуал'],
	['buffs', 'Баффы'], ['top', 'Топ героев'], ['feed', 'Летопись'],
	['idle', 'Таймеры'], ['count', 'Счётчик героев'], ['season', 'Сезон'],
];

// живое значение из инпута (пусть URL пересобирается до «Сохранить»)
function ovVal(key, def) {
	var el = document.querySelector('[data-set="server:' + key + '"]');
	if (!el) return def;
	var n = Number(el.value);
	return (el.value !== '' && !isNaN(n)) ? n : def;
}

function overlayHideList() {
	var hidden = OVERLAY_MODULES.filter(function (m) {
		var el = $('ov-hide-' + m[0]);
		return el && el.checked;
	}).map(function (m) { return m[0]; });
	return hidden.join(',');
}

function overlayUrl() {
	// настройки теперь применяются к сцене сами (SSE), ссылка всегда одна
	return location.origin + '/overlay';
}

function bossUrl() {
	return location.origin + '/boss';
}

function updateOverlayUrl() {
	var el = $('overlay-url');
	if (el) el.value = overlayUrl();
	var bb = $('boss-url');
	if (bb) bb.value = bossUrl();
	var warn = $('overlay-warn');
	if (warn) warn.hidden = OVERLAY_MODULES.some(function (m) {
		var c = $('ov-hide-' + m[0]);
		return c && c.checked;
	});
}

function applyOverlayPreset(name) {
	var w = document.querySelector('[data-set="server:overlayWidth"]');
	if (!w) return;
	if (name === 'phone') w.value = 380;
	if (name === 'vertical') w.value = 560;
	if (name === 'wide') w.value = 700;
	updateOverlayUrl();
	toast('Ширина «' + w.value + '» — нажми «Сохранить», сцена в OBS обновится сама');
}

function copyOverlayUrl(kind) {
	var url, label = 'Адрес оверлея';
	if (kind === 'boss') { url = bossUrl(); label = 'Босс-адрес'; }
	else if (kind === 'demo-ov') { url = overlayUrl() + '?demo=1'; label = 'Тест-сцена оверлея'; }
	else if (kind === 'demo-boss') { url = bossUrl() + '?demo=1'; label = 'Тест-сцена босса'; }
	else url = overlayUrl();
	function done() { toast(label + ' скопирован — вставь в источник «Браузер»'); }
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(url).then(done, function () { fallbackCopy(url); done(); });
	} else { fallbackCopy(url); done(); }
}

function fallbackCopy(text) {
	var ta = document.createElement('textarea');
	ta.value = text;
	document.body.appendChild(ta);
	ta.select();
	try { document.execCommand('copy'); } catch (e) { /* ручное копирование */ }
	document.body.removeChild(ta);
}

var SAVE_GROUPS = {
	game: null, // собирается отдельно (data-set="game:…")
	server: ['mcHost', 'mcPort', 'botName', 'sendInterval', 'maxLen', 'rateLimitPerMin',
		'twitchChannel', 'twitchNick', 'twitchToken', 'vkPlayChannel', 'vkPlayToken',
		'youtubeTarget', 'youtubeApiKey', 'twitchClientId'],
	'ov-look': ['overlayTheme', 'overlayFont', 'overlayParticles'],
	'ov-size': ['overlaySize', 'overlayToastSize', 'overlayToastTime', 'overlayWidth', 'overlayScale'],
	'ov-modules': null,
	'ov-switch': null,
};

function saveGroup(what) {
	var body = { type: 'settings', game: {}, server: {} };
	var done = function () { toast('Настройки сохранены — сцена в OBS обновится сама'); };
	if (what === 'game') {
		document.querySelectorAll('[data-set^="game:"]').forEach(function (el) {
			var key = el.dataset.set.split(':')[1];
			if (el.type === 'checkbox') { body.game[key] = el.checked; return; }
			var num = Number(el.value);
			body.game[key] = (el.value !== '' && !isNaN(num)) ? num : el.value;
			if (key === 'tag' && el.value === '') body.game.tag = '';
		});
		body.game.voteWithoutPrefix = $('set-voteWithoutPrefix').checked;
		return cmd(body).then(done);
	}
	if (what === 'ov-modules') {
		body.server.overlayHide = overlayHideList();
		return cmd(body).then(done);
	}
	if (what === 'ov-switch') {
		body.server.overlayFit = $('ov-fit').checked;
		body.server.overlaySound = $('ov-sound').checked;
		return cmd(body).then(done);
	}
	(SAVE_GROUPS[what] || []).forEach(function (key) {
		var el = document.querySelector('[data-set="server:' + key + '"]');
		if (!el) return;
		var num = Number(el.value);
		body.server[key] = (OV_NUM.indexOf(key) >= 0 && el.value !== '' && !isNaN(num)) ? num : el.value;
	});
	if (what === 'server') body.server.sendVia = $('set-sendVia').checked ? 'rest' : 'ws';
	return cmd(body).then(done);
}

/* ------------------------------------------------------------ 🔑 авторизация через браузер */
var oauthDirty = false;
window.addEventListener('message', function (ev) { // oauth.html сообщает об успехе входа
	if (!ev.data || ev.data.source !== 'chatrpg-oauth') return;
	oauthDirty = true;
	toast(ev.data.ok ? '✓ Twitch: вход выполнен, бот «' + ev.data.login + '»' : 'вход не удался');
});

function twitchOauthHint(sv) {
	var el = $('twitch-oauth-hint');
	if (!el) return;
	el.textContent = sv.twitchToken
		? ('✓ токен есть' + (sv.twitchNick ? ' · бот: ' + sv.twitchNick : ''))
		: 'токена нет — бот только читает чат';
}

function oauthRedirectUrl() { return location.origin + '/oauth/twitch'; }

function openTwitchOauth() {
	var cid = ($('[data-set="server:twitchClientId"]') || {}).value;
	if (!cid) {
		toast('Сначала создай приложение на dev.twitch.tv и вставь его Client ID — см. подсказку ниже кнопки');
		return;
	}
	var url = 'https://id.twitch.tv/oauth2/authorize?response_type=token' +
		'&client_id=' + encodeURIComponent(cid) +
		'&redirect_uri=' + encodeURIComponent(oauthRedirectUrl()) +
		'&scope=' + encodeURIComponent('chat:read chat:edit') +
		'&force_verify=true&state=' + Date.now();
	window.open(url, 'chatrpg-oauth', 'width=520,height=720');
}

function applyVKPaste() {
	var box = $('vk-paste');
	if (!box || !box.value.trim()) return toast('Сначала вставь скопированное из консоли VKPlay');
	cmd({ type: 'oauthVKPlay', data: box.value }).then(function (r) {
		if (r && r.ok) {
			box.value = '';
			oauthDirty = true;
			toast('✓ VKPlay: токен сохранён — бот теперь отвечает в чат VKPlay');
		} else toast('✗ ' + ((r && r.error) || 'не удалось разобрать вставку'));
	});
}

/* ------------------------------------------------------------ тест с ботами */
var lastIncoming = '';
function renderDemo(st, force) {
	var b = $('demo-toggle');
	if (b) b.textContent = st.demo ? '⏹ Выключить ботов' : '🤖 Включить ботов';
	var h = $('demo-hint');
	if (h) h.textContent = st.demo ? 'боты играют — смотри «Игра» и летопись' : 'боты выключены';
	var key = JSON.stringify(st.incomingLog || []);
	if (!force && key === lastIncoming) return;
	lastIncoming = key;
	var el = $('incoming-log');
	if (el) el.innerHTML = (st.incomingLog || []).map(function (e) {
		return '<div class="feed-item"><span class="feed-time">' + timeStr(e.ts) + '</span><b>[' + esc(e.service) + ']</b> ' + esc(e.name) + ': ' + esc(e.text) + '</div>';
	}).join('') || '<div class="muted-sm">Сообщений ещё не было — включи ботов или открой чат.</div>';
}

/* ------------------------------------------------------------ справка */
var THEMES_GALLERY = [
	['classic', 'Классика'], ['pixel', 'Пиксель'], ['neon', 'Неон'],
	['parchment', 'Пергамент'], ['terminal', 'Терминал'], ['winter', 'Зима ❄'],
];
var thumbsDone = false;
function renderHelp(st, force) {
	if (thumbsDone && !force) return;
	thumbsDone = true;
	$('theme-thumbs').innerHTML = THEMES_GALLERY.map(function (t) {
		return '<a class="theme-thumb" href="/overlay?theme=' + t[0] + '" target="_blank" title="Открыть оверлей с темой «' + t[1] + '»">' +
			'<img src="/docs/theme-' + t[0] + '.svg" alt="Тема ' + t[1] + '"><span>' + t[1] + '</span></a>';
	}).join('');
}

/* ------------------------------------------------------------ главный рендер */
var lastBossKey = '';
function renderBossSelect(st) {
	// заполняем, когда список боссов изменился (force не нужен — список почти статичен)
	var key = JSON.stringify(st.bosses || []);
	if (key === lastBossKey) return;
	lastBossKey = key;
	var el = $('raid-pick');
	if (!el) return;
	el.innerHTML = '<option value="">— выбрать —</option>' +
		(st.bosses || []).map(function (b) { return '<option value="' + esc(b.id) + '">' + b.icon + ' ' + esc(b.name) + '</option>'; }).join('');
}

function render(st, force) {
	renderStatus(st);
	renderQuickbar(st);
	renderBossSelect(st);
	renderBoss(st.view);
	renderVote(st.view);
	renderFeed(st.view);
	renderSentLog(st);
	renderHeroes(st, force);
	renderPlatforms(st, force);
	renderSettings(st, force);
	renderDemo(st, force);
	renderHelp(st, force);
	renderCbSprites(st);
	renderCustomBosses(st);
	renderDiag(st, force);
}

/* ------------------------------------------------------------ 📢 диагностика связи */
var DIAG_LABELS = {
	ok: ['команда ✓', 'd-ok'], 'not-cmd': ['не команда', 'd-warn'], plain: ['без «!»', 'd-dim'],
	echo: ['эхо бота', 'd-dim'], paused: ['⏸ пауза', 'd-warn'], vote: ['голос', 'd-dim'],
	'no-text': ['⚠ без текста', 'd-bad'], empty: ['пусто', 'd-dim'], unk: ['⚠ без платформы', 'd-warn'],
	dup: ['дубль', 'd-dim'],
};
var lastDiagKey = '';
function renderDiag(st, force) {
	var d = st.diag || {}, log = st.diagLog || [];
	var sent = st.sentLog || [];
	var key = d.msg + '|' + JSON.stringify(log) + '|' + sent.length + (sent[0] ? sent[0].ts : '');
	if (!force && key === lastDiagKey) return;
	lastDiagKey = key;
	var counters = [
		['принято', d.msg || 0, 'd-ok'], ['команд', d.cmd || 0, 'd-ok'],
		['не команд', d.notCmd || 0, d.notCmd ? 'd-warn' : ''],
		['без «!»', d.plain || 0, ''], ['эхо', d.echo || 0, ''],
		['на паузе', d.paused || 0, d.paused ? 'd-warn' : ''],
		['голосов', d.vote || 0, ''], ['донатов', d.donations || 0, ''],
		['без текста', d.noText || 0, d.noText ? 'd-bad' : ''],
		['без платформы', d.unk || 0, d.unk ? 'd-warn' : ''],
	];
	var ce = $('diag-counters');
	if (ce) ce.innerHTML = counters.map(function (c) {
		return '<span class="diag-chip ' + c[2] + '"><b>' + c[1] + '</b> ' + c[0] + '</span>';
	}).join('');
	// кто писал (по журналу) и куда уходили ответы (по исходящим)
	var inBy = {}, outBy = {};
	log.forEach(function (e) { if (e.verdict !== 'no-text') inBy[e.service] = (inBy[e.service] || 0) + 1; });
	sent.forEach(function (e) { outBy[e.service] = (outBy[e.service] || 0) + 1; });
	var io = $('diag-io');
	if (io) io.innerHTML =
		'<div><span class="muted-sm">писали с:</span> ' +
		(Object.keys(inBy).map(function (s) { return '<span class="diag-chip"><b>' + inBy[s] + '</b> ' + esc(s) + '</span>'; }).join('') || '<span class="muted-sm">—</span>') + '</div>' +
		'<div><span class="muted-sm">бот писал в:</span> ' +
		(Object.keys(outBy).map(function (s) { return '<span class="diag-chip d-ok"><b>' + outBy[s] + '</b> ' + esc(s) + '</span>'; }).join('') || '<span class="muted-sm">пока никуда — см. подсказку</span>') + '</div>';
	var hint = $('diag-hint');
	if (hint) {
		if (!d.msg) hint.innerHTML = '⚠ Сообщения вообще не приходят — проверь, что MiniChat запущен и в нём включён интеграция WebSocket (порт ' + (S && S.settings && S.settings.server.mcPort || 4848) + ').';
		else if (d.noText && !d.cmd) hint.innerHTML = '⚠ Сообщения приходят <b>без текста</b> — мост не смог разобрать MessageKit. Пришли список полей из журнала ниже в issue.';
		else if (!d.cmd && d.paused) hint.innerHTML = '⏸ Игра на паузе — команды глотаются. Нажми «▶ Старт» сверху.';
		else if (!d.cmd && d.notCmd) hint.innerHTML = 'Команды не распознаны — проверь написание (!герой, !удар). Список команд — во вкладке «?».';
		else if (d.cmd && !sent.length) hint.innerHTML = '⚠ Команды исполняются, но бот <b>не отправил ни одного сообщения</b> — проверь тумблеры ответов в карточке «Чаты» выше и параметр «Куда отправлять» (sendVia) в Настройках.';
		else if (d.unk && !sent.length) hint.innerHTML = '⚠ MiniChat передаёт сообщения <b>без платформы</b> (Service = Unknown) — бот не знает, куда отвечать. Напиши «!герой» из чата платформы (Twitch/YouTube), а не из окна MiniChat, или пришли скрин в issue.';
		else if (d.cmd) hint.innerHTML = '✓ Команды доходят, исполняются и ответы уходят в чаты: ' +
			(Object.keys(outBy).map(function (s) { return s + ' ×' + outBy[s]; }).join(', ') || '—') + '. Если в чате их не видно — смотри вкладку «Тест» → «Исходящие».';
		else hint.innerHTML = '';
	}
	var le = $('diag-log');
	if (le) le.innerHTML = log.map(function (e) {
		var l = DIAG_LABELS[e.verdict] || [e.verdict, ''];
		return '<div class="feed-item"><span class="feed-time">' + timeStr(e.ts) + '</span>[' + esc(e.service) + '] ' +
			esc(e.name) + ': ' + esc(e.text || '') + ' <span class="' + l[1] + '">' + l[0] + '</span></div>';
	}).join('') || '<div class="muted-sm">Пока ничего не приходило. Напиши !герой в чат — и здесь появится вердикт.</div>';
}
on('diag-test', 'click', function () {
	cmd({ type: 'diagTest' }).then(function (r) {
		if (r && r.ok) toast('Тест ушёл: вердикт «' + (r.verdict || 'ok') + '» — смотри журнал ниже');
		else toast('Тест не прошёл: ' + (r && r.error || '?'));
	});
});

/* ------------------------------------------------------------ конструктор боссов */
var cbEditId = null, cbSpriteKey = '';
var CB_FALLBACK_ICON = '👹';
function cbList() { return (S && S.settings && S.settings.server && S.settings.server.customBosses) || []; }
function renderCbSprites(st) {
	var key = JSON.stringify((st.bosses || []).map(function (b) { return b.id; }));
	if (key === cbSpriteKey) return;
	cbSpriteKey = key;
	var el = $('cb-sprite');
	if (!el) return;
	el.innerHTML = '<option value="">— без спрайта (эмодзи) —</option>' +
		(st.bosses || []).map(function (b) { return '<option value="' + esc(b.id) + '">спрайт: ' + b.icon + ' ' + esc(b.name) + '</option>'; }).join('');
}
function cbForm() {
	return {
		name: $('cb-name').value.trim(),
		icon: $('cb-icon').value.trim() || CB_FALLBACK_ICON,
		hp: Number($('cb-hp').value) || 500,
		atk: Number($('cb-atk').value) || 20,
		intro: $('cb-intro').value.trim(),
		taunt: $('cb-taunt').value.trim(),
		rage: $('cb-rage').value.trim(),
		death: $('cb-death').value.trim(),
		spr: $('cb-sprite').value || '',
		aura: $('cb-aura').value || '#B967FF',
		weekendOnly: $('cb-weekend').checked,
	};
}
function cbFillForm(c) {
	cbEditId = c ? c.id : null;
	$('cb-name').value = c ? c.name : '';
	$('cb-icon').value = c ? c.icon : '';
	$('cb-hp').value = c ? c.hp : '';
	$('cb-atk').value = c ? c.atk : '';
	$('cb-intro').value = c && c.intro ? c.intro : '';
	$('cb-taunt').value = c && c.taunt ? c.taunt : '';
	$('cb-rage').value = c && c.rage ? c.rage : '';
	$('cb-death').value = c && c.death ? c.death : '';
	$('cb-sprite').value = (c && c.spr) || '';
	$('cb-aura').value = (c && c.aura) || '#B967FF';
	$('cb-weekend').checked = !!(c && c.weekendOnly);
	cbPreview();
	$('cb-save').textContent = c ? '💾 Изменить босса' : '💾 Сохранить босса';
}
function cbPreview() {
	var f = cbForm();
	var spr = $('cb-sprite').value;
	$('cb-preview').innerHTML = (spr ? '<img class="spr" style="width:48px;height:48px;image-rendering:pixelated" src="/sprites/' + esc(spr) + '.svg" alt="">' : '<span style="font-size:38px">' + esc(f.icon) + '</span>') +
		'<b style="margin-left:10px;color:' + esc(f.aura) + '">' + esc(f.name || 'Безымянный') + '</b>';
}
function renderCustomBosses(st) {
	var list = cbList();
	var el = $('cb-list');
	if (!el) return;
	el.innerHTML = list.length ? list.map(function (c) {
		return '<div class="cb-item"><span class="cb-ico">' + esc(c.icon) + '</span><b>' + esc(c.name) + '</b>' +
			'<span class="muted-sm">· ❤ ' + c.hp + ' · ⚔ ' + c.atk + (c.weekendOnly ? ' · выходной' : '') + '</span><span style="flex:1"></span>' +
			'<button class="btn btn-ghost" data-cb-act="summon" data-cb-id="' + esc(c.id) + '">🔥</button>' +
			'<button class="btn btn-ghost" data-cb-act="edit" data-cb-id="' + esc(c.id) + '">✏</button>' +
			'<button class="btn btn-ghost" data-cb-act="del" data-cb-id="' + esc(c.id) + '">🗑</button></div>';
	}).join('') : '<div class="muted-sm">Своих боссов пока нет — соберите первого ниже.</div>';
}
function cbSave() {
	var f = cbForm();
	if (!f.name) { toast('Дай боссу имя'); return; }
	var list = cbList().filter(function (c) { return c.id !== cbEditId; });
	var item = f;
	item.id = cbEditId || ('custom-' + Date.now().toString(36));
	list.push(item);
	if (list.length > 30) { toast('Не больше 30 своих боссов'); return; }
	cmd({ type: 'bosses', list: list }).then(function () {
		toast(cbEditId ? 'Босс «' + f.name + '» обновлён' : 'Босс «' + f.name + '» в пуле спавна');
		cbFillForm(null);
	});
}
function cbAct(act, id) {
	var list = cbList();
	if (act === 'summon') { cmd({ type: 'raid', bossId: id }).then(function () { toast('Призываю…'); }); return; }
	if (act === 'edit') { cbFillForm(list.filter(function (c) { return c.id === id; })[0]); return; }
	if (act === 'del') {
		var rest = list.filter(function (c) { return c.id !== id; });
		cmd({ type: 'bosses', list: rest }).then(function () { toast('Босс удалён'); if (cbEditId === id) cbFillForm(null); });
	}
}

/* ------------------------------------------------------------ события */

on('pause-btn', 'click', function () {
	if (!S) return;
	cmd({ type: 'pause', value: !S.view.paused });
});
on('raid-random', 'click', function () { cmd({ type: 'raid' }); });
on('raid-rare', 'click', function () { cmd({ type: 'raid', rare: true }).then(function () { toast('💎 Редкий босс (×1.5 HP и награды)'); }); });
on('raid-summon', 'click', function () { cmd({ type: 'raid', bossId: $('raid-pick').value || null }); });
on('event-start', 'click', function () { cmd({ type: 'event' }); });
on('announce-send', 'click', function () {
	var v = $('announce-text').value.trim();
	if (!v) return;
	cmd({ type: 'announce', text: v }).then(function () { $('announce-text').value = ''; toast('Отправлено в активные чаты'); });
});
on('announce-text', 'keydown', function (e) { if (e.key === 'Enter') $('announce-send').click(); });

on('hero-search', 'input', function () { if (S) renderHeroes(S, true); });

document.addEventListener('change', function (e) {
	var el = e.target;
	if (el.dataset && el.dataset.edit) {
		var card = el.closest('.hero');
		heroAction(card, el.dataset.edit, el.value);
	}
	if (el.dataset && el.dataset.plat) {
		cmd({ type: 'platform', service: el.dataset.plat, replies: el.checked })
			.then(function () { toast('Ответы «' + el.dataset.plat + '»: ' + (el.checked ? 'вкл' : 'выкл')); });
	}
});
document.addEventListener('click', function (e) {
	var act = e.target.dataset && e.target.dataset.act;
	if (act === 'hp') heroAction(e.target.closest('.hero'), 'hp');
	if (act === 'del') heroAction(e.target.closest('.hero'), 'del', null, e.target);
});
document.addEventListener('keydown', function (e) {
	if (e.key === 'Enter' && e.target.dataset && e.target.dataset.edit) e.target.blur();
});

document.addEventListener('click', function (e) {
	if (e.target.dataset && e.target.dataset.save) saveGroup(e.target.dataset.save);
});
// любое изменение полей настроек (в т.ч. оверлея) — пересобрать ссылку и предупреждение
document.addEventListener('input', function (e) {
	if (e.target.dataset && e.target.dataset.set && e.target.dataset.set.indexOf('server:') === 0) updateOverlayUrl();
});
on('ov-fit', 'change', updateOverlayUrl);
on('ov-sound', 'change', updateOverlayUrl);
on('overlay-modules', 'change', updateOverlayUrl);
on('overlay-copy', 'click', function () { copyOverlayUrl('overlay'); });
on('boss-copy', 'click', function () { copyOverlayUrl('boss'); });

/* конструктор боссов: кнопки и живой превью */
on('cb-save', 'click', cbSave);
on('cb-clear', 'click', function () { cbFillForm(null); });
on('cb-export', 'click', function () {
	var json = JSON.stringify(cbList());
	$('cb-io').value = json;
	if (navigator.clipboard && navigator.clipboard.writeText) {
		navigator.clipboard.writeText(json).then(function () { toast('Набор боссов в поле и в буфере — передай друзьям'); }, function () { toast('Набор боссов в поле ниже — скопируй оттуда'); });
	} else toast('Набор боссов в поле ниже — скопируй оттуда');
});
on('cb-io-btn', 'click', function () {
	var raw = ($('cb-io').value || '').trim();
	if (!raw) { toast('Поле пустое — вставь JSON набора'); return; }
	try {
		var arr = JSON.parse(raw);
		if (!Array.isArray(arr)) throw new Error('not array');
		cmd({ type: 'bosses', list: arr }).then(function (r) {
			if (r && r.ok === false) toast('Не вышло: ' + (r.error || '?'));
			else toast('Набор загружен: ' + (r && r.count || arr.length) + ' боссов');
		});
	} catch (e) { toast('Это не JSON-массив — проверь вставку'); }
});
['cb-name', 'cb-icon', 'cb-hp', 'cb-atk', 'cb-intro', 'cb-taunt', 'cb-rage', 'cb-death', 'cb-sprite', 'cb-aura', 'cb-weekend'].forEach(function (id) {
	var el = document.getElementById(id);
	if (!el) return;
	el.addEventListener('input', cbPreview);
	el.addEventListener('change', cbPreview);
});
document.addEventListener('click', function (e) {
	var b = e.target.closest && e.target.closest('[data-cb-act]');
	if (b) cbAct(b.dataset.cbAct, b.dataset.cbId);
});

/* предпросмотр и тест-сцена */
var pvKind = null;
function pvShow(kind) {
	pvKind = kind;
	var url = (kind === 'boss' ? bossUrl() : overlayUrl()) + '?pv=' + Date.now();
	$('ov-preview').src = url;
	$('pv-ov').classList.toggle('btn-ghost', kind !== 'ov');
	$('pv-boss').classList.toggle('btn-ghost', kind !== 'boss');
}
on('pv-ov', 'click', function () { pvShow('ov'); });
on('pv-boss', 'click', function () { pvShow('boss'); });
on('pv-refresh', 'click', function () { if (pvKind) pvShow(pvKind); });
on('demo-ov-copy', 'click', function () { copyOverlayUrl('demo-ov'); });
on('demo-boss-copy', 'click', function () { copyOverlayUrl('demo-boss'); });
document.addEventListener('click', function (e) {
	if (e.target.dataset && e.target.dataset.preset) applyOverlayPreset(e.target.dataset.preset);
});
on('demo-toggle', 'click', function () {
	if (!S) return;
	cmd({ type: 'demo', value: !S.demo }).then(function (r) {
		toast(r.demo ? 'Боты включены — они играют сами' : 'Боты выключены');
	});
});
on('import-file', 'change', function () {
	var f = this.files[0];
	if (!f) return;
	f.text().then(function (txt) { return cmd({ type: 'import', data: txt }); })
		.then(function () { settingsShown = false; toast('Прогресс импортирован'); refresh(); })
		.catch(function (e) { toast('Импорт не удался: ' + e.message, true); });
	this.value = '';
});
on('reset-progress', 'click', function () {
	var b = event.target;
	if (b.dataset.confirm !== '1') {
		b.dataset.confirm = '1';
		b.textContent = 'точно сбросить ВСЁ?';
		setTimeout(function () { b.dataset.confirm = ''; b.textContent = '🗑 Сбросить прогресс'; }, 5000);
		return;
	}
	b.dataset.confirm = ''; b.textContent = '🗑 Сбросить прогресс';
	cmd({ type: 'reset' }).then(function () { settingsShown = false; toast('Прогресс сброшен'); refresh(); });
});

/* ------------------------------------------------------------ старт */
(function init() {
	refresh();
	// новичкам сразу показываем справку
	try {
		if (!localStorage.getItem('chatrpg.seenHelp')) {
			localStorage.setItem('chatrpg.seenHelp', '1');
			var t = document.querySelector('[data-tab="help"]');
			if (t) t.click();
		}
	} catch (e) { /* приватный режим */ }
	var es = new EventSource('/api/stream');
	es.onmessage = function (ev) {
		try {
			var d = JSON.parse(ev.data);
			if (S) {
				S.view = d.view; S.status = d.status; S.url = d.url; S.services = d.services; S.demo = d.demo;
				render(S);
			}
		} catch (e) { /* битый пакет — пропускаем */ }
	};
	es.onerror = function () { es.close(); setTimeout(init, 3000); };
})();

/* ------------------------------------------------------------ 🔑 авторизация: кнопки */
on('btn-twitch-oauth', 'click', openTwitchOauth);
on('oauth-copy', 'click', function () {
	fallbackCopy(oauthRedirectUrl());
	toast('Redirect URL скопирован: ' + oauthRedirectUrl());
});
on('vk-open', 'click', function () {
	window.open('https://live.vkvideo.ru', 'chatrpg-vk', 'width=1000,height=800');
});
on('vk-copy', 'click', function () {
	// строка для консоли live.vkvideo.ru: копирует содержимое localStorage «auth» в буфер
	fallbackCopy("copy(JSON.stringify(localStorage.getItem('auth')||''))");
	toast('Строка скопирована — вставь в Console на live.vkvideo.ru и нажми Enter');
});
on('vk-apply', 'click', applyVKPaste);
on('vk-paste', 'keydown', function (e) {
	if (e.key === 'Enter') { e.preventDefault(); applyVKPaste(); }
});

/* ------------------------------------------------------------ ⚡ быстрые тумблеры */
var lastQbKey = '';
function qbSwitch(id, on) {
	var el = $('' + id);
	if (el && el.checked !== !!on) el.checked = !!on;
}
function renderQuickbar(st) {
	var sv = st.settings.server || {}, g = st.settings.game || {};
	var key = [st.view.paused, st.demo, sv.overlaySound !== false, sv.overlayFit !== false,
		g.voteWithoutPrefix !== false, sv.overlayParticles || ''].join('|');
	if (key === lastQbKey) return;
	lastQbKey = key;
	qbSwitch('qb-pause', st.view.paused);
	qbSwitch('qb-demo', st.demo);
	qbSwitch('qb-sound', sv.overlaySound !== false);
	qbSwitch('qb-fit', sv.overlayFit !== false);
	qbSwitch('qb-votenoprefix', g.voteWithoutPrefix !== false);
	var pv = $('qb-particles-val');
	if (pv) pv.textContent = PARTICLE_NAMES[sv.overlayParticles || ''] || 'выкл';
}
var PARTICLE_NAMES = { snow: '❄ снег', embers: '🔥 угли', stars: '⭐ звёзды' };
function quickServer(patch, note) {
	return cmd({ type: 'settings', server: patch }).then(function () { toast(note || 'Готово — оверлей обновится сам'); });
}
on('qb-pause', 'change', function () { cmd({ type: 'pause', value: $('qb-pause').checked }); });
on('qb-demo', 'change', function () {
	cmd({ type: 'demo', value: $('qb-demo').checked }).then(function (r) {
		if (r && r.demo !== undefined) toast(r.demo ? '🤖 Боты играют — MiniChat приостановлен' : 'Боты выключены — мост вернулся к MiniChat');
		refresh();
	});
});
on('qb-sound', 'change', function () { quickServer({ overlaySound: $('qb-sound').checked }); });
on('qb-fit', 'change', function () { quickServer({ overlayFit: $('qb-fit').checked }); });
on('qb-votenoprefix', 'change', function () {
	cmd({ type: 'settings', game: { voteWithoutPrefix: $('qb-votenoprefix').checked } })
		.then(function () { toast($('qb-votenoprefix').checked ? 'Голосование цифрами включено' : 'Голосование только «!1 !2 !3»'); });
});
on('qb-particles', 'click', function () {
	var order = ['', 'snow', 'embers', 'stars'];
	var cur = (S && S.settings.server.overlayParticles) || '';
	var next = order[(order.indexOf(cur) + 1) % order.length];
	quickServer({ overlayParticles: next }, 'Частицы: ' + (PARTICLE_NAMES[next] || 'выкл'));
	lastQbKey = ''; // мгновенно обновить подпись до следующего SSE
	var pv = $('qb-particles-val');
	if (pv) pv.textContent = PARTICLE_NAMES[next] || 'выкл';
});

/* ------------------------------------------------------------ ▦ режимы колонок */
var LAYOUTS = ['auto', '1', '2', '3'];
function applyLayout(mode) {
	if (LAYOUTS.indexOf(mode) < 0) mode = 'auto';
	var cl = document.body.classList;
	LAYOUTS.forEach(function (l) { cl.remove('layout-' + l); });
	cl.add('layout-' + mode);
	try { localStorage.setItem('panel-layout', mode); } catch (e) {}
	var btns = document.querySelectorAll('#layout-group .chip-opt');
	for (var i = 0; i < btns.length; i++) {
		if (btns[i].getAttribute('data-layout') === mode) btns[i].classList.add('active');
		else btns[i].classList.remove('active');
	}
}
(function () {
	var saved = 'auto';
	try { saved = localStorage.getItem('panel-layout') || 'auto'; } catch (e) {}
	applyLayout(saved);
})();
on('layout-group', 'click', function (e) {
	var t = e.target && e.target.closest && e.target.closest('.chip-opt');
	if (!t) return;
	var mode = t.getAttribute('data-layout');
	applyLayout(mode);
	toast(mode === 'auto' ? '▦ Колонки: авто — подстраивается под ширину окна' : '▦ Колонки: ' + mode);
});
