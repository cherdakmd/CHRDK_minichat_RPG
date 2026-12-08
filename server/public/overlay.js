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
var THEMES = ['classic', 'pixel', 'neon', 'parchment', 'terminal', 'winter'];
var FONTS = ['game', 'pixel', 'arial', 'verdana', 'system'];
var stage = $('stage');

/* ============================================================
   Настройки оверлея приходят с сервера (SSE, поле `ov`) и
   применяются на лету — менять ссылку в OBS не нужно.
   Параметры URL (?theme=?size=…) — ручной приоритет: они
   перекрывают серверные и не дают им перезаписать себя.
   ============================================================ */
var OVD = { theme: 'classic', font: 'game', size: 1, tsize: 1, toast: 5, hide: '', fit: true, scale: 1, width: 560, sound: true, particles: '' };
var OV = {};
try { OV = JSON.parse(localStorage.getItem('chatrpg.ov') || '{}'); } catch (e) { OV = {}; }
for (var ok in OVD) if (!(ok in OV) || OV[ok] == null) OV[ok] = OVD[ok];

// что задано вручную в адресе — то главнее настроек сервера
var MANUAL = {};
['theme', 'font', 'size', 'tsize', 'toast', 'hide', 'fit', 'scale', 'w', 'sound'].forEach(function (k) {
	if (qs.has(k)) MANUAL[k] = true;
});
if (qs.has('w')) OV.width = Math.min(1100, Math.max(260, parseInt(qs.get('w'), 10) || 560));
if (qs.has('scale')) OV.scale = Math.min(3, Math.max(0.3, parseFloat(qs.get('scale')) || 1));
if (qs.has('theme') && THEMES.indexOf(qs.get('theme')) >= 0) OV.theme = qs.get('theme');
if (qs.has('font') && FONTS.indexOf(qs.get('font')) >= 0) OV.font = qs.get('font');
if (qs.has('size')) OV.size = Math.min(1.9, Math.max(0.6, parseFloat(qs.get('size')) || 1));
if (qs.has('tsize')) OV.tsize = Math.min(2, Math.max(0.6, parseFloat(qs.get('tsize')) || 1));
if (qs.has('toast')) OV.toast = Math.min(30, Math.max(2, parseFloat(qs.get('toast')) || 5));
if (qs.has('hide')) OV.hide = qs.get('hide');
if (qs.has('fit')) OV.fit = qs.get('fit') === '1';
if (qs.has('sound')) OV.sound = qs.get('sound') !== '0';

var VIS = { boss: true, vote: true, ritual: true, buffs: true, top: true, feed: true, idle: true, count: true, season: true };
var scale = OV.scale, width = OV.width;
var lastView = null, snowDone = false;

// заметка «все блоки скрыты» — создаётся сразу, показывается по VIS
var note = document.createElement('div');
note.className = 'empty-note';
note.hidden = true;
note.textContent = 'Все блоки скрыты настройками — здесь будут только всплывашки событий. Вернуть блоки: пульт → Настройки → «Оверлей для OBS».';
$('stage').appendChild(note);

/* применить текущий OV к странице (вызывается на старте и при каждом SSE) */
function applyOV() {
	if (THEMES.indexOf(OV.theme) < 0) OV.theme = 'classic';
	if (FONTS.indexOf(OV.font) < 0) OV.font = 'game';
	OV.size = Math.max(0.6, Math.min(1.9, Number(OV.size) || 1));
	OV.tsize = Math.max(0.6, Math.min(2, Number(OV.tsize) || 1));
	OV.toast = Math.max(2, Math.min(30, Number(OV.toast) || 5));
	OV.scale = Math.max(0.3, Math.min(3, Number(OV.scale) || 1));
	OV.width = Math.max(260, Math.min(1100, parseInt(OV.width, 10) || 560));
	var theme = OV.theme;
	document.body.dataset.theme = theme;
	try { localStorage.setItem('chatrpg.ov', JSON.stringify(OV)); } catch (e) { /* приватный режим */ }
	if (OV.font !== 'game') document.body.dataset.font = OV.font; else delete document.body.dataset.font;
	document.documentElement.style.fontSize = Math.round(19 * OV.size) + 'px';
	$('toasts').style.setProperty('--toast-scale', OV.tsize);
	$('toasts').style.setProperty('--toast-life', OV.toast + 's');

	var hidden = {};
	String(OV.hide || '').split(',').forEach(function (k) { if (k) hidden[k] = true; });
	Object.keys(VIS).forEach(function (k) { VIS[k] = !hidden[k]; });

	width = Math.min(1100, Math.max(260, parseInt(OV.width, 10) || 560));
	stage.style.width = width + 'px';
	applySize();
	initParticles();
	applyVis();
}

