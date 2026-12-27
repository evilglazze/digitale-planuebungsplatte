/*
 * Klickhilfe der Demo: führt jede Rolle Aufgabe für Aufgabe durch die Lage. Rahmen und Karte kommen aus tour.js (planTour.practice).
 * Damit niemand stecken bleibt: Unerwartete Fenster, falsche Werkzeuge und Ansichten erklärt die Hilfe zuerst, Texte sind
 * vorgeschlagen, Ziele auf der Karte markiert, und „Überspringen“ erledigt die Aufgabe selbst.
 */
window.demoHilfe = ({ rolle, eigene, ansicht, auftakt, ruf }) => {
  const el = id => document.getElementById(id), leitung = rolle === 'leitung', { first, nav, phone, compact, touch } = planTour;
  const offen = id => { const d = el(id); return !!d && !d.classList.contains('hidden') && d.getClientRects().length > 0; };
  const habe = (art, anzahl = 1) => eigene.filter(a => a === art).length >= anzahl;
  const zeichen = uid => state.tokens.find(t => t.uid === uid), aufKarte = uid => first(`#tokens-layer [data-uid="${uid}"]`);
  const tippe = () => touch() ? 'Tippe' : 'Klicke', melde = (demo, mehr) => parent.postMessage({ demo, fenster: leitung ? 'leitung' : 'teilnehmer', ...mehr }, location.origin);
  // Knopf der großen Ansicht oder der Leiste auf Smartphone und Tablet, notfalls über „Mehr“
  const knopf = (schluessel, titel, ...gross) => {
    if (!compact()) return first(...gross);
    if (offen('phone-sheet')) return [...document.querySelectorAll('#phone-sheet .phone-row')].find(z => z.querySelector('b')?.textContent === titel) || null;
    return first(nav(schluessel), nav('more'));
  };
  const knopfText = (schluessel, titel, kurz = titel) => !compact() ? `Klicke auf „${titel}“.` : offen('phone-sheet') || !first(nav(schluessel)) ? `${offen('phone-sheet') ? '' : `${tippe()} auf „Mehr“ und dann auf`}${offen('phone-sheet') ? `${tippe()} auf` : ''} „${titel}“.` : `${tippe()} auf „${kurz}“.`;

  // ---- Markierte Stelle auf der Karte ----
  document.head.insertAdjacentHTML('beforeend', `<style>
    body.phone-view.phone-wide:not(.tablet-view) #plan-practice .tour-card { width: min(21.5rem, 52vw); }
    .demo-ziel { pointer-events: none !important; }
    .demo-ziel i { position: absolute; inset: 0; border: 4px dashed #FBBF24; border-radius: 50%; background: rgba(251,191,36,.22); animation: demo-ziel 1.4s ease-in-out infinite alternate; }
    .demo-ziel b { position: absolute; left: 50%; top: 100%; transform: translate(-50%, 4px); padding: 2px 8px; border-radius: 6px; background: #FBBF24; color: #0F172A; font: 800 13px/1.3 Barlow, sans-serif; white-space: nowrap; }
    @keyframes demo-ziel { from { transform: scale(.86); } to { transform: scale(1.06); } }
    @media (prefers-reduced-motion: reduce) { .demo-ziel i { animation: none; } }
  </style>`);
  let marke = null;
  const markiere = ort => { marke?.remove(); marke = ort && L.marker(ort, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'demo-ziel', html: '<i></i><b>Hierhin</b>', iconSize: [68, 68] }) }).addTo(state.map); };
  const ziel = () => first('.demo-ziel');
  let stelle = null; // worauf der Rahmen gerade zeigt
  const umfasse = (...stellen) => () => { const r = [() => stelle, ...stellen].map(s => s()?.getBoundingClientRect()).filter(Boolean); return r.length ? { top: Math.min(...r.map(x => x.top)), bottom: Math.max(...r.map(x => x.bottom)), left: Math.min(...r.map(x => x.left)), right: Math.max(...r.map(x => x.right)) } : undefined; };

  // Auf dem Smartphone ist wenig frei: die Orte der Aufgabe zwischen Karte der Hilfe und unterer Leiste zeigen.
  let anlauf = 0;
  const zeige = orte => {
    clearTimeout(anlauf);
    if (!phone() || !orte) return ansicht();
    const los = () => {
      state.map.invalidateSize();
      const rahmen = el('map').getBoundingClientRect(), karte = document.querySelector('#plan-practice .tour-card'), stapel = el('phone-stack')?.getBoundingClientRect();
      // Quer steht die Karte der Hilfe links, die Orte rücken nach rechts.
      const quer = document.body.classList.contains('phone-wide'), links = quer ? (karte?.offsetWidth || 320) + 16 : rahmen.left;
      const oben = quer ? rahmen.top + 28 : Math.max(8 + (karte?.offsetHeight || 150), rahmen.top), unten = stapel?.height ? Math.min(stapel.top, rahmen.bottom) : rahmen.bottom;
      const grenzen = L.latLngBounds(orte), mitte = grenzen.getCenter();
      state.map.setView(mitte, orte.length > 1 ? 19 : 20, { animate: false });
      state.map.panBy([(rahmen.left - links) / 2, (rahmen.top + rahmen.bottom) / 2 - (oben + unten) / 2], { animate: false });
    };
    los(); anlauf = setTimeout(los, 350);
  };

  // ---- Vorgeschlagene Texte ----
  // Einmal je Öffnen eintragen, danach gehört das Feld dem Besucher.
  let gefuellt = '';
  const vorschlag = (fenster, feld, text) => { if (!offen(fenster)) gefuellt = ''; else if (gefuellt !== fenster) { gefuellt = fenster; if (!el(feld).value) { el(feld).value = text; el(feld).dispatchEvent(new Event('input', { bubbles: true })); } } };
  const formular = (fenster, feld, text) => { vorschlag(fenster, feld, text); return el(feld).value.trim() ? el(fenster).querySelector('button:not([type="button"])') : el(feld); };
  const formularText = (feld, was) => el(feld).value.trim() ? `Der Text ist ein Vorschlag, du kannst ihn ändern. Dann „${was}“.` : 'Schreib einen kurzen Text in das Feld.';

  // ---- Aufgaben, die mehrere Rollen haben ----
  const TRUPP = [51.31465, 9.49083], STRASSE = [51.314418, 9.490642], HAUS = [51.314555, 9.490700];
  const setze = (uid, ort) => { const t = zeichen(uid); if (!t) return; [t.lat, t.lng] = ort; renderAllTokens(); broadcastLiveSync('TOKEN_MOVED', { uid, lat: t.lat, lng: t.lng, final: true }); };
  const popup = () => offen('assignment-receive-modal') ? el('assignment-popup-confirm') : null;
  const annehmen = (von, anzahl, mehr) => ({
    title: anzahl > 1 ? 'Nächster Auftrag' : 'Auftrag annehmen', dialoge: ['assignment-receive-modal'], ...mehr, target: popup,
    text: () => popup() ? 'Lies den Auftrag und bestätige ihn.' : `Gleich kommt ein Auftrag von ${von}.`,
    skip: () => popup()?.click(), done: () => habe('ASSIGNMENT_ACK', anzahl), success: `${von.split(',')[0]} sieht, dass du den Auftrag übernommen hast. Er steht jetzt auf der Karte, bis du ihn erledigt meldest.`
  });
  const erkunden = einleitung => ({
    title: 'Hinter dem Haus erkunden', karte: true, orte: [TRUPP, [51.314525, 9.490705]], begin: () => markiere(TRUPP), target: () => state.activeDraggingUid ? ziel() : aufKarte('demo_trupp') || ziel(), free: umfasse(() => aufKarte('demo_trupp'), ziel),
    text: () => [einleitung, zeichen('demo_trupp')?.lat > 51.3146 ? 'Noch ein Stück näher an die markierte Stelle.' : `Zieh den Angriffstrupp ${touch() ? 'mit dem Finger' : 'mit gedrückter Maustaste'} hinter das Haus an die markierte Stelle.`],
    skip: () => setze('demo_trupp', TRUPP), done: () => state.tokens.some(t => t.uid === 'demo_person' && !t.hidden), success: 'Der Angriffstrupp hat die vermisste Person entdeckt. Sie steht jetzt bei allen auf der Karte.'
  });
  const beauftragen = (wer, titel, einleitung, text) => ({
    title: titel, dialoge: ['assignment-compose-modal'], target: () => offen('assignment-compose-modal') ? formular('assignment-compose-modal', 'assignment-text', text) : knopf('order', 'Auftrag', '#btn-assignment-create'),
    text: () => offen('assignment-compose-modal') ? formularText('assignment-text', 'Auftrag senden') : [einleitung, knopfText('order', compact() ? 'Auftrag' : 'Auftrag erteilen')],
    skip: () => { if (!offen('assignment-compose-modal')) el('btn-assignment-create').click(); formular('assignment-compose-modal', 'assignment-text', text).click(); }, done: () => habe('ASSIGNMENT_CREATED'), success: `Dein Auftrag ist bei ${wer} angekommen.`
  });
  const rueckmeldung = wer => ({
    title: 'Rückmeldung abwarten', dialoge: ['assignment-receive-modal'], target: popup, text: () => popup() ? 'Der Auftrag ist erledigt. Lies die Meldung und bestätige sie.' : `${wer} bestätigt deinen Auftrag und führt ihn aus. Sieh auf der Karte zu, das dauert nur ein paar Sekunden.`,
    skip: () => popup()?.click(), done: () => habe('ASSIGNMENT_COMPLETION_ACK'), success: `${wer} hat deinen Auftrag ausgeführt. Das Ergebnis siehst du auf der Karte.`
  });
  const meldung = (an, text) => ({
    title: 'Meldung abgeben', dialoge: ['communication-report-modal'], target: () => offen('communication-report-modal') ? formular('communication-report-modal', 'communication-report-text', text) : knopf('report', 'Meldung abgeben', '#btn-communication-report'),
    text: () => offen('communication-report-modal') ? formularText('communication-report-text', 'Meldung senden') : [`Sag ${an}, was ihr gefunden habt.`, knopfText('report', 'Meldung abgeben', 'Melden')],
    skip: () => { if (!offen('communication-report-modal')) el('btn-communication-report').click(); formular('communication-report-modal', 'communication-report-text', text).click(); }, done: () => habe('COMMUNICATION_REPORT_CREATED'), success: `${an} hat deine Meldung bekommen. Sie steht auch im Einsatzprotokoll.`
  });
  const erledigt = text => ({
    title: 'Erledigt melden', dialoge: ['assignment-complete-modal'], target: () => offen('assignment-complete-modal') ? formular('assignment-complete-modal', 'assignment-complete-text', text) : compact() ? first('#phone-stack [data-act="order-done"]') : el('assignment-current-complete'),
    text: () => offen('assignment-complete-modal') ? formularText('assignment-complete-text', 'Erledigtmeldung senden') : `Dein laufender Auftrag steht auf der Karte. ${tippe()} auf „${compact() ? 'Erledigt' : 'Erledigt melden'}“.`,
    skip: () => { if (!offen('assignment-complete-modal')) el('assignment-current-complete').click(); formular('assignment-complete-modal', 'assignment-complete-text', text).click(); }, done: () => habe('ASSIGNMENT_COMPLETED'), success: 'Der Auftrag ist abgeschlossen und verschwindet von der Karte.'
  });
  const aufstellen = (name, id, text) => {
    const steht = () => state.tokens.some(t => t.vehicleId === id), taste = () => [...document.querySelectorAll(compact() ? '#phone-forces button' : '#hud-alarmed-units-bar button')].find(k => k.textContent.includes(name) && !k.disabled) || null;
    return {
      title: `${name} aufstellen`, karte: true, platziert: true, orte: [STRASSE], begin: () => markiere(STRASSE), target: () => state.pendingSymbolPlacement ? ziel() : taste(), free: umfasse(ziel),
      text: () => state.pendingSymbolPlacement ? `Und jetzt auf die markierte Stelle ${touch() ? 'tippen' : 'klicken'}.` : [text, `${tippe()} auf „${name}“.`],
      skip: () => { taste()?.click(); const p = state.pendingSymbolPlacement; if (!p) return; cancelSymbolPlacement(false); addTokenToBoard(p.symbolId, 0, 0, { ...p.customProps, lat: STRASSE[0], lng: STRASSE[1] }); updateDispatchHudBanner(); }, done: steht, success: `${name} steht an der Einsatzstelle. Alle sehen das Fahrzeug jetzt auf der Karte.`
    };
  };
  const schluss = text => ({ title: 'Geschafft!', corner: true, text: [text, 'Sieh dir jetzt die Übungsleitung an: Dort laufen deine Meldungen und Aufträge zusammen.'] });

  // ---- Einsatzleiter ----
  const gelesen = { offen: false, fertig: false }, elModal = 'communication-report-receive-modal';
  const EINSATZLEITER = () => [
    { title: 'Willkommen, Kim Berger', button: 'Los geht’s', text: ['Du leitest einen Wohnungsbrand, eine Person wird vermisst. Sechs kurze Aufgaben führen dich durch den Einsatz.', 'Der gelbe Rahmen zeigt immer, wo es weitergeht.'] },
    { title: 'Meldung lesen', success: 'Du weißt jetzt, wie es steht. Die Meldung kannst du im Einsatzprotokoll jederzeit nachlesen.', begin: auftakt, dialoge: [elModal], target: () => offen(elModal) && el('communication-report-receive-close'), text: () => offen(elModal) ? 'Alex Vogt meldet sich vom Löschzug. Lies die Meldung und schließe sie.' : 'Gleich meldet sich der Löschzug.', skip: () => el('communication-report-receive-close')?.click(), done: () => { if (offen(elModal)) gelesen.offen = true; else if (gelesen.offen) gelesen.fertig = true; return gelesen.fertig; } },
    beauftragen('Alex Vogt', 'Auftrag erteilen', 'Der Angriffstrupp wartet auf dich. Schick ihn auf die Suche nach der vermissten Person.', 'Mit dem Angriffstrupp hinter dem Haus nach der vermissten Person suchen.'),
    rueckmeldung('Alex Vogt'),
    aufstellen('1-10-1', ruf.kdowId, 'Dein Kommandowagen fehlt noch auf der Karte.'),
    { title: 'Lagemeldung geben', success: 'Die Lagemeldung ist abgesetzt und steht im Einsatzprotokoll.', dialoge: ['student-status-report-modal'], target: () => { vorschlag('student-status-report-modal', 'student-status-report-text', 'Person gefunden, Rettung läuft. Brand im Obergeschoss, ein Rohr im Einsatz.'); return offen('student-status-report-modal') ? el('student-status-report-text').value.trim() ? el('btn-confirm-status-report') : el('student-status-report-text') : knopf('report', 'Neue Lagemeldung', '#btn-student-status-report'); }, text: () => offen('student-status-report-modal') ? formularText('student-status-report-text', el('btn-confirm-status-report').textContent.trim()) : ['Die Leitstelle will wissen, wie es steht.', knopfText('report', 'Neue Lagemeldung', 'Melden')], skip() { if (!offen('student-status-report-modal')) el('btn-student-status-report').click(); this.target(); el('btn-confirm-status-report').click(); }, done: () => habe('STATUS_REPORT_ADDED') },
    { title: 'Kräfte nachfordern', success: 'Der Nachalarm läuft. Wie lange die Verstärkung noch braucht, steht auf der Karte.', dialoge: ['student-realarm-modal'], target: () => offen('student-realarm-modal') ? el('student-realarm-grid').querySelector('input:checked') ? el('btn-confirm-realarm') : el('student-realarm-grid').querySelector('input:not(:disabled)')?.closest('label') : knopf('reinforcement', 'Nachalarm', '#btn-student-realarm'), text: () => offen('student-realarm-modal') ? el('student-realarm-grid').querySelector('input:checked') ? `Jetzt „${el('btn-confirm-realarm').textContent.trim()}“.` : 'Hake eine Einheit an, die dich unterstützen soll.' : ['Du willst Reserven an der Einsatzstelle haben.', knopfText('reinforcement', 'Nachalarm')], skip() { if (!offen('student-realarm-modal')) el('btn-student-realarm').click(); if (!el('student-realarm-grid').querySelector('input:checked')) this.target().querySelector('input').click(); el('btn-confirm-realarm').click(); }, done: () => habe('REALARM_REQUESTED') },
    schluss('Du hast geführt, gemeldet und Kräfte nachgefordert. Die Verstärkung trifft nach einer Minute ein.')
  ];
  // ---- Einheitsführer ----
  const EINHEITSFUEHRER = () => [
    { title: 'Willkommen, Alex Vogt', button: 'Los geht’s', text: ['Du führst den Löschzug bei einem Wohnungsbrand, eine Person wird vermisst. Sieben kurze Aufgaben führen dich durch den Einsatz.', 'Der gelbe Rahmen zeigt immer, wo es weitergeht.'] },
    annehmen('Kim Berger, der Einsatzleitung', 1, { begin: auftakt }),
    erkunden('Der Auftrag lautet, die Rückseite zu erkunden.'),
    beauftragen('Robin Stein', 'Fahrzeug einsetzen', `Robin Stein führt ${ruf.tlf} und wartet auf dich.`, `${ruf.tlf} hinter 2-44-1 aufstellen.`),
    rueckmeldung('Robin Stein'),
    meldung('Kim Berger', 'Person hinter dem Haus gefunden, Rettung läuft.'),
    erledigt('Rückseite erkundet, 2-23-1 ist in Stellung.'),
    annehmen('Kim Berger', 2),
    schluss('Du hast deinen Löschzug geführt und beide Aufträge angenommen.')
  ];
  // ---- Fahrzeugführer ----
  const zeichnet = () => state.activeTool === 'hose_c', schlauch = () => state.drawings.some(d => d.type === 'hose_c');
  const FAHRZEUGFUEHRER = () => [
    { title: 'Willkommen, Robin Stein', button: 'Los geht’s', text: ['Du führst das Tanklöschfahrzeug bei einem Wohnungsbrand. Sieben kurze Aufgaben führen dich durch den Einsatz.', 'Der gelbe Rahmen zeigt immer, wo es weitergeht.'] },
    annehmen('Alex Vogt', 1, { begin: auftakt }),
    aufstellen(ruf.tlf, ruf.tlfId, 'Stell dein Fahrzeug auf die Straße.'),
    { title: 'Leitung legen', success: 'Die C-Leitung liegt. An der Linie steht, wie lang sie ist und wie viele Schläuche du brauchst.', karte: true, werkzeug: 'hose_c', orte: [STRASSE, HAUS], begin: () => markiere(HAUS), target: () => zeichnet() ? ziel() : first('#drawing-toolbar [data-tool="hose_c"]') || knopf('draw', 'Zeichnen und messen'), free: umfasse(ziel, () => { const t = state.tokens.find(x => x.vehicleId === ruf.tlfId); return t && aufKarte(t.uid); }),
      text: () => zeichnet() ? `Zieh ${touch() ? 'mit dem Finger' : 'mit gedrückter Maustaste'} von deinem Fahrzeug zur markierten Stelle am Haus.` : touch() && !document.body.classList.contains('phone-draw') ? knopfText('draw', 'Zeichnen und messen', 'Zeichnen') : 'Wähle „C-Leitung“.',
      skip: () => { const t = state.tokens.find(x => x.vehicleId === ruf.tlfId) || { lat: STRASSE[0], lng: STRASSE[1] }, d = { id: `demo_c_${Date.now()}`, type: 'hose_c', color: '#EF4444', startUid: t.uid || null, points: [{ lat: t.lat, lng: t.lng }, { lat: HAUS[0], lng: HAUS[1] }], ownerRole: 'student', ownerName: 'Robin Stein', ownerId: WINDOW_INSTANCE_ID }; state.drawings.push(d); redrawCanvas(); broadcastDrawingChange([d]); }, done: schlauch },
    erledigt(`${ruf.tlf} steht, C-Leitung liegt bis zum Haus.`),
    annehmen('Alex Vogt', 2),
    erkunden('Jetzt geht es auf die Rückseite.'),
    meldung('Alex Vogt', 'Person hinter dem Haus gefunden, Rettung läuft.'),
    schluss('Fahrzeug in Stellung, Leitung gelegt, Person gefunden und gemeldet.')
  ];
  // ---- Übungsleitung ----
  const gewaehlt = uid => state.selectedTokenId === uid, eigenschaften = (...stelle) => first(...stelle, '#phone-stack [data-act="properties"]');
  const LEITUNG = () => [
    { title: 'Willkommen, Übungsleitung', button: 'Los geht’s', text: ['Von hier aus läuft die Übung. Du siehst alles, auch was Teilnehmende noch nicht sehen, und liest jeden Auftrag mit.'] },
    ...(zeichen('demo_person')?.hidden ? [{ title: 'Verdecktes aufdecken', success: 'Die vermisste Person ist jetzt auch für die Führungskräfte zu sehen.', karte: true, orte: [[51.314690, 9.490900]], target: () => gewaehlt('demo_person') ? eigenschaften('#btn-reveal-token-now') || aufKarte('demo_person') : aufKarte('demo_person'), text: () => !gewaehlt('demo_person') ? `Hinter dem Haus wartet die vermisste Person. Die Führungskräfte sehen sie noch nicht. ${tippe()} darauf.` : offen('btn-reveal-token-now') ? 'Decke die Person jetzt auf. Dann sehen sie alle.' : 'Öffne „Eigenschaften“.', skip: () => { selectToken('demo_person'); el('btn-reveal-token-now').click(); }, done: () => !zeichen('demo_person')?.hidden }] : []),
    { title: 'Platz für die Drehleiter', success: 'Die farbigen Flächen zeigen, was für Abstützung, Drehbereich und Anleitern frei bleiben muss.', karte: true, orte: [[51.314607, 9.490425]], target: () => gewaehlt('demo_dlk') ? eigenschaften('#inp-token-ladder-side') || aufKarte('demo_dlk') : aufKarte('demo_dlk'), text: () => !gewaehlt('demo_dlk') ? `Steht die Drehleiter richtig? ${tippe()} auf die Drehleiter.` : first('#inp-token-ladder-side') ? 'Wähle bei „Platzbedarf der Drehleiter“ eine Seite. Die Karte zeigt dann, was frei bleiben muss.' : 'Öffne „Eigenschaften“.', skip: () => { const t = zeichen('demo_dlk'); t.ladderSide = 'right'; renderAllTokens(); redrawCanvas(); broadcastTokenChange(t, ['ladderSide']); }, done: () => !!zeichen('demo_dlk')?.ladderSide },
    { title: 'In 3D ansehen', success: 'Fahrzeuge und Zeichen stehen jetzt zwischen den Gebäuden. Sieh dich ruhig um.', begin: ansicht, target: () => first('#btn-map-view-3d'), text: `${tippe()} auf „3D“. Die Lage steht dann zwischen den Gebäuden.`, done: () => state.view3dActive },
    { title: 'Zurück zur Karte', success: 'Du bist wieder auf der Karte. Aufstellen und zeichnen geht hier am besten.', raum: true, target: () => first('#btn-map-view-2d'), text: () => [touch() ? 'Dreh die Ansicht mit zwei Fingern.' : 'Dreh die Ansicht mit gedrückter rechter Maustaste.', 'Mit „2D“ geht es zurück zur Karte.'], skip: () => leavePrototype3d(), done: () => !state.view3dActive },
    { title: 'Mitlesen', begin: ansicht, target: () => first('#incident-log-list') || knopf('log', 'Lage & Protokoll', '#btn-panel-right'), text: 'Alle Meldungen, Aufträge und Statuswechsel stehen im Einsatzprotokoll.' },
    { title: 'Einsatz beenden', dialoge: ['end-exercise-choice-modal', 'debrief-modal'], begin: ansicht, keep: true, target: () => offen('end-exercise-choice-modal') ? el('end-choice-debrief') : knopf('more', 'Einsatz beenden', '#btn-end-mission', '#btn-panel-right'), text: () => offen('end-exercise-choice-modal') ? 'Wähle „Debriefing starten“.' : ['Zum Schluss wird die Übung ausgewertet.', !compact() && !first('#btn-end-mission') ? 'Klappe rechts die Leiste auf.' : knopfText('end', 'Einsatz beenden')], skip: () => { if (!offen('end-exercise-choice-modal')) el('btn-end-mission').click(); el('end-choice-debrief').click(); }, done: () => offen('debrief-modal') },
    { title: 'Noch einmal ansehen', dialoge: ['debrief-modal'], keep: true, target: () => first('#debrief-play'), text: `${tippe()} auf ▶. Der ganze Einsatz läuft noch einmal auf der Karte ab, mit jedem Auftrag und jeder Bewegung.`, skip: () => {}, done: () => state.debriefReplayPlaying || !offen('debrief-modal') },
    { title: 'Das war die Demo', dialoge: ['debrief-modal'], corner: true, text: ['So besprecht ihr nach jeder Übung, was gut lief und was nicht.', 'Probier gern weiter oder spiel den Einsatz in einer anderen Rolle.'] }
  ];

  // ---- Zuerst aus dem Weg räumen, was die Aufgabe verdeckt ----
  const BESTAETIGEN = { 'assignment-receive-modal': 'assignment-popup-confirm', 'communication-report-receive-modal': 'communication-report-receive-close', 'student-control-center-modal': 'btn-confirm-control-center-message', 'student-alarm-modal': 'btn-confirm-student-alarm' };
  function umweg(schritt) {
    const fremd = [...document.querySelectorAll('.fixed.inset-0[id]')].filter(d => offen(d.id) && d.id !== 'phone-sheet' && !(schritt.dialoge || []).includes(d.id)).pop();
    if (fremd) { const k = el(BESTAETIGEN[fremd.id]); return k ? { stelle: k, text: 'Hier ist etwas für dich angekommen. Lies es und bestätige, dann geht es weiter.' } : { stelle: [...fremd.querySelectorAll('.dialog-close, button[id*="close"], button[id*="cancel"]')].find(b => b.getClientRects().length) || null, text: 'Dieses Fenster brauchst du gerade nicht. Schließe es, dann geht es weiter.' }; }
    if (state.view3dActive && !schritt.raum && (schritt.karte || leitung)) return { stelle: first('#btn-map-view-2d'), text: 'Diese Aufgabe geht auf der Karte. Schalte zurück auf „2D“.' };
    if (!schritt.karte) return null;
    if (phone() && document.body.dataset.mobileView !== 'board' && !state.selectedTokenId) return { stelle: first('#phone-mission'), text: 'Tippe oben auf den Einsatz, dann bist du zurück auf der Karte.' };
    if (state.pendingSymbolPlacement && !schritt.platziert) { return compact() ? { stelle: first('#phone-stack [data-act="cancel"]'), text: `Du stellst gerade ein anderes Zeichen auf. ${tippe()} auf „Abbrechen“.` } : { stelle: null, text: 'Du stellst gerade ein anderes Zeichen auf. Leg es auf der Karte ab oder drück die Esc-Taste.' }; }
    if (state.activeTool !== 'select' && state.activeTool !== schritt.werkzeug) return { stelle: first(schritt.werkzeug ? `#drawing-toolbar [data-tool="${schritt.werkzeug}"]` : touch() ? '#phone-stack [data-act="draw-done"]' : '#drawing-toolbar [data-tool="select"]'), text: schritt.werkzeug ? 'Das ist ein anderes Werkzeug. Wähle „C-Leitung“.' : touch() ? 'Tippe auf „Fertig“, dann ist das Zeichnen beendet.' : 'Du hast noch ein Zeichenwerkzeug in der Hand. Klicke auf „Auswahl“.' };
    return null;
  }
  // Ist die gesuchte Stelle aus dem Bild geschoben, holt die Hilfe sie nach ein paar Sekunden Ruhe zurück.
  let beruehrt = 0;
  ['pointerdown', 'pointermove', 'wheel'].forEach(art => addEventListener(art, e => { if (art !== 'pointermove' || e.buttons) beruehrt = Date.now(); }, { capture: true, passive: true }));
  const imBild = k => { const r = k?.getBoundingClientRect(), b = el('map').getBoundingClientRect(); return !!r && r.left > b.left && r.right < b.right && r.top > b.top && r.bottom < b.bottom; };
  let verloren = 0;
  const hole = schritt => { if (!schritt.karte || state.activeDraggingUid || imBild(marke ? ziel() : aufKarte(schritt.title.includes('Drehleiter') ? 'demo_dlk' : 'demo_person')) || Date.now() - beruehrt < 3500) { verloren = 0; return; } if (!verloren) verloren = Date.now(); else if (Date.now() - verloren > 800) { verloren = 0; zeige(schritt.orte); } };
  function aufraeumen() {
    document.querySelectorAll('.fixed.inset-0').forEach(d => d.classList.add('hidden'));
    cancelSymbolPlacement(false); setActiveTool('select');
  }
  function beginne() {
    if (state.selectedTokenId) selectToken(null);
    if (document.body.classList.contains('phone-draw')) document.querySelector('#phone-stack [data-act="draw-done"]')?.click();
    if (state.activeTool !== 'select') setActiveTool('select');
    if (touch() && document.body.dataset.mobileView !== 'board') setMobileView('board');
    markiere(null);
  }
  const werte = w => typeof w === 'function' ? w() : w;
  const schritte = { einsatzleiter: EINSATZLEITER, einheitsfuehrer: EINHEITSFUEHRER, fahrzeugfuehrer: FAHRZEUGFUEHRER, leitung: LEITUNG }[rolle]();
  const steps = schritte.map(s => ({ ...s,
    begin: () => { beginne(); if (s.karte) zeige(s.orte); s.begin?.(); },
    target: () => { hole(s); const u = umweg(s); return stelle = u ? u.stelle : s.target?.(); },
    text: () => umweg(s)?.text || werte(s.text),
    ...(s.done ? { skip: () => { try { s.skip?.(); } catch (e) { console.warn('Überspringen', e); } if (!s.keep) aufraeumen(); } } : {})
  }));
  const aufgaben = schritte.filter(s => s.done || s.target);
  return planTour.practice({
    steps, words: { name: 'Klickhilfe', intro: 'Klickhilfe', home: leitung ? 'Andere Rolle' : 'Zur Übungsleitung', close: 'Ausblenden' },
    again: () => melde('nochmal'), home: () => melde('weiter'), close: () => melde('ausblenden'),
    onStep: i => melde('aufgabe', { titel: aufgaben.map(s => s.title), nr: schritte.slice(0, i).filter(s => aufgaben.includes(s)).length })
  });
};
