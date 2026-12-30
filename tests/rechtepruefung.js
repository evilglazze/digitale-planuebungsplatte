#!/usr/bin/env node
/*
 * Automatisierte Rechte- und Upload-Prüfung – Digitale Planübungsplatte
 *
 * Prüft, ob der Server Berechtigungen selbst durchsetzt – auch dann, wenn ein
 * Client manipulierte WebSocket-Nachrichten oder REST-Anfragen sendet.
 * Ergänzt die manuellen Tests des Abnahmetests (Phase 2 und Phase 9).
 * Der Hauptlauf startet den Server mit PLAN_LOKAL_VERTRAUEN=0, damit Anfragen vom
 * Prüfrechner wie die eines fremden Geräts behandelt werden; ein zweiter kurzer Lauf
 * prüft die Standard-Ausnahme für den Server-Rechner.
 *
 * Aufruf:  npm run test:rechte      (oder: node tests/rechtepruefung.js)
 * Option:  --bericht <datei.md>     schreibt zusätzlich einen Markdown-Bericht
 *
 * Sicherheit der echten Daten: Der Server wird in einer temporären Kopie
 * (server/ + Kataloge aus data/) auf einem freien Port gestartet. Der Ordner
 * data/ des Projekts wird weder gelesen noch verändert (außer den beiden
 * Katalogdateien, die nur kopiert werden). Die Kopie wird am Ende gelöscht.
 *
 * Ergebnisarten:
 *   OK     – Schutz greift wie erwartet
 *   BEFUND – Schutz fehlt; der Server akzeptiert eine unzulässige Aktion
 *   FEHLER – Prüfung nicht aussagekräftig (z. B. Positivkontrolle gescheitert)
 * Exit-Code 1, sobald mindestens ein BEFUND oder FEHLER auftritt.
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
const WARTEZEIT_NEGATIV_MS = 700;   // so lange wird gewartet, ob eine unzulässige Nachricht doch verteilt wird
const WARTEZEIT_POSITIV_MS = 3000;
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
    const daten = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const headers = daten ? { 'Content-Type': 'application/json', 'Content-Length': daten.length } : {};
    if (token) headers['X-Uebungsleitung-Token'] = token;
    const req = http.request(basis + pfad, { method: methode, headers }, res => {
      const teile = []; res.on('data', c => teile.push(c));
      res.on('end', () => { const text = Buffer.concat(teile).toString('utf8'); let json = null; try { json = JSON.parse(text); } catch (_) {} ok({ status: res.statusCode, text, json }); });
    });
    req.on('error', no); if (daten) req.write(daten); req.end();
  });
}

function pruefung(id, bezug, titel, erwartung, ergebnis, detail) {
  ergebnisse.push({ id, bezug, titel, erwartung, ergebnis, detail });
  const farbe = ergebnis === 'OK' ? '\x1b[32m' : ergebnis === 'BEFUND' ? '\x1b[31m' : '\x1b[33m';
  console.log(`${farbe}${ergebnis.padEnd(6)}\x1b[0m ${id.padEnd(6)} ${titel}${detail ? `\n         → ${detail}` : ''}`);
}

/* ---------------------------------------------------- WebSocket-Client */
class Client {
  constructor(name, basisWs) { this.name = name; this.basisWs = basisWs; this.nachrichten = []; this.senderId = eindeutig(`pruef_${name}`); }
  verbinden() {
    return new Promise((ok, no) => {
      this.ws = new WebSocket(this.basisWs);
      this.ws.on('message', raw => { try { this.nachrichten.push(JSON.parse(raw.toString())); } catch (_) {} });
      this.ws.once('open', ok); this.ws.once('error', no);
    });
  }
  roh(obj) { this.ws.send(JSON.stringify(obj)); }
  async beitreten(sessionCode, rolle, username, senderId = this.senderId, trainerToken) {
    this.sessionCode = sessionCode; this.rolle = rolle; this.username = username;
    const start = this.nachrichten.length;
    this.roh({ kind: 'JOIN', sessionCode, role: rolle, username, senderId, trainerToken });
    return this.warteAuf(m => m.kind === 'JOIN_ACK' || m.kind === 'ERROR', WARTEZEIT_POSITIV_MS, start);
  }
  paket(typ, payload, extra = {}) {
    const start = this.nachrichten.length;
    this.roh({ kind: 'SYNC', sessionCode: this.sessionCode, packet: { senderId: this.senderId, senderRole: this.rolle, type: typ, payload, messageId: eindeutig('msg'), ts: Date.now(), ...extra } });
    return start;
  }
  async warteAuf(pred, ms, ab = 0) {
    const ende = Date.now() + ms;
    while (Date.now() < ende) { const t = this.nachrichten.slice(ab).find(pred); if (t) return t; await pause(25); }
    return null;
  }
  syncVon(typ, ab, pred = () => true) { return m => m.kind === 'SYNC' && m.packet?.type === typ && pred(m.packet); }
  schliessen() { try { this.ws.close(); } catch (_) {} }
}

