/*
 * Chat RPG v2 — входная точка движка: словарь команд, вердикты для
 * 📢 диагностики связи, админ-команды (!рпг пауза/старт, !рейд) и донаты.
 */
(function (root, factory) {
	if (typeof module === 'object' && module.exports)
		module.exports = factory(require('./util.js'));
	else
		root.ChatRPGCommands = factory(root.ChatRPGUtil);
}(typeof self !== 'undefined' ? self : this, function (U) {
	'use strict';

	// синонимы команд чата: ключ → список написаний (одно имя = один обработчик)
	var ALIAS_TABLE = {
		hero: ['герой', 'hero', 'старт', 'start', 'join', 'играть'],
		cls: ['класс', 'class'],
		me: ['я', 'профиль', 'стат', 'статы', 'me', 'profile', 'stats', 'инфо', 'info'],
		quest: ['поход', 'квест', 'quest', 'adventure', 'приключение', 'q'],
		rest: ['отдых', 'rest', 'спать', 'привал'],
		potion: ['зелье', 'potion', 'хилка', 'pot'],
		shop: ['магазин', 'shop', 'лавка', 'store'],
		buy: ['купить', 'buy'],
		duel: ['дуэль', 'duel', 'вызов'],
		accept: ['принять', 'accept'],
		decline: ['отказ', 'decline', 'отказаться'],
		top: ['топ', 'top', 'лидеры', 'leaders'],
		achs: ['ачивки', 'ач', 'achievements'],
		hit: ['удар', 'атака', 'бей', 'бить', 'hit', 'attack', 'a'],
		skill: ['навык', 'скилл', 'skill', 'умение', 'ульт', 'ult'],
		boss: ['босс', 'boss'],
		help: ['rpg', 'рпг', 'помощь', 'команды', 'help', 'игра'],
		raid: ['рейд', 'raid'],
		event: ['событие', 'event'],
		link: ['привязать', 'link', 'связать'],
		unlink: ['отвязать', 'unlink', 'разъединить'],
		summon: ['зов', 'summon', 'зовём', 'ритуал'],
		dshop: ['донатмагазин', 'дмагазин', 'dshop', 'донат-магазин'],
		dbuy: ['дкупить', 'dbuy', 'купитьдонат'],
	};

	function create(env) {
		var cfg = env.cfg, now = env.now, S = env.S, io = env.io;
		var heroes = env.heroes, votes = env.votes, bosses = env.bosses, buffs = env.buffs;
		var norm = U.norm, dict = U.dict;
		var heroOf = heroes.heroOf, cdLeft = heroes.cdLeft, startCd = heroes.startCd;
		var findHeroByName = heroes.findHeroByName, creditCoins = heroes.creditCoins;
		var addXp = heroes.addXp;

		/* ---------------- словарь команд (на уровне модуля: его читает и фасад) */
		var ALIASES = ALIAS_TABLE;
		var CMD = dict();
		Object.keys(ALIASES).forEach(function (k) {
			ALIASES[k].forEach(function (a) { CMD[norm(a)] = k; });
		});

		var ADMIN_ROLES = ['owner', 'broadcaster', 'moderator', 'admin', 'streamer', 'editor'];

		function isAdmin(ctx) {
			var roles = (ctx.roles || []).map(norm);
			for (var i = 0; i < ADMIN_ROLES.length; i++) if (roles.indexOf(ADMIN_ROLES[i]) >= 0) return true;
			var list = String(cfg.admins || '').split(',').map(norm).filter(Boolean);
			return list.indexOf(norm(ctx.name)) >= 0;
		}

		/* ---------------- админ-команды */
		var H = {};

		H.raid = function (ctx, args) {
			if (!isAdmin(ctx)) return;
			var id = null, q = norm(args.join(' '));
			if (q) env.C.bosses.forEach(function (b) { if (norm(b.name).indexOf(q) >= 0 || b.id === q) id = b.id; });
			if (!bosses.spawnBoss(id, 'вызвал ' + ctx.name)) io.reply(ctx, 'босс уже на поле боя!');
		};

		// !рпг пауза | старт
		function adminRpg(ctx, args) {
			var a = norm(args[0]);
			if (!isAdmin(ctx) || !a) return false;
			if (/^(пауза|pause|стоп|stop)/.test(a)) {
				S.paused = true;
				io.changed();
				io.broadcast('⏸ Игра на паузе. Вернёмся скоро!');
				return true;
			}
			if (/^(старт|start|play|продолж)/.test(a)) {
				S.paused = false;
				var t = now();
				S.nextBossAt = Math.max(S.nextBossAt, t + 60000);
				S.nextEventAt = Math.max(S.nextEventAt, t + 60000);
				io.changed();
				io.broadcast('▶ Игра продолжается! Команды: !rpg');
				return true;
			}
			return false;
		}

		H.help = function (ctx) {
			var h = heroOf(ctx) || { cd: {}, cdw: {} };
			if (cdLeft(h, 'help', 60) > 0 && h.key) return;
			if (h.key) startCd(h, 'help');
			io.reply(ctx, 'Chat RPG: !герой [воин/маг/лучник/жрец] · !поход · !я · !отдых · !зелье · !магазин · ' +
				'!купить · !дуэль ник [ставка] · !топ · в рейде: !удар, !навык · в событиях: !1 !2 !3' +
				(cfg.viewerSummon ? ' · зови босса: !зов' : '') +
				(cfg.coinShop ? ' · донаты: !донатмагазин' : '') +
				(cfg.allowLink ? ' · один герой везде: !привязать' : ''));
		};

		/* ================================================= вход: сообщения */
		function onMessage(m) { // возвращает вердикт для 📢 диагностики связи
			if (!m || !m.text) return 'empty';
			var text = String(m.text).trim();
			var ctx = {
				service: m.service || 'Chat', userId: m.userId || '', name: String(m.name || 'Аноним').trim() || 'Аноним',
				roles: m.roles || [],
			};
			// сообщения самого бота (на всякий случай: они не начинаются с «!»)
			if (cfg.tag && text.indexOf(cfg.tag) === 0) return 'echo';

			// «1» / «2» / «3» без восклицательного знака во время голосования
			if (S.vote && !S.paused && cfg.voteWithoutPrefix && /^[1-9]$/.test(text)) {
				votes.castVote(ctx, +text);
				return 'vote';
			}
			if (text.charAt(0) !== '!') return 'plain';
			var parts = text.slice(1).trim().split(/\s+/);
			var name = norm(parts.shift());
			if (!name) return 'empty';

			if (/^[1-9]$/.test(name)) {
				if (!S.paused) votes.castVote(ctx, +name);
				return 'vote';
			}
			var cmd = CMD[name];
			if (!cmd) return 'not-cmd';
			if (cmd === 'help' && parts.length && adminRpg(ctx, parts)) return 'ok';
			if (S.paused) {
				if (cmd === 'help' && heroOf(ctx) && cdLeft(heroOf(ctx), 'paused', 60) <= 0) {
					startCd(heroOf(ctx), 'paused');
					io.reply(ctx, 'игра на паузе ⏸');
				}
				return 'paused';
			}
			try {
				env.handlers[cmd](ctx, parts);
			} catch (err) {
				if (env.out.error) env.out.error(err);
			}
			return 'ok';
		}

		/* ================================================= вход: донаты */
		function onDonation(d) {
			if (!d || S.paused) return;
			var amount = Number(d.amount);
			if (!(amount > 0)) return;
			var name = String(d.name || 'Аноним');
			var hero = findHeroByName(name);
			var coins = creditCoins(hero, name, amount);
			if (S.boss) {
				var dmg = Math.round(amount * cfg.donationDamage * buffs.buffMul('dmgMul'));
				if (dmg <= 0) return;
				var b = S.boss;
				io.broadcast('💸 Донат-удар от ' + name + ': −' + dmg + ' ❤ боссу «' + b.name + '»!' +
					(coins ? ' +' + coins + ' 💎' : ''));
				io.log('boss', '💸 ' + name + ': ' + dmg + ' урона донатом');
				bosses.bossDamage(hero ? hero.key : 'donor:' + norm(name), hero ? hero.name : name, dmg, 'донат');
				return;
			}
			if (cfg.bossOnDonation > 0 && amount >= cfg.bossOnDonation) {
				bosses.spawnBoss(null, 'призван донатом ' + name);
				return;
			}
			var buff = buffs.addBuff({ name: 'Щедрость мецената', goldMul: 1.25, minutes: cfg.donationBuffMinutes });
			if (hero) addXp(hero, Math.min(100, Math.round(amount / 5)));
			io.broadcast('💸 Спасибо, ' + name + '! «' + buff.name + '»: ' + buffs.buffDesc(buff) +
				' всем на ' + cfg.donationBuffMinutes + ' мин.' +
				(coins ? ' На счёт героя: +' + coins + ' 💎 (потратить: !донатмагазин)' : ''));
			io.log('buff', '💸 ' + name + ': «Щедрость мецената»');
			io.eventEmit('donation', '💸 ' + name, amount + ' на счёт героев чата' + (coins ? ' · +' + coins + ' 💎' : ''));
		}

		return { H: H, ALIASES: ALIAS_TABLE, CMD: CMD, isAdmin: isAdmin, adminRpg: adminRpg, onMessage: onMessage, onDonation: onDonation };
	}

	return { create: create, ALIASES: ALIAS_TABLE };
}));