/* модули: показать/спрятать карточки под текущий VIS */
function applyVis() {
	if (lastView) render(lastView); // до первого кадра render() расставит сам
}

// ?fit=1 — подгонка под размер источника OBS: масштаб из реальной ширины окна,
// пересчёт на resize. Телефон/узкий источник: база сужается до 420/360.
function effBase() {
	var w = window.innerWidth;
	if (w < 380) return Math.min(width, 360);
	if (w < 520) return Math.min(width, 420);
	return width;
}
function applySize() {
	var w = window.innerWidth, h = window.innerHeight;
	// широкий источник (ландшафт, например захват сцены 16:9) — раскладываем
	// модули в две колонки: босс/голосование/ритуал на всю ширину, топ и
	// летопись рядом. Вертикальный источник — одна колонка по центру.
	var wide = OV.fit && w >= 1000 && w / Math.max(1, h) >= 1.7;
	var baseW = wide ? 1048 : effBase();
	stage.classList.toggle('wide', wide);
	stage.style.width = baseW + 'px';
	stage.style.height = 'auto';
	// высота берётся из РЕАЛЬНОЙ раскладки (transform не влияет на offsetHeight),
	// поэтому контент не может обрезаться ни при каком размере источника и
	// ни при каком размере текста — масштаб просто уменьшится, чтобы всё влезло.
	var contentH = Math.max(200, stage.offsetHeight);
	var byW = w / baseW, byH = h / contentH;
	// и в ручном режиме (?scale=) не позволяем резать: максимум, что влезает по высоте
	scale = Math.max(0.2, Math.min(3, OV.fit ? Math.min(byW, byH) : Math.min(OV.scale, byH)));
	stage.style.transform = 'scale(' + scale + ')';
	document.documentElement.style.setProperty('--stage-scale', scale);
	stage.style.overflow = 'hidden';
	// колонка по центру, если источник шире макета
	stage.style.marginLeft = Math.max(0, (w - baseW * scale) / 2) + 'px';
}
window.addEventListener('resize', applySize);
applyOV();

var last = '';

/* пиксель-спрайты (server/public/sprites/*.svg): классы и боссы */
var SPRITES = { warrior: 1, mage: 1, ranger: 1, cleric: 1, goblin: 1, troll: 1, spider: 1, lich: 1, kraken: 1, giant: 1, demon: 1, dragon: 1, alchemist: 1, pirate: 1, deathknight: 1, elemental: 1, minotaur: 1, witch: 1 };
function sprImg(kind, emoji, cls) {
	if (!kind || !SPRITES[kind]) return esc(emoji || '');
	return '<img class="spr ' + (cls || '') + '" src="/sprites/' + kind + '.svg" data-fb="1" alt="' + esc(emoji || '') + '" title="' + esc(emoji || '') + '">';
}

function bossHtml(b) {
	var pct = Math.max(0, Math.min(1, b.pct));
	var hue = Math.round(pct * 110); // 110 (зелёный) → 0 (красный)
	var enraged = pct <= 0.25;
	var bar = '<div class="bar"><div class="bar-fill bar-hp' + (enraged ? ' bar-rage' : '') + '" style="width:' +
		(pct * 100).toFixed(1) + '%;background:linear-gradient(180deg,hsl(' + hue + ',85%,62%),hsl(' + hue + ',80%,42%))"></div></div>';
	var top = (b.top || []).map(function (t, i) {
		return '<span' + (i === 0 ? ' class="mvp"' : '') + '>' + (i === 0 ? '👑 ' : '') + (i + 1) + '. <b>' + esc(t.name) + '</b> — ' + t.dmg + '</span>';
	}).join('');
	return '<div class="boss-head"><span class="boss-icon">' + sprImg(b.spr || b.id, b.icon, 'spr-boss') + '</span>' +
		(b.rare ? '<span class="rare-badge">💎 РЕДКИЙ</span>' : '') +
		'<div class="boss-name"><b>' + esc(b.name) + '</b><span class="boss-timer">⏳ ' + fmtSec(b.left) + '</span></div></div>' +
		bar +
		'<div class="boss-foot"><span class="muted">❤ ' + b.hp + ' / ' + b.maxHp + '</span>' +
		(enraged ? '<span class="boss-rage">🔥 БОСС В ЯРОСТИ!</span>' : '<span class="muted">⚔ ' + b.fighters + '</span>') + '</div>' +
		'<div class="boss-top">' + top + '</div>';
}

