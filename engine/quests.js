/*
 * Chat RPG v2 — приключения и торговля: !поход (бои и находки),
 * !отдых, !зелье, !магазин, !купить, донат-магазин (!донатмагазин/!дкупить).
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGQuests = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, rnd = env.rnd, S = env.S, io = env.io;
		var heroes = env.heroes, buffs = env.buffs;
		var norm = U.norm, clamp = U.clamp, fmtSec = U.fmtSec;
		var rint = heroes.rint, pick = heroes.pick;
		var cls = heroes.cls, maxHp = heroes.maxHp, atk = heroes.atk;
		var ensureHero = heroes.ensureHero, heroOf = heroes.heroOf, isDown = heroes.isDown;
		var downWarn = heroes.downWarn, cdLeft = heroes.cdLeft, startCd = heroes.startCd;
		var warnOnce = heroes.warnOnce, addXp = heroes.addXp, addGold = heroes.addGold;
		var hpStr = heroes.hpStr, levelNote = heroes.levelNote, knockOut = heroes.knockOut;
		var price = buffs.price;

		// диапазон [a,b] или фиксированное число
		function rrange(r) { return Array.isArray(r) ? rint(r[0], r[1]) : (r || 0); }

		var H = {};

		/* ---------------- !поход */
		H.quest = function (ctx) {
			var e = ensureHero(ctx), h = e.hero;
			if (isDown(h)) return downWarn(ctx, h);
			var left = cdLeft(h, 'quest', cfg.questCooldown);
			if (left > 0) {
				if (warnOnce(h, 'quest')) io.reply(ctx, 'герой ещё отдыхает после похода: ' + fmtSec(left));
				return;
			}
			startCd(h, 'quest');
			h.quests++;
			S.stats.quests++;
			var where = pick(C.locations), mh = maxHp(h), r, gold, text;

			if (rnd() < 0.25) {
				// мирная находка
				var f = pick(C.finds), bits = [];
				if (f.gold) { gold = addGold(h, rrange(f.gold)); bits.push('+' + gold + ' 💰'); }
				if (f.xp) { r = addXp(h, rrange(f.xp)); bits.push('+' + r.amount + ' XP'); }
				if (f.heal) h.hp = mh;
				if (f.potion) { h.potions += f.potion; bits.push('+🧪'); }
				if (f.hurt) {
					h.hp = Math.max(1, h.hp - Math.round(mh * f.hurt));
					bits.push('−' + Math.round(f.hurt * 100) + '% HP');
				}
				text = where + ' ' + f.text + '. ' + (bits.length ? bits.join(', ') + ' · ' : '') + hpStr(h) + (r ? levelNote(h, r) : '');
				io.log('quest', '🧭 ' + h.name + ' ' + where + ' ' + f.text);
				io.reply(ctx, text + e.note);
				io.changed();
				return;
			}

			var tier = clamp(Math.floor((h.level - 1) / 3) + rint(-1, 1), 0, C.monsters.length - 1);
			var mLevel = Math.max(1, h.level + rint(-1, 2));
			var monster = pick(C.monsters[tier]);
			var heroScore = atk(h) + heroes.def(h) + 5 * (h.hp / mh);
			var monsterScore = 13 + (mLevel - 1) * 3 + tier * 2;
			var p = clamp(0.55 + (heroScore - monsterScore) * 0.03, 0.15, 0.93);
			var head = where + ': ' + monster + ' (ур. ' + mLevel + ') — ';

			if (rnd() < p) {
				var crit = rnd() < cls(h).crit;
				var xp = 10 + mLevel * 4 + tier * 3 + rint(0, 5);
				if (crit) xp = Math.round(xp * 1.5);
				r = addXp(h, xp);
				gold = addGold(h, 5 + mLevel * 2 + rint(0, 8));
				if (!r.ups) h.hp = Math.max(1, h.hp - Math.max(0, Math.round(mh * (0.05 + rnd() * 0.2)) - heroes.def(h)));
				var drop = rnd() < 0.15;
				if (drop) h.potions++;
				h.kills++;
				text = head + (crit ? 'критический удар! ' : '') + pick(C.winLines) + ' +' + r.amount + ' XP, +' + gold + ' 💰' +
					(drop ? ', +🧪' : '') + ' · ' + hpStr(h) + levelNote(h, r);
				io.log('quest', '⚔ ' + h.name + ' победил: ' + monster);
			} else {
				var loss = Math.round(mh * (0.35 + rnd() * 0.25));
				h.hp -= loss;
				r = addXp(h, 3 + mLevel);
				if (h.hp <= 0) {
					knockOut(h);
					text = head + pick(C.loseLines) + ' Герой без сознания на ' + fmtSec(cfg.downTime) + ' (+' + r.amount + ' XP за опыт). !зелье поднимет сразу';
				} else {
					text = head + pick(C.loseLines) + ' −' + loss + ' HP, +' + r.amount + ' XP · ' + hpStr(h);
				}
				io.log('quest', '💥 ' + h.name + ' проиграл: ' + monster);
			}
			io.reply(ctx, text + e.note);
			io.changed();
		};

		/* ---------------- !отдых */
		H.rest = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, mh = maxHp(h);
			var left = cdLeft(h, 'rest', cfg.restCooldown);
			if (left > 0) {
				if (warnOnce(h, 'rest')) io.reply(ctx, 'костёр ещё не разгорелся: ' + fmtSec(left));
				return;
			}
			if (h.hp >= mh) {
				io.reply(ctx, 'герой полон сил, отдых не нужен · ' + hpStr(h) + e.note);
				return;
			}
			startCd(h, 'rest');
			h.hp = Math.min(mh, Math.max(h.hp, 0) + Math.round(mh * 0.6));
			h.downUntil = 0;
			io.changed();
			io.reply(ctx, '🔥 привал у костра: ' + hpStr(h) + e.note);
		};

		/* ---------------- !зелье */
		H.potion = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, mh = maxHp(h);
			if (h.potions <= 0) {
				io.reply(ctx, 'зелий нет. Купить — !купить зелье (' + price(C.potionPrice) + ' 💰)' + e.note);
				return;
			}
			if (h.hp >= mh) {
				io.reply(ctx, 'здоровье и так полное · ' + hpStr(h));
				return;
			}
			h.potions--;
			h.hp = mh;
			h.downUntil = 0;
			io.changed();
			io.log('info', '🧪 ' + h.name + ' выпил зелье');
			io.reply(ctx, '🧪 глоток — и как новенький! ' + hpStr(h) + ' · зелий: ' + h.potions);
		};

		/* ---------------- !магазин и !купить */
		H.shop = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, parts = ['🧪 зелье — ' + price(C.potionPrice) + ' 💰'];
			if (h.weapon < C.weapons.length - 1)
				parts.push('⚔ оружие: ' + C.weapons[h.weapon + 1] + ' — ' + price(C.weaponPrice[h.weapon + 1]) + ' 💰');
			if (h.armor < C.armors.length - 1)
				parts.push('🛡 броня: ' + C.armors[h.armor + 1] + ' — ' + price(C.armorPrice[h.armor + 1]) + ' 💰');
			io.reply(ctx, 'лавка: ' + parts.join(' · ') + ' · у тебя ' + h.gold + ' 💰. Купить: !купить зелье / оружие / броню' + e.note);
		};

		H.buy = function (ctx, args) {
			var what = norm(args[0]), e = ensureHero(ctx), h = e.hero, cost;
			var kind = /^(зел|pot|хил)/.test(what) ? 'potion'
				: /^(оруж|меч|wea|клин)/.test(what) ? 'weapon'
				: /^(брон|доспе|arm|лат)/.test(what) ? 'armor' : '';
			if (!kind) return H.shop(ctx);
			if (kind === 'potion') {
				cost = price(C.potionPrice);
				var n = clamp(parseInt(args[1], 10) || 1, 1, 10);
				if (h.gold < cost * n) n = Math.floor(h.gold / cost);
				if (n < 1) return io.reply(ctx, 'зелье стоит ' + cost + ' 💰, у тебя ' + h.gold);
				h.gold -= cost * n;
				h.potions += n;
				io.changed();
				return io.reply(ctx, 'куплено зелий: ' + n + ' (−' + cost * n + ' 💰). Всего 🧪 ' + h.potions + ' · 💰 ' + h.gold);
			}
			var lvl = kind === 'weapon' ? h.weapon : h.armor;
			var names = kind === 'weapon' ? C.weapons : C.armors;
			if (lvl >= names.length - 1) return io.reply(ctx, 'у тебя уже лучшее: ' + names[lvl]);
			cost = price((kind === 'weapon' ? C.weaponPrice : C.armorPrice)[lvl + 1]);
			if (h.gold < cost) return io.reply(ctx, names[lvl + 1] + ' стоит ' + cost + ' 💰, у тебя ' + h.gold + '. Сходи в !поход');
			var ratio = h.hp / maxHp(h);
			h.gold -= cost;
			if (kind === 'weapon') h.weapon++; else h.armor++;
			if (h.hp > 0) h.hp = Math.max(1, Math.round(maxHp(h) * ratio));
			io.changed();
			io.log('info', '🛒 ' + h.name + ' купил: ' + names[lvl + 1]);
			io.reply(ctx, 'новинка — ' + names[lvl + 1] + '! ⚔ ' + atk(h) + ' 🛡 ' + heroes.def(h) + ' · ' + hpStr(h) + ' · 💰 ' + h.gold);
		};

		/* ---------------- 💎 донат-магазин */
		H.dshop = function (ctx) {
			if (!cfg.coinShop) return io.reply(ctx, 'донат-магазин выключен стримером');
			var h = heroOf(ctx);
			var menu = C.coinShop.map(function (it, i) { return (i + 1) + it.icon + it.price; }).join(' ');
			io.reply(ctx, '💎 Донат-магазин (кристаллы начисляются за донаты' +
				(cfg.donationCoins > 0 ? ', 1 единица = ' + cfg.donationCoins + ' 💎' : '') + '): ' + menu +
				'. Покупка: !дкупить N' + (h ? ' · у тебя ' + (h.coins || 0) + ' 💎' : ''));
		};

		H.dbuy = function (ctx, args) {
			if (!cfg.coinShop) return io.reply(ctx, 'донат-магазин выключен стримером');
			var e = ensureHero(ctx), h = e.hero;
			var n = Number(args[0]);
			var it = C.coinShop[n - 1];
			if (!it) return H.dshop(ctx);
			if ((h.coins || 0) < it.price) {
				return io.reply(ctx, it.icon + ' «' + it.name + '» стоит ' + it.price + ' 💎, у тебя ' + (h.coins || 0) +
					' 💎. Кристаллы начисляются за донаты автоматически.');
			}
			if (it.id === 'boss' && (S.boss || S.vote)) {
				return io.reply(ctx, 'босса звать некуда — сейчас ' + (S.boss ? 'уже идёт рейд' : 'голосование') + '. Попробуй позже');
			}
			h.coins -= it.price;
			var done;
			switch (it.id) {
				case 'heal':
					h.hp = maxHp(h);
					h.downUntil = 0;
					done = hpStr(h);
					break;
				case 'potion':
					h.potions += 1;
					done = 'в сумке зелий: ' + h.potions;
					break;
				case 'gold':
					h.gold += 300;
					done = '💰 ' + h.gold;
					break;
				case 'class': {
					var want = heroes.CLASS_BY_ALIAS[norm(args[1])];
					if (!want) {
						h.coins += it.price; // возврат — не потратили
						return io.reply(ctx, 'укажи класс: !дкупить 4 маг/лучник/жрец (воин — ' + C.classes.warrior.icon + ')');
					}
					h.cls = want;
					h.hp = Math.min(maxHp(h), Math.max(h.hp, 1));
					done = 'теперь ты ' + cls(h).icon + ' ' + cls(h).name;
					break;
				}
				case 'xpboost':
					h.xpBuffUntil = now() + 30 * 60000;
					h.xpBuffMul = 1.5;
					done = '+50% опыта на 30 минут';
					break;
				case 'gear': {
					var weaponFirst = rnd() < 0.5 || h.armor >= C.armors.length - 1;
					if (weaponFirst && h.weapon < C.weapons.length - 1) h.weapon++;
					else if (h.armor < C.armors.length - 1) h.armor++;
					else if (h.weapon < C.weapons.length - 1) h.weapon++;
					else {
						h.coins += it.price; // всё уже легендарное
						return io.reply(ctx, 'снаряжение уже максимального уровня, ' + it.icon + ' возвращены в счёт (' + h.coins + ' 💎)');
					}
					h.hp = Math.min(maxHp(h), Math.max(h.hp, 1));
					done = '⚔ ' + C.weapons[h.weapon] + ' · 🛡 ' + C.armors[h.armor];
					break;
				}
				case 'level':
					h.level += 1;
					h.hp = maxHp(h);
					h.downUntil = 0;
					io.log('level', '🎖 ' + h.name + ' купил ' + h.level + '-й уровень!');
					done = 'ур. ' + h.level;
					break;
				case 'boss':
					io.log('boss', '🐉 ' + h.name + ' призвал босса за донат-кристаллы');
					io.broadcast('🐉 ' + h.name + ' призвал рейд-босса силой донат-кристаллов!');
					env.bosses.spawnBoss(null, 'призван ' + h.name + ' (донат-магазин)');
					break;
			}
			io.changed();
			io.eventEmit('shop', '🛒 ' + it.icon + ' ' + h.name, '«' + it.name + '» за ' + it.price + ' 💎');
			io.reply(ctx, '🛒 ' + it.icon + ' «' + it.name + '» куплено: ' + (done || 'готово') + ' · осталось ' + h.coins + ' 💎');
		};

		return { H: H };
	}

	return { create: create };
}));
