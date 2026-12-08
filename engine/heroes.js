/*
 * Chat RPG v2 — герои: ключи платформ, создание, статы, опыт/золото,
 * кулдауны, привязка аккаунтов (!привязать), команда !топ.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGHeroes = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	function create(env) {
		var C = env.C, cfg = env.cfg, now = env.now, rnd = env.rnd, S = env.S, io = env.io;
		var norm = U.norm, clamp = U.clamp, fmtSec = U.fmtSec, dict = U.dict, bar = U.bar;

		/* ---------------- классы по псевдонимам */
		var CLASS_BY_ALIAS = dict();
		C.classOrder.forEach(function (id) {
			C.classes[id].aliases.forEach(function (a) { CLASS_BY_ALIAS[norm(a)] = id; });
		});

		/* ---------------- статы */
		function cls(h) { return C.classes[h.cls] || C.classes.warrior; }
		function maxHp(h) { return cls(h).hp + 12 * (h.level - 1) + 10 * h.armor; }
		function atk(h) { return cls(h).atk + 2 * (h.level - 1) + 4 * h.weapon; }
		function def(h) { return cls(h).def + (h.level - 1) + 3 * h.armor; }
		function xpNeed(level) { return 20 + 30 * level; }
		function hpStr(h) { return '❤ ' + bar(Math.max(0, h.hp), maxHp(h)); }
		function levelNote(h, r) { return r.ups ? ' 🎉 Уровень ' + h.level + '!' : ''; }

		/* ---------------- ключи и привязки */
		function rawKeyOf(ctx) { return (ctx.service || 'Chat') + ':' + norm(ctx.userId || ctx.name); }
		function keyOf(ctx) {
			var k = rawKeyOf(ctx);
			// привязка: аккаунт другой платформы играет тем же героем
			return (S.links[k] && S.heroes[S.links[k]]) ? S.links[k] : k;
		}

		function newHero(ctx, clsId) {
			var h = {
				key: keyOf(ctx), name: ctx.name, service: ctx.service, cls: clsId,
				level: 1, xp: 0, hp: 0, gold: cfg.startGold, potions: 1, weapon: 0, armor: 0,
				kills: 0, quests: 0, duelsWon: 0, bossDamage: 0, bossKills: 0, coins: 0,
				created: now(), lastSeen: now(), downUntil: 0, cd: {}, cdw: {}, xpBuffUntil: 0, xpBuffMul: 1,
			};
			h.hp = maxHp(h);
			S.heroes[h.key] = h;
			io.changed();
			return h;
		}

		function heroOf(ctx) {
			var h = S.heroes[keyOf(ctx)];
			if (h) {
				h.lastSeen = now();
				// ник обновляется только со своего ключа: связанная платформа не переименовывает чужого героя
				if (ctx.name && h.name !== ctx.name && rawKeyOf(ctx) === h.key) h.name = ctx.name;
				checkRevive(h);
			}
			return h;
		}

		// герой есть — вернуть; нет — создать (воин по умолчанию) и вернуть пометку
		function ensureHero(ctx) {
			var h = heroOf(ctx);
			if (h) return { hero: claimPending(ctx, h), note: '' };
			h = newHero(ctx, 'warrior');
			io.log('hero', '🆕 ' + h.name + ' вступает в игру (' + cls(h).name + ')');
			return { hero: claimPending(ctx, h), note: ' (создан герой: ' + cls(h).icon + ' ' + cls(h).name + '; сменить — !класс маг/лучник/жрец)' };
		}

		/* ---------------- состояние героя */
		function isDown(h) { return h.hp <= 0; }
		function knockOut(h) {
			h.hp = 0;
			h.downUntil = now() + cfg.downTime * 1000;
		}
		function checkRevive(h) {
			if (h.hp <= 0 && h.downUntil && now() >= h.downUntil) {
				h.hp = Math.ceil(maxHp(h) * 0.3);
				h.downUntil = 0;
			}
		}

		/* ---------------- опыт и золото */
		function addXp(h, amount) {
			var mul = amount > 0 ? env.buffs.buffMul('xpMul') : 1;
			// личный бафф из донат-магазина («Мудрость наставника»)
			if (amount > 0 && h.xpBuffUntil > now()) mul *= h.xpBuffMul || 1;
			amount = Math.round(amount * mul);
			h.xp = Math.max(0, h.xp + amount);
			var ups = 0;
			while (h.xp >= xpNeed(h.level)) {
				h.xp -= xpNeed(h.level);
				h.level++;
				ups++;
			}
			if (ups) {
				h.hp = maxHp(h);
				h.downUntil = 0;
				io.log('level', '🎉 ' + h.name + ' достиг ' + h.level + '-го уровня!');
				io.eventEmit('level', '🎉 ' + h.name, 'Достиг ' + h.level + '-го уровня!');
				if (h.level % 5 === 0)
					io.live(h.name + ' — ' + h.level + ' уровень!', cls(h).icon + ' ' + cls(h).name + ' растёт в силе');
				env.progress.achCheck(h); // 🌟 Легенда чата и т.п.
			}
			return { amount: amount, ups: ups };
		}

		function addGold(h, amount) {
			if (amount > 0) amount = Math.round(amount * env.buffs.buffMul('goldMul'));
			var before = h.gold;
			h.gold = Math.max(0, h.gold + amount);
			if (h.gold !== before) env.progress.achCheck(h); // 🤑 Золотая гора
			return h.gold - before;
		}

		/* ---------------- кулдауны */
		// осталось секунд; 0 — можно
		function cdLeft(h, key, sec) {
			var t = h.cd[key] || 0;
			return Math.max(0, (t + sec * 1000 - now()) / 1000);
		}
		function startCd(h, key) { h.cd[key] = now(); }
		// предупреждать о кулдауне только один раз за период
		function warnOnce(h, key) {
			if (h.cdw[key] === h.cd[key]) return false;
			h.cdw[key] = h.cd[key];
			return true;
		}
		function downWarn(ctx, h) {
			if (h.cdw.down !== h.downUntil) {
				h.cdw.down = h.downUntil;
				io.reply(ctx, '💤 без сознания ещё ' + fmtSec((h.downUntil - now()) / 1000) + '. Поднимут !зелье или !отдых');
			}
		}

		/* ---------------- 💎 донат-кристаллы */
		function creditCoins(hero, name, amount) {
			var coins = Math.round(amount * cfg.donationCoins);
			if (!(coins > 0)) return 0;
			if (hero) {
				hero.coins = (hero.coins || 0) + coins;
				io.changed();
			} else {
				// донат от ника без героя — ждём его в чате
				S.pendingCoins[norm(name)] = (S.pendingCoins[norm(name)] || 0) + coins;
				io.changed();
			}
			return coins;
		}
		function claimPending(ctx, h) {
			var n = norm(ctx.name), p = S.pendingCoins[n];
			if (p > 0 && h) {
				delete S.pendingCoins[n];
				h.coins = (h.coins || 0) + p;
				io.changed();
			}
			return h;
		}
		function findHeroByName(name, preferService) {
			var n = norm(String(name || '').replace(/^@/, '')), best = null;
			if (!n) return null;
			for (var k in S.heroes) {
				var h = S.heroes[k];
				if (norm(h.name) === n) {
					if (h.service === preferService) return h;
					if (!best || h.lastSeen > best.lastSeen) best = h;
				}
			}
			return best;
		}

		function topHeroes(n) {
			var arr = [];
			for (var k in S.heroes) arr.push(S.heroes[k]);
			arr.sort(function (a, b) { return b.level - a.level || b.xp - a.xp || b.gold - a.gold; });
			return arr.slice(0, n);
		}

		/* ================================================= команды */
		var H = {};

		H.hero = function (ctx, args) {
			var want = CLASS_BY_ALIAS[norm(args[0])];
			var h = heroOf(ctx);
			if (h) {
				if (want && want !== h.cls) return H.cls(ctx, args);
				return H.me(ctx);
			}
			var id = want || pick(C.classOrder);
			h = newHero(ctx, id);
			var c = cls(h);
			io.log('hero', '🆕 ' + h.name + ' — новый герой: ' + c.icon + ' ' + c.name);
			io.eventEmit('hero', '🆕 ' + h.name, 'Новый герой: ' + c.icon + ' ' + c.name);
			if (!cfg.greetNewHero) return;
			io.reply(ctx, 'рождён герой ' + c.icon + ' ' + c.name + ' ' + h.name + '! ' + hpStr(h) + ', ⚔ ' + atk(h) +
				', навык — ' + c.skill.name + '. Дальше: !поход, !я, !магазин' +
				(want ? '' : ' (класс выпал случайно, сменить — !класс маг)'));
		};

		H.cls = function (ctx, args) {
			var want = CLASS_BY_ALIAS[norm(args[0])];
			var e = ensureHero(ctx), h = e.hero;
			if (!want) {
				io.reply(ctx, 'классы: ' + C.classOrder.map(function (id) {
					var c = C.classes[id];
					return c.icon + ' ' + c.aliases[0] + ' (' + c.skill.desc + ')';
				}).join(' · ') + '. Пример: !класс маг');
				return;
			}
			if (want === h.cls) {
				io.reply(ctx, 'ты уже ' + cls(h).name.toLowerCase() + e.note);
				return;
			}
			var price = h.level <= 2 ? 0 : 30;
			if (h.gold < price) {
				io.reply(ctx, 'смена класса стоит ' + price + ' 💰, у тебя ' + h.gold);
				return;
			}
			var ratio = h.hp / maxHp(h);
			h.gold -= price;
			h.cls = want;
			if (h.hp > 0) h.hp = Math.max(1, Math.round(maxHp(h) * ratio));
			io.changed();
			var c = cls(h);
			io.reply(ctx, 'теперь ты ' + c.icon + ' ' + c.name + '! Навык: ' + c.skill.name + ' — ' + c.skill.desc +
				(price ? ' (−' + price + ' 💰)' : ''));
		};

		H.me = function (ctx) {
			var e = ensureHero(ctx), h = e.hero, c = cls(h);
			var s = c.icon + ' ' + c.name + ', ур. ' + h.level + ' (⭐ ' + bar(h.xp, xpNeed(h.level)) + ') · ' +
				hpStr(h) + ' · ⚔ ' + atk(h) + ' 🛡 ' + def(h) + ' · 💰 ' + h.gold + ' · 🧪 ' + h.potions + ' · 💎 ' + (h.coins || 0) + ' · ' +
				C.weapons[h.weapon] + ' / ' + C.armors[h.armor];
			if (isDown(h)) s += ' · 💤 без сознания (' + fmtSec((h.downUntil - now()) / 1000) + ')';
			io.reply(ctx, s + e.note);
		};

		H.top = function (ctx) {
			var h = heroOf(ctx);
			if (h) {
				if (cdLeft(h, 'top', 30) > 0) return;
				startCd(h, 'top');
			}
			var list = topHeroes(5);
			if (!list.length) return io.reply(ctx, 'героев пока нет — стань первым: !герой');
			io.reply(ctx, '🏆 ' + list.map(function (x, i) {
				return (i + 1) + '. ' + x.name + ' ' + cls(x).icon + ' ур. ' + x.level;
			}).join(' · '));
		};

		/* ---------------- привязка героя к другой платформе */
		var CODE_ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
		function betterHero(a, b) {
			if (!a) return b;
			if (!b) return a;
			if (b.level !== a.level) return b.level > a.level ? b : a;
			if (b.xp !== a.xp) return b.xp > a.xp ? b : a;
			return b.gold > a.gold ? b : a;
		}

		H.link = function (ctx, args) {
			if (!cfg.allowLink) return io.reply(ctx, 'привязка героев выключена стримером');
			var raw = rawKeyOf(ctx);
			if (!args.length) {
				var already = !!(S.links[raw] && S.heroes[S.links[raw]]);
				var h = heroOf(ctx);
				if (!h) return io.reply(ctx, 'сначала создай героя: !герой');
				if (cdLeft(h, 'link', cfg.linkCooldown) > 0) {
					if (warnOnce(h, 'link')) io.reply(ctx, 'код привязки уже выдан — ищи его выше или подожди ' + fmtSec(cdLeft(h, 'link', cfg.linkCooldown)));
					return;
				}
				var code = '';
				for (var i = 0; i < 4; i++) code += CODE_ABC[rint(0, CODE_ABC.length - 1)];
				S.linkCodes[code] = { key: h.key, raw: raw, expires: now() + cfg.linkCodeTtl * 1000 };
				startCd(h, 'link');
				io.changed();
				return io.reply(ctx, (already ? 'этот аккаунт уже играет общим героем — код для ещё одной платформы: ' : 'код привязки: ') +
					code + ' — напиши !привязать ' + code +
					' в чате другой платформы (действует ' + fmtSec(cfg.linkCodeTtl) + ')');
			}
			var code = norm(args.join('')).toUpperCase();
			var c = S.linkCodes[code];
			if (!c || c.expires <= now() || !S.heroes[c.key]) {
				delete S.linkCodes[code];
				return io.reply(ctx, 'код не найден или истёк — сгенерируй новый: !привязать');
			}
			if (c.raw === raw) return io.reply(ctx, 'это код твоей же платформы — открой чат другой платформы и напиши код там');
			var mine = S.heroes[keyOf(ctx)];
			if (mine && mine.key === c.key) return io.reply(ctx, 'уже привязан ✓');
			var target = S.heroes[c.key];
			var winner = betterHero(target, mine);
			var loser = (winner === target) ? mine : target;
			if (loser) {
				winner.gold += loser.gold;
				winner.potions += loser.potions;
				winner.bossDamage = (winner.bossDamage || 0) + (loser.bossDamage || 0);
				winner.kills += loser.kills;
				winner.duelsWon += loser.duelsWon;
				delete S.heroes[loser.key];
				for (var lk in S.links) if (S.links[lk] === loser.key) S.links[lk] = winner.key;
			}
			S.links[raw] = winner.key;
			S.links[c.raw] = winner.key;
			delete S.linkCodes[code];
			io.changed();
			io.log('buff', '🔗 ' + ctx.name + ' связал платформы — герой «' + winner.name + '» теперь один');
			io.reply(ctx, '✅ Привязано! Теперь у тебя один герой «' + winner.name + '» (ур. ' + winner.level + ')' +
				(loser ? ' — золото и зелья перенесены' : '') + '. Отвязать: !отвязать');
		};

		H.unlink = function (ctx) {
			if (!cfg.allowLink) return io.reply(ctx, 'привязка героев выключена стримером');
			var raw = rawKeyOf(ctx);
			if (!S.links[raw]) return io.reply(ctx, 'этот аккаунт ни к чему не привязан');
			var heroName = (S.heroes[S.links[raw]] || {}).name || '';
			delete S.links[raw];
			io.changed();
			io.reply(ctx, 'привязка снята' + (heroName ? ' — герой «' + heroName + '» остался на других платформах. ' : '. ') +
				'Здесь можно создать своего: !герой');
		};

		/* ---------------- внутренняя случайность модуля */
		function rint(a, b) { return a + Math.floor(rnd() * (b - a + 1)); }
		function pick(arr) { return arr[Math.floor(rnd() * arr.length) % arr.length]; }

		return {
			H: H, cls: cls, maxHp: maxHp, atk: atk, def: def, xpNeed: xpNeed, hpStr: hpStr,
			levelNote: levelNote, rawKeyOf: rawKeyOf, keyOf: keyOf, newHero: newHero,
			heroOf: heroOf, ensureHero: ensureHero, isDown: isDown, knockOut: knockOut,
			checkRevive: checkRevive, addXp: addXp, addGold: addGold, cdLeft: cdLeft,
			startCd: startCd, warnOnce: warnOnce, downWarn: downWarn,
			creditCoins: creditCoins, claimPending: claimPending, findHeroByName: findHeroByName,
			topHeroes: topHeroes, CLASS_BY_ALIAS: CLASS_BY_ALIAS, pick: pick, rint: rint,
		};
	}

	return { create: create };
}));