function voteHtml(v) {
	return '<div class="vote-head"><b>' + esc(v.title) + '</b><span class="vote-timer">' + fmtSec(v.left) + '</span></div>' +
		'<p class="muted" style="margin:6px 0 0">' + esc(v.text) + '</p>' +
	v.options.map(function (o) {
		return '<div class="vote-opt"><div class="vote-label"><span>!' + o.n + ' — ' + esc(o.label) + '</span>' +
			'<span class="vote-pct">' + Math.round(o.pct * 100) + '% · ' + o.votes + '</span></div>' +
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
	var show = !!(r && r.count > 0) && VIS.ritual;
	el.hidden = !show;
	if (!show) return;
	el.classList.toggle('hot', r.pct >= 0.75); // разгорается — вот-вот босс
	$('ritual-count').textContent = r.count + ' / ' + r.target;
	$('ritual-bar').style.width = Math.round(Math.max(0, Math.min(1, r.pct)) * 100) + '%';
}

function topHtml(top) {
	var medals = ['🥇', '🥈', '🥉', '4.', '5.'];
	return top.map(function (h, i) {
		var hpPct = h.maxHp ? Math.round(Math.max(0, h.hp) / h.maxHp * 100) : 100;
		return '<div class="top-row' + (i === 0 ? ' mvp' : '') + '"><span class="medal">' + (i === 0 ? '👑' : medals[i]) + '</span>' +
			'<span class="ico">' + sprImg(h.clsId, h.icon, 'spr-hero') + '</span><span class="nm">' + esc(h.name) +
			(h.achN ? ' <span class="ach-n">🏅' + h.achN + '</span>' : '') + (h.title ? ' <span class="title">' + esc(h.title) + '</span>' : '') +
			(h.down ? ' <span class="down">✖</span>' : '') + '</span>' +
			'<span class="lvl">' + h.level + ' ур · ' + h.gold + '💰' + (h.trophies ? ' · 💎' + h.trophies : '') + '</span>' +
			'<span class="hpbar"><span style="width:' + hpPct + '%"></span></span></div>';
	}).join('') || '<div class="muted">Героев пока нет — напишите !герой в чат!</div>';
}

/* обновление топа на месте (та же шеренга героев) — чтобы HP-полоски
   двигались плавно (transition width) и не мигали при перерисовке */
var topRows = null;
var TOP_MEDALS = ['🥇', '🥈', '🥉', '4.', '5.'];
function updateTop(top) {
	var box = $('top');
	var same = topRows && topRows.length === top.length && top.every(function (h, i) { return h.name === topRows[i].name; });
	if (!same) {
		box.innerHTML = topHtml(top);
		topRows = Array.prototype.map.call(box.children, function (el, i) { return { name: (top[i] || {}).name, el: el }; });
		return;
	}
	top.forEach(function (h, i) {
		var row = topRows[i].el;
		var hpPct = h.maxHp ? Math.round(Math.max(0, h.hp) / h.maxHp * 100) : 100;
		var bar = row.querySelector('.hpbar > span');
		if (bar) bar.style.width = hpPct + '%';
		var lvl = row.querySelector('.lvl');
		if (lvl) lvl.textContent = h.level + ' ур · ' + h.gold + '💰' + (h.trophies ? ' · 💎' + h.trophies : '');
		var nm = row.querySelector('.nm');
		if (nm) nm.innerHTML = esc(h.name) +
			(h.achN ? ' <span class="ach-n">🏅' + h.achN + '</span>' : '') +
			(h.title ? ' <span class="title">' + esc(h.title) + '</span>' : '') +
			(h.down ? ' <span class="down">✖</span>' : '');
		var medal = row.querySelector('.medal');
		if (medal) medal.textContent = i === 0 ? '👑' : TOP_MEDALS[i];
		row.classList.toggle('mvp', i === 0);
	});
}

function feedSprite(e) { // имя героя внутри текста ленты → его спрайт (из известных топа)
	var names = Object.keys(CLS_MAP);
	for (var i = 0; i < names.length; i++) {
		if (names[i].length > 2 && e.text.indexOf(names[i]) >= 0) return CLS_MAP[names[i]];
	}
	return null;
}
function feedHtml(feed) {
	return (feed || []).map(function (e) {
		var spr = feedSprite(e);
		return '<div class="feed-item">' + (spr ? '<img class="spr feed-spr" src="/sprites/' + spr + '.svg" data-fb="1" alt="">' : '<span class="feed-kind">' + esc(e.kind) + '</span>') + esc(e.text) + '</div>';
	}).join('') || '<div class="muted">Пока тихо…</div>';
}

function render(v) {
	$('top-card').hidden = !VIS.top;
	$('feed-card').hidden = !VIS.feed;
	note.hidden = Object.keys(VIS).some(function (k) { return VIS[k]; });
	$('boss').hidden = !v.boss || !VIS.boss;
	if (v.boss && VIS.boss) {
		$('boss').innerHTML = bossHtml(v.boss);
		spawnDamagePops(v.boss);
		$('boss').classList.toggle('rage', v.boss.pct <= 0.25); // 😡 пульс на последней четверти
		$('boss').style.setProperty('--aura', v.boss.aura || '#B967FF'); // цвет ауры босса
	}
	updateCombo(v.boss);
	var q = (v.boss && v.boss.quote) || null; // 🗯 реплика босса живёт 5 с
	var quoteEl = $('boss-quote');
	if (q && Date.now() - q.ts < 5000) {
		quoteEl.textContent = '🗯 «' + q.text + '»';
		quoteEl.hidden = false;
		if (q.ts !== lastQuoteTs) { quoteEl.classList.remove('pop'); void quoteEl.offsetWidth; quoteEl.classList.add('pop'); }
		lastQuoteTs = q.ts;
	} else quoteEl.hidden = true;
	var w = v.victory || null; // 🏆 карточка победы живёт 10 с
	if (w) $('victory').style.setProperty('--aura', w.aura || 'rgba(232,194,106,.3)');
	if (w && Date.now() - w.ts < 10000) {
		$('victory').innerHTML = victoryHtml(w);
		$('victory').hidden = false;
		if (w.ts !== lastVictoryTs) { lastVictoryTs = w.ts; spawnConfetti(); }
	} else $('victory').hidden = true;
	$('vote').hidden = !v.vote || !VIS.vote;
	if (v.vote && VIS.vote) $('vote').innerHTML = voteHtml(v.vote);
	var buffs = v.buffs || [];
	$('buffs').hidden = !buffs.length || !VIS.buffs;
	if (buffs.length && VIS.buffs) $('buffs').innerHTML = buffsHtml(buffs);
	var count = $('top-count');
	if (count) count.textContent = (VIS.count && v.heroCount) ? '⚔ героев: ' + v.heroCount + ' · в строю: ' + (v.active || 0) : '';
	(v.top || []).forEach(function (h) { CLS_MAP[h.name] = h.clsId; }); // имя → спрайт для ленты
	updateTop(v.top || []);
	heroFx(v.top || []);
	var se = v.season; // 🏆 сезон: топ недели и таймер
	if (se && VIS.season && se.top.length) {
		$('season-week').textContent = '№' + se.week;
		$('season-left').textContent = '⏳ ' + fmtSec(se.left);
		$('season-list').innerHTML = se.top.map(function (r, i) {
			return '<div class="top-row"><span class="medal">' + (['🥇', '🥈', '🥉', '4.', '5.'][i] || '') + '</span>' +
				'<span class="ico">' + sprImg(r.clsId, '👤', 'spr-hero') + '</span><span class="nm">' + esc(r.name) + '</span>' +
				'<span class="lvl">' + r.pts + ' очк.</span></div>';
		}).join('');
	}
	$('season').hidden = !(se && VIS.season && se.top.length);
	$('feed-list').innerHTML = feedHtml(v.feed);
	renderRitual(v);

	var strip = $('idle-strip');
	if (!VIS.idle) { strip.hidden = true; }
	else if (v.paused) {
		strip.hidden = false;
		strip.innerHTML = '<span class="paused">⏸ Игра на паузе</span>';
	} else if (v.nextBossIn != null && !v.boss) {
		var e = v.nextEventIn != null && !v.vote ? ' · событие через ' + fmtSec(v.nextEventIn) : '';
		var pct = v.raidEvery ? Math.min(100, Math.max(0, (1 - v.nextBossIn / v.raidEvery) * 100)) : 0;
		strip.hidden = false;
		strip.innerHTML = '<span class="raid-txt">рейд через ' + fmtSec(v.nextBossIn) + e + '</span><span class="raid-bar"><span style="width:' + pct.toFixed(1) + '%"></span></span>';
	} else strip.hidden = true;
	if (!firstRender && v.boss && !(lastView && lastView.boss)) { // босс вышел на сцену — вспышка сцены
		var stEl = $('stage');
		stEl.classList.remove('boss-in');
		void stEl.offsetWidth;
		stEl.classList.add('boss-in');
	}
	lastView = v;
	applySize(); // содержимое выросло/усохло — пересчитать масштаб, чтобы ничего не обрезалось
	firstRender = false;
}

/* живые эффекты рядов топа: уровень-вверх, золото, падение/подъём героя */
var lastTop = null;
function heroFx(top) {
	var fx = $('fx');
	var first = !lastTop;
	var cur = {};
	var made = [];
	top.forEach(function (h, i) {
		cur[h.name] = { level: h.level, gold: h.gold, down: !!h.down, hp: h.hp };
		var row = $('top').children[i];
		if (!row || first) return;
		var p = lastTop[h.name];
		if (!p) return; // новый герой — без эффектов
		var pop = '', cls = '', flash = '';
		if (!p.down && h.down) { pop = '✖ пал'; cls = ' fell'; flash = 'flash-down'; }
		else if (p.down && !h.down) { pop = '✚ поднялся'; cls = ' revive'; flash = 'flash-up'; }
		else if (h.level > p.level) { pop = '⭐ ' + h.level + ' ур.'; cls = ' lvl'; flash = 'flash-up'; }
		else if (h.gold - p.gold >= 20) { pop = '+' + (h.gold - p.gold) + ' 💰'; cls = ' gold'; flash = 'flash-gold'; }
		if (h.hp < p.hp) { // урон: короткая красная вспышка HP-полоски
			var hb = row.querySelector('.hpbar');
			if (hb) { hb.classList.remove('hp-hit'); void hb.offsetWidth; hb.classList.add('hp-hit'); }
		}
		if (!pop) return;
		var rect = row.getBoundingClientRect();
		var el = document.createElement('span');
		el.className = 'dmg-pop' + cls;
		el.textContent = pop;
		el.style.left = (rect.right - rect.width * 0.1) + 'px';
		el.style.top = (rect.top + rect.height * 0.55) + 'px';
		el.style.fontSize = Math.round(17 * scale) + 'px';
		fx.appendChild(el);
		made.push(el);
		for (var s = 0; s < 4; s++) {
			var sp = document.createElement('span');
			sp.className = 'spark';
			sp.style.left = (rect.left + rect.width * 0.82) + 'px';
			sp.style.top = (rect.top + rect.height * 0.5) + 'px';
			sp.style.setProperty('--ang', (s * 90 + Math.random() * 40) + 'deg');
			sp.style.setProperty('--dist', (16 + Math.random() * 22) * scale + 'px');
			fx.appendChild(sp);
			made.push(sp);
		}
		row.classList.remove('flash-up', 'flash-down', 'flash-gold');
		void row.offsetWidth;
		row.classList.add(flash);
	});
	lastTop = cur;
	if (made.length) setTimeout(function () {
		made.forEach(function (x) { if (x.parentNode) x.remove(); });
	}, 1600);
}

var firstRender = true;
var CLS_MAP = {}; // имя героя → id класса (для спрайтов в ленте)
var lastQuoteTs = 0, lastVictoryTs = 0;

/* 🏆 карточка победы: босс + топ-3 урона + MVP */
function victoryHtml(w) {
	return '<div class="victory-head"><span class="boss-icon">' + sprImg(w.spr || w.id, w.icon, 'spr-boss') + '</span>' +
		'<b style="color:' + esc(w.aura || '#E8C26A') + '">' + esc(w.name) + '</b> повержен!</div>' +
		(w.mvp ? '<div class="victory-mvp">👑 MVP: ' + esc(w.mvp) + '</div>' : '') +
		'<div class="victory-top">' + (w.top || []).map(function (x, i) {
			return '<div class="v-row"><span class="v-medal">' + (['🥇', '🥈', '🥉'][i] || '') + '</span>' +
				'<span class="v-name">' + esc(x.name) + '</span><span class="v-dmg">' + x.dmg + ' урона</span></div>';
		}).join('') + '</div>';
}

/* конфетти по всей сцене (победа) */
function spawnConfetti() {
	var fx = $('fx');
	var colors = ['#FFD75A', '#7CFF6B', '#6BCBFF', '#FF6B8A', '#C792FF', '#FFB347'];
	for (var i = 0; i < 36; i++) {
		var c = document.createElement('span');
		c.className = 'confetti';
		c.style.left = (Math.random() * 100) + '%';
		c.style.background = colors[i % colors.length];
		c.style.setProperty('--cx', (Math.random() * 160 - 80) + 'px');
		c.style.setProperty('--rot', (Math.random() * 720 - 360) + 'deg');
		c.style.animationDuration = (1.6 + Math.random() * 1.2) + 's';
		c.style.animationDelay = (Math.random() * 0.5) + 's';
		c.style.width = (5 + Math.random() * 6) + 'px';
		c.style.height = (10 + Math.random() * 8) + 'px';
		fx.appendChild(c);
	}
	setTimeout(function () {
		Array.prototype.forEach.call(fx.querySelectorAll('.confetti'), function (x) { if (x.parentNode) x.remove(); });
	}, 3600);
}

/* ⚡ серия ударов: ≥3 попадания за последние 2.5 с */
var comboN = 0;
function updateCombo(b) {
	var el = $('combo');
	if (!el) return;
	var n = 0;
	if (b && b.hits && b.hits.length) {
		var cut = Date.now() - 2500;
		for (var i = 0; i < b.hits.length; i++) if ((b.hits[i].ts || 0) >= cut) n++; else break;
	}
	if (n >= 3) {
		el.textContent = '⚡ x' + n + ' СЕРИЯ';
		el.hidden = false;
		if (n !== comboN) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
	} else el.hidden = true;
	comboN = n;
}

/* всплывающие цифры урона над боссом: новые hits → летящие «−N» + искры + тряска */
var lastHitTs = 0;
function spawnDamagePops(b) {
	if (!b || !b.hits || !b.hits.length) return;
	var newest = b.hits[0].ts || 0;
	if (!lastHitTs) { lastHitTs = newest; return; } // на загрузке историю не отыгрываем
	if (newest <= lastHitTs) return;
	var rect = $('boss').getBoundingClientRect();
	var fresh = b.hits.filter(function (x) { return (x.ts || 0) > lastHitTs; }).slice(0, 4);
	lastHitTs = newest;
	var fx = $('fx'), stageEl = $('stage');
	fresh.reverse().forEach(function (hit, i) {
		var el = document.createElement('span');
		el.className = 'dmg-pop' + (hit.crit ? ' crit' : '');
		el.textContent = (hit.crit ? '✸ ' : '') + '−' + hit.dmg;
		el.style.left = (rect.left + rect.width * (0.35 + Math.random() * 0.5)) + 'px';
		el.style.top = (rect.top + rect.height * (0.35 + Math.random() * 0.3)) + 'px';
		el.style.fontSize = Math.round((hit.crit ? 30 : 22) * scale) + 'px';
		el.style.animationDelay = (i * 0.08) + 's';
		fx.appendChild(el);
		// искры вокруг цифры
		for (var s = 0; s < 6; s++) {
			var sp = document.createElement('span');
			sp.className = 'spark';
			sp.style.left = el.style.left;
			sp.style.top = el.style.top;
			sp.style.setProperty('--ang', (s * 60 + Math.random() * 30) + 'deg');
			sp.style.setProperty('--dist', (30 + Math.random() * 50) * scale + 'px');
			sp.style.animationDelay = (i * 0.08) + 's';
			fx.appendChild(sp);
		}
		if (hit.crit) { // тряска макета на крите
			stageEl.classList.remove('shake');
			void stageEl.offsetWidth;
			stageEl.classList.add('shake');
		}
	});
	setTimeout(function () {
		Array.prototype.forEach.call(fx.querySelectorAll('.dmg-pop, .spark'), function (x) { if (x.parentNode) x.remove(); });
	}, 1600);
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

function ensureAudio() {
	if (!OV.sound) return null;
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
	if (!OV.sound) return;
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
	setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, (toastLife + 0.6) * 1000);
	if (st.flash) {
		var fx = $('fx');
		fx.style.setProperty('--fx-c', st.flash);
		fx.classList.remove('flash');
		void fx.offsetWidth; // перезапуск анимации
		fx.classList.add('flash');
	}
	if (ev.type === 'boss_kill' || ev.type === 'level') confetti(ev.type === 'boss_kill' ? ['#FFD34D', '#FF9F43', '#4AD07E', '#5AA9FF', '#FF6B9D'] : ['#4AD07E', '#FFD34D', '#B967FF']);
	playSound(st.sound);
}

/* конфетти из CSS-частиц (победа над боссом, новый уровень) */
function confetti(colors) {
	var fx = $('fx'), n = 36;
	for (var i = 0; i < n; i++) {
		var p = document.createElement('span');
		p.className = 'confetti';
		p.style.left = Math.random() * 100 + '%';
		p.style.background = colors[i % colors.length];
		p.style.animationDelay = (Math.random() * 0.6) + 's';
		p.style.animationDuration = (1.8 + Math.random() * 1.4) + 's';
		var w = 5 + Math.round(Math.random() * 5);
		p.style.width = w + 'px';
		p.style.height = (w + 6) + 'px';
		fx.appendChild(p);
	}
	setTimeout(function () {
		Array.prototype.forEach.call(fx.querySelectorAll('.confetti'), function (x) { x.remove(); });
	}, 3600);
}

/* снегопад для зимней темы */
/* частицы атмосферы: снег / угли / звёзды (настройка в пульте, зима включает снег сама) */
var curParticles = null;
function initParticles() {
	var kind = OV.particles || (document.body.dataset.theme === 'winter' ? 'snow' : '');
	if (kind === curParticles) return;
	curParticles = kind;
	var fx = $('fx');
	Array.prototype.forEach.call(fx.querySelectorAll('.snowflake, .ember, .star'), function (x) { if (x.parentNode) x.remove(); });
	if (!kind) return;
	for (var i = 0; i < 40; i++) {
		var f = document.createElement('span');
		f.className = kind === 'embers' ? 'ember' : kind === 'stars' ? 'star' : 'snowflake';
		if (kind === 'embers') f.textContent = Math.random() < 0.5 ? '🔥' : '✦';
		else if (kind === 'stars') f.textContent = Math.random() < 0.3 ? '✦' : '·';
		else f.textContent = '❄';
		f.style.left = Math.random() * 100 + '%';
		f.style.top = kind === 'embers' ? (60 + Math.random() * 45) + '%' : Math.random() * 40 + '%';
		f.style.animationDuration = (kind === 'stars' ? 2 + Math.random() * 3 : 6 + Math.random() * 8) + 's';
		f.style.animationDelay = (-Math.random() * 12) + 's';
		f.style.fontSize = (9 + Math.random() * 14) + 'px';
		f.style.opacity = 0.35 + Math.random() * 0.5;
		fx.appendChild(f);
	}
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
			// живые настройки: пульт изменил — сцена в OBS сама обновилась
			if (d.ov && typeof d.ov === 'object') {
				var changed = false;
				for (var k in d.ov) {
					if (k in MANUAL) continue; // заданное в URL сильнее сервера
					if (OV[k] !== d.ov[k]) { OV[k] = d.ov[k]; changed = true; }
				}
				if (changed) applyOV();
			}
		} catch (e) { /* пропускаем */ }
	};
	es.onerror = function () { es.close(); setTimeout(connect, 3000); };
}

