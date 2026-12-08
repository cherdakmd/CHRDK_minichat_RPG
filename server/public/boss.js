/* Босс-оверлей Chat RPG (страница /boss): шкала сверху, цифры урона на весь
   экран, искры, тряска, серии, виньетки, баннеры исхода. Тема — ?theme= или
   общая с оверлеем (localStorage chatrpg.ov), живые настройки тоже подхватываются. */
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

var qs = new URLSearchParams(location.search);
var THEMES = ['classic', 'pixel', 'neon', 'parchment', 'terminal', 'winter'];
var theme = qs.get('theme');
if (!theme) {
	try {
		var saved = JSON.parse(localStorage.getItem('chatrpg.ov') || '{}');
		theme = saved.theme;
	} catch (e) { /* приватный режим */ }
}
if (!theme || THEMES.indexOf(theme) < 0) theme = 'classic';
document.body.dataset.theme = theme;

var wrap = $('wrap'), vig = $('vig'), vigTimer = null;

/* ---------------- цифры урона ---------------- */
var lastHitTs = 0;
function pop(hit) {
	var el = document.createElement('span');
	var crit = !!hit.crit;
	var heal = hit.label === 'донат' || hit.label === 'лечение';
	el.className = 'pop' + (crit ? ' crit' : '') + (heal ? ' heal' : '');
	el.style.setProperty('--pop-size', (crit ? 9 : 7) + 'vh');
	el.textContent = (crit ? '✸ ' : '') + '−' + hit.dmg;
	el.style.left = (16 + Math.random() * 68) + '%';
	el.style.top = (26 + Math.random() * 38) + '%';
	wrap.appendChild(el);
	setTimeout(function () { if (el.parentNode) el.remove(); }, 1300);
	sparks(el);
	if (crit) { shake(); critGlow(); }
}

function sparks(el) {
	var sp = document.createElement('span');
	sp.className = 'spark-wrap';
	sp.style.left = el.style.left;
	sp.style.top = el.style.top;
	var colors = ['#FFD34D', '#FF9F43', '#FF6B6B', '#FFE9A0'];
	for (var i = 0; i < 8; i++) {
		var s = document.createElement('span');
		s.className = 'spark';
		s.style.setProperty('--ang', (i * 45 + Math.random() * 24 - 12) + 'deg');
		s.style.setProperty('--dist', (5 + Math.random() * 9) + 'vh');
		s.style.setProperty('--c', colors[i % colors.length]);
		s.style.animationDelay = (Math.random() * 0.06) + 's';
		sp.appendChild(s);
	}
	wrap.appendChild(sp);
	setTimeout(function () { if (sp.parentNode) sp.remove(); }, 800);
}

function shake() {
	wrap.classList.remove('shake');
	void wrap.offsetWidth;
	wrap.classList.add('shake');
}

var critGlowTimer = 0;
function critGlow() { // красная вспышка по краям экрана на крите
	wrap.classList.add('crit-glow');
	if (critGlowTimer) clearTimeout(critGlowTimer);
	critGlowTimer = setTimeout(function () { wrap.classList.remove('crit-glow'); }, 350);
}

/* ---------------- серия ударов ---------------- */
var combo = 0, lastHitAt = 0, comboHide = null;
function bumpCombo(t) {
	if (t - lastHitAt > 2500) combo = 0;
	combo++;
	lastHitAt = t;
	var el = $('combo');
	if (combo < 3) { el.hidden = true; return; }
	$('combo-n').textContent = 'x' + combo;
	el.hidden = false;
	el.classList.remove('pop-anim');
	void el.offsetWidth;
	el.classList.add('pop-anim');
	if (comboHide) clearTimeout(comboHide);
	comboHide = setTimeout(function () { el.hidden = true; }, 1400);
}

/* ---------------- виньетки ---------------- */
function enrage(on) { vig.classList.toggle('enrage', !!on); }
function hitFlash() {
	vig.classList.remove('hit');
	void vig.offsetWidth;
	vig.classList.add('hit');
	if (vigTimer) clearTimeout(vigTimer);
	vigTimer = setTimeout(function () { vig.classList.remove('hit'); }, 600);
}

/* ---------------- исход рейда ---------------- */
var curVictory = null, lastQuoteTs = 0;
function outcome(win) {
	var el = win ? $('win') : $('lose');
	if (win) el.style.color = (curVictory && curVictory.aura) || '#FFD34D'; // баннер в цвете ауры босса
	if (win && curVictory && curVictory.top && curVictory.top.length) {
		el.innerHTML = '🏆 БОСС ПОВЕРЖЕН<div class="win-top">' + curVictory.top.map(function (x, i) {
			return '<div>' + (['🥇', '🥈', '🥉'][i] || '') + ' ' + esc(x.name) + ' — ' + x.dmg + ' урона' + '</div>';
		}).join('') + (curVictory.mvp ? '<div class="win-mvp">👑 MVP: ' + esc(curVictory.mvp) + '</div>' : '') + '</div>';
	} else if (win) el.innerHTML = '🏆 БОСС ПОВЕРЖЕН';
	el.hidden = false;
	el.classList.remove('outcome-in-done');
	el.style.animation = 'none';
	void el.offsetWidth;
	el.style.animation = '';
	if (win) confettiBurst();
	setTimeout(function () { el.hidden = true; }, win ? 3300 : 2700);
}

