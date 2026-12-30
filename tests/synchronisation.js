#!/usr/bin/env node
/*
 * Automatisierte Synchronisationsprüfung – Digitale Planübungsplatte
 *
 * Prüft die serverseitigen Grundlagen für Neuladen, Wiederverbindung und späten
 * Beitritt (Abnahmetest Phase 5, 7, 10 und 11) auf WebSocket- und REST-Ebene:
 * Wiederherstellung der Übungsleitung, Timer, Einsatzprotokoll, offene Aufträge,
 * Observer-Teilnehmerliste, Altverbindungen und das Debriefing-Archiv.
 * Die Darstellung im Browser selbst wird hier nicht geprüft.
 *
 * Aufruf:  npm run test:sync      (oder: node tests/synchronisation.js)
 *
 * Sicherheit der echten Daten: Der Server läuft wie bei der Rechteprüfung in einer
 * temporären Kopie auf einem freien Port; data/ des Projekts bleibt unberührt.
 *
 * Ergebnisarten: OK – Verhalten wie erwartet · FEHLER – Abweichung.
 * Exit-Code 1, sobald mindestens ein FEHLER auftritt.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const { WebSocket } = require('ws');

const PROJEKT = path.resolve(__dirname, '..');
const WARTEZEIT_MS = 3000;
const ergebnisse = [];
let laufendeNummer = 0;

/* ---------------------------------------------------------------- Hilfen */
function freierPort() {
  return new Promise((ok, no) => { const s = net.createServer(); s.unref(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
}
function pause(ms) { return new Promise(r => setTimeout(r, ms)); }
function eindeutig(prefix) { laufendeNummer += 1; return `${prefix}_${Date.now()}_${laufendeNummer}`; }
function anfrage(basis, methode, pfad, body, token) {
  return new Promise((ok, no) => {
    const daten = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = daten ? { 'Content-Type': 'application/json', 'Content-Length': daten.length } : {};
    if (token) headers['X-Uebungsleitung-Token'] = token;
    const req = http.request(basis + pfad, { method: methode, headers }, res => {
      const teile = []; res.on('data', c => teile.push(c));
      res.on('end', () => { const text = Buffer.concat(teile).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch (_) {} ok({ status: res.statusCode, text, json }); });
    });
    req.on('error', no); if (daten) req.write(daten); req.end();
  });
}
function pruefung(id, bezug, titel, bestanden, detail = '') {
  const ergebnis = bestanden ? 'OK' : 'FEHLER';
  ergebnisse.push({ id, bezug, titel, ergebnis, detail });
  console.log(`${bestanden ? '\x1b[32m' : '\x1b[31m'}${ergebnis.padEnd(6)}\x1b[0m ${id.padEnd(5)} ${bezug.padEnd(9)} ${titel}${detail ? `\n         → ${detail}` : ''}`);
}

class Client {
  constructor(name, basisWs, senderId) { this.name = name; this.basisWs = basisWs; this.nachrichten = []; this.senderId = senderId || eindeutig(`sync_${name}`); }
  verbinden() {
    return new Promise((ok, no) => {
      this.ws = new WebSocket(this.basisWs);
      this.ws.on('message', raw => { try { this.nachrichten.push(JSON.parse(raw.toString())); } catch (_) {} });
      this.ws.once('open', ok); this.ws.once('error', no);
    });
  }
  roh(obj) { this.ws.send(JSON.stringify(obj)); }
  async beitreten(sessionCode, rolle, username = '', trainerToken, pageId, ms = WARTEZEIT_MS) {
    this.sessionCode = sessionCode; this.rolle = rolle; this.username = username;
    const ab = this.nachrichten.length;
    this.roh({ kind: 'JOIN', sessionCode, role: rolle, username, senderId: this.senderId, trainerToken, pageId });
    return this.warteAuf(m => m.kind === 'JOIN_ACK' || m.kind === 'ERROR', ms, ab);
  }
  paket(typ, payload) {
    const ab = this.nachrichten.length;
    this.roh({ kind: 'SYNC', sessionCode: this.sessionCode, packet: { senderId: this.senderId, senderRole: this.rolle, type: typ, payload, messageId: eindeutig('msg'), ts: Date.now() } });
    return ab;
  }
  async warteAuf(pred, ms = WARTEZEIT_MS, ab = 0) {
    const ende = Date.now() + ms;
    while (Date.now() < ende) { const t = this.nachrichten.slice(ab).find(pred); if (t) return t; await pause(25); }
    return null;
  }
  sync(typ, ab, pred = () => true, ms = WARTEZEIT_MS) { return this.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === typ && pred(m.packet), ms, ab); }
  schliessen() { try { this.ws.close(); } catch (_) {} }
  abbrechen() { try { this.ws.terminate(); } catch (_) {} }
}

async function serverStarten(vorbereiten) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-sync-'));
  for (const d of ['server', 'public', 'data']) fs.mkdirSync(path.join(tmp, d));
  for (const f of ['server.js', 'session_storage.js', 'alarm_keywords.js', 'update.js']) fs.copyFileSync(path.join(PROJEKT, 'server', f), path.join(tmp, 'server', f));
  for (const f of ['vehicle-types.json', 'tactical-symbol-types.json']) {
    const quelle = path.join(PROJEKT, 'data', f); if (fs.existsSync(quelle)) fs.copyFileSync(quelle, path.join(tmp, 'data', f));
  }
  vorbereiten?.(path.join(tmp, 'data'));
  fs.writeFileSync(path.join(tmp, 'public', 'index.html'), '<!doctype html><title>Prüfung</title>');
  fs.symlinkSync(path.join(PROJEKT, 'node_modules'), path.join(tmp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const stub = path.join(tmp, 'kein-browser.js');
  fs.writeFileSync(stub, "const cp=require('child_process');const orig=cp.spawn;cp.spawn=function(cmd,...a){if(['xdg-open','open','cmd'].includes(cmd)){const {EventEmitter}=require('events');const e=new EventEmitter();e.unref=()=>{};return e;}return orig.call(this,cmd,...a);};");
  return prozessStarten(tmp, await freierPort());
}
// Startet den Server in einem vorhandenen Ordner, auch wiederholt (Neustart).
async function prozessStarten(tmp, port) {
  const stub = path.join(tmp, 'kein-browser.js');
  const proc = spawn(process.execPath, ['--require', stub, path.join(tmp, 'server', 'server.js')], { cwd: tmp, env: { ...process.env, PLAN_UPDATE: '0', PORT: String(port), PLAN_LOKAL_VERTRAUEN: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let ausgabe = ''; proc.stdout.on('data', d => { ausgabe += d; }); proc.stderr.on('data', d => { ausgabe += d; });
  const basis = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await anfrage(basis, 'GET', '/api/health'); if (r.status === 200) return { tmp, proc, port, basis, basisWs: `ws://127.0.0.1:${port}/ws`, ausgabe: () => ausgabe }; } catch (_) {}
    if (proc.exitCode !== null) break; await pause(100);
  }
  proc.kill(); throw new Error(`Server startete nicht.\n${ausgabe}`);
}

/* ------------------------------------------------------------- Neustart */
async function beenden(srv, signal) { const ende = new Promise(ok => srv.proc.once('exit', ok)); srv.proc.kill(signal); await ende; }
const uebungsdatei = (srv, code) => path.join(srv.tmp, 'data', 'sessions', code, 'uebung.json');
const lesen = datei => JSON.parse(fs.readFileSync(datei, 'utf8'));

// Rollenwechsel, Ausfall und Neuladen bei offenen Aufträgen und laufendem Nachalarm (eigener Server, einmal neu gestartet).
async function vertretungPruefungen() {
  console.log('── Unbesetzte Führungsfunktionen');
  let srv = await serverStarten(); const { tmp, port } = srv, offen = [];
  try {
    const { sessionCode, trainerToken } = (await anfrage(srv.basis, 'POST', '/api/sessions')).json;
    const v = id => ({ id, symbolId: 'hlf20', callSign: id, leaderEnabled: true, defaultStrength: { leaders: 1, crew: 5, pa: 2 } });
    await anfrage(srv.basis, 'PUT', '/api/organization', { organization: { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: null }, vehicles: ['v1', 'v2', 'v3', 'v4', 'v5'].map(v), units: [{ id: 'u1', name: 'U1', type: 'zug', vehicleIds: ['v1', 'v2'], leaderEnabled: true }] } }, trainerToken);
    const neu = async (name, rolle) => { const c = new Client(name, srv.basisWs, `v_${name}`); await c.verbinden(); offen.push(c); c.ack = await c.beitreten(sessionCode, rolle, name, rolle === 'trainer' ? trainerToken : undefined); return c; };
    let ul = await neu('UL', 'trainer'); const el = await neu('V-EL', 'student'), ef = await neu('V-EF', 'student'), er = await neu('V-ER', 'student');
    const rolle = async (c, role, targetId = null) => { ul.roh(role ? { kind: 'ROLE_ASSIGN', participantId: c.senderId, role, targetId } : { kind: 'ROLE_UNASSIGN', participantId: c.senderId }); await pause(120); };
    const uebergeben = c => c.nachrichten.filter(m => m.kind === 'ROLE_ASSIGNMENTS' && m.communicationMessages).at(-1)?.communicationMessages.map(m => `${m.id}:${m.status}`).join() ?? null;
    const dispatch = { keyword: 'B2', address: 'Prüfweg 3', unitIds: ['u1'], vehicleIds: ['v1', 'v2'], units: { hlf20: 2 } };
    ul.paket('FULL_SYNC', { dispatch, tokens: [], drawings: [], vehicleStatuses: {}, vehicleStrengths: {}, incidentLog: [] }); ul.paket('ALARM_RECEIVED', { dispatch }); await pause(100);
    await rolle(el, 'incident_commander'); await rolle(ef, 'unit_leader', 'u1');
    let ab = ef.nachrichten.length; el.paket('ASSIGNMENT_CREATED', { id: 'v_1', text: 'Erkunden', recipientId: ef.senderId, requiresAck: true }); await ef.sync('ASSIGNMENT_CREATED', ab);
    await rolle(ef, null); const s63 = [uebergeben(ef), uebergeben(ul)]; await rolle(er, 'unit_leader', 'u1'); s63.push(uebergeben(er), uebergeben(ul));
    ab = el.nachrichten.length; er.paket('ASSIGNMENT_ACK', { id: 'v_1' }); s63.push((await el.sync('ASSIGNMENT_ACK', ab))?.packet.payload.recipientName);
    pruefung('S-63', 'AT-07.09', 'Offener Auftrag geht mit der Funktion über: erst an die Übungsleitung, dann an den Nachfolger, der ihn quittiert', JSON.stringify(s63) === JSON.stringify(['', 'v_1:sent', 'v_1:sent', '', 'V-ER']), JSON.stringify(s63));
    // Auftraggeber fällt aus: Die Übungsleitung vertritt ihn, erhält die Erledigtmeldung und behält sie nach dem Neuladen
    el.abbrechen(); await pause(100); await rolle(el, null); er.paket('ASSIGNMENT_COMPLETED', { id: 'v_1', completionText: 'Fertig' }); await pause(150);
    ul = await neu('UL', 'trainer'); const s64 = (ul.ack.communicationMessages || []).map(m => `${m.id}:${m.status}:${m.sender.participantId}`).join();
    ab = er.nachrichten.length; ul.paket('ASSIGNMENT_COMPLETION_ACK', { id: 'v_1' }); const zu = await er.sync('ASSIGNMENT_COMPLETION_ACK', ab);
    pruefung('S-64', 'AT-10.07', 'Einsatzleiter ausgefallen: Übungsleitung erhält die Erledigtmeldung, auch nach dem Neuladen, und bestätigt sie', s64 === 'v_1:completion_sent:uebungsleitung' && zu?.packet.payload.status === 'closed', s64);
    // Zwei Nachalarme laufen getrennt, der Anforderer ist weg
    const da = ab => ul.nachrichten.slice(ab).filter(m => m.packet?.type === 'REALARM_ARRIVED').map(m => m.packet.payload);
    ab = ul.nachrichten.length; const nachalarm = (id, seconds) => er.paket('REALARM_REQUESTED', { vehicleIds: [id], unitIds: [], units: { hlf20: 1 }, seconds, incidentLog: [] });
    nachalarm('v3', 1); nachalarm('v4', 3); await pause(150); er.abbrechen(); const tn = await neu('V-TN', 'student'); await pause(1700); const erste = da(ab), rest = tn.ack.pendingRealarm; await pause(1700); const alle = da(ab);
    pruefung('S-65', 'AT-07.08', 'Nachalarm trifft auch ohne den Anforderer ein, mehrere laufen getrennt, wer beitritt, kennt den laufenden', erste.length === 1 && erste[0].addedVehicleIds.join() === 'v3' && alle.length === 2 && alle[1].dispatch.vehicleIds.join() === 'v1,v2,v3,v4' && alle[1].dispatch.units.hlf20 === 4 && alle[1].dispatch.keyword === 'B2' && rest?.vehicleIds.join() === 'v3,v4', JSON.stringify([alle, rest]));
    ul.paket('REALARM_REQUESTED', { vehicleIds: ['v5'], unitIds: [], units: { hlf20: 1 }, seconds: 2, incidentLog: [] }); await pause(500); offen.splice(0).forEach(c => c.abbrechen()); await beenden(srv, 'SIGKILL'); await pause(1500); srv = await prozessStarten(tmp, port);
    await pause(800); ul = await neu('UL', 'trainer'); const kraefte = ul.ack.restore?.payload?.dispatch?.vehicleIds?.join();
    pruefung('S-66', 'AT-10.05', 'Nachalarm übersteht einen Neustart des Servers', kraefte === 'v1,v2,v3,v4,v5' && !ul.ack.pendingRealarm, kraefte);
  } finally { offen.forEach(c => c.abbrechen()); srv.proc.kill(); await pause(200); fs.rmSync(tmp, { recursive: true, force: true }); }
}
// Laufende Übungen überstehen einen Neustart des Servers (eigener Server, hart beendet und wieder gestartet).
async function neustartPruefungen() {
  console.log('── Neustart des Servers');
  let srv = await serverStarten(); const { tmp, port } = srv, offen = [];
  const neu = async (name, senderId) => { const c = new Client(name, srv.basisWs, senderId); await c.verbinden(); offen.push(c); return c; };
  const neustart = async (signal, vorher) => { offen.splice(0).forEach(c => c.abbrechen()); await beenden(srv, signal); vorher?.(); srv = await prozessStarten(tmp, port); };
  try {
    const { sessionCode, trainerToken } = (await anfrage(srv.basis, 'POST', '/api/sessions')).json, datei = uebungsdatei(srv, sessionCode);
    const v = id => ({ id, symbolId: 'hlf20', callSign: id, leaderEnabled: true, defaultStrength: { leaders: 1, crew: 5, pa: 2 } });
    await anfrage(srv.basis, 'PUT', '/api/organization', { organization: { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: null }, vehicles: [v('n_v1'), v('n_v2')], units: [{ id: 'n_u1', name: 'Neustart-Zug', type: 'zug', vehicleIds: ['n_v1'], leaderEnabled: true }] } }, trainerToken);
    const anmelden = async (seq) => {
      const ul = await neu('UL', 'n_ul'), el = await neu('EL', 'n_el'), ef = await neu('EF', 'n_ef'); let ab = 0;
      Object.assign(ul, { sessionCode, rolle: 'trainer' }); ul.roh({ kind: 'JOIN', sessionCode, role: 'trainer', senderId: 'n_ul', trainerToken, lastSeq: seq });
      const ulAck = await ul.warteAuf(m => m.kind === 'JOIN_ACK' || m.kind === 'ERROR', WARTEZEIT_MS, ab);
      return { ul, el, ef, ulAck, elAck: await el.beitreten(sessionCode, 'student', 'N-EL'), efAck: await ef.beitreten(sessionCode, 'student', 'N-EF') };
    };
    let g = await anmelden();
    for (const [c, role, targetId] of [[g.el, 'incident_commander', null], [g.ef, 'unit_leader', 'n_u1']]) { const ab = c.nachrichten.length; g.ul.roh({ kind: 'ROLE_ASSIGN', participantId: c.senderId, role, targetId }); await c.warteAuf(m => m.kind === 'ROLE_ASSIGNED', WARTEZEIT_MS, ab); }
    const dispatch = { keyword: 'B2 – Neustart', address: 'Prüfweg 2', unitIds: ['n_u1'], vehicleIds: [], units: {} };
    const zeichen = (uid, mehr) => ({ uid, symbolId: 'vu', lat: 50, lng: 8, hidden: false, label: uid, ownerRole: 'trainer', ...mehr }), strich = id => ({ id, type: 'bline', points: [[50, 8], [50.001, 8.001]], owner: 'trainer' });
    g.ul.paket('FULL_SYNC', { dispatch, tokens: [zeichen('n_a'), zeichen('n_b', { hidden: true })], drawings: [strich('n_d1'), strich('n_d2')], vehicleStatuses: {}, incidentLog: [], windDirection: 90, timer: { seconds: 100, running: true, speed: 5 }, homeStation: { lat: 50, lng: 8, label: 'Wache' } });
    let ab = g.el.nachrichten.length; g.ul.paket('ALARM_RECEIVED', { dispatch, timerSpeed: 5 }); await g.el.sync('ALARM_RECEIVED', ab);
    ab = g.ef.nachrichten.length;
    g.ul.paket('DRAWINGS_SYNC', { removed: ['n_d2'] });
    g.ul.paket('CAMERA_SYNC', { lat: 50.1, lng: 8.1, zoom: 17 });
    g.el.paket('REALARM_REQUESTED', { vehicleIds: ['n_v2'], unitIds: [], units: {}, seconds: 300, endsAt: Date.now() + 300000, incidentLog: [{ type: 'realarm', time: '10:06:00', actor: 'N-EL', vehicleIds: ['n_v2'], unitIds: [], units: {} }] });
    g.el.paket('ASSIGNMENT_CREATED', { id: 'n_auftrag', text: 'Wasserversorgung', recipientId: 'n_ef', requiresAck: true });
    await g.ef.sync('ASSIGNMENT_CREATED', ab);
    const seqVorher = Math.max(...g.ul.nachrichten.map(m => Number(m.seq) || 0));
    g.ul.abbrechen(); await pause(100); // Störung der Übungsleitung: Das nächste Ereignis bleibt im Journal
    g.el.paket('STATUS_REPORT_ADDED', { incidentLog: [{ type: 'status', time: '10:07:00', actor: 'N-EL', text: 'Kurz vor dem Ausfall' }] });
    await pause(500);
    const vorher = lesen(datei);
    await neustart('SIGKILL');
    const auskunft = async token => (await anfrage(srv.basis, 'GET', `/api/sessions/${sessionCode}`, undefined, token));
    const ok = await auskunft(trainerToken), falsch = [await auskunft(), await auskunft('0'.repeat(48)), await auskunft(vorher.session.trainerTokenHash), await anfrage(srv.basis, 'GET', '/api/sessions/ZZZZZZ', undefined, trainerToken)];
    const fremd = await neu('Fremd'), fremdAck = await fremd.beitreten(sessionCode, 'trainer', '', 'f'.repeat(48));
    g = await anmelden(seqVorher);
    const r = g.ulAck?.restore?.payload || {}, spaet = (await g.el.sync('FULL_SYNC', 0))?.packet?.payload || {}, sekunden = r.timer?.seconds;
    const texte = (p, t) => (p.incidentLog || []).filter(e => e.text === t).length;
    pruefung('S-50', 'AT-10.05', 'Übung übersteht hartes Beenden: Zeichen, Zeichnungen, Einsatz, Wind, Karte und Protokoll wie zuvor, verdeckte Zeichen nur bei der Übungsleitung', r.tokens?.map(t => t.uid + t.hidden).sort().join() === 'n_afalse,n_btrue' && r.drawings?.map(d => d.id).join() === 'n_d1' && r.dispatch?.keyword === dispatch.keyword && r.windDirection === 90 && r.camera?.zoom === 17 && r.homeStation?.label === 'Wache' && texte(r, 'Kurz vor dem Ausfall') === 1 && r.incidentLog.some(e => e.type === 'realarm') && JSON.stringify(spaet.incidentLog) === JSON.stringify(r.incidentLog) && spaet.tokens.map(t => t.uid).join() === 'n_a' && [g.el, g.ef].every(c => !JSON.stringify(c.nachrichten).includes('n_b')), JSON.stringify(r).slice(0, 900));
    const rollen = (await g.el.warteAuf(m => m.kind === 'ROLE_ASSIGNMENTS'))?.assignments || [];
    ab = g.el.nachrichten.length; g.ef.paket('ASSIGNMENT_ACK', { id: 'n_auftrag', communicationMessage: g.efAck?.communicationMessages?.find(m => m.id === 'n_auftrag') }); const quittung = await g.el.sync('ASSIGNMENT_ACK', ab);
    ab = g.el.nachrichten.length; g.ul.paket('REALARM_ARRIVED', { addedVehicleIds: ['n_v2'], addedUnitIds: [], dispatch: { ...dispatch, vehicleIds: ['n_v2'] } }); const eingetroffen = await g.el.sync('REALARM_ARRIVED', ab);
    pruefung('S-51', 'AT-10.05', 'Nach dem Neustart gelten die Rollen weiter, der offene Auftrag lässt sich bestätigen, der Nachalarm trifft ein', rollen.length === 2 && !!quittung && !!eingetroffen, JSON.stringify([rollen, !!quittung, !!eingetroffen, g.efAck?.communicationMessages]));
    pruefung('S-52', 'AT-10.05', 'Übungszeit läuft bei kurzer Unterbrechung mit Zeitfaktor weiter', r.timer?.running === true && sekunden >= 100 && sekunden <= 180, JSON.stringify(r.timer));
    const verpasst = (g.ulAck?.missed || []).map(e => e.packet.type);
    ab = g.ul.nachrichten.length; g.el.paket('STATUS_REPORT_ADDED', { incidentLog: [{ type: 'status', time: '10:08:00', actor: 'N-EL', text: 'Nach dem Ausfall' }] });
    const neuEreignis = await g.ul.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'STATUS_REPORT_ADDED', WARTEZEIT_MS, ab);
    pruefung('S-53', 'AT-10.05', 'Ereignis vor dem Ausfall wird der Übungsleitung genau einmal nachgeliefert, spätere tragen höhere Nummern', verpasst.filter(t => t === 'STATUS_REPORT_ADDED').length === 1 && neuEreignis?.seq > seqVorher + 100, JSON.stringify([verpasst, seqVorher, neuEreignis?.seq]));
    pruefung('S-54', '–', 'Auskunft und Beitritt als Übungsleitung nur mit dem richtigen Schlüssel, der nicht in der Datei steht', ok.status === 200 && ok.json.keyword === dispatch.keyword && !JSON.stringify(ok.json).includes('oken') && falsch.every(a => a.status === 404) && fremdAck?.kind === 'ERROR' && g.ulAck?.kind === 'JOIN_ACK' && !fs.readFileSync(datei, 'utf8').includes(trainerToken), JSON.stringify([ok.status, ok.json, falsch.map(a => a.status), fremdAck?.kind]));

    // Geordnetes Beenden sichert auch, was unmittelbar davor geschah; Zwischenschritte beim Ziehen lösen kein Speichern aus.
    ab = g.el.nachrichten.length; g.ul.paket('TOKENS_SYNC', { changed: [{ ...zeichen('n_a'), label: 'Letzte Änderung' }] }); await g.el.sync('TOKENS_SYNC', ab);
    await neustart('SIGTERM');
    const nachStop = lesen(datei).session.tokens.find(([uid]) => uid === 'n_a')?.[1].label;
    await pause(600); const standZiehen = fs.statSync(datei).mtimeMs; const ul2 = await neu('UL', 'n_ul'); await ul2.beitreten(sessionCode, 'trainer', '', trainerToken); await pause(600); const vorZiehen = fs.statSync(datei).mtimeMs;
    ul2.paket('TOKEN_MOVED', { uid: 'n_a', lat: 50.2, lng: 8.2, final: false }); await pause(500); const beimZiehen = fs.statSync(datei).mtimeMs;
    ul2.paket('TOKEN_MOVED', { uid: 'n_a', lat: 50.3, lng: 8.3, final: true }); await pause(600); const danach = lesen(datei).session.tokens.find(([uid]) => uid === 'n_a')?.[1].lat;
    pruefung('S-55', '–', 'Geordnetes Beenden sichert die letzte Änderung; beim Ziehen wird erst das Loslassen gespeichert', nachStop === 'Letzte Änderung' && beimZiehen === vorZiehen && danach === 50.3, JSON.stringify([nachStop, standZiehen, vorZiehen, beimZiehen, danach]));

    // Beim Start: lange Unterbrechung, abgelaufene, beschädigte, fremde und neuere Dateien; Bilder bleiben.
    const STUNDE = 3600000, gut = lesen(datei), ordner = path.join(tmp, 'data', 'sessions');
    const anlegen = (code, inhalt) => { fs.mkdirSync(path.join(ordner, code), { recursive: true }); fs.writeFileSync(path.join(ordner, code, 'uebung.json'), typeof inhalt === 'string' ? inhalt : JSON.stringify(inhalt)); };
    await neustart('SIGKILL', () => {
      const jetzt = Date.now(), alt = h => ({ ...gut, changedAt: jetzt - h * STUNDE, aliveAt: jetzt - h * STUNDE }), timer = { ...gut.session.timer, seconds: 100, running: true, speed: 5, snapshotAt: jetzt - 23 * STUNDE - 10000 };
      anlegen('LANGE2', { ...alt(23), sessionCode: 'LANGE2', session: { ...gut.session, timer, lastSnapshot: { ...gut.session.lastSnapshot, payload: { ...gut.session.lastSnapshot.payload, timer } } } });
      anlegen('ALT222', { ...alt(24.1), sessionCode: 'ALT222' }); anlegen('ALTB22', { ...alt(24.1), sessionCode: 'ALTB22' });
      fs.mkdirSync(path.join(ordner, 'ALTB22', 'images')); fs.writeFileSync(path.join(ordner, 'ALTB22', 'images', 'bild.png'), 'x');
      anlegen('KAPUTT', '{"formatVersion":1,"sess'); anlegen('LEER22', { formatVersion: 1, sessionCode: 'LEER22', changedAt: jetzt, aliveAt: jetzt, session: {} });
      anlegen('FREMD2', { ...gut, changedAt: jetzt }); anlegen('NEUER2', { ...gut, formatVersion: 99, sessionCode: 'NEUER2' });
      fs.writeFileSync(path.join(ordner, 'KAPUTT', 'uebung.json.1.1.tmp'), 'rest'); fs.utimesSync(path.join(ordner, 'KAPUTT', 'uebung.json.1.1.tmp'), new Date(jetzt - 25 * STUNDE), new Date(jetzt - 25 * STUNDE));
    });
    const kennt = {}; for (const c of [sessionCode, 'LANGE2', 'ALT222', 'ALTB22', 'KAPUTT', 'LEER22', 'FREMD2', 'NEUER2']) kennt[c] = (await anfrage(srv.basis, 'GET', `/api/sessions/${c}`, undefined, trainerToken)).status === 200;
    const liste = c => { try { return fs.readdirSync(path.join(ordner, c)).join(); } catch (_) { return null; } };
    pruefung('S-56', '–', '24 Stunden nach der letzten Änderung ist eine Übung gelöscht, ihre Bilder bleiben, jüngere werden geladen', kennt[sessionCode] && kennt.LANGE2 && !kennt.ALT222 && !kennt.ALTB22 && liste('ALT222') === null && liste('ALTB22') === 'images' && fs.existsSync(path.join(ordner, 'ALTB22', 'images', 'bild.png')), JSON.stringify([kennt, liste('ALT222'), liste('ALTB22')]));
    pruefung('S-57', '–', 'Beschädigte Dateien werden beiseitegelegt, neuere Formate nicht angetastet, der Start gelingt trotzdem', !kennt.KAPUTT && !kennt.LEER22 && !kennt.FREMD2 && !kennt.NEUER2 && ['KAPUTT', 'LEER22', 'FREMD2'].every(c => liste(c) === 'uebung.json.defekt') && liste('NEUER2') === 'uebung.json', JSON.stringify(['KAPUTT', 'LEER22', 'FREMD2', 'NEUER2'].map(liste)));
    const lang = await neu('UL-Lang'), zeit = (await lang.beitreten('LANGE2', 'trainer', '', trainerToken))?.restore?.payload?.timer;
    pruefung('S-58', '–', 'Nach langer Unterbrechung steht die Übungszeit beim zuletzt gespeicherten Wert', zeit?.running === false && zeit.seconds === 150, JSON.stringify(zeit));

    // Ein versehentlich doppelt gestarteter Server fasst die Dateien des laufenden nicht an.
    const stand = fs.readFileSync(datei, 'utf8'); let zweiterLief = true; try { const zweiter = spawn(process.execPath, ['--require', path.join(tmp, 'kein-browser.js'), path.join(tmp, 'server', 'server.js')], { cwd: tmp, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' }); await Promise.race([new Promise(ende => zweiter.once('exit', () => { zweiterLief = false; ende(); })), pause(5000)]); zweiter.kill(); } catch (_) {}
    // Nicht beschreibbar: Ein Ordner anstelle der Zieldatei lässt jedes Umbenennen scheitern (auch mit Administratorrechten).
    const s2 = (await anfrage(srv.basis, 'POST', '/api/sessions')).json, d2 = uebungsdatei(srv, s2.sessionCode); await pause(500); fs.rmSync(d2); fs.mkdirSync(path.join(d2, 'sperre'), { recursive: true });
    const u2 = await neu('UL-2', 'n_ul2'), t2 = await neu('TN-2', 'n_tn2'); await u2.beitreten(s2.sessionCode, 'trainer', '', s2.trainerToken); await t2.beitreten(s2.sessionCode, 'student', 'N-TN');
    u2.paket('FULL_SYNC', { dispatch, tokens: [zeichen('n_x')], drawings: [], vehicleStatuses: {}, incidentLog: [] });
    const meldungen = c => c.nachrichten.filter(m => m.kind === 'ERROR' && /nicht gespeichert/.test(m.message)).length;
    for (let i = 0; i < 90 && !meldungen(u2); i++) await pause(100); await pause(2500);
    ab = t2.nachrichten.length; u2.paket('TOKENS_SYNC', { changed: [{ ...zeichen('n_x'), label: 'Weiter' }] }); const laeuft = await t2.sync('TOKENS_SYNC', ab), einmal = meldungen(u2), tnSieht = meldungen(t2);
    fs.rmSync(d2, { recursive: true }); let geheilt = false; for (let i = 0; i < 40 && !geheilt; i++) { await pause(100); try { geheilt = lesen(d2).session.tokens[0][1].label === 'Weiter'; } catch (_) {} }
    pruefung('S-59', '–', 'Lässt sich nicht speichern, läuft die Übung weiter, die Übungsleitung erfährt es einmal, danach wird wieder gespeichert', !!laeuft && einmal === 1 && tnSieht === 0 && geheilt, JSON.stringify([!!laeuft, einmal, tnSieht, geheilt]));
    pruefung('S-60', '–', 'Ein versehentlich doppelt gestarteter Server beendet sich, ohne die gespeicherte Übung anzufassen', !zweiterLief && fs.readFileSync(datei, 'utf8').length === stand.length && lesen(datei).session.tokens.length === 2, JSON.stringify([zweiterLief]));
    // Beschädigter Datenrahmen: Nur diese Verbindung endet, der Server und alle anderen laufen weiter.
    u2.roh(null); t2.paket('TOKENS_SYNC', { changed: [null], removed: null }); await pause(200); const trotzUnsinn = u2.ws.readyState === WebSocket.OPEN && t2.ws.readyState === WebSocket.OPEN;
    const zu = new Promise(ok => t2.ws.once('close', () => ok(true))); t2.ws.on('error', () => {}); t2.ws._socket.write(Buffer.from([0xff, 0xff, 1, 2, 3, 4, 5, 6]));
    const getrennt = await Promise.race([zu, pause(3000).then(() => false)]); await pause(300); const wieder = await neu('TN-2b', 'n_tn2').then(c => c.beitreten(s2.sessionCode, 'student', 'N-TN')).catch(() => null);
    pruefung('S-61', '–', 'Unverständliche Nachrichten beenden den Server nicht, beschädigte Daten trennen nur das betroffene Gerät, der Server läuft weiter und das Gerät kann wieder beitreten', trotzUnsinn && getrennt && srv.proc.exitCode === null && u2.ws.readyState === WebSocket.OPEN && wieder?.kind === 'JOIN_ACK', JSON.stringify([getrennt, srv.proc.exitCode, wieder?.kind]));
  } finally {
    offen.forEach(c => c.abbrechen()); srv.proc.kill('SIGKILL'); await pause(200); fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------- Prüfungen */
async function hauptprogramm() {
  console.log('Synchronisationsprüfung – Digitale Planübungsplatte\nServer wird in einer temporären Kopie gestartet …\n');
  const srv = await serverStarten();
  const clients = [];
  const neu = async (name, senderId) => { const c = new Client(name, srv.basisWs, senderId); await c.verbinden(); clients.push(c); return c; };
  try {
    const vt = (await anfrage(srv.basis, 'GET', '/api/vehicle-types')).json?.vehicleTypes?.map(x => x.id) || [];
    const fz = i => vt[i % Math.max(vt.length, 1)] || 'hlf20';
    const org = { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: 's_vic' },
      vehicles: [
        { id: 's_v1', symbolId: fz(3), callSign: '8-44-1', leaderEnabled: true, defaultStrength: { leaders: 1, crew: 8, pa: 4 } },
        { id: 's_v2', symbolId: fz(5), callSign: '8-23-1', leaderEnabled: true, defaultStrength: { leaders: 1, crew: 5, pa: 2 } },
        { id: 's_v3', symbolId: fz(8), callSign: '8-34-1', leaderEnabled: true, defaultStrength: { leaders: 1, crew: 2, pa: 0 } },
        { id: 's_vic', symbolId: fz(0), callSign: '8-11-1', leaderEnabled: false, defaultStrength: { leaders: 1, crew: 1, pa: 0 } }],
      units: [{ id: 's_u1', name: 'Sync-Löschzug', type: 'zug', vehicleIds: ['s_v1', 's_v2'], leaderEnabled: true }] };
    const { sessionCode, trainerToken } = (await anfrage(srv.basis, 'POST', '/api/sessions')).json || {};
    if (!sessionCode) throw new Error('Sitzung konnte nicht angelegt werden.');
    const orgAntwort = await anfrage(srv.basis, 'PUT', '/api/organization', { organization: org }, trainerToken);
    // S-40 läuft im Hintergrund mit: Dieses Fenster antwortet dem Server nicht mehr (Netzausfall ohne Abmeldung).
    const stumm = new Client('Stumm', srv.basisWs);
    await new Promise((ok, no) => { stumm.ws = new WebSocket(srv.basisWs, { autoPong: false }); stumm.ws.once('open', ok); stumm.ws.once('error', no); });
    const stummGetrennt = new Promise(ok => stumm.ws.once('close', () => ok(true)));
    stumm.roh({ kind: 'JOIN', sessionCode, role: 'observer', senderId: stumm.senderId });
    if (orgAntwort.status !== 200) throw new Error(`Testorganisation konnte nicht angelegt werden (HTTP ${orgAntwort.status}).`);

    // Aufbau: Übungsleitung, EL, Einheitsführer, Fahrzeugführer A, Teilnehmer mit Observer-Rolle
    let ul = await neu('UL'); const ulId = ul.senderId;
    if ((await ul.beitreten(sessionCode, 'trainer', '', trainerToken))?.kind !== 'JOIN_ACK') throw new Error('Übungsleitung konnte nicht beitreten.');
    const tn = {};
    for (const [k, name] of [['el', 'Sync-EL'], ['einfu', 'Sync-EinFü'], ['fza', 'Sync-FzFü-A'], ['obs', 'Sync-Observer']]) {
      tn[k] = await neu(k); const ack = await tn[k].beitreten(sessionCode, 'student', name);
      if (ack?.kind !== 'JOIN_ACK') throw new Error(`Beitritt ${name} fehlgeschlagen: ${ack?.message}`);
    }
    const zuweisen = async (c, role, targetId) => { const ab = c.nachrichten.length; ul.roh({ kind: 'ROLE_ASSIGN', participantId: c.senderId, role, targetId }); return c.warteAuf(m => m.kind === 'ROLE_ASSIGNED', WARTEZEIT_MS, ab); };
    if (![await zuweisen(tn.el, 'incident_commander', null), await zuweisen(tn.einfu, 'unit_leader', 's_u1'), await zuweisen(tn.fza, 'vehicle_leader', 's_v1'), await zuweisen(tn.obs, 'observer', null)].every(Boolean)) throw new Error('Rollenzuweisung fehlgeschlagen.');

    // Einsatz: Lage, Alarm, laufender Timer mit Faktor 5
    const dispatch = { keyword: 'B3 – Sync-Prüfung', address: 'Prüfweg 1', unitIds: ['s_u1'], vehicleIds: ['s_vic'], units: {} };
    ul.paket('FULL_SYNC', { dispatch, tokens: [{ uid: 's_haz', symbolId: 'vu', lat: 50.0002, lng: 8.0002, hidden: false, label: 'VU', ownerRole: 'trainer' }], drawings: [{ id: 's_draw', type: 'bline', points: [[50, 8], [50.001, 8.001]], owner: 'trainer' }], vehicleStatuses: {}, vehicleStrengths: {}, incidentLog: [{ type: 'status', time: '10:00:00', actor: 'Übungsleitung', text: 'Erste Lagemeldung' }], timer: { running: true, seconds: 0, speed: 5, snapshotAt: Date.now() } });
    let ab = tn.fza.nachrichten.length;
    ul.paket('ALARM_RECEIVED', { dispatch, timerSpeed: 5 });
    await tn.fza.sync('ALARM_RECEIVED', ab);
    ab = ul.nachrichten.length;
    tn.fza.paket('TOKEN_ADDED', { token: { uid: 's_tok_v1', symbolId: fz(3), vehicleId: 's_v1', source: 'dispatch_hud', lat: 50.01, lng: 8.01 } });
    await ul.sync('TOKEN_ADDED', ab);
    ab = ul.nachrichten.length;
    tn.fza.paket('TOKEN_MOVED', { uid: 's_tok_v1', x: 10, y: 20, lat: 50.0155, lng: 8.0155, final: true });
    await ul.sync('TOKEN_MOVED', ab);

    console.log('── Einsatzprotokoll');
    // S-01 Alarmquittung wird protokolliert
    ab = ul.nachrichten.length;
    tn.fza.paket('STUDENT_ALARM_ACK', { keyword: dispatch.keyword });
    const quittung = await ul.sync('INCIDENT_LOG_SYNC', ab, p => (p.payload?.incidentLog || []).some(e => e.type === 'alarm_ack' && e.actor === 'Sync-FzFü-A'));
    pruefung('S-01', 'AT-05.05', 'Alarmquittung eines Teilnehmers erscheint im Einsatzprotokoll', !!quittung);

    // S-02 Lagemeldung der Übungsleitung ersetzt das Protokoll der Teilnehmer nicht
    ab = tn.el.nachrichten.length;
    ul.paket('STATUS_REPORT_ADDED', { incidentLog: [{ type: 'status', time: '10:05:00', actor: 'Übungsleitung', text: 'Funkmeldung erfasst' }] });
    const lage = await tn.el.sync('STATUS_REPORT_ADDED', ab);
    const lageLog = lage?.packet?.payload?.incidentLog || [];
    pruefung('S-02', 'AT-07.07', 'Funkmeldung der Übungsleitung kommt bei Teilnehmern mit vollständigem Protokoll an', lageLog.some(e => e.text === 'Erste Lagemeldung') && lageLog.some(e => e.text === 'Funkmeldung erfasst') && lageLog.some(e => e.type === 'alarm_ack'), `${lageLog.length} Einträge empfangen`);

    // S-62 Alarmstufenerhöhung: neues Stichwort gilt für alle, aber nur zusammen mit dem passenden Protokolleintrag
    const erhoehen = async (time, eintrag, keyword) => { const abUl = ul.nachrichten.length, abTn = tn.fza.nachrichten.length; tn.el.paket('STATUS_REPORT_ADDED', { incidentLog: [{ time, actor: 'Sync-EL', ...eintrag }], keyword }); return [await ul.sync('STATUS_REPORT_ADDED', abUl), await tn.fza.sync('STATUS_REPORT_ADDED', abTn)].map(p => p?.packet ? p.packet.payload.keyword ?? '-' : 'nichts').join(); };
    const stichworte = [await erhoehen('10:05:10', { type: 'status', text: 'Ohne Erhöhung' }, 'B4 – Gefälscht'), await erhoehen('10:05:20', { type: 'alarmlevel', from: 'B3', to: 'B4' }, 'H1 – Gefälscht'), await erhoehen('10:05:30', { type: 'alarmlevel', from: 'B3', to: 'B4' }, 'B4 – Sync-Prüfung')];
    pruefung('S-62', 'AT-07.07', 'Alarmstufenerhöhung eines Teilnehmers bringt das neue Stichwort zu allen, unpassende Stichworte verwirft der Server', stichworte.join('|') === '-,-|-,-|B4 – Sync-Prüfung,B4 – Sync-Prüfung', stichworte.join(' | '));

    // S-03 Nachalarm erscheint in den Protokollen aller Teilnehmer
    ab = tn.fza.nachrichten.length;
    tn.el.paket('REALARM_REQUESTED', { vehicleIds: ['s_v3'], unitIds: [], units: {}, seconds: 60, endsAt: Date.now() + 60000, incidentLog: [{ type: 'realarm', time: '10:06:00', actor: 'Sync-EL', vehicleIds: ['s_v3'], unitIds: [], units: {} }] });
    const nachalarm = await tn.fza.sync('INCIDENT_LOG_SYNC', ab, p => (p.payload?.incidentLog || []).some(e => e.type === 'realarm'));
    pruefung('S-03', 'AT-07.10', 'Nachalarm des EL erscheint auch im Protokoll eines anderen Teilnehmers', !!nachalarm);

    console.log('── Aufträge und Wiederverbindung von Teilnehmenden');
    // S-04 Offener Auftrag nach Neuladen
    ab = tn.einfu.nachrichten.length;
    tn.el.paket('ASSIGNMENT_CREATED', { id: 's_auftrag_1', text: 'Menschenrettung über Treppenraum', recipientId: tn.einfu.senderId, requiresAck: true });
    const auftrag = await tn.einfu.sync('ASSIGNMENT_CREATED', ab);
    ab = tn.el.nachrichten.length;
    tn.einfu.paket('ASSIGNMENT_ACK', { id: 's_auftrag_1', communicationMessage: auftrag?.packet?.payload?.communicationMessage });
    await tn.el.sync('ASSIGNMENT_ACK', ab);
    tn.einfu.abbrechen(); await pause(150);
    const einfuNeu = await neu('einfu_neu', tn.einfu.senderId);
    const einfuAck = await einfuNeu.beitreten(sessionCode, 'student', 'Sync-EinFü');
    const wiederAuftrag = (einfuAck?.communicationMessages || []).find(m => m.id === 's_auftrag_1');
    pruefung('S-04', 'AT-10.06', 'Teilnehmer erhält nach Neuladen seinen bestätigten Auftrag zurück', wiederAuftrag?.status === 'acknowledged', wiederAuftrag ? `Status: ${wiederAuftrag.status}` : 'Auftrag fehlt im JOIN_ACK');
    tn.einfu = einfuNeu;

    // S-05 Neuladen, während die alte Verbindung noch offen ist
    const abUl = ul.nachrichten.length;
    const fzaZweit = await neu('fza_zweit', tn.fza.senderId);
    const fzaAck = await fzaZweit.beitreten(sessionCode, 'student', 'Sync-FzFü-A');
    await pause(400);
    const abgemeldet = ul.nachrichten.slice(abUl).some(m => m.kind === 'PRESENCE_LEAVE' && m.senderId === tn.fza.senderId);
    pruefung('S-05', 'AT-10.06', 'Neuladen bei noch offener Altverbindung wird angenommen, ohne Abmeldung bei der Übungsleitung', fzaAck?.kind === 'JOIN_ACK' && !abgemeldet, fzaAck?.kind === 'JOIN_ACK' ? (abgemeldet ? 'Übungsleitung erhielt PRESENCE_LEAVE' : '') : `Antwort: ${fzaAck?.message}`);
    tn.fza = fzaZweit;

    // S-06 Später Beitritt erhält den aktuellen Gesamtstand
    const spaet = await neu('spaet');
    const abSpaet = spaet.nachrichten.length;
    await spaet.beitreten(sessionCode, 'student', 'Sync-Spät');
    const stand = (await spaet.sync('FULL_SYNC', abSpaet))?.packet?.payload || {};
    const v1 = (stand.tokens || []).find(t => t.uid === 's_tok_v1');
    pruefung('S-06', 'AT-10.04', 'Später Beitritt erhält Fahrzeugposition, Zeichnungen und Protokoll in aktuellem Stand', v1?.lat === 50.0155 && (stand.drawings || []).length === 1 && (stand.incidentLog || []).some(e => e.type === 'realarm'), v1 ? `Fahrzeug bei ${v1.lat}` : 'Fahrzeug fehlt');
    pruefung('S-07', 'AT-05.07', 'Später Beitritt erhält laufenden Timer mit Zeitfaktor', stand.timer?.running === true && stand.timer?.speed === 5, JSON.stringify(stand.timer || null));

    // S-08 Observer-Rolle erhält nach Wiederverbindung die Teilnehmerliste
    tn.obs.abbrechen(); await pause(150);
    const obsNeu = await neu('obs_neu', tn.obs.senderId);
    const abObs = obsNeu.nachrichten.length;
    await obsNeu.beitreten(sessionCode, 'student', 'Sync-Observer');
    const liste = await obsNeu.warteAuf(m => m.kind === 'PRESENCE_LIST', WARTEZEIT_MS, abObs);
    const namen = (liste?.participants || []).map(p => p.username);
    pruefung('S-08', 'AT-10.05', 'Teilnehmer mit Observer-Rolle erhält nach Wiederverbindung die Teilnehmerliste', ['Sync-EL', 'Sync-EinFü', 'Sync-FzFü-A'].every(n => namen.includes(n)), namen.join(', ') || 'keine Liste');
    const doppelt = namen.length !== new Set(namen).size;
    pruefung('S-09', 'AT-10.05', 'Teilnehmerliste enthält keine Altverbindungen doppelt', !doppelt, doppelt ? namen.join(', ') : '');

    console.log('── Timer');
    // S-10 Pause wird an Teilnehmer verteilt und im Gesamtstand gehalten
    ab = tn.el.nachrichten.length;
    ul.paket('FULL_SYNC', { dispatch, tokens: stand.tokens, drawings: stand.drawings, vehicleStatuses: stand.vehicleStatuses, vehicleStrengths: stand.vehicleStrengths, incidentLog: stand.incidentLog, timer: { running: false, seconds: 300, speed: 15, snapshotAt: Date.now() } });
    const pauseAnEl = await tn.el.sync('FULL_SYNC', ab);
    pruefung('S-10', 'AT-05.07', 'Pausierter Timer (300 s, Faktor 15) kommt bei Teilnehmern an', pauseAnEl?.packet?.payload?.timer?.running === false && pauseAnEl?.packet?.payload?.timer?.speed === 15);

    console.log('── Neuladen der Übungsleitung');
    // S-11 Übungsleitung lädt neu: Server liefert den laufenden Stand zurück
    ul.abbrechen(); await pause(150);
    ul = await neu('UL_neu', ulId);
    const wieder = await ul.beitreten(sessionCode, 'trainer', '', trainerToken);
    const r = wieder?.restore?.payload || {};
    pruefung('S-11', 'AT-10.07', 'Übungsleitung erhält nach Neuladen den laufenden Stand (Lage, Fahrzeuge, Protokoll, Einsatz)', wieder?.kind === 'JOIN_ACK' && (r.tokens || []).some(t => t.uid === 's_tok_v1' && t.lat === 50.0155) && (r.incidentLog || []).length >= 4 && r.dispatch?.keyword === dispatch.keyword, wieder?.kind === 'JOIN_ACK' ? `${(r.tokens || []).length} Zeichen, ${(r.incidentLog || []).length} Protokolleinträge` : `Antwort: ${wieder?.message}`);
    pruefung('S-12', 'AT-10.07', 'Wiederhergestellter Timer behält Pause und Zeitfaktor', r.timer?.running === false && r.timer?.seconds === 300 && r.timer?.speed === 15, JSON.stringify(r.timer || null));
    const zweiteUl = await neu('UL_fremd');
    const fremd = await zweiteUl.beitreten(sessionCode, 'trainer', '', trainerToken);
    pruefung('S-13', 'AT-01.07', 'Zweite Übungsleitung (anderes Fenster) wird weiterhin abgelehnt', fremd?.kind === 'ERROR', fremd?.message || '');

    console.log('── Beitritt mit falschen Daten');
    const falsch = await neu('falsch');
    const falschAck = await falsch.beitreten('XXXXXX', 'student', 'Irgendwer');
    pruefung('S-14', 'AT-01.06', 'Beitritt mit falschem Übungscode wird abgelehnt', falschAck?.kind === 'ERROR', falschAck?.message || '');
    const dublette = await neu('dublette');
    const dublAck = await dublette.beitreten(sessionCode, 'student', 'Sync-EL');
    pruefung('S-15', 'AT-01.06', 'Beitritt mit bereits verbundenem Namen (anderes Gerät) wird abgelehnt', dublAck?.kind === 'ERROR', dublAck?.message || '');

    // S-19 Zweiter Tab im selben Browser: gleiche Teilnehmer-ID, andere Seite
    const tab1 = await neu('tab1'); await tab1.beitreten(sessionCode, 'student', 'Sync-Tab', undefined, 'seite_1');
    const tab2 = await neu('tab2', tab1.senderId);
    const tab2Ack = await tab2.beitreten(sessionCode, 'student', 'Sync-Tab', undefined, 'seite_2', 4000);
    await pause(300);
    pruefung('S-19', 'AT-01.06b', 'Zweiter Tab im selben Browser mit gleichem Namen wird abgelehnt, der erste bleibt verbunden', tab2Ack?.kind === 'ERROR' && tab1.ws.readyState === WebSocket.OPEN && !tab1.nachrichten.some(m => m.code === 'REPLACED'), tab2Ack?.message || '');
    // S-20 Antwortet die alte Seite nicht mehr (Absturz, Netzabbruch), wird sie ersetzt
    tab1.ws._socket.pause();
    const tab3 = await neu('tab3', tab1.senderId);
    const tab3Ack = await tab3.beitreten(sessionCode, 'student', 'Sync-Tab', undefined, 'seite_3', 4000);
    pruefung('S-20', 'AT-10.06', 'Nicht mehr antwortende Altverbindung wird durch die neue Seite ersetzt', tab3Ack?.kind === 'JOIN_ACK', tab3Ack?.message || '');
    // S-21 Wiederverbindung derselben Seite bei noch offener Altverbindung ohne Ablehnung
    const tab4 = await neu('tab4', tab1.senderId);
    const tab4Ack = await tab4.beitreten(sessionCode, 'student', 'Sync-Tab', undefined, 'seite_3');
    pruefung('S-21', 'AT-10.05', 'Wiederverbindung derselben Seite wird sofort angenommen', tab4Ack?.kind === 'JOIN_ACK', tab4Ack?.message || '');

    console.log('── Lageänderungen der Übungsleitung');
    // S-22/S-23 Einzeländerungen ohne Gesamtabgleich müssen das Neuladen überstehen
    ab = tn.el.nachrichten.length;
    ul.paket('TOKEN_ADDED', { token: { uid: 's_tok_ul', symbolId: 'vu', lat: 50.1, lng: 8.1, ownerRole: 'trainer' }, tokens: null });
    ul.paket('TOKEN_MOVED', { uid: 's_tok_v1', x: 5, y: 6, lat: 50.0777, lng: 8.0777, final: true });
    await tn.el.sync('TOKEN_MOVED', ab);
    ul.abbrechen(); await pause(150);
    ul = await neu('UL_neu2', ulId);
    const r2 = (await ul.beitreten(sessionCode, 'trainer', '', trainerToken))?.restore?.payload || {};
    const bewegt = (r2.tokens || []).find(t => t.uid === 's_tok_v1');
    pruefung('S-22', 'AT-10.07a', 'Verschiebungen und neue Zeichen der Übungsleitung bleiben nach dem Neuladen erhalten', bewegt?.lat === 50.0777 && (r2.tokens || []).some(t => t.uid === 's_tok_ul'), `Fahrzeug bei ${bewegt?.lat}`);
    ab = tn.el.nachrichten.length;
    ul.paket('TOKENS_SYNC', { changed: [], removed: ['s_tok_ul'] });
    await tn.el.sync('TOKENS_SYNC', ab);
    const spaet2 = await neu('spaet2'); const abS2 = spaet2.nachrichten.length;
    await spaet2.beitreten(sessionCode, 'student', 'Sync-Spät-2');
    const stand2 = (await spaet2.sync('FULL_SYNC', abS2))?.packet?.payload || {};
    pruefung('S-23', 'AT-10.04', 'Von der Übungsleitung gelöschte Zeichen erscheinen bei spätem Beitritt nicht mehr', (stand2.tokens || []).length > 0 && !(stand2.tokens || []).some(t => t.uid === 's_tok_ul'));

    console.log('── Einzeländerungen an Zeichen');
    const serverstand = async name => { const c = await neu(name), von = c.nachrichten.length; await c.beitreten(sessionCode, 'student', name); const p = (await c.sync('FULL_SYNC', von))?.packet?.payload; c.schliessen(); return new Map((p?.tokens || []).map(t => [t.uid, t])); };
    // S-27 Gleichzeitig: Bewegung durch Fahrzeugführer, Beschriftung durch Übungsleitung am selben Fahrzeug
    ab = ul.nachrichten.length; const abTn = tn.fza.nachrichten.length;
    ul.paket('TOKENS_SYNC', { changed: [{ uid: 's_tok_v1', label: 'Neuer Text' }], removed: [] });
    tn.fza.paket('TOKEN_MOVED', { uid: 's_tok_v1', x: 1, y: 2, lat: 50.0333, lng: 8.0333, final: true });
    const bestaetigt = await tn.fza.sync('TOKEN_MOVED', abTn, p => p.senderId === tn.fza.senderId); await ul.sync('TOKENS_SYNC', ab);
    let zeichenstand = await serverstand('Sync-Stand-1');
    pruefung('S-27', 'AT-10.04', 'Gleichzeitige Änderungen am selben Zeichen bleiben beide erhalten', zeichenstand.get('s_tok_v1')?.label === 'Neuer Text' && zeichenstand.get('s_tok_v1')?.lat === 50.0333, JSON.stringify([zeichenstand.get('s_tok_v1')?.label, zeichenstand.get('s_tok_v1')?.lat]));
    pruefung('S-28', 'AT-10.04', 'Absender erhält seine eigene Änderung als Bestätigung zurück', !!bestaetigt);
    // S-29 Unverändert mitgesendete Zeichen (Timer, Beitritt) überschreiben den Serverstand nicht
    ab = tn.el.nachrichten.length;
    ul.paket('FULL_SYNC', { ...r2, keepTokens: true, tokens: (r2.tokens || []).map(t => ({ ...t, lat: 1, lng: 1 })) });
    const timerSync = await tn.el.sync('FULL_SYNC', ab);
    zeichenstand = await serverstand('Sync-Stand-2');
    pruefung('S-29', 'AT-10.04', 'Timer- und Beitrittsabgleich überschreibt keine Verschiebungen', zeichenstand.get('s_tok_v1')?.lat === 50.0333 && timerSync?.packet?.payload?.tokens?.find(t => t.uid === 's_tok_v1')?.lat === 50.0333);
    // S-30 Teiländerung an einem gelöschten Zeichen legt es nicht wieder an, der Absender wird benachrichtigt
    ab = ul.nachrichten.length;
    ul.paket('TOKENS_SYNC', { changed: [{ uid: 's_tok_ul', label: 'Wiedergänger' }], removed: [] });
    const weg = await ul.sync('TOKENS_SYNC', ab, p => p.payload?.correction === true);
    zeichenstand = await serverstand('Sync-Stand-3');
    pruefung('S-30', 'AT-10.04', 'Gelöschtes Zeichen kehrt durch eine gleichzeitige Änderung nicht zurück', !zeichenstand.has('s_tok_ul') && weg?.packet?.payload?.removed?.includes('s_tok_ul'));
    // S-31 Nach einer Störung erneut gesendetes Aufstellen erzeugt weder Doppelung noch Rücksprung
    ab = tn.fza.nachrichten.length;
    tn.fza.paket('TOKEN_ADDED', { token: { uid: 's_tok_v1', symbolId: fz(3), vehicleId: 's_v1', source: 'dispatch_hud', lat: 50.01, lng: 8.01 } });
    const erneut = await tn.fza.sync('TOKENS_SYNC', ab, p => p.payload?.correction === true);
    pruefung('S-31', 'AT-10.05', 'Erneut gesendetes Aufstellen wird bestätigt, ohne den Stand zurückzusetzen', erneut?.packet?.payload?.changed?.[0]?.lat === 50.0333 && !tn.fza.nachrichten.slice(ab).some(m => m.kind === 'ERROR'));

    // S-32/S-33 Der Server speichert und verteilt nur Koordinaten, auch wenn ein Fenster Bildschirmpunkte mitschickt
    ab = tn.el.nachrichten.length;
    ul.paket('TOKEN_ADDED', { token: { uid: 's_tok_xy', symbolId: 'vu', x: 7, y: 8, lat: 50.2, lng: 8.2, ownerRole: 'trainer' } });
    ul.paket('TOKENS_SYNC', { changed: [{ uid: 's_tok_xy', x: 9, y: 9, label: 'nur Koordinaten' }], removed: [] });
    ul.paket('DRAWINGS_SYNC', { removed: [], changed: [{ id: 's_dz', type: 'pen', ownerRole: 'trainer', points: [{ x: 1, y: 2, lat: 50.1, lng: 8.1 }, { x: 3, y: 4, lat: 50.2, lng: 8.2 }] }] });
    ul.paket('TOKEN_MOVED', { uid: 's_tok_xy', x: 5, y: 6, lat: 50.3, lng: 8.3, final: true });
    await tn.el.sync('TOKEN_MOVED', ab);
    const spaetXy = await neu('spaetXy'), abXy = spaetXy.nachrichten.length;
    await spaetXy.beitreten(sessionCode, 'student', 'Sync-Spät-XY');
    const standXy = (await spaetXy.sync('FULL_SYNC', abXy))?.packet?.payload || {}, xy = JSON.stringify([tn.el.nachrichten.slice(ab), standXy]).match(/"(x|y)":/g) || [];
    pruefung('S-32', 'AT-10.04', 'Server speichert und verteilt keine Bildschirmpunkte', xy.length === 0 && standXy.drawings?.find(d => d.id === 's_dz')?.points?.[1]?.lat === 50.2 && standXy.tokens?.find(t => t.uid === 's_tok_xy')?.lat === 50.3, `${xy.length} gefunden`);
    ab = ul.nachrichten.length;
    ul.paket('TOKEN_MOVED', { uid: 's_tok_xy', x: 5, y: 6, final: true });
    const ohneOrt = await ul.sync('TOKENS_SYNC', ab, p => p.payload?.correction === true);
    pruefung('S-33', 'AT-10.04', 'Verschiebung ohne Koordinaten wird abgelehnt, die Position bleibt', ohneOrt?.packet?.payload?.changed?.[0]?.lat === 50.3);
    spaetXy.schliessen();

    // S-34 bis S-37 Zeichnungen einzeln
    const zeichnungsstand = async name => { const c = await neu(name), von = c.nachrichten.length; await c.beitreten(sessionCode, 'student', name); const p = (await c.sync('FULL_SYNC', von))?.packet?.payload; c.schliessen(); return (p?.drawings || []).map(d => d.id); };
    const strich = id => ({ id, type: 'pen', points: [{ lat: 50.1, lng: 8.1 }, { lat: 50.2, lng: 8.2 }] });
    ab = ul.nachrichten.length; const abZ = tn.fza.nachrichten.length;
    ul.paket('DRAWINGS_SYNC', { changed: [{ ...strich('s_z_ul'), ownerRole: 'trainer' }], removed: [] });
    tn.fza.paket('DRAWINGS_SYNC', { changed: [strich('s_z_tn')], removed: [] });
    await ul.sync('DRAWINGS_SYNC', ab, p => p.payload?.changed?.[0]?.id === 's_z_tn');
    const zBestaetigt = await tn.fza.sync('DRAWINGS_SYNC', abZ, p => p.senderId === tn.fza.senderId);
    let zStand = await zeichnungsstand('Sync-Zeichnung-1');
    pruefung('S-34', 'AT-06.05', 'Gleichzeitig gesendete Zeichnungen bleiben beide erhalten, der Absender erhält die Bestätigung', zStand.includes('s_z_ul') && zStand.includes('s_z_tn') && !!zBestaetigt, zStand.join(', '));
    // Timer-Abgleich mit veralteter Zeichnungsliste
    ab = tn.el.nachrichten.length;
    ul.paket('FULL_SYNC', { ...r2, keepTokens: true, drawings: [] });
    const zTimer = await tn.el.sync('FULL_SYNC', ab); zStand = await zeichnungsstand('Sync-Zeichnung-2');
    pruefung('S-35', 'AT-06.05', 'Timer- und Beitrittsabgleich löscht keine Zeichnungen', zStand.includes('s_z_tn') && !!zTimer?.packet?.payload?.drawings?.some(d => d.id === 's_z_tn'), zStand.join(', '));
    // Gelöschte Zeichnung kehrt durch erneutes Senden nicht zurück
    ab = tn.fza.nachrichten.length;
    ul.paket('DRAWINGS_SYNC', { changed: [], removed: ['s_z_tn'] }); await tn.fza.sync('DRAWINGS_SYNC', ab);
    tn.fza.paket('DRAWINGS_SYNC', { changed: [strich('s_z_tn')], removed: [] });
    const zWeg = await tn.fza.sync('DRAWINGS_SYNC', ab, p => p.payload?.correction === true); zStand = await zeichnungsstand('Sync-Zeichnung-3');
    pruefung('S-36', 'AT-06.05', 'Gelöschte Zeichnung kehrt durch erneutes Senden nicht zurück', !zStand.includes('s_z_tn') && !!zWeg?.packet?.payload?.removed?.includes('s_z_tn'), zStand.join(', '));
    // Fenster mit altem Programmstand senden die ganze Liste
    ab = ul.nachrichten.length;
    ul.paket('DRAWINGS_SYNC', { drawings: [] });
    const zAlt = await ul.sync('DRAWINGS_SYNC', ab, p => p.payload?.correction === true); zStand = await zeichnungsstand('Sync-Zeichnung-4');
    pruefung('S-37', 'AT-06.05', 'Vollständige Zeichnungsliste wird nicht mehr angenommen, der Stand bleibt', zStand.includes('s_z_ul') && !!zAlt?.packet?.payload?.changed?.some(d => d.id === 's_z_ul'), zStand.join(', '));

    // S-38/S-39 Lebenszeichen und erneut gesendete Pakete
    ab = ul.nachrichten.length;
    ul.roh({ kind: 'PING', id: 7 });
    pruefung('S-38', 'AT-10.05', 'Server beantwortet das Lebenszeichen des Browsers', (await ul.warteAuf(m => m.kind === 'PONG', WARTEZEIT_MS, ab))?.id === 7);
    ab = ul.nachrichten.length;
    const doppelt39 = { senderId: tn.fza.senderId, senderRole: 'student', type: 'STUDENT_ALARM_ACK', payload: { keyword: 'Doppelt' }, messageId: 's_doppelt', ts: Date.now() };
    for (let i = 0; i < 2; i++) tn.fza.roh({ kind: 'SYNC', sessionCode, packet: doppelt39 });
    tn.fza.roh({ kind: 'PING', id: 8 }); await tn.fza.warteAuf(m => m.kind === 'PONG' && m.id === 8); await pause(100);
    const mal = ul.nachrichten.slice(ab).filter(m => m.packet?.messageId === 's_doppelt').length;
    pruefung('S-39', 'AT-10.05', 'Nach einer Störung erneut gesendetes Paket wird nur einmal verarbeitet', mal === 1, `${mal}-mal verteilt`);

    // S-41 bis S-43 Störung der Übungsleitung: Ereignisse der Teilnehmenden gehen nicht verloren
    const ulAlt = await new Promise(async ok => { ul.abbrechen(); await pause(200); const c = await neu('UL-Wieder', ul.senderId); ok({ c, ack: await c.beitreten(sessionCode, 'trainer', '', trainerToken) }); });
    const seqVorher = ulAlt.ack?.seq;
    ulAlt.c.abbrechen(); await pause(200);
    tn.el.paket('STATUS_REPORT_ADDED', { incidentLog: [{ type: 'status', time: '12:34:56', text: 'Lage waehrend Stoerung' }] });
    tn.fza.paket('DRAWINGS_SYNC', { changed: [strich('s_z_stoerung')], removed: [] });
    tn.fza.paket('VEHICLE_STATUS_CHANGED', { code: 5, vehicleId: 's_v1' });
    await pause(300);
    const ulNeu = await neu('UL-Zurueck', ul.senderId);
    ulNeu.sessionCode = sessionCode; ulNeu.rolle = 'trainer';
    ulNeu.roh({ kind: 'JOIN', sessionCode, role: 'trainer', senderId: ul.senderId, trainerToken, lastSeq: seqVorher });
    const zurueck = await ulNeu.warteAuf(m => m.kind === 'JOIN_ACK');
    const typen = (zurueck?.missed || []).map(e => e.packet.type).join();
    pruefung('S-41', 'AT-10.05', 'Übungsleitung erhält nach einer Störung die verpassten Ereignisse in richtiger Reihenfolge', typen === 'STATUS_REPORT_ADDED,DRAWINGS_SYNC,VEHICLE_STATUS_CHANGED' && zurueck.missed.every(e => e.ageMs >= 0 && e.packet.senderName), typen);
    ab = tn.el.nachrichten.length; let abNeu = ulNeu.nachrichten.length;
    ulNeu.paket('FULL_SYNC', { ...r2, keepTokens: true, incidentLog: [], vehicleStatuses: { s_v1: 1 } });
    const nachStoerung = (await tn.el.sync('FULL_SYNC', ab))?.packet?.payload, korrektur = await ulNeu.sync('INCIDENT_LOG_SYNC', abNeu);
    pruefung('S-42', 'AT-10.05', 'Veralteter Stand der Übungsleitung löscht weder Einsatzprotokoll noch Fahrzeugstatus', nachStoerung?.vehicleStatuses?.s_v1 === 5 && [nachStoerung, korrektur?.packet?.payload].every(p => p?.incidentLog?.some(e => e.text === 'Lage waehrend Stoerung')), `Status ${nachStoerung?.vehicleStatuses?.s_v1}`);
    ulNeu.roh({ kind: 'PING', id: 1, seq: zurueck?.seq }); await ulNeu.warteAuf(m => m.kind === 'PONG');
    ulNeu.abbrechen(); await pause(200);
    const ulWieder = await neu('UL-Bestaetigt', ul.senderId);
    ulWieder.sessionCode = sessionCode; ulWieder.rolle = 'trainer';
    ulWieder.roh({ kind: 'JOIN', sessionCode, role: 'trainer', senderId: ul.senderId, trainerToken, lastSeq: seqVorher });
    const erneut43 = await ulWieder.warteAuf(m => m.kind === 'JOIN_ACK');
    pruefung('S-43', 'AT-10.05', 'Bestätigte Ereignisse werden nicht erneut geliefert', Array.isArray(erneut43?.missed) && erneut43.missed.length === 0, `${erneut43?.missed?.length} Ereignisse`);
    // S-44 Empfangen, aber noch nicht im Browser gesichert: bleibt für ein Neuladen gemerkt
    ulWieder.roh({ kind: 'PING', id: 2, seq: erneut43?.seq }); await ulWieder.warteAuf(m => m.kind === 'PONG' && m.id === 2);
    tn.fza.paket('DRAWINGS_SYNC', { changed: [strich('s_z_ungesichert')], removed: [] }); await pause(200);
    ulWieder.abbrechen(); await pause(200);
    const anmelden44 = async (name, zusatz) => { const c = await neu(name, ul.senderId); c.sessionCode = sessionCode; c.rolle = 'trainer'; c.roh({ kind: 'JOIN', sessionCode, role: 'trainer', senderId: ul.senderId, trainerToken, ...zusatz }); return [c, await c.warteAuf(m => m.kind === 'JOIN_ACK')]; };
    const [c44, verbunden44] = await anmelden44('UL-Verbunden', { lastSeq: erneut43.seq + 1, savedSeq: erneut43.seq }); c44.abbrechen(); await pause(200);
    const [d44, geladen44] = await anmelden44('UL-Geladen', { lastSeq: erneut43.seq, savedSeq: erneut43.seq });
    pruefung('S-44', 'AT-10.07a', 'Noch nicht gesicherte Ereignisse liefert der Server nach einem Neuladen nach', verbunden44?.missed?.length === 0 && geladen44?.missed?.length === 1 && geladen44.missed[0].packet.payload.changed[0].id === 's_z_ungesichert', JSON.stringify([verbunden44?.missed?.length, geladen44?.missed?.length]));
    // S-45 bis S-47 Angeschlossene Schlauchleitungen
    const zeichnungenJetzt = async name => { const c = await neu(name), von = c.nachrichten.length; await c.beitreten(sessionCode, 'student', name); const p = (await c.sync('FULL_SYNC', von))?.packet?.payload; c.schliessen(); return { drawings: p?.drawings || [], tokens: p?.tokens || [] }; };
    const zeichenAn = (uid, symbolId, lat, mehr = {}) => ({ uid, symbolId, lat, lng: 8.5, label: uid, hidden: false, ownerRole: 'trainer', ...mehr });
    d44.paket('TOKEN_ADDED', { token: zeichenAn('s_h_fz', 'hlf20', 50.5) }); d44.paket('TOKEN_ADDED', { token: zeichenAn('s_h_vt', 'verteiler', 50.6) }); d44.paket('TOKEN_ADDED', { token: zeichenAn('s_h_weg', 'ohydrant', 50.7, { hidden: true }) });
    const leitung = (id, startUid, endUid) => ({ id, type: 'hose_b', ownerRole: 'trainer', points: [{ lat: 1, lng: 1 }, { lat: 50.55, lng: 8.6 }, { lat: 2, lng: 2 }], startUid, endUid });
    d44.paket('DRAWINGS_SYNC', { changed: [leitung('s_h_1', 's_h_fz', 's_h_vt'), leitung('s_h_2', 's_h_weg', 'gibt_es_nicht')], removed: [] }); await pause(200);
    let hStand = await zeichnungenJetzt('Sync-Schlauch-1'); const [h1, h2] = ['s_h_1', 's_h_2'].map(id => hStand.drawings.find(d => d.id === id));
    pruefung('S-45', 'AT-06.05', 'Leitungsenden werden an ihre Zeichen gesetzt, verdeckte und unbekannte Zeichen nicht angeschlossen', h1?.points[0].lat === 50.5 && h1.points[1].lat === 50.55 && h1.points[2].lat === 50.6 && !!h2 && !('startUid' in h2) && !('endUid' in h2) && h2.points[0].lat === 1, JSON.stringify([h1, h2]));
    ab = d44.nachrichten.length;
    d44.paket('TOKEN_MOVED', { uid: 's_h_fz', lat: 51, lng: 9, final: true }); const sperre1 = await d44.sync('TOKENS_SYNC', ab, p => p.payload?.correction === true); ab = d44.nachrichten.length;
    d44.paket('TOKENS_SYNC', { changed: [{ uid: 's_h_fz', lat: 51, lng: 9, label: 'Neu' }], removed: [] }); await d44.sync('TOKENS_SYNC', ab);
    d44.paket('TOKEN_MOVED', { uid: 's_h_vt', lat: 50.65, lng: 8.5, final: true }); await pause(200);
    hStand = await zeichnungenJetzt('Sync-Schlauch-2'); const hFz = hStand.tokens.find(t => t.uid === 's_h_fz');
    pruefung('S-46', 'AT-06.05', 'Angeschlossenes Fahrzeug bleibt auch für die Übungsleitung stehen, der Verteiler nimmt das Leitungsende mit', (sperre1?.packet || sperre1)?.payload.changed[0].lat === 50.5 && hFz.lat === 50.5 && hFz.label === 'Neu' && hStand.drawings.find(d => d.id === 's_h_1').points[2].lat === 50.65, JSON.stringify(hFz));
    d44.paket('TOKENS_SYNC', { changed: [], removed: ['s_h_vt'] }); d44.paket('DRAWINGS_SYNC', { changed: [], removed: ['s_h_2'] }); await pause(150);
    const nachLoeschen = (await zeichnungenJetzt('Sync-Schlauch-3')).drawings.find(d => d.id === 's_h_1');
    d44.paket('DRAWINGS_SYNC', { changed: [], removed: ['s_h_1'] }); d44.paket('TOKEN_MOVED', { uid: 's_h_fz', lat: 51, lng: 9, final: true }); await pause(200);
    pruefung('S-47', 'AT-06.05', 'Gelöschtes Zeichen lässt die Leitung mit freiem Ende stehen; ohne Leitung fährt das Fahrzeug wieder', nachLoeschen?.points[2].lat === 50.65 && (await zeichnungenJetzt('Sync-Schlauch-4')).tokens.find(t => t.uid === 's_h_fz').lat === 51);
    ul = d44;

    // S-24 Abweichende Rechneruhr der Übungsleitung verfälscht den Timer nicht
    ab = tn.el.nachrichten.length;
    ul.paket('FULL_SYNC', { ...r2, timer: { running: true, seconds: 100, speed: 1, snapshotAt: Date.now() - 33000 } });
    await tn.el.sync('FULL_SYNC', ab);
    const spaet3 = await neu('spaet3'); const abS3 = spaet3.nachrichten.length;
    await spaet3.beitreten(sessionCode, 'student', 'Sync-Spät-3');
    const t3 = (await spaet3.sync('FULL_SYNC', abS3))?.packet?.payload?.timer;
    pruefung('S-24', 'AT-10.07a', 'Timer bleibt richtig, wenn die Uhr der Übungsleitung 33 s abweicht', t3?.seconds >= 100 && t3?.seconds <= 102, JSON.stringify(t3 || null));

    console.log('── Einsatz ersetzen');
    // S-25/S-26 Offener Auftrag des alten Einsatzes ist nach dem Ersetzen erledigt
    ab = tn.el.nachrichten.length;
    ul.paket('FULL_SYNC', { dispatch, tokens: [], drawings: [], vehicleStatuses: {}, vehicleStrengths: {}, incidentLog: [], timer: { running: true, seconds: 0, speed: 1 }, missionReset: true });
    const ersetzt = await tn.el.sync('FULL_SYNC', ab);
    const abEf = tn.einfu.nachrichten.length;
    tn.einfu.paket('ASSIGNMENT_COMPLETED', { id: 's_auftrag_1', completionText: 'verspätet' });
    const abgelehnt = await tn.einfu.warteAuf(m => m.kind === 'ERROR', WARTEZEIT_MS, abEf);
    const nochLog = tn.el.nachrichten.slice(ab).some(m => m.packet?.type === 'INCIDENT_LOG_SYNC');
    pruefung('S-25', 'AT-04.14b', 'Auftrag des ersetzten Einsatzes kann nicht mehr erledigt gemeldet werden', ersetzt?.packet?.payload?.missionReset === true && !!abgelehnt && !nochLog, abgelehnt?.message || 'keine Ablehnung');
    const spaet4 = await neu('spaet4'); const abS4 = spaet4.nachrichten.length;
    await spaet4.beitreten(sessionCode, 'student', 'Sync-Spät-4');
    const stand4 = (await spaet4.sync('FULL_SYNC', abS4))?.packet?.payload;
    ab = tn.einfu.nachrichten.length;
    tn.el.paket('ASSIGNMENT_CREATED', { id: 's_auftrag_neu', text: 'Neuer Auftrag', recipientId: tn.einfu.senderId, requiresAck: true });
    const neuerAuftrag = await tn.einfu.sync('ASSIGNMENT_CREATED', ab);
    pruefung('S-26', 'AT-04.14b', 'Im neuen Einsatz ist sofort ein neuer Auftrag möglich; späte Beitritte lösen kein erneutes Zurücksetzen aus', !!neuerAuftrag && !!stand4 && !('missionReset' in stand4));

    console.log('── Debriefing-Archiv');
    const debrief = { id: 'debrief_sync_1', title: 'Sync-Prüfung', address: 'Prüfweg 1', startedAt: new Date().toISOString(), events: [{ id: 'e1', type: 'ALARM_RECEIVED' }] };
    const d1 = await anfrage(srv.basis, 'POST', '/api/debriefings', { debrief, filename: 'sync.json' }, trainerToken);
    const d2 = await anfrage(srv.basis, 'POST', '/api/debriefings', { debrief: { ...debrief, events: [...debrief.events, { id: 'e2', type: 'TOKEN_ADDED' }] }, filename: 'sync.json' }, trainerToken);
    const liste2 = (await anfrage(srv.basis, 'GET', '/api/debriefings', undefined, trainerToken)).json?.debriefings || [];
    const geladen = await anfrage(srv.basis, 'GET', '/api/debriefings/debrief_sync_1', undefined, trainerToken);
    pruefung('S-16', 'AT-11.09', 'Mehrfaches Speichern desselben Debriefings: genau ein Archiveintrag, ladbar mit neuestem Stand', d1.status < 300 && d2.status < 300 && liste2.filter(x => x.id === 'debrief_sync_1').length === 1 && geladen.status === 200 && geladen.json?.debrief?.events?.length === 2, `Liste: ${liste2.filter(x => x.id === 'debrief_sync_1').length}, Laden: HTTP ${geladen.status}`);
    // Altbestand mit doppelten Dateien (wie vor der Korrektur entstanden)
    const debriefOrdner = path.join(srv.tmp, 'data', 'debriefings');
    const alt = { id: 'debrief_sync_alt', title: 'Altbestand', events: [] };
    fs.writeFileSync(path.join(debriefOrdner, 'alt.json'), JSON.stringify(alt));
    await pause(20);
    fs.writeFileSync(path.join(debriefOrdner, 'alt-2.json'), JSON.stringify({ ...alt, events: [{ id: 'neu' }] }));
    const altGeladen = await anfrage(srv.basis, 'GET', '/api/debriefings/debrief_sync_alt', undefined, trainerToken);
    pruefung('S-17', 'AT-11.09', 'Altbestand mit doppelter ID ist wieder ladbar (neueste Datei)', altGeladen.status === 200 && altGeladen.json?.debrief?.events?.length === 1, `HTTP ${altGeladen.status}`);
    const altGeloescht = await anfrage(srv.basis, 'DELETE', '/api/debriefings/debrief_sync_alt', undefined, trainerToken);
    const rest = fs.readdirSync(debriefOrdner).filter(f => f.startsWith('alt'));
    pruefung('S-18', 'AT-11.09', 'Löschen entfernt alle Dateien dieses Debriefings', altGeloescht.status === 200 && rest.length === 0, rest.join(', '));
    // S-48, S-49 Fahrzeugtypen aus älteren App-Versionen
    const altTypen = JSON.stringify({ formatVersion: 2, vehicleTypes: [['hlf20', 'Unser HLF', 9], ['eigener_typ', 'Eigenbau', 3]].map(([id, label, crew]) => ({ id, label, defaultStrength: { leaders: 1, crew, pa: 0 }, svg: null })) });
    const srvAlt = await serverStarten(ordner => fs.writeFileSync(path.join(ordner, 'vehicle-types.json'), altTypen));
    try {
      const typen = (await anfrage(srvAlt.basis, 'GET', '/api/vehicle-types')).json?.vehicleTypes, ordner = path.join(srvAlt.tmp, 'data'), kopien = fs.readdirSync(ordner).filter(f => f.endsWith('.bak'));
      const version = JSON.parse(fs.readFileSync(path.join(ordner, 'vehicle-types.json'), 'utf8')).formatVersion;
      pruefung('S-48', '–', 'Fahrzeugtypen der Formatversion 2 werden übernommen: bekannte Typen erhalten Richtmaße, eigene keine, die alte Datei bleibt als Kopie', version === 4 && typen?.length === 2 && typen[0].label === 'Unser HLF' && typen[0].defaultStrength.crew === 9 && typen[0].dimensions?.length === 8.5 && typen[1].dimensions === null && kopien.length === 1 && fs.readFileSync(path.join(ordner, kopien[0]), 'utf8') === altTypen, JSON.stringify([version, typen, kopien]));
    } finally { srvAlt.proc.kill(); await pause(200); fs.rmSync(srvAlt.tmp, { recursive: true, force: true }); }
    const typ = (id, dimensions) => ({ id, label: id, defaultStrength: { leaders: 1, crew: 2, pa: 0 }, svg: null, dimensions });
    const altTypen3 = JSON.stringify({ formatVersion: 3, vehicleTypes: [typ('dlk', { length: 9.8, width: 2.45 }), typ('hlf20', { length: 8, width: 2.5 }), typ('mzb', null)] });
    const srvAlt3 = await serverStarten(ordner => fs.writeFileSync(path.join(ordner, 'vehicle-types.json'), altTypen3));
    try {
      const typen = (await anfrage(srvAlt3.basis, 'GET', '/api/vehicle-types')).json?.vehicleTypes?.map(t => JSON.stringify(t.dimensions)).join('|'), ordner = path.join(srvAlt3.tmp, 'data'), kopien = fs.readdirSync(ordner).filter(f => f.endsWith('.bak'));
      pruefung('S-49', '–', 'Fahrzeugtypen der Formatversion 3 behalten ihre Maße, die DLK erhält den Richtwert der Abstützung, die alte Datei bleibt als Kopie', typen === '{"length":9.8,"width":2.45,"support":1.5}|{"length":8,"width":2.5,"support":null}|null' && kopien.length === 1 && fs.readFileSync(path.join(ordner, kopien[0]), 'utf8') === altTypen3, JSON.stringify([typen, kopien]));
    } finally { srvAlt3.proc.kill(); await pause(200); fs.rmSync(srvAlt3.tmp, { recursive: true, force: true }); }
    // S-67, S-68 Übungsende: Der Server nimmt von Teilnehmenden nichts mehr an, bis neu alarmiert wird
    const letzter = await neu('Spaet'); await letzter.beitreten(sessionCode, 'student', 'Sync-Letzter'); await zuweisen(letzter, 'vehicle_leader', 's_v3');
    const lageStand = { keepTokens: true, dispatch: { ...dispatch, vehicleIds: ['s_vic', 's_v3'] }, tokens: [], drawings: [], timer: { seconds: 60, speed: 1, running: false } };
    const status = async code => { const abUl = ul.nachrichten.length, abTn = letzter.nachrichten.length; letzter.paket('VEHICLE_STATUS_CHANGED', { vehicleId: 's_v3', code, strength: { leaders: 1, crew: 2, pa: 0 } }); const da = !!await ul.sync('VEHICLE_STATUS_CHANGED', abUl); return [da, letzter.nachrichten.slice(abTn).some(m => m.kind === 'ERROR' && /beendet/.test(m.message))].join(); };
    ul.paket('FULL_SYNC', { ...lageStand, exerciseEnded: true }); await pause(150);
    const nachEnde = await status(3), neuDazu = await neu('NachEnde'); await neuDazu.beitreten(sessionCode, 'student', 'Sync-Neu'); const beimBeitritt = await neuDazu.warteAuf(m => m.kind === 'SYNC' && m.packet.type === 'FULL_SYNC', WARTEZEIT_MS, 0);
    pruefung('S-67', '–', 'Nach dem Übungsende lehnt der Server Eingaben der Teilnehmenden mit Begründung ab, spät Beitretende erfahren davon', nachEnde === 'false,true' && beimBeitritt?.packet.payload.exerciseEnded === true, JSON.stringify([nachEnde, beimBeitritt?.packet.payload.exerciseEnded]));
    ul.paket('FULL_SYNC', { ...lageStand, exerciseEnded: false }); await pause(150); const fortgesetzt = await status(3);
    ul.paket('FULL_SYNC', { ...lageStand, exerciseEnded: true }); await pause(150); ul.paket('ALARM_RECEIVED', { dispatch: lageStand.dispatch, timerSpeed: 1 }); await pause(150); const neuerAlarm = await status(4);
    pruefung('S-68', '–', 'Fortgesetzte Übung und neuer Alarm geben die Eingaben wieder frei', fortgesetzt === 'true,false' && neuerAlarm === 'true,false', JSON.stringify([fortgesetzt, neuerAlarm]));
    // Zwei setzen fast gleichzeitig: Der spätere Status des Ablaufs 2, 3, 4, 1, 2 bleibt, der Absender bekommt den gültigen Stand.
    const folge = []; for (const code of [3, 5, 3, 4, 1, 4, 2, 3]) { const ab = letzter.nachrichten.length; await status(code); await pause(100); const zurueck = letzter.nachrichten.slice(ab).find(m => m.kind === 'SYNC' && m.packet.senderId === 'server' && m.packet.type === 'VEHICLE_STATUS_CHANGED'); folge.push(zurueck ? `nein${zurueck.packet.payload.vehicleStatuses.s_v3}` : code); }
    pruefung('S-69', '–', 'Fahrzeugstatus geht nur vorwärts (2, 3, 4, 1, 2), Rückschritte weist der Server ab und nennt dem Absender den gültigen Stand', folge.join() === 'nein4,5,nein5,4,1,nein1,2,3', folge.join());
    await Promise.all([neustartPruefungen(), vertretungPruefungen()]);
    pruefung('S-40', 'AT-10.05', 'Server trennt Verbindungen, deren Browser nicht mehr antwortet, andere bleiben', await Promise.race([stummGetrennt, pause(35000)]) === true && ul.ws.readyState === WebSocket.OPEN);
  } finally {
    clients.forEach(c => c.schliessen());
    srv.proc.kill();
    await pause(200);
    try { fs.rmSync(srv.tmp, { recursive: true, force: true }); } catch (_) {}
  }
  const fehler = ergebnisse.filter(e => e.ergebnis !== 'OK').length;
  console.log(`\nErgebnis: ${ergebnisse.length} Prüfungen – OK: ${ergebnisse.length - fehler}, FEHLER: ${fehler}`);
  process.exitCode = fehler ? 1 : 0;
}

hauptprogramm().catch(error => { console.error(`\nPrüfung abgebrochen: ${error.message}`); process.exitCode = 2; });
