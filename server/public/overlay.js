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

function connect() {
	var es = new EventSource('/api/stream');
	es.onmessage = function (ev) {
		try {
			var d = JSON.parse(ev.data);
			var key = JSON.stringify(d.view);
			if (key !== last) { last = key; render(d.view); }
		} catch (e) { /* пропускаем */ }
	};
	es.onerror = function () { es.close(); setTimeout(connect, 3000); };
}

connect();