function confettiBurst() {
	var cols = ['#FFD34D', '#FF9F43', '#4AD07E', '#5AA9FF', '#FF6B9D'];
	for (var i = 0; i < 60; i++) {
		var p = document.createElement('span');
		p.className = 'confetti';
		p.style.left = Math.random() * 100 + '%';
		p.style.background = cols[i % cols.length];
		p.style.width = (0.8 + Math.random() * 0.9) + 'vh';
		p.style.height = (1.6 + Math.random() * 1.2) + 'vh';
		p.style.animationDelay = (Math.random() * 0.7) + 's';
		p.style.animationDuration = (2 + Math.random() * 1.5) + 's';
		wrap.appendChild(p);
	}
	setTimeout(function () {
		Array.prototype.forEach.call(wrap.querySelectorAll('.confetti'), function (x) { x.remove(); });
	}, 4200);
}

/* ---------------- рендер состояния ---------------- */
var prevHp = {};
function render(v, evs) {
	var b = v.boss;
	var bar = $('bar');
	bar.hidden = !b;
	bar.classList.toggle('away', !b);
	var SPRITES = { warrior: 1, mage: 1, ranger: 1, cleric: 1, goblin: 1, troll: 1, spider: 1, lich: 1, kraken: 1, giant: 1, demon: 1, dragon: 1, alchemist: 1, pirate: 1, deathknight: 1, elemental: 1, minotaur: 1, witch: 1 };
	if (b) {
		var sprId = (b.spr && SPRITES[b.spr]) ? b.spr : b.id;
		$('bb-icon').innerHTML = (sprId && SPRITES[sprId])
			? '<img class="spr" src="/sprites/' + sprId + '.svg" data-fb="1" alt="' + esc(b.icon) + '" title="' + esc(b.icon) + '">'
			: esc(b.icon);
		bar.style.setProperty('--aura', b.aura || '#C62B3F'); // аура босса на шкале
		$('bb-name').textContent = b.name;
		$('bb-rare').hidden = !b.rare; // 💎 редкий босс
		var pct = Math.max(0, Math.min(1, b.pct)) * 100;
		$('bb-fill').style.width = pct + '%';
		$('bb-ghost').style.width = pct + '%';
		$('bb-fill').classList.toggle('enrage', b.pct <= 0.25);
		$('bb-hp').textContent = '❤ ' + b.hp + ' / ' + b.maxHp;
		$('bb-timer').textContent = '⏳ ' + fmtSec(b.left);
		$('bb-state').textContent = b.pct <= 0.25 ? '🔥 БОСС В ЯРОСТИ!' : '';
		enrage(b.pct <= 0.25);
		// 🗯 реплика босса живёт 5 с
		var qEl = $('bb-quote'), q = b.quote || null;
		if (q && Date.now() - q.ts < 5000) {
			qEl.textContent = '🗯 «' + q.text + '»';
			qEl.hidden = false;
			if (q.ts !== lastQuoteTs) { qEl.classList.remove('pop'); void qEl.offsetWidth; qEl.classList.add('pop'); }
			lastQuoteTs = q.ts;
		} else qEl.hidden = true;
		// новые удары → цифры (история при загрузке не отыгрывается)
		var hits = b.hits || [];
		if (!lastHitTs && hits.length) lastHitTs = hits[0].ts || 0;
		hits.forEach(function (h) {
			if ((h.ts || 0) > lastHitTs) { lastHitTs = h.ts; pop(h); bumpCombo(Date.now()); }
		});
		// босс огрызнулся: у кого-то из топа упало HP → красная вспышка
		(v.top || []).forEach(function (t) {
			var key = t.name, was = prevHp[key];
			if (was !== undefined && t.hp < was && t.hp >= 0) hitFlash();
			prevHp[key] = t.hp;
		});
	} else {
		enrage(false);
		$('bb-quote').hidden = true;
	}
	curVictory = v.victory || null;
	// исход из журнала событий
	(evs || []).forEach(function (e) {
		if (e.type === 'boss_kill') outcome(true);
		if (e.type === 'boss_leave') outcome(false);
	});
}

/* ---------------- живая тема из SSE ---------------- */
function applyTheme(t) {
	if (THEMES.indexOf(t) >= 0) document.body.dataset.theme = t;
}

/* ---------------- поток ---------------- */
var lastEventsTs = 0;
function connect() {
	var es = new EventSource('/api/stream');
	es.onmessage = function (ev) {
		try {
			var d = JSON.parse(ev.data);
			if (d.ov && d.ov.theme) applyTheme(d.ov.theme);
			// только новые события исхода
			var evs = (d.events || []).filter(function (e) { return e.ts > lastEventsTs; });
			if (evs.length) lastEventsTs = evs[evs.length - 1].ts;
			render(d.view || {}, evs);
		} catch (e) { /* битый пакет — пропускаем */ }
	};
	es.onerror = function () { es.close(); setTimeout(connect, 3000); };
}
/* двухкадровая анимация спрайтов: A ↔ B (шаг/моргание) */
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

