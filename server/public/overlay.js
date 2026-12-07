/* Оверлей Chat RPG: SSE-поток view() → карточки. Параметры URL: ?scale=1.2&w=420 */
'use strict';

function $(id) { return document.getElementById(id); }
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

// параметры
var qs = new URLSearchParams(location.search);
var THEMES = ['classic', 'pixel', 'neon', 'parchment', 'terminal'];
var theme = qs.get('theme');
if (!theme) {
	try { theme = localStorage.getItem('chatrpg.overlayTheme'); } catch (e) { /* приватный режим */ }
}
if (!theme || THEMES.indexOf(theme) < 0) theme = 'classic';
document.body.dataset.theme = theme;
try { localStorage.setItem('chatrpg.overlayTheme', theme); } catch (e) { /* ладно */ }
var scale = Math.min(3, Math.max(0.3, parseFloat(qs.get('scale')) || 1));
var width = Math.min(900, Math.max(260, parseInt(qs.get('w'), 10) || 420));
var stage = $('stage');
stage.style.width = width + 'px';
stage.style.transform = 'scale(' + scale + ')';
stage.style.height = (window.innerHeight / scale) + 'px';
stage.style.overflow = 'hidden';

var last = '';

function bossHtml(b) {
	return '<div class="boss-head"><span class="boss-icon">' + b.icon + '</span>' +
		'<div class="boss-name"><b>' + esc(b.name) + '</b><span class="boss-timer">⏳ ' + fmtSec(b.left) + '</span></div></div>' +
		'<div class="bar"><div class="bar-fill bar-hp" style="width:' + Math.max(0, Math.min(100, b.pct * 100)) + '%"></div></div>' +
		'<div class="boss-foot"><span class="muted">❤ ' + b.hp + ' / ' + b.maxHp + '</span><span class="muted">⚔ ' + b.fighters + '</span></div>' +
		'<div class="boss-top">' + (b.top || []).map(function (t, i) {
			return '<span>' + (i + 1) + '. <b>' + esc(t.name) + '</b> — ' + t.dmg + '</span>';
		}).join('') + '</div>';
}

function voteHtml(v) {
	return '<div class="vote-head"><b>' + esc(v.title) + '</b><span class="vote-timer">' + fmtSec(v.left) + '</span></div>' +
		'<p class="muted" style="margin:6px 0 0">' + esc(v.text) + '</p>' +
		v.options.map(function (o) {
			return '<div class="vote-opt"><div class="vote-label"><span>!' + o.n + ' — ' + esc(o.label) + '</span><span>' + o.votes + '</span></div>' +
				'<div class="bar"><div class="bar-fill bar-vote-opt" style="width:' + Math.round(o.pct * 100) + '%"></div></div></div>';
		}).join('') +
		'<div class="vote-total muted">Голосов: ' + v.total + '</div>';
}

function buffsHtml(buffs) {
	return buffs.map(function (b) {
		return '<span class="buff">' + esc(b.name) + ' · ' + fmtSec(b.left) + '</span>';
	}).join('');
}

function renderRitual(v) {
	var r = v.ritual, el = $('ritual');
	var show = !!(r && r.count > 0);
	el.hidden = !show;
	if (!show) return;
	$('ritual-count').textContent = r.count + ' / ' + r.target;
	$('ritual-bar').style.width = Math.round(Math.max(0, Math.min(1, r.pct)) * 100) + '%';
}

function topHtml(top) {
	var medals = ['🥇', '🥈', '🥉', '4.', '5.'];
	return top.map(function (h, i) {
		return '<div class="top-row"><span class="medal">' + medals[i] + '</span>' +
			'<span>' + h.icon + '</span><span class="nm">' + esc(h.name) + (h.down ? ' <span class="down">✖</span>' : '') + '</span>' +
			'<span class="lvl">' + h.level + ' ур · ' + h.gold + '💰</span></div>';
	}).join('') || '<div class="muted">Героев пока нет — напишите !герой в чат!</div>';
}

