// Neue Versionen auf GitHub suchen und für den Austausch vorbereiten. Den Austausch selbst übernimmt server/starter.js.
// Installiert wird ausschließlich das neueste offizielle Release dieses Repositorys; das Fenster gibt nie Adresse oder
// Version vor. data/ und die Startskripte werden nie ersetzt. Einzelheiten: docs/plan-update.md
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { promisify } = require('util');
const { execFile } = require('child_process');

const REPOSITORY = 'evilglazze/digitale-planuebungsplatte';
const EXIT_UPDATE = 75;
const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000, MANUAL_INTERVAL_MS = 30 * 1000;
const MAX_ARCHIVE_BYTES = 300 * 1024 * 1024, MAX_UNPACKED_BYTES = 800 * 1024 * 1024, MAX_FILES = 10000;
const NEEDED = ['package.json', 'server/server.js', 'server/starter.js', 'server/update.js', 'public/index.html', 'public/start.html', 'node_modules/ws/package.json'];
const inflate = promisify(zlib.inflateRaw), run = promisify(execFile);

const failure = message => Object.assign(new Error(message), { code: 'UPDATE' });
function parseVersion(value) { const match = /^v?(\d{1,4})\.(\d{1,4})(?:\.(\d{1,4}))?$/i.exec(String(value || '').trim()); return match ? [Number(match[1]), Number(match[2]), Number(match[3] || 0)] : null; }
function compareVersions(a, b) { const x = parseVersion(a), y = parseVersion(b); if (!x || !y) return 0; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; }
const showVersion = value => { const parts = parseVersion(value); return parts ? parts.slice(0, parts[2] ? 3 : 2).join('.') : ''; };
// Bleiben immer, wie sie sind: eigene Daten und Startskripte (dort steht oft ein eigener Port, und Windows liest ein laufendes Skript zeilenweise nach)
const keepsOwn = file => /^data\//i.test(file) || /^start-[^/]*$/i.test(file) || /^\.(update|git)(\/|$)/i.test(file);

