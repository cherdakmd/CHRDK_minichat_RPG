/*
 * Chat RPG v2 — рейд-боссы: пул (встроенные + конструктор пульта),
 * спавн (масштаб под активных героев, 💎 редкие ×1.5), удары и навыки,
 * атаки босса, награды, трофей MVP редкого рейда, 🔥 ритуал призыва.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGBosses = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, rnd = env.rnd, S = env.S, io = env.io;
		var heroes = env.heroes, progress = env.progress, buffs = env.buffs;
		var norm = U.norm, clamp = U.clamp, fmtSec = U.fmtSec, dict = U.dict, bar = U.bar, plural = U.plural;
		var rint = heroes.rint, pick = heroes.pick;
		var cls = heroes.cls, maxHp = heroes.maxHp, atk = heroes.atk, def = heroes.def;
		var activeHeroes = function () {
			var t = now() - cfg.activeMinutes * 60000, list = [];
			for (var k in S.heroes) if (S.heroes[k].lastSeen >= t) list.push(S.heroes[k]);
			return list;
		};
		var ensureHero = heroes.ensureHero, heroOf = heroes.heroOf, isDown = heroes.isDown;
		var knockOut = heroes.knockOut, addXp = heroes.addXp, addGold = heroes.addGold;
		var cdLeft = heroes.cdLeft, startCd = heroes.startCd, warnOnce = heroes.warnOnce;
		var downWarn = heroes.downWarn, grantAch = progress.grantAch, achCheck = progress.achCheck;
		var seasonPts = progress.seasonPts;

		/* ---------------- боссы из конструктора пульта */
		var customBosses = [];
		function setCustomBosses(list) {
			if (!Array.isArray(list)) list = [];
			customBosses = list.slice(0, 30).map(function (c, i) {
				c = c && typeof c === 'object' ? c : {};
				var taunts = String(c.taunt || 'РРРААВ!').split('|').slice(0, 3).map(function (t) {
					return t.trim().slice(0, 80);
				}).filter(function (t) { return t; });
				if (!taunts.length) taunts = ['РРРААВ!'];
				return {
					id: String(c.id || 'custom-' + (i + 1)).slice(0, 40),
					name: String(c.name || 'Безымянный босс').slice(0, 40),
					icon: String(c.icon || '👹').slice(0, 8),
					hp: Math.max(50, Math.min(500000, Math.round(Number(c.hp) || 500))),
					atk: Math.max(1, Math.min(1000, Math.round(Number(c.atk) || 20))),
					intro: String(c.intro || 'вышел из тени и жаждет боя!').slice(0, 200),
					rage: String(c.rage || 'РААААВ!').slice(0, 120),
					death: String(c.death || 'Это… не конец…').slice(0, 120),
					taunts: taunts,
					aura: /^#[0-9a-fA-F]{6}$/.test(String(c.aura || '')) ? String(c.aura) : '#B967FF',
					spr: String(c.spr || '').slice(0, 30),
					weekendOnly: !!c.weekendOnly,
					custom: true,
				};
			});
			return customBosses.length;
		}

		// «боссы выходных» попадают в общий пул только в субботу и воскресенье
		function spawnPool() {
			var d = new Date().getDay();
			return C.bosses.concat(customBosses.filter(function (c) { return !c.weekendOnly || d === 0 || d === 6; }));
		}

		function spawnBoss(bossId, reason, forceRare) {
			if (S.boss) return false;
			S.victory = null; // прошлая карточка победы уходит
			var act = activeHeroes();
			var avg = act.length ? act.reduce(function (s, h) { return s + h.level; }, 0) / act.length : 1;
			var pool = spawnPool();
			var base = null;
			if (bossId) {
				C.bosses.forEach(function (b) { if (b.id === bossId) base = b; });
				if (!base) customBosses.forEach(function (c) { if (c.id === bossId) base = c; });
			}
			if (!base) {
				var idx = clamp(Math.floor(avg / 3) + rint(-1, 2), 0, pool.length - 1);
				base = pool[idx];
			}
			var maxHpB = Math.round(base.hp * (0.5 + 0.35 * Math.max(1, act.length)) * (1 + (avg - 1) * 0.15));
			var rare = !!forceRare || rnd() < 0.10; // ~10% спавнов — 💎 редкий: ×1.5 HP и награда
			if (rare) maxHpB = Math.round(maxHpB * 1.5);
			var t = now();
			S.boss = {
				id: base.id, name: base.name, icon: base.icon, intro: base.intro,
				rageLine: base.rage || '', deathLine: base.death || '',
				taunts: base.taunts || ['…'], aura: base.aura || '', spr: base.spr || '',
				atkHit: base.atkHit || null, rare: rare,
				hp: maxHpB, maxHp: maxHpB, atk: Math.round(base.atk * 0.7 + avg * 2),
				startedAt: t, endsAt: t + cfg.bossDuration * 1000,
				nextAttackAt: t + cfg.bossAttackEvery * 1000,
				nextSummaryAt: t + cfg.summaryEvery * 1000,
				damage: dict(), hits: [], lastHitter: '', reason: reason || '', hitsSinceSummary: 0,
			};
			io.broadcast((rare ? '💎 РЕДКИЙ! ' : '') + base.icon + ' РЕЙД! ' + base.name + ' ' + base.intro + (reason ? ' (' + reason + ')' : '') +
				' ❤ ' + bar(maxHpB, maxHpB) + '. Все в бой: !удар и !навык — у вас ' + fmtSec(cfg.bossDuration) + '!');
			io.live('Рейд-босс: ' + base.name + (rare ? ' 💎' : ''), base.intro + ' Пишите !удар');
			io.log('boss', (rare ? '💎 Редкий босс: ' : '') + base.icon + ' Появился босс: ' + base.name + ' (❤ ' + maxHpB + ')');
			io.eventEmit('boss', (rare ? '💎 ' : '') + base.icon + ' ' + base.name, 'РЕЙД! ' + (reason || base.intro) + ' · ❤ ' + maxHpB);
			io.changed();
			return true;
		}

		function bossDamage(key, name, dmg, label, crit) {
			var b = S.boss;
			if (!b || dmg <= 0) return;
			dmg = Math.round(dmg);
			b.hp -= dmg;
			var pctHp = Math.max(0, b.hp) / b.maxHp;
			if (b.hp > 0 && !b.raged && pctHp <= 0.25) { // ярость: босс кричит
				b.raged = true;
				b.quote = { text: b.rageLine || 'РААААВ!', ts: now() };
				io.log('boss', '🗯 ' + b.name + ': «' + b.quote.text + '»');
			} else if (b.hp > 0 && !b.dying && pctHp <= 0.10) { // предсмертная реплика
				b.dying = true;
				b.quote = { text: b.deathLine || 'Это… не конец…', ts: now() };
				io.log('boss', '🗯 ' + b.name + ': «' + b.quote.text + '»');
			}
			var rec = b.damage[key] || (b.damage[key] = { name: name, dmg: 0, heal: 0 });
			if (!rec.hits) { var hb = S.heroes[key]; if (hb) grantAch(hb, 'first_blood'); } // 🩸 первый удар
			rec.hits = (rec.hits || 0) + 1;
			rec.dmg += dmg;
			rec.name = name;
			b.hits.unshift({ name: name, dmg: dmg, label: label || '', crit: !!crit, ts: now() });
			if (b.hits.length > 8) b.hits.length = 8;
			b.lastHitter = name;
			b.hitsSinceSummary++;
			io.changed();
			if (b.hp <= 0) finishBoss(true);
		}

		function bossTop(n) {
			var b = S.boss, arr = [];
			if (!b) return arr;
			for (var k in b.damage) arr.push({ key: k, name: b.damage[k].name, dmg: b.damage[k].dmg, heal: b.damage[k].heal });
			arr.sort(function (x, y) { return (y.dmg + y.heal / 2) - (x.dmg + x.heal / 2); });
			return n ? arr.slice(0, n) : arr;
		}

		function bossSummary() {
			var b = S.boss;
			var top = bossTop(3).map(function (x) { return x.name + ' ' + x.dmg; }).join(', ');
			return b.icon + ' ' + b.name + ': ❤ ' + bar(Math.max(0, b.hp), b.maxHp) + ' · осталось ' +
				fmtSec((b.endsAt - now()) / 1000) + (top ? ' · лидеры: ' + top : ' · пишите !удар');
		}

		function needBoss(ctx) {
			if (S.boss) return true;
			var h = heroOf(ctx);
			if (h && cdLeft(h, 'noboss', 60) <= 0) {
				startCd(h, 'noboss');
				io.reply(ctx, 'сейчас нет босса. Следующий рейд — ' + (cfg.bossInterval ? 'через ' + fmtSec((S.nextBossAt - now()) / 1000) : 'по команде стримера') +
					'. Пока можно в !поход');
			}
			return false;
		}

		/* ---------------- команды боя */
		var H = {};

		H.hit = function (ctx) {
			if (!needBoss(ctx)) return;
			var e = ensureHero(ctx), h = e.hero;
			if (isDown(h)) return downWarn(ctx, h);
			if (cdLeft(h, 'hit', cfg.hitCooldown) > 0) return; // в рейде молчим, чтобы не спамить
			startCd(h, 'hit');
			var crit = rnd() < cls(h).crit;
			var dmg = atk(h) * (0.8 + rnd() * 0.4) * (crit ? 2 : 1) * buffs.buffMul('dmgMul');
			if (e.note) io.reply(ctx, 'в бой!' + e.note);
			bossDamage(h.key, h.name, dmg, crit ? 'крит!' : '', crit);
		};

		H.skill = function (ctx) {
			if (!needBoss(ctx)) return;
			var e = ensureHero(ctx), h = e.hero, c = cls(h), b = S.boss;
			if (isDown(h)) return downWarn(ctx, h);
			var left = cdLeft(h, 'skill', cfg.skillCooldown);
			if (left > 0) {
				if (warnOnce(h, 'skill')) io.reply(ctx, c.skill.name + ' будет готов через ' + fmtSec(left));
				return;
			}
			startCd(h, 'skill');
			var m = buffs.buffMul('dmgMul'), a = atk(h);
			if (h.cls === 'warrior') {
				bossDamage(h.key, h.name, a * 2.5 * (0.9 + rnd() * 0.2) * m, c.skill.name);
			} else if (h.cls === 'mage') {
				bossDamage(h.key, h.name, a * 3.5 * (0.85 + rnd() * 0.3) * m, c.skill.name);
			} else if (h.cls === 'ranger') {
				var total = 0, crits = 0;
				for (var i = 0; i < 3; i++) {
					var cr = rnd() < c.crit + 0.2;
					if (cr) crits++;
					total += a * (0.8 + rnd() * 0.4) * (cr ? 2 : 1) * m;
				}
				bossDamage(h.key, h.name, total, c.skill.name + (crits ? ' ×' + crits + ' крит' : ''), crits > 0);
			} else {
				// жрец: лечит участников рейда и поднимает павших
				var healed = 0, raised = 0;
				for (var k in b.damage) {
					var p = S.heroes[k];
					if (!p) continue;
					var mh = maxHp(p);
					if (p.hp <= 0) { p.hp = Math.round(mh * 0.35); p.downUntil = 0; raised++; healed += p.hp; }
					else { var add = Math.min(mh - p.hp, Math.round(mh * 0.35)); p.hp += add; healed += add; }
				}
				var heal = h.hp > 0 ? Math.min(maxHp(h) - h.hp, Math.round(maxHp(h) * 0.35)) : 0;
				h.hp += heal;
				healed += heal;
				var rec = b.damage[h.key] || (b.damage[h.key] = { name: h.name, dmg: 0, heal: 0 });
				rec.heal += healed;
				io.log('boss', '✨ ' + h.name + ': Исцеление' + (healed || raised ? ' (+' + healed + ' HP' + (raised ? ', поднято: ' + raised : '') + ')' : ' — все целы'));
				bossDamage(h.key, h.name, a * m, c.skill.name);
			}
		};

		H.boss = function (ctx) {
			var h = heroOf(ctx);
			if (h) {
				if (cdLeft(h, 'bossinfo', 30) > 0) return;
				startCd(h, 'bossinfo');
			}
			if (!S.boss) return needBoss(ctx);
			io.reply(ctx, bossSummary());
		};

		/* ---------------- атака босса */
		function bossAttack() {
			var b = S.boss, list = [];
			var sp = b.atkHit || {}; // уникальная атака босса: цели, пробитие брони, глагол
			for (var k in b.damage) {
				var h = S.heroes[k];
				if (h && h.hp > 0) list.push(h);
			}
			if (!list.length) return;
			for (var i = list.length - 1; i > 0; i--) {
				var j = Math.floor(rnd() * (i + 1)) % (i + 1), t = list[i];
				list[i] = list[j];
				list[j] = t;
			}
			var hitList = list.slice(0, Math.min(sp.targets || 3, list.length)), bits = [];
			hitList.forEach(function (h) {
				var dmg = Math.max(4, Math.round(b.atk * (0.7 + rnd() * 0.6) - def(h) * (1 - (sp.pierce || 0))));
				h.hp -= dmg;
				if (h.hp <= 0) {
					knockOut(h);
					bits.push(h.name + ' 💀');
					io.say(h.service, '@' + h.name + ' ' + b.icon + ' босс «' + b.name + '» отправил тебя в нокаут! !зелье — вернуться в бой');
				} else {
					bits.push(h.name + ' −' + dmg);
				}
			});
			io.log('boss', b.icon + ' ' + pick(bossTaunts(b)) + (sp.verb ? ' — ' + sp.verb + ': ' : ' Удар по: ') + bits.join(', '));
		}

		function bossTaunts(b) {
			return b.taunts && b.taunts.length ? b.taunts : ['…'];
		}

		/* ---------------- итог рейда */
		function finishBoss(win) {
			var b = S.boss;
			if (!b) return;
			S.boss = null;
			var all = bossTop(0);
			var t = now();
			S.nextBossAt = t + Math.max(1, cfg.bossInterval) * 60000;
			// событие — между рейдами, но не сразу после боя
			S.nextEventAt = Math.max(t + 60000, Math.min(Math.max(S.nextEventAt, t + 120000), t + (S.nextBossAt - t) / 2));

			if (win) {
				S.stats.bosses++;
				var total = all.reduce(function (s, x) { return s + x.dmg + x.heal / 2; }, 0) || 1;
				var xpPool = Math.round(b.maxHp * 0.25), goldPool = Math.round(b.maxHp * 0.15), n = 0;
				all.forEach(function (x, i) {
					var h = S.heroes[x.key];
					if (!h) return;
					var share = (x.dmg + x.heal / 2) / total;
					addXp(h, 10 + Math.max(5, Math.round(xpPool * share)));
					addGold(h, Math.max(5, Math.round(goldPool * share)) + (x.name === b.lastHitter ? 20 : 0));
					if (i === 0) h.potions++;
					h.bossDamage += x.dmg;
					h.bossKills++;
					seasonPts(x.key, Math.max(1, Math.round(x.dmg / 100)) * (b.rare ? 2 : 1) + (i === 0 ? 10 : 0)); // 🏆 очки сезона
					if (b.id === 'dragon') grantAch(h, 'dragonslayer'); // 🐉
					achCheck(h); // ⚔ Ветеран рейдов и т.п.
					n++;
				});
				if (b.rare && all[0]) { // 💎 MVP редкого рейда получает трофей
					var mvp = S.heroes[all[0].key];
					if (mvp) {
						mvp.trophies = (mvp.trophies || 0) + 1;
						io.broadcast('💎 ' + mvp.name + ' забирает ТРОФЕЙ редкого рейда! Всего трофеев: ' + mvp.trophies);
						io.log('boss', '💎 ' + mvp.name + ' получает трофей редкого босса (' + b.name + ')');
						io.eventEmit('trophy', '💎 Трофей рейда!', mvp.name + ' — MVP редкого босса');
					}
				}
				var medals = ['🥇', '🥈', '🥉'];
				var top = all.slice(0, 3).map(function (x, i) { return medals[i] + x.name + ' ' + x.dmg; }).join(' · ');
				io.broadcast('🏆 ' + b.icon + ' Победа над боссом «' + b.name + '»! ' + (top ? 'Лучшие: ' + top + '. ' : '') +
					'Добил — ' + b.lastHitter + '. Награда разделена между ' + n + ' ' + plural(n, 'героем', 'героями', 'героями') + '!');
				io.live('Босс побеждён: ' + b.name, all.length ? 'MVP: ' + all[0].name + ' · героев в рейде: ' + all.length : 'Победа!');
				io.log('boss', '🏆 Победа над боссом «' + b.name + '»! MVP: ' + (all[0] ? all[0].name : '—'));
				S.victory = { // карточка победы для оверлея: держится 10 с на клиенте
					id: b.id, name: b.name, icon: b.icon, mvp: all[0] ? all[0].name : '', ts: now(),
					top: all.slice(0, 3).map(function (x) { return { name: x.name, dmg: x.dmg, heal: x.heal }; }),
				};
				io.eventEmit('boss_kill', '🏆 Босс повержен!', (b.rare ? '💎 ' : '') + b.icon + ' ' + b.name + (all.length ? ' · MVP: ' + all[0].name : ''));
			} else {
				all.forEach(function (x) {
					var h = S.heroes[x.key];
					if (h) addXp(h, 10);
				});
				io.broadcast('⌛ ' + b.icon + ' Босс «' + b.name + '» сбежал, у него оставалось ❤ ' + bar(b.hp, b.maxHp) + '. Участники получают по 10 XP — в следующий раз!');
				io.log('boss', '⌛ Босс «' + b.name + '» сбежал (❤ ' + b.hp + ')');
				io.eventEmit('boss_leave', '⌛ ' + b.name + ' сбежал', 'Осталось ❤ ' + b.hp + ' — в следующий раз!');
			}
			io.changed();
		}

		/* ---------------- 🔥 ритуал призыва босса силами чата */
		function ritualJoin(ctx, h) {
			if (!cfg.viewerSummon) return io.reply(ctx, 'ритуал призыва выключен стримером');
			if (S.boss) return io.reply(ctx, 'босс уже здесь — бей !удар!');
			if (S.vote) return io.reply(ctx, 'сначала голосование — !1 !2 !3, потом зовите босса');
			if (S.ritual.who.indexOf(h.key) >= 0) return; // тихо: вклад уже учтён, прогресс виден в оверлее
			if (cdLeft(h, 'summon', cfg.summonPersonalCd) > 0) {
				if (warnOnce(h, 'summon')) io.reply(ctx, 'ты уже ворожил — следующий взнос через ' + fmtSec(cdLeft(h, 'summon', cfg.summonPersonalCd)));
				return;
			}
			var t = now();
			if (S.ritual.count > 0 && t - S.ritual.lastAt > cfg.summonStaleMin * 60000) {
				S.ritual.count = 0;
				S.ritual.who = [];
				io.log('buff', '🔥 Ритуал остыл и сброшен');
			}
			S.ritual.who.push(h.key);
			S.ritual.count = S.ritual.who.length;
			startCd(h, 'summon');
			S.ritual.lastAt = t;
			io.changed();
			if (S.ritual.count >= cfg.summonTarget) {
				var names = S.ritual.who.slice(0, 5).map(function (k) { return (S.heroes[k] || {}).name || '?'; }).join(', ');
				var extra = S.ritual.count > 5 ? ' и ещё ' + (S.ritual.count - 5) : '';
				var reward = cfg.summonReward;
				S.ritual.who.forEach(function (k) { var p = S.heroes[k]; if (p) p.gold += reward; });
				S.ritual = { count: 0, who: [], lastAt: 0 };
				io.changed();
				io.log('boss', '🔥 Босса призвали ритуалом чата');
				io.broadcast('🔥 РИТУАЛ ЗАВЕРШЁН! Босса позвали: ' + names + extra + ' — каждому участнику +' + reward + ' 💰');
				io.eventEmit('ritual', '🔥 Ритуал завершён!', 'Чат собрал шкалу — босс на подходе!');
				spawnBoss(null, 'ритуал чата');
				return;
			}
			// тихий режим: первый взнос объявляет старт, дальше прогресс только каждые N взносов
			if (S.ritual.count === 1) {
				io.broadcast('🔥 Чат начал ритуал призыва босса! Все вместе: !зов ' + bar(S.ritual.count, cfg.summonTarget));
				io.eventEmit('ritual_start', '🔥 Ритуал начался!', ctx.name + ' сделал первый взнос — !зов');
			} else if (cfg.summonAnnounceEvery > 0 && S.ritual.count % cfg.summonAnnounceEvery === 0) {
				io.broadcast('🔥 Ритуал призыва: ' + bar(S.ritual.count, cfg.summonTarget) + ' — зови чат: !зов');
				io.eventEmit('ritual_progress', '🔥 Ритуал ' + S.ritual.count + '/' + cfg.summonTarget, 'Чат зовёт босса');
			}
		}

		H.summon = function (ctx) {
			var e = ensureHero(ctx), h = e.hero;
			ritualJoin(ctx, h);
		};

		// тик: остывший ритуал сбрасывается сам
		function expireRitual(t) {
			if (S.ritual.count > 0 && t - S.ritual.lastAt > cfg.summonStaleMin * 60000) {
				S.ritual = { count: 0, who: [], lastAt: 0 };
				io.changed();
			}
		}

		return {
			H: H, setCustomBosses: setCustomBosses, spawnBoss: spawnBoss, bossDamage: bossDamage,
			bossTop: bossTop, bossSummary: bossSummary, bossAttack: bossAttack, finishBoss: finishBoss,
			activeHeroes: activeHeroes, expireRitual: expireRitual,
		};
	}

	return { create: create };
}));