function feedHtml(feed) {
	return (feed || []).map(function (e) {
		return '<div class="feed-item"><span class="feed-kind">' + esc(e.kind) + '</span>' + esc(e.text) + '</div>';
	}).join('') || '<div class="muted">Пока тихо…</div>';
}

function render(v) {
	$('boss').hidden = !v.boss;
	if (v.boss) $('boss').innerHTML = bossHtml(v.boss);
	$('vote').hidden = !v.vote;
	if (v.vote) $('vote').innerHTML = voteHtml(v.vote);
	var buffs = v.buffs || [];
	$('buffs').hidden = !buffs.length;
	if (buffs.length) $('buffs').innerHTML = buffsHtml(buffs);
	$('top').innerHTML = topHtml(v.top || []);
	$('feed').innerHTML = feedHtml(v.feed);
	renderRitual(v);

	var strip = $('idle-strip');
	if (v.paused) {
		strip.hidden = false;
		strip.innerHTML = '<span class="paused">⏸ Игра на паузе</span>';
	} else if (v.nextBossIn != null && !v.boss) {
		var e = v.nextEventIn != null && !v.vote ? ' · событие через ' + fmtSec(v.nextEventIn) : '';
		strip.hidden = false;
		strip.innerHTML = 'рейд через ' + fmtSec(v.nextBossIn) + e;
	} else strip.hidden = true;
}

/* ---------------------------------------------------------------- события: всплывашки + звук */
var EVENT_STYLE = {
	boss:        { c: '#FF5A5F', g: 'rgba(255,90,95,.4)',  ico: '⚔', flash: 'rgba(229,72,77,.45)',  cls: 'boss',  sound: [[150, .22, 'sawtooth'], [105, .26, 'sawtooth', .18], [78, .4, 'sawtooth', .4]] },
	boss_kill:   { c: '#FFD34D', g: 'rgba(255,211,77,.45)', ico: '🏆', flash: 'rgba(255,211,77,.35)', cls: 'kill', sound: [[523, .12, 'square'], [659, .12, 'square', .12], [784, .12, 'square', .24], [1047, .3, 'square', .36]] },
	boss_leave:  { c: '#8B93A5', g: 'rgba(139,147,165,.3)', ico: '⌛', sound: [[330, .12, 'sine'], [262, .22, 'sine', .12]] },
	ritual:      { c: '#FF9F43', g: 'rgba(255,159,67,.45)', ico: '🔥', flash: 'rgba(232,93,4,.4)',    cls: 'ritual', sound: [[262, .12, 'square'], [330, .12, 'square', .12], [392, .12, 'square', .24], [523, .26, 'square', .36]] },
	ritual_start:{ c: '#FF9F43', g: 'rgba(255,159,67,.35)', ico: '🔥', cls: 'ritual', sound: [[392, .1, 'sine'], [523, .16, 'sine', .1]] },
	ritual_progress: { c: '#FF9F43', g: 'rgba(255,159,67,.3)', ico: '🔥', cls: 'ritual' },
	level:       { c: '#4AD07E', g: 'rgba(74,208,126,.4)',  ico: '🎉', cls: 'level', sound: [[880, .08, 'sine'], [1175, .16, 'sine', .08]] },
	vote:        { c: '#5AA9FF', g: 'rgba(90,169,255,.4)',  ico: '📜', flash: 'rgba(90,169,255,.3)',  cls: 'vote', sound: [[660, .1, 'sine'], [880, .18, 'sine', .11]] },
	vote_end:    { c: '#5AA9FF', g: 'rgba(90,169,255,.3)',  ico: '📜', cls: 'vote', sound: [[880, .1, 'sine'], [660, .14, 'sine', .1]] },
	hero:        { c: '#B967FF', g: 'rgba(185,103,255,.35)', ico: '🆕', cls: 'hero', sound: [[523, .07, 'sine'], [784, .12, 'sine', .07]] },
	shop:        { c: '#00F0FF', g: 'rgba(0,240,255,.35)',  ico: '🛒', cls: 'shop', sound: [[1319, .06, 'sine'], [1568, .1, 'sine', .06]] },
	duel:        { c: '#FF6B9D', g: 'rgba(255,107,157,.35)', ico: '🏅', cls: 'duel', sound: [[440, .09, 'square'], [587, .14, 'square', .09]] },
	donation:    { c: '#4AD07E', g: 'rgba(74,208,126,.4)',  ico: '💸', cls: 'donation', sound: [[784, .08, 'sine'], [988, .08, 'sine', .08], [1175, .14, 'sine', .16]] },
	default:     { c: '#E8C26A', g: 'rgba(232,194,106,.35)', ico: '⚔', sound: [[660, .08, 'sine']] },
};

