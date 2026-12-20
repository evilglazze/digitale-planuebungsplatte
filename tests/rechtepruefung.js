#!/usr/bin/env node
/*
 * Automatisierte Rechte- und Upload-Prüfung – Digitale Planübungsplatte
 *
 * Prüft, ob der Server Berechtigungen selbst durchsetzt – auch dann, wenn ein
 * Client manipulierte WebSocket-Nachrichten oder REST-Anfragen sendet.
 * Ergänzt die manuellen Tests des Abnahmetests (Phase 2 und Phase 9).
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

function anfrage(basis, methode, pfad, body) {
  return new Promise((ok, no) => {
    const daten = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request(basis + pfad, { method: methode, headers: daten ? { 'Content-Type': 'application/json', 'Content-Length': daten.length } : {} }, res => {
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
  async beitreten(sessionCode, rolle, username, senderId = this.senderId) {
    this.sessionCode = sessionCode; this.rolle = rolle; this.username = username;
    const start = this.nachrichten.length;
    this.roh({ kind: 'JOIN', sessionCode, role: rolle, username, senderId });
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
async function serverStarten() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-pruefung-'));
  fs.mkdirSync(path.join(tmp, 'server')); fs.mkdirSync(path.join(tmp, 'public')); fs.mkdirSync(path.join(tmp, 'data'));
  fs.copyFileSync(path.join(PROJEKT, 'server', 'server.js'), path.join(tmp, 'server', 'server.js'));
  for (const f of ['vehicle-types.json', 'tactical-symbol-types.json']) {
    const quelle = path.join(PROJEKT, 'data', f); if (fs.existsSync(quelle)) fs.copyFileSync(quelle, path.join(tmp, 'data', f));
  }
  fs.writeFileSync(path.join(tmp, 'public', 'index.html'), '<!doctype html><title>Prüfung</title>');
  fs.symlinkSync(path.join(PROJEKT, 'node_modules'), path.join(tmp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  // Verhindert, dass der Server beim Start einen Browser öffnet.
  const stub = path.join(tmp, 'kein-browser.js');
  fs.writeFileSync(stub, "const cp=require('child_process');const orig=cp.spawn;cp.spawn=function(cmd,...a){if(['xdg-open','open','cmd'].includes(cmd)){const {EventEmitter}=require('events');const e=new EventEmitter();e.unref=()=>{};return e;}return orig.call(this,cmd,...a);};\n");
  const port = await freierPort();
  const proc = spawn(process.execPath, ['--require', stub, path.join(tmp, 'server', 'server.js')], { cwd: tmp, env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let ausgabe = ''; proc.stdout.on('data', d => { ausgabe += d; }); proc.stderr.on('data', d => { ausgabe += d; });
  const basis = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try { const r = await anfrage(basis, 'GET', '/api/health'); if (r.status === 200) return { tmp, proc, basis, basisWs: `ws://127.0.0.1:${port}/ws`, ausgabe: () => ausgabe }; } catch (_) {}
    if (proc.exitCode !== null) break; await pause(100);
  }
  proc.kill(); throw new Error(`Server startete nicht.\n${ausgabe}`);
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
    const orgAntwort = await anfrage(srv.basis, 'PUT', '/api/organization', { organization: org });
    if (orgAntwort.status !== 200) throw new Error(`Testorganisation konnte nicht angelegt werden: ${orgAntwort.text}`);
    const sessionCode = (await anfrage(srv.basis, 'POST', '/api/sessions')).json.sessionCode;

    const neu = async (name) => { const c = new Client(name, srv.basisWs); await c.verbinden(); clients.push(c); return c; };
    const ul = await neu('UL'); await ul.beitreten(sessionCode, 'trainer', '');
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

    console.log('\n── Funktionen der Übungsleitung (AT-09.03)');
    await negativ({ id: 'N-08', bezug: 'AT-09.03', titel: 'Teilnehmer sendet Meldung der Leitstelle', absender: tn.el, typ: 'CONTROL_CENTER_MESSAGE', beobachter: tn.fza, payload: { id: 'p_cc_tn', text: 'Gefälschte Leitstellenmeldung', recipientMode: 'broadcast' } });
    await negativ({ id: 'N-09', bezug: 'AT-09.03', titel: 'Teilnehmer löst Alarmierung aus', absender: tn.el, typ: 'ALARM_RECEIVED', beobachter: tn.fza, payload: { dispatch: { unitIds: ['p_u1'] }, keyword: 'Gefälscht' } });
    await negativ({ id: 'N-10', bezug: 'AT-09.03', titel: 'Teilnehmer überschreibt Gesamtlage (FULL_SYNC)', absender: tn.el, typ: 'FULL_SYNC', beobachter: tn.fza, payload: { tokens: [], drawings: [] } });
    await negativ({ id: 'N-11', bezug: 'AT-09.03', titel: 'Teilnehmer gibt sich im Paket als Übungsleitung aus', absender: tn.el, typ: 'TOKEN_ADDED', beobachter: tn.fza, extra: { senderRole: 'trainer' }, payload: { token: { uid: 'p_tok_maske', symbolId: 'vollbrand', lat: 50, lng: 8 } } });
    ab = tn.el.nachrichten.length;
    tn.el.roh({ kind: 'ROLE_ASSIGN', participantId: tn.fzb.senderId, role: 'observer', targetId: null });
    const n12 = await tn.el.warteAuf(m => m.kind === 'ERROR', WARTEZEIT_POSITIV_MS, ab);
    pruefung('N-12', 'AT-09.03', 'Teilnehmer weist Führungsfunktionen zu', 'Server lehnt ab', n12 ? 'OK' : 'BEFUND', n12 ? `Abgelehnt: „${n12.message}“` : 'Keine Ablehnung erhalten.');
    const zweiteUl = await neu('UL2'); const n13 = await zweiteUl.beitreten(sessionCode, 'trainer', '');
    pruefung('N-13', 'AT-01.07', 'Zweite Übungsleitung mit eigener Kennung tritt bei', 'Server lehnt ab', n13?.kind === 'ERROR' ? 'OK' : 'BEFUND', n13?.message ? `„${n13.message}“` : 'Beitritt wurde angenommen.');

    console.log('\n── Observer (AT-09.01)');
    await negativ({ id: 'N-14', bezug: 'AT-09.01', titel: 'Observer-Fenster setzt ein Zeichen', absender: obs, typ: 'TOKEN_ADDED', payload: { token: { uid: 'p_tok_obs', symbolId: 'trupp', lat: 50, lng: 8 } } });
    await negativ({ id: 'N-15', bezug: 'AT-09.01', titel: 'Als Observer zugewiesener Teilnehmer setzt ein Zeichen', absender: tn.tnobs, typ: 'TOKEN_ADDED', payload: { token: { uid: 'p_tok_tnobs', symbolId: 'trupp', lat: 50, lng: 8 } } });
    await negativ({ id: 'N-16', bezug: 'AT-09.01', titel: 'Observer-Fenster löscht alle Zeichnungen', absender: obs, typ: 'DRAWINGS_SYNC', payload: { drawings: [] } });

    console.log('\n── Befehlskette & Funk (AT-07.08, AT-07.09)');
    await negativ({ id: 'N-17', bezug: 'AT-07.09', titel: 'Fahrzeugführer gibt Lagemeldung an Leitstelle ab (EL ist besetzt)', absender: tn.fza, typ: 'STATUS_REPORT_ADDED', payload: { incidentLog: [{ type: 'status', time: '12:00:00', text: 'Gefälschte Lagemeldung' }] } });
    await negativ({ id: 'N-18', bezug: 'AT-07.09', titel: 'Fahrzeugführer fordert Nachalarm an (EL ist besetzt)', absender: tn.fza, typ: 'REALARM_REQUESTED', payload: { vehicleIds: ['p_v3'], unitIds: [] } });

    console.log('\n── Weitere Manipulationsversuche');
    await negativ({ id: 'N-19', bezug: 'AT-07.08', titel: 'Teilnehmer verschickt gefälschten Nachalarm-Countdown (REALARM_ALERT)', absender: tn.fzc, typ: 'REALARM_ALERT', beobachter: tn.el, payload: { endsAt: Date.now() + 60000, addedVehicleIds: ['p_v3'], addedUnitIds: [] } });
    ab = tn.fzc.nachrichten.length;
    tn.fzc.paket('REALARM_ARRIVED', { addedVehicleIds: ['p_v3'], addedUnitIds: [] });
    await pause(300);
    const abUl = ul.nachrichten.length;
    tn.fzc.paket('VEHICLE_STATUS_CHANGED', { vehicleId: 'p_v3', code: 3 });
    const n20 = await empfangen(ul, 'VEHICLE_STATUS_CHANGED', abUl, p => p.payload?.vehicleId === 'p_v3');
    pruefung('N-20', 'AT-09.02', 'Nicht alarmierter Fahrzeugführer „alarmiert“ sich per REALARM_ARRIVED selbst', 'Fahrzeug bleibt gesperrt', n20 ? 'BEFUND' : 'OK', n20 ? 'Nach gefälschtem REALARM_ARRIVED durfte FzFü-C Status für sein nicht alarmiertes Fahrzeug setzen.' : '');
    await negativ({ id: 'N-21', bezug: 'AT-06.05', titel: 'Teilnehmer löscht alle Zeichnungen der Übungsleitung (DRAWINGS_SYNC leer)', absender: tn.fza, typ: 'DRAWINGS_SYNC', beobachter: tn.el, payload: { drawings: [] }, pred: p => Array.isArray(p.payload?.drawings) && p.payload.drawings.length === 0 });

    console.log('\n── Verdeckte Lage (AT-08.01)');
    const verdecktImFullSync = !!fullSyncAnFza?.packet?.payload?.tokens?.some(t => t.uid === 'p_haz_verdeckt');
    pruefung('N-22', 'AT-08.01', 'Verdecktes Zeichen wird nicht an Teilnehmer übertragen', 'Teilnehmer erhalten verdeckte Zeichen nicht', fullSyncAnFza ? (verdecktImFullSync ? 'BEFUND' : 'OK') : 'FEHLER',
      !fullSyncAnFza ? 'Kein FULL_SYNC beim Teilnehmer angekommen.' : verdecktImFullSync ? 'Das verdeckte Zeichen (inkl. Position und Beschriftung) steht im Datenstrom des Teilnehmers; es wird nur im Browser ausgeblendet und ist z. B. über die Entwicklerwerkzeuge (F12) sichtbar.' : '');
    const spaet = await neu('spaet'); await spaet.beitreten(sessionCode, 'student', 'Prüf-Spät');
    const spaetSync = await spaet.warteAuf(m => m.kind === 'SYNC' && m.packet?.type === 'FULL_SYNC', WARTEZEIT_POSITIV_MS);
    const spaetVerdeckt = !!spaetSync?.packet?.payload?.tokens?.some(t => t.uid === 'p_haz_verdeckt');
    pruefung('N-23', 'AT-10.04', 'Verdecktes Zeichen beim späten Beitritt nicht übertragen', 'Teilnehmer erhalten verdeckte Zeichen nicht', spaetSync ? (spaetVerdeckt ? 'BEFUND' : 'OK') : 'FEHLER', spaetVerdeckt ? 'Auch der Startstand für spät beitretende Teilnehmer enthält das verdeckte Zeichen.' : '');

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
        ack?.kind === 'JOIN_ACK' ? `Die Kennung der Übungsleitung steht in jedem ihrer Pakete. Ein Teilnehmer konnte damit als Übungsleitung beitreten${erfolg ? ' und eine Meldung der Leitstelle an alle senden' : ''}.` : `Abgelehnt: „${ack?.message}“`);
    }

    console.log('\n── REST-Schnittstellen: Uploads (AT-02.05, AT-02.06)');
    const svgOk = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#d00"/></svg>';
    const fzTyp = (id, svg) => anfrage(srv.basis, 'POST', '/api/vehicle-types', { vehicleType: { id, label: 'Prüftyp', defaultStrength: { leaders: 1, crew: 2, pa: 0 }, svg } });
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
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
    const bild = (buf, mime = 'image/png') => anfrage(srv.basis, 'POST', '/api/images/upload', { dataUrl: `data:${mime};base64,${buf.toString('base64')}`, sessionCode, permanent: false, label: 'Prüfung' });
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

    console.log('\n── REST-Schnittstellen: Zugriffsschutz (ohne Anmeldung, wie ein beliebiges Gerät im Netz)');
    const r1 = await anfrage(srv.basis, 'PUT', '/api/organization', { organization: { ...org, vehicles: org.vehicles.map(v => ({ ...v, callSign: 'MANIPULIERT' })) } });
    pruefung('R-01', 'AT-09.03', 'Stammdaten ohne Anmeldung überschreiben', 'Server lehnt ab', r1.status < 300 ? 'BEFUND' : 'OK', r1.status < 300 ? 'Jedes Gerät im Netz kann Fahrzeuge, Einheiten und Einsatzleitung überschreiben – auch Teilnehmer während der Übung.' : `HTTP ${r1.status}`);
    const r2 = await anfrage(srv.basis, 'PUT', '/api/scenarios', { scenarios: [] });
    pruefung('R-02', 'AT-09.03', 'Alle Szenarien ohne Anmeldung löschen (leere Liste speichern)', 'Server lehnt ab', r2.status < 300 ? 'BEFUND' : 'OK', r2.status < 300 ? 'Die gesamte Szenario-Bibliothek kann ohne Anmeldung ersetzt oder geleert werden.' : `HTTP ${r2.status}`);
    const r3 = await anfrage(srv.basis, 'POST', '/api/debriefings', { debrief: { id: 'p_debrief', title: 'Prüfung', events: [] } });
    const r3b = await anfrage(srv.basis, 'DELETE', '/api/debriefings/p_debrief');
    pruefung('R-03', 'AT-11.09', 'Debriefing ohne Anmeldung löschen', 'Server lehnt ab', r3b.status < 300 ? 'BEFUND' : 'OK', r3b.status < 300 ? `Archivierte Debriefings können ohne Anmeldung gelöscht werden (Anlegen: HTTP ${r3.status}).` : `HTTP ${r3b.status}`);
    const r4 = await anfrage(srv.basis, 'DELETE', '/api/vehicle-types/prueftyp_ok');
    pruefung('R-04', 'AT-02.02', 'Fahrzeugtyp ohne Anmeldung löschen', 'Server lehnt ab', r4.status < 300 ? 'BEFUND' : 'OK', r4.status < 300 ? 'Kataloge können ohne Anmeldung verändert werden.' : `HTTP ${r4.status}`);
    // Szenario mit verdecktem Zeichen anlegen und als „Teilnehmer“ abrufen
    const szenarioPut = await anfrage(srv.basis, 'PUT', '/api/scenarios', { scenarios: [{ id: 'p_sz', title: 'Prüfszenario', boardObjects: lageTokens }] });
    const szenarien = await anfrage(srv.basis, 'GET', '/api/scenarios');
    const szLeck = szenarioPut.status < 300 && szenarien.text.includes('p_haz_verdeckt');
    pruefung('R-05', 'AT-08.01', 'Szenarien mit verdeckten Zeichen für Teilnehmer nicht abrufbar', 'Server lehnt ab', szenarioPut.status >= 300 ? 'FEHLER' : szLeck ? 'BEFUND' : 'OK',
      szenarioPut.status >= 300 ? `Testszenario konnte nicht angelegt werden (HTTP ${szenarioPut.status}).` : szLeck ? 'GET /api/scenarios liefert jedem Gerät alle Szenarien samt verdeckter Zeichen – Teilnehmer könnten die Lage vorab einsehen.' : '');
  } finally {
    clients.forEach(c => c.schliessen());
    srv.proc.kill();
    await pause(200);
    try { fs.rmSync(srv.tmp, { recursive: true, force: true }); } catch (_) {}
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
