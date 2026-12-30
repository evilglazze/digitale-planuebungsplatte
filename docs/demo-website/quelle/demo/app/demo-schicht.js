/*
 * Ersetzt in der Demo den Server: Stammdaten kommen aus daten.js, nichts wird dauerhaft gespeichert.
 * Die Fenster einer Demoseite sind über den lokalen Modus der Anwendung verbunden (Kennung in ?kanal=).
 */
(() => {
  const parameter = new URLSearchParams(location.search), kanal = parameter.get('kanal') || 'einzeln';
  // Eigener Speicher je Fenster: Neuladen setzt alles zurück, andere Tabs bleiben unberührt.
  const fach = new Map([['ffw_side_panels_v1_trainer', JSON.stringify({ left: parameter.has('leisten') ? false : true, right: true })], ['ffw_side_panels_v1_student', JSON.stringify({ left: parameter.has('leisten') ? false : true, right: true })]]);
  const speicher = fach => ({ getItem: k => fach.get(String(k)) ?? null, setItem: (k, v) => { fach.set(String(k), String(v)); }, removeItem: k => { fach.delete(String(k)); }, clear: () => fach.clear(), key: i => [...fach.keys()][i] ?? null, get length() { return fach.size; } });
  Object.defineProperty(window, 'localStorage', { value: speicher(fach), configurable: true });
  Object.defineProperty(window, 'sessionStorage', { value: speicher(new Map()), configurable: true });
  let gesendet = null;
  const Kanal = window.BroadcastChannel;
  window.BroadcastChannel = class extends Kanal { constructor(name) { super(`${name}_${kanal}`); } postMessage(paket) { super.postMessage(paket); gesendet?.(paket); } };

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
    // Die Kräfte gehören dem Besucher, sonst dürfte er den Trupp nicht verschieben
    const eigen = { ownerRole: 'student', ownerName: ROLLEN[rolle].username };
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
  // Besetzung: Der Besucher übernimmt eine Rolle, die beiden anderen spielt die Demo.
  const stammdaten = window.DEMO_DATEN['/api/organization'].organization || window.DEMO_DATEN['/api/organization'];
  const zug = stammdaten.units.find(u => /LZ 2/.test(u.name)), tlf = stammdaten.vehicles.find(v => v.symbolId === 'tlf1625' && zug.vehicleIds.includes(v.id));
  const ROLLEN = {
    einsatzleiter: { username: 'Kim Berger', role: 'incident_commander', targetId: null },
    einheitsfuehrer: { username: 'Alex Vogt', role: 'unit_leader', targetId: zug.id },
    fahrzeugfuehrer: { username: 'Robin Stein', role: 'vehicle_leader', targetId: tlf.id }
  };
  const rolle = ROLLEN[parameter.get('rolle')] ? parameter.get('rolle') : 'einsatzleiter';
  const kennung = name => name === rolle && !uebungsleitung ? WINDOW_INSTANCE_ID : `demo_${name}`;
  const besetze = assignments => window.dispatchEvent(new CustomEvent('plan-role-message', { detail: { kind: 'ROLE_ASSIGNMENTS', assignments } }));
  // Ohne Server teilt das Teilnehmerfenster der Übungsleitung die Besetzung auf einem eigenen Kanal mit.
  const rollenKanal = new Kanal(`demo_rollen_${kanal}`);
  if (uebungsleitung) rollenKanal.onmessage = e => besetze(e.data);

  const eigene = []; // Art aller Pakete, die der Besucher selbst verschickt hat
  let auftakt = () => {};
  // Mitspieler: geben Aufträge, bestätigen und erledigen sie. Läuft nur im Teilnehmerfenster.
  function mitspieler() {
    const nummer = () => `demo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, spaeter = (sekunden, was) => setTimeout(was, sekunden * 1000);
    // Antworten der anderen warten, solange die Klickhilfe eine erledigte Aufgabe bestätigt.
    const antworte = (sekunden, was) => spaeter(sekunden, () => hilfe?.waiting() ? antworte(1.5, was) : was());
    const label = name => planOrganization.getRoleLabel(planOrganization.getAssignment(kennung(name)));
    const sende = (name, type, payload) => {
      const paket = { senderId: kennung(name), senderRole: 'student', senderName: ROLLEN[name].username, messageId: nummer(), type, payload: JSON.parse(JSON.stringify(payload)), ts: Date.now() };
      liveSyncChannel.postMessage(paket);
      deliverSyncPacket(paket);
    };
    const auftrag = (von, an, text) => sende(von, 'ASSIGNMENT_CREATED', { id: nummer(), text, senderId: kennung(von), senderName: ROLLEN[von].username, senderRoleLabel: label(von), recipientId: kennung(an), recipientName: ROLLEN[an].username, recipientRoleLabel: label(an), status: 'sent', requiresAck: true });
    const meldung = (von, an, text) => sende(von, 'COMMUNICATION_REPORT_CREATED', { communicationMessage: { id: nummer(), type: 'report', sender: planOrganization.getParticipantContext(kennung(von)), recipient: { type: 'direct_superior', ...planOrganization.getParticipantContext(kennung(an)) }, text, requiresAck: false, status: 'closed', createdAt: new Date().toISOString(), exerciseSeconds: Number(state.timerSeconds || 0) } });
    // Führt einen Auftrag auf der Karte aus und liefert die Erledigtmeldung.
    const fuehreAus = (name, text) => {
      const trupp = state.tokens.find(t => t.uid === 'demo_trupp');
      if (/trupp|erkund|such|rückseite|person|hinterhof|hinter (dem|das) haus/i.test(text) && trupp && trupp.lat < 51.31460) {
        sende(name, 'TOKEN_MOVED', { uid: trupp.uid, lat: 51.31465, lng: 9.49083, final: true });
        return 'Erkundung hinter dem Haus abgeschlossen. Eine Person gefunden, Rettung läuft.';
      }
      if (!state.tokens.some(t => t.vehicleId === tlf.id) && /2-23|fahrzeug|tlf|tank|aufstell|stell|wasser|leitung/i.test(text)) {
        sende(name, 'TOKEN_ADDED', { token: z('demo_tlf', 'tlf1625', 51.314418, 9.490642, tlf.callSign, { rotation: 45, vehicleId: tlf.id, ownerRole: 'student', ownerName: ROLLEN[name].username }) });
        return `${tlf.callSign} steht hinter 2-44-1 und ist einsatzbereit.`;
      }
      return 'Auftrag ausgeführt.';
    };
    const vorgesetzt = { einheitsfuehrer: 'einsatzleiter', fahrzeugfuehrer: 'einheitsfuehrer' }[rolle];
    const folge = { einheitsfuehrer: ['Haltet die Drehleiter für eine zweite Menschenrettung bereit und meldet, welche Kräfte ihr noch braucht.'], fahrzeugfuehrer: ['Schickt den Angriffstrupp zur Erkundung hinter das Haus und meldet das Ergebnis.'] }[rolle] || [];
    gesendet = paket => {
      if (paket.senderId !== WINDOW_INSTANCE_ID) return;
      const p = paket.payload;
      eigene.push(paket.type);
      if (paket.type === 'ASSIGNMENT_CREATED') {
        const name = Object.keys(ROLLEN).find(n => kennung(n) === p.recipientId);
        if (!name) return;
        antworte(2, () => {
          if (p.requiresAck !== false) sende(name, 'ASSIGNMENT_ACK', { ...p, status: 'acknowledged' });
          antworte(7, () => sende(name, 'ASSIGNMENT_COMPLETED', { ...p, status: 'completion_sent', completionText: fuehreAus(name, p.text) }));
        });
      }
      if (paket.type === 'ASSIGNMENT_COMPLETED') {
        spaeter(2, () => sende(vorgesetzt, 'ASSIGNMENT_COMPLETION_ACK', { ...p, status: 'closed' }));
        if (folge.length) antworte(5, () => auftrag(vorgesetzt, rolle, folge.shift()));
      }
    };
    // Auftakt: Die Klickhilfe ruft ihn mit der ersten Aufgabe auf.
    auftakt = () => {
      auftakt = () => {};
      if (rolle === 'einsatzleiter') meldung('einheitsfuehrer', rolle, '2-44-1 und 2-34-1 stehen in Stellung, B-Leitung liegt. Eine Person wird noch vermisst. Der Angriffstrupp ist bereit und wartet auf deinen Auftrag.');
      if (rolle === 'einheitsfuehrer') auftrag('einsatzleiter', rolle, 'Menschenrettung hat Vorrang: Rückseite des Hauses mit dem Angriffstrupp erkunden und 2-23-1 zur Verstärkung in Stellung bringen.');
      if (rolle === 'fahrzeugfuehrer') auftrag('einheitsfuehrer', rolle, 'Stellt 2-23-1 hinter 2-44-1 in der Wilhelmsstraße auf und verlegt eine C-Leitung zum Haus.');
    };
  }
  const ansicht = () => { state.map.invalidateSize(); state.map.setView([ORT.lat, ORT.lng], Number(parameter.get('zoom')) || 20, { animate: false }); if (!uebungsleitung) state.map.panBy([0, -60], { animate: false }); };
  let hilfe = null;
  addEventListener('message', e => {
    if (e.origin !== location.origin || e.data?.demo !== 'hilfe') return;
    if (e.data.an && !hilfe) hilfe = window.demoHilfe({ rolle: uebungsleitung ? 'leitung' : rolle, eigene, ansicht, auftakt: () => auftakt(), ruf: { tlf: tlf.callSign, tlfId: tlf.id, kdowId: stammdaten.incidentCommand.vehicleId } });
    else hilfe?.visible(e.data.an);
    if (!e.data.an && !uebungsleitung) auftakt();
  });
  addEventListener('load', () => {
    const warte = setInterval(() => {
      if (typeof state === 'undefined' || !state.mapAvailable || TACTICAL_SYMBOLS.length < 40) return;
      clearInterval(warte);
      document.body.classList.add('demo');
      // Ein Besucher spielt alle Rollen: Nach dem Debriefing soll die Führungsrolle weiter bedienbar bleiben.
      window.setExerciseEnded = () => {};
      // Braucht mehrere Geräte über den Server
      ['btn-open-student-window', 'btn-sync-student-camera'].forEach(id => document.getElementById(id)?.style.setProperty('display', 'none', 'important'));
      // Wie im Netzbetrieb: Aufträge und Meldungen gehen zusätzlich an das Kommunikationsmodul.
      liveSyncChannel.onmessage = e => {
        deliverSyncPacket(e.data);
        const m = e.data?.type === 'COMMUNICATION_REPORT_CREATED' && e.data.payload.communicationMessage;
        if (!uebungsleitung || !m) return;
        // Diesen Eintrag ergänzt sonst der Server.
        state.incidentLog.push({ type: 'communication_report', id: m.id, time: new Date().toLocaleTimeString('de-DE'), text: m.text, actor: m.sender.participantName, sourceRole: m.sender.roleLabel, recipient: m.recipient.participantName, recipientRole: m.recipient.roleLabel });
        renderIncidentLog();
      };
      if (uebungsleitung) { ansicht(); lage(); } else {
        const besetzung = Object.entries(ROLLEN).map(([name, r]) => ({ ...r, senderId: kennung(name), participantId: kennung(name) }));
        besetze(besetzung); rollenKanal.postMessage(besetzung);
        broadcastLiveSync('STUDENT_HELLO', {}); mitspieler(); ansicht();
      }
      setTimeout(() => { ansicht(); parent !== window && parent.postMessage({ demo: 'bereit', fenster: uebungsleitung ? 'leitung' : 'teilnehmer' }, location.origin); }, 700);
    }, 100);
  });
})();
