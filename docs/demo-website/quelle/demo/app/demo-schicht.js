/*
 * Ersetzt in der Demo den Server: Stammdaten kommen aus daten.js, nichts wird dauerhaft gespeichert.
 * Die Fenster einer Demoseite sind über den lokalen Modus der Anwendung verbunden (Kennung in ?kanal=).
 */
(() => {
  const parameter = new URLSearchParams(location.search), kanal = parameter.get('kanal') || 'einzeln';
  // Eigener Speicher je Fenster: Neuladen setzt alles zurück, andere Tabs bleiben unberührt.
  const fach = new Map([['ffw_side_panels_v1_trainer', JSON.stringify({ left: parameter.has('leisten') ? false : true, right: true })], ['ffw_side_panels_v1_student', JSON.stringify({ left: parameter.has('leisten') ? false : true, right: true })]]);
  const speicher = { getItem: k => fach.get(String(k)) ?? null, setItem: (k, v) => { fach.set(String(k), String(v)); }, removeItem: k => { fach.delete(String(k)); }, clear: () => fach.clear(), key: i => [...fach.keys()][i] ?? null, get length() { return fach.size; } };
  Object.defineProperty(window, 'localStorage', { value: speicher, configurable: true });
  if (window.BroadcastChannel) { const Kanal = window.BroadcastChannel; window.BroadcastChannel = class extends Kanal { constructor(name) { super(`${name}_${kanal}`); } }; }

  const antwort = (daten, status = 200) => new Response(JSON.stringify(daten), { status, headers: { 'Content-Type': 'application/json' } });
  const echt = window.fetch.bind(window);
  window.fetch = async (ziel, optionen = {}) => {
    const url = typeof ziel === 'string' ? ziel : ziel.url, weg = url.split('?')[0];
    if (!weg.startsWith('/api/')) return echt(ziel, optionen);
    const lesen = !optionen.method || optionen.method === 'GET';
    if (lesen && window.DEMO_DATEN[weg]) return antwort(window.DEMO_DATEN[weg]);
    if (lesen) return antwort(weg === '/api/images' ? { formatVersion: 1, images: [] } : []);
    return antwort({ error: 'In der Demo wird nichts gespeichert.' }, 403);
  };
  // Handbuch und Hilfen
  const oeffne = window.open.bind(window);
  window.open = (ziel, ...rest) => {
    const url = decodeURIComponent(String(ziel || ''));
    if (/Benutzerhandbuch/.test(url)) return oeffne('https://github.com/evilglazze/digitale-planuebungsplatte/blob/main/public/Benutzerhandbuch%20Digitale%20Plan%C3%BCbungsplatte.pdf', '_blank', 'noopener');
    if (/Hilfe für Übungsleiter/.test(url)) return oeffne('hilfe-uebungsleiter.html', '_blank');
    if (/Hilfe für Teilnehmer/.test(url)) return oeffne('hilfe-teilnehmer.html', '_blank');
    return oeffne(ziel, ...rest);
  };

  // Laufende Lage aufbauen: Szenario aus dem Projekt, dazu die ersten Fahrzeuge und eine Leitung.
  const ORT = { lat: 51.314535, lng: 9.49070 }, uebungsleitung = parameter.get('role') !== 'student';
  const z = (uid, symbolId, lat, lng, label, mehr) => ({ uid, symbolId, lat, lng, label, note: '', rotation: 0, scale: 1, hidden: false, revealMode: 'manual', ownerRole: 'trainer', ownerName: 'Übungsleitung', ...mehr });
  function lage() {
    const szenario = JSON.parse(JSON.stringify((window.DEMO_DATEN['/api/scenarios'].scenarios || window.DEMO_DATEN['/api/scenarios']).find(s => s.id === 'preset_brand_menschenrettung_musterstadt_ost')));
    state.homeStation = { ...state.homeStation, lat: ORT.lat + 0.02, lng: ORT.lng };
    const { units, vehicles } = window.DEMO_DATEN['/api/organization'].organization || window.DEMO_DATEN['/api/organization'], lz2 = units.find(u => /LZ 2/.test(u.name));
    state.dispatch = canonicalDispatch({ ...szenario.dispatch, units: {}, unitIds: [lz2.id], vehicleIds: [...lz2.vehicleIds], isRealAlarm: true });
    const fahrzeug = symbol => { const v = vehicles.find(v => v.symbolId === symbol && lz2.vehicleIds.includes(v.id)); return [v.id, v.callSign]; }, [hlf, hlfRuf] = fahrzeug('hlf10'), [dlk, dlkRuf] = fahrzeug('dlk');
    state.windAngle = szenario.windAngle; state.weatherId = szenario.weatherId; updateWindUI(); updateWeatherUI();
    // Kräfte gehören dem Einsatzleiter, sonst dürfte er sie nicht verschieben
    const eigen = { ownerRole: 'student', ownerName: 'Einsatzleitung' };
    const behalten = { nb_brand_1: { note: '' }, tok_1795955776085_1k51n: { lat: 51.314341, lng: 9.490793 } };
    state.tokens = szenario.boardObjects.filter(t => behalten[t.uid]).map(t => ({ ...t, ...behalten[t.uid] }));
    state.tokens.push(
      z('demo_person', 'vermisst', 51.314690, 9.490900, '1 Person vermisst', { hidden: true, revealMode: 'auto', revealRadius: 14 }),
      z('demo_hlf', 'hlf10', 51.314507, 9.490573, hlfRuf, { rotation: 45, vehicleId: hlf, ...eigen }), z('demo_dlk', 'dlk', 51.314607, 9.490425, dlkRuf, { rotation: 45, vehicleId: dlk, ...eigen }),
      z('demo_trupp', 'trupp', 51.314525, 9.490705, 'Angriffstrupp', eigen));
    state.drawings = [{ id: 'demo_leitung', type: 'hose_b', color: '#3B82F6', startUid: 'tok_1795955776085_1k51n', endUid: 'demo_hlf', points: [{ lat: 51.314341, lng: 9.490793 }, { lat: 51.314507, lng: 9.490573 }], ownerRole: 'trainer', ownerName: 'Übungsleitung' }];
    renderHomeStationMarker(); updateHomeStationUI(); renderDispatchUnitSelector(); updateDispatchHudBanner(); updateGeoAnchoredOverlays(); renderAllTokens(); redrawCanvas(); updateInspectorPanel();
    broadcastLiveSync('FULL_SYNC', buildLiveSyncSnapshot(true));
    // Mit dem Alarm beginnen Übungszeit und Aufzeichnung für das Debriefing
    startScenarioTimer(true);
    broadcastLiveSync('ALARM_RECEIVED', { dispatch: JSON.parse(JSON.stringify(state.dispatch)), notes: state.dispatch.notes || '', timerStartedAt: Date.now(), timerSpeed: state.timerSpeed, initialImages: [], camera: currentAlarmCameraSnapshot() });
  }
  // Das Teilnehmerfenster führt als Einsatzleiter; ohne Server teilen sich beide Fenster die Rolle auf diesem Weg mit.
  const rolle = id => window.dispatchEvent(new CustomEvent('plan-role-message', { detail: { kind: 'ROLE_ASSIGNMENTS', assignments: [{ senderId: id, participantId: id, username: 'Einsatzleitung', role: 'incident_commander', targetId: null }] } }));
  const ansicht = () => { state.map.invalidateSize(); state.map.setView([ORT.lat, ORT.lng], Number(parameter.get('zoom')) || 20, { animate: false }); };
  addEventListener('load', () => {
    const warte = setInterval(() => {
      if (typeof state === 'undefined' || !state.mapAvailable || TACTICAL_SYMBOLS.length < 40) return;
      clearInterval(warte);
      document.body.classList.add('demo');
      // Am Handy bliebe sonst neben der Einsatzleiste kaum Karte übrig
      document.head.append(Object.assign(document.createElement('style'), { textContent: '@media(max-width:640px){#map-status-pill,#scale-badge,#hud-active-mission-state>div:first-child>div:first-child,#dispatch-hud-actions>span:first-child{display:none!important}#dispatch-hud-banner{max-width:100%;padding:6px 8px!important}#dispatch-hud-actions{flex-wrap:nowrap!important;overflow-x:auto;max-width:100%}#dispatch-hud-actions>button{flex-shrink:0}}' }));
      // Braucht mehrere Geräte über den Server
      ['btn-open-student-window', 'btn-sync-student-camera'].forEach(id => document.getElementById(id)?.style.setProperty('display', 'none', 'important'));
      if (uebungsleitung) { ansicht(); lage(); } else { rolle(WINDOW_INSTANCE_ID); broadcastLiveSync('STUDENT_HELLO', {}); ansicht(); }
      setTimeout(() => { ansicht(); parent !== window && parent.postMessage({ demo: 'bereit', fenster: uebungsleitung ? 'leitung' : 'teilnehmer' }, location.origin); }, 700);
    }, 100);
  });
})();