const CRC = Array.from({ length: 256 }, (_, n) => { for (let i = 0; i < 8; i++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(buffer) { let value = 0xFFFFFFFF; for (let i = 0; i < buffer.length; i++) value = CRC[(value ^ buffer[i]) & 255] ^ (value >>> 8); return (value ^ 0xFFFFFFFF) >>> 0; }

// ZIP mit Bordmitteln lesen. Alles Ungewöhnliche (verschlüsselt, Verknüpfungen, Pfade aus dem Ordner heraus) führt zum Abbruch.
function zipEntries(zip) {
  let end = zip.length - 22;
  while (end >= Math.max(0, zip.length - 65557) && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || end < zip.length - 65557) throw failure('Das Archiv ist unvollständig.');
  const count = zip.readUInt16LE(end + 10), entries = [], names = new Set();
  let at = zip.readUInt32LE(end + 16), total = 0;
  if (count > MAX_FILES) throw failure('Das Archiv hat einen unerwarteten Aufbau.');
  for (let i = 0; i < count; i++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw failure('Das Archiv ist beschädigt.');
    const flags = zip.readUInt16LE(at + 8), method = zip.readUInt16LE(at + 10), nameLength = zip.readUInt16LE(at + 28), mode = zip.readUInt32LE(at + 38) >>> 16;
    const entry = { method, crc: zip.readUInt32LE(at + 16), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24), offset: zip.readUInt32LE(at + 42), name: zip.toString('utf8', at + 46, at + 46 + nameLength), executable: !!(mode & 0o111) };
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (entry.name.endsWith('/')) continue;
    const parts = entry.name.split('/'), key = entry.name.toLowerCase();
    if (flags & 1 || ![0, 8].includes(method) || (mode & 0o170000) === 0o120000) throw failure('Das Archiv hat einen unerwarteten Aufbau.');
    if (/[\\:\0-\x1f]/.test(entry.name) || parts.some(part => !part || /^\.+$/.test(part) || /[. ]$/.test(part)) || names.has(key)) throw failure('Das Archiv enthält unzulässige Pfade.');
    names.add(key);
    total += entry.size;
    if (total > MAX_UNPACKED_BYTES) throw failure('Das Archiv ist zu groß.');
    entries.push(entry);
  }
  return entries;
}
async function zipContent(zip, entry) {
  if (entry.offset + 30 > zip.length || zip.readUInt32LE(entry.offset) !== 0x04034b50) throw failure('Das Archiv ist beschädigt.');
  const start = entry.offset + 30 + zip.readUInt16LE(entry.offset + 26) + zip.readUInt16LE(entry.offset + 28), raw = zip.subarray(start, start + entry.packed);
  let content;
  try { content = entry.method === 8 ? await inflate(raw, { maxOutputLength: Math.max(1, entry.size) }) : raw; } catch (_) { throw failure('Das Archiv ist beschädigt.'); }
  if (content.length !== entry.size || crc32(content) !== entry.crc) throw failure('Das Archiv ist beschädigt.');
  return content;
}

/*
 * root: Projektordner, blocked(req): Grund, warum gerade nicht aktualisiert werden darf (oder ''),
 * log(eintrag): Serverprotokoll, quit(code): beendet den Server für den Austausch
 */
function createUpdater({ root, blocked, log, quit }) {
  const enabled = process.env.PLAN_UPDATE !== '0';
  const source = (process.env.PLAN_UPDATE_QUELLE || 'https://api.github.com').replace(/\/$/, ''); // andere Quelle nur für tests/update.js
  const work = path.join(root, '.update'), settingsFile = path.join(root, 'data', 'update.json'), resultFile = path.join(work, 'ergebnis.json');
  const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; } };
  const installed = showVersion(read(path.join(root, 'package.json'), {}).version);
  const boot = crypto.randomBytes(6).toString('hex');
  let automatic = read(settingsFile, {}).automatic !== false;
  let releases = [], checkedAt = 0, triedAt = 0, checkError = '', checking = null;
  let phase = '', progress = 0, installError = '';

  // Warum es hier beim Hinweis bleibt; '' = Aktualisieren per Knopf ist möglich
  function manualReason() {
    if (process.env.PLAN_STARTER !== '1') return 'Der Server läuft ohne das Startprogramm. Bitte über das Startskript starten oder von Hand aktualisieren.';
    if (fs.existsSync(path.join(root, '.git'))) return 'Dieser Ordner wird mit Git verwaltet. Bitte dort aktualisieren.';
    return '';
  }
  const newer = () => releases.filter(release => compareVersions(release.version, installed) > 0);

  async function get(url, options = {}) {
    try { return await fetch(url, { ...options, headers: { 'User-Agent': 'Planuebungsplatte', ...options.headers } }); }
    catch (_) { throw failure('GitHub ist nicht erreichbar. Besteht eine Internetverbindung?'); }
  }
  async function search() {
    triedAt = Date.now();
    try {
      const response = await get(`${source}/repos/${REPOSITORY}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw failure([403, 429].includes(response.status) ? 'GitHub nimmt gerade keine weiteren Anfragen an. Bitte später erneut versuchen.' : `GitHub antwortet mit Fehler ${response.status}.`);
      const list = await response.json().catch(() => null);
      if (!Array.isArray(list)) throw failure('Die Antwort von GitHub ist nicht lesbar.');
      releases = list.filter(item => item && !item.draft && !item.prerelease && parseVersion(item.tag_name)).map(item => {
        const asset = (Array.isArray(item.assets) ? item.assets : []).find(file => /Planubungsplatte.*\.zip$/i.test(String(file?.name)));
        return { version: showVersion(item.tag_name), date: String(item.published_at || ''), notes: String(item.body || '').slice(0, 30000), page: /^https:\/\/github\.com\//.test(item.html_url) ? item.html_url : '',
          asset: asset && { url: String(asset.browser_download_url), size: Number(asset.size) || 0, sha256: (/^sha256:([0-9a-f]{64})$/i.exec(asset.digest) || [])[1]?.toLowerCase() || '' } };
      }).sort((a, b) => compareVersions(b.version, a.version));
      checkedAt = Date.now(); checkError = '';
    } catch (error) { checkError = error.code === 'UPDATE' ? error.message : 'Die Suche hat zu lange gedauert.'; }
  }
  const searchOnce = () => checking ||= search().finally(() => { checking = null; });

  async function download(asset, target) {
    if (!asset?.sha256 || !asset.size || asset.size > MAX_ARCHIVE_BYTES) throw failure('Zu diesem Release fehlt ein geeignetes Archiv mit Prüfsumme.');
    if (!asset.url.startsWith(process.env.PLAN_UPDATE_QUELLE ? source : `https://github.com/${REPOSITORY}/releases/download/`)) throw failure('Das Archiv liegt nicht im erwarteten Repository.');
    // Abbruch nur bei Stillstand: Eine langsame Leitung darf lange brauchen
    const stop = new AbortController(); let idle; const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(), 45000); };
    const hash = crypto.createHash('sha256'), file = await fs.promises.open(target, 'w'); let received = 0;
    try {
      alive();
      const response = await get(asset.url, { signal: stop.signal });
      if (!response.ok || !response.body) throw failure(`Das Archiv ließ sich nicht laden (Fehler ${response.status}).`);
      for await (const chunk of response.body) {
        alive(); received += chunk.length;
        if (received > asset.size) throw failure('Das geladene Archiv passt nicht zum Release.');
        hash.update(chunk); await file.writeFile(chunk); progress = Math.floor(received / asset.size * 100);
      }
    } catch (error) { throw error.code === 'UPDATE' || error.code === 'ENOSPC' ? error : failure('Der Download wurde unterbrochen. Bitte erneut versuchen.'); }
    finally { clearTimeout(idle); await file.close(); }
    if (received !== asset.size || hash.digest('hex') !== asset.sha256) throw failure('Das geladene Archiv ist beschädigt: Die Prüfsumme stimmt nicht.');
  }
  async function unpack(archive, target, version) {
    const zip = await fs.promises.readFile(archive), entries = zipEntries(zip).filter(entry => !keepsOwn(entry.name));
    if (NEEDED.some(name => !entries.some(entry => entry.name === name))) throw failure('Das Archiv ist unvollständig.');
    let done = 0;
    for (const entry of entries) {
      const file = path.join(target, ...entry.name.split('/'));
      if (!file.startsWith(target + path.sep)) throw failure('Das Archiv enthält unzulässige Pfade.');
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file, await zipContent(zip, entry), { mode: entry.executable ? 0o755 : 0o644 });
      progress = Math.floor(++done / entries.length * 100);
    }
    const info = read(path.join(target, 'package.json'), {});
    if (!parseVersion(info.version) || compareVersions(info.version, version) !== 0) throw failure(`Das Archiv enthält nicht die Version ${version}.`);
    const node = Number((/(\d+)/.exec(info.engines?.node || '') || [])[1] || 0);
    if (node > Number(process.versions.node.split('.')[0])) throw failure(`Version ${version} benötigt Node.js ${node} oder neuer.`);
    for (const entry of entries) if (/^server\/[^/]+\.js$/.test(entry.name)) await run(process.execPath, ['--check', path.join(target, ...entry.name.split('/'))]).catch(() => { throw failure('Das Archiv enthält fehlerhafte Programmdateien.'); });
    return entries.map(entry => entry.name);
  }
  async function prepare(req) {
    const release = newer()[0], target = path.join(work, 'neu'), archive = path.join(work, 'archiv.zip');
    try {
      phase = 'laden'; progress = 0;
      await fs.promises.rm(target, { recursive: true, force: true }); await fs.promises.mkdir(target, { recursive: true });
      for (const dir of ['', 'server', 'public', 'node_modules']) await fs.promises.access(path.join(root, dir), fs.constants.W_OK);
      const disk = await fs.promises.statfs(root).catch(() => null);
      if (disk && disk.bavail * disk.bsize < (release.asset?.size || 0) * 4) throw failure('Auf dem Server ist zu wenig Speicherplatz frei.');
      await download(release.asset, archive);
      phase = 'pruefen'; progress = 0;
      const files = await unpack(archive, target, release.version);
      await fs.promises.rm(archive, { force: true });
      // Während des Ladens kann ein Einsatz begonnen haben
      const reason = blocked(req);
      if (reason) throw failure(reason);
      await fs.promises.writeFile(path.join(work, 'auftrag.json'), JSON.stringify({ state: 'bereit', from: installed, to: release.version, files }));
      phase = 'neustart';
      log({ level: 'info', category: 'update', message: `Update von ${installed} auf ${release.version} wird eingespielt` });
      setTimeout(() => quit(EXIT_UPDATE), 1500); // Der Dialog soll „Neustart“ noch abholen können
    } catch (error) {
      installError = error.code === 'UPDATE' ? error.message : error.code === 'ENOSPC' ? 'Auf dem Server ist zu wenig Speicherplatz frei.' : ['EACCES', 'EPERM', 'EROFS'].includes(error.code) ? 'Der Server darf in seinem Programmordner nicht schreiben.' : `Unerwarteter Fehler: ${error.message}`;
      phase = '';
      log({ level: 'error', category: 'update', message: `Update auf ${release.version} abgebrochen: ${installError}` });
      await Promise.all([target, archive].map(item => fs.promises.rm(item, { recursive: true, force: true }))).catch(() => {});
    }
  }

  const status = req => !enabled ? { enabled } : { enabled, installed, automatic, checkedAt, checkError, searching: !!checking, phase, progress, installError, result: read(resultFile, null), manual: manualReason(), blocked: blocked(req), releases: newer().map(({ version, date, notes, page }) => ({ version, date, notes, page })) };
  return {
    version: () => ({ version: installed, boot }),
    // Liefert { status, body } oder null, wenn der Aufruf nicht hierher gehört. Die Berechtigung prüft server.js vorher.
    async handle(req, pathname, body) {
      const call = `${req.method} ${pathname}`;
      if (call === 'GET /api/update') return { status: 200, body: status(req) };
      if (!['POST /api/update/search', 'POST /api/update/install', 'PUT /api/update/settings'].includes(call)) return null;
      if (!enabled) return { status: 404, body: { error: 'Updates sind auf diesem Server abgeschaltet.' } };
      if (call === 'POST /api/update/search') { if (Date.now() - triedAt > MANUAL_INTERVAL_MS || checkError) await searchOnce(); return { status: 200, body: status(req) }; }
      if (call === 'PUT /api/update/settings') {
        if (typeof body?.automatic !== 'boolean') return { status: 400, body: { error: 'Ungültige Einstellung.' } };
        await fs.promises.writeFile(`${settingsFile}.tmp`, JSON.stringify({ formatVersion: 1, automatic: body.automatic }, null, 2) + os.EOL); await fs.promises.rename(`${settingsFile}.tmp`, settingsFile);
        automatic = body.automatic;
        return { status: 200, body: status(req) };
      }
      const reason = phase ? 'Ein Update läuft bereits.' : !newer().length ? 'Es ist keine neue Version bekannt.' : manualReason() || blocked(req);
      if (reason) return { status: 409, body: { error: reason } };
      installError = ''; await fs.promises.rm(resultFile, { force: true }); phase = 'laden'; progress = 0;
      prepare(req);
      return { status: 202, body: status(req) };
    },
    start() {
      if (!enabled) return;
      const search = () => { if (automatic && !phase && Date.now() - triedAt > CHECK_INTERVAL_MS) searchOnce(); };
      setTimeout(search, 3000).unref(); setInterval(search, 60 * 60 * 1000).unref();
    }
  };
}

module.exports = { createUpdater, compareVersions, zipEntries };