/* 🕹 тест-сцена (?demo=1): синтетический бой — цифры, криты, ярость,
   реплики, серия, конфетти и карточка победы без реального чата */
function runDemo() {
	var BOSSES = [
		['goblin', 'Король гоблинов', '👺', '#E8C26A'], ['spider', 'Королева пауков', '🕷', '#B967FF'],
		['alchemist', 'Гоблин-алхимик', '🧪', '#7CFF6B'], ['troll', 'Тролль-великан', '🧌', '#8FA6C4'],
		['pirate', 'Пиратский капитан', '🦜', '#4AC4B8'], ['deathknight', 'Рыцарь смерти', '☠', '#6E7F96'],
		['lich', 'Лич-властелин', '💀', '#7FE3B0'], ['witch', 'Ведьма болот', '🦇', '#9CB878'],
		['kraken', 'Кракен', '🐙', '#6E4A9E'], ['elemental', 'Огненный элементаль', '🔥', '#FF9F43'],
		['giant', 'Ледяной великан', '🧊', '#6FB4DC'], ['minotaur', 'Минотавр', '🐂', '#C9814A'],
		['demon', 'Демон Бездны', '😈', '#FF6B4A'], ['dragon', 'Древний дракон', '🐉', '#FFD34D'],
	];
	var HEROES = ['Артёмка', 'Магнус', 'Лучница Лена', 'Святой Марк', 'Грымзик'];
	var RAGE = ['ЭТО НЕЕЕВОЗМОЖНО! ГОРИ ВСЁ!', 'БЕЗДНА ГЛОТАЕТ ВАС ПЕРВОЙ!', 'ХОЛОД ПРИДЁТ ЗА ВАМИ!'];
	var DEATH = ['Дракон не умирает… он уходит…', 'Это… не конец…'];
	var heroes = HEROES.map(function (n, i) { return { name: n, hp: 100 - i * 6, maxHp: 100 }; });
	var boss = null, idle = 3, victory = null;
	function step() {
		var t = Date.now();
		var evs = [];
		if (boss) {
			var crit = Math.random() < 0.24;
			var dmg = Math.round((30 + Math.random() * 55) * (crit ? 2.1 : 1));
			boss.hp -= dmg;
			boss.hits.unshift({ name: HEROES[Math.floor(Math.random() * HEROES.length)], dmg: dmg, crit: crit, ts: t });
			if (boss.hits.length > 8) boss.hits.length = 8;
			var pct = Math.max(0, boss.hp) / boss.maxHp;
			if (boss.hp > 0 && !boss.raged && pct <= 0.25) { boss.raged = true; boss.quote = { text: RAGE[Math.floor(Math.random() * RAGE.length)], ts: t }; }
			else if (boss.hp > 0 && !boss.dying && pct <= 0.10) { boss.dying = true; boss.quote = { text: DEATH[Math.floor(Math.random() * DEATH.length)], ts: t }; }
			if (Math.random() < 0.4) { // босс огрызается
				var v2 = heroes[Math.floor(Math.random() * heroes.length)];
				v2.hp = Math.max(0, v2.hp - 25 - Math.round(Math.random() * 35));
			}
			heroes.forEach(function (h) { h.hp = Math.min(h.maxHp, h.hp + 2); });
			if (boss.hp <= 0) {
				var top = HEROES.map(function (n) { return { name: n, dmg: 200 + Math.round(Math.random() * 500) }; }).sort(function (a, b2) { return b2.dmg - a.dmg; }).slice(0, 3);
				victory = { id: boss.id, name: boss.name, icon: boss.icon, mvp: top[0].name, ts: t, top: top, aura: boss.aura };
				evs.push({ type: 'boss_kill', ts: t });
				boss = null; idle = 6;
			}
		} else if (idle > 1) {
			idle--;
		} else {
			var bd = BOSSES[Math.floor(Math.random() * BOSSES.length)];
			boss = { id: bd[0], name: bd[1], icon: bd[2], aura: bd[3], hp: 1200, maxHp: 1200, pct: 1, left: 240, hits: [], raged: false, quote: null };
			heroes.forEach(function (h) { h.hp = h.maxHp; });
			victory = null;
		}
		render({
			boss: boss ? { id: boss.id, name: boss.name, icon: boss.icon, hp: Math.max(0, boss.hp), maxHp: boss.maxHp,
				pct: Math.max(0, boss.hp) / boss.maxHp, left: 240, hits: boss.hits, quote: boss.quote,
				top: heroes.slice(0, 3).map(function (h) { return { name: h.name, hp: h.hp, maxHp: h.maxHp }; }) } : null,
			top: heroes.map(function (h) { return { name: h.name, hp: h.hp, maxHp: h.maxHp }; }),
			victory: victory,
		}, evs);
	}
	step();
	setInterval(step, 800);
}
