#!/usr/bin/env node
/*
 * Browserprüfung Karte und Platzierung – Digitale Planübungsplatte
 *
 * Prüft in echten Browserfenstern (Übungsleitung und Teilnehmer), dass Zeichen beim
 * Ziehen, Platzieren und Synchronisieren nicht springen (docs/plan-karte-platzierung.md).
 *
 * Aufruf:  npm run test:karte      (oder: node tests/kartenplatzierung.js)
 *
 * Voraussetzung: Playwright mit Chromium (bewusst keine Projektabhängigkeit) und
 * Internetzugang für Leaflet/MapLibre. Installation außerhalb des Projekts, z. B.:
 *   npm install -g playwright && npx playwright install chromium
 * Anderer Ort der Anwendung: PLAN_APP_ORDNER=/pfad node tests/kartenplatzierung.js
 *
 * Sicherheit der echten Daten: Der Server läuft in einer temporären Kopie auf einem
 * freien Port; data/ des Projekts bleibt unberührt.
 *
 * Exit-Code 0 = alles OK, 1 = mindestens ein FEHLER, 2 = Prüfung nicht durchführbar.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn, execSync } = require('child_process');

const PROJEKT = path.resolve(process.env.PLAN_APP_ORDNER || path.join(__dirname, '..'));
const ergebnisse = [];
const pause = ms => new Promise(r => setTimeout(r, ms));

function playwrightLaden() {
  try { return require('playwright'); } catch (_) {}
  try { return require(path.join(execSync('npm root -g', { encoding: 'utf8' }).trim(), 'playwright')); } catch (_) {}
  console.error('Playwright wurde nicht gefunden – die Prüfung wurde NICHT durchgeführt.\nInstallation: npm install -g playwright && npx playwright install chromium');
  process.exit(2);
}
function freierPort() {
  return new Promise((ok, no) => { const s = net.createServer(); s.unref(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
}
function pruefung(id, titel, bestanden, detail) {
  ergebnisse.push(bestanden);
  console.log(`${bestanden ? '\x1b[32mOK    ' : '\x1b[31mFEHLER'}\x1b[0m ${id}  ${titel}${bestanden ? '' : `\n         → ${JSON.stringify(detail)}`}`);
}
async function serverStarten() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-karte-'));
  for (const d of ['server', 'public']) fs.cpSync(path.join(PROJEKT, d), path.join(tmp, d), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data'));
  for (const f of ['vehicle-types.json', 'tactical-symbol-types.json']) fs.copyFileSync(path.join(PROJEKT, 'data', f), path.join(tmp, 'data', f));
  fs.symlinkSync(path.join(PROJEKT, 'node_modules'), path.join(tmp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const stub = path.join(tmp, 'kein-browser.js');
  fs.writeFileSync(stub, "const cp=require('child_process');const orig=cp.spawn;cp.spawn=function(cmd,...a){if(['xdg-open','open','cmd'].includes(cmd)){const {EventEmitter}=require('events');const e=new EventEmitter();e.unref=()=>{};return e;}return orig.call(this,cmd,...a);};");
  return prozessStarten(tmp, await freierPort());
}
// Startet den Server in einem vorhandenen Ordner, auch wiederholt (Neustart).
async function prozessStarten(tmp, port) {
  const proc = spawn(process.execPath, ['--require', path.join(tmp, 'kein-browser.js'), path.join(tmp, 'server', 'server.js')], { cwd: tmp, env: { ...process.env, PLAN_UPDATE: '0', PORT: String(port), PLAN_LOKAL_VERTRAUEN: '0' }, stdio: 'ignore' });
  const basis = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(basis + '/api/health')).ok) return { tmp, proc, port, basis }; } catch (_) {} await pause(100); }
  proc.kill(); throw new Error('Server startete nicht.');
}

// Netzausfall, den der Browser nicht meldet: Zwischen Fenster und Server liegt eine Leitung, die verstummt,
// ohne die Verbindung zu schließen. Eigene Übung, läuft parallel zu den übrigen Prüfungen.
async function netzausfall(browser, basis, fehlerImBrowser) {
  let stumm = false; const offen = new Set();
  const leitung = net.createServer(c => {
    const s = net.connect(new URL(basis).port, '127.0.0.1'), v = { stumm, zu() { c.destroy(); s.destroy(); } }; offen.add(v);
    c.on('data', d => { if (!v.stumm) s.write(d); }); s.on('data', d => { if (!v.stumm) c.write(d); });
    for (const x of [c, s]) { x.on('error', () => {}); x.on('close', () => { if (!v.stumm) v.zu(); offen.delete(v); }); }
  });
  await new Promise(ok => leitung.listen(0, '127.0.0.1', ok));
  const ueber = `http://127.0.0.1:${leitung.address().port}`;
  try {
    const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
    const fenster = async (adresse, rolle, zusatz = '') => {
      const seite = await (await browser.newContext()).newPage();
      seite.on('pageerror', e => fehlerImBrowser.push(`Netzausfall: ${e.message}`));
      if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
      await seite.goto(`${adresse}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
      await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
      return seite;
    };
    const ul = await fenster(ueber, 'trainer'), tn = await fenster(basis, 'student', '&username=Netz');
    const banner = () => ul.evaluate(() => { const b = document.getElementById('network-connection-banner'); return !!b && !b.classList.contains('hidden'); });
    const strich = (seite, id) => seite.evaluate(id => { const m = state.map.getCenter(), z = { id, type: 'arrow', color: '#EF4444', ownerRole: state.isStudentWindow ? 'student' : 'trainer', ownerName: currentActorName(), points: [{ lat: m.lat, lng: m.lng }, { lat: m.lat + 0.0003, lng: m.lng }] }; state.drawings.push(z); broadcastDrawingChange([z]); }, id);
    await ul.evaluate(() => { const d = canonicalDispatch(state.dispatch); broadcastLiveSync('ALARM_RECEIVED', { dispatch: { ...d, keyword: 'Netz' } }); const m = state.map.getCenter(), t = { uid: 'n_z', symbolId: 'trupp', lat: m.lat, lng: m.lng, label: 'Trupp', note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'student', ownerName: 'Netz' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); });
    await pause(5000);
    const ruhigVorher = !(await banner());
    stumm = true; for (const v of offen) v.stumm = true;
    const beginn = Date.now();
    await strich(ul, 'n_ul'); await strich(tn, 'n_tn');
    await tn.evaluate(() => {
      const t = state.tokens.find(x => x.uid === 'n_z');
      for (const text of ['Tr', 'Trupp', 'Trupp 1']) { t.label = text; broadcastTokenChange(t, ['label']); }
      broadcastLiveSync('STUDENT_ALARM_ACK', { keyword: 'Netz' });
    });
    const stoerungsZeit = await tn.evaluate(() => Date.now());
    await ul.evaluate(() => { state.windAngle = 123; broadcastLiveSync('WIND_UPDATED', { windAngle: 123, windSpeed: 7 }); });
    const gemeldet = await ul.waitForFunction(() => !networkJoined && /unterbrochen/.test(document.getElementById('network-connection-banner')?.textContent || ''), null, { timeout: 20000 }).then(() => true, () => false);
    const dauer = Date.now() - beginn;
    await pause(2000); // der erste neue Versuch läuft ebenfalls ins Leere
    stumm = false;
    const zurueck = await ul.waitForFunction(() => networkJoined, null, { timeout: 25000 }).then(() => true, () => false); await pause(800);
    const stand = await Promise.all([ul, tn].map(s => s.evaluate(() => `${state.drawings.map(d => d.id).sort().join()} Wind ${state.windAngle}`)));
    const verlauf = await ul.evaluate(() => state.debrief.events.map(e => ({ actor: e.actor, type: e.type, label: e.label, at: Date.parse(e.timestamp), sek: e.exerciseSeconds, striche: 0 })).map((e, i) => ({ ...e, striche: state.debrief.snapshots.find(s => s.eventIndex === i)?.state.drawings.length })));
    const protokolle = await Promise.all([ul, tn].map(s => s.evaluate(() => state.incidentLog.filter(e => e.type === 'alarm_ack' && e.actor === 'Netz').length)));
    return { verlauf, stoerungsZeit, protokolle, ruhigVorher, gemeldet, dauer, zurueck, bannerWeg: !(await banner()), stand };
  } finally { for (const v of offen) v.zu(); leitung.close(); }
}

// Tablet als Teilnehmer: Safari (iPadOS) verwirft den Klick, wenn sich zwischen Antippen und Klick Inhalte ändern.
// Chromium tut das nicht, deshalb wird geprüft, dass die App in dieser Zeit nichts an der Seite ändert.
async function touchBedienung(browser, fehlerImBrowser) {
  const eigener = await serverStarten(); // eigene Stammdaten, ohne die übrigen Prüfungen zu beeinflussen
  try { return await touchAblauf(browser, eigener.basis, fehlerImBrowser); }
  finally { eigener.proc.kill(); await pause(200); try { fs.rmSync(eigener.tmp, { recursive: true, force: true }); } catch (_) {} }
}
async function touchAblauf(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const staerke = { leaders: 1, crew: 1, pa: 0 }, organization = { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: 't_v0' }, vehicles: [{ id: 't_v0', symbolId: 'elw1', callSign: '8-11-1', leaderEnabled: false, defaultStrength: staerke }, { id: 't_v1', symbolId: 'hlf20', callSign: '8-44-1', leaderEnabled: true, defaultStrength: staerke }], units: [{ id: 't_u1', name: 'Zug', type: 'zug', vehicleIds: ['t_v1'], leaderEnabled: true }] };
  await fetch(basis + '/api/organization', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Uebungsleitung-Token': trainerToken }, body: JSON.stringify({ organization }) });
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext(optionen)).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Tablet: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Tablet', { viewport: { width: 1440, height: 834 }, hasTouch: true, isMobile: true });
  const id = await tn.evaluate(() => window.planRoleNetwork.senderId());
  await pause(300);
  await ul.evaluate(id => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId: id, role: 'incident_commander', targetId: null })), id);
  await tn.evaluate(() => { const m = state.map.getCenter(), t = { uid: 'tab1', symbolId: 'trupp', lat: m.lat, lng: m.lng, label: 'Trupp', note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'student', ownerName: 'Tablet' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); renderAllTokens(); });
  await ul.evaluate(() => { state.dispatch = canonicalDispatch({ ...state.dispatch, keyword: 'B3', address: 'Testweg', vehicleIds: ['t_v1'], unitIds: ['t_u1'] }); broadcastLiveSync('FULL_SYNC', { ...buildLiveSyncSnapshot(true), keepTokens: true }); broadcastLiveSync('ALARM_RECEIVED', { dispatch: state.dispatch }); });
  await tn.waitForFunction(() => !document.getElementById('student-alarm-modal').classList.contains('hidden'), null, { timeout: 10000 });
  await tn.evaluate(() => document.getElementById('student-alarm-modal').classList.add('hidden'));
  await tn.waitForFunction(() => document.querySelector('#phone-nav [data-nav=report]'), null, { timeout: 5000 });
  await tn.evaluate(() => {
    window.__vor = []; let aktiv = false;
    // Die Übungsuhr läuft unabhängig vom Antippen sekündlich weiter und zählt nicht mit.
    new MutationObserver(l => { if (aktiv) window.__vor.push(...l.map(m => m.target.id || m.target.tagName).filter(id => !['scenario-timer', 'phone-time'].includes(id))); }).observe(document.body, { subtree: true, childList: true, attributes: true });
    addEventListener('pointerdown', () => { aktiv = true; }, true); addEventListener('click', () => { aktiv = false; }, true);
  });
  const abgeschnitten = await tn.evaluate(() => { const l = document.getElementById('drawing-toolbar').getBoundingClientRect(), k = document.getElementById('board-container').getBoundingClientRect(); return [...document.querySelectorAll('#drawing-toolbar button')].filter(b => { const r = b.getBoundingClientRect(); return r.width && (r.left < l.left || r.right > l.right || r.right > k.right || r.bottom > k.bottom); }).map(b => b.title); });
  await tn.locator('[data-tool="hose_b"]').tap();
  const werkzeug = await tn.evaluate(() => state.activeTool);
  const finger = await tn.context().newCDPSession(tn), f = await tn.locator('#board-container').boundingBox(), p = [f.x + f.width / 2, f.y + f.height / 2 + 60];
  for (const [type, dx] of [['touchStart', 0], ['touchMove', 40], ['touchMove', 90], ['touchEnd']]) await finger.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: p[0] + dx, y: p[1] }] });
  await pause(300);
  const gezeichnet = await ul.evaluate(() => state.drawings.map(d => `${d.type} ${d.ownerName}`).join());
  await tn.locator('[data-tool="select"]').tap();
  await tn.evaluate(() => { window.__vor = []; });
  await tn.locator('#phone-nav [data-nav=report]').tap(); await pause(100);
  const dialog = await tn.evaluate(() => { const m = document.getElementById('student-status-report-modal'), offen = !m.classList.contains('hidden'); m.classList.add('hidden'); return offen; });
  // Fahrzeug aus der Leiste der alarmierten Kräfte antippen, dann auf die Karte setzen
  await tn.locator('#phone-forces button').first().tap();
  const aenderungenVorKlick = await tn.evaluate(() => window.__vor);
  await tn.touchscreen.tap(p[0] - 60, p[1] + 60); await pause(300);
  const fahrzeug = await ul.evaluate(() => state.tokens.some(t => t.vehicleId === 't_v0'));
  // Zeichen mit dem Finger ziehen: am Symbol und an der Beschriftung, in 2D und 3D. Gemessen wird bei der Übungsleitung.
  const ziehen = async (punkt, uid) => {
    const mitte = () => tn.evaluate(() => { const m = state.view3dActive ? state.map3d.getCenter() : state.map.getCenter(); return [m.lat, m.lng]; }), karte = await mitte();
    const [x, y] = await punkt(), vorher = await tn.evaluate(uid => { const t = state.tokens.find(t => t.uid === uid); return [t.lat, t.lng]; }, uid);
    for (let i = 0; i <= 10; i++) { await finger.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x: x + i * 12, y: y + i * 6 }] }); await pause(30); }
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pause(400);
    const [x2, y2] = await punkt(), nachher = await ul.evaluate(uid => { const t = state.tokens.find(t => t.uid === uid); return [t.lat, t.lng]; }, uid);
    const karte2 = await mitte();
    if (Math.hypot(karte2[0] - karte[0], karte2[1] - karte[1]) > 1e-7) return 'Karte hat sich mitbewegt';
    return Math.hypot(x2 - x - 120, y2 - y - 60) <= 4 && Math.abs(nachher[0] - vorher[0]) > 1e-6 && Math.abs(nachher[1] - vorher[1]) > 1e-6 ? 'ok' : `${Math.round(x2 - x)}/${Math.round(y2 - y)} statt 120/60`;
  };
  // In einem Schritt messen: Wird das Zeichen gerade neu gezeichnet, liefert boundingBox() sonst das schon entfernte Element (null).
  const mitteVon = sel => () => tn.evaluate(sel => { const b = document.querySelector(sel).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }, sel);
  // Safari hinterlässt beim Ziehen Abbilder, wenn das Zeichen dabei einen Filter oder eine Filteranimation bekommt.
  const ebene = await tn.evaluate(() => { const n = document.querySelector('#tokens-layer [data-uid="tab1"]'); n.classList.add('is-dragging'); const s = getComputedStyle(n), r = `${s.willChange} ${s.filter} ${s.transitionDuration}`; n.classList.remove('is-dragging'); return r; });
  const gezogen = { ebene: ebene === 'transform none 0s' ? 'ok' : ebene, symbol2d: await ziehen(mitteVon('#tokens-layer [data-uid="tab1"] .token-box'), 'tab1'), text2d: await ziehen(mitteVon('#tokens-layer [data-uid="tab1"] .token-texts > *'), 'tab1') };
  // Abstand zum gesetzten Fahrzeug, damit der Finger das richtige Zeichen trifft
  const versetzen = lng => tn.evaluate(lng => { const m = state.map.getCenter(), t = state.tokens.find(t => t.uid === 'tab1'), orig = { fromLat: t.lat, fromLng: t.lng }; t.lat = m.lat; t.lng = m.lng + lng; renderAllTokens(); finishTokenMove(t, true, orig); }, lng);
  await versetzen(-0.0004);
  await tn.locator('#btn-map-view-3d').tap(); await tn.waitForFunction(() => state.view3dActive && state.map3dMarkers.get('tab1')?.getElement().querySelector('.token-grip'), null, { timeout: 20000 }); await pause(800);
  gezogen.symbol3d = await ziehen(mitteVon('.map3d-token[data-uid="tab1"] .token-grip polygon'), 'tab1');
  const langes = async sel => {
    await tn.evaluate(() => { window.__enden = 0; if (!window.__ftm) { window.__ftm = finishTokenMove; finishTokenMove = (...a) => { window.__enden++; return window.__ftm(...a); }; } });
    const [x, y] = await mitteVon(sel)();
    for (let i = 0; i <= 40; i++) {
      await finger.send('Input.dispatchTouchEvent', { type: i ? 'touchMove' : 'touchStart', touchPoints: [{ x: x - i * 3, y: y + 40 * Math.sin(i / 5) }] });
      if (i % 5 === 2) await ul.evaluate(() => broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true)));
      await pause(40);
    }
    const vorher = await tn.evaluate(() => window.__enden);
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pause(400);
    const [x2] = await mitteVon(sel)(), nachher = await tn.evaluate(() => window.__enden);
    return vorher === 0 && nachher === 1 && Math.abs(x2 - x + 120) <= 4 ? 'ok' : `vor dem Loslassen ${vorher}, insgesamt ${nachher} Abschlüsse, Weg ${Math.round(x2 - x)} statt -120`;
  };
  // Zwischen Berühren und erster Bewegung zeichnet die Ansicht neu (Karte fertig geladen, Lage aktualisiert)
  const mitNeuzeichnen = async sel => {
    const [x, y] = await mitteVon(sel)();
    await finger.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await tn.evaluate(() => refresh3dTacticalContent());
    for (let i = 1; i <= 10; i++) { await finger.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 4, y }] }); await pause(30); }
    await finger.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pause(400);
    const [x2] = await mitteVon(sel)();
    return Math.abs(x2 - x - 40) <= 4 ? 'ok' : `Weg ${Math.round(x2 - x)} statt 40`;
  };
  gezogen.neuzeichnen3d = await mitNeuzeichnen('.map3d-token[data-uid="tab1"] .token-grip polygon');
  gezogen.text3d = await ziehen(mitteVon('.map3d-token[data-uid="tab1"] .token-texts > *'), 'tab1');
  gezogen.lang3d = await langes('.map3d-token[data-uid="tab1"] .token-texts > *');
  await tn.locator('#btn-map-view-2d').tap(); await tn.waitForFunction(() => !state.view3dActive); await versetzen(0.001); await pause(500);
  gezogen.lang2d = await langes('#tokens-layer [data-uid="tab1"] .token-texts > *');
  return { gezogen, dialog, fahrzeug, abgeschnitten, werkzeug, gezeichnet, aenderungenVorKlick };
}

// Neuladen der Übungsleitung: Kein Ereignis fehlt im Debriefing, keines steht doppelt.
async function neuladen(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const kontext = await browser.newContext(), adresse = rolle => `${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}`;
  await kontext.addInitScript(([c, t]) => { try { localStorage.setItem('ffw_trainer_token_v1_' + c, t); } catch (_) {} }, [sessionCode, trainerToken]);
  const ul = await kontext.newPage(), tn = await (await browser.newContext()).newPage();
  for (const s of [ul, tn]) s.on('pageerror', e => fehlerImBrowser.push(`Neuladen: ${e.message}`));
  const oeffnen = async (seite, url) => { await seite.goto(url, { waitUntil: 'domcontentloaded' }); await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 }); };
  await oeffnen(ul, adresse('trainer')); await oeffnen(tn, adresse('student') + '&username=Lade');
  const strich = (seite, id) => seite.evaluate(id => { const m = state.map.getCenter(), z = { id, type: 'arrow', color: '#EF4444', ownerRole: state.isStudentWindow ? 'student' : 'trainer', ownerName: currentActorName(), points: [{ lat: m.lat, lng: m.lng }, { lat: m.lat + 0.0003, lng: m.lng }] }; state.drawings.push(z); broadcastDrawingChange([z]); }, id);
  const beschriften = (seite, text) => seite.evaluate(text => { const t = state.tokens.find(x => x.uid === 'l_z'); t.label = text; broadcastTokenChange(t, ['label']); }, text);
  const verlauf = () => ul.evaluate(() => state.debrief.events.map((e, i) => { const s = state.debrief.snapshots.find(s => s.eventIndex === i)?.state; return { actor: e.actor, type: e.type, label: e.label, at: Date.parse(e.timestamp), sek: e.exerciseSeconds, striche: s?.drawings.length, name: s?.tokens.find(t => t.uid === 'l_z')?.label }; }));
  await ul.evaluate(() => { const d = canonicalDispatch(state.dispatch); startScenarioTimer(true); broadcastLiveSync('ALARM_RECEIVED', { dispatch: { ...d, keyword: 'Laden' } }); const m = state.map.getCenter(), t = { uid: 'l_z', symbolId: 'trupp', lat: m.lat, lng: m.lng, label: 'Trupp', note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'student', ownerName: 'Lade' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); });
  await tn.waitForFunction(() => state.tokens.some(t => t.uid === 'l_z')); await pause(1500);
  // unmittelbar vor dem Verlassen: beide Seiten zeichnen, Teilnehmer beschriftet
  await strich(tn, 'l_1'); await beschriften(tn, 'Vorher'); await ul.waitForFunction(() => state.drawings.some(d => d.id === 'l_1') && state.tokens[0].label === 'Vorher'); await strich(ul, 'l_2');
  await ul.goto(basis + '/LICENSE');
  await strich(tn, 'l_3'); await beschriften(tn, 'Waehrend'); await tn.evaluate(() => broadcastLiveSync('STUDENT_ALARM_ACK', { keyword: 'Laden' }));
  const zeit = Date.now(); await pause(3000);
  await oeffnen(ul, adresse('trainer')); await pause(500);
  const erster = await verlauf(), lage = await ul.evaluate(() => ({ striche: state.drawings.map(d => d.id).sort().join(), name: state.tokens.find(t => t.uid === 'l_z')?.label, quittungen: state.incidentLog.filter(e => e.type === 'alarm_ack').length, sek: state.timerSeconds }));
  await oeffnen(ul, adresse('trainer')); await pause(500); const sofort = (await verlauf()).length;
  await pause(3500); await oeffnen(ul, adresse('trainer')); await pause(500);
  const erg = { erster, lage, zeit, laengen: [erster.length, sofort, (await verlauf()).length] };
  await kontext.close(); await tn.context().close();
  return erg;
}

// Gerätehaus: folgt der Karte beim schnellen Verschieben auf eigener Grafikebene und ohne Filter. Safari ließ sonst Abbilder stehen; das ist nur am iPad selbst zu sehen.
async function geraetehausFolgt(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const seite = await (await browser.newContext({ viewport: { width: 1366, height: 1024 } })).newPage();
  seite.on('pageerror', e => fehlerImBrowser.push(`Gerätehaus: ${e.message}`));
  await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
  await seite.goto(`${basis}/index.html?sync=network&role=trainer&session=${sessionCode}`, { waitUntil: 'domcontentloaded' });
  await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 60000 });
  await seite.evaluate(() => { const c = state.map.getCenter(); state.homeStation = { ...state.homeStation, lat: c.lat, lng: c.lng }; updateHomeStationOverlayPosition(); });
  const messen = drei => seite.evaluate(drei => {
    const el = drei ? document.querySelector('#map-3d .map3d-home-station') : document.getElementById('home-station-pin'), h = state.homeStation, b = (drei ? el.firstElementChild : el).getBoundingClientRect(), k = document.getElementById('board-container').getBoundingClientRect(), p = drei ? state.map3d.project([h.lng, h.lat]) : geoToScreen(h.lat, h.lng);
    return { versatz: Math.round(Math.hypot(b.x + b.width / 2 - k.x - p.x, b.y + b.height / 2 - k.y - p.y) * 10) / 10, filter: [el, ...el.querySelectorAll('*')].some(e => !(e instanceof SVGElement) && getComputedStyle(e).filter !== 'none'), ebene: getComputedStyle(el).willChange };
  }, drei);
  const erg = { schritte: [] };
  for (const [x, y] of [[420, 0], [-700, 160], [350, -220]]) { await seite.evaluate(([x, y]) => state.map.panBy([x, y], { animate: false }), [x, y]); erg.schritte.push(await messen(false)); }
  await seite.evaluate(() => enterPrototype3d()); await seite.waitForSelector('#map-3d .map3d-home-station', { state: 'attached', timeout: 60000 }); await seite.waitForFunction(() => state.map3d.isStyleLoaded(), null, { timeout: 60000 }); await pause(500);
  erg.drei = await messen(true);
  if (process.env.PLAN_BILDER) await seite.screenshot({ path: path.join(process.env.PLAN_BILDER, 'geraetehaus3d.png') });
  await seite.context().close();
  return erg;
}

// Einzelne Kacheln: Nach abgebrochenen Abrufen schließt sich die Lücke von selbst, ohne die Karte zu bewegen und ohne Dauerabfragen.
async function kachelNachladen(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, KACHEL = /bm_web_de_3857\/.*\.pbf/;
  const seite = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  seite.on('pageerror', e => fehlerImBrowser.push(`Kacheln: ${e.message}`));
  await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
  await seite.goto(`${basis}/index.html?sync=network&role=trainer&session=${sessionCode}`, { waitUntil: 'domcontentloaded' });
  await seite.waitForFunction(() => networkJoined && state.mapAvailable && state.buildingsLayer.getMaplibreMap?.()?.isStyleLoaded(), null, { timeout: 60000 });
  // Zustand der Kacheln einer Karte: geladen, fehlend, amtliche Karte
  const kacheln = drei => seite.evaluate(drei => { const gl = drei ? state.map3d : state.buildingsLayer.getMaplibreMap(), t = Object.values(gl.style?.sourceCaches?.smarttiles_de?._tiles || {}); return { da: t.filter(k => k.state === 'loaded').length, fehlt: t.filter(k => k.state === 'errored').length, offen: t.filter(k => !['loaded', 'errored'].includes(k.state)).length, amtlich: !!gl.getSource('smarttiles_de') }; }, drei);
  // Bricht den Abruf der Kachel in der künftigen Kartenmitte so oft wie angegeben ab und zählt ihre Abrufe.
  const stoeren = async (oft, [lat, lng], status) => {
    const n = 2 ** 15, b = lat * Math.PI / 180, z = { url: `/15/${Math.floor((lng + 180) / 360 * n)}/${Math.floor((1 - Math.asinh(Math.tan(b)) / Math.PI) / 2 * n)}.pbf`, abrufe: 0 };
    await seite.route(KACHEL, q => { if (!q.request().url().includes(z.url)) return q.fallback(); z.abrufe++; if (z.abrufe > oft) return q.fallback(); return status ? q.fulfill({ status, headers: { 'Access-Control-Allow-Origin': '*' } }) : q.abort(); }); return z;
  };
  const warte = async (drei, bedingung, ms) => { const ende = Date.now() + ms; let k; do { k = await kacheln(drei); if (bedingung(k)) return k; await pause(150); } while (Date.now() < ende); return k; };
  const nach = (lat, lng) => seite.evaluate(([a, b]) => state.map.setView([a, b], 16, { animate: false }), [lat, lng]);
  // 1. Zwei Abbrüche derselben Kachel: erst Lücke, dann geschlossen
  let z = await stoeren(2, [50.93, 6.95]); await nach(50.93, 6.95); erg.luecke = (await warte(false, k => k.fehlt === 1, 15000)).fehlt; erg.danach = await warte(false, k => !k.fehlt && !k.offen && k.da > 1, 40000); erg.abrufe = z.abrufe; await seite.unrouteAll();
  // 2. Verweigerter Abruf wird nicht wiederholt
  z = await stoeren(99, [51.05, 13.74], 403); await nach(51.05, 13.74); await warte(false, k => k.fehlt === 1, 15000); await pause(4000); erg.verweigert = z.abrufe; await seite.unrouteAll();
  // 3. Dauerhaft gestörte Kachel, während alle anderen sehr langsam laden: wachsende Abstände, die Karte wechselt deswegen nicht zur Ersatzkarte
  let langsam = null; z = await stoeren(99, [48.14, 11.57]); await seite.route(KACHEL, async q => { if (q.request().url().includes(z.url)) return q.fallback(); langsam = true; await pause(4000); await q.fallback().catch(() => {}); }); await seite.evaluate(() => { window.__wechsel = 0; state.buildingsLayer.getMaplibreMap().on('style.load', () => { window.__wechsel++; }); }); await nach(48.14, 11.57); await warte(false, k => k.fehlt === 1, 15000); await pause(9500); erg.wechsel = await seite.evaluate(() => window.__wechsel); erg.dauerhaft = [z.abrufe, (await kacheln(false)).amtlich, !!langsam]; await seite.unrouteAll();
  // 4. Ebenso in 3D
  await nach(52.52, 13.40); await seite.evaluate(() => enterPrototype3d()); await seite.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded(), null, { timeout: 60000 }).catch(() => {});
  z = await stoeren(1, [49.45, 11.08]); await seite.evaluate(() => state.map3d.jumpTo({ center: [11.08, 49.45], zoom: 15 })); erg.luecke3d = (await warte(true, k => k.fehlt === 1, 15000)).fehlt; erg.danach3d = await warte(true, k => !k.fehlt && !k.offen && k.da > 1, 40000);
  await seite.context().close();
  return erg;
}

// Kartenquellen: basemap.de mit Ersatzkarte OpenFreeMap, Maßstab der 3D-Ansicht, Ebenen aus Altbeständen.
async function kartenquellen(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), hosts = new Set();
  const seite = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  seite.on('pageerror', e => fehlerImBrowser.push(`Kartenquellen: ${e.message}`));
  seite.on('request', q => hosts.add(new URL(q.url()).hostname));
  await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
  await seite.goto(`${basis}/index.html?sync=network&role=trainer&session=${sessionCode}`, { waitUntil: 'domcontentloaded' });
  await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
  // Welche Karte ist fertig geladen und nennt Leaflet dazu die richtige Quelle?
  const zeigt = (ersatz, ebene = 'buildingsLayer') => seite.waitForFunction(([ersatz, ebene]) => {
    // areTilesLoaded() statt loaded(): Letzteres bleibt nach einem abgebrochenen Abruf mitunter falsch, obwohl alles gezeichnet ist
    const gl = state[ebene].getMaplibreMap?.(); if (!gl?.style?._loaded || !gl.areTilesLoaded()) return false;
    const quelle = document.querySelector('#map .leaflet-control-attribution').textContent, amtlich = !!gl.getSource('smarttiles_de');
    return amtlich === !ersatz && quelle.includes(ersatz ? 'OpenFreeMap' : 'GeoBasis-DE / BKG') && !quelle.includes(ersatz ? 'GeoBasis' : 'OpenFreeMap') && gl.queryRenderedFeatures().length > 0;
  }, [ersatz, ebene], { timeout: 90000 }).then(() => true, async () => { console.log('         Kartenzustand:', await seite.evaluate(e => { const g = state[e].getMaplibreMap?.(); return [g?.style?._loaded, g?.areTilesLoaded(), Object.keys(g?.style?.sourceCaches || {}).join('+'), g?.style?._loaded && g.queryRenderedFeatures().length].join(' | '); }, ebene)); return false; }); // so lange, weil die App nach einem Verbindungsabbruch selbst erneut versucht
  const nach = (lat, lng) => seite.evaluate(p => state.map.setView(p, 18, { animate: false }), [lat, lng]);
  const bild = name => process.env.PLAN_BILDER && seite.screenshot({ path: path.join(process.env.PLAN_BILDER, name + '.png') });
  const erg = {};
  await nach(52.3764, 9.7331); erg.start = await zeigt(false); await bild('strasse');
  await nach(47.80, 13.045); erg.ausland = await zeigt(true); await bild('ausland');
  await nach(47.84, 12.94); erg.zurueck = await zeigt(false);
  await nach(52.3764, 9.7331); await seite.click('#btn-map-options'); await seite.selectOption('#map-layer-select', 'topo'); erg.topo = await zeigt(false, 'topoLayer'); await bild('topo');
  await seite.selectOption('#map-layer-select', 'buildings'); await zeigt(false);
  // 3D: gleicher Abstand zweier Punkte in Kartenmitte wie in 2D (Neigung herausgenommen), amtliche Gebäudehöhen sichtbar
  const breite = drei => seite.evaluate(drei => { const c = state.map.getCenter(), p = [c.lng - 0.0005, c.lng + 0.0005].map(lng => drei ? state.map3d.project([lng, c.lat]) : state.map.latLngToContainerPoint([c.lat, lng])); return p[1].x - p[0].x; }, drei);
  const b2 = await breite(false);
  await seite.click('#btn-map-view-3d');
  await seite.waitForFunction(() => state.map3d?.loaded() && state.map3d.queryRenderedFeatures().some(f => f.layer.type === 'fill-extrusion'), null, { timeout: 30000 }).then(() => { erg.gebaeude3d = true; }, () => { erg.gebaeude3d = false; });
  await bild('3d');
  await seite.evaluate(() => state.map3d.jumpTo({ pitch: 0 })); erg.massstab = Math.abs(await breite(true) / b2 - 1) < 0.02;
  await seite.click('#btn-map-view-2d'); erg.zurueck2d = Math.abs(await breite(false) / b2 - 1) < 0.02;
  // Ebenen aus Altbeständen
  erg.altbestand = await seite.evaluate(() => ['osm', 'satellite', 'blank', undefined, 'constructor'].every(e => { switchMapLayer(e); return document.getElementById('map-layer-select').value === 'buildings' && state.map.hasLayer(state.buildingsLayer) && !state.map.hasLayer(state.topoLayer); }));
  // Nur basemap.de fällt aus
  await seite.route(u => u.hostname === 'sgx.geodatenzentrum.de', q => q.abort());
  await seite.evaluate(() => { switchMapLayer('topo'); switchMapLayer('buildings'); }); erg.ausfall = await zeigt(true);
  erg.keinHinweis = !(await seite.evaluate(() => document.body.innerText.includes('Kartenhintergrund nicht erreichbar')));
  // Ohne die Karte zu bewegen: kehrt nach der Störung von selbst zurück; im Ausland wird nicht wiederholt gefragt
  await seite.unrouteAll(); erg.vonSelbst = await zeigt(false);
  await seite.route(u => u.hostname === 'sgx.geodatenzentrum.de', q => q.abort()); await seite.evaluate(() => { switchMapLayer('topo'); switchMapLayer('buildings'); }); await zeigt(true);
  await seite.unrouteAll(); await nach(52.38, 9.74); erg.wiederDa = await zeigt(false);
  await seite.route(u => u.pathname.includes('/bm_web_de_3857/'), q => q.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await nach(47.80, 13.045); await zeigt(true); await pause(7000); /* eine Nachfrage nach einem echten Abbruch ist erlaubt */ let anfragen = 0; const zaehler = q => { if (q.url().includes('geodatenzentrum')) anfragen++; }; seite.on('request', zaehler); await pause(12000); seite.off('request', zaehler); erg.auslandAnfragen = anfragen;
  // Im Ausland bricht nacheinander je ein Abruf der Ersatzkarte ab: Kartenstil, Kachelverzeichnis, dann alle Kacheln für einige Sekunden
  erg.neuGeladen = [];
  for (const [muster, dauer] of [[/styles\/liberty/, 0], [/openfreemap\.org\/planet$/, 0], [/openfreemap\.org.*\.pbf/, 4000]]) {
    let bis = 0; const abbruch = q => { const t = Date.now(); if (!bis) bis = t + dauer; else if (t > bis) return q.fallback(); return q.abort(); };
    await seite.route(muster, abbruch); await seite.evaluate(() => { switchMapLayer('topo'); switchMapLayer('buildings'); });
    const da = await zeigt(true); erg.neuGeladen.push(da && bis > 0); await seite.unroute(muster, abbruch);
  }
  // In Deutschland bricht das Kachelverzeichnis von basemap.de einmal ab. MapLibre meldet danach nie 'idle' und die Karte bliebe leer.
  await seite.unrouteAll(); await seite.evaluate(() => { switchMapLayer('topo'); state.map.setView([52.3764, 9.7331], 18, { animate: false }); });
  let abgebrochen = false;
  await seite.route(/bm_web_de_3857\.json/, q => { if (abgebrochen) return q.fallback(); abgebrochen = true; return q.abort(); });
  await seite.evaluate(() => switchMapLayer('buildings')); for (let i = 0; i < 80 && !abgebrochen; i++) await pause(500);
  erg.verzeichnisFehlt = abgebrochen && await seite.waitForFunction(() => { const gl = state.buildingsLayer.getMaplibreMap?.(); return !!gl?.style?._loaded && gl.queryRenderedFeatures().length > 0; }, null, { timeout: 40000 }).then(() => true, () => false);
  erg.fremd = [...hosts].filter(h => /arcgis|esri/i.test(h));
  await seite.context().close();
  return erg;
}

// Wiedergabe, Kartenbild und HTML-Export des Debriefings zeigen Zeichen und Zeichnungen wie die Hauptkarte, aber mit damaligem Stand.
async function wiedergabe(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const kontext = await browser.newContext({ acceptDownloads: true }), ul = await kontext.newPage(), tn = await (await browser.newContext()).newPage();
  for (const s of [ul, tn]) s.on('pageerror', e => fehlerImBrowser.push(`Wiedergabe: ${e.message}`));
  await ul.addInitScript(([c, t]) => { try { localStorage.setItem('ffw_trainer_token_v1_' + c, t); } catch (_) {} }, [sessionCode, trainerToken]);
  for (const [s, rolle] of [[ul, 'trainer'], [tn, 'student&username=Wieder']]) { await s.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}`, { waitUntil: 'domcontentloaded' }); await s.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 }); }
  // Die Freihandlinie beginnt genau auf dem Fahrzeug: So ist in jeder Ansicht messbar, ob das Symbol auf seiner Koordinate sitzt.
  const soll = await ul.evaluate(() => {
    const m = state.map.getCenter(), q = (x, y) => ({ lat: m.lat + y * 1e-5, lng: m.lng + x * 1.6e-5 }), fahrzeug = TACTICAL_SYMBOLS.find(s => s.category === 'vehicles').id;
    const zeichen = (uid, symbolId, ort, zusatz) => ({ uid, symbolId, label: '', note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', ...ort, ...zusatz });
    state.homeStation = { ...state.homeStation, ...q(-20, 45) };
    state.tokens = [zeichen('w_f', fahrzeug, q(-40, 20), { label: 'Florian', vehicleId: 'w_v', note: 'Innenangriff im ersten Obergeschoss über den Treppenraum', rotation: 30 }), zeichen('w_t', 'trupp', q(35, 25), { label: 'Trupp', scale: 1.5 }), zeichen('w_h', 'trupp', q(40, -30), { label: 'Versteckt', hidden: true }), zeichen('w_u', 'gibt-es-nicht', q(-40, -30), { label: 'Fremd' })];
    const linie = (id, type, points, zusatz) => ({ id, type, color: '#3B82F6', points, ...zusatz });
    state.drawings = [linie('1', 'pen', [q(-40, 20), q(-10, 30)]), linie('2', 'cordon', [q(0, 0), q(15, 0)]), linie('3', 'hose_b', [q(-45, -10), q(35, -15)]), linie('4', 'arrow', [q(0, -20), q(10, -25), q(30, -10)]), { id: '5', type: 'note', text: 'Sammelplatz', color: '#F59E0B', ...q(20, 5) }];
    state.vehicleStatuses = { w_v: 4 }; renderAllTokens(); redrawCanvas();
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Probe', address: '' } }, 'Übungsleitung');
    // Messung für alle Ansichten: Aussehen je Zeichen, Formen der Zeichnungen, Abstand zwischen Symbolmitte und Koordinate
    window.__formen = gruppen => [...gruppen].flatMap(g => [...g.children]).map(e => [e.tagName, ...['stroke', 'stroke-width', 'stroke-dasharray', 'fill'].map(a => e.getAttribute(a) || ''), e.textContent].join('|'));
    window.__zeichen = wurzel => Object.fromEntries([...document.querySelectorAll(`${wurzel} .tactical-token`)].map(e => [e.dataset.uid, [e.offsetWidth, e.offsetHeight, e.style.transform, e.querySelector('.token-box').style.transform.replace(/\s/g, ''), e.querySelector('.token-box > *').clientWidth, e.querySelector('.token-label').textContent, getComputedStyle(e.querySelector('.token-label')).backgroundColor, getComputedStyle(e).opacity].join('|')]));
    window.__ansicht = wurzel => {
      const f = document.querySelector(`${wurzel} [data-uid=w_f]`)?.getBoundingClientRect(), svg = document.querySelector(`${wurzel} .map-drawings-layer, ${wurzel} #debrief-replay-3d-overlay`), strich = svg?.querySelector('path'), gruppen = (svg?.querySelector('#debrief-replay-3d-drawings') || svg)?.children; if (!f || !strich) return null;
      const p = strich.getPointAtLength(0).matrixTransform(strich.getScreenCTM());
      return { zeichen: window.__zeichen(wurzel), formen: window.__formen(gruppen), versatz: Math.round(Math.hypot(f.x + f.width / 2 - p.x, f.y + f.height / 2 - p.y) * 10) / 10, notiz: (e => e.scrollWidth <= e.clientWidth)(document.querySelector(`${wurzel} .token-note`)), haus: document.querySelectorAll(`${wurzel} .map3d-home-station`).length, alt: !!document.querySelector(`${wurzel} [data-uid=w_t] [data-damals]`) };
    };
    return { zeichen: window.__zeichen('#tokens-layer'), formen: window.__formen(state.drawings.map(d => drawingShapesSvg(drawingShapes(d, p => geoToScreen(p.lat, p.lng))))) };
  });
  // Danach ändern sich Status und Symbolkatalog; die Wiedergabe muss den damaligen Stand zeigen.
  await ul.evaluate(() => { state.vehicleStatuses = { w_v: 1 }; const s = state.debrief.symbolCatalogSnapshot.symbols.find(s => s.id === 'trupp'); s.svg = s.svg.replace('<svg ', '<svg data-damals="1" '); window.open = () => ({ document: { write(h) { window.__bericht = h; }, close() {} }, print() {} }); window.Debriefing.openDebriefing(); document.getElementById('debrief-share').click(); });
  const messung = await ul.evaluate(() => [String(window.__formen), String(window.__zeichen), String(window.__ansicht)]);
  const ansicht = async (seite, wurzel) => {
    await seite.evaluate(m => ['__formen', '__zeichen', '__ansicht'].forEach((n, i) => { window[n] = (0, eval)(`(${m[i]})`); }), messung);
    await seite.waitForFunction(w => window.__ansicht(w), wurzel, { timeout: 15000 }); await pause(1000); return seite.evaluate(w => window.__ansicht(w), wurzel);
  };
  const zweiD = await ansicht(ul, '#debrief-replay-map'), beimTn = await ansicht(tn, '#debrief-replay-map');
  const [datei] = await Promise.all([ul.waitForEvent('download', { timeout: 15000 }), ul.evaluate(() => document.getElementById('debrief-html').click())]);
  const export_ = await kontext.newPage(), ablage = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-export-')); export_.on('pageerror', e => fehlerImBrowser.push(`HTML-Export: ${e.message}`));
  await datei.saveAs(path.join(ablage, 'export.html')); await export_.goto(`file://${ablage}/export.html`); const html = await ansicht(export_, '#map'); fs.rmSync(ablage, { recursive: true, force: true });
  await ul.evaluate(() => document.getElementById('debrief-print').click()); await ul.waitForFunction(() => window.__bericht, null, { timeout: 15000 });
  const bild = await ul.evaluate(async () => {
    const im = new Image(); im.src = /id="print-map"[^>]*src="([^"]+)"/.exec(window.__bericht)[1]; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    const p = x.getImageData(0, 0, c.width, c.height).data; let blau = 0, gelb = 0; for (let i = 0; i < p.length; i += 4) { if (Math.abs(p[i] - 59) < 15 && Math.abs(p[i + 1] - 130) < 15 && p[i + 2] > 225) blau++; if (p[i] > 235 && Math.abs(p[i + 1] - 204) < 15 && p[i + 2] < 60) gelb++; } return { blau, gelb };
  });
  const hervor = () => ul.evaluate(() => ['2d', '3d'].filter(a => getComputedStyle(document.getElementById('debrief-view-' + a)).backgroundColor === 'rgb(3, 105, 161)').join('+')), hervorgehoben = [await hervor()];
  for (const s of [ul, tn]) await s.evaluate(() => { vehicleModelsOn = false; }); // erst die flachen Zeichen vergleichen, danach die Körper
  await ul.evaluate(() => document.getElementById('debrief-view-3d').click()); for (let i = 0; i < 25 && await hervor() !== '3d'; i++) await pause(200); /* Farbübergang abwarten */ hervorgehoben.push(await hervor()); const dreiD = await ansicht(ul, '#debrief-replay-map-3d');
  // Auf der um 45° geneigten Karte erscheint das um 30° gedrehte Fahrzeug bei 22,2°; alles andere muss der Hauptkarte gleichen.
  dreiD.zeichen.w_f = dreiD.zeichen.w_f.replace(/rotate\(([\d.]+)deg\)/, (text, grad) => Math.abs(grad - 22.2) < 0.5 ? 'rotate(30deg)' : text);
  const obenauf = await ul.evaluate(() => Number(getComputedStyle(document.querySelector('#debrief-replay-map-3d [data-uid=w_f]').closest('.maplibregl-marker')).zIndex) > Number(getComputedStyle(document.getElementById('debrief-replay-3d-overlay')).zIndex));
  // Körper und Schilder in der Wiedergabe: bei allen Zeichen, bei beiden Fenstern, Zeichnungen ausgespart, im PNG an derselben Stelle
  const koerper = { fenster: [] };
  for (const s of [ul, tn]) {
    await s.evaluate(() => { vehicleModelsOn = true; window.dispatchEvent(new Event('resize')); });
    await s.waitForFunction(() => document.querySelectorAll('#debrief-replay-map-3d .as-model').length === 4, null, { timeout: 25000 }).catch(() => {});
    koerper.fenster.push(await s.evaluate(() => [[...document.querySelectorAll('#debrief-replay-map-3d .as-model')].map(e => e.dataset.uid).sort().join(), document.querySelectorAll('#debrief-vehicle-mask polygon').length, document.getElementById('debrief-replay-3d-drawings')?.getAttribute('mask')].join('|')));
  }
  await pause(800); if (process.env.BILD) await ul.screenshot({ path: process.env.BILD.replace('.png', '_koerper.png') });
  const [bildDatei] = await Promise.all([ul.waitForEvent('download', { timeout: 20000 }), ul.evaluate(() => document.getElementById('debrief-png').click())]), png = fs.readFileSync(await bildDatei.path()).toString('base64');
  koerper.png = await ul.evaluate(async png => {
    const im = new Image(); im.src = 'data:image/png;base64,' + png; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    const karte = document.getElementById('debrief-replay-map-3d').getBoundingClientRect(), k = im.width / karte.width, anteil = (el, passt) => { const r = el.getBoundingClientRect(), p = x.getImageData((r.x - karte.x) * k, (r.y - karte.y) * k, r.width * k, r.height * k).data; let n = 0; for (let i = 0; i < p.length; i += 4) if (passt(p[i], p[i + 1], p[i + 2])) n++; return Math.round(400 * n / p.length); }, f = document.querySelector('#debrief-replay-map-3d [data-uid=w_f]');
    return { schrift: anteil(f.querySelector('.token-label'), (r, g, b) => r < 60 && g < 70 && b < 90), rot: anteil(f.querySelector('.token-grip polygon'), (r, g, b) => r > 110 && g < 80 && b < 80) };
  }, png);
  for (const s of [ul, tn]) await s.evaluate(() => { vehicleModelsOn = false; });
  // Selbst gewählter Ausschnitt bleibt beim Wechsel des Ereignisses stehen, in 2D, 3D und beim Teilnehmer
  const sicht = seite => seite.evaluate(() => window.Debriefing.currentReplayCamera()), blick = [];
  const knopf = () => ul.locator('#debrief-view-recorded').isVisible(), schritt = async n => { await ul.locator('.debrief-event').nth(n).click(); await pause(700); };
  await ul.evaluate(() => { state.map.setView([state.map.getCenter().lat + 0.001, state.map.getCenter().lng], 17, { animate: false }); window.Debriefing.record('CONTROL_CENTER_MESSAGE', { id: 'zweite', text: 'Zweite' }, 'Übungsleitung'); window.Debriefing.openDebriefing(); document.getElementById('debrief-view-2d').click(); document.getElementById('debrief-share').click(); }); await pause(700);
  await schritt(0); blick.push(['ohne', await sicht(ul), await knopf()]); await schritt(1); blick.push(['ohne2', await sicht(ul), await knopf()]);
  const mitte = await ul.locator('#debrief-replay-map').boundingBox(); await ul.mouse.move(mitte.x + mitte.width / 2 + 60, mitte.y + mitte.height / 2 + 40);
  for (let i = 0; i < 3; i++) { await ul.mouse.wheel(0, -240); await pause(600); }
  for (let i = 0, vorher = ''; i < 20; i++) { const jetzt = JSON.stringify(await sicht(ul)); if (jetzt === vorher) break; vorher = jetzt; await pause(500); } // Zoom unter Last auslaufen lassen
  blick.push(['nah', await sicht(ul), await knopf()]); await schritt(0); blick.push(['nah2', await sicht(ul), await knopf()], ['tn', await sicht(tn), await tn.locator('#debrief-view-recorded').isVisible()]);
  await ul.locator('#debrief-view-3d').click(); await pause(1500); blick.push(['3d', await sicht(ul)]); await ul.locator('#debrief-replay-map-3d .maplibregl-ctrl-zoom-in').click(); await pause(900); blick.push(['3dnah', await sicht(ul)]);
  await schritt(1); blick.push(['3dnah2', await sicht(ul)], ['tn3d', await sicht(tn)]); await ul.locator('#debrief-view-2d').click(); await pause(700); blick.push(['zurueck2d', await sicht(ul)]);
  if (process.env.BILD) await ul.screenshot({ path: process.env.BILD });
  await ul.locator('#debrief-view-recorded').click(); await pause(700); blick.push(['aufgezeichnet', await sicht(ul), await knopf()], ['tnauf', await sicht(tn)]);
  for (const s of [ul, tn]) await s.context().close();
  return { koerper, soll, zweiD, dreiD, beimTn, html, bild, obenauf, hervorgehoben, blick: Object.fromEntries(blick.map(([n, k, an]) => [n, [k?.mode, k && Number(k.lat.toFixed(5)), k && Number(k.lng.toFixed(5)), k && Number(k.zoom.toFixed(2)), k && Math.round(k.pitch), an ?? null]])) };
}

// Hauptkarte in 2D: Zeichnungen liegen unter den Zeichen, auch im Zeichenmodus, nach dem Verschieben und im Lagebild.
async function ebenen(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), s = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  s.on('pageerror', e => fehlerImBrowser.push(`Ebenen: ${e.message}`));
  await s.addInitScript(([c, t]) => { try { localStorage.setItem('ffw_trainer_token_v1_' + c, t); } catch (_) {} }, [sessionCode, trainerToken]);
  await s.goto(`${basis}/index.html?sync=network&role=trainer&session=${sessionCode}`, { waitUntil: 'domcontentloaded' }); await s.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 }); await pause(600);
  await s.evaluate(() => { const m = state.map.getCenter(); state.homeStation = { ...state.homeStation, lat: m.lat + 0.01 }; updateHomeStationOverlayPosition(); state.tokens = [{ uid: 'e_1', symbolId: 'trupp', lat: m.lat, lng: m.lng, label: 'Beschriftung', note: '', rotation: 0, scale: 1.5, hidden: false, ownerRole: 'trainer' }]; renderAllTokens(); state.activeColor = '#FF00FF'; });
  // Zählt die Farbe der Linie im Bild: auf der Beschriftung und insgesamt; „links“ ist der Abstand des Linienanfangs zu seiner Koordinate.
  const zaehlen = async (bild, mitKoordinate = true) => s.evaluate(async ([b, mitKoordinate]) => {
    const im = new Image(); im.src = b; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
    const p = x.getImageData(0, 0, c.width, c.height).data, r = document.getElementById('board-container').getBoundingClientRect(), t = document.querySelector('#tokens-layer .token-label').getBoundingClientRect(); let auf = 0, alle = 0, links = 1e9;
    for (let i = 0; i < p.length; i += 4) { if (p[i] < 200 || p[i + 1] > 80 || p[i + 2] < 200) continue; const q = (i / 4) % c.width, z = Math.floor(i / 4 / c.width); alle++; links = Math.min(links, q); if (q > t.left - r.left + 2 && q < t.right - r.left - 2 && z > t.top - r.top + 2 && z < t.bottom - r.top - 2) auf++; }
    const d = state.drawings[0]?.points[0]; return { auf, alle, versatz: mitKoordinate && d ? Math.round(Math.abs(links + 1.75 - geoToScreen(d.lat, d.lng).x)) : 0 };
  }, [bild, mitKoordinate]);
  const schirm = async () => zaehlen('data:image/png;base64,' + (await s.locator('#board-container').screenshot()).toString('base64'));
  const t = await s.locator('#tokens-layer .token-label').boundingBox(), y = t.y + t.height / 2;
  await s.locator('[data-tool="pen"]').first().evaluate(e => e.click());
  await s.mouse.move(t.x - 90, y); await s.mouse.down(); await s.mouse.move(t.x + t.width / 2, y, { steps: 5 }); await s.mouse.move(t.x + t.width + 90, y, { steps: 5 });
  const beimZeichnen = await schirm(); await s.mouse.up(); const striche = await s.evaluate(() => state.drawings.length);
  await s.evaluate(() => setActiveTool('select')); const fertig = await schirm();
  await s.mouse.move(t.x + 60, t.y + 160); await s.mouse.down(); await s.mouse.move(t.x + 140, t.y + 210, { steps: 6 }); await pause(150); const unterwegs = await schirm(); await s.mouse.up(); await pause(500); const verschoben = await schirm();
  await s.setViewportSize({ width: 1150, height: 720 }); await pause(600); const fenster = await schirm();
  // Kartenwechsel unmittelbar nach einer Größenänderung: Die entfernte Karte darf nicht weiterrechnen (sonst Fehlermeldung, K-15).
  await s.evaluate(async () => { state.map.fire('resize'); state.map.removeLayer(state.buildingsLayer); await new Promise(r => setTimeout(r, 300)); state.buildingsLayer.addTo(state.map); }); await pause(600);
  const lagebild = await zaehlen(await s.evaluate(async () => (await window.Debriefing.renderBoardImage({ scale: 1 })).toDataURL('image/png')), false);
  await s.context().close();
  return { striche, beimZeichnen, fertig, unterwegs, verschoben, fenster, lagebild };
}

// Schlauchleitungen: Länge und Anzahl, Einrasten der Enden mit Maus und Finger, Fahrzeugsperre und mitwandernde Enden.
async function schlaeuche(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Schläuche: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Schlauch', { hasTouch: true });
  // Rechnung: Anzahl aufgerundet, Zittern unter 1 m zählt nicht, die Karte (Zoomstufe) spielt keine Rolle
  const rechnung = await ul.evaluate(() => {
    const grad = 6371000 * Math.PI / 180, linie = (type, ...punkte) => ({ id: 'r', type, points: punkte.map(([ost, nord]) => ({ lat: 50 + nord / grad, lng: 8 + ost / grad / Math.cos(50 * Math.PI / 180) })) });
    const zitternd = Array.from({ length: 175 }, (_, i) => [i / 2, i % 2 ? 0.4 : -0.4]);
    return [linie('hose_b', [0, 0], [87, 0]), linie('hose_b', [0, 0], [20, 0]), linie('hose_b', [0, 0], [21, 0]), linie('hose_c', [0, 0], [30, 0], [30, 16]), linie('hose_b', ...zitternd), linie('hose', [0, 0], [50, 0])].map(d => hoseMeasure(d).text);
  });
  // Lage: Hydrant links, HLF rechts, Verteiler unten, verdecktes Zeichen oben
  await ul.evaluate(() => {
    const m = state.map.getCenter(), z = state.map.latLngToContainerPoint(m), ort = (x, y) => { const g = state.map.containerPointToLatLng([z.x + x, z.y + y]); return { lat: g.lat, lng: g.lng }; };
    const zeichen = (uid, symbolId, label, x, y, mehr = {}) => ({ uid, symbolId, label, ...ort(x, y), note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', ...mehr });
    state.homeStation = { ...state.homeStation, lat: m.lat + 0.01 }; updateHomeStationOverlayPosition();
    state.tokens = [zeichen('h_hyd', 'ohydrant', 'Hydrant', -200, 0), zeichen('h_hlf', 'hlf20', 'HLF 20', 150, 0), zeichen('h_vt', 'verteiler', 'Verteiler', 0, 160, { ownerRole: 'student', ownerName: 'Schlauch' }), zeichen('h_weg', 'uhydrant', 'Verdeckt', 0, -150, { hidden: true })];
    renderAllTokens(); broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true)); broadcastLiveSync('ALARM_RECEIVED', { dispatch: { ...canonicalDispatch(state.dispatch), keyword: 'Schlauch' } });
  });
  await tn.waitForFunction(() => state.tokens.length === 3, null, { timeout: 5000 });
  // Beide Fenster auf denselben Ausschnitt; Stelle eines Zeichens im Fenster
  const sicht = await ul.evaluate(() => ({ m: state.map.getCenter(), z: state.map.getZoom() }));
  await tn.evaluate(s => { document.querySelectorAll('[id$="-modal"]').forEach(e => e.classList.add('hidden')); state.map.setView(s.m, s.z, { animate: false }); }, sicht); await pause(400);
  const ort = (s, uid, dx = 0, dy = 0) => s.evaluate(([uid, dx, dy]) => { const t = state.tokens.find(t => t.uid === uid), p = geoToScreen(t.lat, t.lng), r = document.getElementById('board-container').getBoundingClientRect(); return { x: r.left + p.x + dx, y: r.top + p.y + dy }; }, [uid, dx, dy]);
  const ziehen = async (s, von, nach) => { await s.mouse.move(von.x, von.y); await s.mouse.down(); await s.mouse.move(nach.x, nach.y, { steps: 12 }); await pause(80); };
  const letzte = s => s.evaluate(() => { const d = state.drawings.at(-1); return d && { id: d.id, start: d.startUid || null, ende: d.endUid || null, text: hoseMeasure(d)?.text, anfang: d.points[0], schluss: d.points.at(-1), punkte: d.points.length, extra: 'touch' in d }; });
  const lage = (s, uid) => s.evaluate(uid => { const t = state.tokens.find(t => t.uid === uid); return { lat: t.lat, lng: t.lng }; }, uid);
  const gleich = (a, b) => !!a && !!b && Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9;
  // 1. Maus: neben der Mitte ansetzen und loslassen, beide Enden rasten ein
  await ul.evaluate(() => setActiveTool('hose_b'));
  await ziehen(ul, await ort(ul, 'h_hyd', 12, 8), await ort(ul, 'h_hlf', -14, 6));
  const markiert = await ul.evaluate(() => [...document.querySelectorAll('.hose-dock-target')].map(e => e.dataset.uid).join());
  await ul.mouse.up(); await pause(400);
  const maus = await letzte(ul), markierungWeg = await ul.evaluate(() => !document.querySelector('.hose-dock-target'));
  const angedockt = maus?.start === 'h_hyd' && maus.ende === 'h_hlf' && gleich(maus.anfang, await lage(ul, 'h_hyd')) && gleich(maus.schluss, await lage(ul, 'h_hlf')) && !maus.extra;
  // 2. Verdecktes Zeichen und freie Stelle: kein Einrasten
  await ziehen(ul, await ort(ul, 'h_weg'), await ort(ul, 'h_weg', 170, 0)); await ul.mouse.up(); await pause(300);
  const frei = await letzte(ul);
  await ul.evaluate(id => { state.drawings = state.drawings.filter(d => d.id !== id); broadcastDrawingRemoval([id]); setActiveTool('select'); }, frei.id);
  // 3. Finger im Teilnehmerfenster: HLF -> Verteiler, weiter neben der Mitte als mit der Maus
  await tn.evaluate(() => setActiveTool('hose_c'));
  const cdp = await tn.context().newCDPSession(tn), tippen = async (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  const a = await ort(tn, 'h_hlf', 10, 10), b = await ort(tn, 'h_vt', 30, -22);
  await tippen('touchStart', a); for (let i = 1; i <= 10; i++) await tippen('touchMove', { x: a.x + (b.x - a.x) * i / 10, y: a.y + (b.y - a.y) * i / 10 }); await tippen('touchEnd'); await pause(400);
  const finger = await letzte(tn); await tn.evaluate(() => setActiveTool('select'));
  if (bild) await ul.screenshot({ path: bild });
  await ul.evaluate(() => { window.__hinweis = false; new MutationObserver(l => l.forEach(m => m.addedNodes.forEach(n => { if (/angeschlossen/.test(n.textContent)) window.__hinweis = true; }))).observe(document.getElementById('toast-container'), { childList: true }); });
  // 4. Sperre in 2D und 3D, auch für die Übungsleitung, und der Server selbst
  const vorher = await lage(ul, 'h_hlf'), hydrant = await lage(ul, 'h_hyd');
  await ziehen(ul, await ort(ul, 'h_hlf'), await ort(ul, 'h_hlf', 60, 40)); await ul.mouse.up(); await pause(300);
  const hinweis = await ul.evaluate(() => window.__hinweis), gesperrt2d = gleich(await lage(ul, 'h_hlf'), vorher);
  await ziehen(ul, await ort(ul, 'h_hyd'), await ort(ul, 'h_hyd', -40, 40)); await ul.mouse.up(); await pause(300);
  const hydrantFest = gleich(await lage(ul, 'h_hyd'), hydrant);
  await ul.evaluate(() => broadcastLiveSync('TOKEN_MOVED', { uid: 'h_hlf', lat: 50, lng: 8, final: true })); await pause(400);
  const gesperrtServer = gleich(await lage(tn, 'h_hlf'), vorher);
  // 5. Der Verteiler bleibt beweglich, das Leitungsende wandert in beiden Fenstern mit
  const cVorher = (await letzte(tn))?.text;
  await ziehen(tn, await ort(tn, 'h_vt'), await ort(tn, 'h_vt', -120, 60));
  const unterwegs = gleich((await letzte(tn)).schluss, await lage(tn, 'h_vt')); await tn.mouse.up(); await pause(500);
  const mitwandern = unterwegs && (await letzte(tn)).text !== cVorher && gleich((await letzte(ul)).schluss, await lage(ul, 'h_vt')) && gleich(await lage(ul, 'h_vt'), await lage(tn, 'h_vt'));
  const debrief = await ul.evaluate(() => { const d = state.debrief; return { texte: d.events.filter(e => e.type === 'DRAWINGS_SYNC').map(e => e.label), ende: d.snapshots.at(-1).state.drawings.find(x => x.type === 'hose_c')?.points.at(-1) }; });
  const imDebrief = gleich(debrief.ende, await lage(ul, 'h_vt'));
  // 6. 3D: gleiche Beschriftung, Fahrzeug bleibt stehen
  await ul.evaluate(() => document.getElementById('btn-map-view-3d').click());
  await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size >= 3 && document.querySelector('#map3d-drawings-overlay text'), null, { timeout: 60000 }).catch(() => {});
  await pause(1500);
  const texte3d = await ul.evaluate(() => [...document.querySelectorAll('#map3d-drawings-overlay text')].map(t => t.textContent));
  const mitte = await ul.evaluate(() => { const r = state.map3dMarkers.get('h_hlf')?.getElement().getBoundingClientRect(); return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  if (mitte) { await ziehen(ul, mitte, { x: mitte.x + 70, y: mitte.y + 30 }); await ul.mouse.up(); await pause(400); }
  const gesperrt3d = !!mitte && gleich(await lage(ul, 'h_hlf'), vorher) && await ul.evaluate(() => { const p = state.map3dMarkers.get('h_hlf').getLngLat(), t = state.tokens.find(t => t.uid === 'h_hlf'); return Math.abs(p.lat - t.lat) < 1e-9; });
  if (bild) await ul.screenshot({ path: bild.replace('.png', '_3d.png') });
  await ul.evaluate(() => document.getElementById('btn-map-view-2d').click()); await pause(500);
  // 7. Leitungen entfernt: Fahrzeug wieder beweglich
  await ul.evaluate(() => { const ids = state.drawings.map(d => d.id); state.drawings = []; redrawCanvas(); broadcastDrawingRemoval(ids); }); await pause(300);
  await ziehen(ul, await ort(ul, 'h_hlf'), await ort(ul, 'h_hlf', 60, 40)); await ul.mouse.up(); await pause(400);
  const wiederFrei = !gleich(await lage(ul, 'h_hlf'), vorher) && gleich(await lage(ul, 'h_hlf'), await lage(tn, 'h_hlf'));
  await ul.context().close(); await tn.context().close();
  return { rechnung, markiert, markierungWeg, angedockt, maus, frei, finger, hinweis, gesperrt2d, hydrantFest, gesperrtServer, mitwandern, debrief, imDebrief, texte3d, gesperrt3d, wiederFrei };
}

// Messwerkzeug mit Maus und Finger: richtige Strecke, Karte bleibt verschiebbar, nichts wird übertragen oder gespeichert.
async function messen(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Messen: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Messen', { viewport: { width: 1440, height: 834 }, hasTouch: true, isMobile: true });
  const rechnung = await ul.evaluate(() => [87.4, 90, 15.4, 3].map(measureText));
  await ul.evaluate(() => {
    const m = state.map.getCenter(), linie = { id: 'm_l', type: 'arrow', color: '#EF4444', ownerRole: 'trainer', points: [{ lat: m.lat + 0.0004, lng: m.lng }, { lat: m.lat + 0.0004, lng: m.lng + 0.0005 }] };
    state.homeStation = { ...state.homeStation, lat: m.lat + 0.01 }; updateHomeStationOverlayPosition();
    state.tokens = [{ uid: 'm_t', symbolId: 'trupp', label: 'Trupp', lat: m.lat, lng: m.lng, note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }]; state.drawings = [linie];
    renderAllTokens(); broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true)); broadcastLiveSync('ALARM_RECEIVED', { dispatch: { ...canonicalDispatch(state.dispatch), keyword: 'Messen' } });
  });
  await tn.waitForFunction(() => state.tokens.length === 1, null, { timeout: 5000 }); await pause(800);
  const sicht = await ul.evaluate(() => ({ m: state.map.getCenter(), z: state.map.getZoom() }));
  await tn.evaluate(s => { document.querySelectorAll('[id$="-modal"]').forEach(e => e.classList.add('hidden')); state.map.setView(s.m, s.z, { animate: false }); }, sicht); await pause(300);
  // Ab hier darf kein Lagepaket mehr hinausgehen (Kartenausschnitt und Lebenszeichen zählen nicht)
  for (const s of [ul, tn]) await s.evaluate(() => { window.__gesendet = []; const f = networkSocket.send.bind(networkSocket); networkSocket.send = d => { const m = JSON.parse(d); if (m.packet?.type) window.__gesendet.push(m.packet.type); return f(d); }; });
  const mitte = s => s.evaluate(() => { const r = state.map.getContainer().getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const stand = s => s.evaluate(() => ({ punkte: measurePoints.length, text: document.getElementById('measure-label').textContent, linie: [...document.querySelectorAll('#measure-overlay text')].map(t => t.textContent).join(), soll: measurePoints.length > 1 ? measureText(measureMeters(measurePoints)) : '', mitte: state.map.getCenter().lng, zoom: state.map.getZoom() }));
  // Maus: Punkt auf dem Zeichen, zwei weitere, dabei die Karte ziehen und zoomen
  const c = await mitte(ul); await ul.locator('[data-tool="measure"]').click();
  await ul.mouse.click(c.x, c.y); await ul.mouse.click(c.x + 120, c.y); await ul.mouse.click(c.x + 120, c.y + 90); await pause(100);
  const drei = await stand(ul), meter = await ul.evaluate(() => { const z = state.map.getContainer(), a = screenToGeo(z.clientWidth / 2, z.clientHeight / 2), b = screenToGeo(z.clientWidth / 2 + 210, z.clientHeight / 2); return Math.round(metersBetweenGeo(a.lat, a.lng, b.lat, b.lng)); });
  await ul.mouse.move(c.x + 60, c.y + 150); await pause(80); const vorschau = await stand(ul);
  if (bild) await ul.screenshot({ path: bild });
  await ul.mouse.down(); await ul.mouse.move(c.x - 20, c.y + 120, { steps: 6 }); await ul.mouse.up(); await pause(300); const gezogen = await stand(ul);
  await ul.mouse.wheel(0, 300); await pause(900); const gezoomt = await stand(ul);
  // Der erste Messpunkt liegt nach Ziehen und Zoomen weiter auf dem Trupp
  const haftet = await ul.evaluate(() => { const k = document.querySelector('#measure-overlay circle').getBoundingClientRect(), t = document.querySelector('#tokens-layer .token-box').getBoundingClientRect(); return Math.hypot(k.x + k.width / 2 - t.x - t.width / 2, k.y + k.height / 2 - t.y - t.height / 2); });
  // Rückgängig in der Leiste nimmt beim Messen einen Messpunkt zurück und löscht keine Zeichnung
  await ul.evaluate(() => document.getElementById('btn-undo-draw').click()); const zurueck1 = await stand(ul); await ul.keyboard.press('Backspace'); const zurueck2 = await stand(ul);
  await ul.evaluate(() => document.getElementById('btn-clear-draw').click()); const neu = await stand(ul);
  await ul.mouse.click(c.x, c.y + 60); await ul.keyboard.press('Escape');
  const beendet = await ul.evaluate(() => state.activeTool === 'select' && !measurePoints.length && document.getElementById('measure-overlay').classList.contains('hidden') && document.getElementById('measure-toolbar').offsetParent === null);
  // Finger: antippen, schieben, zwei Finger
  const t = await mitte(tn), cdp = await tn.context().newCDPSession(tn), finger = (type, ...p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p.map(([x, y], id) => ({ x, y, id })) });
  await tn.locator('[data-tool="measure"]').tap();
  await tn.touchscreen.tap(t.x, t.y); await tn.touchscreen.tap(t.x + 130, t.y + 20); await pause(400); const getippt = await stand(tn);
  const leisten = await tn.evaluate(() => { const [m, z, k] = ['measure-toolbar', 'drawing-toolbar', 'board-container'].map(i => document.getElementById(i).getBoundingClientRect()); return m.bottom <= z.top && m.left >= k.left && m.right <= k.right && m.top > k.top; });
  if (bild) await tn.screenshot({ path: bild.replace('.png', '_tn.png') });
  await finger('touchStart', [t.x, t.y + 80]); for (let i = 1; i <= 8; i++) await finger('touchMove', [t.x - i * 10, t.y + 80]); await finger('touchEnd'); await pause(500); const geschoben = await stand(tn);
  await finger('touchStart', [t.x - 60, t.y], [t.x + 60, t.y]); for (let i = 1; i <= 8; i++) await finger('touchMove', [t.x - 60 - i * 8, t.y], [t.x + 60 + i * 8, t.y]); await finger('touchEnd'); await pause(700); const gespreizt = await stand(tn);
  await tn.locator('#btn-measure-undo').tap(); await pause(150); const tnZurueck = await stand(tn);
  await tn.locator('#btn-measure-close').tap(); await pause(150);
  const still = await Promise.all([ul, tn].map(s => s.evaluate(() => ({ gesendet: window.__gesendet, zeichnungen: state.drawings.map(d => d.id).join(), werkzeug: state.activeTool, verlauf: state.debrief?.events.filter(e => e.type === 'DRAWINGS_SYNC').length || 0 }))));
  await ul.context().close(); await tn.context().close();
  return { rechnung, meter, drei, vorschau, gezogen, gezoomt, haftet, zurueck1, zurueck2, neu, beendet, getippt, leisten, geschoben, gespreizt, tnZurueck, still };
}

// Fahrzeuge zeigen herangezoomt ihren maßstäblichen Umriss, basemap.de-Straßen haben dort ihre wirkliche Breite.
async function umriss(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Umriss: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.some(x => x.dimensions), null, { timeout: 30000 });
    // Misst einen Umriss auf der Karte nach: Länge, Breite und Lage der Mitte in Metern, dazu die Himmelsrichtung der Front
    await seite.evaluate(() => { window.__mass = (uid, wurzel = '#tokens-layer', karte = state.map) => {
      const el = document.querySelector(`${wurzel} .tactical-token[data-uid=${uid}]`), form = el?.querySelector('.token-outline'); if (!el?.classList.contains('as-outline')) return null;
      // Ecken aus der Umformung des Elements, gegengeprüft mit dem Rechteck, das der Browser wirklich zeichnet
      const r = karte.getContainer().getBoundingClientRect(), dreiD = !karte.containerPointToLatLng, t0 = state.tokens.find(x => x.uid === uid), am = dreiD ? karte.project([t0.lng, t0.lat]) : karte.latLngToContainerPoint([t0.lat, t0.lng]), s = 1;
      const umformung = new DOMMatrix(form.style.transform.replace('translate(-50%, -50%)', '')), bw = parseFloat(form.style.width) / 2, bh = parseFloat(form.style.height) / 2;
      const xy = [[-bw, -bh], [-bw, bh], [0, 0], [bw, bh], [bw, -bh]].map(([x, y]) => { const q = umformung.transformPoint(new DOMPoint(x, y)); return [am.x + q.x / q.w * s, am.y + q.y / q.w * s]; }), rahmen = form.getBoundingClientRect();
      const abweichung = Math.max(Math.abs(rahmen.left - r.x - Math.min(...xy.map(p => p[0]))), Math.abs(rahmen.bottom - r.y - Math.max(...xy.map(p => p[1])))); if (abweichung > 1.6) return { abweichung };
      const p = xy.map(q => dreiD ? karte.unproject(q) : karte.containerPointToLatLng(q));
      const mitte = (a, b) => ({ lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 }), weit = (a, b) => metersBetweenGeo(a.lat, a.lng, b.lat, b.lng), vorn = mitte(p[0], p[1]), hinten = mitte(p[3], p[4]), t = state.tokens.find(x => x.uid === uid);
      const richtung = Math.atan2((vorn.lng - hinten.lng) * Math.cos(vorn.lat * Math.PI / 180), vorn.lat - hinten.lat) * 180 / Math.PI;
      return { l: weit(vorn, hinten), b: weit(p[3], p[4]), daneben: weit(mitte(vorn, hinten), t), richtung: Math.round((richtung + 360) % 360) % 360 };
    }; });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Umriss', { hasTouch: true }), erg = {};
  const zoom = (seite, z) => seite.evaluate(z => { state.map.setZoom(z, { animate: false }); }, z);
  await ul.evaluate(() => {
    const at = { lat: 50.9255, lng: 6.9455 }, z = (uid, symbolId, n, o, mehr) => ({ uid, symbolId, label: uid, note: '', lat: at.lat + n / 111195, lng: at.lng + o / 70080, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', ...mehr });
    state.map.setView([at.lat, at.lng], 19, { animate: false });
    state.tokens = [z('m_hlf', 'hlf20', 0, -8), z('m_dlk', 'dlk', 0, 9, { rotation: 90, scale: 1.8 }), z('m_mtw', 'mtw', -9, -7, { rotation: 217 }), z('m_boot', 'mzb', -9, 8)];
    renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
  });
  await tn.waitForFunction(() => state.tokens.length === 4, null, { timeout: 8000 }); await tn.evaluate(() => state.map.setView([50.9255, 6.9455], 20, { animate: false }));
  const alle = seite => seite.evaluate(() => ['m_hlf', 'm_dlk', 'm_mtw', 'm_boot'].map(uid => window.__mass(uid)));
  erg.stufe19 = await alle(ul); erg.zweiD = [];
  for (const z of [20, 21, 22]) { await zoom(ul, z); erg.zweiD.push(await alle(ul)); }
  await tn.evaluate(() => state.map.setView([50.9255, 6.9455], 20, { animate: false })); erg.tnStufe = await tn.evaluate(() => state.map.getZoom()); erg.beimTn = await alle(tn);
  // Ziehen mit der Maus am Heck, weit außerhalb der früheren Symbolgröße, und mit dem Finger beim Teilnehmer
  await zoom(ul, 22); await ul.evaluate(() => { const t = state.tokens[0]; state.map.setView([t.lat, t.lng], 22, { animate: false }); });
  const heck = await ul.evaluate(() => { const t = state.tokens[0], m = document.getElementById('map').getBoundingClientRect(), p = geoToScreen(t.lat, t.lng), x = m.x + p.x + 160, y = m.y + p.y; return { x, y, trifft: document.elementFromPoint(x, y)?.closest('.tactical-token')?.dataset.uid, lng: t.lng, lat: t.lat, je: state.map.containerPointToLatLng([100, 0]).lng - state.map.containerPointToLatLng([0, 0]).lng }; });
  await ul.mouse.move(heck.x, heck.y); await ul.mouse.down(); await ul.mouse.move(heck.x - 50, heck.y, { steps: 5 }); await ul.mouse.move(heck.x - 100, heck.y, { steps: 5 }); await ul.mouse.up(); await pause(400);
  erg.gezogen = await ul.evaluate(h => { const t = state.tokens.find(t => t.uid === 'm_hlf'); return { trifft: h.trifft, weg: Math.round((h.lng - t.lng) / h.je * 100), seitlich: Math.abs(h.lat - t.lat) < 1e-7 }; }, heck);
  await tn.waitForFunction(lng => state.tokens.find(t => t.uid === 'm_hlf').lng === lng, await ul.evaluate(() => state.tokens.find(t => t.uid === 'm_hlf').lng), { timeout: 5000 }).catch(() => {});
  erg.gezogen.beimTn = await tn.evaluate(() => state.tokens.find(t => t.uid === 'm_hlf').lng) === await ul.evaluate(() => state.tokens.find(t => t.uid === 'm_hlf').lng);
  // Schlauch rastet am Fahrzeugende ein, aber nicht dort, wo nur die frühere Seitenansicht lag
  erg.schlauch = await ul.evaluate(() => { state.map.setZoom(20, { animate: false }); const t = state.tokens.find(t => t.uid === 'm_mtw'), p = geoToScreen(t.lat, t.lng), w = -217 * Math.PI / 180 + Math.PI, bei = px => hoseDockDistance(t, { x: p.x + px * Math.cos(w), y: p.y - px * Math.sin(w) }, false) !== null; return [bei(30), bei(45)]; });
  // Bedienung im Notebookfenster: Zoomknöpfe frei erreichbar, Zoomanzeige folgt der 3D-Karte, richtige Ansicht hervorgehoben
  // Einblendungen liegen einige Sekunden über den Knöpfen und zählen nicht
  const bedienung = () => ul.waitForFunction(() => !document.getElementById('toast-container').childElementCount, null, { timeout: 15000 }).then(() => ul.evaluate(() => {
    const frei = b => { const r = b.getBoundingClientRect(); return r.width > 0 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button, a') === b; }, in3d = state.view3dActive;
    const knoepfe = [...document.querySelectorAll(in3d ? '#map-3d .maplibregl-ctrl-group button' : '#map .leaflet-control-zoom a')], darueber = b => { const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return `${e?.id}|${e?.className}|${e?.textContent.trim().slice(0, 60)}`; };
    return { frei: knoepfe.map(frei), verdecktVon: knoepfe.filter(b => !frei(b)).map(darueber), anzeige: document.getElementById('scale-badge').textContent, aktiv: ['2d', '3d'].filter(n => document.getElementById(`btn-map-view-${n}`).classList.contains('bg-cyan-700')).join() };
  }));
  const bisher = ul.viewportSize(); await ul.setViewportSize({ width: 1536, height: 857 }); await pause(500); erg.bedienung = [await bedienung()];
  await ul.evaluate(() => { vehicleModelsOn = false; }); // geprüft wird hier der flache Umriss, die Körper prüft K-153
  await ul.click('#btn-map-view-3d'); await ul.waitForFunction(() => state.map3d?.isStyleLoaded(), null, { timeout: 30000 }).catch(() => {}); await pause(500); erg.bedienung.push(await bedienung());
  await ul.click('#map-3d .maplibregl-ctrl-zoom-out').catch(() => {}); await pause(1200); erg.bedienung.push(await bedienung());
  await ul.evaluate(() => document.getElementById('btn-map-view-2d').click()); await ul.setViewportSize(bisher); await pause(500); erg.bedienung.push(await bedienung());
  // 3D: gleiche Maße am Boden, auch gedreht und geneigt
  await ul.evaluate(() => { state.map.setView([50.9255, 6.9455], 20, { animate: false }); document.getElementById('btn-map-view-3d').click(); });
  await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size === 4, null, { timeout: 30000 }).catch(() => {});
  erg.dreiD = []; for (const [bearing, pitch] of [[0, 45], [130, 60]]) { await ul.evaluate(([bearing, pitch]) => state.map3d.jumpTo({ bearing, pitch }), [bearing, pitch]); await pause(700); erg.dreiD.push(await ul.evaluate(() => ['m_hlf', 'm_dlk', 'm_mtw', 'm_boot'].map(uid => window.__mass(uid, '#map-3d', state.map3d)))); }
  if (bild) await ul.screenshot({ path: `${bild}/u3d.png` });
  await ul.evaluate(() => { state.map3d.jumpTo({ zoom: 18 }); }); await pause(500); erg.dreiDWeit = await ul.evaluate(() => window.__mass('m_hlf', '#map-3d', state.map3d));
  // Seitenansichten zeigen beim Drehen der 3D-Karte weiter in ihre Richtung auf der Karte, auch Boote ohne Maße
  const seitlich = () => ul.evaluate(() => { const k = state.map3d; return ['m_hlf', 'm_dlk', 'm_mtw', 'm_boot'].map(uid => {
    const t = state.tokens.find(x => x.uid === uid), e = document.querySelector(`#map-3d .tactical-token[data-uid=${uid}]`), w = t.rotation * Math.PI / 180, a = k.project([t.lng, t.lat]), b = k.project([t.lng - Math.cos(w) * 0.0001 / Math.cos(t.lat * Math.PI / 180), t.lat + Math.sin(w) * 0.0001]);
    const lage = new DOMMatrix(getComputedStyle(e.querySelector('.token-box')).transform), ab = Math.atan2(lage.b, lage.a) - Math.atan2(a.y - b.y, a.x - b.x); return e.classList.contains('as-outline') ? null : Math.round(Math.abs(Math.atan2(Math.sin(ab), Math.cos(ab))) * 1800 / Math.PI) / 10; }); });
  erg.seitlich = []; for (const [bearing, pitch] of [[0, 0], [130, 0], [250, 55]]) { await ul.evaluate(([bearing, pitch]) => state.map3d.jumpTo({ zoom: 17.5, bearing, pitch }), [bearing, pitch]); await pause(500); erg.seitlich.push(await seitlich()); }
  await ul.evaluate(() => document.getElementById('btn-map-view-2d').click()); await pause(300);
  erg.seitlich2d = await ul.evaluate(() => { state.map.setZoom(18, { animate: false }); return state.tokens.every(t => { const m = new DOMMatrix(getComputedStyle(document.querySelector(`#tokens-layer [data-uid=${t.uid}] .token-box`)).transform), ab = Math.atan2(m.b, m.a) - t.rotation * Math.PI / 180; return Math.abs(Math.sin(ab)) < 0.003 && Math.cos(ab) > 0; }); });
  // Ohne Größenregler: gespeicherte 180 % der DLK wirken nicht mehr, andere Zeichen lassen sich weiter vergrößern
  erg.groesse = await ul.evaluate(() => {
    const trupp = { uid: 'm_trupp', symbolId: 'trupp', label: 'T', note: '', lat: 50.9257, lng: 6.9455, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }; state.tokens.push(trupp); renderAllTokens();
    const regler = uid => { selectToken(uid); return document.getElementById('inp-token-scale').offsetParent !== null; }, faktor = uid => new DOMMatrix(getComputedStyle(document.querySelector(`#tokens-layer [data-uid=${uid}]`)).transform).a;
    const e = { dlk: regler('m_dlk'), boot: regler('m_boot'), trupp: regler('m_trupp') }, schieber = document.getElementById('inp-token-scale'); schieber.value = 1.5; schieber.dispatchEvent(new Event('input', { bubbles: true }));
    Object.assign(e, { dlkFaktor: faktor('m_dlk'), truppFaktor: faktor('m_trupp'), gespeichert: state.tokens.find(t => t.uid === 'm_dlk').scale }); selectToken('m_trupp'); state.tokens = state.tokens.filter(t => t.uid !== 'm_trupp'); state.selectedTokenId = null; renderAllTokens(); return e;
  });
  // Wiedergabe und Export zeigen die damaligen Maße, auch wenn der Fahrzeugtyp später geändert wird; ohne Maße bleibt die Seitenansicht
  erg.wiedergabe = await ul.evaluate(async () => {
    state.map.setView([50.9255, 6.9455], 20, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Umriss', address: '' } }, 'Übungsleitung');
    TACTICAL_SYMBOLS.find(s => s.id === 'hlf20').dimensions = { length: 20, width: 5 }; delete state.debrief.symbolCatalogSnapshot.symbols.find(s => s.id === 'mtw').dimensions;
    window.Debriefing.openDebriefing(); await new Promise(r => setTimeout(r, 1500));
    const n = uid => { const e = document.querySelector(`#debrief-replay-map [data-uid=${uid}]`); return e && { an: e.classList.contains('as-outline'), l: e.dataset.length, breit: Math.round(e.querySelector('.token-outline')?.getBoundingClientRect().width || 0) }; };
    return ['m_hlf', 'm_mtw'].map(n);
  });
  const [datei] = await Promise.all([ul.waitForEvent('download', { timeout: 15000 }), ul.evaluate(() => document.getElementById('debrief-html').click())]);
  const ablage = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-umriss-')), export_ = await ul.context().newPage(); export_.on('pageerror', e => fehlerImBrowser.push(`Umriss-Export: ${e.message}`));
  await datei.saveAs(path.join(ablage, 'export.html')); await export_.goto(`file://${ablage}/export.html`); fs.rmSync(ablage, { recursive: true, force: true }); await pause(500);
  erg.export_ = await export_.evaluate(() => { const breit = () => { const e = document.querySelector('[data-uid=m_hlf]'); return e.classList.contains('as-outline') ? Math.round(e.querySelector('.token-outline').getBoundingClientRect().width) : 0; }, a = [breit()]; m.setZoom(21, { animate: false }); a.push(breit()); m.setZoom(18, { animate: false }); a.push(breit()); return a; });
  await export_.close();
  // Straßen: gezeichnete Breite in Metern gegen die Angabe in den Kartendaten
  // Abgebrochene Abrufe wiederholen, sonst prüft K-77 nach einer kurzen Störung die Ersatzkarte statt der amtlichen
  await tn.route(/sgx\.geodatenzentrum\.de/, async route => {
    for (let i = 0; i < 6; i++) { try { return await route.fulfill({ response: await route.fetch({ timeout: 8000 }) }); } catch (_) { await new Promise(r => setTimeout(r, 300)); } }
    await route.abort().catch(() => {});
  });
  await tn.reload({ waitUntil: 'domcontentloaded' }); await tn.waitForFunction(() => networkJoined && state.mapAvailable && state.buildingsLayer?.getMaplibreMap()?.getSource('smarttiles_de'), null, { timeout: 30000 });
  erg.strassen = await tn.evaluate(async () => {
    const karte = state.buildingsLayer.getMaplibreMap(), stil = await (async () => { for (let i = 0; i < 6; i++) { try { return await (await fetch(MAP_STYLES.buildings)).json(); } catch (_) { await new Promise(r => setTimeout(r, 1000)); } } })();
    const ruhe = () => Promise.race([new Promise(r => karte.once('idle', r)), new Promise(r => setTimeout(r, 6000))]), aus = {};
    const breiten = () => karte.queryRenderedFeatures().filter(f => /Decker_(Gemeinde|Bundes|Landes|Kreis)/.test(f.layer.id) && !/^Bruecke/.test(f.layer.id)).map(f => ({ art: f.properties.klasse, soll: f.properties.breite, ebene: f.layer.id, px: f.layer.paint['line-width'] }));
    for (const [z, lat, lng] of [[17, 48.1555, 11.5665], [18, 48.1555, 11.5665], [21, 48.1512, 11.5665]]) { state.map.setView([lat, lng], z, { animate: false }); await ruhe(); for (let i = 0; i < 40 && !(karte.areTilesLoaded() && breiten().length > 3); i++) await new Promise(r => setTimeout(r, 500)); const jeMeter = 1 / (40075016.7 * Math.cos(lat * Math.PI / 180) / 2 ** (z + 8)); aus[z] = breiten().map(b => ({ ...b, m: b.px / jeMeter, vorher: stil.layers.find(l => l.id === b.ebene).paint['line-width'].stops.find(s => s[0] === z - 1)?.[1] })); }
    state.map.setZoom(24, { animate: false }); await ruhe(); await new Promise(r => setTimeout(r, 1500)); aus.hoechste = { inhalte: karte.queryRenderedFeatures().length, amtlich: !!karte.getSource('smarttiles_de') };
    return aus;
  });
  for (const s of [ul, tn]) await s.context().close();
  return erg;
}

// Kopfbereich mit Menüs, einklappbare Seitenleisten und geordnete Anzeigen auf der Karte.
async function oberflaeche(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {};
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1829, height: 1020 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Oberfläche: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Leisten', { viewport: { width: 1440, height: 834 }, hasTouch: true, isMobile: true }), ob = await fenster('observer', '', { viewport: { width: 1280, height: 800 } });
  // Die Kopfleiste mit Menüs gilt nur noch unter 1024 Bildpunkten: jeder Eintrag frei erreichbar
  erg.kopf = []; for (const width of [820, 1024, 1829]) { await ul.setViewportSize({ width, height: 1020 }); await pause(300); erg.kopf.push(await ul.evaluate(() => document.getElementById('top-navbar').offsetHeight > 0)); }
  erg.menues = [];
  for (const width of [820, 1000]) {
    await ul.setViewportSize({ width, height: 1020 }); await pause(200);
    for (const menue of ['header-scenario-menu', 'header-admin-menu', 'header-help-menu']) {
      await ul.click(`#${menue} > button`);
      erg.menues.push(await ul.evaluate(m => [...document.querySelectorAll(`#${m} .header-menu-panel button:not(.hidden)`)].map(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === b; }), menue));
      if (width === 820) await ul.keyboard.press('Escape');
    }
    erg.offen = await ul.evaluate(() => document.querySelectorAll('.header-menu-panel:not(.hidden)').length); await ul.click('#btn-network-menu'); erg.netzImFenster = await ul.evaluate(() => document.getElementById('network-menu-panel').getBoundingClientRect().right <= innerWidth);
    erg.zu = await ul.evaluate(() => document.querySelectorAll('.header-menu-panel:not(.hidden)').length);
  }
  await ul.click('#header-scenario-menu > button'); erg.netzZu = await ul.evaluate(() => document.getElementById('network-menu-panel').classList.contains('hidden')); await ul.click('#btn-open-load-modal'); erg.dialog = await ul.evaluate(() => !document.getElementById('scenarios-modal').classList.contains('hidden') && !document.querySelector('.header-menu-panel:not(.hidden)')); await ul.click('#btn-close-modal'); await ul.setViewportSize({ width: 1829, height: 1020 }); await pause(400);
  // Leisten einklappen: Karte nutzt die Fläche, Zeichen und Leinwand passen, Zustand übersteht das Neuladen
  await ul.evaluate(() => { const m = state.map.getCenter(); state.tokens.push({ uid: 'l_1', symbolId: 'trupp', label: 'Trupp', note: '', lat: m.lat, lng: m.lng, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }); renderAllTokens(); broadcastLiveSync('TOKEN_ADDED', { token: state.tokens[0] }); });
  const flaeche = s => s.evaluate(() => {
    const b = document.getElementById('board-container').getBoundingClientRect(), g = state.map.getSize(), t = state.tokens[0], k = document.querySelector('#tokens-layer .token-box')?.getBoundingClientRect(), p = t && geoToScreen(t.lat, t.lng);
    return { breite: Math.round(b.width), karte: Math.abs(g.x - b.width) <= 1, leinwand: Math.abs(document.getElementById('drawing-canvas').getBoundingClientRect().width - b.width) <= 1, zeichen: !k || Math.hypot(k.x + k.width / 2 - b.x - p.x, k.y + k.height / 2 - b.y - p.y) < 2, streifen: [...document.querySelectorAll('#phone-nav :is([data-nav=symbols], [data-nav=log])')].filter(e => e.offsetParent).length, inspektor: !!document.getElementById('right-inspector').offsetParent };
  });
  const einklappen = async s => { for (const seite of ['symbols', 'log']) await s.click(`#phone-nav [data-nav=${seite}]`); await pause(400); };
  erg.leisten = [await flaeche(ul)]; await einklappen(ul); erg.leisten.push(await flaeche(ul));
  erg.tnVorher = await flaeche(tn); await einklappen(tn); erg.tnNachher = await flaeche(tn); erg.beobachter = await flaeche(ob);
  // Zeichen antippen zeigt die Eigenschaften, ohne dass sich die Karte verschiebt; Ziehen lässt die Leiste zu
  const mitte = () => ul.evaluate(() => { const r = document.querySelector('#tokens-layer .token-box').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  let [x, y] = await mitte(); await ul.mouse.move(x, y); await ul.mouse.down(); await ul.mouse.move(x - 60, y, { steps: 4 }); await ul.mouse.up(); await pause(300); erg.gezogen = await flaeche(ul);
  [x, y] = await mitte(); await ul.mouse.click(x, y); await pause(300); erg.angetippt = await flaeche(ul); const [x2, y2] = await mitte(); erg.ruhig = Math.hypot(x2 - x, y2 - y) < 1;
  await ul.mouse.click(x - 250, y + 150); await pause(300); erg.abgewaehlt = await flaeche(ul);
  await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 }); await pause(500); erg.neuGeladen = await flaeche(ul);
  await ul.setViewportSize({ width: 900, height: 1020 }); await pause(300); erg.schmal = await flaeche(ul); await ul.setViewportSize({ width: 1829, height: 1020 });
  await pause(300); await einklappen(ul); erg.leisten.push(await flaeche(ul));
  // Einsatzleiste und 2D/3D-Umschalter überdecken sich nicht, der Steuerungshinweis verschwindet
  const frei = () => ul.evaluate(() => { const a = document.getElementById('phone-mission').getBoundingClientRect(), b = document.getElementById('map-3d-controls').firstElementChild.getBoundingClientRect(); return a.width > 0 && (a.right <= b.left || b.top >= a.bottom); });
  await ul.evaluate(() => { state.dispatch = { ...state.dispatch, keyword: 'Wohnungsbrand mit Menschenrettung', address: 'Lange Beispielstraße 119, 34117 Musterstadt-Mitte', isRealAlarm: true }; updateDispatchHudBanner(); });
  erg.frei = []; const ansichten = async () => { for (const width of [1024, 1280, 1829]) { await ul.setViewportSize({ width, height: 1020 }); await pause(250); erg.frei.push(await frei()); } };
  await ansichten(); await ul.click('#btn-map-view-3d'); const hinweis = () => ul.evaluate(() => !!document.getElementById('map-3d-help').offsetParent);
  await ul.waitForFunction(() => state.view3dActive, null, { timeout: 15000 }).catch(() => {}); erg.hinweis = [await hinweis()]; await ansichten(); await ul.waitForFunction(() => !document.getElementById('map-3d-help').offsetParent, null, { timeout: 15000 }).catch(() => {}); erg.hinweis.push(await hinweis());
  for (const s of [ul, tn, ob]) await s.context().close();
  return erg;
}

// Dialoge: gleiches × oben rechts, Esc, Rückfrage bei ungespeicherten Eingaben; dazu Werkzeugleiste und Trefferflächen.
async function dialoge(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {};
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Dialoge: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Dialog', { viewport: { width: 1440, height: 834 }, hasTouch: true, isMobile: true });
  const offen = (s, id) => s.evaluate(id => !document.getElementById(id).classList.contains('hidden'), id);
  // Jeder Dialog: × mit gleicher Größe und Lage, frei erreichbar, Esc schließt
  erg.dialoge = {};
  for (const [knopf, id] of [['btn-open-load-modal', 'scenarios-modal'], ['btn-open-save-modal', 'save-scenario-modal'], ['btn-open-organization', 'organization-modal'], ['btn-open-vehicle-types', 'vehicle-types-modal'], ['btn-open-tactical-symbol-types', 'tactical-symbol-types-modal'], ['btn-open-alarm-keywords', 'alarm-keywords-modal'], ['btn-new-mission', 'new-mission-modal'], ['btn-open-debrief-archive', 'debrief-archive-modal'], ['btn-open-control-center-message', 'control-center-compose-modal'], ['btn-open-trainer-situation-report', 'trainer-situation-report-modal']]) {
    await ul.evaluate(k => document.getElementById(k).click(), knopf); await pause(250);
    const kreuz = await ul.evaluate(id => { const x = document.querySelectorAll(`#${id} .dialog-close`), r = x[0]?.getBoundingClientRect(), p = x[0]?.closest('.dialog-panel')?.getBoundingClientRect(); return x.length === 1 && p && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === x[0] ? [r.width, r.height, p.right - r.right, r.top - p.top].map(Math.round).join() : `fehlt (${x.length})`; }, id);
    await ul.keyboard.press('Escape'); await pause(100); erg.dialoge[id] = [kreuz, await offen(ul, id)];
  }
  // Ungespeicherte Eingaben: Rückfrage bei Esc und ×, „Weiter bearbeiten“ behält den Text
  const text = '#control-center-message-text', dialog = 'control-center-compose-modal';
  await ul.evaluate(() => document.getElementById('btn-open-control-center-message').click()); await ul.fill(text, 'Entwurf'); await ul.keyboard.press('Escape'); await pause(100);
  erg.rueckfrage = [await offen(ul, 'confirm-dialog')]; await ul.keyboard.press('Escape'); await pause(100); erg.rueckfrage.push(await offen(ul, dialog), await ul.inputValue(text) === 'Entwurf', !await offen(ul, 'confirm-dialog'));
  await ul.click(`#${dialog} .dialog-close`); await pause(100); erg.rueckfrage.push(await offen(ul, 'confirm-dialog')); await ul.click('#confirm-dialog-ok'); await pause(100); erg.rueckfrage.push(!await offen(ul, dialog));
  await ul.evaluate(() => document.getElementById('btn-open-control-center-message').click()); await ul.keyboard.press('Escape'); await pause(100); erg.rueckfrage.push(!await offen(ul, dialog) && !await offen(ul, 'confirm-dialog'));
  // Einsatzdialog als Szenario gesichert: keine Rückfrage mehr
  await ul.click('#phone-nav [data-nav=mission]'); await ul.fill('#nm-keyword', 'Probe'); await ul.keyboard.press('Escape'); await pause(100); erg.rueckfrage.push(await offen(ul, 'confirm-dialog')); await ul.click('#confirm-dialog-cancel');
  await ul.click('#btn-nm-save'); await ul.fill('#inp-scenario-title', 'Dialogprüfung'); await ul.click('#btn-confirm-save'); await pause(500); await ul.keyboard.press('Escape'); await pause(100); erg.rueckfrage.push(!await offen(ul, 'new-mission-modal') && !await offen(ul, 'confirm-dialog'));
  // Einsatzdialog: Knöpfe jedes Schritts stehen in der festen Fußzeile, ohne zu rollen
  await ul.click('#phone-nav [data-nav=mission]'); await pause(300); erg.fuss = [];
  const fuss = () => ul.evaluate(() => { const m = document.querySelector('#new-mission-modal .dialog-panel'), u = m.getBoundingClientRect().bottom; return [...m.querySelectorAll('[data-nm-footer] button, #btn-nm-cancel')].filter(e => e.offsetParent).map(e => { const r = e.getBoundingClientRect(); return u - r.bottom < 40 && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === e ? e.id.replace('btn-nm-', '') : 'verdeckt'; }).join(); });
  for (const weiter of ['#btn-nm-next', '#btn-nm-page2-next', '#btn-nm-review-back', '#btn-nm-page2-back', '']) { erg.fuss.push(await fuss()); if (weiter) { await ul.click(weiter); await pause(200); } }
  await ul.click('#btn-nm-cancel');
  // Alarmierung bleibt bestätigungspflichtig
  await ul.evaluate(() => { state.dispatch = { ...state.dispatch, keyword: 'B1 – Test', address: 'Musterweg 1', isRealAlarm: true }; broadcastLiveSync('ALARM_RECEIVED', { dispatch: canonicalDispatch(state.dispatch) }); });
  await tn.waitForFunction(() => !document.getElementById('student-alarm-modal').classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
  await tn.keyboard.press('Escape'); await pause(100); erg.alarm = [await offen(tn, 'student-alarm-modal'), await tn.locator('#student-alarm-modal .dialog-close').count()]; await tn.click('#btn-confirm-student-alarm');
  // Werkzeug „Bereich“, Löschen mit Rückfrage, nichts abgeschnitten, Trefferflächen
  await tn.locator('#btn-zone-tools').tap(); await tn.locator('#zone-tool-menu [data-tool="cordon"]').tap(); await pause(150);
  erg.bereich = await tn.evaluate(() => [state.activeTool, document.getElementById('btn-zone-tools').classList.contains('active'), document.getElementById('zone-tool-menu').classList.contains('hidden')].join());
  const b = await tn.locator('#board-container').boundingBox(); const m = [b.x + b.width / 2, b.y + b.height / 2]; await tn.mouse.move(...m); await tn.mouse.down(); await tn.mouse.move(m[0] + 60, m[1], { steps: 3 }); await tn.mouse.up(); await pause(300);
  erg.gezeichnet = await tn.evaluate(() => state.drawings.map(d => d.type).join()); await tn.locator('[data-tool="select"]').tap();
  await tn.locator('#btn-clear-draw').tap(); await pause(100); await tn.locator('#confirm-dialog-cancel').tap(); await pause(100); const behalten = await tn.evaluate(() => state.drawings.length);
  await tn.locator('#btn-clear-draw').tap(); await pause(100); await tn.locator('#confirm-dialog-ok').tap(); await pause(200); erg.geloescht = [behalten, await tn.evaluate(() => state.drawings.length)];
  const leiste = s => s.evaluate(() => { const l = document.getElementById('drawing-toolbar'), klein = [...document.querySelectorAll('#drawing-toolbar button, .timer-btn')].filter(e => e.offsetParent).map(e => Math.min(e.offsetWidth, e.offsetHeight)); return { ganz: l.scrollWidth <= l.clientWidth + 1, hoehe: l.offsetHeight, kleinste: Math.min(...klein) }; });
  erg.leisteTn = await leiste(tn); erg.leisteUl = []; for (const width of [1280, 1536, 1829]) { await ul.setViewportSize({ width, height: 900 }); await pause(200); erg.leisteUl.push(await leiste(ul)); }
  await tn.locator('#phone-help').tap(); erg.hilfe = await tn.locator('#phone-sheet .phone-row').count();
  for (const s of [ul, tn]) await s.context().close();
  return erg;
}

// Drehgriff am ausgewählten Fahrzeug und Platzbedarf der Drehleiter.
async function drehleiter(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Drehleiter: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.some(x => x.dimensions), null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Dreher', { hasTouch: true }), erg = {}, ORT = [50.9255, 6.9455];
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 20, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const z = (uid, symbolId, n, o, mehr) => ({ uid, symbolId, label: uid, note: '', lat: lat + n / 111195, lng: lng + o / 70080, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', ...mehr });
    state.tokens = [z('d_dlk', 'dlk', 0, 0), z('d_hlf', 'hlf20', -14, -14), z('d_trupp', 'trupp', 14, 14)]; renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Drehleiter', address: '' } }, 'Übungsleitung');
  }, ORT);
  await tn.waitForFunction(() => state.tokens.length === 3, null, { timeout: 8000 }); await tn.evaluate(o => state.map.setView(o, 20, { animate: false }), ORT);
  const griff = seite => seite.evaluate(() => { const e = document.getElementById('rotate-handle'), r = e.getBoundingClientRect(); return e.offsetParent ? { x: r.x + r.width / 2, y: r.y + r.height / 2, breit: r.width, frei: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e } : null; });
  const winkel = (seite, uid = 'd_dlk') => seite.evaluate(u => state.tokens.find(t => t.uid === u).rotation, uid);
  const wahl = (seite, uid) => seite.evaluate(u => state.view3dActive ? select3dItem('token', u) : selectToken(u), uid);
  // Bildschirmpunkt in einer Himmelsrichtung vom Fahrzeug (Grad im Uhrzeigersinn, Front bei 0 Grad im Westen)
  const zielpunkt = (seite, grad, meter = 9) => seite.evaluate(([grad, meter]) => { const t = state.tokens.find(x => x.uid === 'd_dlk'), g = vehiclePoint({ ...t, rotation: grad }, meter, 0), r = document.getElementById('board-container').getBoundingClientRect(), p = state.view3dActive ? state.map3d.project([g.lng, g.lat]) : geoToScreen(g.lat, g.lng); return { x: r.x + p.x, y: r.y + p.y }; }, [grad, meter]);
  // Nach einem Wechsel der Ansicht rückt die Karte sich erst zurecht: warten, bis der Griff zweimal an derselben Stelle liegt.
  const ruhig = async seite => { for (let i = 0, vorher = ''; i < 30; i++) { const g = await griff(seite), jetzt = JSON.stringify(g); if (g && jetzt === vorher) return g; vorher = jetzt; await pause(150); } return griff(seite); };
  const drehe = async (seite, grad, zwischendurch) => { const g = await ruhig(seite), z = await zielpunkt(seite, grad); await seite.mouse.move(g.x, g.y); await seite.mouse.down(); await seite.mouse.move((g.x + z.x) / 2, (g.y + z.y) / 2 - 30, { steps: 4 }); await zwischendurch?.(); await seite.mouse.move(z.x, z.y, { steps: 6 }); await pause(150); const anzeige = await seite.evaluate(() => document.getElementById('rotate-handle-angle').textContent); await seite.mouse.up(); await pause(300); return anzeige; };
  // Sichtbarkeit: nur für ausgewählte, bedienbare Fahrzeuge
  erg.sichtbar = {}; erg.sichtbar.ohne = await griff(ul); await wahl(ul, 'd_trupp'); erg.sichtbar.trupp = await griff(ul); await wahl(ul, 'd_dlk'); erg.sichtbar.dlk = await griff(ul);
  await ul.evaluate(() => setActiveTool('pen')); erg.sichtbar.zeichnen = await griff(ul); await ul.evaluate(() => { setActiveTool('select'); selectToken('d_dlk'); });
  await wahl(tn, 'd_dlk'); erg.sichtbar.fremd = await griff(tn); await wahl(tn, null);
  await ul.evaluate(() => document.body.classList.add('observer-mode')); await wahl(ul, 'd_dlk'); erg.sichtbar.beobachter = await griff(ul); await ul.evaluate(() => document.body.classList.remove('observer-mode')); await wahl(ul, 'd_dlk');
  // Drehen in 2D, während ein anderes Fenster eine Änderung sendet und alle Zeichen neu aufgebaut werden
  erg.anzeige = await drehe(ul, 120, async () => { await ul.evaluate(() => { state.tokens = JSON.parse(JSON.stringify(state.tokens)).map(t => t.uid === 'd_dlk' ? { ...t, rotation: 0 } : t); renderAllTokens(); }); await pause(120); });
  for (let i = 0; i < 30 && await winkel(tn) !== await winkel(ul); i++) await pause(100);
  erg.zweiD = [await winkel(ul), await winkel(tn)]; erg.ausgewaehlt = await ul.evaluate(() => state.selectedTokenId); erg.ort = await ul.evaluate(o => { const t = state.tokens.find(t => t.uid === 'd_dlk'); return Math.abs(t.lat - o[0]) + Math.abs(t.lng - o[1]); }, ORT);
  await pause(1100); // Drehungen innerhalb einer Sekunde fasst das Debriefing zusammen
  await ul.evaluate(() => state.map.setZoom(18, { animate: false })); await pause(200); const weit = await griff(ul), z18 = await zielpunkt(ul, 200, 25); await ul.mouse.move(weit.x, weit.y); await ul.mouse.down(); await ul.mouse.move(z18.x, z18.y, { steps: 6 }); await ul.mouse.up(); await pause(300); erg.stufe18 = [await winkel(ul), await winkel(tn)];
  // Stark vergrößert bleibt der Griff im sichtbaren Bereich
  await ul.evaluate(() => state.map.setZoom(24, { animate: false })); await pause(200); erg.stufe24 = (await griff(ul))?.frei; await ul.evaluate(o => state.map.setView(o, 20, { animate: false }), ORT);
  await pause(1300); erg.eintrag = await ul.evaluate(() => state.debrief.events.filter(e => /gedreht/.test(e.label)).map(e => e.label));
  // Per Finger beim Teilnehmer am eigenen Zeichen: Berechtigung über das Fahrzeug, hier vorgegeben
  await tn.evaluate(() => { window.__darf = canOperateToken; canOperateToken = () => true; selectToken('d_dlk'); });
  const f = await griff(tn), fz = await zielpunkt(tn, 300), cdp = await tn.context().newCDPSession(tn), mitteVorher = await tn.evaluate(() => state.map.getCenter()), tipp = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await tipp('touchStart', { x: f.x, y: f.y }); for (let i = 1; i <= 8; i++) { await tipp('touchMove', { x: f.x + (fz.x - f.x) * i / 8, y: f.y + (fz.y - f.y) * i / 8 }); await pause(20); } erg.fingerLokal = await winkel(tn); await tipp('touchEnd'); await pause(300);
  erg.fingerKarte = await tn.evaluate(m => state.map.getCenter().equals(m), mitteVorher); const amUl = await winkel(ul); await tn.waitForFunction(w => state.tokens.find(t => t.uid === 'd_dlk').rotation === w, amUl, { timeout: 4000 }).catch(() => {}); erg.fingerAbgelehnt = amUl === erg.stufe18[0] && await winkel(tn) === amUl; await tn.evaluate(() => { canOperateToken = window.__darf; selectToken(null); });
  // Platzbedarf über den Objekt-Inspektor
  const felder = () => ul.evaluate(() => [document.getElementById('token-ladder-field').offsetParent !== null, document.getElementById('inp-token-ladder-side').value, document.getElementById('inp-token-ladder-rings').checked].join());
  erg.felder = []; await wahl(ul, 'd_hlf'); erg.felder.push(await felder()); await wahl(ul, 'd_dlk'); erg.felder.push(await felder());
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'd_dlk'); t.rotation = 0; broadcastTokenChange(t, ['rotation']); renderAllTokens(); }); if (bild) await ul.screenshot({ path: `${bild}/dl0.png` });
  await ul.selectOption('#inp-token-ladder-side', 'left'); await ul.check('#inp-token-ladder-rings'); await pause(400); erg.felder.push(await felder());
  erg.beimTn = await tn.evaluate(() => { const t = state.tokens.find(t => t.uid === 'd_dlk'); return [t.ladderSide, t.ladderRings, visibleLadderAreas().length].join(); });
  // Flächen in Metern nachmessen: links = Süden bei Front nach Westen
  erg.masse = await ul.evaluate(() => {
    const t = state.tokens.find(t => t.uid === 'd_dlk'), meter = p => { const g = state.map.containerPointToLatLng([p.x, p.y]); return { nord: (g.lat - t.lat) * 111195, ost: (g.lng - t.lng) * 111195 * Math.cos(t.lat * Math.PI / 180) }; };
    const spanne = s => { const q = s.points.map(meter), n = q.map(p => p.nord), o = q.map(p => p.ost); return [Math.min(...o), Math.max(...o), Math.min(...n), Math.max(...n)].map(v => Math.round(v * 10) / 10).join(); };
    return drawingShapes(visibleLadderAreas()[0], projectDrawingPoint).filter(s => s.kind === 'path').map(spanne);
  });
  const farbig = () => ul.evaluate(() => { const c = document.getElementById('drawing-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n > 500; });
  // Vorschau bleibt in ihrem Kasten und lässt Platz für den Typnamen
  erg.vorschau = await ul.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(), k = document.getElementById('inspector-preview-svg').parentElement.getBoundingClientRect(); return r('inspector-preview-svg').right <= r('inspector-type-name').left && r('inspector-type-name').right <= k.right; });
  erg.gemalt = [await farbig()]; if (bild) await ul.screenshot({ path: `${bild}/dl1.png` });
  await ul.evaluate(() => state.map.setZoom(19, { animate: false })); await pause(200); erg.gemalt.push(await farbig()); await ul.evaluate(o => state.map.setView(o, 20, { animate: false }), ORT);
  // Verdeckte Drehleiter verrät sich nicht
  erg.verdeckt = await tn.evaluate(() => { const t = state.tokens.find(t => t.uid === 'd_dlk'); t.hidden = true; const n = visibleLadderAreas().length; t.hidden = false; return n; });
  // 3D: gleiche Flächen und Drehgriff bei gedrehter, geneigter Karte
  await ul.evaluate(() => document.getElementById('btn-map-view-3d').click()); await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size === 3, null, { timeout: 30000 }).catch(() => {});
  await ul.evaluate(() => state.map3d.jumpTo({ bearing: 130, pitch: 55 })); await wahl(ul, 'd_dlk'); await pause(800); if (bild) await ul.screenshot({ path: `${bild}/dl3d.png` });
  erg.formen3d = await ul.evaluate(() => document.querySelectorAll('#map3d-drawings-overlay path').length); await drehe(ul, 45); erg.dreiD = [await winkel(ul), await winkel(tn)]; if (bild) await ul.screenshot({ path: `${bild}/dl3d2.png` });
  await ul.evaluate(() => document.getElementById('btn-map-view-2d').click()); await pause(400);
  // Szenario: Angaben überstehen Speichern und Laden; Szenarien ohne Abstützung übernehmen den heutigen Wert
  await pause(1300);
  erg.szenario = await ul.evaluate(() => {
    const szenario = JSON.parse(JSON.stringify(buildCurrentScenarioObject('sz_leiter', 'Leiter'))), dlk = szenario.boardObjects.find(t => t.uid === 'd_dlk'), schnappschuss = szenario.symbolCatalogSnapshot || szenario.symbolSnapshot, eintrag = schnappschuss?.symbols.find(s => s.id === 'dlk');
    return [dlk.ladderSide, dlk.ladderRings, eintrag?.dimensions?.support, (() => { delete eintrag.dimensions.support; return validateSymbolCatalogSnapshot(schnappschuss).symbols.find(s => s.id === 'dlk').dimensions.support; })()].join();
  });
  // Wiedergabe und Export mit den damaligen Maßen
  erg.wiedergabe = await ul.evaluate(async () => {
    TACTICAL_SYMBOLS.find(s => s.id === 'dlk').dimensions = { length: 10, width: 2.5, support: null }; window.Debriefing.openDebriefing(); await new Promise(r => setTimeout(r, 1500));
    return [document.querySelectorAll('#debrief-replay-map .map-drawings-layer path').length, state.debrief.events.map(e => e.label).filter(l => /Platzbedarf|Abstandskreise/.test(l)).length];
  });
  if (bild) await ul.screenshot({ path: `${bild}/dlw.png` });
  const [datei] = await Promise.all([ul.waitForEvent('download', { timeout: 15000 }), ul.evaluate(() => document.getElementById('debrief-html').click())]);
  const ablage = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-leiter-')), export_ = await ul.context().newPage(); export_.on('pageerror', e => fehlerImBrowser.push(`Drehleiter-Export: ${e.message}`));
  await datei.saveAs(path.join(ablage, 'export.html')); await export_.goto(`file://${ablage}/export.html`); fs.rmSync(ablage, { recursive: true, force: true }); await pause(500);
  erg.export_ = await export_.evaluate(() => { const n = () => document.querySelectorAll('.map-drawings-layer path').length, a = [n()]; m.setZoom(18, { animate: false }); a.push(n()); return a; });
  for (const s of [ul, tn]) await s.context().close();
  return erg;
}

// Ausfahrbarer Leiterpark der Drehleiter.
async function leiterpark(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Leiterpark: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.some(x => x.dimensions), null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Leiter', { hasTouch: true });
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 20, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const z = (uid, symbolId, n, o, mehr) => ({ uid, symbolId, label: uid, note: '', lat: lat + n / 111195, lng: lng + o / 70080, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', ...mehr });
    state.tokens = [z('l_dlk', 'dlk', 0, 0, { rotation: 30 }), z('l_hlf', 'hlf20', -14, -14), z('l_trupp', 'trupp', 0, 8)]; renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Leiterpark', address: '' } }, 'Übungsleitung'); selectToken('l_dlk');
  }, ORT);
  await tn.waitForFunction(() => state.tokens.length === 3, null, { timeout: 8000 }); await tn.evaluate(o => state.map.setView(o, 20, { animate: false }), ORT);
  const dlk = seite => seite.evaluate(() => { const t = state.tokens.find(t => t.uid === 'l_dlk'); return { lat: t.lat, lng: t.lng, rotation: t.rotation, winkel: t.ladderAngle ?? null }; });
  const abgleich = async winkel => { for (const s of [ul, tn]) await s.waitForFunction(w => (state.tokens.find(t => t.uid === 'l_dlk').ladderAngle ?? null) === w, winkel, { timeout: 5000 }).catch(() => {}); };
  // Länge ab Drehkranzmitte, Winkel zur Fahrtrichtung und Abstand zur Abstützung, gemessen an der gezeichneten Korbkante
  const spitze = (seite, wurzel = '#tokens-layer', art = 'karte') => seite.evaluate(([wurzel, art]) => {
    const e = document.querySelector(`${wurzel} [data-uid=l_dlk] .token-ladder`), schild = document.querySelector(`${wurzel} [data-uid=l_dlk] .token-reach`); if (!e || !e.getBoundingClientRect().width) return null;
    const r = [...e.querySelectorAll('rect')].at(-1).getBoundingClientRect(), k = document.querySelector(wurzel === '#tokens-layer' ? '#board-container' : wurzel).getBoundingClientRect(), x = r.x + r.width / 2 - k.x, y = r.y + r.height / 2 - k.y;
    const g = art === '3d' ? state.map3d.unproject([x, y]) : screenToGeo(x, y), t = state.tokens.find(t => t.uid === 'l_dlk'), m = vehiclePoint({ ...t }, 5 - 7.8, 0);
    const ost = (g.lng - m.lng) * 111195 * Math.cos(t.lat * Math.PI / 180), nord = (g.lat - m.lat) * 111195;
    return { laenge: Math.round((Math.hypot(ost, nord) + 0.085) * 100) / 100, winkel: ((Math.round(Math.atan2(nord, -ost) * 180 / Math.PI - t.rotation) % 360) + 360) % 360, text: schild.textContent, schild: getComputedStyle(schild).display !== 'none', fest: document.querySelector(`${wurzel} [data-uid=l_dlk] .token-outline > svg .ladder`) === null };
  }, [wurzel, art]);
  const knopf = async id => { await ul.click(id); await pause(120); };
  // Ausfahren und alle acht Stellungen
  erg.vorher = [await spitze(ul), await ul.locator('#btn-ladder-right').isDisabled()]; await knopf('#btn-ladder-toggle'); await abgleich(0); erg.stellungen = [];
  for (let i = 0; i < 8; i++) { erg.stellungen.push([await spitze(ul), await ul.locator('#val-token-ladder').textContent()]); if (i === 2) { await abgleich(90); erg.beimTn = await spitze(tn); if (bild) await ul.screenshot({ path: `${bild}/lp90.png` }); } if (i === 1 && bild) await ul.screenshot({ path: `${bild}/lp45.png` }); await knopf('#btn-ladder-right'); }
  await knopf('#btn-ladder-left'); await abgleich(315); erg.links = (await dlk(tn)).winkel; if (bild) await ul.screenshot({ path: `${bild}/lp315.png` });
  // Gemeinsam mit dem Platzbedarf sichtbar
  await ul.selectOption('#inp-token-ladder-side', 'left'); await pause(200);
  const beide = () => ul.evaluate(() => { const c = document.getElementById('drawing-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return [n > 500, !!document.querySelector('#tokens-layer .token-ladder')?.getBoundingClientRect().width, getComputedStyle(document.querySelector('#tokens-layer .token-reach')).display !== 'none'].join(); });
  erg.stufen = []; for (const z of [20, 19, 20]) { await ul.evaluate(z => state.map.setZoom(z, { animate: false }), z); await pause(250); erg.stufen.push(await beide()); }
  // Gesperrt: Maus, Finger, Drehgriff, Regler und direkt am Server
  const vorSperre = await dlk(ul), mitte = seite => seite.evaluate(() => { const r = document.querySelector('#tokens-layer [data-uid=l_dlk] .token-outline').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
  const gleich = (a, b) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lng - b.lng) < 1e-9 && a.rotation === b.rotation, ziehen = async () => { const p = await mitte(ul); await ul.mouse.move(...p); await ul.mouse.down(); await ul.mouse.move(p[0] + 60, p[1] + 40, { steps: 5 }); await ul.mouse.up(); await pause(300); };
  await ziehen(); erg.maus = [gleich(await dlk(ul), vorSperre), await ul.evaluate(() => /hat den Leiterpark ausgefahren/.test(document.getElementById('toast-container').textContent))];
  erg.griff = await ul.evaluate(() => [document.getElementById('rotate-handle').offsetParent === null, document.getElementById('inp-token-rotation').disabled, document.getElementById('btn-rot-left').disabled].join());
  await tn.evaluate(() => { window.__darf = canOperateToken; canOperateToken = () => true; }); const f = await mitte(tn), cdp = await tn.context().newCDPSession(tn), tipp = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [p] : [] });
  await tipp('touchStart', { x: f[0], y: f[1] }); for (let i = 1; i <= 6; i++) { await tipp('touchMove', { x: f[0] + i * 10, y: f[1] }); await pause(20); } await tipp('touchEnd'); await pause(300); erg.finger = gleich(await dlk(tn), vorSperre); await tn.evaluate(() => { canOperateToken = window.__darf; selectToken(null); });
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'l_dlk'); broadcastLiveSync('TOKEN_MOVED', { uid: t.uid, lat: t.lat + 0.0002, lng: t.lng, final: true }); broadcastLiveSync('TOKENS_SYNC', { changed: [{ uid: t.uid, rotation: 200, lng: t.lng + 0.0002 }], removed: [] }); }); await pause(600);
  erg.server = [gleich(await dlk(ul), vorSperre), gleich(await dlk(tn), vorSperre)];
  // Zeichen unter dem Leiterpark bleibt anwählbar
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'l_trupp'), d = state.tokens.find(t => t.uid === 'l_dlk'), a = d.ladderAngle * Math.PI / 180; Object.assign(t, vehiclePoint(d, -2.8 + 9 * Math.cos(a), 9 * Math.sin(a))); renderAllTokens(); finishTokenMove(t, true); selectToken('l_dlk'); }); await pause(200);
  const unten = await ul.evaluate(() => { const r = document.querySelector('#tokens-layer [data-uid=l_trupp] .token-box').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await ul.mouse.click(...unten); await pause(150); erg.darunter = await ul.evaluate(() => state.selectedTokenId); await ul.evaluate(() => selectToken('l_dlk'));
  // Lagebild: Leiterpark vollständig enthalten (rote Korbkante an der Spitze)
  const rot = await ul.evaluate(async () => { const c = await window.Debriefing.renderBoardImage({ scale: 1 }), b = document.getElementById('board-container').getBoundingClientRect(), r = [...document.querySelectorAll('#tokens-layer .token-ladder rect')].at(-1).getBoundingClientRect(), x = Math.round(r.x + r.width / 2 - b.x), y = Math.round(r.y + r.height / 2 - b.y), d = c.getContext('2d').getImageData(x - 3, y - 3, 7, 7).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 180 && d[i + 1] < 110) n++; window.__lagebild = c.toDataURL('image/png'); return n; }); erg.lagebild = rot > 0;
  if (bild) fs.writeFileSync(`${bild}/lpbild.png`, Buffer.from((await ul.evaluate(() => window.__lagebild)).split(',')[1], 'base64'));
  // 3D bei gedrehter, geneigter Karte
  await ul.evaluate(() => { vehicleModelsOn = false; }); // geprüft wird hier der flache Umriss, die Körper prüft K-153
  await ul.evaluate(() => document.getElementById('btn-map-view-3d').click()); await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size === 3, null, { timeout: 30000 }).catch(() => {});
  await ul.evaluate(() => { state.map3d.jumpTo({ bearing: 130, pitch: 40 }); select3dItem('token', 'l_dlk'); }); await pause(800); erg.dreiD = await spitze(ul, '#map-3d', '3d'); if (bild) await ul.screenshot({ path: `${bild}/lp3d.png` });
  const p3 = await ul.evaluate(() => { const r = document.querySelector('#map-3d [data-uid=l_dlk] .token-outline').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await ul.mouse.move(...p3); await ul.mouse.down(); await ul.mouse.move(p3[0] + 50, p3[1] + 20, { steps: 5 }); await ul.mouse.up(); await pause(300); erg.maus3d = [gleich(await dlk(ul), vorSperre), await ul.evaluate(() => { const p = state.map3dMarkers.get('l_dlk').getLngLat(), t = state.tokens.find(t => t.uid === 'l_dlk'); return Math.abs(p.lat - t.lat) + Math.abs(p.lng - t.lng) < 1e-9; })];
  await ul.evaluate(() => state.map3d.jumpTo({ zoom: 17 })); await pause(300); erg.weit3d = await spitze(ul, '#map-3d', '3d'); await ul.evaluate(() => { document.getElementById('btn-map-view-2d').click(); state.map.setZoom(20, { animate: false }); selectToken('l_dlk'); }); await pause(400);
  // Szenario, danach Einfahren: wieder beweglich
  erg.szenario = await ul.evaluate(() => buildCurrentScenarioObject('sz_lp', 'Leiter').boardObjects.find(t => t.uid === 'l_dlk').ladderAngle);
  await pause(1200); erg.eintraege = await ul.evaluate(() => state.debrief.events.filter(e => /Leiterpark (aus|ein|ge)/.test(e.label)).map(e => e.label));
  // Wiedergabe und Export zeigen die damalige Stellung, auch wenn danach eingefahren wurde
  erg.wiedergabe = await ul.evaluate(async () => { window.Debriefing.openDebriefing(); await new Promise(r => setTimeout(r, 1200)); const e = document.querySelector('#debrief-replay-map [data-uid=l_dlk] .token-ladder'); return [Math.round((e?.getBoundingClientRect().width || 0) / 10) > 0, Number(e?.closest('.leaflet-marker-icon').style.zIndex) > 5e4]; }); if (bild) await ul.screenshot({ path: `${bild}/lpw.png` });
  const [datei] = await Promise.all([ul.waitForEvent('download', { timeout: 15000 }), ul.evaluate(() => document.getElementById('debrief-html').click())]);
  const ablage = fs.mkdtempSync(path.join(os.tmpdir(), 'planuebung-lp-')), export_ = await ul.context().newPage(); export_.on('pageerror', e => fehlerImBrowser.push(`Leiterpark-Export: ${e.message}`));
  await datei.saveAs(path.join(ablage, 'export.html')); await export_.goto(`file://${ablage}/export.html`); fs.rmSync(ablage, { recursive: true, force: true }); await pause(500);
  erg.export_ = await export_.evaluate(() => { const n = () => Math.round(document.querySelector('[data-uid=l_dlk] .token-ladder').getBoundingClientRect().width) > 0, a = [n(), getComputedStyle(document.querySelector('[data-uid=l_dlk] .token-reach')).position]; m.setZoom(18, { animate: false }); a.push(n()); return a; }); await export_.close();
  await ul.evaluate(() => { document.getElementById('debrief-modal').classList.add('hidden'); selectToken('l_dlk'); }); await knopf('#btn-ladder-toggle'); await abgleich(null); await ziehen(); erg.danach = [(await dlk(tn)).winkel, !gleich(await dlk(ul), vorSperre), gleich(await dlk(ul), await dlk(tn)), await spitze(ul), await pause(1200).then(() => ul.evaluate(() => state.debrief.events.some(e => /: Leiterpark eingefahren\.$/.test(e.label)))), await ul.evaluate(() => document.getElementById('inp-token-rotation').disabled)];
  for (const s of [ul, tn]) await s.context().close();
  return erg;
}

// Erkundungsradius je Element: Aufdeckung nach eigenem Umkreis, Kreis nur bei der Übungsleitung, Einstellung im Einsatzdialog.
async function erkundungsradius(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Radius: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Radius');
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 18, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const z = (uid, symbolId, o, mehr) => ({ uid, symbolId, label: uid, note: '', lat, lng: lng + o / 70080, rotation: 0, scale: 1, hidden: true, revealMode: 'auto', ownerRole: 'trainer', ...mehr });
    // Von Westen kommend: Rauch 100 m, Standard 28 m, Person 10 m, nur manuell; ungültiger Wert zählt als Standard
    state.tokens = [z('rauch', 'vollbrand', 0), z('standard', 'vu', 0), z('person', 'verletzt', 0, { revealRadius: 10 }), z('hand', 'gefahrgut', 0, { revealMode: 'manual', revealRadius: 150 }), z('krumm', 'uhydrant', 0, { revealRadius: 9999 })];
    renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Radius', address: '' } }, 'Übungsleitung');
  }, ORT);
  await ul.waitForFunction(() => !unconfirmedTokenPackets.size, null, { timeout: 8000 }); await pause(300); erg.tnLeer = await tn.evaluate(() => state.tokens.length);
  await tn.evaluate(o => { document.querySelectorAll('[id$="-modal"]').forEach(e => e.classList.add('hidden')); state.map.setView(o, 18, { animate: false }); }, ORT);
  // 1. Regler: Kreis folgt sofort, übertragen wird beim Loslassen
  const kreis = s => s.evaluate(() => state.revealCircle ? Math.round(state.revealCircle.getRadius()) : null);
  erg.kreis = [await kreis(ul)]; await ul.evaluate(() => selectToken('rauch')); erg.kreis.push(await kreis(ul));
  await ul.locator('#inp-token-reveal-radius').evaluate(e => { e.value = 100; e.dispatchEvent(new Event('input', { bubbles: true })); }); erg.kreis.push(await kreis(ul));
  await ul.locator('#inp-token-reveal-radius').evaluate(e => e.dispatchEvent(new Event('change', { bubbles: true })));
  await pause(400);
  erg.anzeige = await ul.textContent('#val-token-reveal-radius'); erg.tnWert = await tn.evaluate(() => state.tokens.length);
  if (bild) await ul.screenshot({ path: bild });
  await tn.evaluate(() => { state.selectedTokenId = 'rauch'; updateRevealCircle(); }); erg.kreis.push(await kreis(tn)); await tn.evaluate(() => { state.selectedTokenId = null; });
  await ul.evaluate(() => selectToken('hand')); erg.kreis.push(await kreis(ul)); erg.reglerHand = await ul.isVisible('#inp-token-reveal-radius');
  await ul.evaluate(() => { selectToken('person'); state.fogStudentView = true; updateRevealCircle(); }); erg.kreis.push(await kreis(ul)); await ul.evaluate(() => { state.fogStudentView = false; updateRevealCircle(); }); erg.kreis.push(await kreis(ul));
  // 2. Kreis in 3D
  await ul.evaluate(() => document.getElementById('btn-map-view-3d').click()); await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size >= 3, null, { timeout: 60000 }).catch(() => {});
  await ul.evaluate(() => select3dItem('token', 'rauch')); await pause(800); const kreise3d = () => ul.evaluate(() => document.querySelectorAll('#map3d-drawings-overlay [stroke="#A855F7"]').length);
  erg.dreiD = [await kreise3d(), await kreis(ul)]; if (bild) await ul.screenshot({ path: bild.replace('.png', '_3d.png') });
  await ul.evaluate(() => { select3dItem(null, null); document.getElementById('btn-map-view-2d').click(); selectToken(null); }); await pause(300); erg.kreis.push(await kreis(ul));
  // 3. Annäherung durch den Teilnehmer: jedes Element erst in seinem Umkreis
  const verdeckt = async () => { await pause(350); const alle = 'rauch,standard,person,hand,krumm'.split(','), a = await ul.evaluate(() => state.tokens.filter(t => t.hidden).map(t => t.uid).join()), da = await tn.evaluate(() => state.tokens.map(t => t.uid)), b = alle.filter(u => !da.includes(u)).join(); return a === b ? a : `UNGLEICH ${a} | ${b}`; };
  await tn.evaluate(([lat, lng]) => addTokenToBoard('trupp', 0, 0, { lat, lng: lng - 140 / 70080 }), ORT); erg.naeher = [await verdeckt()];
  for (const abstand of [95, 40, 25, 12, 8]) { await tn.evaluate(([[lat, lng], m]) => { const t = state.tokens.find(t => t.symbolId === 'trupp'); Object.assign(t, { lat, lng: lng - m / 70080 }); finishTokenMove(t, true); }, [ORT, abstand]); erg.naeher.push(await verdeckt()); }
  erg.debrief = await ul.evaluate(() => state.debrief.events.map(e => e.label || '').filter(l => /Erkundungsradius/.test(l)));
  // 4. Einsatzdialog: Schritt 2 stellt Verdeckung, Art und Umkreis je Element ein, andere Elemente bleiben unverändert
  await ul.evaluate(([lat, lng]) => { const z = (uid, symbolId, o, hidden, mehr) => ({ uid, symbolId, label: uid, note: '', lat, lng: lng + o / 70080, rotation: 0, scale: 1, hidden, revealMode: 'auto', ownerRole: 'trainer', ...mehr }); state.tokens = [z('gefahr', 'vollbrand', 0, true, { revealMode: 'manual' }), z('hydrant', 'ohydrant', 40, false), z('opfer', 'verletzt', -40, true, { revealRadius: 12 })]; state.drawings = []; const x = buildCurrentScenarioObject('R', 'Radius'); openScenarioInMissionModal(x, 'edit'); }, ORT); await pause(700);
  const entwurf = () => ul.evaluate(() => state.missionDraft.boardObjects.map(o => [o.uid, o.hidden ? 'v' : 's', o.revealMode, o.revealRadius ?? '-'].join('/')).join(' ')), regler = (id, wert) => ul.locator(id).evaluate((e, w) => { e.value = w; e.dispatchEvent(new Event('input', { bubbles: true })); }, wert);
  erg.dialog = [await entwurf()]; erg.felder1 = [await ul.isVisible('#nm-reveal-radius')]; await ul.selectOption('#nm-reveal-mode', 'auto'); erg.felder1.push(await ul.isVisible('#nm-reveal-radius')); await regler('#nm-reveal-radius', 60); erg.dialog.push(await entwurf());
  await ul.evaluate(() => setNewMissionPage(2)); await pause(500); await ul.click('#nm-page2-elements-list [data-select="hydrant"]'); erg.felder2 = [await ul.isVisible('#nm-page2-reveal-radius'), await ul.isVisible('#nm-page2-reveal-mode')];
  await ul.evaluate(() => syncSelectedDraftHazardFromLegacy()); erg.dialog.push(await entwurf());
  await ul.check('#nm-page2-object-hidden'); erg.felder2.push(await ul.isVisible('#nm-page2-reveal-radius')); await regler('#nm-page2-reveal-radius', 75); erg.dialog.push(await entwurf());
  erg.kreisDialog = await ul.evaluate(() => Math.round(state.missionDraft.editorMarkers.get('reveal-circle')?.getRadius() || 0));
  if (bild) { await ul.locator('#nm-page2-inspector').scrollIntoViewIfNeeded(); await ul.screenshot({ path: bild.replace('.png', '_dialog.png') }); }
  await ul.click('#nm-page2-elements-list [data-select="opfer"]'); await ul.evaluate(() => setNewMissionPage(1)); await pause(300); erg.formular = [await ul.textContent('#nm-reveal-radius-value'), await ul.isChecked('#nm-hazard-hidden')];
  await ul.evaluate(() => syncSelectedDraftHazardFromLegacy()); erg.dialog.push(await entwurf());
  // 5. Der Umkreis übersteht Speichern und Laden auf dem Server
  erg.gespeichert = await ul.evaluate(async () => { const s = buildCurrentScenarioObject('radius_test', 'Radius'); s.boardObjects = cloneMissionDraftItems(state.missionDraft.boardObjects); const lesen = async () => { const a = await (await fetch('/api/scenarios', { cache: 'no-store' })).json(); return Array.isArray(a) ? a : a.scenarios; }, r = await fetch('/api/scenarios', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scenarios: [...await lesen(), s] }) }); return [r.status, (await lesen()).find(x => x.id === 'radius_test')?.boardObjects.map(o => o.revealRadius).join()]; });
  await ul.context().close(); await tn.context().close();
  return erg;
}

// Zeichnungen nachträglich bearbeiten: Griffe mit Maus und Finger, Einrasten, Radius, Notiztext, Rechte und Rückgängig.
// Dazu das Aussehen der Schläuche: eine Kupplung an jedem Ende und nach jeder Schlauchlänge.
async function zeichnungenBearbeiten(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Bearbeiten: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Griff', { hasTouch: true });
  // Kupplungen: 87 m B in 5 Schläuchen, Abstände 20 m, letzter Rest 7 m; Zittern verschiebt sie nicht
  erg.kupplungen = await ul.evaluate(([lat, lng]) => {
    const p = (o, n) => ({ lat: lat + n / 111194.93, lng: lng + o / 111194.93 / Math.cos(lat * Math.PI / 180) });
    const abstaende = d => { const k = hoseMeasure(d).couplings; return k.slice(1).map((c, i) => Math.round(metersBetweenGeo(k[i].lat, k[i].lng, c.lat, c.lng))).join(); };
    const formen = d => drawingShapes(d, q => ({ x: (q.lng - lng) * 4e5, y: (lat - q.lat) * 6e5 }));
    const zitternd = Array.from({ length: 175 }, (_, i) => p(i / 2, i % 2 ? 0.4 : -0.4)), b = { type: 'hose_b', color: '#0EA5E9', points: [p(0, 0), p(87, 0)] };
    return [abstaende(b), abstaende({ type: 'hose_b', points: zitternd }), abstaende({ type: 'hose_c', points: [p(0, 0), p(30, 0), p(30, 15)] }), formen(b).filter(f => f.stroke === '#94A3B8').length, formen({ type: 'pen', points: b.points }).length, hoseMeasure({ type: 'hose', points: b.points }).couplings.length];
  }, ORT);
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 19, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const p = (o, n) => ({ lat: lat + n / 111195, lng: lng + o / 70080 }), z = (uid, symbolId, o, n) => ({ uid, symbolId, label: uid, note: '', ...p(o, n), rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' });
    const d = (id, type, color, punkte, mehr) => ({ id, type, color, ownerRole: 'trainer', ownerName: 'Übungsleitung', points: punkte.map(q => p(...q)), ...mehr });
    state.tokens = [z('b_hyd', 'ohydrant', -45, 30), z('b_hlf', 'hlf20', 30, 30), z('b_vt', 'verteiler', 30, -10)];
    renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
    state.drawings = [d('b_b', 'hose_b', '#0EA5E9', Array.from({ length: 76 }, (_, i) => [-45 + i, 30]), { startUid: 'b_hyd', endUid: 'b_hlf' }), d('b_c', 'hose_c', '#EF4444', [[-45, 0], [0, 0]]), d('b_zone', 'cordon', '#FACC15', [[-30, -28], [-18, -28]]), d('b_pfeil', 'arrow', '#EF4444', [[5, -30], [25, -38]]),
      { id: 'b_notiz', type: 'note', text: 'Alt', color: '#F59E0B', ...p(45, 5), ownerRole: 'trainer', ownerName: 'Übungsleitung' }];
    state.drawings[2].radiusMeters = 12; redrawCanvas(); broadcastDrawingChange(state.drawings);
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Griffe', address: '' } }, 'Übungsleitung');
  }, ORT);
  await tn.waitForFunction(() => state.drawings.length === 5, null, { timeout: 8000 }); await tn.evaluate(o => { document.querySelectorAll('[id$="-modal"]').forEach(e => e.classList.add('hidden')); state.map.setView(o, 19, { animate: false }); }, ORT); await pause(300);
  // Zeichnung in Metern um ORT, dazu Anschlüsse; gleich, wenn beide Fenster dasselbe zeigen
  const lies = (s, id) => s.evaluate(([[lat, lng], id]) => { const d = state.drawings.find(d => d.id === id), m = p => [Math.round((p.lng - lng) * 70080), Math.round((p.lat - lat) * 111195)]; return d ? JSON.stringify([d.type === 'note' ? [d.text, m(d)] : [m(d.points[0]), m(d.points.at(-1)), d.points.length], d.startUid || '', d.endUid || '', d.ownerName, Math.round(d.radiusMeters || 0)]) : 'fehlt'; }, [ORT, id]);
  const beide = async id => { let a, b; for (let i = 0; i < 40; i++) { [a, b] = [await lies(ul, id), await lies(tn, id)]; if (a === b) break; await pause(100); } return a === b ? a : `UNGLEICH ${a} | ${b}`; };
  const griffe = s => s.evaluate(() => { const r = document.getElementById('board-container').getBoundingClientRect(); return [...document.querySelectorAll('#drawing-handles .drawing-handle')].map(g => { const b = g.getBoundingClientRect(); return { rolle: g.dataset.role, x: b.x + b.width / 2, y: b.y + b.height / 2 }; }); });
  const ortVon = (s, o, n) => s.evaluate(([[lat, lng], o, n]) => { const p = geoToScreen(lat + n / 111195, lng + o / 70080), r = document.getElementById('board-container').getBoundingClientRect(); return { x: p.x + r.x, y: p.y + r.y }; }, [ORT, o, n]);
  const waehlen = async (s, o, n) => { const p = await ortVon(s, o, n); await s.mouse.click(p.x, p.y); await pause(150); return griffe(s); };
  const ziehen = async (s, von, nach, unterwegs) => { await s.mouse.move(von.x, von.y); await s.mouse.down(); await s.mouse.move(nach.x, nach.y, { steps: 8 }); const w = unterwegs && await unterwegs(); await s.mouse.up(); await pause(200); return w; };
  const zurueck = async s => { await s.keyboard.press('Control+z'); await pause(150); };
  const mitte = () => ul.evaluate(() => { const c = state.map.getCenter(); return `${c.lat.toFixed(6)}/${c.lng.toFixed(6)}`; }), karte = await mitte();
  // 1. Angeschlossene B-Leitung: Knick einfügen, Länge wächst schon beim Ziehen, Anschlüsse bleiben
  const start = { b: await beide('b_b'), c: await beide('b_c'), zone: await beide('b_zone'), pfeil: await beide('b_pfeil'), notiz: await beide('b_notiz') };
  let g = await waehlen(ul, -25, 30); erg.griffeB = g.map(x => x.rolle).join();
  const laenge = s => s.evaluate(() => hoseMeasure(shownDrawing(state.drawings.find(d => d.id === 'b_b'))).meters);
  const knick = g.find(x => x.rolle === 'bend'); erg.laengeLive = [await laenge(ul), await ziehen(ul, knick, await ortVon(ul, -7.5, 12), () => laenge(ul))]; for (let i = 0; i < 30 && await laenge(tn) !== erg.laengeLive[1]; i++) await pause(100); erg.laengeLive.push(await laenge(tn));
  erg.b = await beide('b_b'); erg.griffeKnick = (await griffe(ul)).map(x => x.rolle).join();
  if (bild) await ul.screenshot({ path: bild });
  // 2. Freies C-Ende an den Verteiler ziehen, dann wieder lösen
  g = await waehlen(ul, -30, 0); erg.griffeC = g.map(x => x.rolle).join();
  await ziehen(ul, g.filter(x => x.rolle === 'point').at(-1), await ortVon(ul, 29, -9), async () => { erg.markiert = await ul.evaluate(() => [...document.querySelectorAll('.hose-dock-target')].map(e => e.dataset.uid).join()); });
  erg.cAn = await beide('b_c'); g = await griffe(ul);
  await ziehen(ul, g.filter(x => x.rolle === 'point').at(-1), await ortVon(ul, 10, 5)); erg.cAb = await beide('b_c');
  // 3. Radius, Mittelpunkt, Pfeilspitze, ganzer Pfeil
  g = await waehlen(ul, -30, -16); erg.radiusLive = await ziehen(ul, g.find(x => x.rolle === 'edge'), await ortVon(ul, -10, -28), () => ul.evaluate(() => document.querySelector('.drawing-handle.is-active').dataset.value)); erg.zone = [await beide('b_zone')];
  g = await griffe(ul); await ziehen(ul, g.find(x => x.rolle === 'move'), await ortVon(ul, -25, -25)); erg.zone.push(await beide('b_zone'));
  g = await waehlen(ul, 15, -34); await ziehen(ul, g.filter(x => x.rolle === 'point').at(-1), await ortVon(ul, 25, -25)); erg.pfeil = [await beide('b_pfeil')];
  g = await griffe(ul); const zieher = g.find(x => x.rolle === 'move'); await ziehen(ul, zieher, { x: zieher.x + 40, y: zieher.y }); erg.pfeil.push(await beide('b_pfeil'));
  // 4. Notiz: Text ändern und verschieben
  g = await waehlen(ul, 46, 5.5); await ul.click('#btn-edit-selected-note'); erg.vorbelegt = await ul.inputValue('#inp-inline-note'); await ul.fill('#inp-inline-note', 'Neu'); await ul.click('#btn-confirm-inline-note'); await pause(200);
  g = await griffe(ul); const notizGriff = g.find(x => x.rolle === 'move'); await ziehen(ul, notizGriff, { x: notizGriff.x, y: notizGriff.y + 60 }); erg.notiz = await beide('b_notiz');
  erg.karteStill = await mitte() === karte;
  erg.debrief = await ul.evaluate(() => state.debrief.events.filter(e => e.type === 'DRAWINGS_SYNC').map(e => e.label).filter(l => /geändert/.test(l)));
  // 5. Alles einzeln zurück; ein fremd geänderter Stand bleibt stehen
  for (let i = 0; i < 9; i++) await zurueck(ul);
  erg.zurueck = [await beide('b_b') === start.b, await beide('b_c') === start.c, await beide('b_zone') === start.zone, await beide('b_pfeil') === start.pfeil, await beide('b_notiz') === start.notiz];
  // 6. Teilnehmer: fremde Zeichnung ohne Griffe, eigene mit dem Finger
  erg.fremd = (await waehlen(tn, -30, 0)).length;
  await tn.evaluate(([lat, lng]) => { const p = (o, n) => ({ lat: lat + n / 111195, lng: lng + o / 70080 }), d = { id: 'b_tn', type: 'hose_c', color: '#EF4444', ownerRole: 'student', ownerName: currentActorName(), points: [p(-10, -18), p(20, -18)] }; state.drawings.push(d); rememberStep({ kind: 'draw', id: d.id }); broadcastDrawingChange([d]); selectDrawing('b_tn'); }, ORT); await pause(300);
  const tnVorher = await beide('b_tn'), tnKarte = await tn.evaluate(() => JSON.stringify(state.map.getCenter())); g = await griffe(tn);
  const cdp = await tn.context().newCDPSession(tn), tippen = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
  const a = g.filter(x => x.rolle === 'point').at(-1), b = await ortVon(tn, 30, -10);
  await tippen('touchStart', a); for (let i = 1; i <= 8; i++) { await tippen('touchMove', { x: a.x + (b.x - a.x) * i / 8, y: a.y + (b.y - a.y) * i / 8 }); await pause(20); } await tippen('touchEnd'); await pause(300);
  erg.finger = await beide('b_tn'); erg.fingerKarte = await tn.evaluate(() => JSON.stringify(state.map.getCenter())) === tnKarte;
  if (bild) await tn.screenshot({ path: bild.replace('.png', '_tn.png') });
  await zurueck(tn); erg.fingerZurueck = await beide('b_tn') === tnVorher;
  // 7. Fremde Änderung nach der eigenen: Rückgängig lässt sie stehen
  await tn.evaluate(() => selectDrawing('b_tn')); g = await griffe(tn); await ziehen(tn, g.filter(x => x.rolle === 'point').at(-1), await ortVon(tn, 25, -20));
  await beide('b_tn'); await ul.evaluate(() => { selectDrawing('b_tn'); }); g = await griffe(ul); await ziehen(ul, g.filter(x => x.rolle === 'point')[0], await ortVon(ul, -20, -20)); const fremdStand = await beide('b_tn');
  await zurueck(tn); erg.ueberholt = await beide('b_tn') === fremdStand; erg.besitzer = JSON.parse(fremdStand)[3];
  // 8. Keine Griffe beim Zeichnen und in der Präsentation; in 3D bleiben sie (K-157)
  const anzahl = async s => (await griffe(s)).length; erg.sichtbar = [await anzahl(ul) > 0];
  await ul.evaluate(() => setActiveTool('pen')); erg.sichtbar.push(await anzahl(ul) === 0); await ul.evaluate(() => { setActiveTool('select'); selectDrawing('b_b'); });
  erg.sichtbar.push(await ul.evaluate(() => { document.body.classList.add('presentation-mode'); updateDrawingHandles(); const n = document.querySelectorAll('.drawing-handle').length; document.body.classList.remove('presentation-mode'); updateDrawingHandles(); return n === 0; }));
  await ul.evaluate(() => document.getElementById('btn-map-view-3d').click()); await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && document.querySelector('#map3d-drawings-overlay text'), null, { timeout: 60000 }).catch(() => {}); await pause(1200);
  erg.sichtbar.push(await anzahl(ul) > 0); erg.kupplungen3d = await ul.evaluate(() => document.querySelectorAll('#map3d-drawings-overlay [stroke="#94A3B8"]').length);
  if (bild) await ul.screenshot({ path: bild.replace('.png', '_3d.png') });
  await ul.context().close(); await tn.context().close();
  return erg;
}

// Verdeckte Zeichen: beim Teilnehmer erst mit dem Aufdecken vorhanden, danach wie jedes andere, auch mit Bild, Leitung, Rückgängig und in 3D.
async function verdeckteZeichen(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Verdeckt: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Sicht'), beob = await fenster('observer', '');
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await ul.evaluate(([[lat, lng], url]) => {
    state.map.setView([lat, lng], 18, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const z = (uid, symbolId, o, mehr) => ({ uid, symbolId, label: uid, note: '', lat, lng: lng + o / 70080, rotation: 0, scale: 1, hidden: false, revealMode: 'manual', ownerRole: 'trainer', ...mehr });
    state.tokens = [z('offen', 'vu', -60), z('bild', 'verletzt', 0, { hidden: true, linkedImage: { id: 'x', url, title: 'Lage' } }), z('vt', 'verteiler', 60)];
    renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
  }, [ORT, png]);
  await tn.waitForFunction(() => state.tokens.length === 2, null, { timeout: 8000 }); await tn.evaluate(o => state.map.setView(o, 18, { animate: false }), ORT);
  const da = async () => { await pause(450); return tn.evaluate(() => [...state.tokens.map(t => t.uid)].sort().join() + '/' + document.querySelectorAll('#tokens-layer .tactical-token').length); };
  erg.schritte = [await da()];
  // Knopf der Übungsleitung deckt auf, das Zeichen kommt vollständig samt Bild
  await ul.evaluate(() => selectToken('bild')); await ul.click('#btn-reveal-token-now'); erg.schritte.push(await da());
  erg.voll = await tn.evaluate(url => { const t = state.tokens.find(t => t.uid === 'bild'); return !!t && t.label === 'bild' && t.symbolId === 'verletzt' && t.linkedImage?.url === url && t.hidden === false; }, png);
  if (bild) await tn.screenshot({ path: bild });
  // Teilnehmer hat es ausgewählt, die Übungsleitung verdeckt es wieder und verschiebt es
  await tn.evaluate(() => selectToken('bild')); await ul.check('#inp-token-hidden'); erg.schritte.push(await da()); erg.auswahl = await tn.evaluate(() => state.selectedTokenId);
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'bild'); t.lat += 0.0002; finishTokenMove(t, true); }); erg.schritte.push(await da());
  // Verdecktes löschen und Löschen zurücknehmen bleibt unbemerkt
  await ul.evaluate(() => { selectToken('bild'); document.getElementById('btn-delete-token').click(); }); erg.schritte.push(await da()); await ul.evaluate(() => { document.activeElement?.blur(); undoLastStep(); }); erg.schritte.push(await da()); erg.ulHat = await ul.evaluate(() => state.tokens.find(t => t.uid === 'bild')?.hidden);
  // Leitung am Verteiler: verdecken, verschieben, aufdecken; danach sitzt das Ende in beiden Fenstern wieder am Zeichen
  await ul.evaluate(([lat, lng]) => { const d = { id: 'v_b', type: 'hose_b', points: [{ lat, lng: lng - 30 / 70080 }, { lat, lng: lng + 60 / 70080 }], endUid: 'vt', ownerRole: 'trainer', ownerName: 'Übungsleitung' }; state.drawings.push(d); redrawCanvas(); broadcastDrawingChange([d]); }, ORT);
  await tn.waitForFunction(() => state.drawings.length === 1, null, { timeout: 5000 });
  await ul.evaluate(() => selectToken('vt')); await ul.check('#inp-token-hidden'); erg.schritte.push(await da()); erg.leitungBleibt = await tn.evaluate(() => state.drawings.length === 1);
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'vt'); t.lat += 0.0003; finishTokenMove(t, true); }); await pause(400);
  const ende = s => s.evaluate(() => { const p = state.drawings[0].points.at(-1), t = state.tokens.find(t => t.uid === 'vt'); return [p.lat.toFixed(6), t ? t.lat.toFixed(6) : null].join(); });
  erg.endeVerdeckt = await ende(tn); await ul.evaluate(() => selectToken('vt')); await ul.click('#btn-reveal-token-now'); erg.schritte.push(await da()); erg.ende = [await ende(ul), await ende(tn)];
  // 3D beim Teilnehmer, Aufdecken und Verdecken; Neuladen; Beobachtungsfenster
  await tn.evaluate(() => document.getElementById('btn-map-view-3d').click()); await tn.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size >= 2, null, { timeout: 60000 }).catch(() => {});
  const marken = async () => { await pause(500); return tn.evaluate(() => state.map3dMarkers.has('bild')); }; erg.dreiD = [await marken()];
  await ul.evaluate(() => selectToken('bild')); await ul.click('#btn-reveal-token-now'); erg.dreiD.push(await marken()); await ul.check('#inp-token-hidden'); erg.dreiD.push(await marken());
  await tn.reload({ waitUntil: 'domcontentloaded' }); await tn.waitForFunction(() => networkJoined && state.tokens.length > 0, null, { timeout: 30000 }); erg.schritte.push(await da());
  erg.beob = await beob.evaluate(() => state.tokens.some(t => t.uid === 'bild'));
  for (const s of [ul, tn, beob]) await s.context().close();
  return erg;
}

// Ebenen: blenden nur im eigenen Fenster aus, Ausgeblendetes ist nicht zu treffen, Neues und Aufgedecktes erscheint von selbst wieder.
async function ebenenSchalter(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 850 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Ebenen: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Sicht', { viewport: { width: 834, height: 1100 }, hasTouch: true, isMobile: true }), beob = await fenster('observer', '');
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 18, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const o = (x, y) => ({ lat: lat + y / 111195, lng: lng + x / 70080 }), z = (uid, symbolId, x, y, mehr) => ({ uid, symbolId, label: uid, note: '', ...o(x, y), rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', revealMode: 'manual', ...mehr });
    state.tokens = [z('fz', 'hlf20', -45, 0), z('trupp', 'trupp', 0, 30), z('el', 'einsatzleiter', 30, 30), z('brand', 'vollbrand', 0, 0), z('hyd', 'ohydrant', 45, 0), z('geheim', 'vu', 45, 30, { hidden: true })];
    const l = (id, type, a, b, mehr) => ({ id, type, color: '#3B82F6', points: [o(...a), o(...b)], ownerRole: 'trainer', ownerName: 'Übungsleitung', ...mehr });
    state.drawings = [l('b', 'hose_b', [-45, -25], [45, -25]), l('pfeil', 'arrow', [-30, 45], [10, 45])];
    renderAllTokens(); redrawCanvas(); broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true));
  }, ORT);
  const waehlen = () => { const s = document.getElementById('observer-participant-select'), o = [...s.options].find(o => o.textContent.includes('Sicht')); if (o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } return !!o; };
  await beob.waitForFunction(waehlen, null, { timeout: 8000, polling: 500 });
  for (const s of [tn, beob]) { await s.waitForFunction(() => state.tokens.length === 5, null, { timeout: 8000 }); await s.evaluate(o => state.map.setView(o, 18, { animate: false }), ORT); }
  // Was zu sehen ist: Zeichen, Zeichnungen (gemalte Punkte auf der Leinwand entlang der Linie), Beschriftungen
  const sicht = s => s.evaluate(() => {
    const c = document.getElementById('drawing-canvas'), x = c.getContext('2d'), gemalt = id => { const d = state.drawings.find(d => d.id === id), [a, b] = d.points.map(p => geoToScreen(p.lat, p.lng)); return x.getImageData(a.x + (b.x - a.x) * 0.3, a.y + (b.y - a.y) * 0.3, 1, 1).data[3] > 0; };
    return [[...document.querySelectorAll('#tokens-layer .tactical-token')].map(n => n.dataset.uid).sort().join(), ['b', 'pfeil'].filter(gemalt).join(), [...document.querySelectorAll('#tokens-layer .token-label')].filter(n => n.offsetParent).length].join('|');
  });
  const auf = s => s.evaluate(() => document.getElementById('map-layers-panel').classList.contains('hidden')).then(zu => zu && s.click('#btn-map-layers')), schalte = async (s, id) => { await auf(s); await s.click(`#map-layers-list label:has([data-layer=${id}])`); await pause(120); };
  const ALLE = ['vehicles', 'units', 'hazards', 'supplies', 'hoses', 'drawings', 'labels'];
  const durchgang = async s => { const liste = [await sicht(s)]; for (const id of ALLE) { await schalte(s, id); liste.push(await sicht(s)); await schalte(s, id); } liste.push(await sicht(s)); return liste; };
  await tn.tap('#btn-map-layers'); erg.ul = await durchgang(ul); erg.tn = await durchgang(tn); erg.beob = await durchgang(beob);
  // Alles aus: Zähler am Knopf, andere Fenster unverändert, Lage unverändert, Lagebild enthält weiter alles
  for (const id of ALLE) await schalte(ul, id);
  erg.aus = [await sicht(ul), await ul.textContent('#map-layers-count'), await sicht(tn), await ul.evaluate(() => [state.tokens.length, state.drawings.length, document.getElementById('token-count-badge').textContent].join())];
  if (bild) await ul.screenshot({ path: bild });
  erg.aufnahme = await ul.evaluate(() => { const zurueck = showAllLayersForCapture(), n = document.querySelectorAll('#tokens-layer .tactical-token').length; zurueck(); return [n, document.querySelectorAll('#tokens-layer .tactical-token').length].join(); });
  // Rückfrage vor dem Leeren, Abbrechen lässt alles stehen
  await ul.evaluate(() => document.getElementById('btn-clear-all-board').click()); await pause(200); erg.rueckfrage = await ul.evaluate(() => /ausgeblendete Ebenen/.test(document.getElementById('confirm-dialog').textContent)); await ul.click('#confirm-dialog-cancel'); await pause(200); erg.nichtGeleert = await ul.evaluate(() => state.tokens.length);
  await ul.click('#btn-map-layers-all'); await pause(150); erg.wiederAlles = await sicht(ul);
  // Treffer: Auswahl wird aufgehoben, Klick und Einrasten gehen durch Ausgeblendetes hindurch
  const ort = (s, uid) => s.evaluate(uid => { const t = state.tokens.find(t => t.uid === uid), p = geoToScreen(t.lat, t.lng), r = document.getElementById('board-container').getBoundingClientRect(); return [r.x + p.x, r.y + p.y]; }, uid);
  await ul.evaluate(() => { document.getElementById('map-layers-panel').classList.add('hidden'); selectToken('fz'); }); await ul.evaluate(() => setLayerShown('vehicles', false));
  erg.auswahl = [await ul.evaluate(() => state.selectedTokenId)]; await ul.mouse.click(...await ort(ul, 'fz')); await pause(150); erg.auswahl.push(await ul.evaluate(() => state.selectedTokenId));
  erg.einrasten = await ul.evaluate(() => { const p = u => { const t = state.tokens.find(t => t.uid === u); return geoToScreen(t.lat, t.lng); }; return [hoseDockAt(p('fz'), false)?.uid || null, hoseDockAt(p('hyd'), false)?.uid || null].join(); });
  const linie = () => ul.evaluate(() => { const [a, b] = state.drawings.find(d => d.id === 'b').points.map(p => geoToScreen(p.lat, p.lng)); return drawingsAtPosition((a.x + b.x) / 2, (a.y + b.y) / 2).map(d => d.id).join(); });
  erg.leitung = [await linie()]; await ul.evaluate(() => { selectDrawing('b'); setLayerShown('hoses', false); }); erg.leitung.push(await linie(), await ul.evaluate(() => state.selectedDrawingId));
  // Neues blendet seine Ebene wieder ein: aufstellen, zeichnen, zurücknehmen
  const zu = () => ul.evaluate(() => [...hiddenLayers].sort().join()); erg.zurueck = [await zu()];
  await ul.evaluate(() => addTokenToBoard('mtw', 300, 500)); erg.zurueck.push(await zu());
  await ul.evaluate(() => { setLayerShown('vehicles', false); undoLastStep(); }); erg.zurueck.push(await zu());
  await ul.evaluate(() => setActiveTool('hose_c')); const [hx, hy] = await ort(ul, 'trupp'); await ul.mouse.move(hx - 120, hy + 230); await ul.mouse.down(); await ul.mouse.move(hx - 20, hy + 230, { steps: 6 }); await ul.mouse.up(); await pause(150); erg.zurueck.push(await zu()); await ul.evaluate(() => setActiveTool('select'));
  // Aufdecken: bei Teilnehmenden und Übungsleitung erscheint die Ebene; fremdes Verschieben ändert nichts
  await tn.evaluate(() => { setLayerShown('hazards', false); setLayerShown('units', false); }); await ul.evaluate(() => { setLayerShown('hazards', false); const t = state.tokens.find(t => t.uid === 'trupp'); t.lng += 0.00005; finishTokenMove(t, true); }); await pause(400);
  erg.aufdecken = [await tn.evaluate(() => [...hiddenLayers].sort().join())]; await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'geheim'); t.hidden = false; broadcastTokenChange(t, ['hidden'], { manualReveal: true, revealed: [{ uid: 'geheim', label: 'geheim' }] }); }); await pause(500);
  erg.aufdecken.push(await tn.evaluate(() => [...hiddenLayers].sort().join()), await zu(), await tn.evaluate(() => !!document.querySelector('#tokens-layer [data-uid=geheim]')));
  // Annäherung wirkt auch, wenn die Einheit in keinem Fenster zu sehen ist
  await ul.evaluate(() => { const b = state.tokens.find(t => t.uid === 'geheim'); b.hidden = true; b.revealMode = 'auto'; broadcastTokenChange(b, ['hidden', 'revealMode']); setLayerShown('units', false); }); await pause(300);
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'trupp'), b = state.tokens.find(t => t.uid === 'geheim'); t.lat = b.lat; t.lng = b.lng - 0.00005; finishTokenMove(t, true); }); await pause(500); erg.annaeherung = await tn.evaluate(() => state.tokens.some(t => t.uid === 'geheim'));
  // Neues von anderen in ausgeblendeten Ebenen: Punkt am Knopf und an der Ebene, Filter bleibt; Verschieben und Eigenes zählen nicht
  const punkt = s => s.evaluate(() => [getComputedStyle(document.getElementById('btn-map-layers'), '::after').animationName === 'layers-news', [...document.querySelectorAll('#map-layers-list .layers-news input')].map(i => i.dataset.layer).join('+'), [...hiddenLayers].sort().join('+')].join('/'));
  const schlauch = id => ul.evaluate(id => { const d = { ...JSON.parse(JSON.stringify(state.drawings.find(d => d.id === 'b'))), id }; d.points.forEach(p => { p.lat += 0.0001; }); state.drawings.push(d); redrawCanvas(); broadcastDrawingChange([d]); }, id);
  for (const s of [tn, beob]) await s.evaluate(() => { hiddenLayers.clear(); hiddenLayers.add('hoses'); hiddenLayers.add('vehicles'); updateLayers(); });
  await ul.evaluate(() => { const t = state.tokens.find(t => t.uid === 'fz'), d = state.drawings.find(d => d.id === 'b'); t.lat += 0.00002; finishTokenMove(t, true); d.points[0].lat += 0.00002; broadcastDrawingChange([d]); addTokenToBoard('trupp', 300, 300); }); await pause(400); erg.neues = [await punkt(tn)];
  await schlauch('neu1'); await pause(900); erg.neues.push(await punkt(tn), await punkt(beob), await punkt(ul)); if (bild) await tn.screenshot({ path: bild.replace('.png', '_tn.png') });
  await ul.evaluate(() => { state.drawings = state.drawings.filter(d => d.id !== 'neu1'); broadcastDrawingRemoval(['neu1']); }); await pause(400); erg.neues.push(await punkt(tn));
  await schlauch('neu2'); await ul.evaluate(() => addTokenToBoard('mtw', 340, 340)); await pause(400); erg.neues.push(await punkt(tn));
  await tn.evaluate(() => setLayerShown('hoses', true)); erg.neues.push(await punkt(tn)); await tn.evaluate(() => { document.getElementById('btn-map-layers-all').click(); setLayerShown('hoses', false); }); erg.neues.push(await punkt(tn));
  await tn.evaluate(() => { hiddenLayers.clear(); updateLayers(); });
  await ul.evaluate(() => { const neu = state.tokens.filter(t => t.uid.startsWith('tok_')).map(t => t.uid); state.tokens = state.tokens.filter(t => !neu.includes(t.uid)); state.drawings = state.drawings.filter(d => d.id !== 'neu2'); broadcastTokenRemoval(neu); broadcastDrawingRemoval(['neu2']); renderAllTokens(); redrawCanvas(); });
  // 3D, Präsentation, topografische Karte, schmale Ansicht: Knopf frei erreichbar
  await ul.evaluate(() => { hiddenLayers.clear(); updateLayers(); document.getElementById('btn-map-view-3d').click(); }); await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.size >= 6 && document.querySelectorAll('#map3d-drawings g').length >= 3, null, { timeout: 60000 }).catch(() => {});
  const drei = () => ul.evaluate(() => [[...state.map3dMarkers.keys()].sort().join(), document.querySelectorAll('#map3d-drawings g').length, [...document.querySelectorAll('#map-3d .token-label')].filter(n => n.getClientRects().length).length].join('|'));
  erg.drei = [await drei()]; for (const id of ['vehicles', 'hoses', 'labels']) { await schalte(ul, id); await pause(150); erg.drei.push(await drei()); } await ul.click('#btn-map-layers-all'); await ul.click('#btn-map-view-2d'); await pause(300);
  const frei = s => s.evaluate(() => { const b = document.getElementById('btn-map-layers'), r = b.getBoundingClientRect(), h = document.getElementById('dispatch-hud-banner').getBoundingClientRect(), k = document.getElementById('map-3d-controls').firstElementChild.getBoundingClientRect(), ueber = (a, c) => c.width > 0 && a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom; return r.width > 0 && !ueber(r, h) && !ueber(r, k) && !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#btn-map-layers'); });
  await ul.evaluate(() => { state.dispatch = { ...state.dispatch, keyword: 'Wohnungsbrand mit Menschenrettung', address: 'Lange Beispielstraße 119, 34117 Musterstadt-Mitte', isRealAlarm: true }; updateDispatchHudBanner(); setLayerShown('labels', false); });
  erg.frei = []; for (const width of [420, 820, 1024, 1280, 1829]) { await ul.setViewportSize({ width, height: 900 }); await pause(250); erg.frei.push(await frei(ul)); }
  await ul.evaluate(() => document.body.classList.add('presentation-mode')); await pause(200); erg.frei.push(await frei(ul)); await ul.evaluate(() => { document.body.classList.remove('presentation-mode'); const s = document.getElementById('map-layer-select'); s.value = 'topo'; s.dispatchEvent(new Event('change')); }); await pause(400); erg.frei.push(await frei(ul), await frei(beob), await frei(tn));
  await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.tokens.length > 0, null, { timeout: 30000 }); erg.neuGeladen = await ul.evaluate(() => hiddenLayers.size);
  for (const s of [ul, tn, beob]) await s.context().close();
  return erg;
}

// Neustart des Servers mitten in der Übung (eigener Server): Beide Fenster machen ohne Zutun weiter, die Startseite bietet die Übung an.
async function serverNeustart(browser, fehlerImBrowser, bild) {
  let srv = await serverStarten(); const erg = {}, { tmp, port, basis } = srv;
  try {
    const ul = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage(), tn = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
    for (const s of [ul, tn]) s.on('pageerror', e => fehlerImBrowser.push(`Neustart: ${e.message}`));
    await ul.goto(basis + '/start.html'); erg.leer = await ul.locator('#resume').isHidden();
    await ul.click('text=Netzwerkübung starten'); await ul.click('text=Übungsleitung öffnen');
    const bereit = s => s.waitForFunction(() => typeof networkJoined !== 'undefined' && networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    await bereit(ul); const code = new URL(ul.url()).searchParams.get('session');
    await tn.goto(`${basis}/index.html?sync=network&role=student&session=${code}&username=Dauer`, { waitUntil: 'domcontentloaded' }); await bereit(tn);
    await ul.evaluate(() => {
      state.dispatch = canonicalDispatch({ ...state.dispatch, keyword: 'B3 Dauerbrand', address: 'Prüfweg 3' });
      state.tokens = [['d_a', false], ['d_b', true]].map(([uid, hidden], i) => ({ uid, symbolId: 'vu', label: uid, lat: 52.376 + i / 5000, lng: 9.732, rotation: 0, scale: 1, hidden, ownerRole: 'trainer' })); renderAllTokens();
      window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'B3 Dauerbrand', address: 'Prüfweg 3' } }, 'Übungsleitung');
      broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true));
    });
    await tn.waitForFunction(() => state.tokens.length === 1, null, { timeout: 8000 });
    const aufstellen = uid => tn.evaluate(uid => { const token = { uid, symbolId: 'trupp', label: uid, lat: 52.3765, lng: 9.7325, rotation: 0, scale: 1, hidden: false, ownerRole: 'student', ownerName: 'Dauer', source: 'palette' }; state.tokens.push(token); renderAllTokens(); broadcastLiveSync('TOKEN_ADDED', { token }); }, uid);
    await aufstellen('d_vorher'); await ul.waitForFunction(() => state.tokens.some(t => t.uid === 'd_vorher'), null, { timeout: 8000 }); await pause(700);
    const ende = new Promise(ok => srv.proc.once('exit', ok)); srv.proc.kill('SIGKILL'); await ende;
    await Promise.all([ul, tn].map(s => s.waitForFunction(() => !networkJoined, null, { timeout: 8000 })));
    await aufstellen('d_waehrend'); await pause(500);
    srv = await prozessStarten(tmp, port);
    await Promise.all([bereit(ul), bereit(tn)]); await ul.waitForFunction(() => state.tokens.some(t => t.uid === 'd_waehrend'), null, { timeout: 15000 }).catch(() => {}); await pause(800);
    const lage = s => s.evaluate(() => state.tokens.map(t => t.uid).sort().join());
    erg.lage = [await lage(ul), await lage(tn)];
    const debriefing = () => ul.evaluate(() => ['d_vorher', 'd_waehrend'].map(uid => state.debrief.events.filter(e => e.type === 'TOKEN_ADDED' && JSON.stringify(e).includes(uid)).length).join());
    erg.debriefing = await debriefing();
    // Zurück zur Startseite und von dort fortsetzen
    // Daneben eine leere (nicht anbieten) und eine ältere Übung (eingeklappt)
    const leere = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json();
    await ul.route('**/api/sessions/AELTER', r => r.fulfill({ json: { sessionCode: 'AELTER', empty: false, keyword: 'B1 Alt', changedAt: Date.now() - 3600000, trainerConnected: false } }));
    await ul.evaluate(([c, t]) => { localStorage.setItem('ffw_trainer_token_v1_' + c, t); localStorage.setItem('ffw_trainer_token_v1_AELTER', 'x'); }, [leere.sessionCode, leere.trainerToken]);
    await ul.goto(basis + '/start.html'); const knopf = ul.locator('#resume > button'); await knopf.waitFor(); erg.knopf = await knopf.innerText();
    erg.liste = [await ul.locator('#resume button').count(), await ul.locator('#resume details button').isVisible(), await ul.locator('#resume summary').innerText()];
    await ul.click('#resume summary'); erg.liste.push(await ul.locator('#resume details button').innerText());
    await ul.evaluate(c => { localStorage.removeItem('ffw_trainer_token_v1_' + c); localStorage.removeItem('ffw_trainer_token_v1_AELTER'); }, leere.sessionCode);
    if (bild) await ul.screenshot({ path: bild });
    await tn.goto(basis + '/start.html'); await pause(500); erg.fremd = await tn.locator('#resume').isHidden();
    await knopf.click(); await bereit(ul); await pause(800);
    erg.fortgesetzt = await lage(ul); erg.debriefing2 = await debriefing(); erg.stichwort = await ul.evaluate(() => state.dispatch.keyword);
    // Übung ist nicht mehr da: verständliche Meldung, die Startseite vergisst sie
    const weg = new Promise(ok => srv.proc.once('exit', ok)); srv.proc.kill('SIGKILL'); await weg; fs.rmSync(path.join(tmp, 'data', 'sessions', code), { recursive: true }); srv = await prozessStarten(tmp, port);
    await ul.waitForFunction(() => /24 Stunden/.test(document.body.innerText), null, { timeout: 15000 }).then(() => { erg.meldung = true; }, () => { erg.meldung = false; });
    await ul.goto(basis + '/start.html'); await pause(500); erg.vergessen = await ul.locator('#resume').isHidden() && await ul.evaluate(c => localStorage.getItem('ffw_trainer_token_v1_' + c) === null, code);
    await ul.context().close(); await tn.context().close();
    return { ...erg, code };
  } finally { srv.proc.kill('SIGKILL'); await pause(200); fs.rmSync(tmp, { recursive: true, force: true }); }
}

// Rückgängig: letzter eigener Schritt an Zeichen und Zeichnungen.
async function rueckgaengig(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 800 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Rückgängig: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Zurueck', { hasTouch: true });
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 20, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const z = (uid, symbolId, n, o, mehr) => ({ uid, symbolId, label: uid, note: 'Notiz', lat: lat + n / 111195, lng: lng + o / 70080, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', ...mehr });
    state.tokens = [z('r_dlk', 'dlk', 12, 0), z('r_hlf', 'hlf20', -12, 0)]; renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
    window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Zurück', address: '' } }, 'Übungsleitung');
  }, ORT);
  await tn.waitForFunction(() => state.tokens.length === 2, null, { timeout: 8000 }); await tn.evaluate(o => state.map.setView(o, 20, { animate: false }), ORT);
  // Kurzfassung der Lage: Zeichen mit Ort (cm), Drehung, Notiz sowie Zeichnungen mit angeschlossenem Zeichen
  const lage = s => s.evaluate(([lat, lng]) => [...state.tokens.map(t => [t.label, Math.round((t.lat - lat) * 111195e2), Math.round((t.lng - lng) * 70080e2), t.rotation, t.note, t.ladderAngle ?? '-'].join('/')), ...state.drawings.map(d => [d.type, d.startUid || '-', d.ownerName || '-', d.points?.length].join('/'))].sort().join(' '), ORT);
  const beide = async () => { let a, b; for (let i = 0; i < 40; i++) { [a, b] = [await lage(ul), await lage(tn)]; if (a === b) break; await pause(100); } await pause(150); [a, b] = [await lage(ul), await lage(tn)]; return a === b ? a : `UNGLEICH ${a} | ${b}`; };
  const meldung = s => s.evaluate(() => [...document.getElementById('toast-container').children].at(-1)?.textContent.trim() || '');
  const mitte = (s, uid) => s.evaluate(uid => { const t = state.tokens.find(t => t.uid === uid), p = geoToScreen(t.lat, t.lng), r = document.getElementById('board-container').getBoundingClientRect(); return [p.x + r.x, p.y + r.y]; }, uid);
  const ziehen = async (s, von, dx, dy) => { await s.mouse.move(...von); await s.mouse.down(); await s.mouse.move(von[0] + dx, von[1] + dy, { steps: 5 }); await s.mouse.up(); await pause(120); };
  const zurueck = async s => { await s.keyboard.press('Control+z'); return meldung(s); };
  // Kette: aufstellen, verschieben, drehen (Knopf, Regler), zeichnen, löschen – und alles einzeln zurück
  const kette = [await beide()]; const neu = await ul.evaluate(() => { const r = document.getElementById('board-container').getBoundingClientRect(); addTokenToBoard('trupp', r.width / 2 + 90, r.height / 2); return state.tokens.at(-1).uid; }); kette.push(await beide());
  await ziehen(ul, await mitte(ul, 'r_hlf'), 60, 25); kette.push(await beide());
  await ul.evaluate(() => { selectToken('r_hlf'); document.getElementById('btn-rot-right').click(); }); kette.push(await beide());
  await ul.evaluate(() => { const e = document.getElementById('inp-token-rotation'); e.focus(); for (const w of [60, 90, 120]) { e.value = w; e.dispatchEvent(new Event('input', { bubbles: true })); } }); kette.push(await beide());
  await ul.evaluate(() => setActiveTool('hose_b')); const hlf = await mitte(ul, 'r_hlf'); await ziehen(ul, hlf, 150, -90); await ul.evaluate(() => setActiveTool('select')); kette.push(await beide());
  await ul.evaluate(() => { selectToken('r_hlf'); document.getElementById('btn-delete-token').click(); }); kette.push(await beide());
  erg.verschieden = new Set(kette).size === kette.length; erg.angeschlossen = kette[5].includes('hose_b/r_hlf');
  erg.zurueck = []; erg.meldungen = []; for (let i = kette.length - 2; i >= 0; i--) { erg.meldungen.push(await zurueck(ul)); const jetzt = await beide(); erg.zurueck.push(jetzt === kette[i] ? true : [i, jetzt, kette[i]]); }
  erg.leer = await zurueck(ul);
  // Teilnehmer tippt auf den Knopf: eigenes Zeichen löschen und zurückholen, danach bleibt es seines
  await tn.evaluate(() => { const r = document.getElementById('board-container').getBoundingClientRect(); addTokenToBoard('trupp', r.width / 2 + 90, r.height / 2, { label: 'tn_trupp', note: 'eigen' }); }); const mitTrupp = await beide();
  await tn.evaluate(() => { selectToken(state.tokens.find(t => t.label === 'tn_trupp').uid); document.getElementById('btn-delete-token').click(); }); const ohne = await beide(); await tn.locator('#phone-stack [data-act="undo"]').tap();
  erg.tn = [ohne !== mitTrupp, await beide() === mitTrupp, await tn.evaluate(() => canOperateToken(state.tokens.find(t => t.label === 'tn_trupp')))]; if (bild) await tn.screenshot({ path: `${bild}/rtn.png` });
  // Inzwischen von jemand anderem bewegt: bleibt stehen
  const trupp = await tn.evaluate(() => state.tokens.find(t => t.label === 'tn_trupp').uid); await ziehen(tn, await mitte(tn, trupp), 40, 0); await beide(); await ziehen(ul, await mitte(ul, trupp), 0, 50); const fremd = await beide(); await tn.locator('#phone-stack [data-act="undo"]').tap(); erg.fremd = [await beide() === fremd, await meldung(tn)];
  // Nach einem Timerstart und einer Störung lässt sich der letzte Schritt weiter zurücknehmen
  await ziehen(tn, await mitte(tn, trupp), 30, 10); await ul.evaluate(() => { startScenarioTimer(); }); await pause(400); await tn.evaluate(() => networkSocket.close()); await tn.waitForFunction(() => !networkJoined); await tn.waitForFunction(() => networkJoined, null, { timeout: 15000 }); await pause(600); await tn.locator('#phone-stack [data-act="undo"]').tap(); erg.stoerung = await beide() === fremd;
  // Ausgefahrener Leiterpark: erst einfahren, der Schritt bleibt gemerkt
  const vorDlk = await beide(); await ziehen(ul, await mitte(ul, 'r_dlk'), -50, 0); await ul.evaluate(() => { selectToken('r_dlk'); document.getElementById('btn-ladder-toggle').click(); }); const aus = await beide(); const hinweis = await zurueck(ul), eingefahren = await beide() !== aus && await beide() !== vorDlk;
  await zurueck(ul); erg.leiter = [eingefahren, /^Leiterbewegung von/.test(hinweis), await beide() === vorDlk];
  // Alle Zeichnungen löschen und zurückholen; danach lässt sich auch das Zeichnen selbst zurücknehmen
  const zeichne = async (s, art, dy) => { await s.evaluate(a => setActiveTool(a), art); const b = await s.locator('#board-container').boundingBox(); await ziehen(s, [b.x + 120, b.y + dy], 90, 20); await s.evaluate(() => setActiveTool('select')); };
  const ohneStriche = await beide(); await zeichne(ul, 'arrow', 300); const einStrich = await beide(); await zeichne(ul, 'pen', 380); await zeichne(tn, 'arrow', 420); const drei = await beide();
  await ul.evaluate(() => document.getElementById('btn-clear-draw').click()); await ul.click('#confirm-dialog-ok'); const weg = await beide(); await zurueck(ul); const wieder = await beide(); await zurueck(ul); const ohneStift = await beide(); await zurueck(ul); const nurTn = await beide();
  erg.striche = [weg === ohneStriche, wieder === drei, !ohneStift.includes('pen/') && ohneStift.includes('arrow/-/Zurueck'), (nurTn.match(/arrow/g) || []).length === 1 && nurTn.includes('arrow/-/Zurueck'), einStrich !== ohneStriche];
  // Textfeld behält sein eigenes Rückgängig, offener Dialog sperrt
  await ul.evaluate(() => { selectToken('r_hlf'); document.getElementById('btn-rot-right').click(); document.getElementById('inp-token-label').focus(); }); const gedreht = await beide(); await ul.keyboard.press('Control+z'); erg.textfeld = await beide() === gedreht;
  // 3D: verschieben und mit dem Knopf zurück
  await ul.evaluate(() => { document.activeElement.blur(); document.getElementById('btn-map-view-3d').click(); }); await ul.waitForFunction(() => state.view3dActive && state.map3d?.isStyleLoaded() && state.map3dMarkers.has('r_hlf'), null, { timeout: 30000 }).catch(() => {}); await pause(600); const vor3d = await beide();
  const p3 = await ul.evaluate(() => { const r = document.querySelector('#map-3d [data-uid=r_hlf] .token-grip polygon').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await ziehen(ul, p3, 50, 30); const nach3d = await beide(); if (bild) await ul.screenshot({ path: `${bild}/r3d.png` });
  await ul.click('#btn-undo-draw'); erg.dreiD = [nach3d !== vor3d, await beide() === vor3d, await ul.evaluate(() => { const p = state.map3dMarkers.get('r_hlf').getLngLat(), t = state.tokens.find(t => t.uid === 'r_hlf'); return Math.abs(p.lat - t.lat) + Math.abs(p.lng - t.lng) < 1e-9; }), await ul.locator('#btn-clear-draw').isEnabled()];
  await pause(1300); erg.verlauf = await ul.evaluate(() => state.debrief.events.map(e => e.label));
  // Neue Lage: nichts mehr zurückzunehmen
  // auch dann nicht, wenn die Lage ersetzt wurde, während der Teilnehmer keine Verbindung hatte
  await tn.evaluate(() => { selectToken(state.tokens.find(t => t.label === 'tn_trupp').uid); document.getElementById('btn-delete-token').click(); }); await beide(); await tn.evaluate(() => networkSocket.close());
  await ul.evaluate(() => { document.getElementById('btn-map-view-2d').click(); endMissionAndReturnHome(); }); await tn.waitForFunction(() => !networkJoined, null, { timeout: 5000 }).catch(() => {}); await tn.waitForFunction(() => networkJoined, null, { timeout: 15000 }); erg.neueLage = [await beide(), await zurueck(ul), await beide()]; await tn.locator('#phone-stack [data-act="undo"]').tap(); await pause(200); erg.neueLage.push(await meldung(tn), await beide());
  for (const s of [ul, tn]) await s.context().close();
  return erg;
}

// Beschriftungen weichen einander aus. Gemessen wird an den Kanten im Browser, nicht an der Rechnung der Anwendung.
async function beschriftungen(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ORT = [50.9255, 6.9455];
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1280, height: 850 }, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Beschriftungen: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', ''), tn = await fenster('student', '&username=Dicht', { viewport: { width: 834, height: 1100 }, hasTouch: true, isMobile: true });
  // Überdeckungen sichtbarer Beschriftungen untereinander und mit fremden, ungedrehten Symbolen; dazu Anzahl und Plätze
  const messe = seite => seite.evaluate(() => {
    const marken = [...document.querySelectorAll('#tokens-layer .token-texts')].filter(t => getComputedStyle(t).visibility !== 'hidden' && t.offsetHeight).map(t => {
      const teile = [...t.children].filter(k => getComputedStyle(k).visibility !== 'hidden').map(k => k.getBoundingClientRect());
      return { uid: t.parentElement.dataset.uid, l: Math.min(...teile.map(r => r.left)), r: Math.max(...teile.map(r => r.right)), o: Math.min(...teile.map(r => r.top)), u: Math.max(...teile.map(r => r.bottom)) };
    });
    const platte = document.getElementById('drawing-canvas').getBoundingClientRect(), fest = drawingLabelRects.map(d => { const o = L.DomUtil.getPosition(document.getElementById('drawing-canvas')); return { l: d.x - o.x + platte.left, r: d.x - o.x + d.width + platte.left, o: d.y - o.y + platte.top, u: d.y - o.y + d.height + platte.top }; });
    const symbole = [...document.querySelectorAll('#tokens-layer .tactical-token')].filter(e => !Number(e.dataset.rotation) && !e.classList.contains('as-outline')).map(e => { const r = e.querySelector('.token-box').getBoundingClientRect(); return { uid: e.dataset.uid, l: r.left + 5, r: r.right - 5, o: r.top + 5, u: r.bottom - 5 }; });
    // Knöpfe „Erkundungsbild öffnen“ gelten wie feste Beschriftungen
    document.querySelectorAll('#tokens-layer .exploration-image-badge').forEach(k => { const r = k.getBoundingClientRect(); fest.push({ l: r.left, r: r.right, o: r.top, u: r.bottom }); });
    const trifft = (a, b) => a.l < b.r - .5 && b.l < a.r - .5 && a.o < b.u - .5 && b.o < a.u - .5;
    let paare = 0, zeichnung = 0, aufSymbol = 0;
    marken.forEach((a, i) => { marken.slice(i + 1).forEach(b => { if (trifft(a, b)) paare++; }); fest.forEach(b => { if (trifft(a, b)) zeichnung++; }); symbole.forEach(b => { if (a.uid !== b.uid && trifft(a, b)) aufSymbol++; }); });
    return { sichtbar: marken.length, paare, zeichnung, aufSymbol, wer: marken.map(m => m.uid).sort().join(), platz: marken.map(m => `${m.uid}:${Math.round(m.l)},${Math.round(m.o)}`).sort().join(' ') };
  });
  const kurz = m => [m.sichtbar, m.paare, m.zeichnung, m.aufSymbol].join('/');
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 18, { animate: false }); state.homeStation = { ...state.homeStation, lat: 50.92, lng: 6.94 };
    const o = (x, y) => ({ lat: lat + y / 111195, lng: lng + x / 70080 }), art = ['hlf20', 'trupp', 'vollbrand', 'ohydrant', 'dlk', 'einsatzleiter', 'vermisst', 'tlf3000'];
    state.tokens = Array.from({ length: 40 }, (_, i) => ({ uid: `z${String(i).padStart(2, '0')}`, symbolId: art[i % 8], label: `Zeichen ${i}`, note: i % 5 ? '' : 'Innenangriff 1. OG', ...o((i % 8) * 20 - 70, Math.floor(i / 8) * 18 - 36), rotation: i % 8 === 0 ? i * 9 : 0, scale: 1, hidden: false, ownerRole: 'student', revealMode: 'manual', ...(i % 8 === 2 ? { linkedImage: { url: '/media/probe.jpg', title: 'Probe' } } : {}) }));
    const l = (id, type, a, b) => ({ id, type, color: '#3B82F6', points: [o(...a), o(...b)], ownerRole: 'trainer', ownerName: 'Übungsleitung' });
    state.drawings = [l('s1', 'hose_b', [-60, 45], [60, 45]), l('s2', 'hose_c', [-60, 46], [60, 46]), { id: 'n1', type: 'note', color: '#F59E0B', ...o(0, -62), text: 'Sammelstelle', ownerRole: 'trainer', ownerName: 'Übungsleitung' }];
    renderAllTokens(); redrawCanvas(); broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true));
  }, ORT);
  await tn.waitForFunction(() => state.tokens.length === 40);
  await tn.evaluate(([lat, lng]) => state.map.setView([lat, lng], 18, { animate: false }), ORT);
  await ul.waitForTimeout(600);
  if (bild) await ul.screenshot({ path: `${bild}/beschriftung.png` });
  const dicht = await messe(ul);
  erg.dicht = kurz(dicht); erg.tn = kurz(await messe(tn));
  // Einzelnes Zeichen, dessen Beschriftung wegen eines Nachbarn nach oben oder rechts ausweicht: Der Knopf für das Erkundungsbild bleibt frei
  erg.bildknopf = await ul.evaluate(async () => {
    const vorher = state.tokens, mitte = state.map.getCenter(), bei = (y, uid, symbolId, mehr) => ({ uid, symbolId, label: 'Brandwohnung 1. OG', note: '', lat: mitte.lat + y / 111195, lng: mitte.lng, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer', revealMode: 'manual', ...mehr });
    state.tokens = [bei(0, 'bild', 'vollbrand', { linkedImage: { url: '/media/probe.jpg', title: 'Probe' } }), bei(-15, 'nachbar', 'trupp')]; renderAllTokens(); await new Promise(r => setTimeout(r, 300));
    const n = document.querySelector('#tokens-layer [data-uid="bild"]'), k = n.querySelector('.exploration-image-badge')?.getBoundingClientRect(), t = n.querySelector('.token-texts'), r = t.getBoundingClientRect();
    const erg = !k ? 'kein Knopf' : [!!t.style.translate, !t.classList.contains('is-away'), !(k.left < r.right && r.left < k.right && k.top < r.bottom && r.top < k.bottom)].join();
    state.tokens = vorher; renderAllTokens(); await new Promise(r => setTimeout(r, 300)); return erg;
  });
  // Vergleich: ohne Ausweichen
  erg.vorher = await ul.evaluate(() => { const alle = [...document.querySelectorAll('#tokens-layer .token-texts')], r = alle.map(t => { t.style.translate = ''; t.classList.remove('is-away', 'note-away'); return t.getBoundingClientRect(); }); let n = 0; r.forEach((a, i) => r.slice(i + 1).forEach(b => { if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) n++; })); return n; });
  erg.dauer = await ul.evaluate(() => { const zeiten = Array.from({ length: 15 }, () => { renderAllTokens(); const t = performance.now(); placeTokenLabels(); return performance.now() - t; }).sort((a, b) => a - b); return Math.round(zeiten[7] * 10) / 10; });
  // Zurückgetretenes erscheint beim Auswählen und beim Heranzoomen
  const weg = await ul.evaluate(() => state.tokens.map(t => t.uid).find(uid => document.querySelector(`#tokens-layer [data-uid="${uid}"] .is-away`)));
  await ul.evaluate(uid => selectToken(uid), weg); await ul.waitForTimeout(250);
  const gewaehlt = await messe(ul);
  erg.auswahl = [!!weg, !dicht.wer.includes(weg), gewaehlt.wer.includes(weg), gewaehlt.paare];
  await ul.evaluate(() => { selectToken(null); state.map.setZoom(20, { animate: false }); }); await ul.waitForTimeout(500);
  const nah = await messe(ul); erg.nah = kurz(nah);
  if (bild) await ul.screenshot({ path: `${bild}/beschriftung_nah.png` });
  await ul.evaluate(() => state.map.setZoom(18, { animate: false })); await ul.waitForTimeout(500);
  erg.wiederGleich = (await messe(ul)).platz === dicht.platz;
  // Verschieben der Karte ändert nichts an den Plätzen
  const plaetze = seite => seite.evaluate(() => [...document.querySelectorAll('#tokens-layer .token-texts')].map(t => `${t.style.translate}|${t.className}`).join());
  const vorSchub = await plaetze(ul); await ul.evaluate(() => state.map.panBy([37, 23], { animate: false })); await ul.waitForTimeout(400);
  erg.schub = await plaetze(ul) === vorSchub; await ul.evaluate(() => state.map.panBy([-37, -23], { animate: false })); await ul.waitForTimeout(300);
  // Beim Ziehen springt keine andere Beschriftung, auch wenn eine Zeichenliste eintrifft; danach ist wieder alles frei
  const andere = () => ul.evaluate(() => [...document.querySelectorAll('#tokens-layer .tactical-token')].filter(e => e.dataset.uid !== 'z01').map(e => { const t = e.querySelector('.token-texts'), r = t.getBoundingClientRect(); return `${e.dataset.uid}:${t.classList.contains('is-away') ? '-' : `${Math.round(r.left)},${Math.round(r.top)}`}`; }).sort().join(' '));
  const griff = await ul.evaluate(() => { const r = document.querySelector('#tokens-layer [data-uid="z01"] .token-box').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await ul.mouse.move(...griff); await ul.mouse.down(); await ul.waitForTimeout(250); const vorZug = await andere();
  await ul.mouse.move(griff[0] + 60, griff[1] + 45, { steps: 8 }); await ul.waitForTimeout(250); const imZug = await andere();
  await ul.evaluate(() => renderAllTokens()); await ul.waitForTimeout(250); const nachListe = await andere();
  await ul.mouse.up(); await ul.mouse.move(600, 740); await ul.waitForTimeout(500);
  erg.ziehen = [vorZug === imZug, imZug === nachListe, kurz(await messe(ul)).split('/').slice(1).join('/')];
  await tn.waitForTimeout(400); erg.tnDanach = kurz(await messe(tn)).split('/').slice(1).join('/');
  // „gesetzt von …“ tritt zurück, erscheint an der ausgewählten Zeichnung aber wieder; die zweite Länge an derselben Stelle ebenso
  erg.vermerk = await ul.evaluate(() => { selectToken(null); const lies = () => creatorTags.map(t => `${t.id}${t.shown ? '+' : '-'}`).join(' '); redrawCanvas(); const ohne = lies(); state.selectedDrawingId = 's2'; redrawCanvas(); const mit = lies(); state.selectedDrawingId = null; redrawCanvas(); return [ohne, mit, drawingLabelRects.length]; });
  // Lagebild: alles sichtbar und unter dem Symbol, danach wie zuvor
  await ul.waitForTimeout(300); const vorBild = (await messe(ul)).platz;
  erg.lagebild = await ul.evaluate(async () => { const echt = window.html2canvas; let n = null;
    window.html2canvas = (ziel, wahl) => echt(ziel, { ...wahl, onclone: doc => { wahl.onclone(doc); const t = [...doc.querySelectorAll('#tokens-layer .token-texts')]; n = [t.length, t.filter(x => x.style.translate || doc.defaultView.getComputedStyle(x).visibility === 'hidden').length]; } });
    try { await window.Debriefing.renderBoardImage({ scale: 1 }); } finally { window.html2canvas = echt; } return n; });
  await ul.waitForTimeout(400); erg.nachBild = (await messe(ul)).platz === vorBild;
  // 3D unverändert unter dem Symbol, zurück in 2D wieder frei
  await ul.evaluate(() => document.getElementById('btn-map-view-3d').click()); await ul.waitForTimeout(1500);
  erg.drei = await ul.evaluate(() => [...document.querySelectorAll('#map-3d .token-texts')].filter(t => t.style.translate || t.classList.contains('is-away')).length);
  await ul.evaluate(() => document.getElementById('btn-map-view-2d').click()); await ul.waitForTimeout(700); erg.zurueck2d = kurz(await messe(ul)).split('/').slice(1).join('/');
  // Antippen am Tablet: Eine zurückgetretene Beschriftung erscheint
  const tnWeg = await tn.evaluate(() => { const e = [...document.querySelectorAll('#tokens-layer .tactical-token')].find(n => { const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return n.querySelector('.is-away') && document.elementFromPoint(x, y)?.closest('.tactical-token') === n; }); if (!e) return null; const r = e.getBoundingClientRect(); return [e.dataset.uid, r.left + r.width / 2, r.top + r.height / 2]; });
  if (tnWeg) { await tn.touchscreen.tap(tnWeg[1], tnWeg[2]); await tn.waitForTimeout(500); erg.tippen = (await messe(tn)).wer.includes(tnWeg[0]); }
  await Promise.all([ul, tn].map(s => s.context().close()));
  return erg;
}

// Zeichnen und Messen direkt in der gedrehten 3D-Karte, mit Maus (Übungsleitung) und Finger (Teilnehmer).
async function zeichnen3d(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ort = [50.93585, 6.9479];
  const fenster = async (rolle, optionen) => {
    const context = await browser.newContext(optionen); await context.addInitScript(([k, v, r]) => { if (r === 'trainer') localStorage.setItem(k, v); }, [`ffw_trainer_token_v1_${sessionCode}`, trainerToken, rolle]);
    const seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`Zeichnen 3D ${rolle}: ${e.message}`));
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}&username=Zeichnerin`, { waitUntil: 'domcontentloaded' }); await seite.waitForFunction(() => networkJoined && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 }); return seite;
  };
  const ul = await fenster('trainer', { viewport: { width: 1280, height: 800 } });
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 20, { animate: false }); const an = (nord, ost) => ({ lat: lat + nord / 111320, lng: lng + ost / 70150 });
    for (const [uid, symbolId, ...wo] of [['z_hlf', 'hlf20', 0, 0], ['z_uh', 'uhydrant', -9, 5]]) { const token = { uid, symbolId, ...an(...wo), label: uid, note: '', rotation: 20, scale: 1, hidden: false, revealMode: 'auto' }; state.tokens.push(token); broadcastLiveSync('TOKEN_ADDED', { token }); } renderAllTokens();
  }, ort);
  const tn = await fenster('student', { viewport: { width: 1194, height: 760 }, hasTouch: true }); await tn.waitForFunction(() => state.tokens.length === 2, null, { timeout: 15000 });
  await tn.evaluate(() => document.querySelectorAll('.fixed.inset-0:not(.hidden)').forEach(e => e.classList.add('hidden')));
  const drei = async s => { await s.evaluate(() => enterPrototype3d()); await s.waitForFunction(() => state.map3d?.isStyleLoaded() && document.querySelectorAll('#map-3d .as-model').length === 2, null, { timeout: 30000 }).catch(() => {}); await s.evaluate(ort => state.map3d.jumpTo({ center: [ort[1], ort[0]], zoom: 20, pitch: 55, bearing: 35 }), ort); await pause(1200); };
  await Promise.all([ul, tn].map(drei));
  // Fensterpunkt einer Stelle am Boden (Meter nach Norden und Osten) und umgekehrt
  const punkt = (s, n, o) => s.evaluate(([lat, lng, n, o]) => { const r = document.getElementById('map-3d').getBoundingClientRect(), p = state.map3d.project([lng + o / 70150, lat + n / 111320]); return [p.x + r.x, p.y + r.y]; }, [...ort, n, o]);
  const meter = (p, n, o) => Math.hypot((p.lat - ort[0]) * 111320 - n, (p.lng - ort[1]) * 70150 - o), dach = (s, uid) => s.evaluate(uid => { const r = state.map3dMarkers.get(uid).getElement().querySelector('.token-grip polygon').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.25]; }, uid);
  const blick = s => s.evaluate(() => [state.map3d.getCenter().toArray(), state.map3d.getZoom(), state.map3d.getBearing()].join()), zeichnungen = s => s.evaluate(() => JSON.parse(JSON.stringify(state.drawings)));
  const werkzeug = (s, name) => s.evaluate(name => document.querySelector(`.tool-btn[data-tool="${name}"]`).click(), name), ziehen = async (von, nach) => { await ul.mouse.move(...von); await ul.mouse.down(); await ul.mouse.move((von[0] + nach[0]) / 2, (von[1] + nach[1]) / 2, { steps: 4 }); await ul.mouse.move(...nach, { steps: 4 }); };
  const start = await blick(ul), startTn = await blick(tn);
  // Leitung vom Hydranten zum Fahrzeug: am Dach gegriffen, entsteht schon beim Ziehen als Rohr und rastet an beiden Enden ein
  await werkzeug(ul, 'hose_b'); await ziehen(await punkt(ul, -9, 5), await dach(ul, 'z_hlf')); await pause(200);
  erg.vorschau = await ul.evaluate(() => [drawingsFor3d().length, state.drawings.length, document.querySelectorAll('#map3d-drawings > g').length, [...document.querySelectorAll('#map-3d .hose-dock-target')].map(e => e.dataset.uid).join()].join('|')); if (bild) await ul.screenshot({ path: `${bild}/zeichnen3d_schlauch.png` });
  await ul.mouse.up(); await pause(300); const [schlauch] = await zeichnungen(ul); erg.schlauch = [schlauch?.type, schlauch?.startUid, schlauch?.endUid].join(); erg.markiert = await ul.evaluate(() => document.querySelectorAll('.hose-dock-target').length);
  // Pfeil und Bereich liegen genau dort, wo gezogen wurde; die Karte bleibt dabei stehen
  await werkzeug(ul, 'arrow'); await ziehen(await punkt(ul, 6, -8), await punkt(ul, 12, 4)); await ul.mouse.up(); await werkzeug(ul, 'cordon'); await ziehen(await punkt(ul, 2, 2), await punkt(ul, 2, 12)); await ul.mouse.up(); await pause(300);
  const [, pfeil, kreis] = await zeichnungen(ul); erg.pfeil = Math.max(meter(pfeil.points[0], 6, -8), meter(pfeil.points.at(-1), 12, 4)) < 0.1; erg.kreis = Math.abs(kreis.radiusMeters - 10) < 0.1; erg.stand = await blick(ul) === start;
  // Notiz bleibt an ihrer Stelle, auch wenn die Karte vor dem Bestätigen gedreht wird
  await werkzeug(ul, 'note'); await ul.mouse.click(...await punkt(ul, -4, -8)); await ul.evaluate(() => state.map3d.jumpTo({ bearing: 60 })); await ul.fill('#inp-inline-note', 'Zugang'); await ul.click('#btn-confirm-inline-note'); await pause(300);
  erg.notiz = meter((await zeichnungen(ul)).find(d => d.type === 'note') || { lat: 0, lng: 0 }, -4, -8) < 0.1;
  // Rechte Maustaste dreht auch mit Zeichenwerkzeug und zeichnet nicht; ein Klick wählt dabei nichts aus
  await werkzeug(ul, 'pen'); await ul.mouse.move(500, 300); await ul.mouse.down({ button: 'right' }); await ul.mouse.move(600, 300, { steps: 5 }); await ul.mouse.up({ button: 'right' }); await pause(500); await ul.mouse.click(...await dach(ul, 'z_hlf')); await pause(200);
  erg.rechts = await ul.evaluate(() => [Math.abs(state.map3d.getBearing() - 60) > 5, state.drawings.length, state.selected3dId].join());
  // Messen: zwei Punkte, auch schnell hintereinander; Ziehen verschiebt die Karte, die Messung bleibt am Ort
  await werkzeug(ul, 'measure'); const vorher = await ul.evaluate(() => state.map3d.getZoom()); await ul.mouse.click(...await punkt(ul, -3, -6)); await ul.mouse.click(...await punkt(ul, -3, 6)); await pause(400);
  const messung = () => ul.evaluate(() => [document.getElementById('measure-label').textContent, measurePoints.length, document.querySelector('#measure-overlay circle')?.getBoundingClientRect().x.toFixed(0)]); erg.messen = await messung(); erg.meter = await ul.evaluate(() => measureMeters(measurePoints)); if (bild) await ul.screenshot({ path: `${bild}/zeichnen3d_messen.png` });
  await ul.mouse.move(400, 300); await ul.mouse.down(); await ul.mouse.move(480, 300, { steps: 6 }); await pause(200); await ul.mouse.up(); await pause(900); const danach = await messung(); erg.mitgewandert = danach[1] === 2 && danach[0] === erg.messen[0] && Math.abs(danach[2] - erg.messen[2]) > 30; erg.zoom = await ul.evaluate(() => state.map3d.getZoom()) === vorher;
  await ul.keyboard.press('Escape'); erg.ende = await ul.evaluate(() => [state.activeTool, document.getElementById('measure-overlay').classList.contains('hidden'), state.map3d.doubleClickZoom.isEnabled()].join());
  // Danach ist das Fahrzeug wieder anwählbar; Rückgängig und Alle löschen gehen in 3D
  await ul.mouse.click(...await dach(ul, 'z_hlf')); await pause(300); erg.gewaehlt = await ul.evaluate(() => state.selected3dId); await ul.evaluate(() => document.getElementById('btn-undo-draw').click()); await pause(300); erg.zurueck = (await zeichnungen(ul)).map(d => d.type).join();
  // Teilnehmer per Finger: Leitung rastet ein, Karte bleibt stehen, beide Fenster haben denselben Stand
  const cdp = await tn.context().newCDPSession(tn), finger = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] }), von = await dach(tn, 'z_hlf'), nach = await punkt(tn, 8, 10);
  await werkzeug(tn, 'hose_c'); await finger('touchStart', von); for (let i = 1; i <= 8; i++) { await finger('touchMove', [von[0] + (nach[0] - von[0]) * i / 8, von[1] + (nach[1] - von[1]) * i / 8]); await pause(30); } await finger('touchEnd'); await pause(700);
  const c = d => d.find(x => x.type === 'hose_c'), beimTn = c(await zeichnungen(tn)), beiUl = c(await zeichnungen(ul)); erg.finger = [beimTn?.startUid, !!beimTn && meter(beimTn.points.at(-1), 8, 10) < 0.3, !!beiUl && beiUl.id === beimTn?.id, await blick(tn) === startTn].join(); if (bild) await tn.screenshot({ path: `${bild}/zeichnen3d_tn.png` });
  // Messen per Finger: Antippen setzt Punkte
  await werkzeug(tn, 'measure'); await tn.touchscreen.tap(...await punkt(tn, -5, -5)); await tn.touchscreen.tap(...await punkt(tn, 5, -5)); await pause(300); erg.fingerMessen = await tn.evaluate(() => measureMeters(measurePoints));
  // Zurück in 2D ist wieder „Auswahl“ aktiv
  await tn.evaluate(() => document.getElementById('btn-map-view-2d').click()); await pause(300); erg.zweiD = await tn.evaluate(() => [state.activeTool, document.body.classList.contains('drawing-mode-active')].join());
  // Ohne Körper rasten Leitungen am flachen Fahrzeug ein
  await ul.evaluate(() => { state.drawings = []; redrawCanvas(); }); await ul.click('#btn-map-3d-models'); await pause(400); await werkzeug(ul, 'hose_b'); await ziehen(await punkt(ul, 1.2, -2.5), await punkt(ul, -8, -8)); await ul.mouse.up(); await pause(300); erg.flach = (await zeichnungen(ul))[0]?.startUid;
  await ul.context().close(); await tn.context().close();
  return erg;
}

// Auswählen und Bearbeiten von Zeichnungen in der gedrehten 3D-Karte, mit Maus und Finger.
async function bearbeiten3d(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ort = [50.93585, 6.9479];
  const fenster = async (rolle, optionen) => {
    const context = await browser.newContext(optionen); await context.addInitScript(([k, v, r]) => { if (r === 'trainer') localStorage.setItem(k, v); }, [`ffw_trainer_token_v1_${sessionCode}`, trainerToken, rolle]);
    const seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`Bearbeiten 3D ${rolle}: ${e.message}`));
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}&username=Zeichnerin`, { waitUntil: 'domcontentloaded' }); await seite.waitForFunction(() => networkJoined && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 }); return seite;
  };
  const ul = await fenster('trainer', { viewport: { width: 1280, height: 800 } });
  await ul.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 20, { animate: false }); const an = (nord, ost) => ({ lat: lat + nord / 111320, lng: lng + ost / 70150 });
    for (const [uid, symbolId, ...wo] of [['z_hlf', 'hlf20', 0, 0], ['z_uh', 'uhydrant', -12, 9]]) { const token = { uid, symbolId, ...an(...wo), label: uid, note: '', rotation: 20, scale: 1, hidden: false, revealMode: 'auto' }; state.tokens.push(token); broadcastLiveSync('TOKEN_ADDED', { token }); } renderAllTokens();
  }, ort);
  const tn = await fenster('student', { viewport: { width: 1194, height: 760 }, hasTouch: true }); await tn.waitForFunction(() => state.tokens.length === 2, null, { timeout: 15000 });
  await tn.evaluate(() => document.querySelectorAll('.fixed.inset-0:not(.hidden)').forEach(e => e.classList.add('hidden')));
  const drei = async s => { await s.evaluate(() => enterPrototype3d()); await s.waitForFunction(() => state.map3d?.isStyleLoaded() && document.querySelectorAll('#map-3d .as-model').length === 2, null, { timeout: 30000 }).catch(() => {}); await s.evaluate(ort => state.map3d.jumpTo({ center: [ort[1], ort[0]], zoom: 20, pitch: 55, bearing: 35 }), ort); await pause(1200); };
  await Promise.all([ul, tn].map(drei));
  // Fensterpunkt einer Stelle am Boden (Meter nach Norden und Osten) und umgekehrt
  const punkt = (s, n, o) => s.evaluate(([lat, lng, n, o]) => { const r = document.getElementById('map-3d').getBoundingClientRect(), p = state.map3d.project([lng + o / 70150, lat + n / 111320]); return [p.x + r.x, p.y + r.y]; }, [...ort, n, o]);
  const meter = (p, n, o) => Math.hypot((p.lat - ort[0]) * 111320 - n, (p.lng - ort[1]) * 70150 - o), dach = (s, uid) => s.evaluate(uid => { const r = state.map3dMarkers.get(uid).getElement().querySelector('.token-grip polygon').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.25]; }, uid);
  const blick = s => s.evaluate(() => [state.map3d.getCenter().toArray(), state.map3d.getZoom(), state.map3d.getBearing()].join()), zeichnungen = s => s.evaluate(() => JSON.parse(JSON.stringify(state.drawings)));
  await ul.evaluate(([lat, lng]) => {
    const p = (n, o) => ({ lat: lat + n / 111320, lng: lng + o / 70150 }), von = { ownerRole: 'trainer', ownerName: 'Übungsleitung' };
    const neu = [{ id: 'e_b', type: 'hose_b', color: '#0EA5E9', startUid: 'z_uh', endUid: 'z_hlf', points: [p(-12, 9), p(0, 0)] }, { id: 'e_c', type: 'hose_c', color: '#EF4444', points: [p(-10, -12), p(-10, -3)] }, { id: 'e_zone', type: 'cordon', color: '#FACC15', radiusMeters: 5, points: [p(14, 0), p(14, 5)] }, { id: 'e_notiz', type: 'note', text: 'Alt', color: '#EF4444', ...p(8, -10) }].map(d => ({ ...d, ...von }));
    state.drawings.push(...neu); broadcastDrawingChange(neu); redrawCanvas();
  }, ort); await tn.waitForFunction(() => state.drawings.length === 4, null, { timeout: 10000 }).catch(() => {});
  const start = JSON.stringify(await zeichnungen(ul)), stand = await blick(ul), eine = async (s, id) => (await zeichnungen(s)).find(d => d.id === id);
  const griffe = s => s.evaluate(() => [...document.querySelectorAll('#drawing-handles .drawing-handle')].map(g => { const b = g.getBoundingClientRect(); return { rolle: g.dataset.role, p: [b.x + b.width / 2, b.y + b.height / 2] }; }));
  const anwaehlen = async (id, n, o) => { await ul.mouse.click(...await punkt(ul, n, o)); await pause(400); const g = await griffe(ul); return await ul.evaluate(() => state.selected3dId) === id ? g : []; };
  const ziehe = async (von, nach, unterwegs) => { await ul.mouse.move(...von); await ul.mouse.down(); await ul.mouse.move(...nach, { steps: 8 }); await pause(150); const w = unterwegs && await unterwegs(); await ul.mouse.up(); await pause(300); return w; };
  const schild = () => ul.evaluate(() => document.getElementById('map-3d-selection-label').textContent);
  // Radius: Griff sitzt am Boden, der Wert steht schon beim Ziehen daran
  let g = await anwaehlen('e_zone', 14, -5); erg.zone = g.map(x => x.rolle).join(); erg.radius = [await ziehe(g.find(x => x.rolle === 'edge').p, await punkt(ul, 14, 8), () => ul.evaluate(() => document.querySelector('.drawing-handle.is-active').dataset.value)), Math.round((await eine(ul, 'e_zone')).radiusMeters)].join();
  g = await griffe(ul); await ziehe(g.find(x => x.rolle === 'move').p, await punkt(ul, 16, 2)); erg.mitte = meter((await eine(ul, 'e_zone')).points[0], 16, 2) < 0.2;
  // Freies Leitungsende: rastet am Fahrzeugdach ein, Entwurf erscheint als Rohr, die Länge in der Auswahl zählt mit
  g = await anwaehlen('e_c', -10, -7); erg.c = g.map(x => x.rolle).join(); const vorher = await schild();
  erg.dock = await ziehe(g.filter(x => x.rolle === 'point').at(-1).p, await dach(ul, 'z_hlf'), () => ul.evaluate(() => [[...document.querySelectorAll('#map-3d .hose-dock-target')].map(e => e.dataset.uid).join(), drawingsFor3d().find(d => d.id === 'e_c').endUid, state.drawings.find(d => d.id === 'e_c').endUid || 'frei'].join())); if (bild) await ul.screenshot({ path: `${bild}/bearbeiten3d.png` });
  erg.angeschlossen = (await eine(ul, 'e_c')).endUid; erg.laenge = vorher !== await schild();
  // Griffe folgen der gedrehten Karte und liegen weiter auf dem Punkt
  await ul.evaluate(() => state.map3d.jumpTo({ bearing: 80 })); await pause(500); const anfang = (await griffe(ul)).find(x => x.rolle === 'point').p, soll = await punkt(ul, -10, -12); erg.gedreht = Math.hypot(anfang[0] - soll[0], anfang[1] - soll[1]) < 2;
  // Leitung zwischen zwei Zeichen: Knick einfügen, Anschlüsse bleiben. Antippen des Endes wählt das Zeichen
  g = await anwaehlen('e_b', -9, 6.75); erg.b = g.map(x => x.rolle).join(); await ziehe(g.find(x => x.rolle === 'bend').p, await punkt(ul, -11, 0)); const b = await eine(ul, 'e_b'); erg.knick = [b.points.length, b.startUid, b.endUid, meter(b.points[1], -11, 0) < 0.3].join();
  g = await griffe(ul); await ul.mouse.click(...g.find(x => x.rolle === 'point').p); await pause(300); erg.ende = await ul.evaluate(() => [state.selected3dKind, state.selected3dId, document.querySelectorAll('.drawing-handle').length].join());
  // Notiz: Text ändern über die Auswahl
  await ul.evaluate(() => select3dItem('drawing', 'e_notiz')); await ul.click('#btn-map-3d-note'); erg.text = await ul.inputValue('#inp-inline-note'); await ul.fill('#inp-inline-note', 'Neu'); await ul.click('#btn-confirm-inline-note'); await pause(200);
  g = await griffe(ul); await ziehe(g[0].p, [g[0].p[0] + 60, g[0].p[1]]); const notiz = await eine(ul, 'e_notiz'); erg.notiz = [notiz.text, meter(notiz, 8, -10) > 0.5].join(); await pause(500); erg.gleich = JSON.stringify(await zeichnungen(ul)) === JSON.stringify(await zeichnungen(tn));
  // Leerer Kartenbereich hebt die Auswahl auf; alles einzeln zurück
  await ul.mouse.click(...await punkt(ul, 3, 14)); await pause(300); erg.leer = await ul.evaluate(() => [state.selected3dId, state.selectedDrawingId, document.querySelectorAll('.drawing-handle').length].join());
  for (let i = 0; i < 6; i++) { await ul.evaluate(() => document.getElementById('btn-undo-draw').click()); await pause(150); } erg.zurueck = await ul.evaluate(alt => JSON.parse(alt).every((d, i) => drawingSignature(d) === drawingSignature(state.drawings[i])), start);
  // Teilnehmer: fremde Zeichnung nur ansehen, eigene mit dem Finger ändern; danach löschen
  await tn.evaluate(() => select3dItem('drawing', 'e_zone')); erg.fremd = [(await griffe(tn)).length, await tn.locator('#btn-map-3d-delete').isVisible()].join();
  await tn.evaluate(([lat, lng]) => { const p = (n, o) => ({ lat: lat + n / 111320, lng: lng + o / 70150 }), d = { id: 'e_tn', type: 'arrow', color: '#EF4444', ownerRole: 'student', ownerName: currentActorName(), points: [p(-6, 12), p(2, 12)] }; state.drawings.push(d); rememberStep({ kind: 'draw', id: d.id }); broadcastDrawingChange([d]); redrawCanvas(); }, ort); await pause(300);
  await tn.touchscreen.tap(...await punkt(tn, -3, 12)); await pause(400); g = await griffe(tn); const standTn = await blick(tn), cdp = await tn.context().newCDPSession(tn), finger = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p[0], y: p[1] }] : [] }), a = g.filter(x => x.rolle === 'point').at(-1)?.p, z = await punkt(tn, 6, 8);
  if (a) { await finger('touchStart', a); for (let i = 1; i <= 8; i++) { await finger('touchMove', [a[0] + (z[0] - a[0]) * i / 8, a[1] + (z[1] - a[1]) * i / 8]); await pause(25); } await finger('touchEnd'); await pause(500); } if (bild) await tn.screenshot({ path: `${bild}/bearbeiten3d_tn.png` });
  erg.finger = [g.length, meter((await eine(ul, 'e_tn')).points.at(-1), 6, 8) < 0.3, await blick(tn) === standTn].join(); await tn.click('#btn-map-3d-delete'); await pause(500); erg.geloescht = [!await eine(ul, 'e_tn'), (await griffe(tn)).length].join();
  // Die Auswahl bleibt beim Wechsel nach 2D und zurück
  await ul.evaluate(() => { select3dItem('drawing', 'e_zone'); leavePrototype3d(); }); await pause(400); const flach = (await griffe(ul)).length; await ul.evaluate(() => enterPrototype3d()); await pause(900); erg.wechsel = [flach, (await griffe(ul)).length, await ul.evaluate(() => state.selected3dId)].join();
  await ul.context().close(); await tn.context().close();
  return erg;
}

// Teilnehmende auf dem Smartphone (public/phone_view.js): drei Rollen auf drei Bildschirmgrößen, alles per Finger
async function smartphone(browser, fehlerImBrowser, bild, ablauf = smartphoneAblauf) {
  const srv = await serverStarten(); // eigener Server, weil die Organisation sonst andere Prüfungen beträfe
  try { return await ablauf(browser, srv.basis, fehlerImBrowser, bild); } finally { srv.proc.kill(); await pause(200); fs.rmSync(srv.tmp, { recursive: true, force: true }); }
}
// Alarmstichworte: eigene Liste anlegen und per Maus, Finger und Tastatur sortieren, damit alarmieren und erhöhen.
async function stichworte(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {};
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext(optionen)).newPage();
    seite.setDefaultTimeout(15000);
    seite.on('pageerror', e => fehlerImBrowser.push(`Alarmstichworte: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const foto = async (s, name) => { if (bild) { await pause(400); await s.screenshot({ path: path.join(bild, `${name}.png`) }); } };
  const ul = await fenster('trainer', '', { viewport: { width: 1366, height: 1000 }, hasTouch: true });
  const tn = await fenster('student', '&username=Stufe', { viewport: { width: 1180, height: 760 }, hasTouch: true, isMobile: true });
  const stufen = async s => (await (await fetch(basis + '/api/alarm-keywords')).json()).alarmKeywords?.categories.find(k => k.code === s)?.levels.map(l => l.code).join() || '';
  const auswahl = (s, id) => s.evaluate(id => [...document.getElementById(id).options].map(o => o.value).join(), id);
  erg.standard = [await auswahl(ul, 'nm-alarm-level'), await ul.locator('.nm-kw-chip').evaluateAll(l => l.map(e => e.dataset.kw.split(' ')[0]).join())];
  await ul.evaluate(() => document.getElementById('btn-open-alarm-keywords').click());
  await ul.waitForSelector('#alarm-keywords-modal:not(.hidden)');
  const anlegen = async (knopf, code, text) => { await ul.click(`#alarm-keywords-add-${knopf}`); await ul.fill('#alarm-keyword-edit-code', code); await ul.fill('#alarm-keyword-edit-text', text); await ul.click('#alarm-keyword-edit-form button:not([type])'); await ul.waitForSelector('#alarm-keyword-edit-modal.hidden', { state: 'attached' }); };
  await anlegen('category', 'F', 'Brand');
  for (const [code, text] of [['F3Y', 'Sondergebäude, Menschenleben in Gefahr'], ['F1', 'Kleinbrand'], ['F2', 'Wohnungsbrand'], ['F3', 'Ausgedehnter Brand im Sondergebäude'], ['F2Y', 'Wohngebäude, Menschenleben in Gefahr']]) await anlegen('level', code, text);
  // Doppeltes Kürzel: Meldung im Formular, nichts gespeichert
  await ul.click('#alarm-keywords-add-level'); await ul.fill('#alarm-keyword-edit-code', 'f 2'); await ul.click('#alarm-keyword-edit-form button:not([type])');
  await ul.waitForSelector('#alarm-keyword-edit-error:not(.hidden)'); erg.doppelt = [await ul.innerText('#alarm-keyword-edit-error'), await stufen('F')];
  await ul.keyboard.press('Escape'); await pause(150); if (await ul.locator('#confirm-dialog:not(.hidden)').count()) await ul.click('#confirm-dialog-ok');
  // Griff einer Stufe auf die Zeile einer anderen ziehen
  const zeile = async code => { const l = ul.locator('#alarm-keywords-levels .ak-row', { has: ul.getByText(code, { exact: true }) }); await l.scrollIntoViewIfNeeded(); const g = await l.locator('.ak-grip').boundingBox(); return [g.x + g.width / 2, g.y + g.height / 2]; };
  const [x, y] = await zeile('F3Y'), [, unten] = await zeile('F2Y');
  await ul.mouse.move(x, y); await ul.mouse.down(); await ul.mouse.move(x, y + 40, { steps: 3 }); await ul.mouse.move(x, unten + 12, { steps: 5 }); await pause(250); await foto(ul, 'ziehen'); await ul.mouse.up();
  await pause(400); erg.maus = await stufen('F'); // F1,F2,F3,F2Y,F3Y
  const cdp = await ul.context().newCDPSession(ul), [fx, fy] = await zeile('F2Y'), [, ziel] = await zeile('F3');
  const finger = (type, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: fx, y: py }] });
  await finger('touchStart', fy); for (let i = 1; i <= 6; i++) { await finger('touchMove', fy + (ziel - 12 - fy) * i / 6); await pause(30); } await pause(150); await finger('touchEnd');
  await pause(400); erg.finger = await stufen('F'); // F1,F2,F2Y,F3,F3Y
  await ul.locator('#alarm-keywords-levels .ak-grip').first().focus(); await ul.keyboard.press('ArrowDown'); await pause(300); erg.tasten = [await stufen('F')];
  await ul.keyboard.press('ArrowUp'); await pause(300); erg.tasten.push(await stufen('F'));
  // Schnellwahl und Löschen einer Kategorie samt Schnellwahlen
  await ul.click('#alarm-keywords-add-quick'); await ul.selectOption('#alarm-keyword-edit-level', 'F2Y'); await ul.fill('#alarm-keyword-edit-text', 'Wohnungsbrand'); await ul.selectOption('#alarm-keyword-edit-hazard', 'vollbrand'); await ul.click('#alarm-keyword-edit-form button:not([type])'); await ul.waitForSelector('#alarm-keyword-edit-modal.hidden', { state: 'attached' });
  await ul.locator('#alarm-keywords-categories .ak-row', { hasText: 'B – Brand' }).locator('[data-do=delete]').click(); erg.frage = await ul.innerText('#confirm-dialog-text'); await ul.click('#confirm-dialog-ok'); await pause(400);
  erg.schnell = (await (await fetch(basis + '/api/alarm-keywords')).json()).alarmKeywords.quick.map(q => q.code).join();
  await ul.locator('#alarm-keywords-categories .ak-row', { hasText: 'F – Brand' }).locator('.ak-main').click(); await foto(ul, 'verwaltung');
  await ul.keyboard.press('Escape');
  // Altes Szenario mit einer Stufe, die es nicht mehr gibt
  erg.alt = await ul.evaluate(() => { const p = window.planAlarmKeywords, s = document.getElementById('nm-alarm-level'); p.setSelect('nm-alarm-level', p.split('B3 – Wohnungsbrand').level); const r = [s.value, s.selectedOptions[0].text]; p.setSelect('nm-alarm-level', ''); return [...r, ...['F2Y – A', 'f 2 y A', 'F2 – A', 'F2 Yacht', 'H KLEMM 1 Y – A', 'B3 A', 'Brand – Keller'].map(k => Object.values(p.split(k)).join('|'))]; });
  // Alarm über die Schnellwahl
  await ul.click('#phone-nav [data-nav=mission]');
  // Stufe steht über dem Stichwort und schlägt es vor; eigener Text bleibt
  erg.vorschlag = [await ul.evaluate(() => document.getElementById('nm-alarm-level').getBoundingClientRect().bottom < document.getElementById('nm-keyword').getBoundingClientRect().top)];
  const stufe = async code => { await ul.selectOption('#nm-alarm-level', code); erg.vorschlag.push(await ul.inputValue('#nm-keyword')); };
  await stufe('F1'); await stufe('F2'); await stufe('H1'); await stufe('F2'); await ul.fill('#nm-keyword', 'Kellerbrand'); await stufe('F3'); await stufe('');
  erg.erhoehung = await ul.evaluate(() => [['F2 – Wohnungsbrand', 'F3'], ['F2 – Kellerbrand', 'F3'], ['F2 – Wohnungsbrand', 'H1'], ['F2', 'F1'], ['', 'F1']].map(([k, zu]) => window.planAlarmKeywords.raise(k, zu)));
  await ul.locator('.nm-kw-chip', { hasText: 'F2Y' }).click(); erg.dialog = [await ul.inputValue('#nm-alarm-level'), await ul.inputValue('#nm-keyword')]; await foto(ul, 'einsatz');
  await ul.click('#btn-nm-next'); await pause(200); await ul.click('#btn-nm-page2-next'); await pause(300); await ul.click('#btn-nm-review-alarm'); await ul.click('#confirm-dialog-ok'); /* hier absichtlich ohne Fahrzeuge */
  await tn.waitForSelector('#student-alarm-modal:not(.hidden)'); erg.alarm = await tn.evaluate(() => state.dispatch.keyword); await tn.click('#btn-confirm-student-alarm');
  // Teilnehmende: Liste ist da, zurück geht nicht, höher schon
  const tnId = await tn.evaluate(() => WINDOW_INSTANCE_ID);
  await ul.evaluate(participantId => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId, role: 'incident_commander', targetId: null })), tnId);
  await tn.waitForFunction(() => window.planPermissions.current().canSituationReport); await tn.evaluate(() => openStatusReportModal()); await tn.waitForFunction(() => [...document.getElementById('student-status-alarm-level').options].some(o => o.value === 'F2Y'));
  erg.tn = [await auswahl(tn, 'student-status-alarm-level').then(a => a.split(',').slice(-5).join()), await tn.innerText('#status-current-alarm-level')]; await foto(tn, 'lagemeldung');
  await tn.selectOption('#student-status-alarm-level', 'F2'); await tn.click('#btn-confirm-status-report'); await pause(200); erg.tn.push(await tn.evaluate(() => state.dispatch.keyword));
  await tn.selectOption('#student-status-alarm-level', 'F3'); await tn.click('#btn-confirm-status-report'); await pause(200); erg.tn.push(await tn.evaluate(() => state.dispatch.keyword), await tn.evaluate(() => { const e = state.incidentLog.find(e => e.type === 'alarmlevel'); return e && `${e.from}>${e.to}`; }));
  // Das erhöhte Stichwort steht auch bei der Übungsleitung im roten Balken und übersteht ihr Neuladen
  const balken = () => ul.evaluate(() => [state.dispatch.keyword, document.body.innerText.includes('F3 – Wohnungsbrand'), document.body.innerText.includes('F2Y – Wohnungsbrand')].join());
  await pause(400); erg.balken = [await balken()]; await foto(ul, 'balken');
  await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.mapAvailable && state.dispatch.keyword, null, { timeout: 30000 }); await pause(500); erg.balken.push(await balken());
  // Mitgelieferte Liste zurückholen
  await ul.evaluate(() => document.getElementById('btn-open-alarm-keywords').click()); await ul.waitForSelector('#alarm-keywords-modal:not(.hidden)'); await ul.click('#alarm-keywords-reset'); await ul.click('#confirm-dialog-ok'); await pause(400);
  erg.zurueck = [(await (await fetch(basis + '/api/alarm-keywords')).json()).alarmKeywords, await auswahl(ul, 'trainer-situation-alarm-level') === erg.standard[0]];
  await ul.context().close(); await tn.context().close();
  return erg;
}
// Kräfte in der Lage: ab dem ersten Alarm gefüllt, Nachalarm bis zum Eintreffen, Debriefing vollständig, ohne Fahrzeuge zählbar
async function kraefte(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {};
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz, optionen) => {
    const context = await browser.newContext(optionen), seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`kraefte: ${e.message}`));
    await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); }, [`ffw_trainer_token_v1_${sessionCode}`, rolle === 'trainer' ? trainerToken : '']);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const foto = async name => { if (bild) { await pause(400); await ul.screenshot({ path: path.join(bild, `kraefte_${name}.png`) }); } };
  const ul = await fenster('trainer', '', { viewport: { width: 1366, height: 1000 }, hasTouch: true }), tn = await fenster('student', '&username=Kraft', { viewport: { width: 1180, height: 760 }, hasTouch: true, isMobile: true });
  const id = await tn.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(participantId => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId, role: 'incident_commander', targetId: null })), id);
  await tn.waitForFunction(() => window.planPermissions.current().canRequestReinforcement);
  const sicht = s => s.evaluate(() => { const liste = document.getElementById('vehicle-status-overview'), hinweis = document.getElementById('student-realarm-summary'); return [document.getElementById('vehicle-overview-count').textContent, liste.querySelectorAll('b').length, (liste.textContent.match(/Anfahrt/g) || []).length, hinweis.classList.contains('hidden') ? '' : hinweis.textContent].join(';'); });
  erg.leer = await sicht(ul);
  await ul.evaluate(() => document.getElementById('btn-new-mission').click()); await ul.waitForSelector('#new-mission-modal:not(.hidden)');
  await ul.evaluate(() => { document.getElementById('nm-address').value = state.missionDraft.address = state.missionDraft.lastGeocodedAddress = 'Testweg 1'; document.getElementById('nm-keyword').value = 'Brand'; document.getElementById('nm-alarm-level').value = 'B2'; state.missionDraft.vehicleIds = ['h_v1', 'h_v2']; state.missionDraft.unitIds = []; return executeAlarmFromNewMissionModal(); });
  await tn.waitForSelector('#student-alarm-modal:not(.hidden)'); await tn.click('#btn-confirm-student-alarm'); await pause(300);
  erg.alarm = [await sicht(ul), await sicht(tn)];
  const lage = async () => { await ul.locator('#phone-nav button', { hasText: 'Lage' }).click(); await pause(300); await ul.locator('.inspector-section-vehicles').scrollIntoViewIfNeeded(); }; await lage(); await foto('alarm');
  // Fahrzeit für die Prüfung verkürzt; abgelaufen ist sie auf dem Server
  await tn.evaluate(() => { const senden = broadcastLiveSync; broadcastLiveSync = (typ, inhalt) => senden(typ, typ === 'REALARM_REQUESTED' ? { ...inhalt, seconds: 3 } : inhalt); });
  await tn.evaluate(() => { state.studentRealarmPending = { unitIds: [], vehicleIds: ['h_v3'], units: {} }; startStudentRealarm(); }); await pause(500);
  erg.nachalarm = [await sicht(ul), await sicht(tn)]; await foto('nachalarm');
  await tn.waitForFunction(() => state.dispatch.vehicleIds.length === 3); await pause(900);
  erg.da = [await sicht(ul), await sicht(tn)]; await foto('da');
  // Der nächste Eintrag im Debriefing trägt die eingetroffenen Kräfte
  await tn.evaluate(() => broadcastLiveSync('STATUS_REPORT_ADDED', { incidentLog: [{ type: 'status', time: '12:00:00', actor: 'Kraft', text: 'Alle da' }] })); await pause(400);
  erg.debrief = await ul.evaluate(() => state.debrief.events.map((e, i) => { const s = state.debrief.snapshots.find(s => s.eventIndex === i), d = s?.state?.dispatch || {}; return `${e.type}: ${(d.vehicleIds || []).join()} ${Object.entries(d.units || {}).map(x => x.join('=')).sort().join()} | ${(s?.state?.incidentLog || []).filter(x => x.type === 'realarm').map(x => (x.vehicleIds || []).join()).join()}`; }));
  await fetch(basis + '/api/organization', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Uebungsleitung-Token': trainerToken }, body: JSON.stringify({ organization: { incidentCommand: { enabled: false, leaderEnabled: false, vehicleId: null }, vehicles: [], units: [] } }) });
  await ul.evaluate(() => endMissionAndReturnHome()); await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 }); await pause(800); await lage();
  erg.zaehlen = await ul.evaluate(() => { const g = document.getElementById('dispatch-unit-selector-grid'), sichtbar = g.getClientRects().length > 0; g.firstElementChild?.click(); g.firstElementChild?.click(); return [sichtbar, document.getElementById('vehicle-overview-count').textContent, Object.values(state.dispatch.units).join()].join(); }); await foto('zaehlen');
  await ul.context().close(); await tn.context().close();
  return erg;
}
// Übung mit Einheitsführer, Fahrzeugführer und Beamer am Notebook: Status mit Ausrückstärke je Fahrzeug, Platte leeren und
// zurücknehmen, Übungsende mit gesendeter Auswertung, danach der nächste Alarm.
async function uebungsende(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {};
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz = '') => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 641 } }), seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`uebungsende: ${e.message}`));
    await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); }, [`ffw_trainer_token_v1_${sessionCode}`, rolle === 'trainer' ? trainerToken : '']);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const foto = async (s, name) => { if (bild) { await pause(300); await s.screenshot({ path: path.join(bild, `ende_${name}.png`) }); } };
  const [ul, ef, ff, bo] = await Promise.all([fenster('trainer'), fenster('student', '&username=Emil'), fenster('student', '&username=Fritz'), fenster('observer', '&username=Beamer')]);
  // Rollen über die Oberfläche: „Übernehmen“ ist ohne Rollen erreichbar, danach steht die Teilnehmerliste wieder da
  for (const [s, name, rolle, funktion] of [[ef, 'Emil', 'unit_leader', 'Löschzug Musterstadt-West'], [ff, 'Fritz', 'vehicle_leader', '2-33-1']]) {
    if (name === 'Emil') await ul.click('#phone-nav [data-nav="people"]');
    await ul.locator('#phone-sheet .phone-row', { hasText: name }).click();
    const knopf = ul.locator('#organization-role-form button', { hasText: 'Übernehmen' }), r = await knopf.boundingBox(); erg[`rolle_${name}`] = r.y + r.height <= 641;
    await ul.locator('#organization-role-options label', { hasText: funktion }).last().click(); await foto(ul, `rolle_${name}`); await knopf.click(); await s.waitForFunction(r => window.planRoleAssignments.own()?.role === r, rolle);
    await pause(200); erg[`liste_${name}`] = await ul.isVisible('#phone-sheet') && /Einheitsführer/.test(await ul.textContent('#phone-sheet'));
  }
  await ul.keyboard.press('Escape');
  const beobachten = () => bo.evaluate(() => { const s = document.getElementById('observer-participant-select'); s.value = [...s.options].find(o => o.textContent.includes('Emil')).value; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await beobachten();
  // Alarm: ohne Fahrzeuge fragt der Dialog nach, die Auswahl steht unter dem Stichwort
  const alarm = async wort => {
    await ul.evaluate(() => document.getElementById('btn-new-mission').click()); await ul.waitForSelector('#new-mission-modal:not(.hidden)');
    await ul.evaluate(w => { document.getElementById('nm-address').value = state.missionDraft.address = state.missionDraft.lastGeocodedAddress = 'Testweg 1'; document.getElementById('nm-alarm-level').value = 'B2'; document.getElementById('nm-keyword').value = w; Object.assign(state.missionDraft, { vehicleIds: [], unitIds: [], units: {} }); renderNewMissionUnitsGrid(); executeAlarmFromNewMissionModal(); }, wort);
    await pause(200); return ul.evaluate(() => document.getElementById('confirm-dialog').textContent.includes('Ohne Fahrzeuge alarmieren?') && !document.getElementById('confirm-dialog').classList.contains('hidden'));
  };
  erg.ohneFahrzeuge = await alarm('Erster Brand'); await ul.click('#confirm-dialog-cancel'); await pause(200);
  erg.auswahlOben = await ul.evaluate(() => { const y = id => document.getElementById(id).getBoundingClientRect().top; return y('nm-keyword') < y('nm-units-grid') && y('nm-units-grid') < y('nm-datetime') && y('nm-units-grid') < innerHeight; }); await foto(ul, 'einsatz');
  // Gefahrensymbol aus Schritt 1 bleibt, wenn Schritt 2 ein weiteres Zeichen setzt
  erg.gefahrBleibt = await ul.evaluate(() => { const d = state.missionDraft, vorher = [d.boardObjects, d.hazardSymbolId]; d.boardObjects = []; d.boardObjectsTouched = false; d.hazardSymbolId = d.hazardSymbolId || 'fire_full'; missionDraftSelectedSymbolId = 'trupp'; const erwartet = missionDraftObjectsWithLegacyHazard(d).length; addNm52BoardObject(d.lat + .0002, d.lng); const n = d.boardObjects.length; [d.boardObjects, d.hazardSymbolId] = vorher; return `${erwartet}>${n}`; });
  const ausloesen = async (fahrzeuge) => { await ul.evaluate(f => { state.missionDraft.vehicleIds = f; state.missionDraft.unitIds = []; executeAlarmFromNewMissionModal(); }, fahrzeuge); await pause(300); if (await ul.isVisible('#nm-replace-confirm-modal')) await ul.click('#btn-nm-replace-confirm'); await ef.waitForSelector('#student-alarm-modal:not(.hidden)'); await foto(ef, `alarm_${fahrzeuge.length}`); for (const s of [ef, ff]) if (await s.isVisible('#btn-confirm-student-alarm')) await s.click('#btn-confirm-student-alarm'); await pause(300); };
  await ausloesen(['h_v1', 'h_v2', 'h_v3', 'h_v4']);
  // Einheitsführer: Status 3 für alle selbst geführten Fahrzeuge, jedes mit eigener Stärke; das besetzte bleibt außen vor
  const kraefte = async s => { await s.locator('#lage-tabs [data-lage-tab="kraefte"]').click().catch(() => {}); await pause(200); };
  await kraefte(ef); erg.antippbar = await ef.evaluate(() => [...document.querySelectorAll('#vehicle-status-overview [data-status-vehicle]')].map(e => e.dataset.statusVehicle).join()); await foto(ef, 'kraefte');
  await ef.locator('#vehicle-status-overview [data-status-vehicle^="unit:"]').click(); await ef.locator('#vehicle-status-options [data-code="3"]').click(); await pause(100); await foto(ef, 'staerke');
  erg.zeilen = await ef.evaluate(() => [...document.querySelectorAll('[data-strength-vehicle]')].map(z => `${z.dataset.strengthVehicle}:${[...z.querySelectorAll('input')].map(i => i.value).join('/')}`).join());
  await ef.fill('[data-strength-vehicle="h_v1"] [data-strength="crew"]', '7'); await ef.fill('[data-strength-vehicle="h_v3"] [data-strength="crew"]', '2'); await ef.fill('[data-strength-vehicle="h_v3"] [data-strength="pa"]', '1');
  { const r = await ef.locator('#btn-send-vehicle-status').boundingBox(); erg.sendenSichtbar = r.y + r.height <= 641; }
  await ef.click('#btn-send-vehicle-status'); await pause(500);
  const staerken = s => s.evaluate(() => ['h_v1', 'h_v2', 'h_v3', 'h_v4'].map(id => { const w = state.vehicleStrengths[id]; return `${state.vehicleStatuses[id]}:${w ? [w.leaders, w.crew, w.pa].join('/') : '-'}`; }).join());
  erg.staerken = await Promise.all([ul, ef, ff, bo].map(staerken));
  // Einsatzablauf 2, 3, 4, 1, 2: Wer weiter ist, bleibt bei „für alle“ unverändert; gemeldete Stärken stehen fest
  const oeffne = wer => ef.locator(`#vehicle-status-overview [data-status-vehicle^="${wer}"]`).click(), sende = async (wer, code) => { await oeffne(wer); await ef.locator(`#vehicle-status-options [data-code="${code}"]`).click(); await ef.click('#btn-send-vehicle-status'); await pause(250); };
  const waehlbar = () => ef.evaluate(() => [...document.querySelectorAll('#vehicle-status-options button:enabled')].map(b => b.dataset.code).sort().join('')), fzStand = s => s.evaluate(() => ['h_v1', 'h_v3', 'h_v4'].map(id => state.vehicleStatuses[id]).join(''));
  await sende('h_v1', 4); await sende('h_v3', 2); await sende('h_v4', 2); await oeffne('h_v1'); erg.nachVier = await waehlbar(); await foto(ef, 'einzeln'); await ef.click('#btn-cancel-vehicle-status');
  await oeffne('unit:'); await ef.locator('#vehicle-status-options [data-code="3"]').click(); erg.fest = await ef.evaluate(() => { const i = [...document.querySelectorAll('[data-strength-vehicle] input')]; return i.length === 6 && i.every(x => x.disabled); });
  erg.hinweis = await ef.textContent('#vehicle-status-hint'); await foto(ef, 'alle3'); await ef.click('#btn-send-vehicle-status'); await pause(400); erg.alleDrei = await Promise.all([ul, ef, ff, bo].map(fzStand));
  await sende('h_v1', 5); await oeffne('h_v1'); erg.nachSprechwunsch = await waehlbar(); await ef.click('#btn-cancel-vehicle-status'); await sende('unit:', 4); await sende('unit:', 1); erg.alleEins = await fzStand(ul);
  await oeffne('unit:'); erg.nachEins = await waehlbar(); await ef.click('#btn-cancel-vehicle-status');
  // Erledigtmeldung nennt den, der sie abgegeben hat
  await ef.evaluate(() => { document.getElementById('btn-assignment-create').click(); document.getElementById('assignment-text').value = 'Leiter in Stellung'; document.getElementById('assignment-compose-form').requestSubmit(); });
  await ff.waitForSelector('#assignment-receive-modal:not(.hidden)'); await ff.click('#assignment-popup-confirm'); await pause(300);
  await ff.evaluate(() => { document.getElementById('assignment-current-complete').click(); document.getElementById('assignment-complete-text').value = 'Steht'; document.getElementById('assignment-complete-form').requestSubmit(); });
  await ef.waitForSelector('#assignment-receive-modal:not(.hidden)'); erg.erledigt = await ef.textContent('#assignment-popup-meta'); await ef.click('#assignment-popup-confirm');
  // Protokoll: neueste oben
  erg.protokoll = await ul.evaluate(() => { const l = document.getElementById('incident-log-list'); state.incidentLog.push({ type: 'status', time: '12:00:00', actor: 'Emil', text: 'NEUESTER' }); renderIncidentLog(); return l.firstElementChild.textContent.includes('NEUESTER') && l.scrollTop === 0; });
  // Platte leeren fragt nach, die Leiste gibt die Fahrzeuge frei, „Rückgängig“ holt Zeichen, Zeichnungen und Uhr zurück
  await ul.evaluate(() => { const m = state.map.getCenter(), t = { uid: 'e_v1', symbolId: 'hlf20', vehicleId: 'h_v1', lat: m.lat, lng: m.lng, label: '2-44-1', rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); const z = { id: 'e_z', type: 'arrow', color: '#EF4444', ownerRole: 'trainer', ownerName: currentActorName(), points: [{ lat: m.lat, lng: m.lng }, { lat: m.lat + .0002, lng: m.lng }] }; state.drawings.push(z); broadcastDrawingChange([z]); renderAllTokens(); });
  await pause(400); const leiste = () => ef.evaluate(() => [...document.querySelectorAll('#hud-alarmed-units-bar button')].filter(b => b.disabled).length), stand = s => s.evaluate(() => `${state.tokens.map(t => t.uid).join()}|${state.drawings.map(d => d.id).join()}|${state.timerRunning}|${state.timerSeconds > 0}`);
  erg.leiste = [await leiste()]; await ul.evaluate(() => { state.timerSeconds = 100; document.getElementById('btn-clear-all-board').click(); }); await pause(200); await ul.click('#confirm-dialog-cancel'); await pause(200); erg.abgebrochen = await stand(ul);
  await ul.evaluate(() => document.getElementById('btn-clear-all-board').click()); await pause(200); await ul.click('#confirm-dialog-ok'); await pause(500); erg.leiste.push(await leiste()); erg.leer = await Promise.all([ul, ef, bo].map(stand));
  await ul.evaluate(() => undoLastStep()); await pause(500); erg.leiste.push(await leiste()); erg.wiederDa = await Promise.all([ul, ef, bo].map(stand)); await ef.reload({ waitUntil: 'domcontentloaded' }); await ef.waitForFunction(() => networkJoined && state.tokens.length, null, { timeout: 30000 }).catch(() => {}); erg.neuGeladen = await stand(ef); await pause(300); await beobachten();
  // Übungsende: alle Fenster zeigen es an, die Uhr steht, Eingaben nimmt auch der Server nicht mehr an
  await ul.evaluate(() => window.Debriefing.askEndExercise()); await pause(300); await foto(ul, 'auswahl'); await ul.click('#end-choice-debrief'); await ul.waitForSelector('#debrief-modal:not(.hidden)'); await pause(500);
  const ende = s => s.evaluate(() => `${!document.getElementById('exercise-ended').classList.contains('hidden')},${state.timerRunning}`); erg.ende = await Promise.all([ef, ff, bo].map(ende)); await foto(ef, 'beendet'); await foto(bo, 'beendet_beamer');
  const ereignisse = await ul.evaluate(() => state.debrief.events.length);
  await ff.evaluate(() => { const t = state.tokens.find(t => t.uid === 'e_v1'); t.lat += .001; broadcastLiveSync('TOKEN_MOVED', { uid: t.uid, lat: t.lat, lng: t.lng, final: true }); broadcastLiveSync('VEHICLE_STATUS_CHANGED', { vehicleId: 'h_v2', status: 4 }); }); await pause(400);
  erg.abgelehnt = await ul.evaluate(n => state.debrief.events.length === n && state.vehicleStatuses.h_v2 !== 4, ereignisse) && await ff.evaluate(() => { const m = state.drawings[0].points[0]; return Math.abs(state.tokens.find(t => t.uid === 'e_v1').lat - m.lat) < 1e-6; });
  await ff.reload({ waitUntil: 'domcontentloaded' }); await ff.waitForFunction(() => networkJoined, null, { timeout: 30000 }); await pause(500); erg.endeNeuGeladen = await ende(ff);
  // Auswertung senden und die Übung abschließen: sie schließt sich überall
  await ul.evaluate(() => document.getElementById('debrief-share').click()); await pause(700); const auswertung = s => s.evaluate(() => !document.getElementById('debrief-modal').classList.contains('hidden')); erg.gesendet = await Promise.all([ef, ff, bo].map(auswertung));
  await ul.evaluate(() => document.getElementById('debrief-finish').click()); await pause(300); if (await ul.isVisible('#confirm-dialog')) await ul.click('#confirm-dialog-ok'); await pause(700); erg.geschlossen = await Promise.all([ul, ef, ff, bo].map(auswertung)); erg.danach = await Promise.all([ef, ff, bo].map(ende));
  // Bleibt eine Auswertung doch einmal offen, liegt der nächste Alarm trotzdem obenauf
  await ef.evaluate(() => document.getElementById('debrief-modal').classList.remove('hidden')); await alarm('Zweiter Brand'); await ul.click('#confirm-dialog-cancel'); await ausloesen(['h_v1']); erg.alarmOben = !(await auswertung(ef));
  erg.neueAuswertung = await ul.evaluate(() => state.debrief.events.filter(e => e.type === 'ALARM_RECEIVED').length);
  await alarm('Dritter Brand'); await ul.click('#confirm-dialog-cancel'); await ausloesen(['h_v1', 'h_v2']); erg.neueAuswertung += `,${await ul.evaluate(() => `${state.debrief.events.filter(e => e.type === 'ALARM_RECEIVED').length},${state.debrief.events[0].type}`)}`;
  // Langer Lagetext: Bestätigen bleibt erreichbar, und der nächste Einsatz übernimmt nur die Meldung ohne den Kopf der Alarmierung
  const LANG = Array.from({ length: 60 }, (_, i) => `Zeile ${i + 1} der Meldung`).join('\n'), lage = () => ul.evaluate(() => { document.getElementById('btn-new-mission').click(); const t = document.getElementById('nm-notes').value; closeNewMissionModal(); return t; });
  erg.lageOhneText = await lage(); await alarm('Vierter Brand'); await ul.click('#confirm-dialog-cancel'); await ul.evaluate(t => { document.getElementById('nm-notes').value = t; }, LANG); await ausloesen(['h_v1', 'h_v2']); erg.lageBleibt = await lage() === LANG;
  erg.lageSzenario = await ul.evaluate(() => { const s = getBuiltInPresets()[0]; openScenarioInMissionModal({ ...s, dispatch: { ...s.dispatch, notes: document.getElementById('scenario-notes-textarea').value } }, 'preview'); const t = document.getElementById('nm-notes').value; closeNewMissionModal(); return t.startsWith('Zeile 1 '); });
  await ef.evaluate(() => { document.getElementById('btn-communication-report').click(); document.getElementById('communication-report-cancel')?.click(); }); // legt das Meldungsfenster an
  erg.erreichbar = []; for (const [breite, hoehe] of [[1366, 641], [390, 600]]) { await ef.setViewportSize({ width: breite, height: hoehe }); await pause(200); for (const [fenster, text, knopf] of [['student-alarm-modal', 'student-alarm-notes', 'btn-confirm-student-alarm'], ['student-control-center-modal', 'student-control-center-message-text', 'btn-confirm-control-center-message'], ['assignment-receive-modal', 'assignment-popup-text', 'assignment-popup-confirm'], ['communication-report-receive-modal', 'communication-report-receive-text', 'communication-report-receive-close']]) { const da = await ef.evaluate(([f, t, k, lang]) => { const d = document.getElementById(f), b = document.getElementById(k), vorher = d.classList.contains('hidden'); document.getElementById(t).textContent = lang; d.classList.remove('hidden'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(), oben = d.firstElementChild.getBoundingClientRect().top; const ok = oben >= 0 && r.bottom <= innerHeight + 1 && b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); if (vorher) d.classList.add('hidden'); return ok; }, [fenster, text, knopf, LANG]); if (!da) erg.erreichbar.push(`${fenster} ${breite}`); } } await ef.setViewportSize({ width: 1366, height: 641 }); await foto(ef, 'lang');
  // Der Beamer folgt dem Einheitsführer und zeigt auch das Fahrzeug des Fahrzeugführers mit richtigem Status
  await ul.evaluate(() => { const m = state.map.getCenter(), t = { uid: 'e_fremd', symbolId: 'dlk23', vehicleId: 'h_v2', lat: m.lat, lng: m.lng - .001, label: '2-33-1', rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); renderAllTokens(); });
  await ff.evaluate(() => { setVehicleStatus(3, { vehicleId: 'h_v2' }); setVehicleStatus(4, { vehicleId: 'h_v2' }); }); await pause(700); erg.fremderStatus = (await Promise.all([ul, ef, bo].map(s => s.evaluate(() => document.querySelector('#tokens-layer [data-uid="e_fremd"]')?.textContent.match(/S\d/)?.[0])))).join();
  // Leiterbewegung und Platzbedarf lassen sich zurücknehmen
  erg.leiter = await ul.evaluate(() => { const m = state.map.getCenter(), t = { uid: 'e_dlk', symbolId: 'dlk23', lat: m.lat, lng: m.lng + .001, label: 'DLK', rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); renderAllTokens(); selectToken('e_dlk'); const feld = document.getElementById('inp-token-ladder-side'), lies = () => state.tokens.find(x => x.uid === 'e_dlk').ladderSide || '-'; feld.value = [...feld.options].map(o => o.value).filter(Boolean)[0]; feld.dispatchEvent(new Event('change', { bubbles: true })); const gesetzt = lies(); undoLastStep(); return [gesetzt !== '-', lies()].join(); });
  // Szenario: zum Alarmieren gilt die aktuelle Zeit, beim Bearbeiten die gespeicherte
  erg.zeit = await ul.evaluate(() => { const s = { ...getBuiltInPresets()[0], dispatch: { ...getBuiltInPresets()[0].dispatch, datetime: '2020-01-02T03:04' } }; return ['preview', 'edit'].map(art => { openScenarioInMissionModal(s, art); const wert = state.missionDraft.datetime; closeNewMissionModal(); return wert.slice(0, 4) === '2020'; }).join(); });
  // Fixierte Karte bleibt nach dem Neuladen fixiert
  await pause(300); await ul.evaluate(() => { if (!state.mapLocked) toggleMapLock(); }); await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.dispatch.keyword, null, { timeout: 30000 }); await pause(300); erg.fixiert = await ul.evaluate(() => state.mapLocked && !state.map.dragging.enabled());
  for (const s of [ul, ef, ff, bo]) await s.context().close();
  return erg;
}
// Übung nur mit Übungsleitung und einem Fahrzeugführer, später kommt ein Einsatzleiter dazu und fällt aus.
async function vertretung(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {};
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz, optionen) => {
    const context = await browser.newContext(optionen), seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`vertretung: ${e.message}`));
    await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); }, [`ffw_trainer_token_v1_${sessionCode}`, rolle === 'trainer' ? trainerToken : '']);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const foto = async (s, name) => { if (bild) { await pause(400); await s.screenshot({ path: path.join(bild, `vertretung_${name}.png`) }); } };
  const ipad = { viewport: { width: 1194, height: 790 }, hasTouch: true, isMobile: true }, [ul, tn] = await Promise.all([fenster('trainer', '', ipad), fenster('student', '&username=Robin', { viewport: { width: 393, height: 760 }, hasTouch: true, isMobile: true })]);
  const zuordnen = async (s, role, targetId) => { const id = await s.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(m => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, ...m })), { participantId: id, role, targetId }); await s.waitForFunction(r => window.planRoleAssignments.own()?.role === r, role); };
  await zuordnen(tn, 'vehicle_leader', 'h_v1');
  await ul.evaluate(() => document.getElementById('btn-new-mission').click()); await ul.waitForSelector('#new-mission-modal:not(.hidden)');
  await ul.evaluate(() => { document.getElementById('nm-address').value = state.missionDraft.address = state.missionDraft.lastGeocodedAddress = 'Testweg 1'; document.getElementById('nm-keyword').value = 'Brand'; document.getElementById('nm-alarm-level').value = 'B2'; state.missionDraft.vehicleIds = ['h_v1', 'h_v2', 'h_v3']; state.missionDraft.unitIds = []; return executeAlarmFromNewMissionModal(); });
  await tn.waitForSelector('#student-alarm-modal:not(.hidden)'); await tn.tap('#btn-confirm-student-alarm'); await pause(300);
  const lage = async s => { if (await s.evaluate(() => document.body.dataset.mobileView !== 'dispatch')) await s.locator('#phone-nav button', { hasText: 'Lage' }).tap(); await pause(300); };
  const offen = s => s.evaluate(() => [...document.querySelectorAll('#trainer-open-list > .rounded-lg')].map(e => e.querySelector('button')?.textContent || '·').join());
  const tippe = async knopf => { const b = ul.locator('#trainer-open-list button', { hasText: knopf }); await b.scrollIntoViewIfNeeded(); await b.tap(); };
  const offenIst = (wert, s = ul) => s.waitForFunction(w => [...document.querySelectorAll('#trainer-open-list > .rounded-lg')].map(e => e.querySelector('button')?.textContent || '·').join() === w, wert, { timeout: 6000 }).then(() => true, async () => `${wert} erwartet, ${await offen(s)}`);
  // Status: besetztes Fahrzeug nicht antippbar, einzelnes und alle übrigen der Einheit
  await lage(ul); erg.antippbar = await ul.evaluate(() => [...document.querySelectorAll('#vehicle-status-overview [data-status-vehicle]')].map(e => e.dataset.statusVehicle).join());
  await ul.locator('[data-status-vehicle="h_v2"]').tap(); await ul.locator('#vehicle-status-options button').nth(2).tap(); erg.staerke = await ul.isVisible('#vehicle-status-strength'); await foto(ul, 'status'); await ul.tap('#btn-send-vehicle-status');
  await tn.waitForFunction(() => state.vehicleStatuses.h_v2 === 3);
  await ul.locator('[data-status-vehicle^="unit:"]').tap(); await ul.locator('#vehicle-status-options button').nth(3).tap(); await foto(ul, 'status_alle'); await ul.tap('#btn-send-vehicle-status');
  erg.status = await tn.waitForFunction(() => state.vehicleStatuses.h_v2 === 4 && state.vehicleStatuses.h_v3 === 4).then(() => true, () => false); await foto(ul, 'kraefte');
  // Auftrag der Übungsleitung, Bestätigung, Erledigtmeldung
  await ul.locator('#phone-nav button', { hasText: 'Auftrag' }).tap(); await ul.fill('#assignment-text', 'Riegelstellung aufbauen'); await foto(ul, 'auftrag'); await ul.locator('#assignment-compose-form button', { hasText: 'Auftrag senden' }).tap();
  await tn.waitForSelector('#assignment-receive-modal:not(.hidden)'); await foto(tn, 'tn_auftrag'); erg.von = await tn.textContent('#assignment-popup-meta'); erg.laeuft = await offenIst('·');
  await tn.tap('#assignment-popup-confirm'); await tn.locator('#phone-stack button', { hasText: 'Erledigt' }).tap(); await tn.fill('#assignment-complete-text', 'Riegelstellung steht'); await tn.locator('#assignment-complete-form button', { hasText: 'senden' }).tap();
  erg.erledigt = await offenIst('Bestätigen');
  // Meldung aufwärts geht an die Übungsleitung
  await tn.evaluate(() => document.getElementById('btn-communication-report').click()); erg.an = await tn.textContent('#communication-report-to'); await tn.fill('#communication-report-text', 'Brauchen Atemschutz'); await tn.locator('#communication-report-form button', { hasText: 'Senden' }).tap();
  erg.meldung = await offenIst('Bestätigen,Gelesen'); await foto(ul, 'offen');
  await ul.evaluate(() => setMobileView('board')); await pause(400); erg.punkt = await ul.locator('#phone-nav button', { hasText: 'Lage' }).locator('.phone-news').count(); await lage(ul);
  await tippe('Gelesen'); await tippe('Bestätigen'); erg.leer = await offenIst('');
  // Einsatzleiter kommt dazu: kein Auftrag mehr durch die Übungsleitung, sie vertritt aber die Einheit
  const el = await fenster('student', '&username=Kim', { viewport: { width: 1366, height: 900 } }); await zuordnen(el, 'incident_commander', null); await pause(300);
  erg.knopfWeg = await ul.evaluate(() => document.getElementById('btn-assignment-create').classList.contains('hidden'));
  await el.evaluate(() => { document.querySelectorAll('#student-alarm-modal').forEach(m => m.classList.add('hidden')); document.getElementById('btn-assignment-create').click(); });
  erg.empfaenger = await el.evaluate(() => [...document.getElementById('assignment-recipient').options].map(o => o.textContent)); await foto(el, 'el_empfaenger');
  await el.selectOption('#assignment-recipient', 'unit_leader:h_u1'); await el.fill('#assignment-text', 'Drehleiter in Stellung'); await el.locator('#assignment-compose-form button', { hasText: 'Auftrag senden' }).click();
  erg.annehmen = await offenIst('Annehmen'); await foto(ul, 'annehmen'); await tippe('Annehmen'); await offenIst('Erledigt melden');
  // Neuladen der Übungsleitung: Auftrag bleibt offen
  await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 30000 }); erg.neugeladen = await offenIst('Erledigt melden'); await lage(ul);
  await tippe('Erledigt melden'); await ul.fill('#assignment-complete-text', 'Leiter steht'); await ul.locator('#assignment-complete-form button', { hasText: 'senden' }).tap();
  erg.elErfaehrt = await el.waitForFunction(() => document.getElementById('assignment-popup-completion-text')?.textContent === 'Leiter steht', null, { timeout: 5000 }).then(() => true, () => false);
  // Einsatzleiter fällt aus und wird vertreten: Seine Erledigtmeldung geht an die Übungsleitung
  await el.context().close(); await ul.waitForFunction(() => window.planRoleNetwork.connectedIds().length === 1); await ul.evaluate(() => { const jetzt = Date.now; Date.now = () => jetzt() + 21000; window.planCommunication.refreshUi(); }); // Wartezeit von 20 Sekunden
  erg.getrennt = await offenIst('Vertreten,·'); await foto(ul, 'getrennt'); await tippe('Vertreten'); await ul.locator('#confirm-dialog button', { hasText: 'Vertreten' }).tap();
  erg.uebernommen = await offenIst('Abschließen'); await foto(ul, 'abschliessen'); await tippe('Abschließen'); erg.ende = await offenIst('');
  // Nachalarm: Eintreffen steht im Debriefing
  await ul.evaluate(() => { const senden = broadcastLiveSync; broadcastLiveSync = (typ, inhalt) => senden(typ, typ === 'REALARM_REQUESTED' ? { ...inhalt, seconds: 1 } : inhalt); startTrainerSituationRealarm({ unitIds: [], vehicleIds: ['h_v4'], units: {} }, 'Übungsleitung', { type: 'realarm', time: '12:00:00', actor: 'Übungsleitung', vehicleIds: ['h_v4'], unitIds: [], units: {} }, null); });
  await ul.waitForFunction(() => state.dispatch.vehicleIds.includes('h_v4'), null, { timeout: 6000 }); await pause(500);
  erg.debrief = await ul.evaluate(() => state.debrief.events.map(e => `${e.type}|${e.actor}|${e.label}`)); await foto(ul, 'ende');
  await ul.context().close(); await tn.context().close();
  return erg;
}
// Einheitsführer kommt dazu, während der Fahrzeugführer noch einen Auftrag des Einsatzleiters hat; danach Nachalarm für alle sichtbar.
async function dazugekommen(browser, basis, fehlerImBrowser) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, kopf = { 'Content-Type': 'application/json', 'X-Uebungsleitung-Token': trainerToken };
  await handyOrganisation(basis, trainerToken);
  const antwort = await (await fetch(basis + '/api/organization', { headers: kopf })).json(), organization = antwort.organization || antwort;
  organization.vehicles.push({ ...organization.vehicles[1], id: 'h_v9', callSign: '9-9-9' }); await fetch(basis + '/api/organization', { method: 'PUT', headers: kopf, body: JSON.stringify({ organization }) });
  const fenster = async (rolle, name) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 800 } }), seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`dazugekommen: ${e.message}`));
    await context.addInitScript(([k, v]) => { localStorage.setItem(k, v); }, [`ffw_trainer_token_v1_${sessionCode}`, rolle === 'trainer' ? trainerToken : '']);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}&username=${name}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 }); return seite;
  };
  const [ul, el, ff, ef] = await Promise.all([fenster('trainer', 'UL'), fenster('student', 'EL'), fenster('student', 'FF'), fenster('student', 'EF')]);
  const rolle = async (s, role, targetId) => { const participantId = await s.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(m => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, ...m })), { participantId, role, targetId }); await s.waitForFunction(r => planRoleAssignments.own()?.role === r, role); await pause(200); };
  await rolle(el, 'incident_commander', null); await rolle(ff, 'vehicle_leader', 'h_v1');
  await ul.evaluate(() => document.getElementById('btn-new-mission').click()); await ul.waitForSelector('#new-mission-modal:not(.hidden)');
  await ul.evaluate(() => { document.getElementById('nm-address').value = state.missionDraft.address = state.missionDraft.lastGeocodedAddress = 'Testweg 1'; document.getElementById('nm-keyword').value = 'Brand'; document.getElementById('nm-alarm-level').value = 'B2'; state.missionDraft.vehicleIds = ['h_v1', 'h_v2']; state.missionDraft.unitIds = []; return executeAlarmFromNewMissionModal(); });
  for (const s of [el, ff, ef]) { await s.waitForSelector('#student-alarm-modal:not(.hidden)'); await s.click('#btn-confirm-student-alarm'); }
  const senden = (s, text) => s.evaluate(text => { planCommunication.openOrderComposer(); document.getElementById('assignment-text').value = text; document.getElementById('assignment-compose-form').requestSubmit(); }, text), knopf = s => s.evaluate(() => { const b = document.getElementById('btn-assignment-create'); return b.disabled ? b.title : 'frei'; });
  await senden(el, 'A'); await ff.waitForSelector('#assignment-receive-modal:not(.hidden)'); await ff.click('#assignment-popup-confirm');
  await rolle(ef, 'unit_leader', 'h_u1'); erg.gesperrt = await knopf(ef);
  // Gleichzeitig gesendet: Der Server lehnt ab, Auftrag und Protokolleintrag verschwinden wieder
  await ef.evaluate(() => { const alt = planOrganization.getOpenOrders; planOrganization.getOpenOrders = () => []; planCommunication.openOrderComposer(); document.getElementById('assignment-text').value = 'B'; document.getElementById('assignment-compose-form').requestSubmit(); planOrganization.getOpenOrders = alt; }); await pause(500);
  erg.abgelehnt = await ef.evaluate(() => [planCommunication.getMessages().length, state.incidentLog.some(e => e.text === 'B')].join());
  await ff.evaluate(() => { document.getElementById('assignment-current-complete').click(); document.getElementById('assignment-complete-form').requestSubmit(); });
  await el.waitForSelector('#assignment-receive-modal:not(.hidden)'); await el.click('#assignment-popup-confirm'); await pause(300); erg.frei = await knopf(ef);
  await senden(ef, 'C'); await ff.waitForSelector('#assignment-receive-modal:not(.hidden)'); erg.angekommen = await ff.textContent('#assignment-popup-text'); await ff.click('#assignment-popup-confirm');
  const uhr = async () => (await Promise.all([ul, el, ef, ff].map(s => s.evaluate(() => { const b = document.querySelector('.phone-alarm b'); return `${b ? /\d+ s/.test(b.textContent) : '-'}/${(document.getElementById('vehicle-status-overview').textContent.match(/Anfahrt/g) || []).length}${document.getElementById('student-alarm-modal').classList.contains('hidden') ? '' : '/Alarmfenster'}`; })))).join(' ');
  await el.evaluate(() => { const alt = broadcastLiveSync; broadcastLiveSync = (typ, inhalt) => alt(typ, typ === 'REALARM_REQUESTED' ? { ...inhalt, seconds: 3 } : inhalt); });
  const nachalarm = id => el.evaluate(id => { state.studentRealarmPending = { unitIds: [], vehicleIds: [id], units: {} }; startStudentRealarm(); }, id);
  await nachalarm('h_v9'); await pause(800); erg.fremd = await uhr(); await pause(3500); erg.da = await uhr();
  await nachalarm('h_v3'); await pause(800); erg.eigen = await uhr();
  await Promise.all([ul, el, ff, ef].map(s => s.context().close()));
  return erg;
}
// Debriefing auf allen Geräten: Bei jedem Ereignis bleibt die Karte sichtbar, und alle Details sind mit dem Finger erreichbar.
const DEBRIEF_GERAETE = [['ipad11', 1194, 703, true], ['ipad_hoch', 834, 1040, true], ['ipad_tabs', 1024, 640, true], ['ipad13', 1366, 890, true], ['notebook', 1366, 650, false], ['pc', 1720, 950, false], ['handy', 390, 664, true], ['handy_quer', 844, 340, true]];
async function debriefAnsicht(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = { maengel: [], karte: {} };
  // Vier Geräte auf einmal: Acht Fenster mit Karte überlasten den Rechner, Klicks bleiben dann hängen
  for (const start of [0, 4]) await Promise.all(DEBRIEF_GERAETE.slice(start, start + 4).map(async ([name, width, height, hasTouch]) => {
    const context = await browser.newContext({ viewport: { width, height }, hasTouch, isMobile: hasTouch, acceptDownloads: true }), ul = await context.newPage(), mangel = text => erg.maengel.push(`${name}: ${text}`);
    ul.setDefaultTimeout(15000); ul.on('pageerror', e => fehlerImBrowser.push(`Debriefing ${name}: ${e.message}`));
    await context.addInitScript(([k, v]) => localStorage.setItem(k, v), [`ffw_trainer_token_v1_${sessionCode}`, trainerToken]);
    await ul.goto(`${basis}/index.html?role=trainer&username=UL`, { waitUntil: 'domcontentloaded' });
    await ul.waitForFunction(() => state.mapAvailable && TACTICAL_SYMBOLS.length > 30 && window.Debriefing, null, { timeout: 30000 });
    await ul.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 900; c.height = 700; const x = c.getContext('2d'); x.fillStyle = '#b45309'; x.fillRect(0, 0, 900, 700); const url = c.toDataURL('image/jpeg');
      const lang = 'Dachstuhl im Vollbrand, zwei Personen am Fenster im zweiten Obergeschoss, Treppenraum verraucht. '.repeat(6);
      Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'B3 – Wohnungsbrand', address: 'Testweg 1', units: { hlf20: 2, dlk23: 1 } } });
      Debriefing.record('STATUS_REPORT_ADDED', { text: lang, incidentLog: [{ type: 'status', text: lang, actor: 'Alex' }] }, 'Alex');
      Debriefing.record('MANUAL_REVEAL', { label: 'Erkundungsbild aufgedeckt.', image: { url, label: 'Rückseite' } });
      state.windAngle = 270; state.windSpeed = 40; state.weatherId = 'heavy_rain'; state.temperature = 8; broadcastLiveSync('WIND_UPDATED', {}); broadcastLiveSync('WEATHER_UPDATED', {}); window.dispatchEvent(new Event('pagehide'));
      for (let i = 0; i < 14; i++) Debriefing.record('REALARM_REQUESTED', { vehicleIds: [], units: { hlf20: 1 }, seconds: 60 });
      Debriefing.openDebriefing();
    });
    await pause(900); const cdp = await context.newCDPSession(ul);
    const wischen = async (selector, weg) => {
      const punkt = await ul.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(), oben = Math.max(r.top, 0), unten = Math.min(r.bottom, innerHeight); return [r.left + r.width / 2, unten - oben > 40 ? oben + (unten - oben) * .6 : innerHeight * .85]; }, selector);
      if (hasTouch) {
        const finger = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: punkt[0], y }] }), strecke = Math.min(weg, punkt[1] - 5);
        await finger('touchStart', punkt[1]); for (let n = 1; n <= 8; n++) { await finger('touchMove', punkt[1] - strecke * n / 8); await pause(16); } await finger('touchEnd');
      } else { await ul.mouse.move(...punkt); await ul.mouse.wheel(0, weg); } await pause(150);
    };
    const karte = () => ul.evaluate(() => { const r = document.getElementById('debrief-replay-map').getBoundingClientRect(), k = document.elementFromPoint(r.left + r.width / 2, Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2))); return [Math.round(Math.min(r.right, innerWidth) - Math.max(r.left, 0)), Math.round(Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)), !!k?.closest('#debrief-replay-map')]; });
    const anzahl = await ul.evaluate(() => state.debrief.events.length);
    for (let i = 0; i < Math.min(anzahl, 6); i++) {
      const eintrag = ul.locator('#debrief-timeline .debrief-event').nth(i); await eintrag.scrollIntoViewIfNeeded(); if (!await (hasTouch ? eintrag.tap({ timeout: 8000 }) : eintrag.click({ timeout: 8000 })).then(() => true, () => false)) { mangel(`Ereignis ${i + 1} lässt sich nicht antippen`); break; } await pause(150);
      const [b, h, frei] = await karte(); erg.karte[name] = Math.min(erg.karte[name] || 1e9, h); if (b < 280 || h < (height < 500 ? 150 : 220) || !frei) mangel(`Ereignis ${i + 1}: Karte ${b}×${h}${frei ? '' : ' verdeckt'}`);
      if (bild && [1, 2, 3].includes(i)) await ul.screenshot({ path: `${bild}/db_${name}_${i}.png` });
      if (i === 3 && !await ul.evaluate(() => { const t = document.getElementById('debrief-detail').textContent; return /Bis zur ÄnderungWind: SW \(225°\), 10 km\/hWetter: Trocken, 18 °C/.test(t.replace(/\s*\n\s*/g, '')) && /Bisheriger Wind galt/.test(t); })) mangel('Bedingungen vor der Windänderung fehlen');
      // Alles aufklappen und bis ans Ende wischen
      for (const auf of await ul.locator('#debrief-detail summary').all()) await auf.evaluate(e => e.click());
      let erreicht = false; for (let n = 0; n < 25 && !erreicht; n++) { erreicht = await ul.evaluate(() => { const e = [...document.querySelectorAll('#debrief-detail .debrief-detail-field')].at(-1), r = e.getBoundingClientRect(), o = document.elementFromPoint(r.left + 20, r.bottom - 4); return r.bottom <= innerHeight && !!o && e.contains(o); }); if (!erreicht) await wischen('#debrief-detail', 300); }
      if (!erreicht) mangel(`Ereignis ${i + 1}: Ende der Details nicht erreichbar`);
      const nachher = await karte(); if (nachher[1] < 140 || !nachher[2]) mangel(`Ereignis ${i + 1}: Karte beim Lesen der Details weg (${nachher})`);
      if (bild && i === 3) await ul.screenshot({ path: `${bild}/db_${name}_ende.png` });
    }
    // Bedienung unten und oben: im Fenster und nicht verdeckt
    await ul.evaluate(() => { document.querySelector('.debrief-layout').scrollTop = 0; });
    const knoepfe = await ul.evaluate(() => ['debrief-close', 'debrief-play', 'debrief-range', 'debrief-finish', 'debrief-view-2d', 'debrief-view-3d'].filter(id => { const e = document.getElementById(id); let r = e.getBoundingClientRect(); const o = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.top < 0 || r.bottom > innerHeight || r.right > innerWidth || !(e === o || e.contains(o)); }));
    if (knoepfe.length) mangel(`nicht erreichbar: ${knoepfe}`);
    await context.close();
  }));
  return erg;
}
// Update: Hinweis, Neuerungen und Aktualisieren im Browser, mit eigenem Server samt Startprogramm und nachgebautem GitHub.
// Fahrzeuge als Körper in der 3D-Ansicht (public/vehicle_models_3d.js)
async function fahrzeugkoerper(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = {}, ort = [50.93585, 6.9479];
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } }), seite = await context.newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`Körper: ${e.message}`));
  await context.addInitScript(([k, v]) => localStorage.setItem(k, v), [`ffw_trainer_token_v1_${sessionCode}`, trainerToken]);
  await seite.goto(`${basis}/index.html?sync=network&role=trainer&session=${sessionCode}`, { waitUntil: 'domcontentloaded' }); await seite.waitForFunction(() => networkJoined && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
  await seite.evaluate(([lat, lng]) => {
    state.map.setView([lat, lng], 20, { animate: false }); const an = (nord, ost) => ({ lat: lat + nord / 111320, lng: lng + ost / 70150 });
    for (const [uid, symbolId, ...wo] of [['b_hlf', 'hlf20', 0, 0], ['b_rtw', 'rtw', 11, 9], ['b_dlk', 'dlk', -9, -9], ['b_elw', 'elw1', 9, -9]]) { const token = { uid, symbolId, ...an(...wo), label: uid, note: '', rotation: 20, scale: 1, hidden: uid === 'b_rtw', revealMode: 'manual' }; state.tokens.push(token); broadcastLiveSync('TOKEN_ADDED', { token }); }
    state.drawings.push({ id: 'b_linie', type: 'line', color: '#2563eb', width: 4, points: [an(14, 0), an(-14, 0)] }); renderAllTokens(); enterPrototype3d();
  }, ort);
  await seite.waitForFunction(() => state.map3d?.isStyleLoaded() && document.querySelectorAll('#map-3d .as-outline').length === 4, null, { timeout: 30000 }).catch(() => {});
  await seite.evaluate(ort => state.map3d.jumpTo({ center: [ort[1], ort[0]], zoom: 20.2, pitch: 55, bearing: 20 }), ort); await pause(1200);
  const koerper = () => seite.evaluate(() => [...document.querySelectorAll('#map-3d .as-model')].map(e => e.dataset.uid).sort().join());
  // Bildpunkt der Karte oben am Körper, wo der flache Umriss nicht hinreicht
  const oben = () => seite.evaluate(() => { const r = state.map3dMarkers.get('b_hlf').getElement().querySelector('.token-grip polygon').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * 0.25]; });
  const farbe = punkt => seite.evaluate(([x, y]) => new Promise(ok => { const karte = state.map3d, flaeche = karte.getCanvas(), r = flaeche.getBoundingClientRect(); karte.once('render', () => { const gl = karte.painter.context.gl, q = flaeche.width / flaeche.clientWidth, wert = new Uint8Array(4); gl.readPixels(Math.round((x - r.x) * q), Math.round(flaeche.height - (y - r.y) * q), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, wert); ok([...wert].slice(0, 3)); }); karte.triggerRepaint(); }), punkt);
  const maske = () => seite.evaluate(() => document.querySelectorAll('#map3d-vehicle-mask polygon').length), anders = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 30);
  // Jeder mitgelieferte Typ hat eine eigene Form; eigene Typen brauchen Maße und behalten ihre Farbe
  erg.ohneForm = await seite.evaluate(() => TACTICAL_SYMBOLS.filter(s => s.category === 'vehicles' && planVehicleModels.choose(s)?.type !== s.id).map(s => s.id).join());
  erg.eigene = await seite.evaluate(() => { const typ = (length, width) => planVehicleModels.choose({ id: 'eigener_typ', category: 'vehicles', dimensions: length ? { length, width } : null, svg: '<rect fill="#1d4ea8" stroke="#15191F" stroke-width="1.6"/>' }); return [typ(4.5, 1.9), typ(6, 2), typ(9, 2.5), typ()].map(t => t && `${t.type}${t.color}`).join(); });
  erg.typen = await koerper(); erg.maske = await maske(); if (bild) await seite.screenshot({ path: `${bild}/koerper.png` });
  const punkt = await oben(), mit = await farbe(punkt);
  await seite.click('#btn-map-3d-models'); await pause(300); const ohne = await farbe(punkt); erg.aus = [await koerper(), await maske(), anders(mit, ohne)];
  await seite.click('#btn-map-3d-models'); await pause(300); erg.wiederAn = !anders(mit, await farbe(punkt));
  await seite.mouse.click(...punkt); await pause(300); erg.gewaehlt = await seite.evaluate(() => state.selected3dId);
  // Der Körper folgt schon während des Ziehens
  await seite.mouse.move(...punkt); await seite.mouse.down(); await seite.mouse.move(punkt[0] - 60, punkt[1] + 60, { steps: 5 }); await seite.mouse.move(punkt[0] - 110, punkt[1] + 130, { steps: 5 }); await pause(250);
  erg.gezogen = [!anders(mit, await farbe([punkt[0] - 110, punkt[1] + 130])), !anders(ohne, await farbe(punkt))]; await seite.mouse.up(); await pause(400);
  const danach = await oben(); erg.versatz = Math.round(Math.hypot(danach[0] - punkt[0] + 110, danach[1] - punkt[1] - 130));
  // Präsentation zeigt keine verdeckten Fahrzeuge, auch nicht als Körper
  erg.praesentation = await seite.evaluate(() => { document.body.classList.add('presentation-mode'); refresh3dTacticalContent(); const da = vehicleModelItems().length; document.body.classList.remove('presentation-mode'); refresh3dTacticalContent(); return [da, vehicleModelItems().length]; });
  // Herausgezoomt bleiben die Körper gleich groß und antippbar, ohne Körper kommt die Seitenansicht
  erg.weit = []; for (const zoom of [18.4, 16, 13]) { await seite.evaluate(zoom => state.map3d.jumpTo({ zoom }), zoom); await pause(400); const p = await oben(), b = await seite.evaluate(() => { const r = state.map3dMarkers.get('b_dlk').getElement().querySelector('.token-grip polygon').getBoundingClientRect(); return Math.round(r.width); }), an = await farbe(p); await seite.click('#btn-map-3d-models'); await pause(250); const aus = [await koerper(), await seite.evaluate(() => !!state.map3dMarkers.get('b_hlf').getElement().querySelector('.token-box').offsetWidth), anders(an, await farbe(p))].join(); await seite.click('#btn-map-3d-models'); await pause(250); erg.weit.push([await koerper(), b, aus]); }
  await seite.evaluate(ort => { select3dItem('token', 'b_elw'); state.map3d.jumpTo({ center: [ort[1], ort[0]], zoom: 20.2 }); }, ort); await pause(800);
  // Ersatzkarte: Der Kartenstil wird ausgetauscht, die Körper bleiben
  await seite.evaluate(() => state.map3d.setStyle({ version: 8, sources: {}, layers: [{ id: 'grund', type: 'background', paint: { 'background-color': '#ffffff' } }] }, { diff: false }));
  await seite.waitForFunction(() => state.map3d.getLayer('plan-vehicle-models'), null, { timeout: 10000 }).catch(() => {}); await pause(500); erg.ersatz = anders([255, 255, 255], await farbe(await oben()));
  // Übrige Zeichen als Schilder auf einem Pfosten: Bild da, am Schild antippbar und ziehbar, Strahlrohr dreht mit der Karte, in der Draufsicht mittig
  await seite.evaluate(([lat, lng]) => {
    const an = (nord, ost) => ({ lat: lat + nord / 111320, lng: lng + ost / 70150 }), neu = [['b_trupp', 'trupp', 0, 8], ['b_rohr', 'crohr', 3, 14], ['b_feuer', 'vollbrand', 13, -6]];
    for (const [uid, symbolId, ...wo] of neu) { const token = { uid, symbolId, ...an(...wo), label: uid, note: '', rotation: 0, scale: 1 }; state.tokens.push(token); broadcastLiveSync('TOKEN_ADDED', { token }); } renderAllTokens(); refresh3dTacticalContent();
  }, ort); await pause(900);
  const schild = uid => seite.evaluate(uid => { const el = state.map3dMarkers.get(uid).getElement(), grip = el.querySelector('.as-model .token-grip polygon'), b = el.getBoundingClientRect(); if (!grip) return null; const r = grip.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, hoch: Math.round(b.y - r.bottom), mitte: Math.round(b.y - r.y - r.height / 2), breit: r.width > r.height }; }, uid);
  const [trupp, feuer, rohr] = [await schild('b_trupp'), await schild('b_feuer'), await schild('b_rohr')]; if (bild) await seite.screenshot({ path: `${bild}/schilder.png` });
  erg.schilder = [trupp?.hoch > 20, Math.abs(feuer?.hoch) <= 4, !anders([220, 38, 38], await farbe([trupp.x, trupp.y + 4]))];
  await seite.mouse.click(trupp.x, trupp.y); await pause(200); erg.schilder.push(await seite.evaluate(() => state.selected3dId === 'b_trupp'));
  await seite.mouse.move(trupp.x, trupp.y); await seite.mouse.down(); await seite.mouse.move(trupp.x + 30, trupp.y - 20, { steps: 4 }); await seite.mouse.move(trupp.x + 60, trupp.y - 40, { steps: 4 }); await pause(200); await seite.mouse.up(); await pause(400);
  const nachher = await schild('b_trupp'); erg.schilder.push(Math.hypot(nachher.x - trupp.x - 60, nachher.y - trupp.y + 40) < 10);
  await seite.evaluate(() => state.map3d.jumpTo({ bearing: 0 })); await pause(300); const quer = await schild('b_rohr'); await seite.evaluate(() => state.map3d.jumpTo({ bearing: 90 })); await pause(300); const laengs = await schild('b_rohr'); erg.schilder.push(quer.breit && !laengs.breit);
  await seite.evaluate(() => state.map3d.jumpTo({ pitch: 0, bearing: 0 })); await pause(300); erg.schilder.push(Math.abs((await schild('b_trupp')).mitte) <= 6);
  // Brände und Schläuche: Flammen bewegen sich, ohne dass sich über der Karte etwas ändert (sonst verliert Safari das Antippen); der Schlauch ist im SVG
  // unsichtbar, aber antippbar, erscheint in seiner Farbe auf der Karte und wird ohne Körper wieder gezeichnet
  await seite.evaluate(([lat, lng]) => {
    const an = (nord, ost) => ({ lat: lat + nord / 111320, lng: lng + ost / 70150 }); state.windAngle = 270; state.windSpeed = 30;
    state.tokens = state.tokens.filter(t => t.uid === 'b_feuer'); Object.assign(state.tokens[0], an(-3, -4)); state.drawings = [{ id: 'b_schlauch', type: 'hose_b', color: '#16A34A', points: [an(-7, -14), an(-7, 14)] }];
    renderAllTokens(); state.map3d.jumpTo({ center: [lng, lat], zoom: 19.6, pitch: 55, bearing: 0 }); refresh3dTacticalContent();
  }, ort); await pause(2500);
  const grün = p => p[1] > 90 && p[1] > p[0] * 1.6 && p[1] > p[2] * 1.4, mitteSchlauch = await seite.evaluate(([lat, lng]) => { const p = state.map3d.project([lng + 5 / 70150, lat - 7 / 111320]), r = document.getElementById('map-3d').getBoundingClientRect(); return { x: r.x + p.x, y: r.y + p.y - 1 }; }, ort);
  if (bild) await seite.screenshot({ path: `${bild}/feuer.png` });
  erg.feuer = [grün(await farbe([mitteSchlauch.x, mitteSchlauch.y])), await seite.evaluate(() => [...document.querySelectorAll('#map3d-drawings > g > path')].every(p => p.getAttribute('opacity') === '0'))];
  erg.feuer.push(await seite.evaluate(async () => { let bilder = 0, dom = 0; const s = new MutationObserver(l => { dom += l.length; }), f = () => { bilder++; }; s.observe(document.getElementById('map-3d'), { childList: true, subtree: true, attributes: true }); state.map3d.on('render', f); await new Promise(r => setTimeout(r, 3000)); state.map3d.off('render', f); s.disconnect(); return bilder > 5 && dom === 0 || `${bilder} Bilder, ${dom} Änderungen`; }));
  const flamme = await schild('b_feuer'), eins = await seite.screenshot({ clip: { x: flamme.x - 30, y: flamme.y - 40, width: 60, height: 60 } }); await pause(500); erg.feuer.push(!eins.equals(await seite.screenshot({ clip: { x: flamme.x - 30, y: flamme.y - 40, width: 60, height: 60 } })));
  await seite.mouse.click(mitteSchlauch.x, mitteSchlauch.y); await pause(200); erg.feuer.push(await seite.evaluate(() => state.selected3dId === 'b_schlauch'));
  await seite.click('#btn-map-3d-models'); await pause(500); erg.feuer.push(await seite.evaluate(() => ![...document.querySelectorAll('#map3d-drawings > g > path')].some(p => p.getAttribute('opacity') === '0'))); await seite.click('#btn-map-3d-models');
  await context.close(); return erg;
}
async function updateAblauf(browser, fehlerImBrowser, bild) {
  const { Installation, github, archiv } = require(path.join(PROJEKT, 'tests', 'update.js')), gh = await github(), inst = new Installation(gh.basis), erg = { maengel: [] }, kontexte = [];
  try {
    const text = '### Neu\n- **Fettes** und `Code` <img src=x onerror="window.boese=1">\n- [Verweis](javascript:alert(1))\n\n### Behoben\n• Zweites\n' + Array.from({ length: 40 }, (_, i) => `- Eintrag ${i}`).join('\n');
    gh.releases = [gh.release('v0.19', archiv('0.19.0', { 'public/marke.txt': 'neu' }), { body: text }), gh.release('v0.18.1', archiv('0.18.1'), { body: '• Zwischenversion' })];
    await inst.starten(); await inst.ruf('POST', '/search');
    const fenster = async (rolle, name, optionen) => {
      const kontext = await browser.newContext(optionen), seite = await kontext.newPage(); kontexte.push(kontext); seite.on('pageerror', e => fehlerImBrowser.push(`Update: ${e.message}`));
      if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [inst.code, inst.token]);
      await seite.goto(rolle === 'start' ? inst.basis + '/start.html' : `${inst.basis}/index.html?sync=network&role=${rolle}&session=${inst.code}&username=${name}`, { waitUntil: 'domcontentloaded' });
      if (rolle !== 'start') await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
      return seite;
    };
    const NOTEBOOK = { viewport: { width: 1366, height: 768 } }, HANDY = { viewport: { width: 393, height: 700 }, hasTouch: true, isMobile: true }, TABLET = { viewport: { width: 1194, height: 749 }, hasTouch: true };
    const dialog = async (seite, name) => {
      await seite.locator('#update-install').waitFor({ timeout: 8000 });
      const m = await seite.evaluate(() => { const box = document.querySelector('#update-modal > div').getBoundingClientRect(), body = document.getElementById('update-body'), foot = document.getElementById('update-foot').getBoundingClientRect(), knopf = document.getElementById('update-install').getBoundingClientRect(), r = document.elementFromPoint(knopf.x + knopf.width / 2, knopf.y + knopf.height / 2); body.scrollTop = 1e5;
        return { drin: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && foot.bottom <= innerHeight, frei: r?.id === 'update-install', rollt: body.scrollTop > 0, ueberlauf: body.scrollWidth <= body.clientWidth, titel: [...body.querySelectorAll('h3')].map(h => h.firstChild.textContent).join(), listen: body.querySelectorAll('li').length, bilder: body.querySelectorAll('img, a').length, boese: !!window.boese, hoehe: knopf.height }; });
      if (!m.drin || !m.frei || !m.rollt || !m.ueberlauf || m.titel !== 'Neu in 0.19,Neu in 0.18.1' || m.listen !== 44 || m.bilder || m.boese || m.hoehe < 40) erg.maengel.push({ name, ...m });
      await seite.evaluate(() => { document.getElementById('update-body').scrollTop = 0; });
      if (bild) await seite.screenshot({ path: `${bild}/update-${name}.png` });
    };
    // Startseite: nur mit Schlüssel einer hier erstellten Übung
    const fremd = await fenster('start', '', HANDY), start = await fenster('start', '', HANDY);
    await start.evaluate(([c, t]) => { localStorage.setItem('ffw_trainer_token_v1_ABGELAUFEN', 'x'); localStorage.setItem('ffw_trainer_token_v1_' + c, t); }, [inst.code, inst.token]); await start.reload();
    await start.locator('#update-note').click(); await dialog(start, 'startseite'); await start.click('#update-close');
    erg.startseite = [await start.locator('#update-note span').innerText(), await start.locator('#update-modal').isHidden(), await fremd.locator('#update-note').isHidden()];

    const tn = await fenster('student', 'Handy', HANDY);
    for (const [name, optionen] of [['tablet', TABLET], ['smartphone', HANDY], ['mittel', { viewport: { width: 900, height: 700 } }]]) {
      const seite = await fenster('trainer', 'UL', optionen); await seite.waitForFunction(() => window.planUpdate.available() === '0.19', null, { timeout: 8000 });
      if (name === 'mittel') await seite.evaluate(() => document.getElementById('btn-open-update').click());
      else { await seite.waitForFunction(() => !!document.querySelector('[data-nav="more"] .phone-news'), null, { timeout: 5000 }); await seite.click('[data-nav="more"]'); await seite.click('.phone-row:has-text("Update auf 0.19")'); }
      await dialog(seite, name); await seite.context().close(); await pause(300);
    }
    const ul = await fenster('trainer', 'UL', NOTEBOOK); await ul.waitForFunction(() => networkJoined && window.planUpdate.available() === '0.19' && !!document.querySelector('[data-nav="more"] .phone-news'), null, { timeout: 30000 });
    if (bild) await ul.screenshot({ path: `${bild}/update-punkt.png` });
    await tn.click('[data-nav="more"]').catch(() => {}); erg.teilnehmer = await tn.evaluate(() => [document.getElementById('btn-open-update').getClientRects().length, /Update/.test(document.getElementById('phone-sheet-body').textContent), document.querySelectorAll('[data-nav="more"] .phone-news').length].join());

    // Laufender Einsatz sperrt, danach geht es
    const einsatz = stichwort => ul.evaluate(k => { state.dispatch = { ...state.dispatch, keyword: k, address: '' }; updateDispatchHudBanner(); broadcastLiveSync('DISPATCH_UPDATED', { dispatch: canonicalDispatch(state.dispatch) }); }, stichwort);
    await einsatz('B2 – Probe'); await pause(400); await ul.click('[data-nav="more"]'); await ul.click('.phone-row:has-text("Update auf 0.19")'); await ul.waitForFunction(() => /Es läuft ein Einsatz/.test(document.getElementById('update-body').textContent), null, { timeout: 5000 }).catch(() => {});
    erg.gesperrt = await ul.locator('#update-install').isDisabled(); if (bild) await ul.screenshot({ path: `${bild}/update-gesperrt.png` });
    await ul.keyboard.press('Escape'); erg.escape = await ul.locator('#update-modal').isHidden(); await einsatz('');
    await ul.evaluate(() => { const token = { uid: 'upd', symbolId: 'trupp', label: 'upd', lat: state.map.getCenter().lat, lng: state.map.getCenter().lng, rotation: 0, scale: 1, hidden: false, ownerRole: 'trainer' }; state.tokens.push(token); renderAllTokens(); broadcastLiveSync('TOKEN_ADDED', { token }); }); await pause(500);
    await ul.click('[data-nav="more"]'); await ul.click('.phone-row:has-text("Update auf 0.19")'); await dialog(ul, 'notebook');
    await ul.waitForFunction(() => !document.getElementById('update-install').disabled, null, { timeout: 5000 }); await ul.click('#update-install'); if (bild) await ul.screenshot({ path: `${bild}/update-rueckfrage.png` });
    gh.langsam = 1500; await tn.evaluate(() => { window.alteSeite = true; });
    await ul.click('#update-confirm'); await ul.locator('#update-body progress').waitFor(); if (bild) { await pause(700); await ul.screenshot({ path: `${bild}/update-laeuft.png` }); }
    await ul.locator('#update-toast').waitFor({ timeout: 40000 }); erg.fertig = await ul.locator('#update-toast').innerText(); if (bild) await ul.screenshot({ path: `${bild}/update-fertig.png` });
    const wiederDa = s => s.waitForFunction(() => !window.alteSeite && typeof networkJoined !== 'undefined' && networkJoined && state.tokens.some(t => t.uid === 'upd'), null, { timeout: 30000 }).then(() => true, () => false);
    erg.wieder = [await wiederDa(ul), await wiederDa(tn), (await inst.version()).version];
    erg.danach = await ul.evaluate(() => [window.planUpdate.available(), document.querySelectorAll('[data-nav="more"] .phone-news').length].join());
    // Fehlgeschlagenes Update: Der Dialog bleibt offen und nennt den Grund
    gh.langsam = 0; gh.releases = [gh.release('v0.20', archiv('0.20.0', { 'server/server.js': 'process.exit(3);' }))]; await inst.stoppen(); await inst.starten(); await inst.ruf('POST', '/search');
    await ul.waitForFunction(() => networkJoined, null, { timeout: 20000 }); await ul.evaluate(() => { window.planUpdate.open(); }); await ul.waitForFunction(() => document.getElementById('update-install') && !document.getElementById('update-install').disabled, null, { timeout: 8000 });
    await ul.click('#update-install'); await ul.click('#update-confirm');
    erg.zurueck = await ul.waitForFunction(() => /auf 0\.20 ist fehlgeschlagen, Version 0\.19 wurde wiederhergestellt/.test(document.getElementById('update-body')?.textContent || ''), null, { timeout: 40000 }).then(() => true, () => false);
    if (bild) await ul.screenshot({ path: `${bild}/update-fehlgeschlagen.png` });
    return erg;
  } finally { await Promise.all(kontexte.map(k => k.close().catch(() => {}))); await inst.aufraeumen(); gh.ende(); }
}

async function handyOrganisation(basis, trainerToken) {
  const staerke = { leaders: 1, crew: 5, pa: 4 }, fahrzeug = (id, symbolId, callSign) => ({ id, symbolId, callSign, leaderEnabled: id !== 'h_v0', defaultStrength: staerke });
  const organization = { incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: 'h_v0' }, vehicles: [fahrzeug('h_v0', 'elw1', '1-11-1'), fahrzeug('h_v1', 'hlf20', '2-44-1'), fahrzeug('h_v2', 'dlk23', '2-33-1'), fahrzeug('h_v3', 'lf10', '2-42-1'), fahrzeug('h_v4', 'elw1', '2-11-1')], units: [{ id: 'h_u1', name: 'Löschzug Musterstadt-West (LZ 2)', type: 'Löschzug', vehicleIds: ['h_v1', 'h_v2', 'h_v3', 'h_v4'], leaderEnabled: true }] };
  return (await fetch(basis + '/api/organization', { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Uebungsleitung-Token': trainerToken }, body: JSON.stringify({ organization }) })).status;
}
function handyHilfen(erg, bild) {
  const knopf = (s, name) => s.locator('#phone-nav button, #phone-sheet button, #phone-stack button', { hasText: name }).first();
  const tippen = async (s, was) => { await (typeof was === 'string' && !was.startsWith('#') ? knopf(s, was) : s.locator(was)).tap({ timeout: 5000 }); await pause(200); };
  const leiste = s => s.locator('#phone-nav button').allInnerTexts().then(t => t.map(x => x.trim()).join());
  const foto = async (s, name) => { if (bild) await s.screenshot({ path: `${bild}/handy_${name}.png` }); };
  // Nichts ragt aus dem Bild, Knöpfe sind groß genug, frei erreichbar und überdecken sich nicht
  const schau = async (s, name) => {
    await foto(s, name);
    const m = await s.evaluate(() => {
      const frei = e => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden'; }, offen = [...document.querySelectorAll('.fixed.inset-0')].filter(frei).pop();
      const ansicht = document.body.dataset.mobileView, tablet = document.body.classList.contains('tablet-view'), bereich = offen ? [...offen.querySelectorAll('button:not(:disabled), select, textarea')] : [...document.querySelectorAll(`#phone-top button, #phone-mission, #phone-nav button, ${tablet ? '#right-inspector button, #left-sidebar button, #phone-stack button, #map-corner button, #map-3d-controls button, #drawing-toolbar button' : ansicht === 'dispatch' ? '#right-inspector button' : ansicht === 'symbols' ? '#left-sidebar button' : '#phone-stack button, #map-corner button, #map-3d-controls button, #drawing-toolbar button, #measure-toolbar button'}`)];
      return bereich.filter(frei).flatMap(e => {
        const r = e.getBoundingClientRect(), text = (e.innerText || e.title || e.id).trim().slice(0, 24), aus = [];
        const reihe = e.closest('#phone-forces, #drawing-toolbar, .overflow-x-auto'), rollt = e.closest('.overflow-y-auto, .overflow-auto, .dialog-panel, #phone-sheet > div') || offen;
        if (!reihe && (r.left < -1 || r.right > innerWidth + 1)) aus.push(`${text}: ragt hinaus`);
        if (Math.min(r.width, r.height) < (e.closest('.dialog-close') ? 36 : 43)) aus.push(`${text}: nur ${Math.round(r.width)}×${Math.round(r.height)}`);
        const x = r.x + r.width / 2, y = r.y + r.height / 2, oben = document.elementFromPoint(x, y);
        if (x < innerWidth && x > 0 && y > 0 && y < innerHeight && !rollt && !e.contains(oben) && !(reihe && !reihe.contains(oben) && x > reihe.getBoundingClientRect().right)) aus.push(`${text}: verdeckt von ${oben?.id || oben?.className}`);
        return aus;
      }).concat(document.documentElement.scrollWidth > innerWidth ? ['Seite rollt seitlich'] : []);
    });
    erg.maengel.push(...m.map(x => `${name}: ${x}`));
  };
  return { tippen, leiste, foto, schau };
}
async function smartphoneAblauf(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = { maengel: [] };
  erg.organisation = await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz, width = 1280, height = 850) => {
    const seite = await (await browser.newContext({ viewport: { width, height }, ...(rolle === 'student' ? { hasTouch: true, isMobile: true, deviceScaleFactor: bild ? 2 : 1 } : {}) })).newPage();
    seite.setDefaultTimeout(20000);
    seite.on('pageerror', e => fehlerImBrowser.push(`Smartphone: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ul = await fenster('trainer', '');
  const [el, eh, ff, ohne] = await Promise.all([['Leitung', 402, 714], ['Einheit', 390, 664], ['Fahrzeug', 360, 560], ['Neu', 402, 714]].map(([name, b, h]) => fenster('student', `&username=${name}`, b, h)));
  const org = { einheit: 'h_u1', fahrzeuge: ['h_v1', 'h_v2', 'h_v3', 'h_v4'] };
  const rolle = async (seite, role, targetId) => { const id = await seite.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(([participantId, role, targetId]) => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId, role, targetId })), [id, role, targetId]); };
  await rolle(el, 'incident_commander', null); await rolle(eh, 'unit_leader', org.einheit); await rolle(ff, 'vehicle_leader', org.fahrzeuge[0]);
  await ff.waitForFunction(() => window.planRoleAssignments.all().length === 3, null, { timeout: 8000 });
  const { tippen, leiste, foto, schau } = handyHilfen(erg, bild);
  await pause(400); await schau(ohne, 'ohne_rolle'); await schau(ff, 'vor_alarm'); erg.ohneRolle = await leiste(ohne);
  // Alarm
  await ul.evaluate(({ fahrzeuge, einheit }) => { state.hazardLocation = { lat: 50.9255, lng: 6.9455 }; state.dispatch = { ...state.dispatch, keyword: 'B3 – Wohnungsbrand mit Menschenrettung', address: 'Wilhelmsstraße 12, 50321 Brühl-Musterstadt', datetime: '2026-12-01T10:30', unitIds: [einheit], vehicleIds: fahrzeuge, isRealAlarm: true }; const notes = document.getElementById('scenario-notes-textarea').value = 'ALARMIERUNG (Sofort):\nStichwort: B3\n\nEinsatzmeldung / Lage:\nRauch aus dem 2. OG, eine Person vermisst.'; broadcastLiveSync('ALARM_RECEIVED', { dispatch: canonicalDispatch(state.dispatch), notes }); updateDispatchHudBanner(); }, org);
  for (const [s, name] of [[el, 'el'], [eh, 'eh'], [ff, 'ff']]) { await s.locator('#btn-confirm-student-alarm').waitFor({ timeout: 8000 }); await pause(200); await schau(s, `${name}_alarm`); await s.locator('#btn-confirm-student-alarm').tap(); await pause(1500); await schau(s, `${name}_karte`); }
  erg.leisten = [await leiste(el), await leiste(eh), await leiste(ff)];
  erg.kopf = await eh.evaluate(() => [document.getElementById('phone-role').textContent, document.getElementById('phone-mission').innerText.replace(/\s+/g, ' ').trim()].join('|'));
  await tippen(el, '#phone-mission'); await schau(el, 'einsatz'); erg.einsatz = await el.locator('#phone-sheet').innerText(); await tippen(el, '#phone-sheet .dialog-close');
  // Auftrag Einsatzleiter → Einheitsführer → Fahrzeugführer, erledigt melden, alles mit dem Finger
  const auftrag = async (s, name, text) => { await tippen(s, '#phone-nav [data-nav="order"]'); await s.fill('#assignment-text', text); await schau(s, `${name}_auftrag`); await s.locator('#assignment-compose-form button:not([type="button"])').tap(); await pause(500); };
  await auftrag(el, 'el', 'Brandbekämpfung und Menschenrettung über das Treppenhaus'); await schau(eh, 'eh_eingang'); await eh.locator('#assignment-popup-confirm').tap(); await pause(300); await schau(eh, 'eh_mit_auftrag');
  await auftrag(eh, 'eh', 'Trupp mit Pressluftatmern zum Innenangriff vor'); await ff.locator('#assignment-popup-confirm').tap(); await pause(300); await schau(ff, 'ff_mit_auftrag');
  await ff.locator('#phone-stack [data-act="order"]').tap(); await pause(200); await schau(ff, 'ff_auftragstext'); erg.auftragstext = (await ff.locator('#phone-sheet').innerText()).includes('Innenangriff vor'); await tippen(ff, '#phone-sheet .dialog-close');
  await tippen(ff, 'Erledigt'); await schau(ff, 'ff_erledigt'); await ff.fill('#assignment-complete-modal textarea', 'Feuer aus'); await ff.locator('#assignment-complete-modal button:not([type="button"])').tap(); await pause(500);
  erg.erledigt = [await ff.locator('#phone-stack [data-act="order"]').count(), await eh.evaluate(() => !document.getElementById('assignment-receive-modal').classList.contains('hidden'))].join(); await schau(eh, 'eh_rueckmeldung'); await eh.locator('#assignment-popup-confirm').tap(); await pause(200);
  // Meldung an die vorgesetzte Führungskraft, Lagemeldung, Status, Nachalarm
  await tippen(eh, 'Melden'); await eh.fill('#communication-report-text', 'Person gerettet'); await schau(eh, 'eh_meldung'); await eh.locator('#communication-report-form button:not([type="button"])').tap(); await pause(500);
  erg.meldung = await el.evaluate(() => document.getElementById('communication-report-receive-text')?.textContent); await schau(el, 'el_meldung'); await el.locator('#communication-report-receive-close').tap(); await pause(200);
  await tippen(el, 'Melden'); await schau(el, 'el_lagemeldung'); await el.locator('#btn-cancel-status-report').tap(); await pause(200);
  await tippen(ff, 'Status'); await schau(ff, 'ff_status'); await ff.keyboard.press('Escape'); await pause(200);
  await tippen(el, 'Mehr'); await schau(el, 'el_mehr'); erg.mehr = await el.locator('#phone-sheet .phone-row b').allInnerTexts(); await tippen(el, 'Nachalarm'); await schau(el, 'el_nachalarm'); await el.locator('#student-realarm-modal .dialog-close').tap(); await pause(200);
  // Fahrzeug und Zeichen aufstellen
  const mitte = await ff.evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height * .4]; });
  await tippen(ff, `#phone-forces [data-force="0"]`); await schau(ff, 'ff_aufstellen'); await ff.touchscreen.tap(...mitte); await pause(500);
  erg.fahrzeug = [await ff.evaluate(id => state.tokens.filter(t => t.vehicleId === id).length, org.fahrzeuge[0]), await ul.evaluate(id => state.tokens.filter(t => t.vehicleId === id).length, org.fahrzeuge[0])].join();
  await schau(ff, 'ff_ausgewaehlt'); await tippen(ff, 'Eigenschaften'); await schau(ff, 'ff_eigenschaften'); await tippen(ff, '#phone-mission'); await ff.touchscreen.tap(mitte[0] - 100, mitte[1] + 60); await pause(300);
  await schau(ff, 'ff_steht'); await ff.locator('#phone-forces .is-placed').tap(); await pause(150); erg.steht = [await ff.evaluate(() => !!state.pendingSymbolPlacement), (await ff.locator('#toast-container').innerText()).includes('steht schon')].join();
  await tippen(ff, 'Zeichen'); await schau(ff, 'ff_zeichen'); await ff.locator('#left-sidebar #symbol-grid > *, #left-sidebar [draggable="true"]').first().tap(); await pause(300); erg.karteWiederDa = await ff.evaluate(() => document.body.dataset.mobileView); await tippen(ff, 'Abbrechen'); erg.abgebrochen = await ff.evaluate(() => !state.pendingSymbolPlacement);
  await tippen(eh, 'Mehr'); await tippen(eh, 'Lage & Protokoll'); await schau(eh, 'eh_lage'); await tippen(eh, '#phone-mission');
  // Zeichnen mit eigener Werkzeugleiste, danach wieder die normale Ansicht
  await tippen(eh, 'Mehr'); await tippen(eh, 'Zeichnen und messen'); await schau(eh, 'eh_zeichnen'); await eh.locator('#btn-zone-tools').tap(); await pause(150); await foto(eh, 'eh_bereiche'); await eh.locator('#zone-tool-menu [data-tool="cordon"]').tap(); await pause(150);
  const m = await eh.evaluate(() => { const r = document.getElementById('map').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await eh.mouse.move(...m); await eh.mouse.down(); await eh.mouse.move(m[0] + 50, m[1], { steps: 3 }); await eh.mouse.up(); await pause(400);
  await schau(eh, 'eh_gezeichnet'); await eh.locator('#drawing-toolbar [data-tool="measure"]').tap(); await eh.touchscreen.tap(m[0] - 60, m[1] - 60); await eh.touchscreen.tap(m[0] + 60, m[1] - 60); await pause(200); await schau(eh, 'eh_messen');
  await tippen(eh, 'Fertig'); erg.zeichnen = await eh.evaluate(() => [state.drawings.map(d => d.type).join(), state.activeTool, document.body.classList.contains('phone-draw'), document.getElementById('drawing-toolbar').offsetHeight].join());
  // 3D: Zeichnen ist auch dort frei
  await eh.evaluate(() => document.getElementById('btn-map-view-3d').click()); await pause(1500); await schau(eh, 'eh_3d'); await tippen(eh, 'Mehr'); erg.grund3d = !(await eh.locator('#phone-sheet').innerText()).includes('nur in der 2D-Ansicht'); await tippen(eh, '#phone-sheet .dialog-close'); await eh.evaluate(() => document.getElementById('btn-map-view-2d').click());
  // Drehen behält Eingaben; am Tablet gilt die bisherige Ansicht
  await tippen(el, 'Melden'); await el.fill('#student-status-report-text', 'Entwurf'); await el.setViewportSize({ width: 874, height: 330 }); await pause(400);
  const alt = () => el.evaluate(() => [document.body.classList.contains('phone-view'), document.getElementById('phone-nav').offsetHeight, document.getElementById('top-navbar').offsetHeight > 0, document.getElementById('map-hud').offsetHeight > 0].join());
  erg.quer = [await el.evaluate(() => document.body.classList.contains('phone-wide')), await el.inputValue('#student-status-report-text')]; await schau(el, 'el_quer_dialog'); await el.setViewportSize({ width: 402, height: 714 }); await pause(400); erg.zurueck = [await alt(), await el.inputValue('#student-status-report-text')];
  // Hinweis auf eine Störung steht als eigene Zeile, die Bildschirmtastatur (hier nachgestellt) verdeckt „Bestätigen“ nicht
  erg.stoerung = await el.evaluate(async () => { showNetworkConnectionBanner('Verbindung unterbrochen – neuer Versuch'); await new Promise(r => setTimeout(r, 200)); const e = document.getElementById('phone-connection'), da = e.offsetHeight > 20 && e.textContent.includes('unterbrochen'); hideNetworkConnectionBanner(); await new Promise(r => setTimeout(r, 200)); return [da, e.offsetHeight].join(); });
  erg.tastatur = await el.evaluate(() => { Object.defineProperty(visualViewport, 'height', { get: () => 414 }); visualViewport.dispatchEvent(new Event('resize')); const d = document.querySelector('#student-status-report-modal > div').getBoundingClientRect(); return [Math.round(d.top) >= 0, Math.round(d.bottom), Math.round(document.querySelector('#btn-confirm-status-report').getBoundingClientRect().bottom) <= 414].join(); }); await schau(el, 'el_tastatur');
  // Notebook und Tablet behalten die bisherige Ansicht, auch die Übungsleitung im niedrigen Fenster mit Maus
  await ul.setViewportSize({ width: 900, height: 480 }); await pause(300); erg.uebungsleitung = await ul.evaluate(() => document.body.classList.contains('phone-view'));
  await el.setViewportSize({ width: 768, height: 1024 }); await pause(400); erg.tablet = await alt();
  for (const s of [ul, el, eh, ff, ohne]) await s.context().close();
  return erg;
}

// Übungsleitung und Beobachtende auf dem Smartphone, dazu alle Rollen im Querformat
async function smartphoneRollen(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = { maengel: [] };
  const { tippen, leiste, foto, schau } = handyHilfen(erg, bild);
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz) => {
    const seite = await (await browser.newContext({ viewport: { width: 402, height: 714 }, hasTouch: true, isMobile: true, deviceScaleFactor: bild ? 2 : 1 })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Smartphone Rollen: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const drehen = async (s, quer) => { await s.setViewportSize(quer ? { width: 874, height: 340 } : { width: 402, height: 714 }); await pause(500); };
  const blatt = s => s.locator('#phone-sheet').innerText(), zu = s => tippen(s, '#phone-sheet .dialog-close'), mehr = s => tippen(s, '#phone-nav [data-nav="more"]');
  const ul = await fenster('trainer', ''), [tn, bo] = await Promise.all([fenster('student', '&username=Alex'), fenster('student', '&username=Zuschauer')]);
  await pause(400); await schau(ul, 'ul_leer'); erg.leiste = await leiste(ul);
  // Rollen vom Handy aus vergeben: Teilnehmer → Name → Funktion
  await tippen(ul, 'Teilnehmer'); await schau(ul, 'ul_teilnehmer'); erg.teilnehmer = (await blatt(ul)).replace(/\s+/g, ' ');
  await ul.locator('#phone-sheet .phone-row', { hasText: 'Zuschauer' }).tap(); await pause(300); await schau(ul, 'ul_rolle'); await ul.evaluate(() => document.getElementById('organization-role-cancel').click()); erg.listeBleibt = await ul.isVisible('#phone-sheet'); await ul.tap('#phone-sheet-close');
  for (const [s, role] of [[tn, 'incident_commander'], [bo, 'observer']]) { const id = await s.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(([participantId, role]) => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId, role, targetId: null })), [id, role]); }
  await bo.waitForFunction(() => document.body.dataset.phoneRole === 'observer', null, { timeout: 8000 });
  await ul.evaluate(() => { state.hazardLocation = { lat: 50.9255, lng: 6.9455 }; state.dispatch = { ...state.dispatch, keyword: 'B3 – Wohnungsbrand', address: 'Wilhelmsstraße 12, Musterstadt', datetime: '2026-12-01T10:30', units: { hlf20: 1, dlk23: 1 }, isRealAlarm: true }; startScenarioTimer(false); broadcastLiveSync('ALARM_RECEIVED', { dispatch: canonicalDispatch(state.dispatch), notes: 'Rauch aus dem 2. OG.' }); updateDispatchHudBanner(); });
  await tn.locator('#btn-confirm-student-alarm').tap(); await pause(500); await schau(ul, 'ul_karte');
  // Pause, Wind und Wetter wirken wie die vorhandenen Knöpfe, das Blatt bleibt dafür offen und aktuell
  await tippen(ul, '#phone-pause'); erg.pause = [await ul.evaluate(() => state.timerRunning)]; await tippen(ul, '#phone-pause'); erg.pause.push(await ul.evaluate(() => state.timerRunning));
  await mehr(ul); await schau(ul, 'ul_mehr'); erg.mehr = (await ul.locator('#phone-sheet .phone-row b').allInnerTexts()).join();
  await ul.locator('#phone-sheet .phone-row', { hasText: 'Wind und Wetter' }).tap(); await pause(200); const wind = await ul.evaluate(() => document.getElementById('wind-dir-label').textContent);
  await ul.locator('#phone-sheet .phone-row', { hasText: 'Wind drehen' }).tap(); await ul.locator('#phone-sheet .phone-row', { hasText: 'Regen' }).first().tap(); await pause(400); await schau(ul, 'ul_wetter');
  erg.wetter = await ul.evaluate(alt => { const neu = document.getElementById('wind-dir-label').textContent, b = document.getElementById('phone-sheet').innerText; return [neu !== alt, b.includes(neu), state.weatherId].join(); }, wind);
  erg.wetterTn = await tn.waitForFunction(() => state.weatherId === 'rain', null, { timeout: 5000 }).then(() => true, () => false);
  // Windstärke und Temperatur mit − und +, auch vom Einsatz aus erreichbar; Teilnehmende und Server ziehen nach
  await ul.evaluate(() => { state.windSpeed = 7; state.temperature = 1; updateWindUI(); updateWeatherUI(); }); await pause(200);
  await zu(ul); await tippen(ul, '#phone-mission'); await ul.locator('#phone-sheet .phone-row', { hasText: 'Wind und Wetter ändern' }).tap(); await pause(200);
  for (const name of ['Wind stärker', 'Wind stärker', 'Temperatur niedriger']) await ul.locator(`#phone-sheet [aria-label="${name}"]`).tap();
  await pause(400); await schau(ul, 'ul_wind'); erg.umwelt = await Promise.all([ul, tn].map(s => s.evaluate(() => `${state.windSpeed}/${state.temperature}/${document.getElementById('wind-dir-label').textContent.split('· ')[1]}/${document.getElementById('weather-label').textContent.split('· ')[1]}`)));
  // Im Debriefing ein Eintrag je Art, vom ersten bis zum letzten Wert; hin und zurück ergibt keinen. Beim Beenden geht nichts verloren
  const wetterlog = () => ul.evaluate(() => state.debrief.events.filter(e => /WIND_|WEATHER_/.test(e.type)).map(e => `${e.category}|${e.label}`)); await pause(3200); erg.umweltlog = [(await wetterlog()).length];
  await ul.evaluate(() => { state.debrief.events.length = 0; const alarm = { id: 'a', type: 'ALARM_RECEIVED', payload: {} }; state.debrief.events.push(alarm); Object.assign(state.debrief.snapshots.at(-1).state, { windAngle: 180, windSpeed: 10, weatherId: 'sunny', temperature: 18 }); Object.assign(state, { windAngle: 180, windSpeed: 10, weatherId: 'heavy_rain', temperature: 18 }); stepEnvironment('windSpeed', 1); stepEnvironment('windSpeed', -1); stepEnvironment('temperature', -1); stepEnvironment('temperature', -1); });
  await pause(3200); erg.umweltlog.push(...await wetterlog());
  erg.umweltlog.push(await ul.evaluate(async () => { document.getElementById('wind-widget').click(); stepEnvironment('windSpeed', 1); window.dispatchEvent(new Event('pagehide')); return state.debrief.events.at(-1).label; }));
  await ul.evaluate(() => { state.windSpeed = 15; });
  erg.umwelt.push(await tn.evaluate(() => { stepEnvironment('windSpeed', 1); return state.windSpeed; }), await ul.evaluate(() => { state.windSpeed = 0; stepEnvironment('windSpeed', -1); const unten = state.windSpeed; state.windSpeed = 15; return unten; }));
  await zu(ul);
  await tippen(ul, 'Lage'); await schau(ul, 'ul_lage'); await tippen(ul, '#phone-mission'); await tippen(ul, 'Zeichen'); await schau(ul, 'ul_zeichen'); await tippen(ul, '#phone-mission');
  for (const [name, dialog, schliessen] of [['Neuer Einsatz', 'new-mission-modal', 'btn-nm-cancel'], ['Einsatz beenden', 'end-exercise-choice-modal', 'end-choice-cancel']]) { await mehr(ul); await ul.locator('#phone-sheet .phone-row', { hasText: name }).tap(); await pause(300); await foto(ul, 'ul_' + dialog); (erg.dialoge ||= []).push(await ul.evaluate(d => !document.getElementById(d).classList.contains('hidden') && document.getElementById(d).scrollWidth <= innerWidth, dialog)); await ul.evaluate(k => document.getElementById(k).click(), schliessen); await pause(200); }
  // Beobachtende: jemanden auswählen, Protokoll lesen, nichts verändern
  await tn.evaluate(() => { openStatusReportModal(); document.getElementById('student-status-report-text').value = 'Zweiter Trupp geht vor'; document.getElementById('btn-confirm-status-report').click(); }); await pause(700);
  await schau(bo, 'bo_karte'); erg.punktBo = await bo.locator('#phone-nav [data-nav="protocol"] .phone-news').count(); erg.leisteBo = await leiste(bo); await tippen(bo, 'Teilnehmer'); await schau(bo, 'bo_auswahl'); await bo.locator('#phone-sheet .phone-row', { hasText: 'Alex' }).tap(); await pause(900);
  erg.beobachtet = await bo.evaluate(() => [observerState.followStatus, document.getElementById('phone-unit').textContent.includes('Alex'), !!document.querySelector('#phone-stack [data-act]')].join());
  await tippen(bo, 'Protokoll'); await schau(bo, 'bo_protokoll'); erg.protokoll = (await blatt(bo)).includes('Zweiter Trupp geht vor'); await zu(bo);
  await tippen(bo, 'Einsatz'); erg.einsatzBo = [(await blatt(bo)).includes('Wilhelmsstraße 12'), await bo.locator('#phone-sheet .phone-row').count()].join(); await zu(bo);
  erg.nurAnsicht = await bo.evaluate(() => [...document.querySelectorAll('#btn-new-mission, #btn-student-status-report, #btn-clear-all-board')].every(e => e.disabled));
  // Punkt für Neues: bei der Übungsleitung am Knopf „Lage“, bis sie nachsieht; der Absender bekommt keinen, Statuswechsel zählen nicht
  const punkt = s => s.evaluate(() => [...document.querySelectorAll('#phone-nav .phone-news')].map(e => e.closest('button').dataset.nav).join()), melden = (s, was) => s.evaluate(was => { openStatusReportModal(); document.getElementById('student-status-report-text').value = was; document.getElementById('btn-confirm-status-report').click(); }, was);
  erg.punkt = [await punkt(ul), await punkt(tn), await punkt(bo)]; await foto(ul, 'ul_punkt'); await tippen(ul, 'Lage'); erg.punkt.push(await punkt(ul));
  await melden(tn, 'Während die Lage offen ist'); await pause(600); await tippen(ul, '#phone-mission'); erg.punkt.push(await punkt(ul));
  await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.mapAvailable && state.incidentLog.length > 2, null, { timeout: 30000 }); await pause(500); erg.punkt.push(await punkt(ul));
  await ul.evaluate(() => { state.incidentLog.push({ type: 'vehicle_status', actor: 'Alex', time: '10:00:00', vehicleId: 'h_v1', from: 2, to: 4 }); renderIncidentLog(); }); await pause(200); erg.punkt.push(await punkt(ul));
  // Eine Meldung der Leitstelle: beim Empfänger liegt „Lage“ unter „Mehr“, bei der sendenden Übungsleitung bleibt es ruhig
  await ul.evaluate(() => { state.incidentLog.push({ type: 'controlcenter', id: 'cc1', time: '10:01:00', text: 'Wind dreht', recipientMode: 'broadcast' }); renderIncidentLog(); broadcastLiveSync('INCIDENT_LOG_SYNC', { incidentLog: state.incidentLog }); }); await pause(600); erg.punkt.push(await punkt(ul));
  await tn.evaluate(() => { if (!state.incidentLog.some(e => e.id === 'cc1')) { state.incidentLog.push({ type: 'controlcenter', id: 'cc1', time: '10:01:00', text: 'Wind dreht' }); renderIncidentLog(); } }); await pause(200); erg.punkt.push(await punkt(tn));
  await mehr(tn); erg.punkt.push(await tn.locator('#phone-sheet .phone-row:has(.phone-news) b').allInnerTexts().then(t => t.join())); await foto(tn, 'tn_punkt'); await tn.locator('#phone-sheet .phone-row', { hasText: 'Lage & Protokoll' }).tap(); await pause(300); erg.punkt.push(await punkt(tn)); await tippen(tn, '#phone-mission');
  // Querformat, alle Rollen
  await Promise.all([ul, tn, bo].map(s => drehen(s, true)));
  for (const [s, name] of [[ul, 'ul'], [tn, 'tn'], [bo, 'bo']]) await schau(s, `${name}_quer`);
  erg.karteQuer = (await Promise.all([ul, tn, bo].map(s => s.evaluate(() => Math.round(document.getElementById('board-container').offsetHeight / innerHeight * 100))))).join();
  await tippen(tn, 'Melden'); await schau(tn, 'tn_quer_meldung'); erg.quermeldung = await tn.evaluate(() => document.getElementById('btn-confirm-status-report').getBoundingClientRect().bottom <= innerHeight); await tn.locator('#btn-cancel-status-report').tap(); await pause(200);
  await mehr(tn); await schau(tn, 'tn_quer_mehr'); await zu(tn); await mehr(ul); await schau(ul, 'ul_quer_mehr'); await zu(ul);
  await mehr(tn); await tn.locator('#phone-sheet .phone-row', { hasText: 'Zeichnen und messen' }).tap(); await pause(300); await schau(tn, 'tn_quer_zeichnen'); await tippen(tn, 'Fertig');
  await mehr(tn); await tn.locator('#phone-sheet .phone-row', { hasText: 'Zeichen aufstellen' }).tap(); await pause(300); await schau(tn, 'tn_quer_zeichen'); await tippen(tn, '#phone-mission');
  await tippen(ul, 'Lage'); await schau(ul, 'ul_quer_lage'); await tippen(ul, '#phone-mission');
  await drehen(ul, false); erg.zurueck = await ul.evaluate(() => [document.body.classList.contains('phone-view'), document.body.classList.contains('phone-wide')].join());
  // Rolle entzogen: Aus der Beobachtung wird wieder die Ansicht der Teilnehmenden, die Knöpfe gehen
  const id = await bo.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(participantId => networkSocket.send(JSON.stringify({ kind: 'ROLE_UNASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId })), id);
  erg.wiederTn = await bo.waitForFunction(() => document.body.dataset.phoneRole === 'student' && !document.getElementById('phone-help').disabled, null, { timeout: 6000 }).then(() => true, () => false);
  for (const s of [ul, tn, bo]) await s.context().close();
  return erg;
}

// Tablet im Querformat: eine Kopfzeile, Knopfleiste rechts, Seitenleisten über der Karte, keine Funktion fehlt
async function tabletQuer(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = { maengel: [] };
  const { tippen, leiste, foto, schau } = handyHilfen(erg, bild && `${bild}`);
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext({ viewport: { width: 1194, height: 749 }, hasTouch: true, isMobile: true, ...optionen })).newPage();
    seite.on('pageerror', e => fehlerImBrowser.push(`Tablet quer: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 });
    return seite;
  };
  const ansicht = s => s.evaluate(() => ['phone-view', 'tablet-view'].map(k => document.body.classList.contains(k)).concat(document.body.dataset.mobileView).join());
  const nav = (s, key) => tippen(s, `#phone-nav [data-nav="${key}"]`), blattzeile = (s, text) => s.locator('#phone-sheet .phone-row', { hasText: text }).first().tap().then(() => pause(250));
  const ul = await fenster('trainer', ''), [el, eh, ff, bo] = await Promise.all(['Leitung', 'Einheit', 'Fahrzeug', 'Zuschauer'].map(n => fenster('student', `&username=${n}`)));
  await pause(300); await schau(ul, 'tab_ul_leer');
  for (const [s, role, targetId] of [[el, 'incident_commander', null], [eh, 'unit_leader', 'h_u1'], [ff, 'vehicle_leader', 'h_v1'], [bo, 'observer', null]]) { const id = await s.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(([participantId, role, targetId]) => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId, role, targetId })), [id, role, targetId]); }
  await bo.waitForFunction(() => document.body.dataset.phoneRole === 'observer', null, { timeout: 8000 });
  await ul.evaluate(() => { state.hazardLocation = { lat: 50.9255, lng: 6.9455 }; state.dispatch = { ...state.dispatch, keyword: 'B3 – Wohnungsbrand mit Menschenrettung', address: 'Wilhelmsstraße 12, 50321 Brühl-Musterstadt', datetime: '2026-12-01T10:30', unitIds: ['h_u1'], vehicleIds: ['h_v1', 'h_v2', 'h_v3', 'h_v4'], isRealAlarm: true }; startScenarioTimer(false); broadcastLiveSync('ALARM_RECEIVED', { dispatch: canonicalDispatch(state.dispatch), notes: 'Rauch aus dem 2. OG.' }); updateDispatchHudBanner(); });
  for (const s of [el, eh, ff]) { await s.locator('#btn-confirm-student-alarm').waitFor({ timeout: 8000 }); await schau(s, 'tab_alarm'); await s.locator('#btn-confirm-student-alarm').tap(); }
  await pause(1200);
  // Alle Rollen in allen gängigen Tabletgrößen: nichts ragt hinaus, wird verdeckt oder ist zu klein; die Karte behält den Platz
  const rollen = [[ul, 'ul'], [el, 'el'], [eh, 'eh'], [ff, 'ff'], [bo, 'bo']]; erg.leisten = {}; erg.frei = [];
  for (const [width, height] of [[1024, 680], [1366, 940], [1194, 749]]) for (const [s, name] of rollen) {
    await s.setViewportSize({ width, height }); await pause(350); await schau(s, `tab_${name}_${width}`); erg.leisten[name] = (await leiste(s)).replace(/\s+/g, ' ');
    erg.frei.push(await s.evaluate(() => { let frei = 0, alle = 0; for (let x = 6; x < innerWidth; x += 12) for (let y = 6; y < innerHeight; y += 12) { alle++; const e = document.elementFromPoint(x, y); if (e?.closest('#board-container') && !e.closest('button, #phone-stack, #map-corner, #map-3d-controls, .leaflet-control')) frei++; } return Math.round(frei / alle * 100); }));
  }
  // Zeichen: Leiste links bleibt beim Aufstellen offen, erneutes Antippen schließt; Ziehen auf die Karte geht weiter
  const karte = await ul.evaluate(() => { const r = document.getElementById('board-container').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), anzahl = s => s.evaluate(() => state.tokens.length);
  const erstes = '#left-sidebar #symbol-grid > *, #left-sidebar [draggable="true"]', vorher = await anzahl(ul);
  await nav(ul, 'symbols'); await schau(ul, 'tab_ul_zeichen'); erg.zeichen = [await ansicht(ul)]; await ul.locator(erstes).first().tap(); await pause(200); erg.zeichen.push(await ansicht(ul)); await schau(ul, 'tab_ul_aufstellen');
  await ul.touchscreen.tap(...karte); await pause(400); erg.zeichen.push(await anzahl(ul) - vorher, await ansicht(ul));
  await ul.locator(erstes).nth(1).dragTo(ul.locator('#board-container'), { targetPosition: { x: karte[0] + 120, y: karte[1] - 130 } }); await pause(400); erg.zeichen.push(await anzahl(ul) - vorher);
  // Eigenschaften rechts, danach „Lage“ an derselben Stelle, erneutes Antippen schließt
  await tippen(ul, 'Eigenschaften'); await schau(ul, 'tab_ul_eigenschaften'); const teil = () => ul.evaluate(() => [document.getElementById('right-inspector').offsetWidth > 0, document.getElementById('inspector-selected-panel').offsetHeight > 0].join('/'));
  erg.lage = [await teil()]; await nav(ul, 'log'); erg.lage.push(await teil()); await schau(ul, 'tab_ul_lage'); await nav(ul, 'log'); erg.lage.push(await teil());
  await nav(el, 'log'); await schau(el, 'tab_el_lage'); await nav(el, 'log');
  // Zeichnen mit eigener Leiste, dann mit dem Knopf auf der Karte zurücknehmen
  await nav(eh, 'draw'); await schau(eh, 'tab_eh_zeichnen'); await eh.locator('[data-tool="arrow"]').tap(); await eh.mouse.move(400, 300); await eh.mouse.down(); await eh.mouse.move(560, 360, { steps: 4 }); await eh.mouse.up(); await pause(300);
  erg.zeichnen = [await eh.evaluate(() => state.drawings.length)]; await eh.locator('[data-tool="measure"]').tap(); erg.zeichnen.push(await eh.evaluate(() => state.activeTool)); await schau(eh, 'tab_eh_messen'); await nav(eh, 'draw'); erg.zeichnen.push(await eh.evaluate(() => [state.activeTool, document.getElementById('drawing-toolbar').offsetHeight].join('/')));
  await tippen(eh, '#phone-stack [data-act="undo"]'); await pause(300); erg.zeichnen.push(await eh.evaluate(() => state.drawings.length));
  // „Mehr“ passt ohne Rollen; jede Funktion der großen Kopfleiste ist erreichbar
  await nav(ul, 'more'); await schau(ul, 'tab_ul_mehr'); erg.mehr = (await ul.locator('#phone-sheet .phone-row b').allInnerTexts()).join(); erg.mehrPasst = await ul.evaluate(() => { const p = document.querySelector('#phone-sheet > div'); return p.scrollHeight <= p.clientHeight + 1; });
  await ul.evaluate(() => { geocodeAddressQuery = async wo => ({ lat: 50.94, lng: 6.96, label: wo }); }); await blattzeile(ul, 'Ort suchen'); await schau(ul, 'tab_ul_suche'); await ul.fill('#phone-place', 'Domplatz'); await ul.keyboard.press('Enter'); await pause(400);
  erg.suche = await ul.evaluate(() => { const c = state.map.getCenter(); return Math.abs(c.lat - 50.94) < 1e-3 && Math.abs(c.lng - 6.96) < 1e-3 && document.getElementById('phone-sheet').classList.contains('hidden'); });
  await nav(ul, 'more'); await blattzeile(ul, 'Zur Einsatzstelle'); await pause(300);
  await nav(ul, 'lock'); erg.fixiert = [await ul.evaluate(() => state.mapLocked), (await leiste(ul)).includes('Lösen')]; await nav(ul, 'lock'); erg.fixiert.push(await ul.evaluate(() => state.mapLocked));
  await nav(ul, 'more'); await blattzeile(ul, 'Präsentation'); erg.praesentation = [await ansicht(ul)]; await foto(ul, 'tab_ul_praesentation'); await ul.locator('#presentation-bar button').tap(); await pause(300); erg.praesentation.push(await ansicht(ul));
  // Dialoge: Bestätigen ohne Rollen erreichbar, Einsatzdialog vollständig im Bild
  await nav(el, 'report'); await schau(el, 'tab_el_meldung'); erg.meldung = await el.evaluate(() => document.getElementById('btn-confirm-status-report').getBoundingClientRect().bottom <= innerHeight); await el.locator('#btn-cancel-status-report').tap();
  await nav(ul, 'mission'); await foto(ul, 'tab_ul_einsatz'); erg.einsatz = await ul.evaluate(() => [...document.querySelectorAll('#new-mission-modal [data-nm-footer] button, #new-mission-modal .dialog-close, #btn-nm-cancel')].filter(e => e.offsetParent).every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === e; })); await ul.evaluate(() => document.getElementById('btn-nm-cancel').click()); await pause(200);
  // Drehen: hochkant die bisherige Ansicht, Zeichen bleiben an ihrer Koordinate; Maus und große Touchbildschirme unverändert
  const passt = () => ul.evaluate(() => { const b = document.getElementById('board-container').getBoundingClientRect(), g = state.map.getSize(), t = state.tokens.at(-1), k = document.querySelector(`#tokens-layer .tactical-token[data-uid="${t.uid}"]`).getBoundingClientRect(), p = geoToScreen(t.lat, t.lng); return Math.abs(g.x - b.width) <= 1 && Math.abs(g.y - b.height) <= 1 && Math.hypot(k.x + k.width / 2 - b.x - p.x, k.y + k.height / 2 - b.y - p.y) < 2; });
  erg.drehen = []; for (const [width, height] of [[834, 1100], [1194, 749], [1440, 900]]) { await ul.setViewportSize({ width, height }); await pause(500); erg.drehen.push((await ansicht(ul)).split(',').slice(0, 2).join('/'), await passt()); }
  const maus = await fenster('student', '&username=Notebook', { hasTouch: false, isMobile: false }); erg.maus = await ansicht(maus);
  for (const s of [ul, el, eh, ff, bo, maus]) await s.context().close();
  return erg;
}

// Große Ansicht (public/phone_view.js, desk-view): Platz, Reiter, Präsentation und der laufende Nachalarm auf allen Geräten.
async function grosseAnsicht(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = { maengel: [], nachalarm: {} };
  await handyOrganisation(basis, trainerToken);
  const fenster = async (rolle, name, optionen) => {
    const seite = await (await browser.newContext(optionen)).newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`Große Ansicht: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}&username=${name}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && TACTICAL_SYMBOLS.length > 30, null, { timeout: 30000 }); return seite;
  };
  const NOTEBOOK = { viewport: { width: 1366, height: 768 } }, ul = await fenster('trainer', 'UL', NOTEBOOK);
  const [tn, bo, tab, tel] = await Promise.all([fenster('student', 'Maus', NOTEBOOK), fenster('student', 'Zuschauer', NOTEBOOK), fenster('student', 'Tablet', { viewport: { width: 1194, height: 749 }, hasTouch: true }), fenster('student', 'Handy', { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true })]);
  const id = await bo.evaluate(() => WINDOW_INSTANCE_ID); await ul.evaluate(participantId => networkSocket.send(JSON.stringify({ kind: 'ROLE_ASSIGN', sessionCode: NETWORK_SESSION_CODE, participantId, role: 'observer', targetId: null })), id);
  await bo.waitForFunction(() => document.body.dataset.phoneRole === 'observer', null, { timeout: 8000 });
  await ul.evaluate(() => {
    const m = state.map.getCenter(), z = (uid, dx, e) => ({ uid, symbolId: 'trupp', label: uid, note: '', lat: m.lat, lng: m.lng + dx, rotation: 0, scale: 1, hidden: false, revealMode: 'manual', ownerRole: 'trainer', ...e });
    state.tokens = [z('g_frei', 0), z('g_verdeckt', .0004, { hidden: true, symbolId: 'vermisst' })]; renderAllTokens(); state.tokens.forEach(token => broadcastLiveSync('TOKEN_ADDED', { token }));
    state.dispatch = { ...state.dispatch, keyword: 'B3 – Wohnungsbrand mit Menschenrettung', address: 'Lange Beispielstraße 119, 34117 Musterstadt-Mitte', isRealAlarm: true, unitIds: ['h_u1'], vehicleIds: ['h_v1', 'h_v2', 'h_v3', 'h_v4'] };
    startScenarioTimer(false); updateDispatchHudBanner(); broadcastLiveSync('ALARM_RECEIVED', { dispatch: canonicalDispatch(state.dispatch), notes: '' });
  });
  for (const s of [tn, tab, tel]) { await s.waitForFunction(() => !document.getElementById('student-alarm-modal').classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {}); await s.evaluate(() => document.getElementById('btn-confirm-student-alarm').click()); }
  // Vollständig im Fenster, frei erreichbar, nicht abgeschnitten, lesbar
  // Kurz eingeblendete Hinweise liegen gewollt über der Oberfläche, gemessen wird danach
  const maengel = async s => (await s.waitForFunction(() => !document.getElementById('toast-container')?.childElementCount, null, { timeout: 8000 }).catch(() => {}), s.evaluate(() => {
    const m = [], da = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden', name = e => e.id || e.dataset.nav || e.title || e.textContent.trim().slice(0, 25), feste = document.querySelectorAll('#phone-top button, #phone-mission, #phone-nav button, #phone-stack button, #lage-tabs button, #category-tabs button, #btn-map-options, #drawing-toolbar button, #map-3d-controls button, #btn-map-layers, .leaflet-control-zoom a, #presentation-bar button');
    for (const e of feste) if (da(e)) {
      const r = e.getBoundingClientRect(), oben = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) m.push('ragt hinaus: ' + name(e)); else if (!(oben && (e.contains(oben) || oben.contains(e) && e.disabled))) m.push(`verdeckt: ${name(e)} von ${oben?.id || oben?.className}`);
      if (Math.min(r.width, r.height) < (e.matches('.color-swatch, .leaflet-control-zoom a') ? 20 : 32)) m.push(`klein: ${name(e)} ${Math.round(r.width)}×${Math.round(r.height)}`);
      if (e.scrollWidth > e.clientWidth + 1 && !e.matches('#phone-mission')) m.push('abgeschnitten: ' + name(e));
    }
    for (const e of document.querySelectorAll('#left-sidebar *, #right-inspector *, #phone-nav *, #phone-top *, #phone-mission *, #drawing-toolbar *')) if (da(e) && [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12) m.push(`Schrift ${getComputedStyle(e).fontSize}: ${name(e)}`);
    const t = document.getElementById('drawing-toolbar'); if (da(t) && t.offsetHeight > 70 && t.parentElement.offsetWidth > 600) m.push('Werkzeugleiste umgebrochen: ' + t.offsetHeight);
    if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) m.push('Seite rollt');
    return m;
  }));
  const schau = async (s, name) => { await pause(350); if (bild) await s.screenshot({ path: `${bild}/gross_${name}.png` }); erg.maengel.push(...(await maengel(s)).map(x => `${name}: ${x}`)); };
  const alleGroessen = async (s, name) => { for (const [width, height] of [[1024, 640], [1280, 620], [1366, 768], [1920, 1080]]) { await s.setViewportSize({ width, height }); await schau(s, `${name}_${width}`); } await s.setViewportSize(NOTEBOOK.viewport); };
  await alleGroessen(ul, 'ul');
  // Reiter: jeder Bereich genau einmal, alles vorhanden
  const bereich = () => ul.evaluate(() => ['incident-log-list', 'scenario-notes-textarea', 'vehicle-overview-count', 'vehicle-status-overview', 'inp-dispatch-keyword', 'btn-clear-all-board', 'btn-end-mission'].map(id => document.getElementById(id)?.getClientRects().length ? 1 : 0).join('')); erg.reiter = [await bereich()];
  for (const k of ['kraefte', 'einsatz', 'lage']) { await ul.click(`[data-lage-tab=${k}]`); await schau(ul, 'ul_' + k); erg.reiter.push(await bereich()); }
  await ul.click('#btn-map-options'); await schau(ul, 'ul_karte'); erg.karte = await ul.evaluate(() => document.getElementById('map-layer-select').getClientRects().length > 0 && document.getElementById('symbols-grid').offsetHeight > 60); await ul.click('#btn-map-options');
  // „Mehr“ vollständig ohne Rollen
  await ul.click('#phone-nav [data-nav=more]'); await pause(350); if (bild) await ul.screenshot({ path: `${bild}/gross_ul_mehr.png` }); erg.mehr = await ul.evaluate(() => { const p = document.querySelector('#phone-sheet > div'), r = p.getBoundingClientRect(); return p.scrollHeight <= p.clientHeight + 1 && r.top >= 0 && r.bottom <= innerHeight; });
  // Präsentation: ohne verdeckte Zeichen, 2D und 3D; danach wieder vollständig
  const zeichen = () => ul.evaluate(() => [...document.querySelectorAll(state.view3dActive ? '#map-3d .tactical-token' : '#tokens-layer .tactical-token')].filter(e => e.getClientRects().length && getComputedStyle(e).opacity !== '0').map(e => e.dataset.uid).sort().join());
  await ul.locator('#phone-sheet .phone-row', { hasText: 'Präsentation' }).click(); await schau(ul, 'praesentation'); erg.praes = [await zeichen(), await ul.evaluate(() => /B3.*Lange Beispiel.*\d\d:\d\d/.test(document.getElementById('presentation-bar').textContent) && document.getElementById('board-container').offsetHeight > innerHeight * .88)];
  await ul.locator('#btn-map-view-3d').click(); await ul.waitForFunction(() => state.view3dActive && state.map3dMarkers.size, null, { timeout: 20000 }).catch(() => {}); await pause(500); erg.praes.push(await zeichen()); await ul.locator('#btn-map-view-2d').click(); await pause(300);
  await ul.locator('#presentation-bar button').click(); await pause(400); erg.praes.push(await zeichen());
  // Nachalarm mit offenem Auftrag: überall sichtbar, die Sekunden laufen, ohne dass die Reihe neu entsteht
  for (const [name, s] of Object.entries({ tn, tab, tel, bo })) await s.evaluate(beob => {
    if (beob) { const e = document.getElementById('observer-realarm-countdown'); e.classList.remove('hidden'); let n = 40; e.textContent = 'Nachalarm: 40 s'; setInterval(() => { e.textContent = `Nachalarm: ${--n} s`; }, 1000); }
    else { state.pendingAlarmEndsAt = Date.now() + 40000; startIncomingRealarmCountdown(); for (const [id, text] of [['assignment-current-source', 'Von Kim Berger · Einsatzleiter'], ['assignment-current-text', 'Menschenrettung über die Drehleiter an der Rückseite, danach Riegelstellung zum Nachbarhaus']]) document.getElementById(id).textContent = text; document.getElementById('assignment-current-hud').classList.remove('hidden'); }
  }, name === 'bo');
  await pause(700);
  for (const [name, s] of Object.entries({ tn, tab, tel, bo })) { const stand = () => s.evaluate(() => { const b = document.querySelector('.phone-alarm b'); if (!b) return ''; const gleich = window.__reihe === b; window.__reihe = b; return `${b.textContent}|${gleich}`; }); const a = await stand(); await pause(2300); const b = await stand(); erg.nachalarm[name] = parseInt(a) > parseInt(b) && parseInt(b) > 20 && b.endsWith('|true') || `${a} → ${b}`; if (bild) await s.screenshot({ path: `${bild}/gross_nachalarm_${name}.png` }); }
  await alleGroessen(tn, 'tn'); await alleGroessen(bo, 'bo');
  await Promise.all([ul, tn, bo, tab, tel].map(s => s.context().close())); return erg;
}

// Rundgang durch eine laufende Netzwerkübung in allen Rollen und Größen (public/tour.js).
async function rundgang(browser, basis, fehlerImBrowser, bild) {
  const { sessionCode, trainerToken } = await (await fetch(basis + '/api/sessions', { method: 'POST' })).json(), erg = { maengel: [], schritte: {} };
  const fenster = async (rolle, zusatz, optionen) => {
    const seite = await (await browser.newContext(optionen)).newPage(); seite.on('pageerror', e => fehlerImBrowser.push(`Rundgang: ${e.message}`));
    if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
    await seite.goto(`${basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
    await seite.waitForFunction(() => networkJoined && state.mapAvailable && window.planTour, null, { timeout: 30000 }); await pause(400); return seite;
  };
  const GROSS = { viewport: { width: 1280, height: 800 } }, TABLET = { viewport: { width: 1194, height: 749 }, hasTouch: true }, TELEFON = { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true };
  const ul = await fenster('trainer', '', GROSS), tn = await fenster('student', '&username=Alex', GROSS), bo = await fenster('observer', '&username=Zuschauer', GROSS);
  // Geht alle Schritte durch: Stelle vorhanden, Karte ganz im Fenster und nicht auf der Stelle. Kein Paket geht hinaus, nichts wird geöffnet.
  const gehe = async (s, name) => {
    await s.evaluate(() => { window.__pakete = []; window.__senden ||= broadcastLiveSync; broadcastLiveSync = (art, ...r) => { window.__pakete.push(art); return window.__senden(art, ...r); }; window.__vorher = JSON.stringify([document.body.dataset.mobileView, document.body.className.replace(/\s*phone-typing/, ''), state.tokens.length]); planTour.start(); });
    const titel = [];
    for (let i = 0; i < 20; i++) {
      await pause(300);
      // Rahmen und Karte gleiten an ihre Stelle, erst danach messen
      await s.waitForFunction(() => { const lage = JSON.stringify([...document.querySelectorAll('#plan-tour .tour-frame, #plan-tour .tour-card')].map(e => e.getBoundingClientRect())), gleich = lage === window.__lage; window.__lage = lage; return gleich; }, null, { polling: 120, timeout: 8000 });
      const l = await s.evaluate(() => { const d = document.getElementById('plan-tour'); if (!d) return null; const k = d.querySelector('.tour-card').getBoundingClientRect(), f = d.querySelector('.tour-frame'), r = f.getBoundingClientRect(); return { karte: [k.left, k.top, k.right, k.bottom].map(Math.round), rahmen: [r.left, r.top, r.right, r.bottom].map(Math.round), titel: d.querySelector('h2').textContent, zahl: d.querySelector('small').textContent, stelle: !f.hidden, drin: k.left >= 0 && k.top >= 0 && k.right <= innerWidth && k.bottom <= innerHeight, frei: r.width * r.height > innerWidth * innerHeight / 4 || k.left >= r.right || k.right <= r.left || k.top >= r.bottom || k.bottom <= r.top }; });
      if (!l) break;
      titel.push(l.titel); if (!l.stelle || !l.drin || !l.frei) erg.maengel.push(`${name}: ${JSON.stringify(l)}`);
      if (bild) await s.screenshot({ path: `${bild}/tour_${name}_${String(i + 1).padStart(2, '0')}.png` });
      await s.locator('#plan-tour [data-tour="next"]').click();
    }
    const nach = await s.evaluate(() => [!document.getElementById('plan-tour'), JSON.stringify([document.body.dataset.mobileView, document.body.className.replace(/\s*phone-typing/, ''), state.tokens.length]) === window.__vorher, window.__pakete.filter(art => !/STATE|HELLO|CAMERA/.test(art)).join()]);
    if (!nach[0] || !nach[1] || nach[2]) erg.maengel.push(`${name} danach: ${JSON.stringify(nach)}`);
    erg.schritte[name] = titel.join();
  };
  const groesse = async (s, g) => { await s.setViewportSize(g.viewport); await pause(500); };
  // Nicht von selbst gestartet; vor dem Alarm ohne Status, Meldung und Auftrag
  erg.vonSelbst = await Promise.all([ul, tn, bo].map(s => s.evaluate(() => !!document.querySelector('#plan-tour, #plan-practice'))));
  await tn.locator('#phone-help').click(); await tn.locator('#phone-sheet .phone-row', { hasText: 'Rundgang' }).click(); await pause(300); erg.ausHilfe = await tn.evaluate(() => !!document.getElementById('plan-tour'));
  await tn.keyboard.press('ArrowRight'); await pause(200); erg.tasten = [await tn.locator('#plan-tour small').textContent()]; await tn.keyboard.press('Escape'); erg.tasten.push(await tn.waitForFunction(() => !document.getElementById('plan-tour'), null, { timeout: 5000 }).then(() => true, () => false));
  await bo.locator('#phone-help').click(); await bo.locator('#phone-sheet .phone-row', { hasText: 'Rundgang' }).click(); await pause(300); erg.beobachtung = await bo.evaluate(() => { const da = !!document.getElementById('plan-tour'); planTour.stop(); return da; });
  await gehe(tn, 'tn_vorher');
  // Der Alarm beendet einen laufenden Rundgang sofort
  await tn.evaluate(() => planTour.start()); await pause(300);
  await ul.evaluate(() => { state.dispatch = canonicalDispatch({ keyword: 'B3 – Rundgang', address: 'Hier 1', units: {}, unitIds: [], vehicleIds: [], isRealAlarm: true }); updateDispatchHudBanner(); startScenarioTimer(true); broadcastLiveSync('ALARM_RECEIVED', { dispatch: state.dispatch, notes: '', timerStartedAt: Date.now(), timerSpeed: 1, initialImages: [], camera: currentAlarmCameraSnapshot() }); });
  await tn.waitForFunction(() => !document.getElementById('student-alarm-modal').classList.contains('hidden'), null, { timeout: 8000 }); await pause(100);
  erg.alarm = await tn.evaluate(() => [!document.getElementById('plan-tour'), document.getElementById('btn-confirm-student-alarm').contains(document.elementFromPoint(...(r => [r.x + r.width / 2, r.y + r.height / 2])(document.getElementById('btn-confirm-student-alarm').getBoundingClientRect())))]);
  await tn.evaluate(() => planTour.start()); erg.beiDialog = await tn.evaluate(() => !document.getElementById('plan-tour')); await tn.locator('#btn-confirm-student-alarm').click(); await pause(300);
  await Promise.all([gehe(ul, 'ul_gross'), gehe(tn, 'tn_gross'), gehe(bo, 'bo_gross')]);
  // Eingeklappte Leisten bleiben eingeklappt, der Schritt zeigt dann den Griff
  for (const k of ['symbols', 'log']) await ul.locator(`#phone-nav [data-nav=${k}]`).click(); await pause(400); await gehe(ul, 'ul_schmal');
  await Promise.all([ul, tn, bo].map(s => s.context().close()));
  const [t1, t2, t3] = await Promise.all([fenster('trainer', '', TABLET), fenster('student', '&username=Alex', TABLET), fenster('observer', '&username=Zuschauer', TABLET)]);
  for (const s of [t2]) if (await s.locator('#btn-confirm-student-alarm').isVisible()) await s.locator('#btn-confirm-student-alarm').tap();
  await Promise.all([gehe(t1, 'ul_tablet'), gehe(t2, 'tn_tablet'), gehe(t3, 'bo_tablet')]);
  // Drehen während des Rundgangs: gleicher oder nächster Schritt an neuer Stelle
  await t1.evaluate(() => planTour.start()); await pause(300); await t1.locator('#plan-tour [data-tour="next"]').click(); await pause(200); await t1.setViewportSize({ width: 749, height: 1194 }); await pause(900);
  erg.gedreht = await t1.evaluate(() => { const d = document.getElementById('plan-tour'); return [!!d, d && !d.querySelector('.tour-frame').hidden]; });
  await Promise.all([t1, t2, t3].map(s => s.context().close()));
  const [p1, p2, p3] = await Promise.all([fenster('trainer', '', TELEFON), fenster('student', '&username=Alex', TELEFON), fenster('observer', '&username=Zuschauer', TELEFON)]);
  if (await p2.locator('#btn-confirm-student-alarm').isVisible()) await p2.locator('#btn-confirm-student-alarm').tap();
  // Aufruf auf dem Smartphone: „?“ oben, bei der Übungsleitung unter „Mehr“
  await p2.locator('#phone-help').tap(); await p2.locator('#phone-sheet .phone-row', { hasText: 'Rundgang' }).tap(); await pause(300); erg.ausBlatt = await p2.evaluate(() => { const da = !!document.getElementById('plan-tour'); planTour.stop(); return da; }); await pause(200);
  await Promise.all([gehe(p1, 'ul_telefon'), gehe(p2, 'tn_telefon'), gehe(p3, 'bo_telefon')]);
  await Promise.all([p1, p2, p3].map(s => s.context().close()));
  return erg;
}

// Einweisung zum Mitmachen (public/tour_uebung.js): löst jede Aufgabe wie ein Mensch über den gelben Rahmen.
async function einweisung(browser, basis, fehlerImBrowser, bild) {
  const GROSS = { viewport: { width: 1280, height: 800 } }, TABLET = { viewport: { width: 1194, height: 749 }, hasTouch: true }, TELEFON = { viewport: { width: 402, height: 714 }, hasTouch: true, isMobile: true };
  const lauf = async (name, rolle, optionen, ueberspringen) => {
    const kontext = await browser.newContext(optionen), seite = await kontext.newPage(), erg = { titel: [], anfragen: [], sockel: 0, verdeckt: [] }, touch = !!optionen.hasTouch, { width, height } = optionen.viewport;
    seite.on('pageerror', e => fehlerImBrowser.push(`Einweisung ${name}: ${e.message}`)); seite.on('websocket', () => erg.sockel++);
    // Die Startseite davor fragt selbst nach Updates, unter Last auch verspätet; gezählt wird nur die Einweisung
    seite.on('request', r => { const u = new URL(r.url()); if (u.origin === basis && u.pathname.startsWith('/api/') && !/\/start\.html/.test(r.headers().referer || '')) erg.anfragen.push(`${r.method()} ${u.pathname}`); });
    // Aufruf über die Startseite; vorhandene Daten dieses Browsers bleiben unberührt
    await seite.goto(basis + '/start.html'); await seite.evaluate(() => localStorage.setItem('ffw_probe', 'eigene Daten'));
    const speicher = () => seite.evaluate(() => JSON.stringify(Object.entries(localStorage).sort())); erg.anfragen.length = 0; const vorher = await speicher();
    erg.trainerLink = await seite.locator('#learnTrainer').isVisible(); erg.trainerHinweis = await seite.locator('#learnTrainerHint').isVisible();
    await seite.locator(rolle === 'trainer' ? '#learnTrainer' : 'a.learn:not(#learnTrainer)').click(); await seite.waitForSelector('#plan-practice .tour-card', { timeout: 25000 });
    const tipp = (x, y) => touch ? seite.touchscreen.tap(x, y) : seite.mouse.click(x, y), ziehe = async (a, b) => { await seite.mouse.move(...a); await seite.mouse.down(); await seite.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 }); await seite.mouse.move(...b, { steps: 6 }); await seite.mouse.up(); };
    const stelle = () => seite.evaluate(() => { const r = document.querySelector('.tour-spot').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
    for (const ende = Date.now() + 100000; Date.now() < ende;) {
      await pause(700);
      await seite.waitForFunction(() => { const lage = JSON.stringify([...document.querySelectorAll('#plan-practice .tour-frame, #plan-practice .tour-card')].map(e => e.getBoundingClientRect())), gleich = lage === window.__lage; window.__lage = lage; return gleich; }, null, { polling: 120, timeout: 8000 });
      const l = await seite.evaluate(() => { const p = document.getElementById('plan-practice'), k = p.querySelector('.tour-card').getBoundingClientRect(), f = p.querySelector('.tour-frame'), r = f.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, e = document.elementFromPoint(x, y); return { titel: p.querySelector('h2').textContent, text: p.querySelector('.tour-text').innerText, fertig: !p.querySelector('.tour-done').hidden, rahmen: !f.hidden, dialog: [...document.querySelectorAll('.fixed.inset-0')].some(d => d.getClientRects().length), x, y, art: e?.tagName, id: e?.id, palette: !!e?.closest('#symbols-grid'), einheiten: !!e?.closest('#nm-units-grid'), verdeckt: !f.hidden && !!e?.closest('.tour-card'), drin: k.left >= 0 && k.top >= 0 && k.right <= innerWidth + 1 && k.bottom <= innerHeight + 1 }; });
      if (erg.titel.at(-1) !== l.titel) erg.titel.push(l.titel);
      // Während ein Dialog aufgeht oder der Inhalt rollt, zählt erst der zweite Befund
      if (l.verdeckt || !l.drin) { const befund = `${l.titel}: ${l.text}`; if (erg.zuletzt === befund) erg.verdeckt.push(befund); else { erg.zuletzt = befund; continue; } } else erg.zuletzt = '';
      if (l.titel === 'Das war’s') break;
      // Die Bestätigung bleibt stehen, bis „Weiter“ gedrückt wird
      if (l.fertig) { if (!ueberspringen) await pause(2200); if (await seite.evaluate(t => { const k = document.querySelector('#plan-practice .tour-card'); return k.hidden || k.querySelector('.tour-done').hidden || k.querySelector('h2').textContent !== t || !k.querySelector('.tour-text').textContent; }, l.titel)) erg.verdeckt.push(`${l.titel}: Bestätigung verschwunden`); else await seite.locator('#plan-practice [data-tour="next"]').click(); continue; }
      // Nach dem Überspringen steht kein Dialog mehr im Weg, und die letzte Aufgabe bleibt lösbar
      if (ueberspringen && !l.rahmen && l.dialog) erg.verdeckt.push(`${l.titel}: offener Dialog`);
      if (ueberspringen && !/Auftrag erledigt|Einsatz beenden/.test(l.titel) || /Willkommen|Meldung lesen/.test(l.titel)) { await seite.locator('#plan-practice [data-tour="next"]').click(); continue; }
      if (l.titel === 'Karte bewegen') { await pause(600); await ziehe([width / 2, height * .45], [width / 2 + 90, height * .55]); }
      else if (l.titel === 'Fahrzeug bewegen') await ziehe([l.x, l.y - 6], await stelle());
      else if (/Und jetzt auf die markierte/.test(l.text)) await tipp(...await stelle());
      else if (/vom Hydranten/.test(l.text)) await ziehe(...await seite.evaluate(() => ['ein_hydrant', 'ein_hlf'].map(uid => { const r = document.querySelector(`#tokens-layer [data-uid=${uid}]`).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 3]; })));
      else if (!l.rahmen || l.verdeckt) continue;
      else if (l.art === 'TEXTAREA' || l.art === 'INPUT' && l.id !== '') { erg.verdeckt.push(`${l.titel}: Textvorschlag fehlt`); await tipp(l.x, l.y); await seite.keyboard.type('Wohnungsbrand'); }
      else if (l.art === 'SELECT') await seite.selectOption('#' + l.id, { label: 'B3' });
      else if (l.einheiten) await seite.locator('#nm-units-grid input[type=checkbox]').first().click();
      else if (l.palette && !touch) await seite.locator('#symbols-grid > div').first().click();
      else await tipp(l.x, l.y);
    }
    if (bild) await seite.screenshot({ path: `${bild}/einweisung_${name}.png` });
    const anfragen = [...new Set(erg.anfragen)].sort().join();
    await seite.locator('#plan-practice [data-tour="next"]').click(); await seite.waitForURL(/start\.html/, { timeout: 8000 }).catch(() => {}); erg.zurueck = /start\.html/.test(seite.url()); erg.unberuehrt = await speicher() === vorher;
    await kontext.close(); return { ...erg, anfragen };
  };
  const alle = {}, reihe = async liste => { for (const [name, ...rest] of liste) alle[name] = await lauf(name, ...rest).catch(e => ({ abbruch: e.message.split('\n')[0], titel: [] })); };
  await Promise.all([reihe([['tn_gross', 'student', GROSS], ['tn_telefon', 'student', TELEFON], ['tn_weiter', 'student', TELEFON, true]]), reihe([['ul_gross', 'trainer', GROSS], ['ul_tablet', 'trainer', TABLET], ['ul_weiter', 'trainer', GROSS, true]])]);
  return alle;
}

async function hauptprogramm() {
  const { chromium } = playwrightLaden();
  console.log('Browserprüfung Karte und Platzierung\nServer wird in einer temporären Kopie gestartet …\n');
  const srv = await serverStarten();
  let browser;
  try {
    browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
    const { sessionCode, trainerToken } = await (await fetch(srv.basis + '/api/sessions', { method: 'POST' })).json();
    const fehlerImBrowser = [];
    // Drei Reihen neben dem Hauptablauf: Alles gleichzeitig überlastet den Rechner und verfälscht Zeitmessungen wie K-47.
    const ausfallPruefung = netzausfall(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    const schlauchPruefung = ausfallPruefung.then(() => schlaeuche(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message, rechnung: [], texte3d: [] }));
    const messPruefung = schlauchPruefung.then(() => messen(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const umrissPruefung = messPruefung.then(() => umriss(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const drehPruefung = umrissPruefung.then(() => drehleiter(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const tabletPruefung = touchBedienung(browser, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    const wiedergabePruefung = tabletPruefung.then(() => wiedergabe(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const neuladenPruefung = neuladen(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    const ebenenPruefung = neuladenPruefung.then(() => ebenen(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const kachelPruefung = ebenenPruefung.then(() => kachelNachladen(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const quellenPruefung = ebenenPruefung.then(() => kartenquellen(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const oberflaechenPruefung = quellenPruefung.then(() => oberflaeche(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const dialogPruefung = oberflaechenPruefung.then(() => dialoge(browser, srv.basis, fehlerImBrowser)).catch(e => ({ abbruch: e.message }));
    const fenster = async (name, rolle, zusatz = '') => {
      const kontext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const seite = await kontext.newPage();
      seite.on('pageerror', e => fehlerImBrowser.push(`${name}: ${e.message}`));
      if (rolle === 'trainer') await seite.addInitScript(([c, t]) => localStorage.setItem('ffw_trainer_token_v1_' + c, t), [sessionCode, trainerToken]);
      await seite.goto(`${srv.basis}/index.html?sync=network&role=${rolle}&session=${sessionCode}${zusatz}`, { waitUntil: 'domcontentloaded' });
      await seite.waitForFunction(() => networkJoined && state.mapAvailable, null, { timeout: 20000 });
      return seite;
    };
    const ul = await fenster('Übungsleitung', 'trainer');
    const tn = await fenster('Teilnehmer', 'student', '&username=Karte');
    // Reaktionszeit für Übertragung und Darstellung
    const ruhe = () => pause(250);
    const lage = (seite, uid) => seite.evaluate(u => { const t = state.tokens.find(x => x.uid === u); return t ? [t.lat, t.lng] : null; }, uid);
    const gleich = (a, b) => !!a && !!b && Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
    // Wartet kurz auf die Übertragung; liefert false, wenn die Fenster dauerhaft voneinander abweichen
    const einig = async uid => { for (let i = 0; i < 12; i++) { if (gleich(await lage(ul, uid), await lage(tn, uid))) return true; await pause(150); } return false; };
    const mitte = async (seite, sel) => { const b = await seite.locator(sel).boundingBox(); return b && [b.x + b.width / 2, b.y + b.height / 2]; };
    // Bildschirmpunkt, an dem das Zeichen laut gespeicherter Koordinate stehen muss
    const sollPunkt = (seite, uid) => seite.evaluate(u => { const t = state.tokens.find(x => x.uid === u), p = state.map.latLngToContainerPoint([t.lat, t.lng]), r = state.map.getContainer().getBoundingClientRect(); return [p.x + r.left, p.y + r.top]; }, uid);
    const nah = (a, b, tol = 2) => !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
    // Mittelpunkt ohne Beschriftung/Hinweis: linke obere Ecke per style, daher eigenes Maß
    const istPunkt = (seite, uid) => seite.evaluate(u => { const e = document.querySelector(`#tokens-layer .tactical-token[data-uid="${u}"]`); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, uid);
    // Position allein genügt nicht: Das Zeichen muss an dieser Stelle auch zuoberst zu sehen sein
    const sichtbar = async (seite, uid) => { const p = await istPunkt(seite, uid); return !!p && seite.evaluate(([x, y, u]) => document.elementFromPoint(x, y)?.closest('.tactical-token')?.dataset.uid === u, [...p, uid]); };
    const zeichen = (uid, dx, dy, extra = {}) => ul.evaluate(([uid, dx, dy, extra]) => {
      const s = state.map.getSize(), g = state.map.containerPointToLatLng([s.x / 2 + dx, s.y / 2 + dy]);
      const token = { uid, symbolId: 'vu', lat: g.lat, lng: g.lng, label: uid, note: '', rotation: 0, scale: 1, hidden: false, revealMode: 'auto', ownerRole: 'trainer', ...extra };
      state.tokens.push(token); renderAllTokens(); broadcastLiveSync('TOKEN_ADDED', { token });
    }, [uid, dx, dy, extra]);
    // Änderung aus dem anderen Fenster, nach der die Übungsleitung alle Zeichen neu aufbaut.
    // Sie betrifft ein eigenes Zeichen des Teilnehmers weit außerhalb des Kartenausschnitts.
    const listeVomTeilnehmer = () => tn.evaluate(() => {
      let t = state.tokens.find(x => x.uid === 'hilf');
      if (!t) { const m = state.map.getCenter(); t = { uid: 'hilf', symbolId: 'trupp', lat: m.lat + 0.05, lng: m.lng, label: 'hilf', note: '', rotation: 0, scale: 1, hidden: false, ownerRole: 'student', ownerName: 'Karte' }; state.tokens.push(t); broadcastLiveSync('TOKEN_ADDED', { token: t }); }
      t.note = String(Math.random()); broadcastTokenChange(t, ['note']);
    });

    console.log('── Ziehen in 2D');
    await zeichen('k1', -150, -60); await zeichen('k2', 120, 60);
    await zeichen('k3', -150, 120, { symbolId: 'trupp', ownerRole: 'student', ownerName: 'Karte' });
    await ruhe();
    const ziehen = async (seite, uid, dx, dy, mittendrin) => {
      const [x, y] = await istPunkt(seite, uid);
      await seite.mouse.move(x, y); await seite.mouse.down();
      await seite.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
      if (mittendrin) { await mittendrin(); await ruhe(); }
      await seite.mouse.move(x + dx, y + dy, { steps: 4 }); await seite.mouse.up(); await ruhe();
      return [x + dx, y + dy];
    };
    let ziel = await ziehen(ul, 'k1', 160, 40, listeVomTeilnehmer);
    pruefung('K-01', 'Zeichenliste trifft beim Ziehen ein: Zeichen folgt weiter dem Zeiger', nah(await istPunkt(ul, 'k1'), ziel) && await sichtbar(ul, 'k1'), { ist: await istPunkt(ul, 'k1'), ziel });
    pruefung('K-02', 'Danach stimmen beide Fenster überein, das Ziehen ist beendet', await einig('k1') && await ul.evaluate(() => state.activeDraggingUid) === null, { ul: await lage(ul, 'k1'), tn: await lage(tn, 'k1'), aktiv: await ul.evaluate(() => state.activeDraggingUid) });

    ziel = await ziehen(ul, 'k1', -80, 30, () => ul.evaluate(() => state.map.panBy([70, 40], { animate: false })));
    pruefung('K-03', 'Karte verschiebt sich beim Ziehen: Zeichen landet unter dem Zeiger', nah(await istPunkt(ul, 'k1'), ziel) && await einig('k1'), { ist: await istPunkt(ul, 'k1'), ziel });

    // Zoomen während des Ziehens (z. B. Mausrad), dazu trifft eine Zeichenliste ein
    ziel = await ziehen(ul, 'k1', 60, -30, async () => { await ul.evaluate(() => state.map.setZoom(state.map.getZoom() - 1, { animate: false })); await listeVomTeilnehmer(); });
    pruefung('K-16', 'Karte wird beim Ziehen gezoomt: Zeichen landet unter dem Zeiger', nah(await istPunkt(ul, 'k1'), ziel) && await einig('k1'), { ist: await istPunkt(ul, 'k1'), ziel });
    await ul.evaluate(() => state.map.setZoom(state.map.getZoom() + 1, { animate: false })); await ruhe();

    const vorKlick = await lage(ul, 'k1');
    const [kx, ky] = await istPunkt(ul, 'k1');
    await ul.mouse.move(kx, ky); await ul.mouse.down(); await ul.mouse.move(kx + 2, ky + 1); await pause(60); await ul.mouse.move(kx + 1, ky + 1); await ul.mouse.up(); await ruhe();
    pruefung('K-04', 'Anklicken mit leichtem Zittern verschiebt das Zeichen in keinem Fenster', gleich(vorKlick, await lage(ul, 'k1')) && gleich(vorKlick, await lage(tn, 'k1')), { vorKlick, ul: await lage(ul, 'k1'), tn: await lage(tn, 'k1') });

    // Zeichen wird während des Ziehens an anderer Stelle gelöscht
    await zeichen('k4', 0, -140); await ruhe();
    const [dx4, dy4] = await istPunkt(tn, 'k3');
    await tn.mouse.move(dx4, dy4); await tn.mouse.down(); await tn.mouse.move(dx4 + 20, dy4 + 10, { steps: 3 });
    await ul.evaluate(() => { state.tokens = state.tokens.filter(t => t.uid !== 'k3'); renderAllTokens(); broadcastTokenRemoval(['k3']); }); await ruhe();
    await tn.mouse.move(dx4 + 60, dy4 + 20, { steps: 3 }); await tn.mouse.up(); await ruhe();
    const nachLoeschen = [await lage(ul, 'k3'), await lage(tn, 'k3'), await tn.evaluate(() => state.activeDraggingUid)];
    pruefung('K-05', 'Löschen während des Ziehens: Zeichen bleibt gelöscht, das Ziehen wird beendet', nachLoeschen.every(x => x === null), nachLoeschen);

    console.log('── Duplizieren und Platzieren');
    await ul.evaluate(() => { state.map.panBy([200, 120], { animate: false }); selectToken('k2'); document.getElementById('btn-duplicate-token').click(); }); await ruhe();
    const dupl = await ul.evaluate(() => { const o = state.tokens.find(t => t.uid === 'k2'), d = state.tokens.at(-1), a = state.map.latLngToContainerPoint([o.lat, o.lng]), b = state.map.latLngToContainerPoint([d.lat, d.lng]); return [b.x - a.x, b.y - a.y]; });
    pruefung('K-06', 'Duplikat erscheint direkt neben dem Original, auch nach dem Verschieben der Karte', nah(dupl, [28, 28]), dupl);
    const platzieren = async label => {
      const r = await ul.evaluate(l => { const b = state.map.getContainer().getBoundingClientRect(); beginSymbolPlacement('vu', { label: l }); return [b.left, b.top]; }, label);
      const klick = [Math.round(r[0] + 420), Math.round(r[1] + 330)];
      await ul.mouse.click(...klick); await ruhe();
      return { klick, uid: await ul.evaluate(() => state.tokens.at(-1).uid) };
    };
    const neu = await platzieren('neu');
    pruefung('K-07', 'Neues Zeichen erscheint sichtbar an der angeklickten Stelle, in beiden Fenstern', nah(await istPunkt(ul, neu.uid), neu.klick) && await sichtbar(ul, neu.uid) && await einig(neu.uid), { ist: await istPunkt(ul, neu.uid), klick: neu.klick });

    await ul.click('#btn-map-options');
    console.log('── Kartenausfall');
    const hinweis = () => ul.waitForFunction(() => document.body.innerText.includes('Kartenhintergrund nicht erreichbar'), null, { timeout: 8000 }).then(() => true, () => false);
    await ul.route(u => ['sgx.geodatenzentrum.de', 'tiles.openfreemap.org'].includes(u.hostname), r => r.abort());
    for (const [id, ebene] of [['K-17', 'topo'], ['K-18', 'buildings']]) {
      await ul.evaluate(() => { lastMapOutageNotice = 0; document.querySelectorAll('#toast-container > *').forEach(e => e.remove()); });
      await ul.selectOption('#map-layer-select', ebene);
      await ul.evaluate(() => { state.map.panBy([900, 700], { animate: false }); state.map.panBy([-900, -700], { animate: false }); });
      const gemeldet = await hinweis(), aus = await platzieren('aus' + ebene);
      const bild = { gemeldet, ebene: await ul.inputValue('#map-layer-select'), alt: await sichtbar(ul, 'k1'), neu: await sichtbar(ul, aus.uid), ort: nah(await istPunkt(ul, aus.uid), aus.klick), einig: await einig(aus.uid) };
      pruefung(id, `Kartenserver fällt aus (${ebene}): Hinweis erscheint, Zeichen bleiben sichtbar und platzierbar`, bild.gemeldet && bild.ebene === ebene && bild.alt && bild.neu && bild.ort && bild.einig, bild);
      if (process.env.PLAN_BILDER) await ul.screenshot({ path: path.join(process.env.PLAN_BILDER, `ausfall-${ebene}.png`) });
      await ul.evaluate(u => { state.tokens = state.tokens.filter(t => t.uid !== u); renderAllTokens(); broadcastTokenRemoval([u]); }, aus.uid); await ruhe();
    }
    await ul.unrouteAll(); await ul.selectOption('#map-layer-select', 'topo'); await ul.selectOption('#map-layer-select', 'buildings'); await ruhe();

    console.log('── Szenarien vom früheren Taktik-Brett');
    const alt = await ul.evaluate(() => {
      const scen = { id: 'alt', title: 'B2 – Altbestand', mapState: { lat: 52.38, lng: 9.74, zoom: 18, baseLayer: 'blank' }, dispatch: { keyword: 'B2 – Altbestand', address: '', units: {} },
        boardObjects: [{ uid: 'a1', symbolId: 'vu', x: 200, y: 100, lat: null, lng: null, label: 'a1' }, { uid: 'a2', symbolId: 'vollbrand', x: 400, y: 300, lat: null, lng: null, label: 'a2' }],
        drawings: [{ id: 'z1', type: 'hose_b', color: '#ef4444', points: [{ x: 200, y: 100 }, { x: 400, y: 300 }] }] };
      openScenarioInMissionModal(scen, 'edit');
      const d = state.missionDraft, p = o => { const q = state.map.project([o.lat, o.lng], 18); return [q.x, q.y]; }, [a, b] = d.boardObjects.map(p), z = d.drawings[0].points.map(p);
      const werte = { ebene: d.baseLayer, auswahl: document.getElementById('nm-map-layer').value, abstand: [b[0] - a[0], b[1] - a[1]], linie: [z[0][0] - a[0], z[0][1] - a[1]], mitte: metersBetweenGeo(52.38, 9.74, (d.boardObjects[0].lat + d.boardObjects[1].lat) / 2, (d.boardObjects[0].lng + d.boardObjects[1].lng) / 2), original: scen.boardObjects[0].lat, optionen: document.querySelectorAll('option[value="blank"]').length };
      closeNewMissionModal(); return werte;
    });
    pruefung('K-19', 'Altes Szenario ohne Koordinaten liegt mit gleicher Anordnung am Einsatzort auf der Gebäudekarte', alt.ebene === 'buildings' && alt.auswahl === 'buildings' && nah(alt.abstand, [200, 200], 3) && nah(alt.linie, [0, 0], 1) && alt.mitte < 1 && alt.original === null && alt.optionen === 0, alt);

    // Fremde JSON-Dateien enthalten nicht immer Größe und Drehung
    await zeichen('k7', 60, -120, { scale: undefined, rotation: undefined }); await ruhe();
    pruefung('K-20', 'Zeichen ohne Größenangabe steht trotzdem genau an seiner Koordinate', nah(await istPunkt(ul, 'k7'), await sollPunkt(ul, 'k7')) && nah(await istPunkt(tn, 'k7'), await sollPunkt(tn, 'k7')), { ist: await istPunkt(ul, 'k7'), soll: await sollPunkt(ul, 'k7') });

    console.log('── Ziehen in 3D');
    await ul.evaluate(() => { const weg = state.tokens.map(t => t.uid).filter(u => !['k1', 'k2'].includes(u)); state.tokens = state.tokens.filter(t => !weg.includes(t.uid)); renderAllTokens(); broadcastTokenRemoval(weg); });
    await zeichen('k5', 0, 0, { symbolId: 'trupp' });
    await ul.evaluate(() => enterPrototype3d());
    await ul.waitForFunction(() => state.view3dActive && state.map3dMarkers.has('k5') && state.map3dMarkers.has('k2'), null, { timeout: 30000 }); await pause(600);
    const m3 = uid => mitte(ul, `.map3d-token[data-uid="${uid}"]`);
    const ziehen3d = async (uid, dx, dy, mittendrin) => {
      const [x, y] = await m3(uid);
      await ul.mouse.move(x, y); await ul.mouse.down(); await ul.mouse.move(x + dx, y + dy, { steps: 5 });
      if (mittendrin) { await mittendrin(); await ruhe(); }
      await ul.mouse.up(); await pause(400);
      return [x + dx, y + dy];
    };
    await listeVomTeilnehmer(); await ruhe();
    let vorher = await lage(ul, 'k5'); ziel = await ziehen3d('k5', -60, 50);
    pruefung('K-08', '3D: Zeichen bleibt nach eingetroffener Zeichenliste am neuen Ort, in beiden Fenstern', nah(await m3('k5'), ziel, 3) && !gleich(vorher, await lage(ul, 'k5')) && await einig('k5'), { ist: await m3('k5'), ziel, ul: await lage(ul, 'k5'), tn: await lage(tn, 'k5') });
    vorher = await lage(ul, 'k5'); ziel = await ziehen3d('k5', 40, -40, listeVomTeilnehmer);
    pruefung('K-09', '3D: Zeichenliste trifft beim Ziehen ein, Zeichen bleibt am Zeiger', nah(await m3('k5'), ziel, 3) && !gleich(vorher, await lage(ul, 'k5')) && await einig('k5') && await ul.evaluate(() => state.activeDraggingUid) === null, { ist: await m3('k5'), ziel });
    // Bewegung aus einem anderen Fenster muss im 3D-Bild ankommen
    await tn.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); t.ownerRole = 'student'; });
    await ul.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); t.ownerRole = 'student'; t.ownerName = 'Karte'; broadcastTokenChange(t, ['ownerRole', 'ownerName']); }); await ruhe();
    const vorher3d = await m3('k5');
    await tn.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); t.lng += 0.0003; renderAllTokens(); broadcastLiveSync('TOKEN_MOVED', { uid: t.uid, lat: t.lat, lng: t.lng, final: true }); }); await ruhe();
    pruefung('K-10', '3D: Verschiebung durch Teilnehmende ist sofort sichtbar', !nah(await m3('k5'), vorher3d, 10) && await einig('k5'), { vorher3d, nachher: await m3('k5') });
    // Aufdeckung durch Annäherung in 3D muss bei Teilnehmenden ankommen
    await ul.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); const token = { ...t, uid: 'k6', symbolId: 'vu', label: 'k6', hidden: true, ownerRole: 'trainer', lng: t.lng + 0.0006 }; state.tokens.push(token); renderAllTokens(); broadcastLiveSync('TOKEN_ADDED', { token }); }); await ruhe();
    const [ax, ay] = await m3('k5'), [bx, by] = await m3('k6');
    const vorAufdecken = await tn.evaluate(() => state.tokens.find(t => t.uid === 'k6')?.hidden);
    await ziehen3d('k5', (bx - ax) * 0.8, (by - ay) * 0.8);
    const aufgedeckt = [vorAufdecken, await ul.evaluate(() => state.tokens.find(t => t.uid === 'k6').hidden), await tn.evaluate(() => state.tokens.find(t => t.uid === 'k6')?.hidden)];
    pruefung('K-11', '3D: Annäherung deckt verdeckte Gefahr auch bei Teilnehmenden auf', aufgedeckt[0] === undefined && aufgedeckt[1] === false && aufgedeckt[2] === false, aufgedeckt);
    // k6 liegt direkt daneben und würde k5 überdecken
    await ul.evaluate(() => { state.tokens = state.tokens.filter(t => t.uid !== 'k6'); renderAllTokens(); broadcastTokenRemoval(['k6']); leavePrototype3d(); }); await ruhe();
    pruefung('K-12', 'Zurück in 2D: Zeichen steht an seiner Koordinate', nah(await istPunkt(ul, 'k5'), await sollPunkt(ul, 'k5')) && await sichtbar(ul, 'k5'), { ist: await istPunkt(ul, 'k5'), soll: await sollPunkt(ul, 'k5'), obenauf: await ul.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 3).map(e => e.dataset?.uid || e.id || e.tagName), await istPunkt(ul, 'k5')) });

    const endstand = await lage(ul, 'k5');
    await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.tokens.length > 0, null, { timeout: 20000 });
    pruefung('K-13', 'Nach dem Neuladen der Übungsleitung stehen die Zeichen unverändert', gleich(endstand, await lage(ul, 'k5')), { endstand, neu: await lage(ul, 'k5') });

    console.log('── Gleichzeitige Änderungen');
    await ul.evaluate(() => { document.getElementById('board-container').scrollIntoView(); });
    await zeichen('g1', -200, -120); await zeichen('g2', -200, 0, { symbolId: 'trupp', ownerRole: 'student', ownerName: 'Karte' });
    await zeichen('g3', 200, -120, { symbolId: 'trupp', ownerRole: 'student', ownerName: 'Karte' }); await ruhe();
    const feld = (seite, uid, name) => seite.evaluate(([u, n]) => state.tokens.find(t => t.uid === u)?.[n], [uid, name]);
    const beschriften = (seite, uid, text) => seite.evaluate(([u, x]) => { selectToken(u); const e = document.getElementById('inp-token-label'); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, [uid, text]);
    const bewegen = (seite, uid, d) => seite.evaluate(([u, d]) => { const t = state.tokens.find(x => x.uid === u), from = { fromLat: t.lat, fromLng: t.lng }; t.lng += d; renderAllTokens(); finishTokenMove(state.tokens.find(x => x.uid === u), true, from); }, [uid, d]);
    let verloren = 0;
    for (let i = 0; i < 10; i++) {
      const soll = (await lage(tn, 'g2'))[1] + 0.00002;
      await Promise.all([bewegen(tn, 'g2', 0.00002), beschriften(ul, 'g1', `Runde ${i}`)]); await ruhe();
      const ok = [ul, tn].map(async s => Math.abs((await lage(s, 'g2'))[1] - soll) < 1e-7 && await feld(s, 'g1', 'label') === `Runde ${i}`);
      if (!(await Promise.all(ok)).every(Boolean)) verloren += 1;
    }
    pruefung('K-21', 'Verschieben und Beschriften im selben Moment: 10 Runden ohne Verlust', verloren === 0, { verloren });
    verloren = 0;
    for (let i = 0; i < 5; i++) {
      const soll = (await lage(tn, 'g2'))[1] - 0.00002;
      await Promise.all([bewegen(tn, 'g2', -0.00002), beschriften(ul, 'g2', `Selbes ${i}`)]); await ruhe();
      const ok = [ul, tn].map(async s => Math.abs((await lage(s, 'g2'))[1] - soll) < 1e-7 && await feld(s, 'g2', 'label') === `Selbes ${i}`);
      if (!(await Promise.all(ok)).every(Boolean)) verloren += 1;
    }
    pruefung('K-22', 'Dasselbe Zeichen verschieben und beschriften: beides bleibt erhalten', verloren === 0, { verloren });
    verloren = 0;
    for (let i = 0; i < 5; i++) {
      await Promise.all([beschriften(tn, 'g3', `TN ${i}`), beschriften(ul, 'g3', `UL ${i}`)]); await ruhe();
      if (await feld(ul, 'g3', 'label') !== await feld(tn, 'g3', 'label')) verloren += 1;
    }
    pruefung('K-23', 'Dasselbe Feld im selben Moment geändert: beide Fenster zeigen denselben Text', verloren === 0, { abweichend: verloren });
    await Promise.all([bewegen(tn, 'g3', 0.0001), ul.evaluate(() => { selectToken('g3'); document.getElementById('btn-delete-token').click(); })]); await ruhe();
    pruefung('K-24', 'Löschen und Verschieben im selben Moment: Zeichen ist überall weg', !(await lage(ul, 'g3')) && !(await lage(tn, 'g3')), { ul: await lage(ul, 'g3'), tn: await lage(tn, 'g3') });
    // Unerlaubte Verschiebung (Oberfläche umgangen): Das Fenster darf nicht auf dem falschen Stand stehen bleiben
    const erlaubt = await lage(ul, 'g1'); await bewegen(tn, 'g1', 0.001); await ruhe();
    pruefung('K-25', 'Abgelehnte Verschiebung springt sofort an die gültige Stelle zurück', gleich(await lage(tn, 'g1'), erlaubt) && gleich(await lage(ul, 'g1'), erlaubt), { erlaubt, tn: await lage(tn, 'g1') });
    // Annäherung durch Teilnehmende: alle Fenster und ein später beitretendes müssen dasselbe zeigen
    await zeichen('g4', -200, 150, { hidden: true });
    const abstand = await ul.evaluate(() => { const a = state.tokens.find(t => t.uid === 'g2'), b = state.tokens.find(t => t.uid === 'g4'); a.lat = b.lat; selectToken(null); return b.lng - a.lng; }); await ruhe();
    await tn.evaluate(([d, lat]) => { const t = state.tokens.find(x => x.uid === 'g2'); t.lat = lat; t.lng += d; finishTokenMove(t, true); }, [abstand + 0.0001, await ul.evaluate(() => state.tokens.find(x => x.uid === 'g4').lat)]); await ruhe();
    const spaet = await fenster('Später Teilnehmer', 'student', '&username=Spaet'); await spaet.waitForFunction(() => state.tokens.length > 0); await ruhe();
    const verdeckt = [await feld(ul, 'g4', 'hidden'), await feld(tn, 'g4', 'hidden'), await feld(spaet, 'g4', 'hidden')];
    pruefung('K-26', 'Erkundung durch Teilnehmende deckt in allen Fenstern auf, auch bei spätem Beitritt', verdeckt.every(v => v === false), verdeckt);
    // Kurzer Verbindungsabbruch der Übungsleitung: Änderungen beider Seiten bleiben erhalten
    const vorAbbruch = (await lage(tn, 'g2'))[1];
    await ul.evaluate(() => networkSocket.close()); await ul.waitForFunction(() => !networkJoined);
    await beschriften(ul, 'g1', 'offline beschriftet'); await bewegen(tn, 'g2', 0.0002);
    await ul.waitForFunction(() => networkJoined, null, { timeout: 15000 }); await ruhe(); await ruhe();
    const nachAbbruch = await Promise.all([ul, tn, spaet].map(async s => [Math.abs((await lage(s, 'g2'))[1] - vorAbbruch - 0.0002) < 1e-7, await feld(s, 'g1', 'label')]));
    pruefung('K-27', 'Verbindungsabbruch der Übungsleitung: Änderungen beider Seiten bleiben erhalten', nachAbbruch.every(([a, b]) => a && b === 'offline beschriftet'), nachAbbruch);
    // Debriefing: gleichzeitige Änderungen verschiedener Personen werden einzeln und mit dem richtigen Urheber aufgezeichnet
    await ul.evaluate(() => { const d = canonicalDispatch(state.dispatch); broadcastLiveSync('ALARM_RECEIVED', { dispatch: { ...d, keyword: 'Prüfung' } }); }); await ruhe();
    await Promise.all([beschriften(ul, 'g1', 'Text Leitung'), beschriften(tn, 'g2', 'Text Teilnehmer')]); await pause(1500);
    await ul.evaluate(() => { selectToken('g1'); document.getElementById('btn-delete-token').click(); }); await pause(1300);
    const protokoll = await ul.evaluate(() => state.debrief.events.filter(e => e.type === 'TOKENS_SYNC').map(e => `${e.actor}: ${e.label}`));
    pruefung('K-29', 'Debriefing: gleichzeitige Änderungen stehen einzeln mit richtigem Urheber im Verlauf', protokoll.length === 3 && /^Übungsleitung: .*„Text Leitung“/.test(protokoll.find(x => x.includes('Leitung“')) || '') && /^Karte: .*„Text Teilnehmer“/.test(protokoll.find(x => x.includes('Teilnehmer“')) || '') && protokoll[2].includes('entfernt'), protokoll);
    // Beobachtungsfenster folgt dem Teilnehmer, auch bei Einzeländerungen
    const beob = await fenster('Beobachtung', 'observer');
    await beob.waitForFunction(() => [...document.getElementById('observer-participant-select').options].some(o => o.textContent.includes('Karte')));
    await beob.evaluate(() => { const s = document.getElementById('observer-participant-select'); s.value = [...s.options].find(o => o.textContent.includes('Karte')).value; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await beob.waitForFunction(() => state.tokens.length > 0, null, { timeout: 8000 }).catch(() => {});
    await beschriften(ul, 'g2', 'für Beobachter'); await bewegen(tn, 'g2', 0.00005); await pause(800);
    pruefung('K-32', 'Beobachtungsfenster zeigt Verschieben und Beschriften wie der Teilnehmer', await feld(beob, 'g2', 'label') === 'für Beobachter' && gleich(await lage(beob, 'g2'), await lage(tn, 'g2')), [await feld(beob, 'g2', 'label'), await lage(beob, 'g2'), await lage(tn, 'g2')]);
    await beob.close();
    const trennen = async s => { await s.evaluate(() => networkSocket.close()); await s.waitForFunction(() => !networkJoined); };
    const verbunden = async s => { await s.waitForFunction(() => networkJoined, null, { timeout: 15000 }); await ruhe(); await ruhe(); };
    // Teilnehmer arbeitet ohne Verbindung weiter: verschiebt, stellt auf und löscht
    await zeichen('g5', 100, 150, { symbolId: 'trupp', ownerRole: 'student', ownerName: 'Karte' }); await tn.waitForFunction(() => state.tokens.some(t => t.uid === 'g5'), null, { timeout: 10000 });
    await trennen(tn); await bewegen(tn, 'g2', 0.0001); const ohneNetz = await lage(tn, 'g2');
    await tn.evaluate(() => { selectToken('g5'); document.getElementById('btn-delete-token').click(); addTokenToBoard('trupp', 300, 300, { label: 'offline neu' }); });
    await verbunden(tn);
    // Unter Last kommt der Abgleich gelegentlich erst nach mehreren Sekunden an; entscheidend ist, dass nichts fehlt oder doppelt ist
    const abgleich = () => Promise.all([ul, tn, spaet].map(async s => gleich(await lage(s, 'g2'), ohneNetz) && !(await lage(s, 'g5')) && await s.evaluate(() => state.tokens.filter(t => t.label === 'offline neu').length) === 1));
    for (let i = 0; i < 40 && !(await abgleich()).every(Boolean); i++) await pause(250);
    await ruhe(); const nachher = await abgleich();
    pruefung('K-30', 'Teilnehmer arbeitet ohne Verbindung weiter: alles kommt genau einmal an', nachher.every(Boolean), nachher);
    // Übungsleitung ersetzt die Lage ohne Verbindung: Das gilt danach für alle, alte Zeichen kehren nicht zurück
    await trennen(ul); await ul.evaluate(() => document.getElementById('btn-clear-all-board').click()); await ul.click('#confirm-dialog-ok'); await zeichen('g6', 0, 0); await verbunden(ul);
    const inhalt = () => Promise.all([ul, tn, spaet].map(s => s.evaluate(() => state.tokens.map(t => t.uid).join())));
    for (let i = 0; i < 40 && !(await inhalt()).every(x => x === 'g6'); i++) await pause(250);
    await ruhe(); const geleert = await inhalt();
    pruefung('K-31', 'Übungsleitung leert die Platte ohne Verbindung: gilt danach in allen Fenstern', geleert.every(x => x === 'g6'), geleert);
    pruefung('K-28', 'Alle eigenen Änderungen sind vom Server bestätigt', (await Promise.all([ul, tn].map(s => s.evaluate(() => typeof unconfirmedTokenPackets === 'undefined' ? -1 : unconfirmedTokenPackets.size)))).every(n => n === 0), '');
    await spaet.close();

    console.log('── Gleichzeitig zeichnen');
    const linie = (id, rolle, y) => ({ id, type: 'hose_c', color: '#EF4444', ownerRole: rolle, ownerName: rolle === 'student' ? 'Karte' : 'Übungsleitung', y });
    const einzeichnen = (seite, d) => seite.evaluate(d => { const m = state.map.getCenter(), { y, ...rest } = d, z = { ...rest, points: [{ lat: m.lat + y, lng: m.lng - 0.0004 }, { lat: m.lat + y, lng: m.lng + 0.0004 }] }; state.drawings.push(z); redrawCanvas(); broadcastDrawingChange([z]); }, d);
    const zeichnungen = seite => seite.evaluate(() => state.drawings.map(d => d.id).sort().join());
    const alleGleich = async soll => { for (let i = 0; i < 20; i++) { const a = [await zeichnungen(ul), await zeichnungen(tn)]; if (a.every(x => x === soll)) return a; await pause(100); } return [await zeichnungen(ul), await zeichnungen(tn)]; };
    await ul.evaluate(() => document.getElementById('btn-clear-draw').click()); if (await ul.locator('#confirm-dialog-ok').isVisible()) await ul.click('#confirm-dialog-ok'); await ruhe();
    await Promise.all([...[1, 2, 3].map(n => einzeichnen(ul, linie(`u${n}`, 'trainer', n * 0.0001))), ...[1, 2, 3].map(n => einzeichnen(tn, linie(`t${n}`, 'student', -n * 0.0001)))]);
    let stand = await alleGleich('t1,t2,t3,u1,u2,u3');
    pruefung('K-42', 'Gleichzeitig gezeichnet: alle Zeichnungen bleiben in beiden Fenstern', stand.every(x => x === 't1,t2,t3,u1,u2,u3'), stand);
    // Echte Bedienung: Teilnehmer zeichnet mit der Maus, während die Übungsleitung eine Linie löscht; danach Rückgängig
    await tn.evaluate(() => document.getElementById('student-alarm-modal').classList.add('hidden'));
    const flaecheTn = await tn.locator('#drawing-canvas').boundingBox(), start = [flaecheTn.x + flaecheTn.width / 2, flaecheTn.y + flaecheTn.height / 2];
    await tn.evaluate(() => setActiveTool('arrow')); await tn.mouse.move(...start); await tn.mouse.down(); await tn.mouse.move(start[0] + 40, start[1] + 30, { steps: 3 });
    await ul.evaluate(() => { selectDrawing('u2'); deleteSelectedDrawing(); }); await ruhe();
    await tn.mouse.move(start[0] + 80, start[1] + 50, { steps: 3 }); await tn.mouse.up(); await tn.evaluate(() => setActiveTool('select')); await ruhe();
    const pfeil = await ul.evaluate(() => state.drawings.find(d => d.type === 'arrow')), ohneU2 = await Promise.all([ul, tn].map(s => s.evaluate(() => !state.drawings.some(d => d.id === 'u2'))));
    await tn.evaluate(() => document.getElementById('btn-undo-draw').click());
    stand = await alleGleich('t1,t2,t3,u1,u3');
    pruefung('K-43', 'Löschen während andere zeichnen und eigenes Rückgängig wirken nur auf die gemeinte Zeichnung', pfeil?.points.length === 2 && pfeil.ownerName === 'Karte' && ohneU2.every(Boolean) && stand.every(x => x === 't1,t2,t3,u1,u3'), { pfeil: pfeil?.ownerName, ohneU2, stand });
    // Verbindungsabbruch der Übungsleitung: beide zeichnen weiter, nichts geht verloren
    await ul.evaluate(() => networkSocket.close()); await ul.waitForFunction(() => !networkJoined);
    await einzeichnen(ul, linie('u4', 'trainer', 0.0004)); await ul.evaluate(() => { selectDrawing('u1'); deleteSelectedDrawing(); }); await einzeichnen(tn, linie('t4', 'student', -0.0004)); await tn.evaluate(() => { selectDrawing('t1'); deleteSelectedDrawing(); });
    await ul.waitForFunction(() => networkJoined, null, { timeout: 15000 }); await ruhe();
    stand = await alleGleich('t2,t3,t4,u3,u4');
    pruefung('K-44', 'Verbindungsabbruch beim Zeichnen: neue und gelöschte Zeichnungen beider Seiten stimmen danach', stand.every(x => x === 't2,t3,t4,u3,u4') && await ul.evaluate(() => unconfirmedTokenPackets.size) === 0, stand);
    // Teilnehmer löscht „alle“: nur die eigenen; Übungsleitung löscht danach alle
    await tn.evaluate(() => document.getElementById('btn-clear-draw').click()); await tn.click('#confirm-dialog-ok'); const nurUl = await alleGleich('u3,u4');
    await ul.evaluate(() => document.getElementById('btn-clear-draw').click()); await ul.click('#confirm-dialog-ok'); const leer = await alleGleich('');
    pruefung('K-45', '„Alle löschen“ entfernt bei Teilnehmenden nur eigene, bei der Übungsleitung alle Zeichnungen', nurUl.every(x => x === 'u3,u4') && leer.every(x => x === ''), { nurUl, leer });

    // Vier Leitungen: t4 entstand, während die Übungsleitung getrennt war, und wird nachgetragen.
    const zVerlauf = await ul.evaluate(() => state.debrief.events.filter(e => e.type === 'DRAWINGS_SYNC').map(e => `${e.actor}: ${e.title || ''} ${e.text || e.description || e.label || ''}`.trim()));
    pruefung('K-46', 'Debriefing: Zeichnungen stehen einzeln mit richtigem Urheber und Text im Verlauf', zVerlauf.filter(x => /^Karte: .*C-Schlauchleitung eingezeichnet/.test(x)).length === 4 && zVerlauf.some(x => /^Karte: .*Pfeil eingezeichnet/.test(x)) && zVerlauf.some(x => /^Übungsleitung: .*C-Schlauchleitung gelöscht/.test(x)) && zVerlauf.some(x => /^Karte: .*Taktische Eintragungen gelöscht/.test(x)), zVerlauf);

    console.log('── Nur Koordinaten: Fenstergröße, Speicherung, Altdaten');
    await ul.evaluate(() => {
      const c = state.map.getCenter(), z = (id, type, extra) => ({ id, type, color: '#ef4444', ownerRole: 'trainer', ownerName: 'Übungsleitung', ...extra });
      state.drawings = [z('n1', 'note', { text: 'Notiz', lat: c.lat + 0.0002, lng: c.lng }), z('l1', 'hose_b', { points: [{ lat: c.lat, lng: c.lng }, { lat: c.lat - 0.0003, lng: c.lng + 0.0004 }] })];
      redrawCanvas(); broadcastLiveSync('DRAWINGS_SYNC', { changed: state.drawings, removed: [] });
    });
    await zeichen('f1', -120, 80); await ruhe();
    const vorGroesse = await lage(ul, 'f1');
    const anKoordinate = async s => nah(await istPunkt(s, 'f1'), await sollPunkt(s, 'f1')) && s.evaluate(() => { const q = state.drawings.find(d => d.id === 'n1'), p = drawingScreenPoints(q)[0], m = state.map.latLngToContainerPoint([q.lat, q.lng]); return Math.hypot(p.x - m.x, p.y - m.y) <= 1; });
    const groessen = [];
    for (const [w, h] of [[1600, 1000], [820, 640], [1280, 800]]) {
      await tn.setViewportSize({ width: w, height: h }); await ul.setViewportSize({ width: 2100 - w, height: 1500 - h }); await pause(500);
      groessen.push(await anKoordinate(ul), await anKoordinate(tn), gleich(vorGroesse, await lage(ul, 'f1')) && gleich(vorGroesse, await lage(tn, 'f1')));
    }
    await ul.setViewportSize({ width: 1280, height: 800 }); await pause(400);
    pruefung('K-33', 'Fenstergröße geändert: Zeichen und Zeichnungen bleiben an ihrer Koordinate', groessen.every(Boolean), groessen);
    await tn.setViewportSize({ width: 900, height: 700 }); await pause(400);
    await tn.evaluate(() => document.getElementById('student-alarm-modal')?.classList.add('hidden'));
    await zeichen('f2', 40, 40, { symbolId: 'trupp', ownerRole: 'student', ownerName: 'Karte' }); await ruhe();
    await tn.waitForFunction(() => state.tokens.some(x => x.uid === 'f2'), null, { timeout: 8000 });
    await tn.evaluate(() => { const t = state.tokens.find(x => x.uid === 'f2'); state.map.setView([t.lat, t.lng], state.map.getZoom(), { animate: false }); }); await ruhe();
    ziel = await ziehen(tn, 'f2', 70, -50);
    pruefung('K-34', 'Ziehen im kleineren Fenster: Zeichen folgt dem Zeiger und steht überall an derselben Koordinate', nah(await istPunkt(tn, 'f2'), ziel) && await einig('f2') && nah(await istPunkt(ul, 'f2'), await sollPunkt(ul, 'f2')), { ist: await istPunkt(tn, 'f2'), ziel });
    await tn.setViewportSize({ width: 1280, height: 800 });
    // Freihandlinie und Notiz mit der Maus erzeugen
    await ul.evaluate(() => { state.activeTool = 'pen'; const c = document.getElementById('drawing-canvas'), r = c.getBoundingClientRect(), e = (t, x, y, w = c) => w.dispatchEvent(new MouseEvent(t, { clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true })); e('mousedown', 300, 300); e('mousemove', 350, 320); e('mousemove', 400, 380); e('mouseup', 400, 380); state.activeTool = 'note'; e('mousedown', 450, 300); document.getElementById('inp-inline-note').value = 'mit Maus'; confirmInlineNote(); state.activeTool = 'select'; });
    await tn.waitForFunction(() => state.drawings.length === 4, null, { timeout: 5000 }).catch(() => {});
    const punkte = o => JSON.stringify(o).match(/"(x|y|fromX|fromY)":/g) || [];
    const gespeichert = await ul.evaluate(() => ({ zeichen: state.tokens, zeichnungen: state.drawings, szenario: buildCurrentScenarioObject('s', 's'), debriefing: window.planDebriefData.snapshot(), ereignisse: state.debrief?.events }));
    const beimTn = await tn.evaluate(() => ({ zeichen: state.tokens, zeichnungen: state.drawings }));
    pruefung('K-35', 'Zeichen, Zeichnungen, Szenario und Debriefing enthalten nur Koordinaten', !punkte(gespeichert).length && !punkte(beimTn).length && beimTn.zeichnungen.length === 4 && beimTn.zeichnungen.every(d => (d.type === 'note' ? [d] : d.points).every(p => Number.isFinite(p.lat) && Number.isFinite(p.lng))) && gespeichert.szenario.formatVersion === 2, { ul: punkte(gespeichert).length, tn: punkte(beimTn).length, anzahl: beimTn.zeichnungen.length, version: gespeichert.szenario.formatVersion });
    // Archiviertes Debriefing im alten Format: Koordinaten fehlen, Fenster sind verschieden groß
    const altesDebriefing = { formatVersion: 20, id: 'debrief_alt_1', title: 'Altbestand', address: '', startedAt: '2026-01-01T10:00:00.000Z', events: [{ type: 'ALARM_RECEIVED', label: 'a', seconds: 0 }, { type: 'TOKEN_MOVED', label: 'b', seconds: 5 }], leadershipEvents: [], messages: [], snapshots: [0, 1].map(i => ({ eventIndex: i, state: {
      tokens: [{ uid: 'd1', symbolId: 'vu', x: 200, y: 100, lat: null, lng: null, label: 'd1' }, { uid: 'd2', symbolId: 'trupp', x: 400 + i * 100, y: 300, lat: null, lng: null, label: 'd2' }],
      drawings: [{ id: 'dz', type: 'hose_b', color: '#ef4444', points: [{ x: 200, y: 100 }, { x: 400, y: 300 }] }], map: { layer: 'buildings', center: i ? null : { lat: 52.38, lng: 9.74 }, zoom: i ? null : 18 }, vehicleStatuses: {}, incidentLog: [], timerSeconds: i } })) };
    const alteAnsicht = await ul.evaluate(async d => {
      await fetch('/api/debriefings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ debrief: d }) });
      if (!window.planDebriefData.migrate) return null;
      const neu = window.planDebriefData.migrate(JSON.parse(JSON.stringify(d))), px = o => { const q = state.map.project([o.lat, o.lng], 18); return [q.x, q.y]; };
      const [s0, s1] = neu.snapshots.map(x => x.state), diff = (a, b) => px(b).map((v, i) => v - px(a)[i]);
      return { version: neu.formatVersion, abstand: diff(s0.tokens[0], s0.tokens[1]), ruhend: diff(s0.tokens[0], s1.tokens[0]), bewegt: diff(s0.tokens[1], s1.tokens[1]), linie: diff(s0.tokens[0], s0.drawings[0].points[0]), mitte: !!s1.map.center, reste: (JSON.stringify(neu).match(/"(x|y)":/g) || []).length };
    }, altesDebriefing);
    pruefung('K-36', 'Altes Debriefing ohne Koordinaten: Anordnung und Bewegung bleiben über den Verlauf erhalten', !!alteAnsicht && alteAnsicht.version === 21 && nah(alteAnsicht.abstand, [200, 200], 3) && nah(alteAnsicht.ruhend, [0, 0], 0.1) && nah(alteAnsicht.bewegt, [100, 0], 3) && nah(alteAnsicht.linie, [0, 0], 0.1) && alteAnsicht.mitte && alteAnsicht.reste === 0, alteAnsicht);

    // Lagebild: genau ein Download, mit Karte, Zeichnung und echtem Zeichensymbol an der richtigen Stelle
    const downloads = []; ul.on('download', d => downloads.push(d));
    await zeichen('p1', -100, -120, { symbolId: 'hlf20', label: 'HLF 20 · Probe', note: 'Riegelstellung' });
    await zeichen('p2', 130, -120, { symbolId: 'vollbrand', label: 'Vollbrand', scale: 1.4 }); await zeichen('p3', 20, 60, { symbolId: 'trupp', label: 'Angriffstrupp', rotation: 30 }); await ruhe();
    await ul.evaluate(() => { const c = state.map.getContainer(), g = (x, y) => screenToGeo(c.clientWidth / 2 + x, c.clientHeight / 2 + y); state.drawings = [{ id: 'pl', type: 'hose_b', color: '#ff00ff', points: [g(-200, 0), g(200, 0)] }]; redrawCanvas(); });
    await ul.locator('#phone-nav [data-nav=more]').click(); await ul.locator('#phone-sheet .phone-row', { hasText: 'Lagebild' }).click();
    for (let i = 0; i < 40 && !downloads.length; i++) await pause(250);
    await pause(1500);
    if (process.env.PLAN_BILDER && downloads[0]) await downloads[0].saveAs(path.join(process.env.PLAN_BILDER, 'lagebild.png'));
    const lagebild = async () => ul.evaluate(async () => {
      const aufnahme = async () => { const c = await window.Debriefing.renderBoardImage({ scale: 1 }); return c.getContext('2d'); }, rect = document.getElementById('board-container').getBoundingClientRect(), k = state.map.getContainer();
      const mit = await aufnahme(), t = state.tokens.find(x => x.uid === 'p1'), e = document.querySelector('#tokens-layer .tactical-token[data-uid="p1"] .token-box').getBoundingClientRect(), feld = [e.left - rect.left, e.top - rect.top, e.width, e.height].map(Math.round);
      const a = mit.getImageData(...feld).data; document.querySelector('#tokens-layer .tactical-token[data-uid="p1"]').style.opacity = '0'; const b = (await aufnahme()).getImageData(...feld).data; renderAllTokens();
      let anders = 0, rot = 0; for (let i = 0; i < a.length; i += 4) { if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 60) anders++; if (a[i] > 170 && a[i + 1] < 70 && a[i + 2] < 70) rot++; }
      const alles = mit.getImageData(0, 0, mit.canvas.width, mit.canvas.height).data; let hell = 0; for (let i = 0; i < alles.length; i += 4) if (alles[i] > 180 && alles[i + 1] > 180 && alles[i + 2] > 170) hell++;
      const linie = mit.getImageData(Math.round(k.clientWidth / 2) - 160, Math.round(k.clientHeight / 2) - 3, 60, 6).data; let magenta = 0; for (let i = 0; i < linie.length; i += 4) if (linie[i] > 200 && linie[i + 1] < 90 && linie[i + 2] > 200) magenta++;
      return { zeichenflaeche: anders / (a.length / 4), rot: rot / (a.length / 4), karte: hell / (alles.length / 4), linie: magenta };
    });
    const bild = await lagebild();
    pruefung('K-37', 'Lagebild (PNG): ein Download mit Karte, Zeichnung und Zeichensymbol an der richtigen Stelle', downloads.length === 1 && bild.zeichenflaeche > 0.2 && bild.rot > 0.02 && bild.karte > 0.3 && bild.linie > 50, { downloads: downloads.length, ...bild });

    // Gemeinsame Darstellung (map_rendering.js): Hauptkarte, 3D und Einsatzdialog zeigen dasselbe
    console.log('── Gemeinsame Darstellung');
    const foto = async (name, wahl) => { if (process.env.PLAN_BILDER) await ul.locator(wahl).screenshot({ path: path.join(process.env.PLAN_BILDER, `${name}.png`) }); };
    await ul.evaluate(() => {
      state.tokens = []; state.map.setZoom(18, { animate: false });
      const s = state.map.getSize(), g = (x, y) => { const p = state.map.containerPointToLatLng([s.x / 2 + x, s.y / 2 + y]); return { lat: p.lat, lng: p.lng }; };
      const z = (uid, x, y, e) => ({ uid, ...g(x, y), note: '', rotation: 0, scale: 1, hidden: false, revealMode: 'auto', ownerRole: 'trainer', ...e });
      state.tokens = [z('g1', -170, -110, { symbolId: 'hlf20', label: 'HLF 20', note: 'Riegelstellung' }), z('g2', 150, -110, { symbolId: 'vollbrand', label: 'Vollbrand', scale: 1.5 }), z('g3', -170, 90, { symbolId: 'trupp', label: 'Angriffstrupp', rotation: 60 }), z('g4', 160, 110, { symbolId: 'vu', label: 'VU', hidden: true })];
      const d = (id, type, ...p) => ({ id, type, color: '#EF4444', ownerRole: 'trainer', ownerName: 'Übungsleitung', points: p.map(q => g(...q)) });
      state.drawings = [d('z1', 'hose_b', [-260, -30], [-50, -30]), d('z2', 'hose_c', [-260, 0], [-50, 0]), d('z3', 'arrow', [-40, 150], [60, 100]), d('z4', 'work_zone', [20, 0], [70, 0]), d('z5', 'cordon', [20, 0], [110, 0]), d('z6', 'pen', [-60, -150], [-30, -170], [0, -150]), { id: 'z7', type: 'note', text: 'Bereitstellung', color: '#F59E0B', ownerRole: 'trainer', ...g(-40, 190) }];
      state.drawings.forEach(i => { if (DRAWING_ZONES[i.type]) i.radiusMeters = metersBetweenGeo(i.points[0].lat, i.points[0].lng, i.points[1].lat, i.points[1].lng); });
      state.selectedTokenId = null; state.selectedDrawingId = null; renderAllTokens(); redrawCanvas();
    });
    await ruhe(); await foto('sicht-2d', '#board-container');
    // Liefert je Ansicht das Aussehen aller Zeichen, den größten Abstand Symbolmitte–Koordinate und die Zeichnungen.
    const ansicht = art => ul.evaluate(art => {
      const map = { haupt: state.map, '3d': state.map3d, editor: state.missionDraft.editorMap, pruefen: state.missionDraft.reviewMap }[art];
      const flaeche = document.getElementById({ haupt: 'map', '3d': 'map-3d', editor: 'nm-editor-map', pruefen: 'nm-review-map' }[art]), r = flaeche.getBoundingClientRect();
      const punkt = o => { const p = art === '3d' ? map.project([o.lng, o.lat]) : map.latLngToContainerPoint([o.lat, o.lng]); return [r.left + p.x, r.top + p.y]; };
      // Wohin eine Beschriftung auf der Hauptkarte ausweicht, gehört nicht zum Aussehen (K-120).
      const ohnePlatz = e => { const k = e.cloneNode(true); resetLabelPlaces(k); return k.innerHTML.replace(/\s+/g, ' '); };
      const wurzel = art === 'haupt' ? document.getElementById('tokens-layer') : flaeche, ab = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const knoten = state.tokens.map(t => wurzel.querySelector(`.tactical-token[data-uid="${t.uid}"]`)), mitte = e => { const q = e.getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; };
      const zeichnungen = art === 'haupt' ? null : [...flaeche.querySelectorAll('#map3d-drawings > g, .map-drawings-layer > g')];
      const versatz = zeichnungen?.map((g, i) => { const d = state.drawings[i], e = g.querySelector(DRAWING_ZONES[d.type] ? 'circle' : d.type === 'note' ? 'rect' : 'path'); if (!e) return 999; const m = e.getScreenCTM(); if (DRAWING_ZONES[d.type]) return ab(mitte(e), punkt(d.points[0])); const q = d.type === 'note' ? { x: Number(e.getAttribute('x')) + 4, y: Number(e.getAttribute('y')) + 16 } : e.getPointAtLength(0); return ab([m.a * q.x + m.e, m.d * q.y + m.f], punkt(d.type === 'note' ? d : d.points[0])); });
      return {
        aussehen: knoten.map(e => e && [ohnePlatz(e), e.offsetWidth, e.offsetHeight, e.querySelector('.token-box > *')?.getBoundingClientRect().width > 20, e.classList.contains('hidden-fog-trainer'), e.style.transform].join('|')),
        zeichen: Math.max(...knoten.map((e, i) => e ? ab(mitte(e.querySelector('.token-box')), punkt(state.tokens[i])) : 999)),
        zeichnungen: versatz && Math.max(...versatz), anzahl: zeichnungen?.length,
        formen: zeichnungen?.map(g => [...g.children].map(e => [e.tagName, e.getAttribute('stroke'), e.getAttribute('stroke-width'), e.getAttribute('stroke-dasharray'), e.textContent].join(',')).join(';')).join('|')
      };
    }, art);
    const ansichten = { haupt: await ansicht('haupt') };
    await ul.evaluate(() => { document.querySelector('#map-layer-select').value = 'buildings'; vehicleModelsOn = false; enterPrototype3d(); }); // Vergleich ohne Körper, diese prüft K-153
    await ul.waitForFunction(() => state.view3dActive && state.map3dMarkers.has('g4') && document.querySelectorAll('#map3d-drawings > g').length === 7, null, { timeout: 30000 }).catch(() => {}); await pause(800);
    ansichten['3d'] = await ansicht('3d'); await foto('sicht-3d', '#board-container'); await ul.evaluate(() => { vehicleModelsOn = true; refresh3dTacticalContent(); });
    await ul.evaluate(() => { select3dItem('drawing', 'z1'); render3dDrawingOverlay(); });
    const auswahl3d = await ul.evaluate(() => document.querySelector('#map3d-drawings > g').querySelectorAll('[stroke="#F59E0B"]').length);
    await ul.evaluate(() => { select3dItem(null, null); leavePrototype3d(); const s = buildCurrentScenarioObject('Darstellung', ''); openScenarioInMissionModal(s, 'edit'); }); await pause(700);
    await foto('dialog-1', '#nm-preview-map');
    const vorschau = await ul.evaluate(() => { const e = document.querySelector('#nm-preview-map .tactical-token[data-uid="g2"]'); return { html: e?.innerHTML.replace(/\s+/g, ' '), zeichnungen: document.querySelectorAll('#nm-preview-map .map-drawings-layer > g').length }; });
    await ul.evaluate(() => setNewMissionPage(2)); await pause(700); ansichten.editor = await ansicht('editor'); await foto('dialog-2', '#nm-editor-map');
    // Ziehen im Dialog: Das Symbol bleibt am Zeiger
    const griff = await mitte(ul, '#nm-editor-map .tactical-token[data-uid="g2"]'); await ul.mouse.move(...griff); await ul.mouse.down(); await ul.mouse.move(griff[0] + 30, griff[1] + 25, { steps: 4 }); await ul.mouse.up(); await ruhe();
    const abgelegt = await mitte(ul, '#nm-editor-map .tactical-token[data-uid="g2"]');
    await ul.evaluate(() => { const t = state.tokens.find(x => x.uid === 'g2'), o = state.missionDraft.boardObjects.find(x => x.uid === 'g2'); if (o) { o.lat = t.lat; o.lng = t.lng; } setNewMissionPage(3); }); await pause(900);
    ansichten.pruefen = await ansicht('pruefen'); await foto('dialog-3', '#nm-review-map');
    await ul.evaluate(() => { document.getElementById('new-mission-modal')?.classList.add('hidden'); });
    const aussehen = Object.values(ansichten).map(a => a.aussehen.join('\n')), abstaende = Object.fromEntries(Object.entries(ansichten).map(([k, a]) => [k, [a.zeichen, a.zeichnungen].map(v => v == null ? null : Math.round(v * 10) / 10)]));
    pruefung('K-38', 'Zeichen sehen in Hauptkarte, 3D und Einsatzdialog gleich aus, das Symbol sitzt auf der Koordinate', aussehen.every(a => a === aussehen[0]) && ansichten.haupt.aussehen.every(a => a && a.split('|').at(-3) === 'true') && Object.values(ansichten).every(a => a.zeichen <= 1.5) && ansichten.haupt.aussehen[1].includes(vorschau.html), { abstaende, gleich: aussehen.map(a => a === aussehen[0]) });
    // Die Übersicht „Prüfen“ zoomt weiter heraus: Kurze Leitungen haben dort keine Längenangabe, kurze Schläuche keine Kupplungen.
    const ohneLaenge = formen => String(formen).replace(/;rect,[^;|]*;text,,,,[BC] · [^;|]*/g, '').replace(/;path,#0F172A,[^;|]*;path,#94A3B8,[^;|]*;path,#0F172A,[^;|]*;path,#E2E8F0,[^;|]*;path,#0F172A,[^;|]*/g, '');
    pruefung('K-39', 'Zeichnungen sehen in 3D und Einsatzdialog gleich aus und liegen an ihrer Koordinate', ['3d', 'editor', 'pruefen'].every(k => ansichten[k].anzahl === 7 && ansichten[k].zeichnungen <= 1.5 && ohneLaenge(ansichten[k].formen) === ohneLaenge(ansichten['3d'].formen)) && ansichten.editor.formen === ansichten['3d'].formen && ['B', 'C'].every(t => new RegExp(`${t} · \\d+ m · \\d+ Schl`).test(ansichten['3d'].formen)) && vorschau.zeichnungen === 7 && auswahl3d === 1, { abstaende, anzahl: Object.values(ansichten).map(a => a.anzahl), vorschau: vorschau.zeichnungen, auswahl3d, formen: Object.values(ansichten).map(a => a.formen) });
    pruefung('K-40', 'Einsatzdialog: Gezogenes Zeichen bleibt am Zeiger', nah(abgelegt, [griff[0] + 30, griff[1] + 25], 3), { abgelegt, griff });

    // Kartenbild im Debriefing-PDF: zeigt nach dem Verschieben die ganze Fläche, auch in 3D, Notizen sind lesbar
    await ul.evaluate(() => { window.__open = window.open; window.open = () => ({ document: { write(h) { window.__bericht = h; }, close() {} }, print() {} }); window.Debriefing.record('ALARM_RECEIVED', { dispatch: { keyword: 'Probe', address: '' } }, 'Übungsleitung'); window.Debriefing.openDebriefing(); });
    await pause(2000);
    const druckbild = async () => {
      await ul.evaluate(() => { window.__bericht = null; document.getElementById('debrief-print').click(); });
      // Geprüft wird der Bildinhalt: Ohne Grafikkarte dauert das Bild schon im Leerlauf rund 8 Sekunden.
      await ul.waitForFunction(() => window.__bericht, null, { timeout: 30000 }).catch(() => {});
      return ul.evaluate(async () => {
        const quelle = /id="print-map"[^>]*src="([^"]+)"/.exec(window.__bericht || '')?.[1]; if (!quelle) return null;
        const im = new Image(); im.src = quelle; if (!await im.decode().then(() => true, () => false)) return null; const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
        const p = x.getImageData(0, 0, c.width, c.height).data; let dunkel = 0, notiz = 0;
        for (let y = 0; y < c.height; y += 2) { let d = 0; for (let q = 0; q < c.width; q += 4) { const i = (y * c.width + q) * 4; if (p[i] < 60 && p[i + 1] < 60 && p[i + 2] < 70) d++; if (p[i] > 220 && p[i + 1] > 135 && p[i + 1] < 185 && p[i + 2] < 70) notiz++; } if (d > c.width / 4 * 0.9) dunkel++; }
        return { breite: c.width, dunkleZeilen: dunkel, notiz };
      });
    };
    const flaeche = await ul.locator('#debrief-replay-map').boundingBox();
    await ul.mouse.move(flaeche.x + 200, flaeche.y + 250); await ul.mouse.down(); await ul.mouse.move(flaeche.x + 260, flaeche.y + 370, { steps: 6 }); await ul.mouse.up(); await pause(800);
    const druck2d = await druckbild(); await ul.locator('#debrief-view-3d').click(); await pause(3000); const druck3d = await druckbild();
    await ul.evaluate(() => { window.open = window.__open; document.getElementById('debrief-view-2d').click(); document.getElementById('debrief-modal').classList.add('hidden'); });
    pruefung('K-41', 'Debriefing-PDF: Kartenbild vollständig in 2D und 3D, Notiz am Zeichen lesbar', !!druck2d && !!druck3d && druck2d.dunkleZeilen === 0 && druck3d.dunkleZeilen === 0 && druck2d.notiz > 100, { druck2d, druck3d });

    console.log('── Netzausfall ohne Meldung des Browsers');
    const ausfall = await ausfallPruefung;
    pruefung('K-47', 'Verstummt das Netz, erscheint der Hinweis nach rund zehn Sekunden, vorher nicht', ausfall.ruhigVorher && ausfall.gemeldet && ausfall.dauer < 14000, ausfall);
    pruefung('K-48', 'Danach verbindet sich das Fenster selbst; Zeichnungen beider Seiten und die Windänderung sind überall da', ausfall.zurueck && ausfall.bannerWeg && ausfall.stand.every(x => x === 'n_tn,n_ul Wind 123'), ausfall);
    const nachgetragen = (ausfall.verlauf || []).filter(e => e.actor === 'Netz'), aufsteigend = (ausfall.verlauf || []).every((e, i, a) => !i || (e.at >= a[i - 1].at && e.sek >= a[i - 1].sek));
    pruefung('K-49', 'Debriefing: Ereignisse der Teilnehmenden während der Störung stehen einzeln mit Urheber und tatsächlicher Zeit im Verlauf', nachgetragen.map(e => e.type).join() === 'DRAWINGS_SYNC,TOKENS_SYNC,STUDENT_ALARM_ACK' && /„Trupp 1“/.test(nachgetragen[1].label) && nachgetragen.every(e => Math.abs(e.at - ausfall.stoerungsZeit) < 2000 || /geschehen um/.test(e.label)) && aufsteigend, ausfall.verlauf);
    pruefung('K-50', 'Alarmquittung aus der Störung steht danach genau einmal im Einsatzprotokoll beider Fenster', ausfall.protokolle?.every(n => n === 1), ausfall.protokolle);

    console.log('── Bedienung per Finger (Tablet als Teilnehmer)');
    const tablet = await tabletPruefung;
    pruefung('K-51', 'Lagemeldung und Fahrzeug per Antippen; dabei ändert sich vor dem Klick nichts an der Seite (sonst verwirft Safari den Klick)', tablet.aenderungenVorKlick?.length === 0 && tablet.dialog && tablet.fahrzeug, tablet);
    pruefung('K-52', 'Alle Zeichenwerkzeuge sind sichtbar, Zeichnen mit dem Finger kommt bei der Übungsleitung an', tablet.abgeschnitten?.length === 0 && tablet.werkzeug === 'hose_b' && tablet.gezeichnet === 'hose_b Tablet', tablet);
    pruefung('K-53', 'Zeichen folgen beim Ziehen dem Finger, in 2D und 3D, am Symbol und an der Beschriftung', !!tablet.gezogen && Object.values(tablet.gezogen).every(x => x === 'ok'), tablet.gezogen || tablet);

    console.log('── Neuladen der Übungsleitung');
    const l = await neuladenPruefung, spur = (l.erster || []).slice(2).map(e => `${e.actor}:${e.type}:${e.striche}:${e.name}`).sort().join(' ');
    pruefung('K-59', 'Ereignisse kurz vor und während des Neuladens stehen einzeln mit Urheber und damaliger Lage im Debriefing', spur === ['Lade:DRAWINGS_SYNC:1:Trupp', 'Übungsleitung:DRAWINGS_SYNC:2:Vorher', 'Lade:TOKENS_SYNC:2:Vorher', 'Lade:DRAWINGS_SYNC:3:Vorher', 'Lade:TOKENS_SYNC:3:Waehrend', 'Lade:STUDENT_ALARM_ACK:3:Waehrend'].sort().join(' '), l.abbruch || l.erster);
    pruefung('K-60', 'Nachgetragene Ereignisse tragen ihre tatsächliche Zeit, der Verlauf bleibt aufsteigend', !!l.erster && l.erster.slice(-3).every(e => Math.abs(e.at - l.zeit) < 2000) && l.erster.every((e, i, a) => !i || (e.at >= a[i - 1].at && e.sek >= a[i - 1].sek)), l.abbruch || l.erster);
    pruefung('K-61', 'Lage und Einsatzprotokoll stimmen danach, weiteres Neuladen erzeugt keine doppelten Einträge', l.lage?.striche === 'l_1,l_2,l_3' && l.lage.name === 'Waehrend' && l.lage.quittungen === 1 && new Set(l.laengen).size === 1, l.abbruch || { ...l.lage, laengen: l.laengen });

    console.log('── Kartenquellen');
    const q = await quellenPruefung;
    pruefung('K-54', 'Straßenkarte und topografische Karte kommen von basemap.de mit Quellenangabe, kein Aufruf von Esri', q.start && q.topo && q.fremd?.length === 0, q);
    pruefung('K-55', 'Außerhalb Deutschlands springt OpenFreeMap ein, zurück in Deutschland wieder basemap.de', q.ausland && q.zurueck, q);
    pruefung('K-56', 'Fällt nur basemap.de aus, springt OpenFreeMap ohne Fehlermeldung ein und gibt danach wieder ab', q.ausfall && q.keinHinweis && q.wiederDa, q);
    pruefung('K-67', 'Nach einer Störung kehrt basemap.de von selbst zurück, ohne die Karte zu verschieben; im Ausland keine wiederholten Anfragen', q.vonSelbst && q.auslandAnfragen === 0, q);
    pruefung('K-80', 'Bricht ein Abruf der Ersatzkarte oder das Kachelverzeichnis von basemap.de ab, bleibt die Karte nicht leer', q.neuGeladen?.length === 3 && q.neuGeladen.every(Boolean) && q.verzeichnisFehlt, q);
    pruefung('K-57', '3D startet im gleichen Maßstab wie 2D und zeigt Gebäudekörper, auch der Rückweg passt', q.gebaeude3d && q.massstab && q.zurueck2d, q);
    pruefung('K-58', 'Ebenen aus Altbeständen (Esri-Straßenkarte, Luftbild, Taktik-Brett) werden zur Straßenkarte', q.altbestand, q);

    console.log('── Wiedergabe und HTML-Export');
    const w = await wiedergabePruefung, wie = JSON.stringify, sichten = [w.zweiD, w.dreiD, w.beimTn, w.html];
    pruefung('K-62', 'Zeichen sehen in Wiedergabe (2D, 3D, Teilnehmer) und HTML-Export aus wie auf der Hauptkarte und sitzen auf ihrer Koordinate', !w.abbruch && Object.keys(w.soll.zeichen).length === 4 && sichten.every(s => s && wie(s.zeichen) === wie(w.soll.zeichen) && s.versatz <= 1.5 && s.haus === 1), w);
    pruefung('K-63', 'Zeichnungen haben dort dieselben Formen, Farben und Beschriftungen, Zeichen liegen in 3D darüber', !w.abbruch && w.soll.formen.length >= 9 && w.soll.formen.some(f => /B · \d+ m · \d+ Schl/.test(f)) && sichten.every(s => s && wie(s.formen) === wie(w.soll.formen)) && w.obenauf, w);
    pruefung('K-64', 'Wiedergabe zeigt damaligen Fahrzeugstatus und damaliges Symbol, Notizen ungekürzt', !w.abbruch && sichten.every(s => s && / · S4\|/.test(s.zeichen.w_f) && s.alt && s.notiz), w);
    pruefung('K-65', 'Kartenbild für PDF und PNG enthält die Zeichnungen', w.bild?.blau > 500 && w.bild?.gelb > 500, w.bild || w);

    const bl = w.blick || {}, selbe = (a, b) => !!bl[a]?.[0] && [0, 1, 2, 3, 4].every(i => i ? Math.abs(bl[a][i] - bl[b]?.[i]) < 3e-5 : bl[a][0] === bl[b]?.[0]);
    pruefung('K-94', 'Wiedergabe: Selbst gewählter Ausschnitt bleibt beim Wechsel des Ereignisses in 2D, 3D und beim Teilnehmer stehen, sonst gilt der aufgezeichnete; der Knopf führt dorthin zurück', !w.abbruch && !!bl.ohne && bl.ohne[3] === 18 && bl.ohne2[3] === 17 && !bl.ohne2[5] && bl.nah[3] > 19 && bl.nah[5] && !bl.tn[5] && selbe('nah', 'nah2') && selbe('nah', 'tn') && bl['3d'][0] === '3d' && Math.abs(bl['3d'][3] - bl.nah[3] + 1) < 0.01 && bl['3dnah'][3] > bl['3d'][3] && selbe('3dnah', '3dnah2') && selbe('3dnah', 'tn3d') && bl.zurueck2d[0] === '2d' && selbe('aufgezeichnet', 'ohne2') && selbe('aufgezeichnet', 'tnauf') && !bl.aufgezeichnet[5], w.abbruch || bl);

    const ebene = await ebenenPruefung, bilder = ['beimZeichnen', 'fertig', 'unterwegs', 'verschoben', 'fenster', 'lagebild'].map(k => ebene[k]);
    pruefung('K-66', 'Hauptkarte in 2D: Zeichnungen verdecken keine Beschriftung und bleiben beim Zeichnen, Verschieben und im Lagebild an ihrer Stelle', ebene.striche === 1 && bilder.every(b => b && b.auf === 0 && b.alle > 300 && b.versatz <= 2), ebene);
    const schlauch = await schlauchPruefung;
    pruefung('K-68', 'Schlauchleitungen: Länge und Anzahl stimmen, Zittern beim Zeichnen zählt nicht, 2D und 3D zeigen dieselbe Beschriftung', JSON.stringify(schlauch.rechnung) === JSON.stringify(['87 m · 5 Schläuche', '20 m · 1 Schlauch', '21 m · 2 Schläuche', '46 m · 4 Schläuche', '87 m · 5 Schläuche', '50 m']) && schlauch.texte3d.includes(`B · ${schlauch.maus?.text}`), schlauch);
    pruefung('K-69', 'Schlauchenden rasten mit Maus und Finger an Zeichen ein, nicht an verdeckten', schlauch.markiert === 'h_hlf' && schlauch.markierungWeg && schlauch.angedockt && schlauch.finger?.start === 'h_hlf' && schlauch.finger.ende === 'h_vt' && !schlauch.finger.extra && !schlauch.frei?.start && !schlauch.frei?.ende, schlauch);
    pruefung('K-70', 'Angeschlossene Fahrzeuge und Hydranten bleiben in 2D, 3D und auf dem Server stehen, bis die Leitung entfernt ist', schlauch.hinweis && schlauch.gesperrt2d && schlauch.hydrantFest && schlauch.gesperrtServer && schlauch.gesperrt3d && schlauch.wiederFrei, schlauch);
    pruefung('K-71', 'Ein verschobener Verteiler nimmt das Leitungsende mit, Debriefing nennt Zeichen, Länge und Anzahl', schlauch.mitwandern && schlauch.imDebrief && schlauch.debrief.texte.some(t => /^B-Schlauchleitung eingezeichnet, von Hydrant zu HLF 20 \(\d+ m, \d+ (Schlauch|Schläuche)\)\.$/.test(t)), schlauch);
    const m = await messPruefung;
    pruefung('K-72', 'Messen mit der Maus: Strecke und Schlauchzahl stimmen, Karte ziehen und zoomen setzt keinen Punkt, Rückgängig löscht keine Zeichnung', !m.abbruch && JSON.stringify(m.rechnung) === JSON.stringify(['87 m · 5 B oder 6 C', '90 m · 5 B oder 6 C', '15 m · 1 B oder 1 C', '3 m · 1 B oder 1 C']) && m.drei.punkte === 3 && m.drei.text === m.drei.soll && m.drei.linie === m.drei.soll && Math.abs(parseInt(m.drei.text) - m.meter) <= 1 && parseInt(m.vorschau.linie) > parseInt(m.drei.linie) && m.gezogen.punkte === 3 && m.gezogen.mitte > m.drei.mitte && m.gezoomt.zoom < m.drei.zoom && m.gezoomt.text === m.drei.text && m.haftet <= 1.5 && m.zurueck1.punkte === 2 && m.zurueck2.punkte === 1 && m.neu.punkte === 0 && m.beendet, m);
    pruefung('K-73', 'Messen mit dem Finger: Antippen setzt Punkte, Schieben und Zoomen nicht; nichts wird übertragen, gespeichert oder protokolliert', !m.abbruch && m.getippt.punkte === 2 && m.getippt.linie === m.getippt.soll && m.leisten && m.geschoben.punkte === 2 && m.geschoben.mitte > m.getippt.mitte && m.gespreizt.punkte === 2 && m.gespreizt.zoom > m.getippt.zoom && m.tnZurueck.punkte === 1 && m.still.every(s => !s.gesendet.length && s.zeichnungen === 'm_l' && s.werkzeug === 'select' && !s.verlauf), m);
    const u = await umrissPruefung, soll = [[8.5, 2.5, 270], [10, 2.5, 0], [5.5, 2, 127]];
    const stimmt = (liste, spiel) => liste?.length === 4 && liste[3] === null && soll.every(([l, b, r], i) => liste[i] && Math.abs(liste[i].l - l) < spiel && Math.abs(liste[i].b - b) < spiel && liste[i].daneben < spiel && Math.abs(liste[i].richtung - r) <= 2);
    pruefung('K-74', 'Fahrzeugumriss ab Zoomstufe 20 maßstäblich und richtig gedreht, in 2D, beim Teilnehmer und in der geneigten 3D-Ansicht; Boote behalten die Seitenansicht', !u.abbruch && u.stufe19.every(x => x === null) && [...u.zweiD, u.beimTn].every(x => stimmt(x, 0.12)) && u.dreiD.every(x => stimmt(x, 0.25)) && u.dreiDWeit === null, u);
    pruefung('K-75', 'Umriss lässt sich am Heck greifen und ziehen, Schläuche rasten an seinem Ende ein', !u.abbruch && u.gezogen.trifft === 'm_hlf' && Math.abs(u.gezogen.weg - 100) <= 1 && u.gezogen.seitlich && u.gezogen.beimTn && JSON.stringify(u.schlauch) === '[true,false]', u.abbruch || [u.gezogen, u.schlauch]);
    pruefung('K-76', 'Wiedergabe und HTML-Export zeigen den Umriss mit den damaligen Maßen, Aufzeichnungen ohne Maße die Seitenansicht', !u.abbruch && u.wiedergabe[0]?.an && u.wiedergabe[0].l === '8.5' && Math.abs(u.wiedergabe[0].breit - 90) <= 3 && u.wiedergabe[1] && !u.wiedergabe[1].an && Math.abs(u.export_[0] - 90) <= 3 && Math.abs(u.export_[1] - 181) <= 4 && u.export_[2] === 0, u.abbruch || [u.wiedergabe, u.export_]);
    const breit = [...(u.strassen?.[18] || []), ...(u.strassen?.[21] || [])], mitAngabe = breit.filter(b => Number(b.soll) >= 2.5), ohne = breit.filter(b => !(Number(b.soll) >= 2.5) && b.art === 'Gemeindestraße');
    pruefung('K-77', 'Straßen haben ab Zoomstufe 18 ihre Breite aus den Kartendaten oder den Richtwert, Stufe 17 ist unverändert, Stufe 24 nicht leer', mitAngabe.length > 3 && ohne.length > 0 && mitAngabe.every(b => Math.abs(b.m - b.soll) < 0.05) && ohne.every(b => Math.abs(b.m - 5.5) < 0.05) && u.strassen[17].length > 3 && u.strassen[17].every(b => b.vorher === undefined || Math.abs(b.px - b.vorher) < 0.05) && u.strassen.hoechste.inhalte > 0 && u.strassen.hoechste.amtlich, u.abbruch || { mit: mitAngabe.slice(0, 5), ohne: ohne.slice(0, 5), stufe17: u.strassen?.[17].slice(0, 3), hoechste: u.strassen?.hoechste });
    pruefung('K-78', 'Seitenansichten der Fahrzeuge folgen in 3D der gedrehten Karte und stehen in 2D unverändert', !u.abbruch && u.seitlich.flat().every(x => x !== null && x < 2) && u.seitlich2d, u.abbruch || { seitlich: u.seitlich, zweiD: u.seitlich2d });
    pruefung('K-79', 'Fahrzeuge haben keinen Größenregler und eine einheitliche Größe, andere Zeichen lassen sich weiter vergrößern', !u.abbruch && !u.groesse.dlk && !u.groesse.boot && u.groesse.trupp && u.groesse.dlkFaktor === 1 && Math.abs(u.groesse.truppFaktor - 1.5) < 0.01 && u.groesse.gespeichert === 1.8, u.abbruch || u.groesse);
    pruefung('K-81', 'Zoomknöpfe sind in 2D und 3D frei erreichbar, Zoomanzeige und Hervorhebung passen zur Ansicht', !u.abbruch && u.bedienung.every(b => b.frei.length >= 2 && b.frei.every(Boolean)) && u.bedienung.map(b => b.aktiv).join() === '2d,3d,3d,2d' && u.bedienung.map(b => /^Zoom ([\d,]+) /.exec(b.anzeige)?.[1]).join('|') === '20|20|19|19', u.abbruch || u.bedienung);
    const o = await oberflaechenPruefung, passt = f => f.karte && f.leinwand && f.zeichen;
    pruefung('K-82', 'Die Kopfleiste gilt nur unter 1024 Bildpunkten, alle Einträge ihrer Menüs „Szenario“, „Verwaltung“ und „Hilfe“ sind erreichbar', !o.abbruch && o.kopf.join() === 'true,false,false' && o.menues.map(m => m.length).join() === '2,4,3,2,4,3' && o.menues.flat().every(Boolean) && o.offen === 1 && o.zu === 0 && o.netzZu && o.netzImFenster && o.dialog, o.abbruch || { kopf: o.kopf, menues: o.menues, offen: o.offen, zu: o.zu, netzZu: o.netzZu, netzImFenster: o.netzImFenster, dialog: o.dialog });
    pruefung('K-83', 'Seitenleisten lassen sich einklappen, die Karte nutzt die Fläche; der Zustand übersteht das Neuladen und gilt nicht unter 1024 Bildpunkten', !o.abbruch && [...o.leisten, o.tnVorher, o.tnNachher, o.neuGeladen].every(passt) && o.leisten[1].breite - o.leisten[0].breite > 500 && o.leisten[1].streifen === 2 && o.neuGeladen.breite === o.leisten[1].breite && o.leisten[2].breite === o.leisten[0].breite && o.tnNachher.breite - o.tnVorher.breite > 500 && o.schmal.streifen === 0 && o.beobachter.streifen === 0, o);
    pruefung('K-84', 'Antippen eines Zeichens zeigt bei eingeklappter Leiste die Eigenschaften, ohne die Karte zu verschieben; beim Ziehen bleibt sie zu', !o.abbruch && !o.gezogen.inspektor && o.angetippt.inspektor && o.ruhig && o.angetippt.breite === o.gezogen.breite && !o.abgewaehlt.inspektor, o.abbruch || { gezogen: o.gezogen, angetippt: o.angetippt, ruhig: o.ruhig, abgewaehlt: o.abgewaehlt });
    pruefung('K-85', 'Einsatzleiste und 2D/3D-Umschalter überdecken sich nicht, der Steuerungshinweis in 3D verschwindet von selbst', !o.abbruch && o.frei.length === 6 && o.frei.every(Boolean) && o.hinweis.join() === 'true,false', o.abbruch || { frei: o.frei, hinweis: o.hinweis });
    const dr = await drehPruefung, sb = dr.sichtbar || {};
    pruefung('K-90', 'Drehgriff erscheint nur am ausgewählten, bedienbaren Fahrzeug und bleibt stark vergrößert erreichbar', !dr.abbruch && sb.dlk?.frei && sb.dlk.breit >= 44 && [sb.ohne, sb.trupp, sb.zeichnen, sb.fremd, sb.beobachter].every(x => x === null) && dr.stufe24 === true, dr.abbruch || { sichtbar: sb, stufe24: dr.stufe24 });
    const etwa = (paar, soll) => paar?.[0] === paar?.[1] && Math.abs(paar[0] - soll) <= 3;
    pruefung('K-91', 'Drehen am Griff in 2D, 3D und per Finger: Winkel stimmt in beiden Fenstern, auch wenn dabei ein neuer Stand eintrifft; je Drehung ein Debriefing-Eintrag', !dr.abbruch && dr.anzeige === `${dr.zweiD[0]}°` && etwa(dr.zweiD, 120) && etwa(dr.stufe18, 200) && etwa(dr.dreiD, 45) && dr.ausgewaehlt === 'd_dlk' && dr.ort < 1e-9 && dr.eintrag.length === 2 && Math.abs(dr.fingerLokal - 300) <= 3 && dr.fingerKarte && dr.fingerAbgelehnt, dr.abbruch || dr);
    pruefung('K-92', 'Platzbedarf der Drehleiter: Abstützung, Drehbereich, Freiraum und Abstandskreise in Metern richtig, nur ab Zoomstufe 20, beim Teilnehmer gleich, verdeckt unsichtbar', !dr.abbruch && dr.felder.join('|') === 'false,,false|true,,false|true,left,true' && dr.beimTn === 'left,true,1' && dr.masse.join('|') === '5,15,-1.2,1.3|-5,5,1.3,3.3|-5,5,-2.8,2.8|-4.2,9.8,-7,7|-6.2,11.8,-9,9' && dr.gemalt.join() === 'true,false' && dr.verdeckt === 0 && dr.vorschau, dr.abbruch || { felder: dr.felder, beimTn: dr.beimTn, masse: dr.masse, gemalt: dr.gemalt, verdeckt: dr.verdeckt, vorschau: dr.vorschau });
    pruefung('K-93', 'Platzbedarf erscheint auch in 3D, Szenario, Wiedergabe und HTML-Export mit den damaligen Maßen', !dr.abbruch && dr.formen3d === 5 && dr.szenario === 'left,true,1.5,1.5' && dr.wiedergabe[0] === 5 && dr.wiedergabe[1] >= 1 && dr.export_.join() === '5,0', dr.abbruch || { formen3d: dr.formen3d, szenario: dr.szenario, wiedergabe: dr.wiedergabe, export_: dr.export_ });
    // Erst jetzt starten: Parallel zu den Prüfungen mit Zeitgrenze (K-41, K-47) wäre der Rechner überlastet.
    const lp = await leiterpark(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message })), reicht = (x, w) => !!x && Math.abs(x.laenge - 14.75) <= 0.06 && x.winkel === w && x.schild && x.fest && x.text === '12 m Nennausladung';
    pruefung('K-95', 'Leiterpark fährt mit 12 m Nennausladung ab Abstützung aus und schwenkt in acht Stellungen, beim Teilnehmer gleich', !lp.abbruch && lp.vorher.join() === ',true' && lp.stellungen.length === 8 && lp.stellungen.every(([x], i) => reicht(x, i * 45)) && lp.stellungen[2][1] === 'nach rechts' && reicht(lp.beimTn, 90) && lp.links === 315, lp.abbruch || lp);
    pruefung('K-96', 'Leiterpark und Platzbedarf erscheinen gemeinsam ab Zoomstufe 20, auch in der geneigten 3D-Karte; Zeichen darunter bleiben anwählbar', !lp.abbruch && lp.stufen.join('|') === 'true,true,true|false,false,false|true,true,true' && reicht(lp.dreiD, 315) && lp.weit3d === null && lp.darunter === 'l_trupp', lp.abbruch || lp);
    pruefung('K-97', 'Ausgefahren lässt sich die Drehleiter weder verschieben noch drehen (Maus, Finger, 3D, Server), eingefahren wieder normal', !lp.abbruch && [...lp.maus, lp.finger, ...lp.server, ...lp.maus3d].every(Boolean) && lp.griff === 'true,true,true' && lp.danach.slice(0, 4).map(String).join() === 'null,true,true,null' && lp.danach[5] === false, lp.abbruch || lp);
    pruefung('K-98', 'Lagebild, Szenario, Wiedergabe und HTML-Export zeigen den Leiterpark, der Verlauf nennt Aus- und Einfahren', !lp.abbruch && lp.lagebild && lp.szenario === 315 && /Leiterpark ausgefahren/.test(lp.eintraege[0]) && /Leiterpark (ausgefahren|geschwenkt) schräg nach vorn links/.test(lp.eintraege.at(-1)) && lp.wiedergabe.every(Boolean) && lp.export_.join() === 'true,absolute,false' && lp.danach[4], lp.abbruch || lp);
    const rg = await rueckgaengig(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message })), alle = liste => Array.isArray(liste) && liste.every(x => x === true);
    pruefung('K-99', 'Rückgängig nimmt Aufstellen, Verschieben, Drehen, Zeichnen und Löschen einzeln in beiden Fenstern zurück, angeschlossene Leitungen eingeschlossen', !rg.abbruch && rg.verschieden && rg.angeschlossen && rg.zurueck.length === 6 && alle(rg.zurueck) && rg.leer === 'Nichts zum Rückgängigmachen.', rg.abbruch || rg);
    pruefung('K-100', 'Rückgängig beim Teilnehmer per Finger: eigenes Zeichen bleibt eigenes, fremde Änderungen bleiben stehen, auch nach einer Störung', !rg.abbruch && alle(rg.tn) && rg.fremd[0] && /überholt/.test(rg.fremd[1]) && rg.stoerung, rg.abbruch || rg);
    pruefung('K-101', 'Rückgängig in 3D, bei Zeichnungen und ausgefahrenem Leiterpark; Textfelder bleiben unberührt', !rg.abbruch && alle(rg.dreiD) && alle(rg.striche) && alle(rg.leiter) && rg.textfeld, rg.abbruch || rg);
    pruefung('K-102', 'Nach dem Ersetzen der Lage gibt es nichts mehr zurückzunehmen, auch wenn der Teilnehmer dabei keine Verbindung hatte', !rg.abbruch && rg.neueLage.join('|') === '|Nichts zum Rückgängigmachen.||Nichts zum Rückgängigmachen.|', rg.abbruch || rg.neueLage);
    const zb = await zeichnungenBearbeiten(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-103', 'Schläuche tragen Kupplungen an beiden Enden und nach jeder Schlauchlänge, auch in 3D; andere Linien nicht', !zb.abbruch && JSON.stringify(zb.kupplungen) === JSON.stringify(['20,20,20,20,7', '20,20,20,20,7', '15,15,15', 6, 1, 0]) && zb.kupplungen3d >= 10, zb.abbruch || { kupplungen: zb.kupplungen, dreiD: zb.kupplungen3d });
    pruefung('K-104', 'Zeichnungen bearbeiten: Knick, Leitungsende an- und abkuppeln, Radius, Pfeil und Notiz ändern sich in beiden Fenstern, die Karte bleibt stehen', !zb.abbruch && zb.griffeB === 'point,bend,point' && zb.laengeLive[1] > zb.laengeLive[0] + 5 && zb.laengeLive[2] === zb.laengeLive[1] && /b_hyd","b_hlf/.test(zb.b) && zb.markiert === 'b_vt' && /"","b_vt"/.test(zb.cAn) && /"",""/.test(zb.cAb) && zb.radiusLive === 'Radius 20 m' && zb.zone.every(z => /,20\]$/.test(z)) && zb.zone[0] !== zb.zone[1] && /\[13,-30\],\[33,-25\]/.test(zb.pfeil[1]) && zb.vorbelegt === 'Alt' && /"Neu",\[45,-/.test(zb.notiz) && zb.karteStill && zb.debrief.length === 9, zb);
    pruefung('K-105', 'Bearbeitete Zeichnungen: Rückgängig stellt jeden Schritt wieder her, Änderungen anderer bleiben stehen', !zb.abbruch && alle(zb.zurueck) && zb.fingerZurueck && zb.ueberholt && zb.besitzer === 'Griff', zb);
    pruefung('K-106', 'Teilnehmer bearbeitet nur eigene Zeichnungen, auch per Finger; keine Griffe beim Zeichnen und in der Präsentation, in 3D bleiben sie', !zb.abbruch && zb.fremd === 0 && /\[30,-10\]/.test(zb.finger) && zb.fingerKarte && alle(zb.sichtbar), zb);
    const er = await erkundungsradius(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-107', 'Verdeckte Elemente werden erst im eigenen Umkreis aufgedeckt, der Kreis folgt dem Regler in 2D und 3D und ist nur bei der Übungsleitung zu sehen', !er.abbruch && JSON.stringify(er.kreis) === '[null,28,100,null,null,null,10,null]' && er.anzeige === '100 m' && er.tnLeer === 0 && er.tnWert === 0 && !er.reglerHand && JSON.stringify(er.dreiD) === '[1,null]' && er.naeher.join('|') === 'rauch,standard,person,hand,krumm|standard,person,hand,krumm|standard,person,hand,krumm|person,hand|person,hand|hand' && er.debrief.length === 1, er);
    pruefung('K-108', 'Einsatzdialog: Verdeckung und Umkreis gelten nur für das gewählte Element und bleiben im Szenario gespeichert', !er.abbruch && er.dialog.join('|') === 'gefahr/v/manual/- hydrant/s/auto/- opfer/v/auto/12|gefahr/v/auto/60 hydrant/s/auto/- opfer/v/auto/12|gefahr/v/auto/60 hydrant/s/auto/- opfer/v/auto/12|gefahr/v/auto/60 hydrant/v/auto/75 opfer/v/auto/12|gefahr/v/auto/60 hydrant/v/auto/75 opfer/v/auto/12' && er.felder1.join() === 'false,true' && er.felder2.join() === 'false,false,true' && er.kreisDialog === 75 && er.formular.join() === '12 m,true' && er.gespeichert.join() === '200,60,75,12', er);
    const kn = await kachelPruefung;
    pruefung('K-109', 'Eine Kachel mit abgebrochenem Abruf lädt sich in 2D und 3D von selbst nach, verweigerte gar nicht, dauerhaft gestörte in wachsenden Abständen', !kn.abbruch && kn.luecke === 1 && kn.danach.fehlt === 0 && kn.danach.amtlich && kn.abrufe >= 3 && kn.abrufe <= 5 && kn.verweigert === 1 && kn.dauerhaft[0] >= 2 && kn.dauerhaft[0] <= 4 && kn.dauerhaft[1] && kn.dauerhaft[2] && kn.wechsel === 0 && kn.luecke3d === 1 && kn.danach3d.fehlt === 0 && kn.danach3d.amtlich, kn);
    const gh = await geraetehausFolgt(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-110', 'Gerätehaus bleibt beim Verschieben der Karte auf seiner Koordinate, auf eigener Grafikebene und ohne Filter (2D und 3D)', !gh.abbruch && [...gh.schritte, gh.drei].every(m => m.versatz <= 1.5 && !m.filter && m.ebene === 'transform'), gh);
    const vz = await verdeckteZeichen(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-114', 'Verdeckte Zeichen sind beim Teilnehmer erst mit dem Aufdecken vorhanden, vollständig samt Bild, und verschwinden beim Verdecken, auch in 3D und nach dem Neuladen', !vz.abbruch && vz.schritte.join('|') === 'offen,vt/2|bild,offen,vt/3|offen,vt/2|offen,vt/2|offen,vt/2|offen,vt/2|offen/1|offen,vt/2|offen,vt/2' && vz.voll && !vz.auswahl && vz.ulHat === true && vz.dreiD.join() === 'false,true,false' && vz.beob === false, vz.abbruch || vz);
    pruefung('K-115', 'Leitung an einem zwischenzeitlich verdeckten Verteiler verrät dessen Bewegung nicht und schließt nach dem Aufdecken wieder an', !vz.abbruch && vz.leitungBleibt && vz.endeVerdeckt === '50.925500,' && vz.ende[0] === vz.ende[1] && vz.ende[0] === '50.925800,50.925800', vz.abbruch || vz);
    const es = await ebenenSchalter(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    const jeEbene = (zeichen, davon) => { const alle = zeichen.join(), ohne = (...weg) => zeichen.filter(z => !weg.includes(z)), n = zeichen.length, zeile = (z, l = 'b,pfeil', t = z.length) => `${z.join()}|${l}|${t}`; return JSON.stringify([zeile(zeichen), zeile(ohne('fz')), zeile(ohne('trupp', 'el')), zeile(ohne('brand', ...davon)), zeile(ohne('hyd')), zeile(zeichen, 'pfeil'), zeile(zeichen, 'b'), `${alle}|b,pfeil|0`, zeile(zeichen)]); };
    const offene = ['brand', 'el', 'fz', 'hyd', 'trupp'], mitGeheim = ['brand', 'el', 'fz', 'geheim', 'hyd', 'trupp'];
    pruefung('K-116', 'Jede Ebene lässt sich bei Übungsleitung, Teilnehmenden (Tablet) und Beobachtenden einzeln ausblenden, nur im eigenen Fenster; Lage, Zählung und Lagebild bleiben vollständig', !es.abbruch && JSON.stringify(es.ul) === jeEbene(mitGeheim, ['geheim']) && JSON.stringify(es.tn) === jeEbene(offene, []) && JSON.stringify(es.beob) === jeEbene(offene, []) && es.aus.join('#') === '||0#−7#brand,el,fz,hyd,trupp|b,pfeil|5#6,2,6 Zeichen' && es.aufnahme === '6,0' && es.wiederAlles === es.ul[0] && es.neuGeladen === 0, es.abbruch || es);
    pruefung('K-117', 'Ausgeblendetes lässt sich nicht auswählen, treffen oder anschließen; Aufstellen, Zeichnen, Rückgängig und Aufdecken blenden die Ebene wieder ein; Rückfrage vor dem Leeren', !es.abbruch && !es.auswahl[0] && !es.auswahl[1] && es.einrasten === ',hyd' && es.leitung[0] === 'b' && es.leitung[1] === '' && !es.leitung[2] && es.zurueck.join('|') === 'hoses,vehicles|hoses|hoses|' && es.aufdecken.join('|') === 'hazards,units|units||true' && es.annaeherung && es.rueckfrage && es.nichtGeleert === 6, es.abbruch || es);
    pruefung('K-118', 'Ebenen gelten auch in 3D; der Knopf ist in allen Breiten, im Präsentationsmodus, auf der topografischen Karte und für Beobachtende frei erreichbar', !es.abbruch && es.drei[0].startsWith('brand,el,fz,geheim,hyd,trupp|') && es.drei[1].startsWith('brand,el,geheim,hyd,trupp|') && Number(es.drei[2].split('|')[1]) === Number(es.drei[1].split('|')[1]) - 2 && es.drei[3].endsWith('|0') && es.frei.length === 9 && es.frei.every(Boolean), es.abbruch || es);
    pruefung('K-119', 'Ergänzen andere etwas in einer ausgeblendeten Ebene, pulsiert ein Punkt am Knopf und an der Ebene, bis sie eingeblendet oder das Neue gelöscht ist; der Filter bleibt', !es.abbruch && es.neues.join(' ') === 'false//hoses+vehicles true/hoses/hoses+vehicles true/hoses/hoses+vehicles false// false//hoses+vehicles true/vehicles+hoses/hoses+vehicles true/vehicles/vehicles false//hoses', es.abbruch || es.neues);
    const bs = await beschriftungen(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-120', '40 Zeichen auf engem Raum: Keine zwei sichtbaren Beschriftungen überdecken sich, auch nicht mit Leitungslängen, Notizen und fremden Symbolen; herangezoomt sind alle da', !bs.abbruch && bs.vorher >= 20 && [bs.dicht, bs.tn].every(w => /^([1-9]\d+)\/0\/0\/0$/.test(w)) && bs.nah === '40/0/0/0' && bs.wiederGleich && bs.schub && bs.bildknopf === 'true,true,true' && bs.dauer < 60, bs.abbruch || bs);
    pruefung('K-121', 'Beim Ziehen bleiben alle anderen Beschriftungen stehen, danach ist wieder alles frei; Zurückgetretenes erscheint beim Auswählen und Antippen', !bs.abbruch && bs.ziehen.join() === 'true,true,0/0/0' && bs.tnDanach === '0/0/0' && bs.auswahl.join() === 'true,true,true,0' && bs.tippen === true, bs.abbruch || bs);
    pruefung('K-122', 'Lagebild und 3D zeigen alle Beschriftungen unter dem Symbol; doppelte Leitungslängen und „gesetzt von …“ treten zurück, bis die Zeichnung ausgewählt ist', !bs.abbruch && bs.lagebild.join() === '40,0' && bs.nachBild && bs.drei === 0 && bs.zurueck2d === '0/0/0' && bs.vermerk[0].includes('s2-') && bs.vermerk[1].includes('s2+'), bs.abbruch || bs);
    const hy = await smartphone(browser, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-123', 'Teilnehmende am Smartphone (402, 390 und 360 Punkte breit): In keiner Ansicht und keinem Dialog ragt etwas hinaus, wird verdeckt oder ist zu klein für den Finger', !hy.abbruch && hy.maengel.length === 0, hy.abbruch || hy.maengel);
    pruefung('K-124', 'Smartphone: Untere Leiste passt zur Führungsfunktion; Auftrag, Rückmeldung, Meldung, Aufstellen und Zeichnen gehen allein mit dem Finger', !hy.abbruch && hy.ohneRolle === 'Zeichen,Lage,Mehr' && hy.leisten.join('|') === 'Melden,Auftrag,Status,Mehr|Melden,Auftrag,Status,Mehr|Melden,Status,Zeichen,Mehr' && hy.auftragstext && hy.erledigt === '0,true' && hy.meldung === 'Person gerettet' && hy.mehr[0] === 'Nachalarm' && hy.mehr.length === 7 && hy.fahrzeug === '1,1' && hy.steht === 'false,true' && hy.karteWiederDa === 'board' && hy.abgebrochen && hy.zeichnen === 'cordon,select,false,0' && hy.grund3d && /Einsatzmeldung\nRauch aus dem 2\. OG/.test(hy.einsatz), hy.abbruch || hy);
    pruefung('K-125', 'Smartphone: Drehen behält Eingaben, an Tablet und Notebook gilt die bisherige Ansicht; Störung und Tastatur verdecken nichts', !hy.abbruch && hy.quer.join('|') === 'true|Entwurf' && /^true,\d+,false,false\|Entwurf$/.test(hy.zurueck.join('|')) && hy.uebungsleitung === false && hy.tablet === 'false,0,true,true' && hy.stoerung === 'true,0' && hy.tastatur === 'true,414,true', hy.abbruch || hy);
    const hr = await smartphone(browser, fehlerImBrowser, '', smartphoneRollen).catch(e => ({ abbruch: e.message }));
    pruefung('K-126', 'Smartphone, Übungsleitung: Teilnehmerliste mit Rollenzuweisung, Pause, Wind, Wetter und Einsatzende gehen mit dem Finger; nichts ragt hinaus oder ist zu klein', !hr.abbruch && hr.maengel.filter(m => !/^bo_/.test(m)).length === 0 && hr.leiste === 'Zeichen,Lage,Teilnehmer,Mehr' && ['Alex', 'Zuschauer'].every(n => hr.teilnehmer.includes(n)) && hr.pause.join() === 'false,true' && hr.wetter === 'true,true,rain' && hr.wetterTn && hr.dialoge.join() === 'true,true', hr.abbruch || hr);
    pruefung('K-148', 'Übungsleitung ändert Windstärke und Temperatur während der Übung, Teilnehmende sehen es und können es selbst nicht', !hr.abbruch && JSON.stringify(hr.umwelt) === '["15/0/15 km/h/0°C","15/0/15 km/h/0°C",15,0]', hr.abbruch || hr.umwelt);
    pruefung('K-149', 'Debriefing: Wind- und Wetteränderungen stehen mit altem und neuem Wert im Verlauf, mehrere Tipps ergeben einen Eintrag, hin und zurück keinen', !hr.abbruch && JSON.stringify(hr.umweltlog) === JSON.stringify([2, 'lage|Wetter geändert: Trocken, 18 °C → Starkregen / Böen, 14 °C.', 'Wind geändert: S (180°), 10 km/h → SW (225°), 15 km/h.']), hr.abbruch || hr.umweltlog);
    pruefung('K-127', 'Smartphone, Beobachtende: Teilnehmer auswählen, Protokoll und Einsatz lesen, sonst nichts bedienbar; ohne Rolle gilt wieder die Ansicht der Teilnehmenden', !hr.abbruch && hr.maengel.filter(m => /^bo_/.test(m)).length === 0 && hr.leisteBo === 'Teilnehmer,Protokoll,Einsatz' && hr.beobachtet === 'live,true,false' && hr.protokoll && hr.einsatzBo === 'true,0' && hr.nurAnsicht && hr.wiederTn, hr.abbruch || hr);
    pruefung('K-128', 'Smartphone im Querformat, alle Rollen: Die Karte behält mindestens 80 % der Höhe, „Bestätigen“ einer Lagemeldung ist ohne Rollen erreichbar, Zurückdrehen stellt das Hochformat her', !hr.abbruch && hr.karteQuer.split(',').every(h => Number(h) >= 80) && hr.quermeldung && hr.zurueck === 'true,false', hr.abbruch || hr);
    pruefung('K-132', 'Smartphone: Ein Punkt zeigt Neues von anderen im Protokoll, bis man nachsieht, auch nach dem Neuladen; eigene Einträge und Statuswechsel zählen nicht', !hr.abbruch && hr.punktBo === 1 && hr.punkt.join('|') === 'log||||||||more|Lage & Protokoll|', hr.abbruch || hr.punkt);
    const tq = await smartphone(browser, fehlerImBrowser, '', tabletQuer).catch(e => ({ abbruch: e.message }));
    pruefung('K-129', 'Tablet quer (1024, 1194 und 1366 Punkte), alle Rollen: Nichts ragt hinaus, wird verdeckt oder ist zu klein; mindestens 70 % des Fensters sind freie Karte', !tq.abbruch && tq.maengel.length === 0 && tq.frei.every(f => f >= 70) && tq.leisten.bo === 'Teilnehmer,Protokoll,Einsatz' && tq.leisten.ul.startsWith('Neuer Einsatz,Zeichen,Zeichnen,Lage,Teilnehmer,Wetter,Sicht') && tq.leisten.eh.startsWith('Melden,Auftrag,Status,Zeichen,Zeichnen,Lage'), tq.abbruch || tq);
    pruefung('K-130', 'Tablet quer: Zeichenauswahl, Eigenschaften und Lage öffnen und schließen neben der Karte; Aufstellen, Hineinziehen, Zeichnen, Messen und Rückgängig gehen', !tq.abbruch && tq.zeichen.join() === 'true,true,symbols,true,true,symbols,1,true,true,symbols,2' && tq.lage.join() === 'true/true,true/false,false/false' && tq.zeichnen.join() === '1,measure,select/0,0', tq.abbruch || tq);
    pruefung('K-131', 'Tablet quer: „Mehr“ passt ohne Rollen und enthält alles Übrige; Ortssuche, Fixieren, Präsentation und Dialoge gehen; hochkant gilt die bisherige Ansicht, mit Maus und auf großen Bildschirmen die große', !tq.abbruch && tq.mehrPasst && ['Ort suchen', 'Szenario', 'Teilnehmer beobachten', 'Kartenausschnitt übertragen', 'Lagebild speichern', 'Präsentation', 'Debriefings', 'Verwaltung', 'Hilfe', 'Einsatz beenden'].every(t => tq.mehr.includes(t)) && tq.suche && tq.fixiert.join() === 'true,true,false' && tq.praesentation.join() === 'false,false,board,true,true,board' && tq.meldung && tq.einsatz && tq.drehen.join() === 'false/false,true,true/true,true,true/true,true' && tq.maus === 'true,true,board', tq.abbruch || tq);
    const ga = await smartphone(browser, fehlerImBrowser, '', grosseAnsicht).catch(e => ({ abbruch: e.message }));
    pruefung('K-136', 'Große Ansicht (1024 bis 1920 Punkte breit, ab 620 Punkten hoch), alle Rollen: Nichts ragt hinaus, wird verdeckt, abgeschnitten oder ist zu klein; „Mehr“ passt ohne Rollen', !ga.abbruch && ga.maengel.length === 0 && ga.mehr && ga.karte, ga.abbruch || { maengel: ga.maengel, mehr: ga.mehr, karte: ga.karte });
    pruefung('K-137', 'Große Ansicht: Die Reiter „Lage“, „Kräfte“ und „Einsatz“ zeigen zusammen alles, jeden Bereich genau einmal', !ga.abbruch && ga.reiter.join() === '1100000,0011000,0000111,1100000', ga.abbruch || ga.reiter);
    pruefung('K-138', 'Präsentation: Leiste mit Stichwort, Adresse und Zeit, die Karte füllt das Fenster; verdeckte Zeichen fehlen in 2D und 3D und sind danach wieder da', !ga.abbruch && ga.praes.join() === 'g_frei,true,g_frei,g_frei,g_verdeckt', ga.abbruch || ga.praes);
    pruefung('K-139', 'Laufender Nachalarm: Teilnehmende und Beobachtende sehen den Countdown auf Notebook, Tablet und Smartphone, ohne dass Knöpfe jede Sekunde neu entstehen', !ga.abbruch && ['tn', 'tab', 'tel', 'bo'].every(k => ga.nachalarm[k] === true), ga.abbruch || ga.nachalarm);
    const sw = await smartphone(browser, fehlerImBrowser, '', stichworte).catch(e => ({ abbruch: e.message })), sortiert = 'F1,F2,F2Y,F3,F3Y';
    pruefung('K-140', 'Alarmstichworte: Kategorie und Stufen anlegen, mit Maus, Finger und Pfeiltasten sortieren; doppelte Kürzel werden erklärt, Löschen fragt nach und nimmt die Schnellwahl mit, die mitgelieferte Liste lässt sich zurückholen', !sw.abbruch && sw.standard[0].startsWith(',B1,B2,B3,B4,H1') && sw.standard[1] === 'B3,B2,H2,G2,H1' && /gibt es schon/.test(sw.doppelt[0]) && sw.doppelt[1] === 'F3Y,F1,F2,F3,F2Y' && sw.maus === 'F1,F2,F3,F2Y,F3Y' && sw.finger === sortiert && sw.tasten.join('|') === `F2,F1,F2Y,F3,F3Y|${sortiert}` && /2 Schnellwahlen/.test(sw.frage) && sw.schnell === 'H2,G2,H1,F2Y' && sw.zurueck[0] === null && sw.zurueck[1], sw.abbruch || sw);
    pruefung('K-141', 'Alarmstichworte: Alarm mit F2Y, danach ist F2 keine Erhöhung, F3 schon; Stufen aus alten Szenarien bleiben erkennbar', !sw.abbruch && sw.dialog.join() === 'F2Y,Wohnungsbrand' && sw.alarm === 'F2Y – Wohnungsbrand' && sw.tn.join(';') === `${sortiert};Aktuell: F2Y;F2Y – Wohnungsbrand;F3 – Wohnungsbrand;F2Y>F3` && sw.alt.join(';') === 'B3;B3 (nicht in der Liste);F2Y|A;F2Y|A;F2|A;F2|Yacht;H KLEMM 1 Y|A;B3|A;|Brand – Keller', sw.abbruch || sw);
    pruefung('K-142', 'Alarmstufe steht über dem Alarmstichwort und füllt es mit ihrem Vorschlag, auch bei einer Erhöhung; eigener Text bleibt stehen', !sw.abbruch && sw.vorschlag.join('|') === 'true|Kleinbrand|Wohnungsbrand||Wohnungsbrand|Kellerbrand|Kellerbrand' && sw.erhoehung.join('|') === 'F3 – Ausgedehnter Brand im Sondergebäude|F3 – Kellerbrand|H1 – Wohnungsbrand|F1 – Kleinbrand|F1 – Kleinbrand', sw.abbruch || [sw.vorschlag, sw.erhoehung]);
    pruefung('K-143', 'Nach einer Alarmstufenerhöhung durch Teilnehmende zeigt auch die Übungsleitung das neue Stichwort, ebenso nach dem Neuladen', !sw.abbruch && sw.balken.every(b => b === 'F3 – Wohnungsbrand,true,false'), sw.abbruch || sw.balken);
    const kr = await smartphone(browser, fehlerImBrowser, '', kraefte).catch(e => ({ abbruch: e.message }));
    pruefung('K-144', 'Kräfte: ab dem ersten Alarm gefüllt, Nachalarm mit Hinweis und „Anfahrt“ bis zum Eintreffen, Debriefing kennt alle Kräfte, ohne angelegte Fahrzeuge zählt die Übungsleitung Typen', !kr.abbruch && [kr.leer, ...kr.alarm, ...kr.nachalarm, ...kr.da].join('|') === '0;0;0;|2;2;0;|2;2;0;|3;3;1;Nachalarm durch Kraft: 1 Fahrzeug auf Anfahrt|3;3;1;|3;3;0;|3;3;0;' && kr.debrief[0] === 'ALARM_RECEIVED: h_v1,h_v2 dlk23=1,hlf20=1 | ' && kr.debrief.at(-1) === 'STATUS_REPORT_ADDED: h_v1,h_v2,h_v3 dlk23=1,hlf20=1,lf10=1 | h_v3' && kr.zaehlen === 'true,2,2', kr.abbruch || kr);
    const ve = await smartphone(browser, fehlerImBrowser, '', vertretung).catch(e => ({ abbruch: e.message })), { antippbar, von, an, punkt, empfaenger, debrief, ...schritte } = ve;
    pruefung('K-145', 'Übung mit Übungsleitung und einem Fahrzeugführer: Status unbesetzter Fahrzeuge, Aufträge, Meldungen und Rückmeldungen in „Offen“, Einsatzleiter kommt dazu und fällt aus, Nachalarm trifft ein', !ve.abbruch && Object.values(schritte).every(x => x === true) && antippbar === 'unit:h_u1,h_v2,h_v3' && punkt === 1 && empfaenger.length === 2 && von.includes('Übungsleitung') && an.includes('vertritt Einsatzleiter') && debrief.at(-1).startsWith('REALARM_ARRIVED|Leitstelle|Nachalarmierte Kräfte eingetroffen: 2-11-1') && debrief.filter(e => e.startsWith('REALARM_ARRIVED')).length === 1, ve.abbruch || ve);
    const ue = await uebungsende(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-158', 'Status 3 für alle Fahrzeuge einer Einheit: Einheitsführer trägt je Fahrzeug eine Ausrückstärke ein, das besetzte bleibt außen vor, gemeldete Stärken stehen fest und kommen überall an; Fahrzeuge sind in „Kräfte“ antippbar', !ue.abbruch && ue.antippbar === 'unit:h_u1,h_v1,h_v3,h_v4' && ue.zeilen === 'h_v1:1/5/4,h_v3:1/5/4,h_v4:1/5/4' && ue.staerken.every(x => x === '3:1/7/4,undefined:-,3:1/2/1,3:1/5/4') && ue.fest && ue.sendenSichtbar, ue.abbruch || [ue.antippbar, ue.zeilen, ue.staerken, ue.fest, ue.sendenSichtbar]);
    pruefung('K-162', 'Fahrzeugstatus nur vorwärts (2, 3, 4, 1, 2): Status 3 für alle lässt ein Fahrzeug mit Status 4 stehen und nennt es, frühere Status sind gesperrt, nach einem Sprechwunsch zählt der Status davor', !ue.abbruch && ue.nachVier === '01256' && /Unverändert bleibt: .*Status 4/.test(ue.hinweis) && ue.alleDrei.every(x => x === '433') && ue.nachSprechwunsch === '01246' && ue.alleEins === '111' && ue.nachEins === '0256', ue.abbruch || [ue.nachVier, ue.hinweis, ue.alleDrei, ue.nachSprechwunsch, ue.alleEins, ue.nachEins]);
    pruefung('K-163', 'Langer Lagetext: Alarm, Leitstellenmeldung, Auftrag und Meldung lassen sich am Notebook und in schmalen Fenstern bestätigen; der nächste Einsatz übernimmt nur die Meldung ohne Kopf; der Beamer zeigt fremde Fahrzeuge mit richtigem Status', !ue.abbruch && ue.erreichbar.length === 0 && ue.lageOhneText === '' && ue.lageBleibt && ue.lageSzenario && ue.fremderStatus === 'S4,S4,S4', ue.abbruch || [ue.erreichbar, ue.lageOhneText, ue.lageBleibt, ue.lageSzenario, ue.fremderStatus]);
    pruefung('K-159', 'Platte leeren fragt nach, gibt die Fahrzeuge in der Einsatzleiste frei und lässt sich samt Zeichnungen und Uhr zurücknehmen, auch für neu ladende Teilnehmende; ebenso Einstellungen der Drehleiter', !ue.abbruch && ue.abgebrochen === 'e_v1|e_z|true|true' && ue.leer.every(x => x === '||false|false') && ue.leiste.join() === '1,0,1' && [...ue.wiederDa, ue.neuGeladen].every(x => x === 'e_v1|e_z|true|true') && ue.leiter === 'true,-', ue.abbruch || [ue.abgebrochen, ue.leer, ue.leiste, ue.wiederDa, ue.neuGeladen, ue.leiter]);
    pruefung('K-160', 'Übungsende: Teilnehmende und Beamer sehen „Übung beendet“, die Uhr steht, Eingaben nimmt der Server nicht mehr an; „Übung abschließen“ schließt die Auswertung überall, der nächste Alarm liegt obenauf und beginnt eine neue Auswertung', !ue.abbruch && [...ue.ende, ue.endeNeuGeladen].every(x => x === 'true,false') && ue.abgelehnt && ue.gesendet[0] && ue.gesendet[1] && ue.geschlossen.every(x => !x) && ue.danach.every(x => x === 'false,false') && ue.alarmOben && ue.neueAuswertung === '1,1,ALARM_RECEIVED', ue.abbruch || [ue.ende, ue.endeNeuGeladen, ue.abgelehnt, ue.gesendet, ue.geschlossen, ue.danach, ue.alarmOben, ue.neueAuswertung]);
    pruefung('K-161', 'Notebook 1366 Punkte: Rollen ohne Rollen im Dialog übernehmen und gleich die nächste Person wählen; Kräfte stehen unter dem Stichwort, ohne Fahrzeuge fragt der Alarm nach, das Gefahrensymbol bleibt neben weiteren Zeichen; Protokoll zeigt das Neueste oben, Erledigtmeldungen nennen den Richtigen', !ue.abbruch && ['rolle_Emil', 'rolle_Fritz', 'liste_Emil', 'liste_Fritz', 'ohneFahrzeuge', 'auswahlOben', 'protokoll', 'fixiert'].every(k => ue[k] === true) && ue.gefahrBleibt === '1>2' && ue.zeit === 'false,true' && ue.erledigt === 'Gemeldet von Fritz · Fahrzeugführer · 2-33-1', ue.abbruch || ue);
    const da = await debriefAnsicht(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    const up = await updateAblauf(browser, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-151', 'Update: Hinweis und Neuerungen auf Startseite, Notebook, Tablet und Smartphone, nur bei der Übungsleitung, Release-Text ohne fremdes HTML', !up.abbruch && up.maengel.length === 0 && up.startseite.join() === 'Update auf 0.19 verfügbar,true,true' && up.teilnehmer === '0,false,0', up.abbruch || up);
    pruefung('K-152', 'Update: bei laufendem Einsatz gesperrt, danach per Knopf; alle Fenster laden sich neu, die Lage bleibt, ein Fehlschlag wird erklärt', !up.abbruch && up.gesperrt && up.escape && /Version 0\.19/.test(up.fertig) && up.wieder.join() === 'true,true,0.19' && up.danach === ',0' && up.zurueck, up.abbruch || up);
    pruefung('K-150', 'Debriefing auf Tablet, Smartphone und Notebook: Einträge antippbar, Karte bleibt bei jedem Ereignis sichtbar, alle Details per Finger erreichbar', !da.abbruch && da.maengel.length === 0, da.abbruch || da);
    const fk = await fahrzeugkoerper(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-153', '3D-Körper für alle Fahrzeugtypen, auch eigene mit Maßen, übrige Zeichen als Schilder: abschaltbar, am Dach antippbar, folgen beim Ziehen, verdecken Zeichnungen, fehlen verdeckt in der Präsentation und überstehen die Ersatzkarte; herausgezoomt behalten sie ihre Bildschirmgröße', !fk.abbruch && fk.weit.every(([typen, breite, aus]) => typen === 'b_dlk,b_elw,b_hlf,b_rtw' && breite >= 50 && breite <= 120 && aus === ',true,true') && fk.typen === 'b_dlk,b_elw,b_hlf,b_rtw' && fk.ohneForm === '' && fk.eigene === 'eigen-pkw#1D4EA8,eigen-transporter#1D4EA8,eigen-lkw#1D4EA8,' && fk.maske === 4 && fk.aus.join() === ',0,true' && fk.wiederAn && fk.gewaehlt === 'b_hlf' && fk.gezogen.every(Boolean) && fk.versatz <= 12 && fk.praesentation.join() === '3,4' && fk.ersatz && fk.schilder.every(Boolean), fk);
    pruefung('K-154', 'Debriefing-Wiedergabe in 3D zeigt Körper und Schilder bei Übungsleitung und Teilnehmer, spart Zeichnungen dahinter aus und nimmt sie mit Beschriftung an derselben Stelle ins PNG', !w.abbruch && w.koerper.fenster.every(x => x === 'w_f,w_h,w_t,w_u|4|url(#debrief-vehicle-mask)') && w.koerper.png.schrift > 50 && w.koerper.png.rot > 15, w.abbruch || w.koerper);
    pruefung('K-155', 'Schläuche liegen in 3D als Rohre am Boden und bleiben antippbar, Brände lodern, ohne dass sich über der Karte etwas ändert; ohne Körper wie bisher', !fk.abbruch && fk.feuer.every(x => x === true), fk.abbruch || fk.feuer);
    const zd = await zeichnen3d(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-156', 'Zeichnen und Messen direkt in 3D: Leitungen rasten am Körper ein, Punkte liegen am Boden unter dem Zeiger, die Karte bleibt beim Zeichnen stehen und dreht mit der rechten Maustaste; beim Teilnehmer ebenso per Finger', !zd.abbruch && zd.vorschau === '1|0|1|z_hlf' && zd.schlauch === 'hose_b,z_uh,z_hlf' && zd.markiert === 0 && zd.pfeil && zd.kreis && zd.stand && zd.notiz && zd.rechts === 'true,4,' && zd.messen[1] === 2 && Math.abs(zd.meter - 12) < 0.1 && zd.mitgewandert && zd.zoom && zd.ende === 'select,true,true' && zd.gewaehlt === 'z_hlf' && zd.zurueck === 'hose_b,arrow,cordon' && zd.finger === 'z_hlf,true,true,true' && Math.abs(zd.fingerMessen - 10) < 0.3 && zd.zweiD === 'select,false' && zd.flach === 'z_hlf', zd.abbruch || zd);
    const bd = await bearbeiten3d(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-157', 'Zeichnungen in 3D bearbeiten: Griffe liegen am Boden und folgen der gedrehten Karte, Radius, Enden, Knicke und Notizen lassen sich ändern und zurücknehmen; Teilnehmer nur eigene, auch per Finger', !bd.abbruch && bd.zone === 'move,edge' && bd.radius === 'Radius 8 m,8' && bd.mitte && bd.c === 'point,bend,point,move' && bd.dock === 'z_hlf,z_hlf,frei' && bd.angeschlossen === 'z_hlf' && bd.laenge && bd.gedreht && bd.b === 'point,bend,point' && bd.knick === '3,z_uh,z_hlf,true' && bd.ende === 'token,z_uh,0' && bd.text === 'Alt' && bd.notiz === 'Neu,true' && bd.gleich && bd.leer === ',,0' && bd.zurueck && bd.fremd === '0,false' && bd.finger === '3,true,true' && bd.geloescht === 'true,0' && bd.wechsel === '2,2,e_zone', bd.abbruch || bd);
    const dg = await dazugekommen(browser, srv.basis, fehlerImBrowser).catch(e => ({ abbruch: e.message }));
    pruefung('K-146', 'Einheitsführer kommt dazu, während sein Fahrzeugführer noch einen Auftrag des Einsatzleiters hat: gesperrt mit Grund, abgelehnter Auftrag bleibt nirgends stehen, danach geht der eigene', !dg.abbruch && dg.gesperrt === 'FF hat noch einen Auftrag von: Einsatzleiter.' && dg.abgelehnt === '0,false' && dg.frei === 'frei' && dg.angekommen === 'C', dg.abbruch || dg);
    pruefung('K-147', 'Nachalarm: Restzeit und „Anfahrt“ sehen alle, auch die Übungsleitung; das Alarmfenster nur die Betroffenen', !dg.abbruch && dg.fremd === 'true/1 true/1 true/1 true/1' && dg.da === '-/0 -/0 -/0 -/0' && dg.eigen === 'true/1 true/1 true/1/Alarmfenster true/1', dg.abbruch || dg);
    const [rt, ew] = await Promise.all([rundgang(browser, srv.basis, fehlerImBrowser), einweisung(browser, srv.basis, fehlerImBrowser)].map(p => p.catch(e => ({ abbruch: e.message }))));
    pruefung('K-133', 'Rundgang: startet nur auf Knopfdruck; jeder Schritt zeigt in jeder Rolle und Größe eine vorhandene Stelle, die Karte steht im Fenster daneben; ein Alarm beendet ihn sofort, er öffnet und überträgt nichts', !rt.abbruch && rt.maengel.length === 0 && Object.keys(rt.schritte).length === 11 && rt.schritte.ul_gross.split(',').length === 11 && rt.vonSelbst.every(x => !x) && rt.ausHilfe && rt.ausBlatt && rt.beobachtung && rt.beiDialog && rt.tasten[0].startsWith('Schritt 2') && [rt.tasten[1], ...rt.alarm, ...rt.gedreht].every(x => x === true), rt.abbruch || rt);
    const einw = (name, zahl) => { const l = ew[name]; return !!l && !l.abbruch && l.titel.length === zahl && l.titel.at(-1) === 'Das war’s' && l.verdeckt.length === 0 && l.zurueck; };
    pruefung('K-134', 'Einweisung zum Mitmachen: von der Startseite aus sind alle Aufgaben mit Maus und Finger lösbar (Teilnehmende auch auf dem Smartphone) und lassen sich überspringen; Texte sind vorgeschlagen, Ziele auf der Karte markiert, und nichts verdeckt die gefragte Stelle', !ew.abbruch && ['tn_gross', 'tn_telefon', 'tn_weiter'].every(n => einw(n, 10)) && ['ul_gross', 'ul_tablet', 'ul_weiter'].every(n => einw(n, 10)) && ew.tn_telefon.trainerLink === false && ew.tn_telefon.trainerHinweis === true && ew.ul_tablet.trainerLink === true && ew.ul_tablet.trainerHinweis === false, ew.abbruch || ew);
    pruefung('K-135', 'Einweisung: liest vom Server nur die beiden Kataloge, verbindet sich nicht und lässt die gespeicherten Daten des Browsers unberührt', !ew.abbruch && Object.values(ew).every(l => l.anfragen === 'GET /api/tactical-symbol-types,GET /api/vehicle-types' && l.sockel === 0 && l.unberuehrt), ew.abbruch || Object.entries(ew).map(([n, l]) => [n, l.anfragen, l.sockel, l.unberuehrt]));
    const nst = await serverNeustart(browser, fehlerImBrowser).catch(e => ({ abbruch: e.message })), alleVier = 'd_a,d_b,d_vorher,d_waehrend';
    pruefung('K-112', 'Neustart des Servers mitten in der Übung: Beide Fenster machen weiter, Ereignisse stehen genau einmal im Debriefing', !nst.abbruch && nst.lage.join('|') === `${alleVier}|d_a,d_vorher,d_waehrend` && nst.debriefing === '1,1', nst.abbruch || nst);
    pruefung('K-113', 'Startseite bietet die eigene Übung zum Fortsetzen an, fremden Browsern nicht; leere Übungen fehlen, ältere stehen eingeklappt darunter; gelöschte Übungen verschwinden mit verständlicher Meldung', !nst.abbruch && nst.leer && nst.fremd && nst.liste[0] === 2 && nst.liste[1] === false && nst.liste[2] === 'Ältere Übungen (1)' && nst.liste[3].includes('AELTER') && nst.knopf.includes(`Übung ${nst.code} fortsetzen`) && /B3 Dauerbrand · zuletzt \d\d:\d\d Uhr/.test(nst.knopf) && nst.fortgesetzt === alleVier && nst.debriefing2 === '1,1' && nst.stichwort === 'B3 Dauerbrand' && nst.meldung && nst.vergessen, nst.abbruch || nst);
    pruefung('K-111', 'Debriefing hebt die gewählte Ansicht (2D oder 3D) hervor', !w.abbruch && w.hervorgehoben.join() === '2d,3d', w.abbruch || w.hervorgehoben);
    const dl = await dialogPruefung, kreuze = Object.values(dl.dialoge || {});
    pruefung('K-86', 'Alle Dialoge haben dasselbe × an derselben Stelle und schließen mit Esc', !dl.abbruch && kreuze.length === 10 && kreuze.every(([k, o]) => k === kreuze[0][0] && /^36,36,/.test(k) && !o), dl.abbruch || dl.dialoge);
    pruefung('K-87', 'Ungespeicherte Eingaben werden erst nach Rückfrage verworfen, die Alarmierung bleibt bestätigungspflichtig', !dl.abbruch && dl.rueckfrage.length === 9 && dl.rueckfrage.every(Boolean) && dl.alarm.join() === 'true,0', dl.abbruch || { rueckfrage: dl.rueckfrage, alarm: dl.alarm });
    const [f1, f2, f3] = ['cancel,load,save,next', 'cancel,page2-back,page2-save,page2-next', 'cancel,review-back,review-save,review-alarm'];
    pruefung('K-89', 'Einsatzdialog: In allen drei Schritten stehen die Knöpfe in der Fußzeile, „Zurück“ geht einen Schritt zurück', !dl.abbruch && dl.fuss.join('|') === [f1, f2, f3, f2, f1].join('|'), dl.abbruch || dl.fuss);
    pruefung('K-88', 'Werkzeug „Bereich“ wählt die Bereichsart, „Alle Zeichnungen löschen“ fragt nach, Werkzeugleiste ist vollständig sichtbar und per Finger bedienbar', !dl.abbruch && dl.bereich === 'cordon,true,true' && dl.gezeichnet === 'cordon' && dl.geloescht.join() === '1,0' && dl.leisteTn.ganz && dl.leisteTn.kleinste >= 36 && dl.leisteUl.every(l => l.ganz && l.kleinste >= 28 && l.hoehe < 65) && dl.hilfe === 3, dl.abbruch || dl);

    console.log('── Szenario und Browser');
    const vu = await ul.evaluate(() => { const p = getBuiltInPresets().find(s => (s.boardObjects || []).some(o => o.uid === 'rod_vu_3')); return p.boardObjects.map(o => Math.round(metersBetweenGeo(p.hazardLocation.lat, p.hazardLocation.lng, o.lat, o.lng))); });
    pruefung('K-14', 'Mitgeliefertes Szenario „Verkehrsunfall“: alle Zeichen liegen am Einsatzort', vu.every(m => m < 200), vu);
    pruefung('K-15', 'Keine Fehlermeldungen im Browser', fehlerImBrowser.length === 0, fehlerImBrowser);
  } finally {
    await browser?.close().catch(() => {});
    srv.proc.kill(); await pause(200);
    try { fs.rmSync(srv.tmp, { recursive: true, force: true }); } catch (_) {}
  }
  const fehler = ergebnisse.filter(x => !x).length;
  console.log(`\nErgebnis: ${ergebnisse.length} Prüfungen – OK: ${ergebnisse.length - fehler}, FEHLER: ${fehler}`);
  process.exitCode = fehler ? 1 : 0;
}
hauptprogramm().catch(error => { console.error(`\nPrüfung abgebrochen: ${error.message}`); process.exitCode = 2; });
