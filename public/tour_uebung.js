// Einweisung zum Mitmachen: index.html?einweisung=1 (Übungsleitung) bzw. &role=student (Teilnehmende), Aufruf von der Startseite.
// Wird vor der Anwendung geladen und trennt das Fenster vollständig ab: keine Verbindung zum Server oder zu anderen Fenstern,
// eigener Speicher, eigene Einheiten, jedes Speichern gesperrt. Lesend kommen nur Fahrzeugtypen und Zeichen vom Server.
// Aufgaben und Gegenspieler stehen hier, Rahmen und Karte in tour.js.
(function () {
    'use strict';
    const params = new URLSearchParams(location.search);
    if (!params.has('einweisung')) return;
    // Ein mitgegebener Übungscode darf nie zu einer Verbindung führen.
    if (params.has('sync') || params.has('session')) { ['sync', 'session'].forEach(key => params.delete(key)); location.replace(`${location.pathname}?${params}`); return; }
    const student = params.get('role') === 'student', byId = id => document.getElementById(id);

    // ---- Abtrennen ----
    const memory = () => { const map = new Map(); return { getItem: key => map.get(String(key)) ?? null, setItem: (key, value) => { map.set(String(key), String(value)); }, removeItem: key => { map.delete(String(key)); }, clear: () => map.clear(), key: index => [...map.keys()][index] ?? null, get length() { return map.size; } }; };
    ['localStorage', 'sessionStorage'].forEach(name => Object.defineProperty(window, name, { value: memory(), configurable: true }));
    let sent = () => {}; // bekommt jedes Paket, das dieses Fenster verschicken würde
    window.BroadcastChannel = class { postMessage(packet) { sent(packet); } close() {} addEventListener() {} };
    window.WebSocket = class { constructor() { throw new Error('Die Einweisung verbindet sich nicht mit dem Server.'); } };

    const VEHICLES = { hlf: ['1/44-1', ['hlf10', 'hlf20', 'tlf'], 8, 4], dlk: ['1/33-1', ['dlk'], 2, 2], tlf: ['1/23-1', ['tlf1625', 'tlf'], 2, 2], elw: ['1/11-1', ['elw1', 'kdow'], 1, 0] };
    const answer = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
    const realFetch = window.fetch.bind(window);
    async function organization() {
        // Fehlt ein Fahrzeugtyp, weil er in der Verwaltung gelöscht wurde, tut es der nächste.
        const types = ((await (await realFetch('/api/vehicle-types')).json()).vehicleTypes || []).map(type => type.id);
        const vehicles = Object.entries(VEHICLES).map(([key, [callSign, wanted, crew, pa]]) => ({ id: `ein_${key}`, symbolId: wanted.find(id => types.includes(id)) || types[0], callSign, leaderEnabled: false, defaultStrength: { leaders: 1, crew, pa } }));
        return { formatVersion: 3, incidentCommand: { enabled: true, leaderEnabled: true, vehicleId: 'ein_elw' }, vehicles, units: [{ id: 'ein_zug', name: 'Löschzug Musterstadt', type: 'Löschzug', vehicleIds: ['ein_hlf', 'ein_dlk', 'ein_tlf'], leaderEnabled: true }] };
    }
    window.fetch = async (input, options = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href), read = !options.method || options.method === 'GET';
        if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return realFetch(input, options);
        if (!read) return url.pathname === '/api/debriefings' ? answer({ id: 'einweisung', ok: true }) : answer({ error: 'In der Einweisung wird nichts gespeichert.' }, 403);
        if (['/api/vehicle-types', '/api/tactical-symbol-types'].includes(url.pathname)) return realFetch(input, options);
        if (url.pathname === '/api/organization') return answer({ organization: await organization() });
        return answer(url.pathname === '/api/images' ? { formatVersion: 1, images: [] } : []);
    };

    // ---- Lage ----
    const PLACE = { lat: 51.314535, lng: 9.49070 }, ADDRESS = 'Gartenstraße 12, Musterstadt', NOTES = 'Rauch aus dem 1. Obergeschoss, eine Person wird vermisst.';
    const token = (uid, symbolId, lat, lng, label, more) => ({ uid, symbolId, lat, lng, label, note: '', rotation: 0, scale: 1, hidden: false, revealMode: 'manual', ownerRole: 'trainer', ownerName: 'Übungsleitung', ...more });
    const vehicle = (key, lat, lng, more) => { const v = planOrganization.getOrganization().vehicles.find(item => item.id === `ein_${key}`); return token(`ein_${key}`, v.symbolId, lat, lng, v.callSign, { rotation: 45, vehicleId: v.id, ...more }); };
    const fire = () => token('ein_brand', 'vollbrand', 51.314602, 9.490722, 'Brandwohnung 1. OG'), person = () => token('ein_person', 'vermisst', 51.314690, 9.490900, '1 Person vermisst', { hidden: true });
    const setView = () => { state.map.invalidateSize(); state.map.setView([PLACE.lat, PLACE.lng], 20, { animate: false }); };
    const redraw = () => { renderAllTokens(); redrawCanvas(); updateDispatchHudBanner(); updateInspectorPanel(); };
    const uid = () => `ein_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // ---- Gegenspieler ----
    const ME = 'Alex Vogt', LEADER = { username: 'Kim Berger', role: 'incident_commander', targetId: null };
    const receive = (id, name, type, payload) => deliverSyncPacket({ senderId: id, senderRole: 'student', senderName: name, messageId: uid(), type, payload: JSON.parse(JSON.stringify(payload)), ts: Date.now() });
    const roleLabel = id => planOrganization.getRoleLabel(planOrganization.getAssignment(id));

    // ---- Aufgaben ----
    // Seit Beginn der Aufgabe verschickte Pakete, daran erkennt die Einweisung, was jemand getan hat
    let packets = [];
    const did = (type, test = () => true) => packets.some(packet => packet.type === type && test(packet.payload || {}));
    const open = id => { const el = byId(id); return !!el && !el.classList.contains('hidden') && el.getClientRects().length > 0; };
    const tour = () => window.planTour, press = () => tour().touch() ? 'Tippen' : 'Klicken';
    // Knopf der großen Ansicht oder der Leiste auf Smartphone und Tablet, notfalls über „Mehr“
    function button(key, title, ...big) {
        const { first, nav, compact } = tour();
        if (!compact()) return first(...big);
        if (open('phone-sheet')) return [...document.querySelectorAll('#phone-sheet .phone-row')].find(row => row.querySelector('b')?.textContent === title) || null;
        return first(nav(key), nav('more'));
    }
    const onMap = id => tour().first(`#tokens-layer [data-uid="${id}"]`);
    const board = () => { if (document.body.dataset.mobileView !== 'board') setMobileView('board'); };
    let view = null, waiting = 0, count = 0, known = new Set();
    const mapKey = () => { const c = state.map.getCenter(), p = state.map.project(c, state.map.getZoom()); return { zoom: state.map.getZoom(), x: p.x, y: p.y }; };
    const remember = () => { known = new Set([...state.tokens.map(item => item.uid), ...state.drawings.map(item => item.id)]); };
    const symbols = () => state.pendingSymbolPlacement ? null : document.body.dataset.mobileView === 'symbols' || !tour().touch() ? tour().first('#symbols-grid > div', '#symbols-grid', '#btn-panel-left') : button('symbols', 'Zeichen aufstellen');
    const symbolText = what => state.pendingSymbolPlacement ? `Und jetzt auf die markierte Stelle ${tour().touch() ? 'tippen' : 'klicken'}.` : tour().touch() ? `Tippen Sie auf ${tour().first(tour().nav('symbols')) ? '„Zeichen“' : '„Mehr“ und „Zeichen aufstellen“'} und wählen Sie ${what}.` : `Ziehen Sie ${what} aus der linken Leiste an die markierte Stelle.`;
    const filled = id => !!byId(id)?.value.trim();
    const formText = field => filled(field) ? `Der Text ist ein Vorschlag, Sie können ihn ändern. Dann „${byId(field).closest('.fixed.inset-0').querySelector('button:not([type="button"])').textContent.trim()}“.` : 'Schreiben Sie einen kurzen Text in das Feld.';
    // ---- Markierte Stellen: places zeigt die Karte zu Beginn der Aufgabe, mark setzt „Hierhin“ auf den ersten Ort ----
    const STREET = [51.314418, 9.490642], BEHIND = [51.31465, 9.49083], BESIDE = [51.3146, 9.49088], HYDRANT = [51.314341, 9.490793], ENGINE = [51.314507, 9.490573];
    const spot = () => tour().spot(), near = (item, place) => !!item && state.map.distance([item.lat, item.lng], place) < 9;
    // Ein aufgestelltes Zeichen, das noch nicht an der markierten Stelle steht
    const astray = place => state.tokens.filter(item => !known.has(item.uid) && !/^ein_/.test(item.uid)).find(item => !near(item, place));
    const placed = place => state.tokens.some(item => !known.has(item.uid) && !/^ein_/.test(item.uid) && near(item, place));
    const placeTarget = place => state.pendingSymbolPlacement || state.activeDraggingUid ? spot() : astray(place) && onMap(astray(place).uid) || symbols();
    const placeText = (place, what) => !state.pendingSymbolPlacement && astray(place) ? `Fast. ${tour().touch() ? 'Ziehen Sie das Zeichen mit dem Finger' : 'Ziehen Sie das Zeichen'} noch an die markierte Stelle.` : symbolText(what);

    let completed = false; // auch wenn der Auftrag schon vor seiner Aufgabe erledigt gemeldet wird
    const STUDENT = [
        { title: 'Willkommen zur Einweisung', button: 'Los geht’s', text: () => ['Sie sind Einheitsführer des Löschzugs Musterstadt. In acht kurzen Aufgaben probieren Sie alles aus, was Sie in einer Übung brauchen.', 'Die Lage ist erfunden. Sie können nichts kaputt machen, und nichts wird gespeichert.'] },
        { title: 'Alarm', success: 'Der Alarm ist bestätigt, die Übungsleitung sieht das. Stichwort und Einsatzort stehen jetzt oben.', begin: alarm, skip: () => byId('btn-confirm-student-alarm').click(), target: () => open('student-alarm-modal') && byId('btn-confirm-student-alarm'), text: 'So kommt ein Einsatz bei Ihnen an. Lesen Sie die Meldung und bestätigen Sie den Alarm.', done: () => did('STUDENT_ALARM_ACK') },
        { title: 'Karte bewegen', success: 'So sehen Sie sich an der Einsatzstelle um. Die Karte der anderen bewegt sich dabei nicht mit.', begin: () => { view = null; setTimeout(() => { view = mapKey(); }, 1200); }, text: () => tour().touch() ? 'Verschieben Sie die Karte mit einem Finger. Mit zwei Fingern vergrößern Sie sie.' : 'Verschieben Sie die Karte mit gedrückter Maustaste. Mit dem Mausrad vergrößern Sie sie.', done: () => { if (!view) return false; const now = mapKey(); return now.zoom !== view.zoom || Math.hypot(now.x - view.x, now.y - view.y) > 40; } },
        { title: 'Status setzen', success: 'Der neue Status steht jetzt bei allen im Einsatzprotokoll.', target: () => open('student-vehicle-status-modal') ? [...byId('vehicle-status-options').children].find(el => /^\D*4/.test(el.textContent) && !/border-emerald-400|ring/.test(el.className)) || byId('btn-send-vehicle-status') : button('status', 'Status', '#btn-student-vehicle-status'), text: () => open('student-vehicle-status-modal') ? 'Wählen Sie „Status 4“ für „Einsatzstelle an“ und dann „Status senden“.' : `Ihr Löschzug ist angekommen. ${press()} Sie auf „Status${tour().compact() ? '' : ' setzen'}“.`, done: () => did('VEHICLE_STATUS_CHANGED') },
        { title: 'Fahrzeug bewegen', success: 'Alle anderen sehen das Fahrzeug jetzt an der neuen Stelle.', begin: board, places: [STREET, ENGINE], mark: true, target: () => state.activeDraggingUid ? spot() : onMap('ein_hlf') || spot(), free: [() => onMap('ein_hlf'), spot], text: () => `Ziehen Sie das Fahrzeug ${VEHICLES.hlf[0]} an die markierte Stelle.${tour().touch() ? ' Finger auf das Fahrzeug legen und ziehen.' : ''}`, done: () => !state.activeDraggingUid && near(state.tokens.find(item => item.uid === 'ein_hlf'), STREET) },
        { title: 'Auftrag annehmen', success: () => `${LEADER.username} weiß jetzt, dass Sie den Auftrag übernommen haben. Er steht auf der Karte, bis Sie ihn erledigt melden.`, begin: () => { waiting = setTimeout(order, 900); }, skip: () => { clearTimeout(waiting); if (!open('assignment-receive-modal')) order(); byId('assignment-popup-confirm').click(); }, target: () => open('assignment-receive-modal') && byId('assignment-popup-confirm'), text: () => `${LEADER.username} leitet den Einsatz und schickt Ihnen einen Auftrag. Lesen und bestätigen Sie ihn.`, done: () => did('ASSIGNMENT_ACK') },
        { title: 'Trupp aufstellen', success: 'Das Zeichen steht und ist für alle zu sehen.', begin: remember, places: [BEHIND], mark: true, target: () => placeTarget(BEHIND), free: [spot], text: () => ['Der Auftrag lautet, hinter dem Haus zu erkunden.', placeText(BEHIND, 'einen Trupp')], done: () => !state.activeDraggingUid && placed(BEHIND) },
        { title: 'Meldung abgeben', success: () => `Ihre Meldung ist bei ${LEADER.username} und steht im Einsatzprotokoll.`, begin: () => { board(); setTimeout(find, 600); }, target: () => open('communication-report-modal') ? tour().form('communication-report-modal', 'communication-report-text', 'Person hinter dem Haus gefunden, Rettung läuft.') : button('report', 'Meldung abgeben', '#btn-communication-report'), text: () => open('communication-report-modal') ? formText('communication-report-text') : [`Ihr Trupp hat die vermisste Person gefunden. Melden Sie das an ${LEADER.username}.`, `${press()} Sie auf „${tour().compact() ? 'Melden' : 'Meldung abgeben'}“.`], done: () => did('COMMUNICATION_REPORT_CREATED') },
        { title: 'Auftrag erledigt', success: () => `${LEADER.username} erfährt, dass Ihr Auftrag erledigt ist. Sie sind bereit für den nächsten.`, begin: board, target: () => open('assignment-complete-modal') ? tour().form('assignment-complete-modal', 'assignment-complete-text', 'Rückseite erkundet, vermisste Person gefunden.') : tour().compact() ? tour().first('#phone-stack [data-act="order-done"]') : byId('assignment-current-complete'), text: () => open('assignment-complete-modal') ? formText('assignment-complete-text') : 'Ihr laufender Auftrag steht auf der Karte. Melden Sie ihn als erledigt.', done: () => completed },
        { title: 'Das war’s', corner: true, text: () => ['Sie kennen jetzt die wichtigsten Handgriffe. In der Übung treten Sie auf der Startseite mit Ihrem Namen und dem Übungscode bei.', 'Unter „Hilfe“ finden Sie dort auch einen kurzen Rundgang. Hier dürfen Sie gern noch weiterprobieren.'] }
    ];
    const missing = () => !filled('nm-alarm-level') ? 'nm-alarm-level' : !filled('nm-keyword') ? 'nm-keyword' : !(state.missionDraft.vehicleIds || []).length ? 'nm-units-grid' : '';
    const TRAINER = [
        { title: 'Willkommen zur Einweisung', button: 'Los geht’s', text: ['Sie leiten jetzt eine kleine Übung: alarmieren, Lage aufbauen, etwas aufdecken und auswerten. Das dauert etwa fünf Minuten.', 'Die Lage ist erfunden. Laufende Übungen bleiben unberührt, und nichts wird gespeichert.'] },
        { title: 'Einsatz vorbereiten', begin: () => { count = 0; }, target: () => button('mission', 'Neuer Einsatz', '#btn-new-mission'), text: () => `${press()} Sie auf „Neuer Einsatz“.`, keep: true, skip: () => byId('btn-new-mission').click(), done: () => open('new-mission-modal') },
        { title: 'Alarmieren', success: 'Der Alarm ist draußen. Alle Teilnehmenden sehen jetzt Stichwort, Ort und Einsatzmeldung, und die Einsatzzeit läuft.', begin: prepareMission, skip: finishMission, target: () => !open('new-mission-modal') ? button('mission', 'Neuer Einsatz', '#btn-new-mission') : missing() ? byId(missing()) : tour().first('#btn-nm-review-alarm', '#btn-nm-page2-next', '#btn-nm-next'), text: () => !open('new-mission-modal') ? 'Öffnen Sie „Neuer Einsatz“ wieder.' : { 'nm-keyword': 'Geben Sie ein Stichwort ein, zum Beispiel „Wohnungsbrand“.', 'nm-alarm-level': 'Stichwort, Ort und Einsatzmeldung sind ein Vorschlag, Sie können sie ändern. Wählen Sie noch die Alarmstufe, zum Beispiel B3.', 'nm-units-grid': 'Wählen Sie, wer alarmiert wird: Haken Sie den Löschzug an.' }[missing()] || (tour().first('#btn-nm-review-alarm') ? 'Alles auf einen Blick. Mit „Einsatz alarmieren“ geht der Alarm hinaus.' : tour().first('#btn-nm-page2-next') ? 'Hier könnten Sie die Lage mit Zeichen vorbereiten, auch verdeckt. Für heute genügt „Weiter“.' : 'Alles eingetragen. Weiter geht es unten rechts mit „Weiter: Lage verfeinern“.'), done: () => did('ALARM_RECEIVED') },
        { title: 'Zeichen aufstellen', success: 'Das Zeichen steht und ist für alle zu sehen.', begin: () => setTimeout(buildUp, 900), places: [BESIDE], mark: true, target: () => placeTarget(BESIDE), free: [spot], text: () => ['Die Fahrzeuge sind eingetroffen, die Teilnehmenden haben sie aufgestellt.', placeText(BESIDE, 'ein Zeichen')], done: () => known.size > 0 && !state.activeDraggingUid && placed(BESIDE) },
        { title: 'Schlauchleitung zeichnen', success: 'Die Leitung liegt. An der Linie steht, wie lang sie ist und wie viele Schläuche sie braucht.', begin: () => { board(); remember(); }, places: [ENGINE, HYDRANT], mark: true, free: [() => state.activeTool === 'hose_b' && onMap('ein_hydrant'), () => state.activeTool === 'hose_b' && spot()], target: () => state.activeTool === 'hose_b' ? onMap('ein_hydrant') : tour().first('#drawing-toolbar [data-tool="hose_b"]') || button('draw', 'Zeichnen und messen'), text: () => state.activeTool === 'hose_b' ? `${tour().touch() ? 'Ziehen Sie mit dem Finger' : 'Ziehen Sie mit gedrückter Maustaste'} vom Hydranten zur markierten Stelle am Fahrzeug ${VEHICLES.hlf[0]}. An beiden Enden rastet die Leitung ein.` : tour().touch() && !document.body.classList.contains('phone-draw') ? 'Tippen Sie auf „Zeichnen“ und dann auf „B-Leitung“.' : 'Wählen Sie „B-Leitung“.', done: () => state.drawings.some(item => !known.has(item.id) && /^hose/.test(item.type)) },
        { title: 'Rückgängig', success: 'Ihr letzter Schritt ist zurückgenommen, bei allen anderen auch.', begin: () => { count = state.tokens.length + state.drawings.length; }, target: () => tour().first('#btn-undo-draw', '#phone-stack [data-act="undo"]'), text: 'Vertan? Der gebogene Pfeil nimmt Ihren letzten Schritt zurück. Probieren Sie es aus.', done: () => state.tokens.length + state.drawings.length < count },
        { title: 'Verdecktes aufdecken', success: 'Die vermisste Person ist jetzt auch für die Teilnehmenden zu sehen.', begin: () => { setActiveTool('select'); if (document.body.classList.contains('phone-draw')) document.querySelector('#phone-stack [data-act="draw-done"]')?.click(); board(); }, target: () => state.selectedTokenId === 'ein_person' ? tour().first('#btn-reveal-token-now', '#phone-stack [data-act="properties"]') || onMap('ein_person') : onMap('ein_person'), text: () => state.selectedTokenId === 'ein_person' ? open('btn-reveal-token-now') ? 'Decken Sie die Person jetzt auf. Dann sehen sie auch die Teilnehmenden.' : 'Öffnen Sie „Eigenschaften“.' : `Hinter dem Haus wartet eine vermisste Person. Teilnehmende sehen sie noch nicht. ${press()} Sie darauf.`, done: () => state.tokens.some(item => item.uid === 'ein_person' && !item.hidden) },
        { title: 'Meldung lesen', begin: () => { board(); setTimeout(report, 500); }, target: () => tour().first('#incident-log-list') || button('log', 'Lage & Protokoll', '#btn-panel-right'), text: () => [`${ME} hat etwas gemeldet. Alle Meldungen, Aufträge und Statuswechsel landen im Einsatzprotokoll.`, tour().compact() && 'Der pulsierende Punkt an „Lage“ zeigt Ungelesenes.'] },
        { title: 'Einsatz beenden', begin: board, target: () => open('end-exercise-choice-modal') ? byId('end-choice-debrief') : button('more', 'Einsatz beenden', '#btn-end-mission', '#btn-panel-right'), text: () => open('end-exercise-choice-modal') ? 'Wählen Sie „Debriefing starten“.' : tour().compact() ? `Zum Schluss werten Sie die Übung aus. ${press()} Sie auf „Mehr“ und „Einsatz beenden“.` : 'Zum Schluss werten Sie die Übung aus. Klicken Sie auf „Einsatz beenden“.', keep: true, done: () => open('debrief-modal') },
        { title: 'Das war’s', corner: true, text: ['Im Debriefing spielen Sie den Verlauf noch einmal ab und besprechen ihn auf der Karte.', 'Für eine echte Übung wählen Sie auf der Startseite „Netzwerkübung starten“ und geben den Übungscode weiter. Unter „Hilfe“ finden Sie dort auch einen kurzen Rundgang.'] }
    ];

    function alarm() {
        state.dispatch = canonicalDispatch({ keyword: 'B3 – Wohnungsbrand', address: ADDRESS, datetime: getCurrentLocalDateTimeValue(), units: {}, unitIds: ['ein_zug'], vehicleIds: ['ein_hlf', 'ein_dlk', 'ein_tlf'], isRealAlarm: true });
        const own = { ownerRole: 'student', ownerName: ME };
        state.tokens = [fire(), token('ein_hydrant', 'uhydrant', 51.314341, 9.490793, 'DN 100'), vehicle('hlf', 51.314507, 9.490573, own), vehicle('dlk', 51.314607, 9.490425, own)];
        redraw();
        deliverSyncPacket({ senderId: 'ein_leitung', senderRole: 'trainer', senderName: 'Übungsleitung', messageId: uid(), type: 'ALARM_RECEIVED', ts: Date.now(), payload: { dispatch: JSON.parse(JSON.stringify(state.dispatch)), notes: NOTES, timerStartedAt: Date.now(), timerSpeed: 1, initialImages: [], camera: currentAlarmCameraSnapshot() } });
    }
    function order() {
        const me = WINDOW_INSTANCE_ID;
        receive('ein_kim', LEADER.username, 'ASSIGNMENT_CREATED', { id: uid(), text: 'Rückseite des Hauses mit einem Trupp erkunden, eine Person wird vermisst.', senderId: 'ein_kim', senderName: LEADER.username, senderRoleLabel: roleLabel('ein_kim'), recipientId: me, recipientName: ME, recipientRoleLabel: roleLabel(me), status: 'sent', requiresAck: true });
    }
    function find() { if (!state.tokens.some(item => item.uid === 'ein_person')) receive('ein_leitung', 'Übungsleitung', 'TOKEN_ADDED', { token: { ...person(), hidden: false } }); }
    // Vorbelegung, damit Ort und Karte ohne Adresssuche stimmen
    function prepareMission() {
        if (!open('new-mission-modal')) return;
        const draft = state.missionDraft;
        byId('nm-address').value = draft.address = draft.lastGeocodedAddress = ADDRESS;
        byId('nm-notes').value = draft.notes = NOTES;
        const keyword = byId('nm-keyword');
        if (!keyword.value) { keyword.value = 'Wohnungsbrand'; ['input', 'change'].forEach(type => keyword.dispatchEvent(new Event(type, { bubbles: true }))); }
        Object.assign(draft, PLACE, { zoom: 20 });
    }
    function finishMission() {
        if (!open('new-mission-modal')) { byId('btn-new-mission').click(); prepareMission(); }
        const level = byId('nm-alarm-level'), set = (field, value) => { field.value = value; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); };
        if (!filled('nm-keyword')) set(byId('nm-keyword'), 'Wohnungsbrand');
        if (!level.value) set(level, [...level.options].find(option => option.textContent.trim() === 'B3').value);
        if (missing()) document.querySelector('#nm-units-grid input[type=checkbox]').click();
        executeAlarmFromNewMissionModal();
    }
    // Lässt nach dem Überspringen keinen Dialog und kein angefangenes Zeichen stehen
    function tidy() {
        document.querySelectorAll('.fixed.inset-0').forEach(el => el.classList.add('hidden'));
        state.pendingSymbolPlacement = null; setActiveTool('select'); board();
    }
    function buildUp() {
        const own = { ownerRole: 'student', ownerName: ME };
        // Das Gefahrensymbol aus dem Einsatzdialog steht schon da
        if (!state.tokens.some(item => item.symbolId === 'vollbrand')) state.tokens.push(fire());
        state.tokens.push(person(), token('ein_hydrant', 'uhydrant', 51.314341, 9.490793, 'DN 100'), vehicle('hlf', 51.314507, 9.490573, own), vehicle('dlk', 51.314607, 9.490425, own));
        redraw(); setView(); remember();
    }
    function report() {
        state.incidentLog.push({ type: 'communication_report', id: uid(), time: new Date().toLocaleTimeString('de-DE'), text: 'Person hinter dem Haus gefunden, Rettung läuft.', actor: ME, sourceRole: 'Einheitsführer', recipient: LEADER.username, recipientRole: 'Einsatzleiter' });
        renderIncidentLog();
    }

    addEventListener('load', () => {
        const wait = setInterval(() => {
            if (typeof state === 'undefined' || !state.mapAvailable || !window.planTour || !window.planOrganization?.getOrganization?.()?.units?.length || !TACTICAL_SYMBOLS.some(item => item.category === 'vehicles')) return;
            clearInterval(wait);
            // Braucht weitere Geräte
            ['btn-open-student-window', 'btn-sync-student-camera'].forEach(id => byId(id)?.style.setProperty('display', 'none', 'important'));
            if (student) window.dispatchEvent(new CustomEvent('plan-role-message', { detail: { kind: 'ROLE_ASSIGNMENTS', assignments: [{ username: ME, role: 'unit_leader', targetId: 'ein_zug', senderId: WINDOW_INSTANCE_ID, participantId: WINDOW_INSTANCE_ID }, { ...LEADER, senderId: 'ein_kim', participantId: 'ein_kim' }] } }));
            setView();
            sent = packet => { packets.push(packet); if (packet.type === 'ASSIGNMENT_COMPLETED') completed = true, setTimeout(() => receive('ein_kim', LEADER.username, 'ASSIGNMENT_COMPLETION_ACK', { ...packet.payload, status: 'closed' }), 2500); };
            let aim = null; // worauf der Rahmen gerade zeigt
            const steps = (student ? STUDENT : TRAINER).map(step => ({ ...step, 
                begin: () => { packets = []; if (state.selectedTokenId) selectToken(null); tour().mark(step.mark ? step.places[0] : null); step.begin?.(); if (step.places) tour().show(step.places, setView); },
                target: () => { if (step.places && document.body.dataset.mobileView !== 'symbols' && !state.pendingSymbolPlacement) tour().keepInView(spot(), () => tour().show(step.places, setView)); return aim = typeof step.target === 'function' ? step.target() : step.target; },
                free: step.free && (() => tour().surround(() => aim, ...step.free)()),
                skip: () => { step.skip?.(); if (!step.keep) tidy(); } }));
            window.planTour.practice({ steps, again: () => location.reload(), home: () => { location.href = '/start.html'; } });
        }, 100);
    });
})();
