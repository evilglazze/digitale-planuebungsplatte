#!/usr/bin/env node
/*
 * Bringt eine ältere Installation der Digitalen Planübungsplatte (0.2 bis 0.17) auf die neueste Version von GitHub.
 * Ab 0.18 geht das in der Anwendung selbst (server/update.js, server/starter.js).
 *
 * Aufruf: node aktualisieren.js [Ordner der alten Version] [--ja]      (--ja: ohne Rückfragen)
 *
 * Nie überschrieben werden data/ und die Startskripte (start-*). Ersetzte Programmdateien und die JSON-Dateien direkt
 * in data/ liegen danach im Ordner „Sicherung-vor-<Version>“. Läuft die neue Version im Probestart nicht an, wird der
 * alte Stand wiederhergestellt; nach einem Abbruch mitten im Austausch beim nächsten Aufruf.
 * Kommt ohne weitere Dateien aus, weil alten Versionen server/update.js fehlt.
 */
'use strict';
const fs = require('fs');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const readline = require('readline');
const { spawn, spawnSync } = require('child_process');

const REPOSITORY = 'evilglazze/digitale-planuebungsplatte';
const SOURCE = (process.env.PLAN_UPDATE_QUELLE || 'https://api.github.com').replace(/\/$/, ''); // andere Quelle nur für die Prüfung
const START_LIMIT_MS = Number(process.env.PLAN_UPDATE_FRIST_MS) || 60000;
const NEEDED = ['package.json', 'server/server.js', 'server/starter.js', 'public/index.html', 'public/start.html', 'node_modules/ws/package.json'];
const DATA = ['organization.json', 'scenarios.json', 'tactical-symbol-types.json', 'vehicle-types.json'];
const yes = process.argv.includes('--ja'), given = process.argv.slice(2).find(value => !value.startsWith('--'));

