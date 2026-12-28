#!/usr/bin/env node
/*
 * Automatische Prüfung der Update-Funktion – Digitale Planübungsplatte
 *
 * Aufruf: npm run test:update (oder: node tests/update.js)
 * Spielt Updates gegen einen nachgebauten GitHub-Dienst durch: Erfolg, beschädigte und unzulässige Archive, nicht
 * startende neue Version, Unterbrechung beim Austausch, Sperren während einer Übung. Alles läuft in temporären Kopien,
 * das Projekt und sein Ordner data/ bleiben unberührt. Internetzugang ist nicht nötig.
 * Exit-Code 1, sobald eine Prüfung fehlschlägt.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocket } = require('ws');
const { zipEntries, compareVersions } = require('../server/update');

const PROJEKT = path.resolve(__dirname, '..');
const REPO = 'evilglazze/digitale-planuebungsplatte';
const pause = ms => new Promise(r => setTimeout(r, ms));
const ergebnisse = [];
function pruefung(id, titel, bestanden, detail) {
  ergebnisse.push(!!bestanden);
  console.log(`${bestanden ? '\x1b[32mOK    ' : '\x1b[31mFEHLER'}\x1b[0m ${id.padEnd(5)} ${titel}${bestanden ? '' : `\n         → ${JSON.stringify(detail)?.slice(0, 900)}`}`);
}
const freierPort = () => new Promise((ok, no) => { const s = net.createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/* ------------------------------------------------ Archive bauen */
function crc(buffer) { let c = ~0; for (const b of buffer) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; }
function zip(dateien) {
  const teile = [], verzeichnis = []; let ort = 0;
  for (const [name, inhalt, modus = 0o100644] of dateien) {
    const n = Buffer.from(name), roh = Buffer.from(inhalt), daten = zlib.deflateRawSync(roh, { level: 1 }), kopf = Buffer.alloc(30), eintrag = Buffer.alloc(46), summe = crc(roh);
    kopf.writeUInt32LE(0x04034b50, 0); kopf.writeUInt16LE(20, 4); kopf.writeUInt16LE(0x800, 6); kopf.writeUInt16LE(8, 8); kopf.writeUInt32LE(summe, 14); kopf.writeUInt32LE(daten.length, 18); kopf.writeUInt32LE(roh.length, 22); kopf.writeUInt16LE(n.length, 26);
    eintrag.writeUInt32LE(0x02014b50, 0); eintrag.writeUInt16LE(0x314, 4); eintrag.writeUInt16LE(20, 6); eintrag.writeUInt16LE(0x800, 8); eintrag.writeUInt16LE(8, 10); eintrag.writeUInt32LE(summe, 16); eintrag.writeUInt32LE(daten.length, 20); eintrag.writeUInt32LE(roh.length, 24); eintrag.writeUInt16LE(n.length, 28); eintrag.writeUInt32LE((modus << 16) >>> 0, 38); eintrag.writeUInt32LE(ort, 42);
    teile.push(kopf, n, daten); verzeichnis.push(eintrag, n); ort += 30 + n.length + daten.length;
  }
  const liste = Buffer.concat(verzeichnis), ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0); ende.writeUInt16LE(dateien.length, 8); ende.writeUInt16LE(dateien.length, 10); ende.writeUInt32LE(liste.length, 12); ende.writeUInt32LE(ort, 16);
  return Buffer.concat([...teile, liste, ende]);
}
function alleDateien(ordner, vorn = '') { return fs.readdirSync(path.join(ordner, vorn), { withFileTypes: true }).flatMap(e => e.isDirectory() ? alleDateien(ordner, vorn + e.name + '/') : [vorn + e.name]); }
const grundbestand = ['server', 'public', 'node_modules'].flatMap(d => alleDateien(path.join(PROJEKT, d), '').map(f => `${d}/${f}`)).filter(f => !/\.(pdf|svg)$/.test(f));
// aenderungen: Datei -> neuer Inhalt oder null (fehlt im Archiv)
function archiv(version, aenderungen = {}) {
  const inhalt = new Map(grundbestand.map(f => [f, fs.readFileSync(path.join(PROJEKT, f))]));
  inhalt.set('package.json', JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(PROJEKT, 'package.json'))), version }));
  for (const f of ['start-linux.sh', 'start-windows.cmd']) inhalt.set(f, 'aus dem neuen Archiv');
  inhalt.set('data/organization.json', '{"aus":"dem Archiv"}');
  for (const [f, wert] of Object.entries(aenderungen)) if (wert === null) inhalt.delete(f); else inhalt.set(f, wert);
  return zip([...inhalt]);
}

