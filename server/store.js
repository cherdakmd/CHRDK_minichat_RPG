/*
 * Chat RPG — хранилище сервера.
 *
 * Сохранения: saves/heroes.json (пишется атомарно) + ежедневные копии
 * в saves/backups/ (последние 10). Настройки: saves/config.json.
 * Никаких зависимостей — только fs/path.
 */
'use strict';
var fs = require('fs');
var path = require('path');

var KEEP_BACKUPS = 10;

function createStore(dir) {
	var backupDir = path.join(dir, 'backups');
	fs.mkdirSync(backupDir, { recursive: true });

	var state = { lastBackupDay: null };

	function configPath() { return path.join(dir, 'config.json'); }
	function savePath() { return path.join(dir, 'heroes.json'); }

	function atomicWrite(p, data) {
		var tmp = p + '.tmp-' + process.pid;
		fs.writeFileSync(tmp, data);
		fs.renameSync(tmp, p);
	}

	function readConfig() {
		try { return JSON.parse(fs.readFileSync(configPath(), 'utf8')); } catch (e) { return null; }
	}

	function writeConfig(obj) {
		atomicWrite(configPath(), JSON.stringify(obj, null, 2) + '\n');
	}

	function readSave() {
		try { return fs.readFileSync(savePath(), 'utf8'); } catch (e) { return null; }
	}

	function pruneBackups() {
		var files = fs.readdirSync(backupDir)
			.filter(function (f) { return /^heroes-\d{4}-\d{2}-\d{2}\.json$/.test(f); })
			.sort()
			.reverse();
		files.slice(KEEP_BACKUPS).forEach(function (f) {
			try { fs.unlinkSync(path.join(backupDir, f)); } catch (e) { /* уже нет — ладно */ }
		});
	}

	function listBackups() {
		try {
			return fs.readdirSync(backupDir)
				.filter(function (f) { return /^heroes-\d{4}-\d{2}-\d{2}\.json$/.test(f); })
				.sort().reverse();
		} catch (e) { return []; }
	}

	function writeSave(json) {
		var day = new Date().toISOString().slice(0, 10);
		var cur = readSave();
		// первый запуск/сохранение нового дня — копируем вчерашний прогресс
		if (cur && state.lastBackupDay !== day) {
			atomicWrite(path.join(backupDir, 'heroes-' + day + '.json'), cur);
			pruneBackups();
			state.lastBackupDay = day;
		}
		atomicWrite(savePath(), typeof json === 'string' ? json : JSON.stringify(json, null, 2));
	}

	return {
		dir: dir,
		readConfig: readConfig,
		writeConfig: writeConfig,
		readSave: readSave,
		writeSave: writeSave,
		listBackups: listBackups,
	};
}

module.exports = createStore;