const failure = message => Object.assign(new Error(message), { code: 'UPDATE' });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const say = (text = '') => console.log(text);
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
const clear = target => fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
const same = (a, b) => { try { return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch (_) { return false; } };
// Virenscanner halten Dateien unter Windows manchmal kurz fest
async function retry(action) { for (let i = 0; ; i++) try { return action(); } catch (error) { if (i >= 9 || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error; await pause(300); } }
const copy = (from, to) => retry(() => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); fs.chmodSync(to, fs.statSync(from).mode); });
const parseVersion = value => { const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/i.exec(String(value || '').trim()); return match && [Number(match[1]), Number(match[2]), Number(match[3] || 0)]; };
const compare = (a, b) => { const x = parseVersion(a), y = parseVersion(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const showVersion = value => { const parts = parseVersion(value); return parts.slice(0, parts[2] ? 3 : 2).join('.'); };
const keepsOwn = file => /^data\//i.test(file) || /^start-[^/]*$/i.test(file) || /^\.(update|git)(\/|$)/i.test(file);

let input = null; const lines = [], waiting = [];
function ask(question) {
  if (!input) {
    input = readline.createInterface({ input: process.stdin });
    input.on('line', line => waiting.length ? waiting.shift()(line) : lines.push(line));
    input.on('close', () => { input.closed = true; waiting.splice(0).forEach(resolve => resolve('')); });
  }
  process.stdout.write(question);
  return new Promise(resolve => lines.length ? resolve(lines.shift()) : input.closed ? resolve('') : waiting.push(resolve)).then(answer => answer.trim());
}
const confirmed = async question => yes || /^(j|ja)$/i.test(await ask(`${question} (j/n) `));

const isInstallation = dir => ['package.json', 'server/server.js', 'public/index.html', 'public/start.html'].every(file => fs.existsSync(path.join(dir, file)));
async function findRoot() {
  let root = given;
  if (!root) root = [process.cwd(), __dirname, path.dirname(__dirname)].find(isInstallation);
  if (!root && !yes) root = await ask('Ordner der alten Version (hineinziehen oder Pfad eingeben): ');
  root = path.resolve(String(root || '').trim().replace(/^(["'])(.*)\1$/, '$2') || '.');
  if (!isInstallation(root)) throw failure(`In „${root}“ liegt keine Digitale Planübungsplatte.`);
  if (fs.existsSync(path.join(root, '.git'))) throw failure('Dieser Ordner wird mit Git verwaltet. Bitte dort aktualisieren.');
  return root;
}

// Port aus dem Startskript: Antwortet dort noch eine Planübungsplatte, läuft der Server vermutlich noch
async function serverRunning(root) {
  let port = process.env.PORT || 8080;
  if (process.platform === 'win32') try { port = (/^\s*set\s+"?PORT=(\d+)/im.exec(fs.readFileSync(path.join(root, 'start-windows.cmd'), 'latin1')) || [])[1] || port; } catch (_) { /* kein Startskript */ }
  try { const response = await fetch(`http://127.0.0.1:${port}/start.html`, { signal: AbortSignal.timeout(3000) }); return response.ok && /Planübungsplatte/i.test(await response.text()) ? port : 0; } catch (_) { return 0; }
}

async function get(url, options = {}) {
  try { return await fetch(url, { ...options, headers: { 'User-Agent': 'Planuebungsplatte', ...options.headers } }); }
  catch (_) { throw failure('GitHub ist nicht erreichbar. Besteht eine Internetverbindung?'); }
}
async function newestRelease() {
  const response = await get(`${SOURCE}/repos/${REPOSITORY}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw failure([403, 429].includes(response.status) ? 'GitHub nimmt gerade keine weiteren Anfragen an. Bitte in einer Stunde erneut versuchen.' : `GitHub antwortet mit Fehler ${response.status}.`);
  const list = (await response.json()).filter(item => !item.draft && !item.prerelease && parseVersion(item.tag_name)).sort((a, b) => compare(b.tag_name, a.tag_name));
  const release = list[0], asset = release?.assets.find(file => /Planubungsplatte.*\.zip$/i.test(file.name)), sha256 = (/^sha256:([0-9a-f]{64})$/i.exec(asset?.digest) || [])[1]?.toLowerCase();
  if (!sha256) throw failure('Auf GitHub wurde kein geeignetes Archiv mit Prüfsumme gefunden.');
  if (!asset.browser_download_url.startsWith(process.env.PLAN_UPDATE_QUELLE ? SOURCE : `https://github.com/${REPOSITORY}/releases/download/`)) throw failure('Das Archiv liegt nicht im erwarteten Repository.');
  return { version: showVersion(release.tag_name), url: asset.browser_download_url, size: asset.size, sha256 };
}
async function download({ url, size, sha256 }) {
  // Abbruch nur bei Stillstand: Eine langsame Leitung darf lange brauchen
  const stop = new AbortController(), parts = []; let idle, received = 0, shown = -1;
  const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(), 45000); };
  try {
    alive();
    const response = await get(url, { signal: stop.signal });
    if (!response.ok) throw failure(`Das Archiv ließ sich nicht laden (Fehler ${response.status}).`);
    for await (const chunk of response.body) {
      alive(); parts.push(chunk); received += chunk.length;
      if (received > size) break;
      const percent = Math.floor(received / size * 10) * 10; if (percent !== shown) { shown = percent; process.stdout.write(`${percent} % `); }
    }
  } catch (error) { throw error.code === 'UPDATE' ? error : failure('Der Download wurde unterbrochen. Bitte erneut versuchen.'); }
  finally { clearTimeout(idle); say(); }
  const zip = Buffer.concat(parts);
  if (zip.length !== size || crypto.createHash('sha256').update(zip).digest('hex') !== sha256) throw failure('Das geladene Archiv ist beschädigt: Die Prüfsumme stimmt nicht.');
  return zip;
}

// Die Echtheit sichert die Prüfsumme; hier nur entpacken und keine Pfade aus dem Ordner heraus zulassen
function unpack(zip, target) {
  let end = zip.length - 22; while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw failure('Das Archiv ist unvollständig.');
  const files = [];
  for (let i = zip.readUInt16LE(end + 10), at = zip.readUInt32LE(end + 16); i > 0; i--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw failure('Das Archiv ist beschädigt.');
    const method = zip.readUInt16LE(at + 10), packed = zip.readUInt32LE(at + 20), length = zip.readUInt16LE(at + 28), mode = zip.readUInt32LE(at + 38) >>> 16, offset = zip.readUInt32LE(at + 42), name = zip.toString('utf8', at + 46, at + 46 + length);
    at += 46 + length + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue;
    if (/[\\:\0-\x1f]/.test(name) || name.split('/').some(part => !part || /^\.+$/.test(part)) || ![0, 8].includes(method)) throw failure('Das Archiv hat einen unerwarteten Aufbau.');
    const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28), raw = zip.subarray(start, start + packed), file = path.join(target, ...name.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, method === 8 ? zlib.inflateRawSync(raw) : raw, { mode: mode & 0o111 ? 0o755 : 0o644 });
    files.push(name);
  }
  if (NEEDED.some(name => !files.includes(name))) throw failure('Das Archiv ist unvollständig.');
  return files;
}

const freePort = () => new Promise((resolve, reject) => { const probe = net.createServer(); probe.on('error', reject); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
// Neue Version kurz auf einem freien Port starten. Sie meldet „bereit“ und beendet sich, sobald die Verbindung zu diesem Skript endet.
async function trial(root) {
  const env = { ...process.env, PORT: String(await freePort()), PLAN_STARTER: '1', PLAN_NEUSTART: '1', PLAN_UPDATE: '0' };
  const server = spawn(process.execPath, [path.join(root, 'server', 'server.js')], { cwd: root, env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  let errors = ''; server.stderr.on('data', data => { errors = (errors + data).slice(-2000); });
  const ended = new Promise(resolve => { server.once('exit', () => resolve('beendet')); server.once('error', () => resolve('beendet')); });
  const outcome = await Promise.race([new Promise(resolve => server.on('message', message => message === 'bereit' && resolve('bereit'))), ended, pause(START_LIMIT_MS).then(() => 'frist')]);
  if (outcome !== 'beendet') { if (server.connected) server.disconnect(); if (await Promise.race([ended, pause(8000)]) !== 'beendet') { server.kill('SIGKILL'); await ended; } }
  return { ok: outcome === 'bereit', errors: errors.trim() };
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 20) throw failure(`Node.js ist zu alt (${process.version}). Benötigt wird Version 20 oder neuer.`);
  say('Digitale Planübungsplatte: ältere Version aktualisieren\n');
  const root = await findRoot();
  // Gleicher Aufbau wie in server/starter.js, damit auch die neue Version einen unterbrochenen Austausch zurückdrehen kann
  const work = path.join(root, '.update'), next = path.join(work, 'neu'), old = path.join(work, 'vorher'), oldData = path.join(work, 'daten-vorher'), jobFile = path.join(work, 'auftrag.json'), dataDir = path.join(root, 'data');
  const writeJob = job => { fs.writeFileSync(`${jobFile}.tmp`, JSON.stringify(job)); fs.renameSync(`${jobFile}.tmp`, jobFile); };
  async function swapBack(job) {
    for (const file of job.changed.filter(name => !job.created.includes(name))) if (fs.existsSync(path.join(old, file))) await copy(path.join(old, file), path.join(root, file));
    for (const file of job.created) await retry(() => fs.rmSync(path.join(root, file), { force: true }));
    for (const name of fs.existsSync(oldData) ? fs.readdirSync(oldData) : []) if (!same(path.join(oldData, name), path.join(dataDir, name))) await copy(path.join(oldData, name), path.join(dataDir, name));
    clear(jobFile); [next, old, oldData].forEach(clear);
  }

  // Schon das Zurückdrehen ändert Dateien, daher zuerst: Läuft der Server noch?
  const port = await serverRunning(root);
  if (port) {
    say(`Auf Port ${port} läuft gerade eine Planübungsplatte. Bitte zuerst den Server dieses Ordners beenden (Strg+C in seinem Fenster).`);
    if (yes || !await confirmed('Gehört sie zu einem anderen Ordner, und der Server dieses Ordners ist beendet?')) throw failure('Abgebrochen, es wurde nichts geändert.');
  }
  const open = read(jobFile);
  if (open?.state === 'tausch') { say('Ein früherer Vorgang wurde unterbrochen. Der alte Stand wird wiederhergestellt ...'); await swapBack({ changed: [], created: [], ...open }); }

  // Vor 0.18 stand in package.json immer 0.1.0, daher zählt dort nur „älter als 0.18“
  const installed = read(path.join(root, 'package.json'))?.version, legacy = !fs.existsSync(path.join(root, 'server', 'starter.js'));
  const from = legacy || !parseVersion(installed) ? 'älter als 0.18' : showVersion(installed), release = await newestRelease();
  say(`Ordner:      ${root}\nInstalliert: ${from}\nVerfügbar:   ${release.version}\n`);
  if (!legacy && parseVersion(installed) && compare(installed, release.version) >= 0) return say('Diese Installation ist schon auf dem neuesten Stand.');
  say('Unverändert bleiben data/ (Szenarien, Bilder, Debriefings, Stammdaten) und die Startskripte.');
  say('Eigene Änderungen an Programmdateien werden ersetzt; die bisherigen Dateien werden gesichert.\n');
  if (!await confirmed('Ist der Server beendet, und soll jetzt aktualisiert werden?')) throw failure('Abgebrochen, es wurde nichts geändert.');

  const disk = fs.statfsSync(root);
  if (disk.bavail * disk.bsize < release.size * 4) throw failure('Es ist zu wenig Speicherplatz frei.');
  process.stdout.write('\nLaden ... ');
  const zip = await download(release);
  say('Prüfen und entpacken ...');
  [next, old, oldData].forEach(clear); fs.mkdirSync(next, { recursive: true });
  const job = { state: 'tausch', from, to: release.version };
  try {
    const all = unpack(zip, next), info = read(path.join(next, 'package.json')), node = Number((/\d+/.exec(info?.engines?.node || '') || [])[0] || 0);
    if (!parseVersion(info?.version) || compare(info.version, release.version)) throw failure(`Das Archiv enthält nicht die Version ${release.version}.`);
    if (node > Number(process.versions.node.split('.')[0])) throw failure(`Version ${release.version} benötigt Node.js ${node} oder neuer.`);
    for (const file of all) if (/^server\/[^/]+\.js$/.test(file) && spawnSync(process.execPath, ['--check', path.join(next, file)]).status !== 0) throw failure('Das Archiv enthält fehlerhafte Programmdateien.');
    job.files = all.filter(file => !keepsOwn(file));
    // Vor der ersten Änderung festhalten, was ersetzt und was neu angelegt wird: Danach lässt sich jeder Abbruch zurückdrehen
    const changed = job.files.filter(file => !same(path.join(next, file), path.join(root, file)));
    // Ein ganz fehlender Katalog (Version 0.2 kennt taktische Zeichen noch nicht als Datei) wird ergänzt, vorhandene nie
    const missing = DATA.map(name => `data/${name}`).filter(file => all.includes(file) && !fs.existsSync(path.join(root, file)));
    job.changed = [...changed, ...missing]; job.created = job.changed.filter(file => !fs.existsSync(path.join(root, file)));
    for (const file of job.changed.filter(name => !job.created.includes(name))) await copy(path.join(root, file), path.join(old, file));
    for (const name of fs.existsSync(dataDir) ? fs.readdirSync(dataDir).filter(file => file.endsWith('.json')) : []) await copy(path.join(dataDir, name), path.join(oldData, name));
  } catch (error) { [next, old, oldData].forEach(clear); throw error; }

  say('Dateien austauschen ... (bitte nicht unterbrechen)');
  const hold = () => say('Bitte warten, der Austausch läuft noch.');
  process.on('SIGINT', hold);
  try {
    writeJob(job);
    for (const file of job.changed) await copy(path.join(next, file), path.join(root, file));
    say('Probestart der neuen Version ...');
    const result = await trial(root);
    if (!result.ok) throw failure(`Die neue Version ist nicht gestartet.${result.errors ? `\n${result.errors}\n` : ''}`);
  } catch (error) {
    say('Fehlgeschlagen, der alte Stand wird wiederhergestellt ...');
    await swapBack(job);
    throw failure(`${error.code === 'UPDATE' ? error.message : `Dateien ließen sich nicht austauschen (${error.message}).`}\nDie bisherige Version ist wiederhergestellt.`);
  }

  let backup = path.join(root, `Sicherung-vor-${release.version}`);
  for (let i = 2; fs.existsSync(backup); i++) backup = path.join(root, `Sicherung-vor-${release.version}-${i}`);
  fs.mkdirSync(old, { recursive: true });
  // Ab hier gilt die neue Version: Der Auftrag muss weg sein, bevor die Sicherung ihren Platz wechselt
  clear(jobFile);
  let kept = backup;
  try { if (fs.existsSync(oldData)) await retry(() => fs.renameSync(oldData, path.join(old, 'data'))); await retry(() => fs.renameSync(old, backup)); } catch (_) { kept = old; }
  fs.writeFileSync(path.join(work, 'dateien.json'), JSON.stringify({ version: release.version, files: job.files }));
  try { clear(next); } catch (_) { /* stört nicht, das nächste Update räumt auf */ }
  process.off('SIGINT', hold);

  say(`\nFertig: Installiert ist jetzt Version ${release.version}.\nSicherung der ersetzten Dateien: ${kept}\n(kann gelöscht werden, sobald alles läuft)`);
  say('\nDen Server wie gewohnt über das Startskript starten und alle Browserfenster neu laden (Strg+F5).');
  let linux = ''; try { linux = fs.readFileSync(path.join(root, 'start-linux.sh'), 'utf8'); } catch (_) { /* fehlt */ }
  if (process.platform === 'linux' && /node server\/server\.js/.test(linux)) say('\nHinweis: Ihr start-linux.sh blieb unverändert und startet den Server direkt. Damit künftige Updates per Knopf\nin der Anwendung möglich sind, dort in der letzten Zeile „server/server.js“ durch „server/starter.js“ ersetzen.');
}

main().then(() => 0, error => { console.error(`\n${error.code === 'UPDATE' ? error.message : ['EACCES', 'EPERM', 'EROFS'].includes(error.code) ? `Keine Schreibrechte: ${error.path || error.message}` : `Unerwarteter Fehler: ${error.stack}`}`); return 1; }).then(code => { process.exit(code); });