/* двухкадровая анимация спрайтов: A ↔ B (шаг/моргание), синхронно по времени */
setInterval(function () {
	if (document.hidden) return;
	var on = Math.floor(Date.now() / 550) % 2 === 1;
	Array.prototype.forEach.call(document.querySelectorAll('img.spr[data-fb]'), function (im) {
		if ((im.getAttribute('data-on') || '0') === String(on)) return;
		im.setAttribute('data-on', String(on));
		var s = im.getAttribute('src');
		im.src = on ? s.replace(/\.svg$/, 'b.svg') : s.replace(/b\.svg$/, '.svg');
	});
}, 280);

var DEMO = /[?&]demo=1/.test(location.search);
if (DEMO) runDemo(); else connect();

/* 🕹 тест-сцена (?demo=1): синтетический бой для настройки OBS — все эффекты
   без реального чата: удары, криты, ярость, реплики, серия, падение героев,
   победа с конфетти, уровни/золото, прогресс-бар рейда */
function runDemo() {
	var HEROES = [['Артёмка', 'warrior'], ['Магнус', 'mage'], ['Лучница Лена', 'ranger'], ['Святой Марк', 'cleric'], ['Грымзик', 'ranger']];
	var BOSSES = [['goblin', 'Король гоблинов', '👺'], ['troll', 'Тролль-великан', '🧌'], ['lich', 'Лич-властелин', '💀'], ['dragon', 'Древний дракон', '🐉']];
	var RAGE = ['ЭТО НЕЕЕВОЗМОЖНО! ГОРИ ВСЁ!', 'БЕЗДНА ГЛОТАЕТ ВАС ПЕРВОЙ!', 'ХОЛОД ПРИДЁТ ЗА ВАМИ!'];
	var DEATH = ['Дракон не умирает… он уходит…', 'Это… не конец…', 'Нити… рвутся…'];
	var heroes = HEROES.map(function (h, i) {
		return { name: h[0], icon: '👤', clsId: h[1], level: 5 + i * 3, gold: 120 + i * 37, hp: 100, maxHp: 100, down: false, downFor: 0 };
	});
	var feed = [], boss = null, idle = 3, ts0 = Date.now();
	function feedPush(text, kind) { feed.unshift({ kind: kind || '⚔', text: text, ts: Date.now() }); if (feed.length > 8) feed.length = 8; }
	function step() {
		var t = Date.now();
		if (boss) {
			var hero = heroes[Math.floor(Math.random() * heroes.length)];
			var crit = Math.random() < 0.22;
			var dmg = Math.round((24 + Math.random() * 40) * (crit ? 2.1 : 1));
			boss.hp -= dmg;
			boss.hits.unshift({ name: hero.name, dmg: dmg, label: 'удар', crit: crit, ts: t });
			if (boss.hits.length > 8) boss.hits.length = 8;
			feedPush('⚔ ' + hero.name + ' бьёт ' + boss.name + ' — ' + dmg + (crit ? ' КРИТ!' : ''));
			hero.gold += Math.round(dmg / 4);
			if (Math.random() < 0.06) { hero.level++; feedPush('⭐ ' + hero.name + ' вырос до ' + hero.level + ' уровня!', '⭐'); }
			var pct = Math.max(0, boss.hp) / boss.maxHp;
			if (boss.hp > 0 && !boss.raged && pct <= 0.25) { boss.raged = true; boss.quote = { text: RAGE[Math.floor(Math.random() * RAGE.length)], ts: t }; }
			else if (boss.hp > 0 && !boss.dying && pct <= 0.10) { boss.dying = true; boss.quote = { text: DEATH[Math.floor(Math.random() * DEATH.length)], ts: t }; }
			if (boss.hp > 0 && Math.random() < 0.35) { // босс огрызается
				var victim = heroes[Math.floor(Math.random() * heroes.length)];
				victim.hp = Math.max(0, victim.hp - 30 - Math.round(Math.random() * 40));
				if (victim.hp <= 0 && !victim.down) { victim.down = true; victim.downFor = 3; feedPush('✖ ' + victim.name + ' пал в бою!', '✖'); }
			}
			if (boss.hp <= 0) {
				var top = heroes.map(function (h) { return { name: h.name, dmg: 200 + Math.round(Math.random() * 400) }; }).sort(function (a, b2) { return b2.dmg - a.dmg; }).slice(0, 3);
				victory = { id: boss.id, name: boss.name, icon: boss.icon, mvp: top[0].name, ts: t, top: top, aura: boss.aura };
				feedPush('🏆 ' + boss.name + ' повержен! MVP: ' + top[0].name, '🏆');
				boss = null; idle = 5;
			}
		} else if (idle > 1) {
			idle--;
		} else {
			var bdef = BOSSES[Math.floor(Math.random() * BOSSES.length)];
			boss = { id: bdef[0], name: bdef[1], icon: bdef[2], aura: bdef[3], intro: 'вышел на арену!', hp: 900, maxHp: 900, pct: 1, top: [], hits: [], fighters: 5, raged: false, quote: null };
			heroes.forEach(function (h) { h.hp = h.maxHp; h.down = false; });
			victory = null;
			feedPush(boss.icon + ' ' + boss.name + ': РЕЙД! Все в бой!', '⚔');
		}
		heroes.forEach(function (h) {
			if (h.down && --h.downFor <= 0) { h.down = false; h.hp = Math.round(h.maxHp * 0.5); feedPush('✚ ' + h.name + ' поднят жрецом!', '✚'); }
			else if (h.hp < h.maxHp && !h.down) h.hp = Math.min(h.maxHp, h.hp + 2);
		});
		var v = {
			paused: false, heroCount: 42, active: 5,
			boss: boss ? { id: boss.id, name: boss.name, icon: boss.icon, intro: boss.intro, hp: Math.max(0, boss.hp), maxHp: boss.maxHp,
				pct: Math.max(0, boss.hp) / boss.maxHp, left: 180, top: [], hits: boss.hits, fighters: 5, quote: boss.quote, raged: boss.raged } : null,
			vote: null, buffs: [],
			top: heroes.map(function (h) { return { name: h.name, icon: h.icon, cls: h.clsId, clsId: h.clsId, level: h.level, gold: h.gold, down: h.down, hp: h.hp, maxHp: h.maxHp }; }),
			feed: feed, ritual: null,
			season: { week: 3, left: 86400 * 2.4, top: heroes.slice(0, 5).map(function (h, i) {
				return { name: h.name, pts: 340 - i * 55, clsId: h.clsId, level: h.level, gold: h.gold };
			}) },
			victory: victory,
			nextBossIn: boss ? null : idle * 0.8 + 4, raidEvery: 12, nextEventIn: null,
		};
		render(v);
	}
	var victory = null;
	step();
	setInterval(step, 850);
}
