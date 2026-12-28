// Startet den Server und tauscht ein vorbereitetes Update ein, sobald er sich dafür beendet hat (Rückgabewert 75).
// Das Vorbereiten (Herunterladen, Prüfen, Entpacken) übernimmt server/update.js bei laufendem Betrieb.
// Kommt die neue Version nicht hoch, stellt das Startprogramm die bisherige wieder her.
// Achtung: Nach einem Update läuft bis zum nächsten Start von Hand noch das alte Startprogramm. Das Zusammenspiel mit
// server/update.js (Umgebungsvariablen, Nachricht „bereit“, Rückgabewert, Aufbau von .update/) muss daher stabil bleiben.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const WORK = path.join(ROOT, '.update'), NEW = path.join(WORK, 'neu'), OLD = path.join(WORK, 'vorher'), OLD_DATA = path.join(WORK, 'daten-vorher');
const JOB = path.join(WORK, 'auftrag.json'), RESULT = path.join(WORK, 'ergebnis.json'), INSTALLED = path.join(WORK, 'dateien.json');
const EXIT_UPDATE = 75;
const START_LIMIT_MS = Number(process.env.PLAN_UPDATE_FRIST_MS) || 60000;

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
function write(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(`${file}.tmp`, JSON.stringify(value)); fs.renameSync(`${file}.tmp`, file); }
const clear = target => fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
const same = (a, b) => { try { return fs.statSync(a).size === fs.statSync(b).size && fs.readFileSync(a).equals(fs.readFileSync(b)); } catch (_) { return false; } };
// Virenscanner halten Dateien unter Windows manchmal kurz fest
async function retry(action) { for (let i = 0; ; i++) try { return action(); } catch (error) { if (i >= 9 || !['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error; await pause(300); } }
const copy = (from, to) => retry(() => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); fs.chmodSync(to, fs.statSync(from).mode); });
const dataFiles = dir => { try { return fs.readdirSync(dir).filter(name => name.endsWith('.json')); } catch (_) { return []; } };

let child = null, stopping = false;
function startServer(again) {
  const running = child = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { cwd: ROOT, env: { ...process.env, PLAN_STARTER: '1', ...(again ? { PLAN_NEUSTART: '1' } : {}) }, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
  const ended = new Promise(resolve => { running.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0))); running.once('error', error => { console.error(`Server konnte nicht gestartet werden: ${error.message}`); resolve(1); }); });
  const ready = new Promise(resolve => running.on('message', message => { if (message === 'bereit') resolve(true); }));
  return { ended, ready };
}
// Strg+C erreicht auch den Server selbst. Unter Windows beendete ihn ein weitergereichtes Signal ohne Speichern.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { stopping = true; if (process.platform !== 'win32') child?.kill(signal); });

async function swapIn(job) {
  // Vor der ersten Änderung festhalten, was ersetzt und was neu angelegt wird: Danach lässt sich jeder Abbruch zurückdrehen.
  job.changed = job.files.filter(file => !same(path.join(NEW, file), path.join(ROOT, file)));
  job.created = job.changed.filter(file => !fs.existsSync(path.join(ROOT, file)));
  // Entfernt wird nur, was ein früheres Update selbst angelegt hat und was es nicht mehr gibt
  job.removed = (read(INSTALLED)?.files || []).filter(file => !job.files.includes(file) && !job.files.some(other => other.toLowerCase() === file.toLowerCase()) && fs.existsSync(path.join(ROOT, file)));
  clear(OLD); clear(OLD_DATA);
  for (const file of [...job.changed.filter(name => !job.created.includes(name)), ...job.removed]) await copy(path.join(ROOT, file), path.join(OLD, file));
  // data/ gehört nicht zum Update. Die Sicherung greift nur, wenn eine nicht startende Version dort schon umgestellt hat.
  for (const name of dataFiles(path.join(ROOT, 'data'))) await copy(path.join(ROOT, 'data', name), path.join(OLD_DATA, name));
  job.state = 'tausch'; write(JOB, job);
  for (const file of job.changed) await copy(path.join(NEW, file), path.join(ROOT, file));
  for (const file of job.removed) await retry(() => fs.rmSync(path.join(ROOT, file), { force: true }));
}
async function swapBack(job, reason) {
  console.error(`Update auf ${job.to} fehlgeschlagen: ${reason} Die bisherige Version wird wiederhergestellt.`);
  for (const file of [...(job.changed || []).filter(name => !(job.created || []).includes(name)), ...(job.removed || [])]) if (fs.existsSync(path.join(OLD, file))) await copy(path.join(OLD, file), path.join(ROOT, file));
  for (const file of job.created || []) await retry(() => fs.rmSync(path.join(ROOT, file), { force: true }));
  for (const name of dataFiles(OLD_DATA)) if (!same(path.join(OLD_DATA, name), path.join(ROOT, 'data', name))) await copy(path.join(OLD_DATA, name), path.join(ROOT, 'data', name));
  finish(job, false, reason);
}
function finish(job, ok, reason = '') {
  write(RESULT, { ok, from: job.from, to: job.to, reason, at: Date.now() });
  if (ok) write(INSTALLED, { version: job.to, files: job.files });
  clear(JOB); // zuerst: Ohne Auftrag gilt der Vorgang als abgeschlossen
  try { [NEW, OLD, OLD_DATA].forEach(clear); } catch (error) { console.warn(`Zwischenablage des Updates konnte nicht geleert werden: ${error.message}`); }
}

async function main() {
  // Wurde der Rechner mitten im Tausch ausgeschaltet, zuerst den alten Stand wiederherstellen
  const open = read(JOB);
  if (open?.state === 'tausch') await swapBack(open, 'Der Vorgang wurde unterbrochen.');
  let server = startServer(false);
  for (;;) {
    const code = await server.ended, job = read(JOB);
    if (stopping || code !== EXIT_UPDATE || job?.state !== 'bereit') return code === EXIT_UPDATE ? 0 : code;
    console.log(`Update auf ${job.to} wird eingespielt ...`);
    try { await swapIn(job); } catch (error) { await swapBack(job, `Dateien ließen sich nicht austauschen (${error.message}).`); server = startServer(true); continue; }
    server = startServer(true);
    const outcome = await Promise.race([server.ready.then(() => 'bereit'), server.ended.then(() => 'beendet'), pause(START_LIMIT_MS).then(() => 'frist')]);
    if (outcome === 'bereit') { finish(job, true); console.log(`Update auf ${job.to} abgeschlossen.`); continue; }
    if (stopping) return 0; // von Hand beendet: Beim nächsten Start wird der alte Stand wiederhergestellt
    if (outcome === 'frist') { child.kill('SIGKILL'); await server.ended; }
    await swapBack(job, 'Die neue Version ist nicht gestartet.');
    server = startServer(true);
  }
}
main().then(code => process.exit(code), error => { console.error(`Startprogramm abgebrochen: ${error.message}`); child?.kill(); process.exit(1); });