var audioCtx = null;
var lastEventTs = 0;
var lastTypeAt = {}; // троттлинг однотипных всплывашек
var SOUND_OFF = qs.get('sound') === '0'; // ?sound=0 — совсем без звука

function ensureAudio() {
	if (SOUND_OFF) return null;
	if (!audioCtx) {
		try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
	}
	if (audioCtx.state === 'suspended') audioCtx.resume().catch(function () {});
	if (audioCtx.state !== 'running') {
		var btn = $('sound-on');
		if (btn) btn.hidden = false;
	}
	return audioCtx.state === 'running' ? audioCtx : null;
}

function playSound(seq) {
	if (SOUND_OFF) return;
	var ctx = ensureAudio();
	if (!ctx) return;
	var t0 = ctx.currentTime;
	seq.forEach(function (n) {
		var freq = n[0], dur = n[1], type = n[2] || 'sine', delay = n[3] || 0;
		var osc = ctx.createOscillator(), gain = ctx.createGain();
		osc.type = type; osc.frequency.value = freq;
		gain.gain.setValueAtTime(0.045, t0 + delay);
		gain.gain.exponentialRampToValueAtTime(0.001, t0 + delay + dur);
		osc.connect(gain).connect(ctx.destination);
		osc.start(t0 + delay);
		osc.stop(t0 + delay + dur + 0.02);
	});
}

function showToast(ev) {
	var st = EVENT_STYLE[ev.type] || EVENT_STYLE.default;
	var box = $('toasts');
	if (box.children.length >= 3) box.removeChild(box.firstChild);
	var el = document.createElement('div');
	el.className = 'toast-pop' + (st.cls ? ' t-' + st.cls : '');
	el.style.setProperty('--t-c', st.c);
	el.style.setProperty('--t-g', st.g);
	el.innerHTML = '<span class="t-ico">' + (st.ico || '⚔') + '</span>' +
		'<span class="t-body"><span class="t-title">' + esc(ev.title || '') + '</span>' +
		'<span class="t-text">' + esc(ev.text || '') + '</span></span>';
	box.appendChild(el);
	setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 5400);
	if (st.flash) {
		var fx = $('fx');
		fx.style.setProperty('--fx-c', st.flash);
		fx.classList.remove('flash');
		void fx.offsetWidth; // перезапуск анимации
		fx.classList.add('flash');
	}
	playSound(st.sound);
}

function processEvents(events) {
	(events || []).forEach(function (ev) {
		if (!ev || !ev.ts || ev.ts <= lastEventTs) return;
		if (!lastEventTs) { // первая загрузка: историю не показываем, только запоминаем границу
			lastEventTs = ev.ts;
			return;
		}
		var now = Date.now();
		if (lastTypeAt[ev.type] && now - lastTypeAt[ev.type] < 3500) return; // троттлинг типа
		lastTypeAt[ev.type] = now;
		lastEventTs = ev.ts;
		showToast(ev);
	});
}

$('sound-on').addEventListener('click', function () {
	this.hidden = true;
	if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return; } }
	audioCtx.resume().catch(function () {});
});

function connect() {
	var es = new EventSource('/api/stream');
	es.onmessage = function (ev) {
		try {
			var d = JSON.parse(ev.data);
			var key = JSON.stringify(d.view);
			if (key !== last) { last = key; render(d.view); }
			if (d.events) processEvents(d.events);
		} catch (e) { /* пропускаем */ }
	};
	es.onerror = function () { es.close(); setTimeout(connect, 3000); };
}

connect();