/* ------------------------------------------------ GitHub nachgebaut */
async function github() {
  const dienst = { releases: [], archive: {}, abfragen: 0, kuerzen: 0, fehler: 0, langsam: 0 };
  const server = http.createServer(async (req, res) => {
    if (req.url.startsWith(`/repos/${REPO}/releases`)) { dienst.abfragen++; if (dienst.fehler) { res.writeHead(dienst.fehler); return res.end('{}'); } res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(dienst.releases)); }
    const daten = dienst.archive[req.url]; if (!daten) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Length': daten.length });
    if (dienst.kuerzen) { res.write(daten.subarray(0, dienst.kuerzen)); await pause(100); return res.destroy(); }
    if (dienst.langsam) await pause(dienst.langsam);
    res.end(daten);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  dienst.basis = `http://127.0.0.1:${server.address().port}`; dienst.ende = () => server.close();
  dienst.release = (tag, daten, mehr = {}) => {
    const pfad = `/archiv/${tag}.zip`; dienst.archive[pfad] = daten;
    return { tag_name: tag, draft: false, prerelease: false, published_at: '2026-12-30T10:00:00Z', html_url: `https://github.com/${REPO}/releases/tag/${tag}`, body: `### Neu\n- **${tag}** ist da`, assets: [{ name: `Digitale.Planubungsplatte.${tag}.zip`, size: daten.length, digest: `sha256:${crypto.createHash('sha256').update(daten).digest('hex')}`, browser_download_url: dienst.basis + pfad }], ...mehr };
  };
  return dienst;
}

/* ------------------------------------------------ Installation in temporärer Kopie */
class Installation {
  constructor(quelle) {
    this.quelle = quelle; this.ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-update-'));
    for (const f of [...grundbestand, 'package.json']) { fs.mkdirSync(path.dirname(this.pfad(f)), { recursive: true }); fs.copyFileSync(path.join(PROJEKT, f), this.pfad(f)); }
    const paket = JSON.parse(this.lies('package.json')); fs.writeFileSync(this.pfad('package.json'), JSON.stringify({ ...paket, version: '0.18.0' }));
    for (const f of ['start-linux.sh', 'start-windows.cmd']) fs.writeFileSync(this.pfad(f), 'eigenes Skript mit eigenem Port');
    fs.mkdirSync(this.pfad('data'));
    for (const f of ['vehicle-types.json', 'tactical-symbol-types.json', 'organization.json', 'scenarios.json']) fs.copyFileSync(path.join(PROJEKT, 'data', f), this.pfad('data', f));
    // Kein Browserfenster beim Start; der Aufruf wird vermerkt
    fs.writeFileSync(this.pfad('kein-browser.js'), "const cp=require('child_process'),o=cp.spawn;cp.spawn=function(c,...a){if(['xdg-open','open','cmd'].includes(c)){require('fs').appendFileSync(require('path').join(__dirname,'browser.txt'),'x');const e=new(require('events').EventEmitter)();e.unref=()=>{};return e;}return o.call(this,c,...a)};");
  }
  pfad(...teile) { return path.join(this.ordner, ...teile); }
  lies(datei) { try { return fs.readFileSync(this.pfad(datei), 'utf8'); } catch (_) { return null; } }
  async starten(datei = 'server/starter.js', env = {}) {
    this.port ||= await freierPort(); this.basis = `http://127.0.0.1:${this.port}`; this.ausgabe = '';
    this.proc = spawn(process.execPath, [this.pfad(datei)], { cwd: this.ordner, env: { ...process.env, NODE_OPTIONS: `--require ${this.pfad('kein-browser.js')}`, PORT: String(this.port), PLAN_LOKAL_VERTRAUEN: '0', PLAN_UPDATE_QUELLE: this.quelle, PLAN_UPDATE_FRIST_MS: '4000', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const strom of [this.proc.stdout, this.proc.stderr]) strom.on('data', d => { this.ausgabe += d; });
    this.beendet = new Promise(ok => this.proc.once('exit', ok));
    await this.erreichbar();
    if (!this.token) ({ sessionCode: this.code, trainerToken: this.token } = await (await fetch(this.basis + '/api/sessions', { method: 'POST' })).json());
  }
  version() { return fetch(this.basis + '/api/version', { signal: AbortSignal.timeout(2000) }).then(r => r.json(), () => null); }
  async erreichbar(ms = 15000) { for (const ende = Date.now() + ms; Date.now() < ende; await pause(60)) { const v = await this.version(); if (v) return v; } throw new Error('Server nicht erreichbar: ' + this.ausgabe.slice(-600)); }
  async ruf(methode = 'GET', pfad = '', body, kopf = { 'X-Uebungsleitung-Token': this.token, 'X-Plan-Update': '1' }) {
    const r = await fetch(this.basis + '/api/update' + pfad, { method: methode, headers: { ...kopf, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    return { ...(await r.json().catch(() => ({}))), code: r.status };
  }
  // Stößt das Update an und wartet auf das Ende: Neustart oder Abbruch
  async aktualisieren(nebenbei) {
    this.ausgabe = ''; const vorher = await this.version(), antwort = await this.ruf('POST', '/install'); if (antwort.code !== 202) return antwort;
    if (nebenbei) await nebenbei();
    for (const ende = Date.now() + 30000; Date.now() < ende; await pause(100)) {
      if (/Update auf \S+ wird eingespielt/.test(this.ausgabe)) { while (Date.now() < ende && !/abgeschlossen|wird wiederhergestellt/.test(this.ausgabe)) await pause(60); await pause(150); const v = await this.erreichbar(); if (v.boot !== vorher.boot) return this.ruf(); continue; }
      const stand = await this.ruf().catch(() => null); if (stand && !stand.phase) return stand;
    }
    throw new Error('Update ohne Ergebnis: ' + this.ausgabe.slice(-600));
  }
  verbinden(rolle, name, token, code = this.code) {
    return new Promise((ok, no) => {
      const ws = new WebSocket(`${this.basis.replace('http', 'ws')}/ws`); ws.on('error', no);
      ws.on('open', () => ws.send(JSON.stringify({ kind: 'JOIN', sessionCode: code, role: rolle, senderId: name, username: rolle === 'student' ? name : '', trainerToken: token })));
      ws.on('message', roh => { const m = JSON.parse(roh); if (m.kind === 'JOIN_ACK') ok({ ws, ack: m, sende: (type, payload) => ws.send(JSON.stringify({ kind: 'SYNC', sessionCode: code, packet: { senderId: name, senderRole: rolle, type, payload, messageId: crypto.randomUUID(), ts: Date.now() } })), zu: () => new Promise(f => { ws.once('close', () => setTimeout(f, 100)); ws.close(); }) }); });
    });
  }
  daten() { return Object.fromEntries(alleDateien(this.pfad('data')).filter(f => !/^(sessions|logs)\//.test(f) && f !== 'update.json').map(f => [f, crypto.createHash('sha1').update(fs.readFileSync(this.pfad('data', f))).digest('hex')])); }
  async stoppen() { if (this.proc.exitCode === null && !this.proc.signalCode) this.proc.kill('SIGTERM'); await this.beendet; }
  async aufraeumen() { try { await this.stoppen(); } finally { fs.rmSync(this.ordner, { recursive: true, force: true }); } }
}
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* ------------------------------------------------ Prüfungen */
function grundlagen() {
  pruefung('A-01', 'Versionen werden nach Zahlen verglichen, V0.16 und v0.16 gelten gleich', compareVersions('v0.18', '0.9') > 0 && compareVersions('V0.16', '0.16.0') === 0 && compareVersions('0.18.1', '0.18') > 0 && compareVersions('v1.0', '0.99') > 0 && compareVersions('neu', '0.1') === 0);
  const abgelehnt = (dateien, wandel = z => z) => { try { zipEntries(wandel(zip(dateien))); return false; } catch (e) { return e.code === 'UPDATE'; } };
  const faelle = { hoch: [['../boese.js', 'x']], absolut: [['/etc/boese', 'x']], laufwerk: [['C:/boese', 'x']], rueckstrich: [['a\\..\\b', 'x']], punkt: [['server/../../b', 'x']], verknuepfung: [['public/link', '/etc/passwd', 0o120777]], doppelt: [['public/a.js', 'x'], ['public/A.js', 'y']], windowsname: [['public/a.js.', 'x']] };
  const offen = Object.keys(faelle).filter(name => !abgelehnt(faelle[name]));
  if (!abgelehnt([['a', 'x']], z => z.subarray(0, z.length - 10))) offen.push('abgeschnitten');
  pruefung('A-02', 'Pfade aus dem Ordner heraus, Verknüpfungen und doppelte Namen werden abgelehnt', !offen.length && zipEntries(zip([['public/Hilfe für Übungsleiter.html', 'x']]))[0].name === 'public/Hilfe für Übungsleiter.html', offen);
}

async function sucheUndRechte() {
  const gh = await github(), inst = new Installation(gh.basis), neu = archiv('0.19.0');
  try {
    gh.releases = [gh.release('V0.17', neu), gh.release('v0.19', neu), gh.release('v0.18.1', neu), gh.release('v0.30', neu, { draft: true }), gh.release('v0.31', neu, { prerelease: true }), gh.release('probe', neu)];
    await inst.starten();
    const stand = await (async () => { for (let i = 0; i < 60; i++) { const s = await inst.ruf(); if (s.checkedAt) return s; await pause(100); } return inst.ruf(); })();
    pruefung('U-01', 'Der Server sucht nach dem Start selbst und meldet nur neuere offizielle Versionen samt Text', stand.installed === '0.18' && gleich(stand.releases.map(r => r.version), ['0.19', '0.18.1']) && /ist da/.test(stand.releases[0].notes) && !stand.manual, stand);
    const abfragen = gh.abfragen; await inst.ruf('POST', '/search'); await inst.ruf('POST', '/search');
    pruefung('U-02', 'Wiederholtes Suchen fragt GitHub nicht jedes Mal', gh.abfragen === abfragen, [abfragen, gh.abfragen]);
    const fremd = {}, header = { 'X-Plan-Update': '1' };
    for (const [m, p] of [['GET', ''], ['POST', '/search'], ['POST', '/install'], ['PUT', '/settings']]) fremd[m + p] = (await inst.ruf(m, p, m === 'PUT' ? { automatic: false } : undefined, header)).code;
    const ohneHeader = (await inst.ruf('POST', '/install', undefined, { 'X-Uebungsleitung-Token': inst.token })).code;
    pruefung('U-03', 'Ohne Schlüssel der Übungsleitung und ohne eigenen Header wird alles abgewiesen', Object.values(fremd).every(c => c === 403) && ohneHeader === 403 && (await inst.version()).version === '0.18', { fremd, ohneHeader });
    const aus = await inst.ruf('PUT', '/settings', { automatic: false }), falsch = await inst.ruf('PUT', '/settings', { automatic: 'ja' });
    pruefung('U-04', 'Die automatische Suche lässt sich abschalten, Unsinn wird abgelehnt', aus.automatic === false && falsch.code === 400 && JSON.parse(inst.lies('data/update.json')).automatic === false, { aus, falsch });

    // Sperren
    const ul = await inst.verbinden('trainer', 'ul', inst.token); ul.sende('FULL_SYNC', { tokens: [], drawings: [], dispatch: { keyword: 'B2 – Probe', address: '' } }); await pause(300);
    const einsatz = await inst.ruf('POST', '/install');
    ul.sende('FULL_SYNC', { tokens: [], drawings: [], dispatch: { keyword: '', address: '' }, missionReset: true }); await pause(300);
    const zweite = await (await fetch(inst.basis + '/api/sessions', { method: 'POST' })).json(), gast = await inst.verbinden('student', 'Gast', undefined, zweite.sessionCode);
    const andere = await inst.ruf('POST', '/install'); await gast.zu();
    const frei = await inst.ruf(); await ul.zu();
    pruefung('U-05', 'Gesperrt bei laufendem Einsatz und solange in einer anderen Übung jemand verbunden ist', einsatz.code === 409 && /Einsatz/.test(einsatz.error) && andere.code === 409 && /anderen Übung/.test(andere.error) && frei.blocked === '', { einsatz, andere, frei: frei.blocked });
    await inst.stoppen(); const nach = gh.abfragen; await inst.starten(); await pause(3600);
    pruefung('U-06', 'Nach dem Abschalten fragt auch ein neu gestarteter Server nicht von selbst', gh.abfragen === nach && (await inst.ruf()).automatic === false, [nach, gh.abfragen]);
    gh.fehler = 403; const gesperrt = await inst.ruf('POST', '/search'); gh.fehler = 0; const wieder = await inst.ruf('POST', '/search');
    pruefung('U-07', 'Antwortet GitHub mit einem Fehler, steht der Grund da, ein neuer Versuch gelingt', /keine weiteren Anfragen/.test(gesperrt.checkError) && !wieder.checkError && wieder.releases.length === 2, { gesperrt: gesperrt.checkError, wieder: wieder.checkError });

    // Ohne Startprogramm, mit Git-Ordner, abgeschaltet
    await inst.stoppen(); await inst.starten('server/server.js'); await inst.ruf('POST', '/search'); const ohne = await inst.ruf('POST', '/install'), ohneStand = await inst.ruf(); await inst.stoppen();
    fs.mkdirSync(inst.pfad('.git')); await inst.starten(); await inst.ruf('POST', '/search'); const git = await inst.ruf('POST', '/install'); await inst.stoppen(); fs.rmdirSync(inst.pfad('.git'));
    await inst.starten('server/starter.js', { PLAN_UPDATE: '0' }); const ab = await inst.ruf(), abSuche = await inst.ruf('POST', '/search');
    pruefung('U-08', 'Ohne Startprogramm oder mit Git-Ordner bleibt es beim Hinweis, PLAN_UPDATE=0 schaltet alles ab', ohne.code === 409 && /Startprogramm/.test(ohne.error) && ohneStand.releases.length === 2 && git.code === 409 && /Git/.test(git.error) && ab.enabled === false && !ab.releases && abSuche.code === 404, { ohne, git, ab, abSuche });
  } finally { await inst.aufraeumen(); gh.ende(); }
}

async function fehlerfaelle() {
  const gh = await github(), inst = new Installation(gh.basis);
  try {
    gh.releases = []; await inst.starten('server/starter.js'); const daten = inst.daten(), dateien = JSON.stringify(grundbestand.map(f => inst.lies(f)?.length));
    const versuch = async (release, vorher) => { gh.releases = [release]; await inst.stoppen(); await inst.starten(); await inst.ruf('POST', '/search'); vorher?.(); const s = await inst.aktualisieren(); gh.kuerzen = 0; return { fehler: s.installError || s.error || '', result: s.result, installed: s.installed, version: (await inst.version()).version }; };
    const gut = archiv('0.19.0'), faelle = {
      'falsche Prüfsumme': [() => { const r = gh.release('v0.19', gut); r.assets[0].digest = 'sha256:' + 'a'.repeat(64); return r; }, /Prüfsumme/],
      'ohne Prüfsumme': [() => { const r = gh.release('v0.19', gut); r.assets[0].digest = null; return r; }, /Prüfsumme/],
      'fremde Adresse': [() => { const r = gh.release('v0.19', gut); r.assets[0].browser_download_url = 'http://127.0.0.1:9/archiv.zip'; return r; }, /erwarteten Repository/],
      'abgebrochener Download': [() => gh.release('v0.19', gut), /unterbrochen/, () => { gh.kuerzen = 50000; }],
      'unvollständig': [() => gh.release('v0.19', archiv('0.19.0', { 'server/starter.js': null })), /unvollständig/],
      'fremder Pfad': [() => gh.release('v0.19', archiv('0.19.0', { '../../boese.js': 'x' })), /unzulässige Pfade/],
      'andere Version': [() => gh.release('v0.19', archiv('0.18.0')), /nicht die Version/],
      'Schreibfehler im Programm': [() => gh.release('v0.19', archiv('0.19.0', { 'server/server.js': 'const (' })), /fehlerhafte Programmdateien/],
      'zu altes Node.js': [() => gh.release('v0.19', archiv('0.19.0', { 'package.json': JSON.stringify({ version: '0.19.0', engines: { node: '>=99' } }) })), /Node\.js 99/]
    }, schlecht = {};
    for (const [name, [bauen, erwartet, vorher]] of Object.entries(faelle)) { const e = await versuch(bauen(), vorher); if (!erwartet.test(e.fehler) || e.version !== '0.18') schlecht[name] = e; }
    pruefung('U-10', `Untaugliche Archive werden vor dem Austausch abgelehnt (${Object.keys(faelle).length} Fälle)`, !Object.keys(schlecht).length && !fs.existsSync(inst.pfad('.update', 'auftrag.json')) && !fs.existsSync(inst.pfad('.update', 'archiv.zip')), schlecht);

    // Neue Version startet nicht und hat vorher schon Daten umgestellt
    const original = fs.readFileSync(path.join(PROJEKT, 'server', 'server.js'), 'utf8');
    const absturz = await versuch(gh.release('v0.19', archiv('0.19.0', { 'server/server.js': "require('fs').writeFileSync(require('path').join(__dirname,'..','data','organization.json'),'{}');process.exit(3);", 'public/neu.js': '1' })));
    pruefung('U-11', 'Startet die neue Version nicht, läuft die alte wieder, auch umgestellte Daten sind zurück', absturz.version === '0.18' && absturz.result?.ok === false && /nicht gestartet/.test(absturz.result.reason) && inst.lies('server/server.js') === original && inst.lies('public/neu.js') === null && gleich(inst.daten(), daten), { absturz, daten: gleich(inst.daten(), daten) });
    const haengt = await versuch(gh.release('v0.19', archiv('0.19.0', { 'server/server.js': 'setInterval(()=>{},1000);' })));
    pruefung('U-12', 'Hängt die neue Version beim Start, wird sie beendet und die alte wiederhergestellt', haengt.version === '0.18' && haengt.result?.ok === false && inst.lies('server/server.js') === original, haengt);

    // Einsatz beginnt, während geladen wird
    gh.releases = [gh.release('v0.19', gut)]; await inst.stoppen(); await inst.starten(); await inst.ruf('POST', '/search'); gh.langsam = 1500;
    const ul = await inst.verbinden('trainer', 'ul', inst.token), dazwischen = await inst.aktualisieren(async () => { ul.sende('FULL_SYNC', { tokens: [], drawings: [], dispatch: { keyword: 'B2 – Probe', address: '' } }); }); await ul.zu(); gh.langsam = 0;
    pruefung('U-13', 'Beginnt während des Ladens ein Einsatz, wird nicht neu gestartet', /Es läuft ein Einsatz/.test(dazwischen.installError) && (await inst.version()).version === '0.18' && !fs.existsSync(inst.pfad('.update', 'auftrag.json')), dazwischen);

    // Stromausfall mitten im Austausch
    await inst.stoppen(); fs.mkdirSync(inst.pfad('.update', 'vorher', 'public'), { recursive: true });
    fs.copyFileSync(inst.pfad('public/start.html'), inst.pfad('.update/vorher/public/start.html')); const start = inst.lies('public/start.html');
    fs.writeFileSync(inst.pfad('public/start.html'), 'halb'); fs.writeFileSync(inst.pfad('public/neu.js'), '1');
    fs.writeFileSync(inst.pfad('.update/auftrag.json'), JSON.stringify({ state: 'tausch', from: '0.18', to: '0.19', files: [], changed: ['public/start.html', 'public/neu.js', 'public/tour.js'], created: ['public/neu.js'], removed: [] }));
    await inst.starten(); const strom = await inst.ruf();
    pruefung('U-14', 'Nach einem Stromausfall mitten im Austausch stellt der nächste Start den alten Stand her', inst.lies('public/start.html') === start && inst.lies('public/neu.js') === null && inst.lies('public/tour.js')?.length > 1000 && /unterbrochen/.test(strom.result?.reason) && dateien === JSON.stringify(grundbestand.map(f => inst.lies(f)?.length)), strom.result);
  } finally { await inst.aufraeumen(); gh.ende(); }
}

async function erfolg() {
  const gh = await github(), inst = new Installation(gh.basis);
  try {
    gh.releases = [gh.release('v0.19', archiv('0.19.0', { 'public/start.html': 'neue Startseite', 'public/nur_019.js': '1', 'public/unterordner/x.txt': 'x' }))];
    await inst.starten(); fs.writeFileSync(inst.pfad('public', 'eigene.txt'), 'eigene Datei'); const ul = await inst.verbinden('trainer', 'ul', inst.token);
    ul.sende('FULL_SYNC', { tokens: [{ uid: 'z1', symbolId: 'trupp', label: 'Probe', lat: 52.3, lng: 9.7 }], drawings: [], dispatch: { keyword: '', address: '' } }); await pause(300);
    await inst.ruf('POST', '/search'); const daten = inst.daten(), stand = await inst.aktualisieren();
    pruefung('U-20', 'Update gelingt: neue Dateien laufen, der Dialog kennt das Ergebnis', stand.installed === '0.19' && stand.result?.ok && inst.lies('public/start.html') === 'neue Startseite' && inst.lies('public/unterordner/x.txt') === 'x' && !stand.releases.length, stand);
    pruefung('U-21', 'data/, Startskripte und eigene Dateien bleiben unverändert', gleich(inst.daten(), daten) && /eigenes Skript/.test(inst.lies('start-windows.cmd')) && /eigenes Skript/.test(inst.lies('start-linux.sh')) && inst.lies('public/eigene.txt') === 'eigene Datei');
    const wieder = await inst.verbinden('trainer', 'ul', inst.token);
    pruefung('U-22', 'Die Übung läuft nach dem Update mit derselben Lage weiter', wieder.ack.restore?.payload?.tokens?.[0]?.uid === 'z1', wieder.ack.restore?.payload?.tokens); await wieder.zu();
    pruefung('U-23', 'Der Browser öffnet sich nur beim ersten Start, die Zwischenablage ist geleert', inst.lies('browser.txt') === 'x' && ['neu', 'vorher', 'daten-vorher', 'auftrag.json', 'archiv.zip'].every(n => !fs.existsSync(inst.pfad('.update', n))), { browser: inst.lies('browser.txt'), rest: fs.readdirSync(inst.pfad('.update')) });
    gh.releases.push(gh.release('v0.20', archiv('0.20.0')));
    await pause(100); await inst.ruf('POST', '/search'); let zweites = await inst.ruf(); for (let i = 0; i < 40 && !zweites.releases.length; i++) { await pause(1000); await inst.ruf('POST', '/search'); zweites = await inst.ruf(); }
    const danach = await inst.aktualisieren();
    pruefung('U-24', 'Das nächste Update gelingt ohne neuen Start von Hand und räumt weggefallene Dateien auf', danach.installed === '0.20' && inst.lies('public/nur_019.js') === null && inst.lies('public/eigene.txt') === 'eigene Datei', danach);
    // Beenden
    const pid = inst.proc.pid; inst.proc.kill('SIGTERM'); await inst.beendet; await pause(300); const aus = await inst.version();
    await inst.starten(); process.kill(inst.proc.pid, 'SIGKILL'); await inst.beendet; await pause(800); const verwaist = await inst.version();
    pruefung('U-25', 'Mit dem Startprogramm endet auch der Server, selbst bei hartem Abbruch', aus === null && verwaist === null, { pid, aus, verwaist });
  } finally { await inst.aufraeumen(); gh.ende(); }
}

// Installation und GitHub-Nachbau nutzt auch der Browsertest (tests/kartenplatzierung.js, K-151 und K-152)
/* ------------------------------------------------ Skript für Versionen vor 0.18 (Support/update-alte-versionen) */
async function altversionen() {
  const gh = await github();
  const SKRIPT = path.join(PROJEKT, 'Support', 'update-alte-versionen', 'aktualisieren.js');
  // Eine alte Version hat weder Startprogramm noch Update und nennt in package.json immer 0.1.0
  const alt = () => {
    const inst = new Installation(gh.basis);
    for (const f of ['server/starter.js', 'server/update.js', 'data/tactical-symbol-types.json']) fs.rmSync(inst.pfad(f));
    fs.writeFileSync(inst.pfad('package.json'), JSON.stringify({ version: '0.1.0', scripts: { start: 'node server/server.js' } }));
    fs.writeFileSync(inst.pfad('public/start.html'), 'alte Startseite'); fs.writeFileSync(inst.pfad('eigene-notiz.txt'), 'bleibt');
    fs.mkdirSync(inst.pfad('data/debriefings')); fs.writeFileSync(inst.pfad('data/debriefings/eigenes.json'), '{}');
    return inst;
  };
  const stand = inst => JSON.stringify(alleDateien(inst.ordner).filter(f => !f.startsWith('.update/') && !/^data\/(logs|sessions)\//.test(f)).sort().map(f => [f, crypto.createHash('sha1').update(fs.readFileSync(inst.pfad(f))).digest('hex')]));
  const lauf = (inst, eingabe = null, abbrechenBei = null) => new Promise(ok => {
    const p = spawn(process.execPath, [SKRIPT, inst.ordner, ...(eingabe === null ? ['--ja'] : [])], { env: { ...process.env, PLAN_UPDATE_QUELLE: gh.basis, PORT: '1', PLAN_UPDATE_FRIST_MS: '8000' } }); let text = '';
    for (const strom of [p.stdout, p.stderr]) strom.on('data', d => { text += d; if (abbrechenBei?.test(text)) p.kill('SIGKILL'); });
    p.stdin.end(eingabe || ''); p.on('exit', code => ok({ code, text }));
  });
  const mit = async pruefe => { const inst = alt(); try { await pruefe(inst, stand(inst)); } finally { fs.rmSync(inst.ordner, { recursive: true, force: true }); } };
  const gut = gh.release('V0.19', archiv('0.19.0'));
  await mit(async (inst, vorher) => {
      gh.releases = [gut]; const nein = await lauf(inst, 'n\n'), unberuehrt = stand(inst) === vorher, daten = inst.daten(), e = await lauf(inst, 'j\n'), nach = inst.daten(), noch = await lauf(inst);
      pruefung('U-26', 'Alte Version: Skript fragt nach, ersetzt nur Programmdateien, sichert sie und lässt data/, Startskripte und eigene Dateien stehen',
        nein.code === 1 && unberuehrt && e.code === 0 && JSON.parse(inst.lies('package.json')).version === '0.19.0' && inst.lies('server/starter.js') && inst.lies('start-windows.cmd') === 'eigenes Skript mit eigenem Port' && inst.lies('eigene-notiz.txt') === 'bleibt' && Object.keys(daten).every(f => daten[f] === nach[f]) && nach['tactical-symbol-types.json'] && inst.lies('Sicherung-vor-0.19/public/start.html') === 'alte Startseite' && !fs.existsSync(inst.pfad('.update/auftrag.json')) && /neuesten Stand/.test(noch.text), { nein, unberuehrt, e, noch });
  });
  await mit(async (inst, vorher) => {
    gh.releases = [gh.release('v0.20', archiv('0.20.0', { 'server/server.js': "require('fs').writeFileSync(require('path').join(__dirname,'..','data','organization.json'),'umgestellt');process.exit(3)", 'public/neu.js': '1' }))];
    const e = await lauf(inst); pruefung('U-27', 'Alte Version: Startet die neue nicht, ist der alte Stand vollständig wieder da', e.code === 1 && stand(inst) === vorher && /wiederhergestellt/.test(e.text), e);
  });
  await mit(async (inst, vorher) => {
    gh.releases = [gut]; const e = await lauf(inst, null, /Dateien austauschen/), offen = JSON.parse(inst.lies('.update/auftrag.json') || 'null')?.state, nein = await lauf(inst, 'n\n');
    pruefung('U-28', 'Alte Version: Nach hartem Abbruch stellt der nächste Aufruf den alten Stand wieder her', e.code === null && nein.code === 1 && stand(inst) === vorher, { e, offen, nein });
  });
  await mit(async (inst, vorher) => {
    const falsch = structuredClone(gut); falsch.assets[0].digest = `sha256:${'0'.repeat(64)}`; gh.releases = [falsch]; const summe = await lauf(inst);
    fs.mkdirSync(inst.pfad('.git')); const git = await lauf(inst); fs.rmdirSync(inst.pfad('.git'));
    pruefung('U-29', 'Alte Version: Falsche Prüfsumme und Git-Ordner führen zum Abbruch ohne Änderung', summe.code === 1 && /Prüfsumme/.test(summe.text) && git.code === 1 && /Git/.test(git.text) && stand(inst) === vorher, { summe, git });
  });
  gh.ende();
}

module.exports = { Installation, github, archiv };
if (require.main === module) (async () => {
  console.log('Prüfung der Update-Funktion\nAlle Abläufe in temporären Kopien, GitHub ist nachgebaut …\n');
  grundlagen();
  // Unabhängige Installationen nebeneinander
  for (const [i, e] of (await Promise.allSettled([sucheUndRechte(), fehlerfaelle(), erfolg(), altversionen()])).entries()) if (e.status === 'rejected') pruefung(`U-X${i}`, 'Ablauf vollständig durchlaufen', false, e.reason?.stack || String(e.reason));
  const fehler = ergebnisse.filter(e => !e).length;
  console.log(`\nErgebnis: ${ergebnisse.length} Prüfungen – OK: ${ergebnisse.length - fehler}, FEHLER: ${fehler}`);
  process.exitCode = fehler ? 1 : 0;
})();
