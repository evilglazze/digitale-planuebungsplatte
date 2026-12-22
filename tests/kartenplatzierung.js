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
  const port = await freierPort();
  const proc = spawn(process.execPath, ['--require', stub, path.join(tmp, 'server', 'server.js')], { cwd: tmp, env: { ...process.env, PORT: String(port), PLAN_LOKAL_VERTRAUEN: '0' }, stdio: 'ignore' });
  const basis = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(basis + '/api/health')).ok) return { tmp, proc, basis }; } catch (_) {} await pause(100); }
  proc.kill(); throw new Error('Server startete nicht.');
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
      const token = { uid, symbolId: 'vu', x: 0, y: 0, lat: g.lat, lng: g.lng, label: uid, note: '', rotation: 0, scale: 1, hidden: false, revealMode: 'auto', ownerRole: 'trainer', ...extra };
      state.tokens.push(token); renderAllTokens(); broadcastLiveSync('TOKEN_ADDED', { token });
    }, [uid, dx, dy, extra]);
    // Vollständige Zeichenliste aus dem anderen Fenster verteilen, wie es viele Bedienschritte tun
    const listeVomTeilnehmer = () => tn.evaluate(() => broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }));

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
    await ul.evaluate(() => { state.tokens = state.tokens.filter(t => t.uid !== 'k3'); renderAllTokens(); broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }); }); await ruhe();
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

    console.log('── Kartenausfall');
    const hinweis = () => ul.waitForFunction(() => document.body.innerText.includes('Kartenhintergrund nicht erreichbar'), null, { timeout: 8000 }).then(() => true, () => false);
    await ul.route(u => ['server.arcgisonline.com', 'tiles.openfreemap.org'].includes(u.hostname), r => r.abort());
    for (const [id, ebene] of [['K-17', 'topo'], ['K-18', 'buildings']]) {
      await ul.evaluate(() => { lastMapOutageNotice = 0; document.querySelectorAll('#toast-container > *').forEach(e => e.remove()); });
      await ul.selectOption('#map-layer-select', ebene);
      await ul.evaluate(() => { state.map.panBy([900, 700], { animate: false }); state.map.panBy([-900, -700], { animate: false }); });
      const gemeldet = await hinweis(), aus = await platzieren('aus' + ebene);
      const bild = { gemeldet, ebene: await ul.inputValue('#map-layer-select'), alt: await sichtbar(ul, 'k1'), neu: await sichtbar(ul, aus.uid), ort: nah(await istPunkt(ul, aus.uid), aus.klick), einig: await einig(aus.uid) };
      pruefung(id, `Kartenserver fällt aus (${ebene}): Hinweis erscheint, Zeichen bleiben sichtbar und platzierbar`, bild.gemeldet && bild.ebene === ebene && bild.alt && bild.neu && bild.ort && bild.einig, bild);
      if (process.env.PLAN_BILDER) await ul.screenshot({ path: path.join(process.env.PLAN_BILDER, `ausfall-${ebene}.png`) });
      await ul.evaluate(u => { state.tokens = state.tokens.filter(t => t.uid !== u); renderAllTokens(); broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }); }, aus.uid); await ruhe();
    }
    await ul.unrouteAll(); await ul.selectOption('#map-layer-select', 'osm'); await ul.selectOption('#map-layer-select', 'buildings'); await ruhe();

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
    await ul.evaluate(() => { state.tokens = state.tokens.filter(t => ['k1', 'k2'].includes(t.uid)); renderAllTokens(); broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }); });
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
    await ul.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); t.ownerRole = 'student'; t.ownerName = 'Karte'; broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }); }); await ruhe();
    const vorher3d = await m3('k5');
    await tn.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); t.lng += 0.0003; renderAllTokens(); broadcastLiveSync('TOKEN_MOVED', { uid: t.uid, x: t.x, y: t.y, lat: t.lat, lng: t.lng, final: true }); }); await ruhe();
    pruefung('K-10', '3D: Verschiebung durch Teilnehmende ist sofort sichtbar', !nah(await m3('k5'), vorher3d, 10) && await einig('k5'), { vorher3d, nachher: await m3('k5') });
    // Aufdeckung durch Annäherung in 3D muss bei Teilnehmenden ankommen
    await ul.evaluate(() => { const t = state.tokens.find(x => x.uid === 'k5'); state.tokens.push({ ...t, uid: 'k6', symbolId: 'vu', label: 'k6', hidden: true, ownerRole: 'trainer', lng: t.lng + 0.0006 }); renderAllTokens(); broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }); }); await ruhe();
    const [ax, ay] = await m3('k5'), [bx, by] = await m3('k6');
    const vorAufdecken = await tn.evaluate(() => state.tokens.find(t => t.uid === 'k6')?.hidden);
    await ziehen3d('k5', (bx - ax) * 0.8, (by - ay) * 0.8);
    const aufgedeckt = [vorAufdecken, await ul.evaluate(() => state.tokens.find(t => t.uid === 'k6').hidden), await tn.evaluate(() => state.tokens.find(t => t.uid === 'k6')?.hidden)];
    pruefung('K-11', '3D: Annäherung deckt verdeckte Gefahr auch bei Teilnehmenden auf', aufgedeckt[0] === true && aufgedeckt[1] === false && aufgedeckt[2] === false, aufgedeckt);
    // k6 liegt direkt daneben und würde k5 überdecken
    await ul.evaluate(() => { state.tokens = state.tokens.filter(t => t.uid !== 'k6'); renderAllTokens(); broadcastLiveSync('TOKENS_SYNC', { tokens: state.tokens }); leavePrototype3d(); }); await ruhe();
    pruefung('K-12', 'Zurück in 2D: Zeichen steht an seiner Koordinate', nah(await istPunkt(ul, 'k5'), await sollPunkt(ul, 'k5')) && await sichtbar(ul, 'k5'), { ist: await istPunkt(ul, 'k5'), soll: await sollPunkt(ul, 'k5'), obenauf: await ul.evaluate(([x, y]) => document.elementsFromPoint(x, y).slice(0, 3).map(e => e.dataset?.uid || e.id || e.tagName), await istPunkt(ul, 'k5')) });

    const endstand = await lage(ul, 'k5');
    await ul.reload({ waitUntil: 'domcontentloaded' }); await ul.waitForFunction(() => networkJoined && state.tokens.length > 0, null, { timeout: 20000 });
    pruefung('K-13', 'Nach dem Neuladen der Übungsleitung stehen die Zeichen unverändert', gleich(endstand, await lage(ul, 'k5')), { endstand, neu: await lage(ul, 'k5') });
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