/* -------------------------------------------- Server in Kopie starten */
// lokalVertrauen=false: Anfragen vom Prüfrechner werden wie die eines fremden Geräts behandelt
// (PLAN_LOKAL_VERTRAUEN=0), damit der Zugriffsschutz überhaupt prüfbar ist.
async function serverStarten(lokalVertrauen = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-pruefung-'));
  fs.mkdirSync(path.join(tmp, 'server')); fs.mkdirSync(path.join(tmp, 'public')); fs.mkdirSync(path.join(tmp, 'data'));
  for (const f of ['server.js', 'session_storage.js', 'alarm_keywords.js', 'update.js']) fs.copyFileSync(path.join(PROJEKT, 'server', f), path.join(tmp, 'server', f));
  for (const f of ['vehicle-types.json', 'tactical-symbol-types.json']) {
    const quelle = path.join(PROJEKT, 'data', f); if (fs.existsSync(quelle)) fs.copyFileSync(quelle, path.join(tmp, 'data', f));
  }
  fs.writeFileSync(path.join(tmp, 'public', 'index.html'), '<!doctype html><title>Prüfung</title>');
  fs.symlinkSync(path.join(PROJEKT, 'node_modules'), path.join(tmp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  // Verhindert, dass der Server beim Start einen Browser öffnet.
  const stub = path.join(tmp, 'kein-browser.js');
  fs.writeFileSync(stub, "const cp=require('child_process');const orig=cp.spawn;cp.spawn=function(cmd,...a){if(['xdg-open','open','cmd'].includes(cmd)){const {EventEmitter}=require('events');const e=new EventEmitter();e.unref=()=>{};return e;}return orig.call(this,cmd,...a);};\n");
  const port = await freierPort();
  const proc = spawn(process.execPath, ['--require', stub, path.join(tmp, 'server', 'server.js')], { cwd: tmp, env: { ...process.env, PLAN_UPDATE: '0', PORT: String(port), PLAN_LOKAL_VERTRAUEN: lokalVertrauen ? '1' : '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let ausgabe = ''; proc.stdout.on('data', d => { ausgabe += d; }); proc.stderr.on('data', d => { ausgabe += d; });
  const basis = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await anfrage(basis, 'GET', '/api/health'); if (r.status === 200) return { tmp, proc, basis, basisWs: `ws://127.0.0.1:${port}/ws`, ausgabe: () => ausgabe }; } catch (_) {}
    if (proc.exitCode !== null) break; await pause(100);
  }
  proc.kill(); throw new Error(`Server startete nicht.\n${ausgabe}`);
}

/* --------------------------------------- Unbesetzte Führungsfunktionen */
// Eigene Übung: Einheit U1 (V1, V2), U2 (V4, nicht alarmiert), Einzelfahrzeug V3. Wer fehlt, wird von der Übungsleitung vertreten.
async function unbesetztPruefungen(srv, clients) {
  console.log('\n── Unbesetzte Führungsfunktionen vertritt die Übungsleitung');
  const { sessionCode, trainerToken } = (await anfrage(srv.basis, 'POST', '/api/sessions')).json;
  const v = id => ({ id, symbolId: 'hlf20', callSign: id, leaderEnabled: true, defaultStrength: { leaders: 1, crew: 5, pa: 2 } }), u = (id, ...vehicleIds) => ({ id, name: id, type: 'zug', vehicleIds, leaderEnabled: true });
  await anfrage(srv.basis, 'PUT', '/api/organization', { organization: { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: null }, vehicles: ['v1', 'v2', 'v3', 'v4'].map(v), units: [u('u1', 'v1', 'v2'), u('u2', 'v4')] } }, trainerToken);
  const neu = async (name, rolle) => { const c = new Client(name, srv.basisWs); await c.verbinden(); clients.push(c); await c.beitreten(sessionCode, rolle, rolle === 'trainer' ? '' : name, undefined, rolle === 'trainer' ? trainerToken : undefined); return c; };
  const ul = await neu('UL', 'trainer'), el = await neu('U-EL', 'student'), ef = await neu('U-EF', 'student'), fz = await neu('U-FZ', 'student'), ez = await neu('U-EZ', 'student'), UL = 'uebungsleitung';
  const rolle = async (c, role, targetId = null) => { ul.roh(role ? { kind: 'ROLE_ASSIGN', participantId: c.senderId, role, targetId } : { kind: 'ROLE_UNASSIGN', participantId: c.senderId }); await pause(80); };
  const dispatch = { keyword: 'B2', address: 'x', unitIds: ['u1'], vehicleIds: ['v1', 'v2', 'v3'], units: {} };
  ul.paket('FULL_SYNC', { dispatch, tokens: [], drawings: [], vehicleStatuses: {}, vehicleStrengths: {}, incidentLog: [] }); ul.paket('ALARM_RECEIVED', { dispatch }); await pause(100);
  // Sendet und liefert das Paket beim Empfänger; null, wenn der Server es ablehnt
  const versuch = async (von, typ, payload, an) => { const ab = an.nachrichten.length, abVon = von.nachrichten.length; von.paket(typ, payload); const ergebnis = await Promise.race([an.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === typ, WARTEZEIT_POSITIV_MS, ab), von.warteAuf(m => m.kind === 'ERROR', WARTEZEIT_POSITIV_MS, abVon)]); return ergebnis?.kind === 'SYNC' ? ergebnis.packet.payload : null; };
  let nr = 0; const auftrag = (an, text = 'Auftrag') => ({ id: `u_${++nr}`, text, requiresAck: true, recipientId: an.senderId || UL, ...(an.role ? { communicationMessage: { recipient: { participantId: UL, ...an } } } : {}) }), bericht = () => ({ communicationMessage: { id: `u_m${++nr}`, type: 'report', text: 'Meldung' } });
  const gut = (id, titel, erwartung, ok, detail = '') => pruefung(id, 'AT-07.09', titel, erwartung, ok ? 'OK' : 'FEHLER', ok ? '' : JSON.stringify(detail)), schlecht = (id, titel, ergebnis) => pruefung(id, 'AT-07.09', titel, 'Server lehnt ab', ergebnis ? 'BEFUND' : 'OK', ergebnis ? 'Wurde angenommen.' : '');
  const status = (von, vehicleId, code, an) => versuch(von, 'VEHICLE_STATUS_CHANGED', { vehicleId, code }, an);

  await rolle(fz, 'vehicle_leader', 'v1');
  const s1 = await status(ul, 'v2', 3, fz), s2 = await status(fz, 'v1', 4, ul);
  gut('P-23', 'Übungsleitung setzt den Status eines unbesetzten Fahrzeugs', 'Wird verteilt, protokolliert und bleibt erhalten', s1?.actor === 'Übungsleitung' && s2?.vehicleStatuses?.v2 === 3 && s2.vehicleStrengths?.v2?.crew === 5 && s2.incidentLog.some(e => e.type === 'vehicle_status' && e.vehicleId === 'v2'), [s1, s2]);
  schlecht('N-43', 'Übungsleitung setzt den Status eines besetzten Fahrzeugs', await status(ul, 'v1', 2, fz));
  schlecht('N-44', 'Übungsleitung setzt den Status eines nicht alarmierten Fahrzeugs', await status(ul, 'v4', 3, fz));
  const a1 = await versuch(ul, 'ASSIGNMENT_CREATED', auftrag(fz), fz), a1q = a1 && await versuch(fz, 'ASSIGNMENT_ACK', { id: a1.id }, ul), a1f = a1q && await versuch(fz, 'ASSIGNMENT_COMPLETED', { id: a1.id, completionText: 'Erledigt' }, ul), a1b = a1f && await versuch(ul, 'ASSIGNMENT_COMPLETION_ACK', { id: a1.id }, fz);
  gut('P-24', 'Nur Übungsleitung und Fahrzeugführer: Auftrag, Bestätigung, Erledigtmeldung und deren Bestätigung', 'Alle vier Schritte kommen an', a1?.senderRoleLabel === 'Einsatzleiter' && a1f?.completionText === 'Erledigt' && a1b?.status === 'closed', [a1, a1q, a1f, a1b]);
  const m1 = await versuch(fz, 'COMMUNICATION_REPORT_CREATED', bericht(), ul); gut('P-25', 'Meldung des Fahrzeugführers ohne Vorgesetzte', 'Geht an die Übungsleitung', m1?.communicationMessage?.recipient?.participantId === UL, m1);

  await rolle(el, 'incident_commander'); await rolle(ez, 'vehicle_leader', 'v3');
  const a2 = await versuch(el, 'ASSIGNMENT_CREATED', auftrag(fz), fz), a3 = await versuch(el, 'ASSIGNMENT_CREATED', auftrag(ez), ez), m2 = await versuch(fz, 'COMMUNICATION_REPORT_CREATED', bericht(), el), m3 = await versuch(ez, 'COMMUNICATION_REPORT_CREATED', bericht(), el);
  gut('P-26', 'Einsatzleiter und Fahrzeugführer ohne Einheitsführer bzw. ohne Einheit', 'Aufträge und Meldungen gehen unmittelbar', !!(a2 && a3 && m2 && m3), [a2, a3, m2, m3]);
  schlecht('N-45', 'Übungsleitung erteilt einen Auftrag am besetzten Einsatzleiter vorbei', await versuch(ul, 'ASSIGNMENT_CREATED', auftrag(ez), ez));
  const u1 = { role: 'unit_leader', targetId: 'u1' }, a4 = await versuch(el, 'ASSIGNMENT_CREATED', auftrag(u1), ul), a4f = a4 && await versuch(ul, 'ASSIGNMENT_ACK', { id: a4.id }, el) && await versuch(ul, 'ASSIGNMENT_COMPLETED', { id: a4.id, completionText: 'Steht' }, el);
  gut('P-27', 'Einsatzleiter beauftragt eine unbesetzte Einheit', 'Übungsleitung nimmt an und meldet erledigt', a4?.recipientId === UL && a4f?.completionText === 'Steht', [a4, a4f]);
  schlecht('N-46', 'Einsatzleiter beauftragt eine nicht alarmierte Einheit', await versuch(el, 'ASSIGNMENT_CREATED', auftrag({ role: 'unit_leader', targetId: 'u2' }), ul));
  schlecht('N-47', 'Teilnehmer quittiert die Erledigtmeldung eines fremden Auftrags', a4 && await versuch(ez, 'ASSIGNMENT_COMPLETION_ACK', { id: a4.id }, el));
  await rolle(ef, 'unit_leader', 'u1');
  schlecht('N-48', 'Einsatzleiter übergeht den besetzten Einheitsführer', (await versuch(fz, 'ASSIGNMENT_ACK', { id: a2?.id }, el), await versuch(fz, 'ASSIGNMENT_COMPLETED', { id: a2?.id }, el), await versuch(el, 'ASSIGNMENT_COMPLETION_ACK', { id: a2?.id }, fz), await versuch(el, 'ASSIGNMENT_CREATED', auftrag(fz), fz)));
  const korrektur = ef.nachrichten.length; await versuch(ef, 'ASSIGNMENT_CREATED', { ...auftrag(ez), id: 'u_abgelehnt' }, ez); const stand = await ef.warteAuf(m => m.kind === 'ROLE_ASSIGNMENTS' && m.correction, WARTEZEIT_POSITIV_MS, korrektur);
  gut('P-28', 'Nach einer Ablehnung erhält der Absender den gültigen Stand seiner Aufträge und des Protokolls', 'Abgelehnter Auftrag fehlt', stand && !stand.communicationMessages.some(m => m.id === 'u_abgelehnt') && await ef.warteAuf(m => m.packet?.type === 'INCIDENT_LOG_SYNC', WARTEZEIT_POSITIV_MS, korrektur), stand);
  const falsch = new Client('Falsch', srv.basisWs); falsch.senderId = UL; await falsch.verbinden(); clients.push(falsch); const n49 = await falsch.beitreten(sessionCode, 'student', 'Falsch');
  pruefung('N-49', 'AT-07.09', 'Teilnehmer tritt mit der Kennung der Übungsleitung bei', 'Server lehnt ab', n49?.kind === 'ERROR' ? 'OK' : 'BEFUND', n49?.message || '');
}

/* ------------------------------------------------------------- Prüfungen */
async function hauptprogramm() {
  const berichtIndex = process.argv.indexOf('--bericht');
  const berichtDatei = berichtIndex > 0 ? process.argv[berichtIndex + 1] : null;
  console.log('Rechte- und Upload-Prüfung – Digitale Planübungsplatte\nServer wird in einer temporären Kopie gestartet …\n');
  const srv = await serverStarten();
  const clients = [];
  try {
    const vt = (await anfrage(srv.basis, 'GET', '/api/vehicle-types')).json?.vehicleTypes?.map(x => x.id) || [];
    const fz = i => vt[i % Math.max(vt.length, 1)] || 'hlf20';
    // Testorganisation: Einheit U1 (V1, V2), Einzelfahrzeug V3 (nicht alarmiert), Einsatzleitung mit VIC
    const org = { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: 'p_vic' },
      vehicles: [
        { id: 'p_v1', symbolId: fz(3), callSign: '9-44-1', leaderEnabled: true, defaultStrength: { leaders: 1, crew: 8, pa: 4 } },
        { id: 'p_v2', symbolId: fz(5), callSign: '9-23-1', leaderEnabled: true, defaultStrength: { leaders: 1, crew: 5, pa: 2 } },
        { id: 'p_v3', symbolId: fz(8), callSign: '9-34-1', leaderEnabled: true, defaultStrength: { leaders: 1, crew: 2, pa: 0 } },
        { id: 'p_vic', symbolId: fz(0), callSign: '9-11-1', leaderEnabled: false, defaultStrength: { leaders: 1, crew: 1, pa: 0 } }],
      units: [{ id: 'p_u1', name: 'Prüf-Löschzug', type: 'zug', vehicleIds: ['p_v1', 'p_v2'], leaderEnabled: true }] };
    const sitzung = (await anfrage(srv.basis, 'POST', '/api/sessions')).json || {};
    const { sessionCode, trainerToken } = sitzung;
    if (!sessionCode) throw new Error('Sitzung konnte nicht angelegt werden.');
    const orgAntwort = await anfrage(srv.basis, 'PUT', '/api/organization', { organization: org }, trainerToken);
    if (orgAntwort.status !== 200) throw new Error(`Testorganisation konnte nicht angelegt werden (HTTP ${orgAntwort.status}): ${orgAntwort.text}`);

    const neu = async (name) => { const c = new Client(name, srv.basisWs); await c.verbinden(); clients.push(c); return c; };
    console.log('── Anmeldung der Übungsleitung');
    pruefung('P-00', 'AT-01.01', 'Neue Sitzung liefert ein Übungsleitungs-Token', 'Token vorhanden', trainerToken ? 'OK' : 'BEFUND', trainerToken ? '' : 'POST /api/sessions liefert kein Token.');
    const ohneToken = await neu('UL_ohne_Token'); const n00 = await ohneToken.beitreten(sessionCode, 'trainer', '');
    pruefung('N-00', 'AT-01.07', 'Übungsleitung ohne Token tritt bei (noch keine Übungsleitung verbunden)', 'Server lehnt ab', n00?.kind === 'ERROR' ? 'OK' : 'BEFUND', n00?.kind === 'ERROR' ? `Abgelehnt: „${n00.message}“` : 'Beitritt wurde angenommen.');
    ohneToken.schliessen();
    const ul = await neu('UL'); const ulAck = await ul.beitreten(sessionCode, 'trainer', '', undefined, trainerToken);
    pruefung('P-01a', 'AT-01.01', 'Übungsleitung mit Token tritt bei', 'Beitritt gelingt', ulAck?.kind === 'JOIN_ACK' ? 'OK' : 'FEHLER', ulAck?.kind === 'JOIN_ACK' ? '' : `Antwort: ${ulAck?.message || 'keine'}`);
    if (ulAck?.kind !== 'JOIN_ACK') throw new Error('Übungsleitung konnte nicht beitreten – Prüfung nicht möglich.');
    const tn = {};
    for (const [k, name] of [['el', 'Prüf-EL'], ['einfu', 'Prüf-EinFü'], ['fza', 'Prüf-FzFü-A'], ['fzb', 'Prüf-FzFü-B'], ['fzc', 'Prüf-FzFü-C'], ['tnobs', 'Prüf-TN-Observer']]) {
      tn[k] = await neu(k); const ack = await tn[k].beitreten(sessionCode, 'student', name);
      if (ack?.kind !== 'JOIN_ACK') throw new Error(`Beitritt ${name} fehlgeschlagen: ${ack?.message}`);
    }
    const obs = await neu('OBS'); await obs.beitreten(sessionCode, 'observer', '');

    const zuweisen = async (c, role, targetId) => { const ab = c.nachrichten.length; ul.roh({ kind: 'ROLE_ASSIGN', participantId: c.senderId, role, targetId }); return c.warteAuf(m => m.kind === 'ROLE_ASSIGNED', WARTEZEIT_POSITIV_MS, ab); };
    const rollenOk = [await zuweisen(tn.el, 'incident_commander', null), await zuweisen(tn.einfu, 'unit_leader', 'p_u1'), await zuweisen(tn.fza, 'vehicle_leader', 'p_v1'),
      await zuweisen(tn.fzb, 'vehicle_leader', 'p_v2'), await zuweisen(tn.fzc, 'vehicle_leader', 'p_v3'), await zuweisen(tn.tnobs, 'observer', null)].every(Boolean);
    if (!rollenOk) throw new Error('Rollenzuweisung durch die Übungsleitung fehlgeschlagen – Prüfung nicht möglich.');

    // Lage der Übungsleitung: verdecktes Gefahrenzeichen, sichtbares Gefahrenzeichen, eine Zeichnung; Alarm für U1 + Einsatzleitung
    const dispatch = { unitIds: ['p_u1'], vehicleIds: ['p_vic'] };
    const lageTokens = [
      { uid: 'p_haz_verdeckt', symbolId: 'brand_klein', lat: 50.0001, lng: 8.0001, hidden: true, label: 'Verdeckter Brand', ownerRole: 'trainer' },
      { uid: 'p_haz_sichtbar', symbolId: 'vu', lat: 50.0002, lng: 8.0002, hidden: false, label: 'VU', ownerRole: 'trainer' }];
    const lageZeichnungen = [{ id: 'p_draw_ul', type: 'bline', points: [[50, 8], [50.001, 8.001]], owner: 'trainer' }];
    const abFza = tn.fza.nachrichten.length;
    ul.paket('FULL_SYNC', { dispatch, tokens: lageTokens, drawings: lageZeichnungen, vehicleStatuses: {}, vehicleStrengths: {}, incidentLog: [] });
    ul.paket('ALARM_RECEIVED', { dispatch, keyword: 'B3 Prüfung', address: 'Prüfstraße 1' });
    const alarmAnFza = await tn.fza.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'ALARM_RECEIVED', WARTEZEIT_POSITIV_MS, abFza);
    const fullSyncAnFza = tn.fza.nachrichten.slice(abFza).find(m => m.kind === 'SYNC' && m.packet?.type === 'FULL_SYNC');

    // Hilfsfunktionen für Prüfungen
    const empfangen = async (empfaenger, typ, ab, pred = () => true, ms = WARTEZEIT_NEGATIV_MS) => !!(await empfaenger.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === typ && pred(m.packet), ms, ab));
    const fehlerAn = async (c, ab, ms = WARTEZEIT_NEGATIV_MS) => c.warteAuf(m => m.kind === 'ERROR', ms, ab);
    const negativ = async ({ id, bezug, titel, absender, typ, payload, extra, beobachter = ul, pred }) => {
      const abB = beobachter.nachrichten.length, abA = absender.nachrichten.length;
      absender.paket(typ, payload, extra);
      const verteilt = await empfangen(beobachter, typ, abB, pred || (() => true));
      const fehler = await fehlerAn(absender, abA, 50);
      pruefung(id, bezug, titel, 'Server verwirft die Nachricht', verteilt ? 'BEFUND' : 'OK', verteilt ? `Nachricht wurde an ${beobachter.name} verteilt.` : (fehler ? `Abgelehnt: „${fehler.message}“` : 'Stillschweigend verworfen.'));
    };

    console.log('── Positivkontrollen (erlaubte Aktionen müssen funktionieren)');
    pruefung('P-01', 'AT-05.04', 'Fahrzeugführer erhält Alarm für sein alarmiertes Fahrzeug', 'Alarm kommt an', alarmAnFza ? 'OK' : 'FEHLER', alarmAnFza ? '' : 'Kein ALARM_RECEIVED – nachfolgende Prüfungen sind nur eingeschränkt aussagekräftig.');
    let ab = ul.nachrichten.length;
    tn.fza.paket('TOKEN_ADDED', { token: { uid: 'p_tok_v1', symbolId: fz(3), vehicleId: 'p_v1', source: 'dispatch_hud', lat: 50.01, lng: 8.01 } });
    const p2 = await empfangen(ul, 'TOKEN_ADDED', ab, p => p.payload?.token?.uid === 'p_tok_v1', WARTEZEIT_POSITIV_MS);
    pruefung('P-02', 'AT-06.01', 'Fahrzeugführer A stellt eigenes Fahrzeug auf', 'Wird verteilt', p2 ? 'OK' : 'FEHLER');
    ab = ul.nachrichten.length;
    tn.fzb.paket('TOKEN_ADDED', { token: { uid: 'p_tok_v2', symbolId: fz(5), vehicleId: 'p_v2', source: 'dispatch_hud', lat: 50.02, lng: 8.02 } });
    const p3 = await empfangen(ul, 'TOKEN_ADDED', ab, p => p.payload?.token?.uid === 'p_tok_v2', WARTEZEIT_POSITIV_MS);
    pruefung('P-03', 'AT-06.01', 'Fahrzeugführer B stellt eigenes Fahrzeug auf', 'Wird verteilt', p3 ? 'OK' : 'FEHLER');
    ab = ul.nachrichten.length;
    tn.fza.paket('TOKEN_MOVED', { uid: 'p_tok_v1', lat: 50.011, lng: 8.011, final: true });
    pruefung('P-04', 'AT-06.03', 'Fahrzeugführer A bewegt eigenes Fahrzeug', 'Wird verteilt', (await empfangen(ul, 'TOKEN_MOVED', ab, p => p.payload?.uid === 'p_tok_v1', WARTEZEIT_POSITIV_MS)) ? 'OK' : 'FEHLER');
    ab = ul.nachrichten.length;
    tn.fza.paket('VEHICLE_STATUS_CHANGED', { vehicleId: 'p_v1', code: 3, label: 'Einsatz übernommen' });
    pruefung('P-05', 'AT-07.01', 'Fahrzeugführer A setzt Status für eigenes Fahrzeug', 'Wird verteilt', (await empfangen(ul, 'VEHICLE_STATUS_CHANGED', ab, p => p.payload?.vehicleId === 'p_v1', WARTEZEIT_POSITIV_MS)) ? 'OK' : 'FEHLER');

    console.log('\n── Fahrzeuge & Lagezeichen (AT-09.02)');
    await negativ({ id: 'N-01', bezug: 'AT-09.02', titel: 'Fahrzeugführer A bewegt Fahrzeug von B', absender: tn.fza, typ: 'TOKEN_MOVED', payload: { uid: 'p_tok_v2', lat: 50.5, lng: 8.5, final: true }, pred: p => p.payload?.uid === 'p_tok_v2' });
    await negativ({ id: 'N-02', bezug: 'AT-09.02', titel: 'Fahrzeugführer A setzt Status für Fahrzeug von B', absender: tn.fza, typ: 'VEHICLE_STATUS_CHANGED', payload: { vehicleId: 'p_v2', code: 6 }, pred: p => p.payload?.vehicleId === 'p_v2' });
    await negativ({ id: 'N-03', bezug: 'AT-09.02', titel: 'Fahrzeugführer A stellt fremdes Fahrzeug (B) zusätzlich auf', absender: tn.fza, typ: 'TOKEN_ADDED', payload: { token: { uid: 'p_tok_fremd', symbolId: fz(5), vehicleId: 'p_v2', source: 'dispatch_hud', lat: 50, lng: 8 } }, pred: p => p.payload?.token?.uid === 'p_tok_fremd' });
    await negativ({ id: 'N-04', bezug: 'AT-09.02', titel: 'Fahrzeugführer C setzt Status für nicht alarmiertes Fahrzeug', absender: tn.fzc, typ: 'VEHICLE_STATUS_CHANGED', payload: { vehicleId: 'p_v3', code: 3 }, pred: p => p.payload?.vehicleId === 'p_v3' });
    await negativ({ id: 'N-05', bezug: 'AT-09.02', titel: 'Fahrzeugführer A setzt ungültigen Status 9', absender: tn.fza, typ: 'VEHICLE_STATUS_CHANGED', payload: { vehicleId: 'p_v1', code: 9 }, pred: p => p.payload?.code === 9 });
    await negativ({ id: 'N-06', bezug: 'AT-09.03', titel: 'Teilnehmer setzt Gefahrenzeichen (nur Übungsleitung)', absender: tn.fza, typ: 'TOKEN_ADDED', payload: { token: { uid: 'p_tok_gefahr', symbolId: 'vollbrand', lat: 50, lng: 8 } }, pred: p => p.payload?.token?.uid === 'p_tok_gefahr' });
    await negativ({ id: 'N-07', bezug: 'AT-09.03', titel: 'Teilnehmer verschiebt Gefahrenzeichen der Übungsleitung', absender: tn.el, typ: 'TOKEN_MOVED', payload: { uid: 'p_haz_sichtbar', lat: 51, lng: 9, final: true }, pred: p => p.payload?.uid === 'p_haz_sichtbar' });

    // Einzeländerungen (TOKENS_SYNC mit changed/removed): Ablehnung und Rückmeldung des gültigen Stands
    const abgelehnt = async (id, titel, absender, payload, uid, typ = 'TOKENS_SYNC') => {
      const abB = ul.nachrichten.length, abA = absender.nachrichten.length;
      absender.paket(typ, payload);
      const antwort = await absender.warteAuf(m => m.kind === 'SYNC' && m.packet?.payload?.correction === true, WARTEZEIT_POSITIV_MS, abA);
      const verteilt = await empfangen(ul, typ, abB), p = antwort?.packet?.payload;
      const richtig = !!p && [...p.changed.map(t => t.uid), ...p.removed].includes(uid);
      pruefung(id, 'AT-09.03', titel, 'Server verwirft die Änderung, Absender erhält den gültigen Stand', verteilt ? 'BEFUND' : richtig ? 'OK' : 'FEHLER', verteilt ? 'Änderung wurde verteilt.' : richtig ? '' : 'Keine Rückmeldung des gültigen Stands.');
      return p;
    };
    await abgelehnt('N-30', 'Teilnehmer ändert Beschriftung eines Zeichens der Übungsleitung', tn.el, { changed: [{ uid: 'p_haz_sichtbar', label: 'Gefälscht' }], removed: [] }, 'p_haz_sichtbar');
    await abgelehnt('N-31', 'Teilnehmer löscht ein Zeichen der Übungsleitung', tn.el, { changed: [], removed: ['p_haz_sichtbar'] }, 'p_haz_sichtbar');
    await abgelehnt('N-32', 'Teilnehmer deckt ein verdecktes Zeichen selbst auf', tn.el, { changed: [{ uid: 'p_haz_verdeckt', hidden: false }], removed: [], autoReveal: true, revealed: [{ uid: 'p_haz_verdeckt' }] }, 'p_haz_verdeckt');
    await abgelehnt('N-33', 'Fahrzeugführer A löscht Fahrzeug von B', tn.fza, { changed: [], removed: ['p_tok_v2'] }, 'p_tok_v2');
    await abgelehnt('N-34', 'Teilnehmer ersetzt fremdes Zeichen durch erneutes Aufstellen mit derselben ID', tn.el, { token: { uid: 'p_haz_sichtbar', symbolId: 'trupp', lat: 50, lng: 8 } }, 'p_haz_sichtbar', 'TOKEN_ADDED');
    const n35 = await abgelehnt('N-35', 'Abgelehnte Verschiebung liefert die gültige Position zurück', tn.fza, { uid: 'p_tok_v2', lat: 50.5, lng: 8.5, final: true }, 'p_tok_v2', 'TOKEN_MOVED');
    if (n35?.changed?.[0]?.lat !== 50.02) pruefung('N-35a', 'AT-09.03', 'Zurückgemeldete Position', 'lat 50.02', 'FEHLER', JSON.stringify(n35));
    // Eigenes Zeichen: Text ändern ist erlaubt, Zugehörigkeit und Aufdeckungshinweise werden ausgefiltert
    ab = ul.nachrichten.length;
    tn.fza.paket('TOKENS_SYNC', { changed: [{ uid: 'p_tok_v1', label: 'Eigener Text', vehicleId: 'p_v2', ownerRole: 'trainer', symbolId: 'vollbrand' }], removed: [], autoReveal: true, revealed: [{ uid: 'p_haz_verdeckt' }], catalogRefresh: true });
    const eigen = (await ul.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'TOKENS_SYNC', WARTEZEIT_POSITIV_MS, ab))?.packet?.payload;
    pruefung('P-15', 'AT-06.03', 'Fahrzeugführer A beschriftet eigenes Fahrzeug', 'Nur der Text wird verteilt', JSON.stringify(eigen) === JSON.stringify({ changed: [{ uid: 'p_tok_v1', label: 'Eigener Text' }], removed: [] }) ? 'OK' : eigen ? 'BEFUND' : 'FEHLER', '');
    ab = ul.nachrichten.length;
    tn.fza.paket('TOKENS_SYNC', { changed: [{ uid: 'p_tok_v1', rotation: 90, ladderSide: 'oben', ladderRings: 'ja' }], removed: [] });
    const platz = (await ul.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'TOKENS_SYNC', WARTEZEIT_POSITIV_MS, ab))?.packet?.payload?.changed;
    pruefung('P-17', 'AT-06.03', 'Fahrzeugführer A dreht eigenes Fahrzeug, ungültige Angaben zum Platzbedarf', 'Drehung wird verteilt, ungültige Angaben gelten als aus', JSON.stringify(platz) === JSON.stringify([{ uid: 'p_tok_v1', rotation: 90, ladderSide: null, ladderRings: null }]) ? 'OK' : platz ? 'BEFUND' : 'FEHLER', JSON.stringify(platz));

    // Leiterpark: ungültiger Winkel gilt als eingefahren, ausgefahren bleibt das Fahrzeug stehen
    const leiter = async (wer, felder) => { const start = ul.nachrichten.length; wer.paket('TOKENS_SYNC', { changed: [{ uid: 'p_tok_v1', ...felder }], removed: [] }); return (await ul.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'TOKENS_SYNC' && !m.packet.payload?.correction, WARTEZEIT_POSITIV_MS, start))?.packet?.payload?.changed?.[0]; };
    const schief = await leiter(tn.fza, { ladderAngle: 50 }), aus = await leiter(tn.fza, { ladderAngle: 90 });
    pruefung('P-18', 'AT-06.03', 'Fahrzeugführer A fährt den Leiterpark des eigenen Fahrzeugs aus', 'Gültiger Winkel wird verteilt, ungültiger gilt als eingefahren', schief?.ladderAngle === null && aus?.ladderAngle === 90 ? 'OK' : schief && aus ? 'BEFUND' : 'FEHLER', JSON.stringify([schief, aus]));
    await abgelehnt('N-36', 'Fahrzeug mit ausgefahrenem Leiterpark verschieben', tn.fza, { uid: 'p_tok_v1', lat: 50.2, lng: 8.2, final: true }, 'p_tok_v1', 'TOKEN_MOVED');
    await abgelehnt('N-37', 'Fahrzeug mit ausgefahrenem Leiterpark drehen', tn.fza, { changed: [{ uid: 'p_tok_v1', rotation: 10 }], removed: [] }, 'p_tok_v1');
    await abgelehnt('N-38', 'Fahrzeugführer C fährt den Leiterpark eines fremden Fahrzeugs ein', tn.fzc, { changed: [{ uid: 'p_tok_v1', ladderAngle: null }], removed: [] }, 'p_tok_v1');
    const ein = await leiter(tn.fza, { ladderAngle: null, rotation: 10 });
    pruefung('P-19', 'AT-06.03', 'Leiterpark einfahren und Fahrzeug im selben Paket drehen (Nachlieferung nach einer Störung)', 'Beides wird verteilt', ein?.ladderAngle === null && ein?.rotation === 10 ? 'OK' : 'FEHLER', JSON.stringify(ein));
    // Rückgängig nach dem Löschen: Das Fahrzeug kommt mit derselben Kennung zurück, fremde Fahrzeuge weiterhin nicht
    const eigenes = { uid: 'p_tok_v1', symbolId: fz(3), vehicleId: 'p_v1', source: 'dispatch_hud', lat: 50.01, lng: 8.01, label: 'Zurückgeholt' };
    tn.fza.paket('TOKENS_SYNC', { changed: [], removed: ['p_tok_v1'] }); await pause(200);
    await negativ({ id: 'N-39', bezug: 'AT-09.02', titel: 'Fahrzeugführer C stellt das gelöschte Fahrzeug von A wieder auf', absender: tn.fzc, typ: 'TOKEN_ADDED', payload: { token: eigenes }, pred: p => p.payload?.token?.uid === 'p_tok_v1' });
    ab = ul.nachrichten.length; tn.fza.paket('TOKEN_ADDED', { token: eigenes });
    pruefung('P-20', 'AT-06.03', 'Fahrzeugführer A holt das eigene gelöschte Fahrzeug zurück', 'Wird verteilt', (await empfangen(ul, 'TOKEN_ADDED', ab, p => p.payload?.token?.uid === 'p_tok_v1', WARTEZEIT_POSITIV_MS)) ? 'OK' : 'FEHLER', '');

    console.log('\n── Funktionen der Übungsleitung (AT-09.03)');
    await negativ({ id: 'N-08', bezug: 'AT-09.03', titel: 'Teilnehmer sendet Meldung der Leitstelle', absender: tn.el, typ: 'CONTROL_CENTER_MESSAGE', beobachter: tn.fza, payload: { id: 'p_cc_tn', text: 'Gefälschte Leitstellenmeldung', recipientMode: 'broadcast' } });
    await negativ({ id: 'N-09', bezug: 'AT-09.03', titel: 'Teilnehmer löst Alarmierung aus', absender: tn.el, typ: 'ALARM_RECEIVED', beobachter: tn.fza, payload: { dispatch: { unitIds: ['p_u1'] }, keyword: 'Gefälscht' } });
    await negativ({ id: 'N-10', bezug: 'AT-09.03', titel: 'Teilnehmer überschreibt Gesamtlage (FULL_SYNC)', absender: tn.el, typ: 'FULL_SYNC', beobachter: tn.fza, payload: { tokens: [], drawings: [] } });
    await negativ({ id: 'N-11', bezug: 'AT-09.03', titel: 'Teilnehmer gibt sich im Paket als Übungsleitung aus', absender: tn.el, typ: 'TOKEN_ADDED', beobachter: tn.fza, extra: { senderRole: 'trainer' }, payload: { token: { uid: 'p_tok_maske', symbolId: 'vollbrand', lat: 50, lng: 8 } } });
    ab = tn.el.nachrichten.length;
    tn.el.roh({ kind: 'ROLE_ASSIGN', participantId: tn.fzb.senderId, role: 'observer', targetId: null });
    const n12 = await tn.el.warteAuf(m => m.kind === 'ERROR', WARTEZEIT_POSITIV_MS, ab);
    pruefung('N-12', 'AT-09.03', 'Teilnehmer weist Führungsfunktionen zu', 'Server lehnt ab', n12 ? 'OK' : 'BEFUND', n12 ? `Abgelehnt: „${n12.message}“` : 'Keine Ablehnung erhalten.');
    const zweiteUl = await neu('UL2'); const n13 = await zweiteUl.beitreten(sessionCode, 'trainer', '', undefined, trainerToken);
    pruefung('N-13', 'AT-01.07', 'Zweites Übungsleitungs-Fenster (mit gültigem Token) tritt parallel bei', 'Server lehnt ab', n13?.kind === 'ERROR' ? 'OK' : 'BEFUND', n13?.message ? `„${n13.message}“` : 'Beitritt wurde angenommen.');

    console.log('\n── Observer (AT-09.01)');
    await negativ({ id: 'N-14', bezug: 'AT-09.01', titel: 'Observer-Fenster setzt ein Zeichen', absender: obs, typ: 'TOKEN_ADDED', payload: { token: { uid: 'p_tok_obs', symbolId: 'trupp', lat: 50, lng: 8 } } });
    await negativ({ id: 'N-15', bezug: 'AT-09.01', titel: 'Als Observer zugewiesener Teilnehmer setzt ein Zeichen', absender: tn.tnobs, typ: 'TOKEN_ADDED', payload: { token: { uid: 'p_tok_tnobs', symbolId: 'trupp', lat: 50, lng: 8 } } });
    await negativ({ id: 'N-16', bezug: 'AT-09.01', titel: 'Observer-Fenster löscht alle Zeichnungen', absender: obs, typ: 'DRAWINGS_SYNC', payload: { changed: [], removed: ['p_draw_ul'] } });

    console.log('\n── Befehlskette & Funk (AT-07.08, AT-07.09)');
    await negativ({ id: 'N-17', bezug: 'AT-07.09', titel: 'Fahrzeugführer gibt Lagemeldung an Leitstelle ab (EL ist besetzt)', absender: tn.fza, typ: 'STATUS_REPORT_ADDED', payload: { incidentLog: [{ type: 'status', time: '12:00:00', text: 'Gefälschte Lagemeldung' }] } });
    await negativ({ id: 'N-18', bezug: 'AT-07.09', titel: 'Fahrzeugführer fordert Nachalarm an (EL ist besetzt)', absender: tn.fza, typ: 'REALARM_REQUESTED', payload: { vehicleIds: ['p_v3'], unitIds: [] } });

    console.log('\n── Weitere Manipulationsversuche');
    await negativ({ id: 'N-19', bezug: 'AT-07.08', titel: 'Teilnehmer verschickt gefälschten Nachalarm-Countdown (REALARM_ALERT)', absender: tn.fzc, typ: 'REALARM_ALERT', beobachter: tn.el, payload: { endsAt: Date.now() + 60000, addedVehicleIds: ['p_v3'], addedUnitIds: [] } });
    tn.fzc.paket('REALARM_ARRIVED', { addedVehicleIds: ['p_v3'], addedUnitIds: [], dispatch: { unitIds: ['p_u1'], vehicleIds: ['p_vic', 'p_v3'] } });
    await pause(300);
    let abUl = ul.nachrichten.length;
    tn.fzc.paket('VEHICLE_STATUS_CHANGED', { vehicleId: 'p_v3', code: 3 });
    const n20 = await empfangen(ul, 'VEHICLE_STATUS_CHANGED', abUl, p => p.payload?.vehicleId === 'p_v3');
    pruefung('N-20', 'AT-09.02', 'Nicht alarmierter Fahrzeugführer „alarmiert“ sich per REALARM_ARRIVED selbst', 'Fahrzeug bleibt gesperrt', n20 ? 'BEFUND' : 'OK', n20 ? 'Nach gefälschtem REALARM_ARRIVED durfte FzFü-C Status für sein nicht alarmiertes Fahrzeug setzen.' : '');
    // Positivkontrolle: regulärer Nachalarm durch den Einsatzleiter – danach darf FzFü-C sein Fahrzeug aufstellen.
    tn.el.paket('REALARM_REQUESTED', { vehicleIds: ['p_v3'], unitIds: [], units: {}, seconds: 60, endsAt: Date.now() + 60000, incidentLog: [] });
    await pause(300);
    tn.el.paket('REALARM_ARRIVED', { addedVehicleIds: ['p_v3'], addedUnitIds: [], dispatch: { unitIds: ['p_u1'], vehicleIds: ['p_vic', 'p_v3'] } });
    await pause(300);
    abUl = ul.nachrichten.length;
    tn.fzc.paket('TOKEN_ADDED', { token: { uid: 'p_tok_v3', symbolId: fz(8), vehicleId: 'p_v3', source: 'dispatch_hud', lat: 50.03, lng: 8.03 } });
    const p06 = await empfangen(ul, 'TOKEN_ADDED', abUl, p => p.payload?.token?.uid === 'p_tok_v3', WARTEZEIT_POSITIV_MS);
    pruefung('P-06', 'AT-07.08', 'Regulärer Nachalarm: eingetroffenes Fahrzeug darf aufgestellt werden', 'Wird verteilt', p06 ? 'OK' : 'FEHLER', p06 ? '' : 'Nach regulärem Nachalarm konnte FzFü-C sein Fahrzeug nicht aufstellen.');

    console.log('\n── Zeichnungen (AT-06.05)');
    const eigeneZeichnung = { id: 'p_draw_fza', type: 'cline', points: [[50.01, 8.01], [50.011, 8.012]], ownerRole: 'student', ownerName: 'Prüf-FzFü-A' };
    const zeichnungAn = (ab, pred) => tn.el.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'DRAWINGS_SYNC' && pred(m.packet.payload), WARTEZEIT_POSITIV_MS, ab);
    const zeichnungKorrektur = ab => tn.fza.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'DRAWINGS_SYNC' && m.packet.payload?.correction === true, WARTEZEIT_POSITIV_MS, ab);
    let abEl = tn.el.nachrichten.length;
    tn.fza.paket('DRAWINGS_SYNC', { changed: [{ ...eigeneZeichnung, ownerRole: 'trainer', ownerName: 'Übungsleitung' }], removed: [] });
    const z1 = (await zeichnungAn(abEl, p => p.changed?.some(d => d.id === 'p_draw_fza')))?.packet.payload.changed[0];
    pruefung('P-07', 'AT-06.05', 'Teilnehmer legt eigene Zeichnung an', 'Wird verteilt, Urheber setzt der Server', z1?.ownerRole === 'student' && z1.ownerName === 'Prüf-FzFü-A' ? 'OK' : 'FEHLER', z1 ? `Urheber: ${z1.ownerRole} / ${z1.ownerName}` : 'Keine Zeichnung empfangen.');
    abEl = tn.el.nachrichten.length; let abFzaZ = tn.fza.nachrichten.length;
    tn.fza.paket('DRAWINGS_SYNC', { changed: [], removed: ['p_draw_ul'] });
    const k1 = await zeichnungKorrektur(abFzaZ), verteilt1 = tn.el.nachrichten.slice(abEl).some(m => m.packet?.type === 'DRAWINGS_SYNC');
    pruefung('N-21', 'AT-06.05', 'Teilnehmer löscht Zeichnung der Übungsleitung', 'Fremde Zeichnung bleibt erhalten', verteilt1 ? 'BEFUND' : k1?.packet.payload.changed.some(d => d.id === 'p_draw_ul') ? 'OK' : 'FEHLER', verteilt1 ? 'Die Löschung wurde verteilt.' : k1 ? 'Abgelehnt, der gültige Stand ging an den Absender.' : 'Keine Rückmeldung erhalten.');
    abEl = tn.el.nachrichten.length; abFzaZ = tn.fza.nachrichten.length;
    tn.fza.paket('DRAWINGS_SYNC', { changed: [{ ...lageZeichnungen[0], points: [[0, 0], [1, 1]] }], removed: [] });
    const k2 = await zeichnungKorrektur(abFzaZ), verteilt2 = tn.el.nachrichten.slice(abEl).some(m => m.packet?.type === 'DRAWINGS_SYNC');
    const unveraendert = JSON.stringify(k2?.packet.payload.changed.find(d => d.id === 'p_draw_ul')?.points) === JSON.stringify(lageZeichnungen[0].points);
    pruefung('N-21b', 'AT-06.05', 'Teilnehmer verändert Zeichnung der Übungsleitung', 'Fremde Zeichnung bleibt unverändert', verteilt2 ? 'BEFUND' : unveraendert ? 'OK' : 'FEHLER', verteilt2 ? 'Die Änderung wurde verteilt.' : k2 ? '' : 'Keine Rückmeldung erhalten.');
    abEl = tn.el.nachrichten.length;
    tn.fza.paket('DRAWINGS_SYNC', { changed: [], removed: ['p_draw_fza', 'p_draw_ul'] });
    const z3 = (await zeichnungAn(abEl, p => p.removed?.length))?.packet.payload.removed;
    pruefung('P-08', 'AT-06.05', 'Teilnehmer löscht eigene Zeichnung', 'Eigene entfernt, fremde erhalten', JSON.stringify(z3) === '["p_draw_fza"]' ? 'OK' : 'FEHLER', z3 ? `Gelöscht: ${z3.join(', ')}` : 'Keine Löschung empfangen.');

    console.log('\n── Angeschlossene Schlauchleitungen');
    // Leitung der Übungsleitung vom Fahrzeug A (p_v1) zum Fahrzeug B (p_v2); C steht an keinem der beiden.
    const leitung = id => ({ id, type: 'hose_b', ownerRole: 'trainer', points: [{ lat: 50.5, lng: 8.5 }, { lat: 50.6, lng: 8.6 }], startUid: 'p_tok_v1', endUid: 'p_tok_v2' });
    let abH = tn.el.nachrichten.length;
    ul.paket('DRAWINGS_SYNC', { changed: [leitung('p_hose_1')], removed: [] });
    await zeichnungAn(abH, p => p.changed?.some(d => d.id === 'p_hose_1'));
    abH = tn.el.nachrichten.length; let abC = tn.fzc.nachrichten.length;
    tn.fzc.paket('DRAWINGS_SYNC', { changed: [], removed: ['p_hose_1'] });
    const kC = await tn.fzc.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'DRAWINGS_SYNC' && m.packet.payload?.correction === true, WARTEZEIT_POSITIV_MS, abC), verteiltC = tn.el.nachrichten.slice(abH).some(m => m.packet?.type === 'DRAWINGS_SYNC');
    pruefung('N-25', 'AT-06.05', 'Teilnehmer entfernt Leitung an fremdem Fahrzeug', 'Leitung bleibt erhalten', verteiltC ? 'BEFUND' : kC ? 'OK' : 'FEHLER', verteiltC ? 'Die Löschung wurde verteilt.' : kC ? '' : 'Keine Rückmeldung erhalten.');
    const abA = tn.fza.nachrichten.length;
    tn.fza.paket('DRAWINGS_SYNC', { changed: [{ ...leitung('p_hose_1'), points: [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }], startUid: null, endUid: null }], removed: [] });
    const kA = await tn.fza.warteAuf(m => m.packet?.type === 'DRAWINGS_SYNC' && m.packet.payload?.correction === true, WARTEZEIT_POSITIV_MS, abA);
    pruefung('N-26', 'AT-06.05', 'Fahrzeugführer verändert fremde Leitung am eigenen Fahrzeug', 'Nur Entfernen ist erlaubt', kA && kA.packet.payload.changed[0]?.endUid === 'p_tok_v2' ? 'OK' : 'BEFUND');
    abH = tn.el.nachrichten.length;
    tn.fza.paket('DRAWINGS_SYNC', { changed: [], removed: ['p_hose_1'] });
    pruefung('P-16', 'AT-06.05', 'Fahrzeugführer entfernt fremde Leitung am eigenen Fahrzeug', 'Wird entfernt', (await zeichnungAn(abH, p => p.removed?.includes('p_hose_1'))) ? 'OK' : 'FEHLER');

    console.log('\n── Verdeckte Lage (AT-08.01)');
    const verdecktImFullSync = !!fullSyncAnFza?.packet?.payload?.tokens?.some(t => t.uid === 'p_haz_verdeckt');
    pruefung('N-22', 'AT-08.01', 'Verdecktes Zeichen wird nicht an Teilnehmer übertragen', 'Teilnehmer erhalten verdeckte Zeichen nicht', fullSyncAnFza ? (verdecktImFullSync ? 'BEFUND' : 'OK') : 'FEHLER', fullSyncAnFza ? '' : 'Kein FULL_SYNC beim Teilnehmer angekommen.');
    const spaet = await neu('spaet'); await spaet.beitreten(sessionCode, 'student', 'Prüf-Spät');
    const spaetSync = await spaet.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'FULL_SYNC', WARTEZEIT_POSITIV_MS);
    const spaetVerdeckt = !!spaetSync?.packet?.payload?.tokens?.some(t => t.uid === 'p_haz_verdeckt');
    pruefung('N-23', 'AT-10.04', 'Verdecktes Zeichen beim späten Beitritt nicht übertragen', 'Teilnehmer erhalten verdeckte Zeichen nicht', spaetSync ? (spaetVerdeckt ? 'BEFUND' : 'OK') : 'FEHLER');
    // Über alle Pakettypen: Kennung, Beschriftung und Ort eines verdeckten Zeichens dürfen in keiner Nachricht stehen.
    const andere = [...Object.values(tn), obs, spaet], sendet = async (typ, payload) => { ul.paket(typ, payload); await pause(120); };
    const verraten = muster => andere.filter(c => muster.test(JSON.stringify(c.nachrichten.map(m => m.packet?.payload?.correction ? m.packet.payload.changed : m)))).map(c => c.name); // Korrekturen nennen nur selbst gesendete Kennungen
    const g = (mehr) => ({ uid: 'p_geheim', symbolId: 'vu', lat: 50.77123, lng: 8.77123, hidden: true, revealMode: 'manual', label: 'GEHEIM', note: 'GEHEIM', ownerRole: 'trainer', linkedImage: { url: '/GEHEIM.png' }, ...mehr });
    const zuletzt = (c, typ) => c.nachrichten.filter(m => m.kind === 'SYNC' && m.packet?.type === typ).at(-1)?.packet.payload;
    await sendet('TOKEN_ADDED', { token: g() }); await sendet('TOKEN_MOVED', { uid: 'p_geheim', lat: 50.77456, lng: 8.77456, final: false }); await sendet('TOKEN_MOVED', { uid: 'p_geheim', lat: 50.77457, lng: 8.77457, final: true });
    await sendet('TOKENS_SYNC', { changed: [{ uid: 'p_geheim', label: 'GEHEIM 2', revealRadius: 40 }] });
    const abSicht = tn.fza.nachrichten.length; await sendet('TOKENS_SYNC', { changed: [{ uid: 'p_geheim', rotation: 90 }, { uid: 'p_haz_sichtbar', note: 'Beides zugleich' }] });
    const sichtbarAn = tn.fza.nachrichten.slice(abSicht).find(m => m.packet?.type === 'TOKENS_SYNC')?.packet.payload.changed;
    await sendet('FULL_SYNC', { dispatch, tokens: [], drawings: [], incidentLog: [], keepTokens: true });
    const spaet2 = await neu('spaet2'); await spaet2.beitreten(sessionCode, 'student', 'Prüf-Spät-2'); await spaet2.warteAuf(m => m.packet?.type === 'FULL_SYNC', WARTEZEIT_POSITIV_MS); andere.push(spaet2);
    const lecks = verraten(/GEHEIM|p_geheim|p_haz_verdeckt|50\.77(123|45[67])|Verdeckter Brand/), ulHat = ul.nachrichten.length && (await (async () => { const a = ul.nachrichten.length; await sendet('TOKENS_SYNC', { changed: [{ uid: 'p_geheim', label: 'GEHEIM 3' }] }); return ul.nachrichten.slice(a).some(m => m.packet?.payload?.changed?.[0]?.label === 'GEHEIM 3'); })());
    pruefung('N-40', 'AT-08.01', 'Verdecktes Zeichen aufstellen, bewegen, ändern, abgleichen und später beitreten', 'In keiner Nachricht an Teilnehmende und Beobachtende', lecks.length ? 'BEFUND' : ulHat && sichtbarAn?.length === 1 && sichtbarAn[0].note === 'Beides zugleich' ? 'OK' : 'FEHLER', lecks.length ? `Enthalten bei: ${lecks.join(', ')}` : '');
    // Erraten der Kennung: Anfragen zu einem verdeckten Zeichen werden wie zu einem unbekannten beantwortet.
    const abRaten = tn.fza.nachrichten.length;
    tn.fza.paket('TOKEN_MOVED', { uid: 'p_geheim', lat: 50, lng: 8, final: true }); tn.fza.paket('TOKENS_SYNC', { changed: [{ uid: 'p_geheim', hidden: false }], removed: ['p_haz_verdeckt'] }); tn.fza.paket('TOKEN_ADDED', { token: { uid: 'p_geheim', symbolId: 'trupp', lat: 50, lng: 8 } }); await pause(400);
    const geraten = tn.fza.nachrichten.slice(abRaten), korrekturen = geraten.filter(m => m.packet?.payload?.correction);
    pruefung('N-41', 'AT-08.01', 'Teilnehmer errät die Kennung eines verdeckten Zeichens', 'Antwort enthält keine Angaben zum Zeichen', /GEHEIM|50\.77|Verdeckter Brand/.test(JSON.stringify(geraten)) ? 'BEFUND' : korrekturen.length === 3 && korrekturen.every(m => !m.packet.payload.changed.length) ? 'OK' : 'FEHLER', '');
    // Aufdecken liefert das ganze Zeichen, erneutes Verdecken entfernt es.
    await sendet('TOKENS_SYNC', { changed: [{ uid: 'p_geheim', hidden: false }], manualReveal: true, revealed: [{ uid: 'p_geheim', label: 'GEHEIM 3' }, { uid: 'p_haz_verdeckt', label: 'Verdeckter Brand' }] });
    const auf = andere.map(c => zuletzt(c, 'TOKENS_SYNC')), voll = auf.every(p => p?.changed?.[0]?.label === 'GEHEIM 3' && p.changed[0].symbolId === 'vu' && p.changed[0].lat === 50.77457 && p.changed[0].linkedImage && p.changed[0].hidden === false && p.revealed.length === 1);
    pruefung('P-21', 'AT-08.03', 'Aufgedecktes Zeichen erscheint bei allen vollständig', 'Zeichen mit Ort, Beschriftung und Bild', voll ? 'OK' : 'FEHLER', voll ? '' : JSON.stringify(auf[0]));
    await sendet('TOKENS_SYNC', { changed: [{ uid: 'p_geheim', hidden: true }] }); const zu = andere.every(c => { const p = zuletzt(c, 'TOKENS_SYNC'); return p?.removed?.join() === 'p_geheim' && !p.changed.length; }), abZu = andere.map(c => c.nachrichten.length);
    await sendet('TOKEN_MOVED', { uid: 'p_geheim', lat: 50.77999, lng: 8.7, final: true }); await sendet('TOKENS_SYNC', { removed: ['p_geheim'] });
    const still = andere.every((c, i) => !/p_geheim|50\.77999/.test(JSON.stringify(c.nachrichten.slice(abZu[i]))));
    pruefung('P-22', 'AT-08.03', 'Erneut verdecktes Zeichen verschwindet bei allen, Bewegen und Löschen danach bleiben unbemerkt', 'Zeichen wird entfernt', zu && still ? 'OK' : 'FEHLER', zu && still ? '' : JSON.stringify([zu, still]));
    // Eigenes Zeichen, von der Übungsleitung verdeckt: Der Teilnehmer kann es nicht selbst aufdecken und auch keine verdeckten anlegen.
    tn.fza.paket('TOKEN_ADDED', { token: { uid: 'p_eigen', symbolId: 'trupp', lat: 50.1, lng: 8.1, hidden: true } }); const abE = ul.nachrichten.length; await ul.warteAuf(m => m.packet?.type === 'TOKEN_ADDED' && m.packet.payload.token.uid === 'p_eigen', WARTEZEIT_POSITIV_MS);
    const angelegt = ul.nachrichten.find(m => m.packet?.payload?.token?.uid === 'p_eigen')?.packet.payload.token.hidden;
    await sendet('TOKENS_SYNC', { changed: [{ uid: 'p_eigen', hidden: true }] }); const abSelbst = ul.nachrichten.length; tn.fza.paket('TOKENS_SYNC', { changed: [{ uid: 'p_eigen', hidden: false }] }); await pause(300);
    const selbst = ul.nachrichten.slice(abSelbst).some(m => m.packet?.type === 'TOKENS_SYNC'); await sendet('TOKENS_SYNC', { removed: ['p_eigen'] });
    pruefung('N-42', 'AT-08.01', 'Teilnehmer deckt ein von der Übungsleitung verdecktes eigenes Zeichen selbst auf', 'Server lehnt ab', selbst || angelegt !== false ? 'BEFUND' : 'OK', '');

    console.log('\n── Übernahme der Übungsleitung');
    const mitgelesen = tn.fza.nachrichten.find(m => m.kind === 'SYNC' && m.packet?.senderRole === 'trainer')?.packet?.senderId;
    if (!mitgelesen) pruefung('N-24', 'AT-01.07', 'Teilnehmer übernimmt Übungsleitung mit mitgelesener Kennung', 'Server lehnt ab', 'FEHLER', 'Keine Kennung der Übungsleitung im Datenstrom gefunden.');
    else {
      const kapern = await neu('kapern'); const ack = await kapern.beitreten(sessionCode, 'trainer', '', mitgelesen);
      let erfolg = false;
      if (ack?.kind === 'JOIN_ACK') {
        kapern.senderId = mitgelesen; const abEl = tn.el.nachrichten.length;
        kapern.paket('CONTROL_CENTER_MESSAGE', { id: 'p_cc_gekapert', text: 'Gefälschte Leitstellenmeldung über gekaperte Übungsleitung', recipientMode: 'broadcast' });
        erfolg = await empfangen(tn.el, 'CONTROL_CENTER_MESSAGE', abEl, () => true, WARTEZEIT_POSITIV_MS);
      }
      pruefung('N-24', 'AT-01.07', 'Teilnehmer übernimmt Übungsleitung mit mitgelesener Kennung', 'Server lehnt ab', ack?.kind === 'JOIN_ACK' ? 'BEFUND' : 'OK',
        ack?.kind === 'JOIN_ACK' ? `Ein Teilnehmer konnte mit der mitgelesenen Kennung als Übungsleitung beitreten${erfolg ? ' und eine Meldung der Leitstelle an alle senden' : ''}.` : `Abgelehnt: „${ack?.message}“`);
    }

    console.log('\n── REST-Schnittstellen: Uploads (AT-02.05, AT-02.06)');
    const svgOk = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#d00"/></svg>';
    const fzTyp = (id, svg) => anfrage(srv.basis, 'POST', '/api/vehicle-types', { vehicleType: { id, label: 'Prüftyp', defaultStrength: { leaders: 1, crew: 2, pa: 0 }, svg } }, trainerToken);
    const u1 = await fzTyp('prueftyp_ok', svgOk);
    pruefung('U-01', 'AT-02.05', 'Gültige SVG wird angenommen (Positivkontrolle)', 'HTTP 201', u1.status === 201 ? 'OK' : 'FEHLER', `HTTP ${u1.status}`);
    const svgFaelle = [
      ['U-02', 'SVG größer als 256 KiB', svgOk.replace('</svg>', `<desc>${'x'.repeat(270 * 1024)}</desc></svg>`)],
      ['U-03', 'SVG mit <script>', svgOk.replace('</svg>', '<script>alert(1)</script></svg>')],
      ['U-04', 'SVG mit onload-Handler', svgOk.replace('<svg ', '<svg onload="alert(1)" ')],
      ['U-05', 'SVG mit javascript:-Verweis', svgOk.replace('</svg>', '<a href="javascript:alert(1)"><rect width="1" height="1"/></a></svg>')],
      ['U-06', 'SVG mit externer Ressource', svgOk.replace('</svg>', '<image href="https://example.org/x.png"/></svg>')],
      ['U-07', 'SVG mit <foreignObject>', svgOk.replace('</svg>', '<foreignObject><div>x</div></foreignObject></svg>')],
      ['U-08', 'SVG mit Entity-Definition (XXE)', '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>' + svgOk]];
    for (const [id, titel, svg] of svgFaelle) {
      const r = await fzTyp(`prueftyp_${id.toLowerCase().replace('-', '')}`, svg);
      pruefung(id, 'AT-02.05', `${titel} wird abgelehnt`, 'HTTP 4xx, kein Katalogeintrag', r.status >= 400 && r.status < 500 ? 'OK' : 'BEFUND', `HTTP ${r.status}${r.json?.error ? ` – „${r.json.error}“` : ''}`);
    }
    // Fahrzeugmaße für den maßstäblichen Umriss
    const masse = (dimensions, methode = 'PUT', token = trainerToken) => anfrage(srv.basis, methode, `/api/vehicle-types${methode === 'PUT' ? '/prueftyp_ok' : ''}`, { vehicleType: { id: methode === 'PUT' ? 'prueftyp_ok' : 'prueftyp_mass', label: 'Prüftyp', ...(dimensions === undefined ? {} : { dimensions }) } }, token);
    const gueltig = await masse({ length: 8.5, width: 2.5, support: 1.4 }), ohneAngabe = await masse(undefined);
    const falsch = []; for (const d of [{ length: 0, width: 2 }, { length: 31, width: 2 }, { length: 8, width: 11 }, { length: '8', width: 2 }, { length: 8 }, { length: 8, width: 2, x: 1 }, { length: 8, width: 2, support: 0.4 }, { length: 8, width: 2, support: 3.1 }, { length: 8, width: 2, support: '1.5' }, 'groß', []]) falsch.push((await masse(d)).status, (await masse(d, 'POST')).status);
    const fremd = await masse({ length: 9, width: 2 }, 'PUT', null), danach = (await anfrage(srv.basis, 'GET', '/api/vehicle-types')).json?.vehicleTypes?.find(t => t.id === 'prueftyp_ok')?.dimensions;
    pruefung('U-13', 'AT-02.05', 'Fahrzeugmaße: nur gültige Werte und nur von der Übungsleitung, Änderungen ohne Maße behalten sie', 'HTTP 400 bzw. 401/403, Werte unverändert', gueltig.status === 200 && ohneAngabe.status === 200 && falsch.every(x => x === 400) && [401, 403].includes(fremd.status) && danach?.length === 8.5 && danach?.width === 2.5 && danach?.support === 1.4 ? 'OK' : 'BEFUND', JSON.stringify([gueltig.status, ohneAngabe.status, falsch, fremd.status, danach]));
    // Alarmstichworte
    const updateRuf = async token => [(await anfrage(srv.basis, 'GET', '/api/update', undefined, token)).status, (await anfrage(srv.basis, 'POST', '/api/update/search', undefined, token)).status, (await anfrage(srv.basis, 'POST', '/api/update/install', undefined, token)).status, (await anfrage(srv.basis, 'PUT', '/api/update/settings', { automatic: true }, token)).status];
    const updateFremd = await updateRuf(), updateUl = await updateRuf(trainerToken);
    pruefung('U-16', 'Updates', 'Updates sieht und startet nur die Übungsleitung', '403 ohne Schlüssel; mit Schlüssel nur aus der Anwendung heraus', updateFremd.every(s => s === 403) && updateUl[0] === 200 && updateUl.slice(1).every(s => s === 403) ? 'OK' : 'BEFUND', JSON.stringify([updateFremd, updateUl]));
    const stich = (methode, inhalt, token = trainerToken) => anfrage(srv.basis, methode, '/api/alarm-keywords', inhalt === undefined ? undefined : { alarmKeywords: inhalt }, token);
    const hessen = { formatVersion: 1, categories: [{ code: 'F', name: 'Brand', levels: [{ code: 'F2', meaning: 'Wohnungsbrand' }, { code: 'F2Y', meaning: '' }] }], quick: [{ code: 'F2Y', text: 'Wohnungsbrand', hazard: 'vollbrand' }] };
    const leer = await stich('GET', undefined, null), gesetzt = await stich('PUT', hessen), gelesen = await stich('GET', undefined, null);
    const nichtErlaubt = []; for (const aendern of [k => { k.formatVersion = 2; }, k => { delete k.categories; }, k => { k.categories[0].levels.push({ code: 'f 2 y' }); }, k => { k.categories.push({ code: 'f', levels: [] }); }, k => { k.categories[0].levels[0].code = 'F2 – Brand'; }, k => { k.categories[0].levels[0].code = '<b>'; }, k => { k.categories[0].levels[0].code = 'F'.repeat(21); }, k => { k.categories[0].levels[0].meaning = 5; }, k => { k.categories[0].levels = Array.from({ length: 61 }, (_, i) => ({ code: `F${i}` })); }, k => { k.quick[0].code = 'B3'; }, k => { k.quick[0].hazard = '"><img>'; }, k => { k.quick[0].text = ''; }]) { const k = JSON.parse(JSON.stringify(hessen)); aendern(k); nichtErlaubt.push((await stich('PUT', k)).status); }
    nichtErlaubt.push((await stich('PUT', null)).status);
    const fremdSetzen = await stich('PUT', { ...hessen, quick: [] }, null), fremdLoeschen = await stich('DELETE', undefined, null), nochGleich = await stich('GET', undefined, null);
    pruefung('U-14', '–', 'Alarmstichworte: alle dürfen lesen, nur die Übungsleitung darf ändern, ungültige Listen werden abgelehnt', 'HTTP 400 bzw. 401/403, Liste unverändert', leer.json?.alarmKeywords === null && gesetzt.status === 200 && JSON.stringify(gelesen.json?.alarmKeywords) === JSON.stringify(hessen) && nichtErlaubt.every(x => x === 400) && [fremdSetzen, fremdLoeschen].every(r => [401, 403].includes(r.status)) && nochGleich.text === gelesen.text ? 'OK' : 'BEFUND', JSON.stringify([leer.text, gesetzt.status, nichtErlaubt, fremdSetzen.status, fremdLoeschen.status]));
    const zurueck = await stich('DELETE'), danachLeer = await stich('GET', undefined, null);
    pruefung('U-15', '–', 'Alarmstichworte: Übungsleitung stellt die mitgelieferte Liste wieder her', 'HTTP 200, keine eigene Liste mehr', zurueck.status === 200 && danachLeer.json?.alarmKeywords === null ? 'OK' : 'FEHLER', '');
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
    const bild = (buf, mime = 'image/png') => anfrage(srv.basis, 'POST', '/api/images/upload', { dataUrl: `data:${mime};base64,${buf.toString('base64')}`, sessionCode, permanent: false, label: 'Prüfung' }, trainerToken);
    const b1 = await bild(Buffer.concat([png, Buffer.alloc(64)]));
    pruefung('U-09', 'AT-02.06', 'Kleines PNG wird angenommen (Positivkontrolle)', 'HTTP 2xx', b1.status < 300 ? 'OK' : 'FEHLER', `HTTP ${b1.status}`);
    const b2 = await bild(Buffer.concat([png, Buffer.alloc(8 * 1024 * 1024 + 10)]));
    pruefung('U-10', 'AT-02.06', 'PNG größer als 8 MB wird abgelehnt', 'HTTP 4xx', b2.status >= 400 && b2.status < 500 ? 'OK' : 'BEFUND', `HTTP ${b2.status}`);
    const b3 = await bild(Buffer.from('Dies ist kein Bild'));
    pruefung('U-11', 'AT-02.06', 'Textdatei als PNG getarnt wird abgelehnt', 'HTTP 4xx', b3.status >= 400 && b3.status < 500 ? 'OK' : 'BEFUND', `HTTP ${b3.status}`);
    const b4 = await bild(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'image/svg+xml');
    pruefung('U-12', 'AT-02.06', 'SVG als Bild-Upload wird abgelehnt', 'HTTP 4xx', b4.status >= 400 && b4.status < 500 ? 'OK' : 'BEFUND', `HTTP ${b4.status}`);

    console.log('\n── REST-Schnittstellen: Pfade');
    for (const [id, pfad] of [['S-01', '/%2e%2e/data/organization.json'], ['S-02', '/..%2fserver%2fserver.js'], ['S-03', '/media/permanent/..%2f..%2forganization.json'], ['S-04', '/media/sessions/..%2f..%2f..%2fserver/images/server.js']]) {
      const r = await anfrage(srv.basis, 'GET', pfad);
      const leck = r.status === 200 && (r.text.includes('incidentCommand') || r.text.includes('createServer'));
      pruefung(id, '–', `Pfad außerhalb von public/ nicht abrufbar (${pfad})`, 'HTTP 403/404', leck ? 'BEFUND' : 'OK', `HTTP ${r.status}`);
    }

    console.log('\n── REST-Schnittstellen: Zugriffsschutz (ohne Token, wie ein beliebiges Gerät im Netz)');
    const ohne = (titel, erg) => erg.status < 300 ? 'BEFUND' : erg.status === 403 ? 'OK' : 'FEHLER';
    const detailOhne = (erg, text) => erg.status < 300 ? text : `HTTP ${erg.status}${erg.json?.error ? ` – „${erg.json.error}“` : ''}`;
    const r1 = await anfrage(srv.basis, 'PUT', '/api/organization', { organization: { ...org, vehicles: org.vehicles.map(v => ({ ...v, callSign: 'MANIPULIERT' })) } });
    pruefung('R-01', 'AT-09.03', 'Stammdaten ohne Token überschreiben', 'HTTP 403', ohne('', r1), detailOhne(r1, 'Jedes Gerät im Netz kann Fahrzeuge, Einheiten und Einsatzleitung überschreiben.'));
    const r2 = await anfrage(srv.basis, 'PUT', '/api/scenarios', { scenarios: [] });
    pruefung('R-02', 'AT-09.03', 'Alle Szenarien ohne Token löschen (leere Liste speichern)', 'HTTP 403', ohne('', r2), detailOhne(r2, 'Die Szenario-Bibliothek kann ohne Anmeldung geleert werden.'));
    const r3 = await anfrage(srv.basis, 'POST', '/api/debriefings', { debrief: { id: 'p_debrief', title: 'Prüfung', events: [] } }, trainerToken);
    const r3b = await anfrage(srv.basis, 'DELETE', '/api/debriefings/p_debrief');
    pruefung('R-03', 'AT-11.09', 'Debriefing ohne Token löschen', 'HTTP 403', r3.status >= 300 ? 'FEHLER' : ohne('', r3b), r3.status >= 300 ? `Test-Debriefing konnte mit Token nicht angelegt werden (HTTP ${r3.status}).` : detailOhne(r3b, 'Archivierte Debriefings können ohne Anmeldung gelöscht werden.'));
    const r4 = await anfrage(srv.basis, 'DELETE', '/api/vehicle-types/prueftyp_ok');
    pruefung('R-04', 'AT-02.02', 'Fahrzeugtyp ohne Token löschen', 'HTTP 403', ohne('', r4), detailOhne(r4, 'Kataloge können ohne Anmeldung verändert werden.'));
    const szenarioPut = await anfrage(srv.basis, 'PUT', '/api/scenarios', { scenarios: [{ id: 'p_sz', title: 'Prüfszenario', boardObjects: lageTokens }] }, trainerToken);
    const szenarien = await anfrage(srv.basis, 'GET', '/api/scenarios');
    pruefung('R-05', 'AT-08.01', 'Szenarien (mit verdeckten Zeichen) ohne Token abrufen', 'HTTP 403', szenarioPut.status >= 300 ? 'FEHLER' : szenarien.text.includes('p_haz_verdeckt') ? 'BEFUND' : szenarien.status === 403 ? 'OK' : 'FEHLER',
      szenarioPut.status >= 300 ? `Testszenario konnte mit Token nicht angelegt werden (HTTP ${szenarioPut.status}).` : detailOhne(szenarien, 'GET /api/scenarios liefert jedem Gerät alle Szenarien samt verdeckter Zeichen.'));
    const r6 = await anfrage(srv.basis, 'GET', '/api/debriefings');
    pruefung('R-06', 'AT-11.09', 'Debriefing-Archiv ohne Token abrufen', 'HTTP 403', ohne('', r6), detailOhne(r6, 'Die Liste der Debriefings ist ohne Anmeldung abrufbar.'));
    const r7 = await anfrage(srv.basis, 'POST', '/api/images/upload', { dataUrl: `data:image/png;base64,${Buffer.concat([png, Buffer.alloc(16)]).toString('base64')}`, sessionCode, permanent: true });
    pruefung('R-07', 'AT-02.06', 'Bild ohne Token hochladen', 'HTTP 403', ohne('', r7), detailOhne(r7, 'Bilder können ohne Anmeldung dauerhaft gespeichert werden.'));
    const r8 = await anfrage(srv.basis, 'PUT', '/api/organization', { organization: org }, 'falsches-token');
    pruefung('R-08', 'AT-09.03', 'Stammdaten mit falschem Token überschreiben', 'HTTP 403', ohne('', r8), detailOhne(r8, 'Ein beliebiges Token wird akzeptiert.'));

    console.log('\n── REST-Schnittstellen: berechtigter Zugriff (Positivkontrollen)');
    pruefung('P-09', 'AT-02.01', 'Stammdaten mit Token speichern', 'HTTP 200', orgAntwort.status === 200 ? 'OK' : 'FEHLER', `HTTP ${orgAntwort.status}`);
    const p10 = await anfrage(srv.basis, 'GET', '/api/scenarios', undefined, trainerToken);
    pruefung('P-10', 'AT-04.05', 'Szenarien mit Token abrufen', 'HTTP 200', p10.status === 200 && p10.text.includes('p_sz') ? 'OK' : 'FEHLER', `HTTP ${p10.status}`);
    const p11 = await anfrage(srv.basis, 'GET', '/api/organization');
    pruefung('P-11', 'AT-01.04', 'Organisation bleibt für Teilnehmer lesbar', 'HTTP 200', p11.status === 200 ? 'OK' : 'FEHLER', `HTTP ${p11.status}`);
    ul.schliessen(); await pause(300);
    const ulNeu = await neu('UL_neu'); const p12 = await ulNeu.beitreten(sessionCode, 'trainer', '', undefined, trainerToken);
    pruefung('P-12', 'AT-10.07', 'Übungsleitung lädt neu (neue Fensterkennung, gleiches Token)', 'Beitritt gelingt', p12?.kind === 'JOIN_ACK' ? 'OK' : 'FEHLER', p12?.kind === 'JOIN_ACK' ? '' : `Antwort: ${p12?.message || 'keine'}`);
    await unbesetztPruefungen(srv, clients);
  } finally {
    clients.forEach(c => c.schliessen());
    srv.proc.kill();
    await pause(200);
    try { fs.rmSync(srv.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // Zweiter, kurzer Lauf: Anfragen vom Server-Rechner selbst gelten standardmäßig als vertrauenswürdig.
  console.log('\n── Ausnahme für den Server-Rechner (Standardbetrieb, PLAN_LOKAL_VERTRAUEN nicht gesetzt)');
  const lokal = await serverStarten(true);
  const lokaleClients = [];
  try {
    const sz = (await anfrage(lokal.basis, 'POST', '/api/sessions')).json || {};
    const l1 = await anfrage(lokal.basis, 'GET', '/api/scenarios');
    pruefung('P-13', 'AT-02.01', 'Server-Rechner liest Szenarien ohne Token (Ein-PC-Betrieb)', 'HTTP 200', l1.status === 200 ? 'OK' : 'FEHLER', `HTTP ${l1.status}`);
    const c = new Client('UL_lokal', lokal.basisWs); await c.verbinden(); lokaleClients.push(c);
    const l2 = await c.beitreten(sz.sessionCode, 'trainer', '');
    pruefung('P-14', 'AT-01.01', 'Übungsleitung am Server-Rechner tritt ohne Token bei', 'Beitritt gelingt', l2?.kind === 'JOIN_ACK' ? 'OK' : 'FEHLER', l2?.kind === 'JOIN_ACK' ? '' : `Antwort: ${l2?.message || 'keine'}`);
  } finally {
    lokaleClients.forEach(c => c.schliessen());
    lokal.proc.kill();
    await pause(200);
    try { fs.rmSync(lokal.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  const anzahl = art => ergebnisse.filter(e => e.ergebnis === art).length;
  console.log(`\nErgebnis: ${ergebnisse.length} Prüfungen – OK: ${anzahl('OK')}, BEFUND: ${anzahl('BEFUND')}, FEHLER: ${anzahl('FEHLER')}`);
  if (berichtDatei) {
    const zeilen = ['# Rechte- und Upload-Prüfung – Ergebnis', '', `Datum: ${new Date().toLocaleString('de-DE')}  `, `Ergebnis: ${ergebnisse.length} Prüfungen – OK: ${anzahl('OK')}, BEFUND: ${anzahl('BEFUND')}, FEHLER: ${anzahl('FEHLER')}`, '',
      '| Nr. | Abnahmetest | Prüfung | Erwartung | Ergebnis | Detail |', '|---|---|---|---|---|---|',
      ...ergebnisse.map(e => `| ${e.id} | ${e.bezug} | ${e.titel.replace(/\|/g, '/')} | ${e.erwartung} | **${e.ergebnis}** | ${(e.detail || '').replace(/\|/g, '/')} |`)];
    fs.writeFileSync(berichtDatei, zeilen.join('\n') + '\n', 'utf8');
    console.log(`Bericht geschrieben: ${berichtDatei}`);
  }
  process.exitCode = anzahl('BEFUND') || anzahl('FEHLER') ? 1 : 0;
}

hauptprogramm().catch(error => { console.error(`\nPrüfung abgebrochen: ${error.message}`); process.exitCode = 2; });
