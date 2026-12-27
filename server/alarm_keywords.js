// Eigene Alarmstichworte (data/alarm-keywords.json). Die mitgelieferte Liste steht nur in public/alarm_keywords.js:
// Ohne Datei antwortet der Server mit null, dann verwenden die Fenster ihre eingebaute Liste.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FORMAT_VERSION = 1;
const LIMITS = { categories: 40, levels: 60, quick: 20 };
// Gedankenstriche trennen im Einsatzstichwort die Stufe vom Text und sind im Kürzel deshalb nicht erlaubt.
const CODE = /^[\p{L}\p{N}][\p{L}\p{N} .:\/_+-]{0,19}$/u;
const keyOf = code => code.replace(/\s+/g, '').toUpperCase();

function invalid(message) { return Object.assign(new Error(message), { code: 'INVALID_ALARM_KEYWORDS' }); }
function text(value, max, label) {
  if (value == null) return '';
  if (typeof value !== 'string') throw invalid(`${label} ist ungültig.`);
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (clean.length > max) throw invalid(`${label} darf höchstens ${max} Zeichen lang sein.`);
  return clean;
}
function codeOf(value, label) {
  const clean = text(value, 20, label);
  if (!CODE.test(clean)) throw invalid(`${label} „${clean}“ ist ungültig: 1 bis 20 Zeichen, Buchstaben, Ziffern, Leerzeichen und . : / _ + -`);
  return clean;
}
function list(value, max, label) {
  if (!Array.isArray(value)) throw invalid(`${label} fehlen.`);
  if (value.length > max) throw invalid(`Höchstens ${max} ${label} sind möglich.`);
  if (value.some(item => !item || typeof item !== 'object' || Array.isArray(item))) throw invalid(`${label} sind ungültig.`);
  return value;
}

function validateAlarmKeywords(value) {
  if (!value || typeof value !== 'object' || value.formatVersion !== FORMAT_VERSION) throw invalid('Unbekanntes Format der Alarmstichworte.');
  const categoryKeys = new Set(), levelKeys = new Set();
  const unique = (keys, code, label) => { if (keys.has(keyOf(code))) throw invalid(`${label} „${code}“ gibt es schon.`); keys.add(keyOf(code)); return code; };
  const categories = list(value.categories, LIMITS.categories, 'Kategorien').map(category => ({
    code: unique(categoryKeys, codeOf(category.code, 'Kürzel der Kategorie'), 'Die Kategorie'),
    name: text(category.name, 60, 'Die Bezeichnung'),
    levels: list(category.levels, LIMITS.levels, 'Stufen').map(level => ({
      code: unique(levelKeys, codeOf(level.code, 'Kürzel der Stufe'), 'Die Stufe'),
      meaning: text(level.meaning, 80, 'Das vorgeschlagene Alarmstichwort')
    }))
  }));
  const quick = list(value.quick, LIMITS.quick, 'Schnellwahlen').map(item => {
    const code = codeOf(item.code, 'Stufe der Schnellwahl'), label = text(item.text, 80, 'Der Text der Schnellwahl'), hazard = text(item.hazard, 80, 'Das Gefahrensymbol');
    if (!levelKeys.has(keyOf(code))) throw invalid(`Die Stufe „${code}“ der Schnellwahl gibt es nicht.`);
    if (!label) throw invalid('Die Schnellwahl braucht einen Text.');
    if (hazard && !/^[A-Za-z0-9_-]+$/.test(hazard)) throw invalid('Das Gefahrensymbol der Schnellwahl ist ungültig.');
    return { code, text: label, hazard };
  });
  return { formatVersion: FORMAT_VERSION, categories, quick };
}

function createAlarmKeywordStore(dataDir) {
  const file = path.join(dataDir, 'alarm-keywords.json');
  let queue = Promise.resolve();
  const inOrder = task => { const run = queue.then(task); queue = run.catch(() => {}); return run; };
  return {
    // null = keine eigene Liste
    read() {
      let raw;
      try { raw = fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
      return validateAlarmKeywords(JSON.parse(raw));
    },
    write(value) {
      const valid = validateAlarmKeywords(value);
      return inOrder(async () => {
        await fs.promises.mkdir(dataDir, { recursive: true });
        const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        try {
          await fs.promises.writeFile(temp, JSON.stringify(valid, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
          await fs.promises.rename(temp, file);
        } catch (error) { await fs.promises.unlink(temp).catch(() => {}); throw error; }
        return valid;
      });
    },
    // Zurück zur mitgelieferten Liste
    reset() { return inOrder(() => fs.promises.unlink(file).catch(error => { if (error.code !== 'ENOENT') throw error; })); }
  };
}

module.exports = { createAlarmKeywordStore, validateAlarmKeywords };
