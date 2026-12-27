// Einweisung: hebt eine Stelle nach der anderen hervor und erklärt sie auf einer Karte daneben. Startet nie von selbst.
// planTour.start(): Rundgang durch die laufende Anwendung. Zeigt nur, ändert und überträgt nichts. Jeder Dialog
// (Alarm, Auftrag, Leitstelle, Nachalarm, Debriefing) beendet ihn sofort.
// planTour.practice(): Aufgaben zum Mitmachen in der Übungslage aus tour_uebung.js. Die Anwendung bleibt dabei bedienbar.
// Neue oder umbenannte Knöpfe in den Schritten nachziehen; K-133 meldet jede Stelle, die es nicht mehr gibt.
(function () {
    'use strict';
    const body = document.body, byId = id => document.getElementById(id);
    const compact = () => body.classList.contains('phone-view'), phone = () => compact() && !body.classList.contains('tablet-view');
    // Große Ansicht: Leiste wie auf dem Tablet, aber mit Maus und festen Seitenleisten
    const desk = () => body.classList.contains('desk-view'), touch = () => compact() && !desk();
    const role = () => body.classList.contains('observer-mode') ? 'observer' : state.isStudentWindow ? 'student' : 'trainer';
    const visible = el => { const r = el?.getBoundingClientRect(); return !!r && r.width > 8 && r.height > 8 && r.right > 4 && r.left < innerWidth - 4 && getComputedStyle(el).visibility !== 'hidden'; };
    // Die Stellen werden bei jedem Ausrichten neu gesucht, weil Leisten und Karte sich laufend neu zeichnen.
    const first = (...selectors) => { for (const selector of selectors) for (const el of document.querySelectorAll(selector)) if (visible(el)) return el; return null; };
    const dialogOpen = () => [...document.querySelectorAll('.fixed.inset-0')].some(el => !el.classList.contains('hidden') && el.getClientRects().length > 0);

    document.head.insertAdjacentHTML('beforeend', `<style id="plan-tour-styles">
        #plan-tour { position: fixed; inset: 0; width: 100%; height: 100%; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: none; overflow: hidden; }
        #plan-tour::backdrop { background: none; }
        #plan-tour.tour-plain { background: rgba(2,6,23,.72); }
        #plan-practice { position: fixed; inset: 0; z-index: 10500; pointer-events: none; }
        .tour-frame { position: absolute; border-radius: .75rem; outline: 3px solid #FBBF24; pointer-events: none; }
        #plan-tour .tour-frame { box-shadow: 0 0 0 200vmax rgba(2,6,23,.72); transition: top .18s ease-out, left .18s ease-out, width .18s ease-out, height .18s ease-out; }
        #plan-practice .tour-frame { box-shadow: 0 0 0 7px rgba(251,191,36,.35); }
        .tour-card { position: absolute; display: flex; flex-direction: column; gap: .5rem; width: min(22rem, calc(100vw - 1.5rem)); max-height: calc(100% - 1rem); overflow-y: auto; padding: .75rem 1rem 1rem; border: 1px solid #FBBF24; border-radius: 1rem; background: #0F172A; color: #E2E8F0; box-shadow: 0 18px 40px rgba(0,0,0,.55); font-size: .9375rem; line-height: 1.45; pointer-events: auto; }
        .tour-card[hidden], .tour-frame[hidden], .tour-card [hidden] { display: none; }
        .tour-card h2 { font-size: 1.125rem; font-weight: 800; color: #FFFFFF; outline: none; }
        .tour-head, .tour-foot { display: flex; align-items: center; justify-content: space-between; gap: .75rem; }
        .tour-head small { font-size: .8125rem; font-weight: 700; color: #FCD34D; }
        .tour-text { display: grid; gap: .5rem; }
        /* Auch für Beobachtende bedienbar: Der Rundgang ändert nichts. */
        body #plan-tour .tour-card button { pointer-events: auto !important; }
        .tour-card button { min-height: 2.75rem; padding: 0 1rem; border: 1px solid #475569; border-radius: .75rem; background: #1E293B; color: #E2E8F0; font-size: .875rem; font-weight: 700; }
        .tour-card button.tour-main { margin-left: auto; min-width: 7rem; border-color: #0284C7; background: #0369A1; color: #FFFFFF; }
        .tour-card button.tour-quiet { min-height: 2.25rem; margin: -.25rem -.5rem -.25rem 0; padding: 0 .5rem; border: 0; background: none; color: #CBD5E1; }
        .tour-card button:focus-visible { outline: 3px solid #38BDF8; outline-offset: 2px; }
        .tour-done { font-weight: 800; color: #34D399; }
        #plan-practice .tour-card { width: min(20rem, calc(100vw - 1rem)); transition: top .18s ease-out, left .18s ease-out; }
        #plan-practice .tour-head button { white-space: nowrap; }
        body.phone-view:not(.tablet-view) #plan-practice .tour-card { width: calc(100vw - 1rem); gap: .25rem; padding: .5rem .75rem .625rem; font-size: .875rem; }
        body.phone-view:not(.tablet-view) #plan-practice .tour-card h2 { font-size: 1rem; }
        .tour-spot { pointer-events: none !important; }
        .tour-spot i { position: absolute; inset: 0; border: 4px dashed #FBBF24; border-radius: 50%; background: rgba(251,191,36,.22); animation: tour-spot 1.4s ease-in-out infinite alternate; }
        .tour-spot b { position: absolute; left: 50%; top: 100%; transform: translate(-50%, 4px); padding: 2px 8px; border-radius: 6px; background: #FBBF24; color: #0F172A; font-weight: 800; font-size: 13px; line-height: 1.3; white-space: nowrap; }
        @keyframes tour-spot { from { transform: scale(.86); } to { transform: scale(1.06); } }
        @media (prefers-reduced-motion: reduce) { .tour-frame, .tour-card { transition: none !important; } .tour-spot i { animation: none; } }
    </style>`);

    // ---- Rahmen und Karte ----
    const style = (el, values) => Object.entries(values).forEach(([key, value]) => { const px = `${Math.round(value)}px`; if (el.style[key] !== px) el.style[key] = px; });
    function parts(host) {
        host.innerHTML = `<div class="tour-frame" aria-hidden="true" hidden></div><div class="tour-card"><div class="tour-head"><small></small><button type="button" class="tour-quiet" data-tour="end">Beenden</button></div><h2 tabindex="-1" id="${host.id}-title"></h2><p class="tour-done" role="status" hidden></p><div class="tour-text"></div><div class="tour-foot"><button type="button" data-tour="back">Zurück</button><button type="button" class="tour-main" data-tour="next">Weiter</button></div></div>`;
        host.setAttribute('aria-labelledby', `${host.id}-title`);
        const find = selector => host.querySelector(selector);
        return { frame: find('.tour-frame'), card: find('.tour-card'), count: find('small'), title: find('h2'), text: find('.tour-text'), done: find('.tour-done'), foot: find('.tour-foot'), back: find('[data-tour="back"]'), next: find('[data-tour="next"]'), end: find('[data-tour="end"]')};
    }
    const paragraphs = (el, text) => { const list = [].concat(text).filter(Boolean); if (el.dataset.shown === list.join('\n')) return; el.dataset.shown = list.join('\n'); el.replaceChildren(...list.map(t => Object.assign(document.createElement('p'), { textContent: t }))); };
    // Liegt die Stelle weiter unten in einer Leiste, nur diese Leiste rollen. scrollIntoView verschöbe die ganze Seite.
    function scrollTo(el) {
        for (let box = el.parentElement; box && box !== body; box = box.parentElement) {
            if (box.scrollHeight <= box.clientHeight + 4 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
            const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
            if (r.top < b.top || r.bottom > b.bottom) box.scrollTop += r.top - b.top - 12;
            return;
        }
    }
    // Karte neben die Stelle legen: darunter, darüber, rechts oder links; passt nichts, auf die freiere Seite.
    function place({ frame, card }, el, avoid) {
        const r = el?.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight, gap = 14, edge = 8;
        frame.hidden = !r;
        if (!r) return style(card, avoid === 'corner' ? { left: phone() ? edge : edge + 4, top: compact() && !phone() ? 72 : innerHeight - h - (phone() ? 84 : 20) } : { left: (innerWidth - w) / 2, top: Math.max((innerHeight - h) / 2, edge) });
        const box = { top: Math.max(r.top - 5, 4), bottom: Math.min(r.bottom + 5, innerHeight - 4), left: Math.max(r.left - 5, 4), right: Math.min(r.right + 5, innerWidth - 4) };
        style(frame, { top: box.top, left: box.left, width: box.right - box.left, height: box.bottom - box.top });
        const limitX = x => Math.min(Math.max(x, edge), innerWidth - w - edge), limitY = y => Math.min(Math.max(y, edge), innerHeight - h - edge);
        // In einem Dialog neben dem ganzen Dialog, sonst am gegenüberliegenden Rand, damit sein Inhalt lesbar bleibt.
        const around = b => [{ left: limitX((box.left + box.right - w) / 2), top: b.bottom + gap }, { left: limitX((box.left + box.right - w) / 2), top: b.top - gap - h }, { left: b.right + gap, top: limitY((box.top + box.bottom - h) / 2) }, { left: b.left - gap - w, top: limitY((box.top + box.bottom - h) / 2) }]
            .find(p => p.top >= edge && p.top + h <= innerHeight - edge && p.left >= edge && p.left + w <= innerWidth - edge);
        // Passt sie nirgends daneben, an den Rand, an dem sie weniger von der Stelle verdeckt.
        const over = Math.max(edge + h - box.top, 0), under = Math.max(box.bottom - (innerHeight - h - edge), 0), up = over === under ? (box.top + box.bottom) / 2 > innerHeight * .42 : over < under;
        style(card, (avoid ? around(avoid) : around(box)) || { left: limitX((box.left + box.right - w) / 2), top: up ? edge : innerHeight - h - edge });
    }

    // ---- Rundgang ----
    // small: Knopf der Leiste oder Stelle, ab 1024 Punkten ersatzweise big. big allein gilt in Fenstern von 768 bis 1023 Punkten.
    // Es zählt die erste sichtbare; ohne sichtbare Stelle entfällt der Schritt.
    const nav = key => `#phone-nav [data-nav="${key}"]`, stage = () => byId('hud-active-mission-state') && !byId('hud-active-mission-state').classList.contains('hidden');
    const LAYERS = { big: ['#map-layer-control'], small: ['#map-layer-control'], title: 'Ebenen', text: 'Hier blenden Sie Zeichen, Zeichnungen oder Beschriftungen aus, wenn es auf der Karte zu voll wird. Das gilt nur für Ihr eigenes Fenster.' };
    const HELP = { big: ['#header-help-menu', '#header-student-help-menu'], small: ['#phone-help'], title: 'Hilfe', text: 'Hier finden Sie die ausführliche Hilfe, das Handbuch und jederzeit diesen Rundgang.' };
    const STEPS = {
        trainer: [
            { big: ['#btn-new-mission'], small: [nav('mission')], title: 'Neuer Einsatz', text: ['Damit beginnt jede Übung: Stichwort, Ort und Kräfte festlegen, die Lage vorbereiten und alarmieren.', 'Mit dem Alarm bekommen alle Teilnehmenden den Einsatz auf ihr Gerät.'] },
            { big: ['#header-scenario-menu'], title: 'Szenario', text: 'Vorbereitete Lagen speichern und später wieder laden.' },
            { big: ['#btn-network-menu'], small: [nav('people')], title: 'Teilnehmer', text: () => ['Hier stehen der Übungscode und alle, die beigetreten sind.', `${touch() ? 'Tippen' : 'Klicken'} Sie auf einen Namen, um eine Führungsfunktion zu vergeben. Erst damit lassen sich Aufträge erteilen, Meldungen abgeben und Fahrzeuge bewegen.`] },
            { big: ['#left-sidebar', '#btn-panel-left'], small: [nav('symbols')], title: 'Zeichen aufstellen', text: () => [touch() ? 'Fahrzeuge, Trupps, Gefahren und Wasser: Zeichen antippen, dann auf die Karte tippen.' : 'Fahrzeuge, Trupps, Gefahren und Wasser: Zeichen auf die Karte ziehen oder anklicken und auf der Karte ablegen.', 'Zeichen lassen sich verdeckt aufstellen. Teilnehmende sehen sie erst nach der Erkundung.'] },
            { big: ['#drawing-toolbar'], small: [nav('draw')], title: 'Zeichnen und messen', text: 'Schlauchleitungen, Pfeile, Bereiche und Notizen. Schläuche zeigen Länge und Anzahl und rasten an Fahrzeugen und Hydranten ein.' },
            { big: ['#btn-undo-draw'], small: ['#phone-stack [data-act="undo"]'], title: 'Rückgängig', text: 'Nimmt Ihren letzten eigenen Schritt zurück, bei Zeichen wie bei Zeichnungen.' },
            LAYERS,
            { big: ['#btn-lock-map'], small: [nav('lock')], title: 'Karte fixieren', text: 'Die Karte verrutscht dann nicht mehr, wenn Sie Zeichen verschieben. Ein weiterer Druck löst sie wieder.' },
            { big: ['#incident-log-list', '#btn-panel-right'], small: [nav('log')], title: 'Lage und Protokoll', text: () => ['Meldungen, Aufträge, Fahrzeugstatus und Nachalarme laufen hier zusammen. Von hier aus senden Sie auch Meldungen der Leitstelle.', compact() && 'Ein pulsierender Punkt zeigt, dass es Neues von anderen gibt.'] },
            { big: ['#btn-fog-mode'], small: [nav('view')], title: 'Sicht der Teilnehmenden', text: 'Schaltet um zwischen allem und dem, was Teilnehmende sehen. Verdeckte Zeichen verschwinden dabei nur bei Ihnen.' },
            { big: ['#btn-timer-toggle'], small: ['#phone-pause', '#phone-time'], title: 'Einsatzzeit', text: () => ['Die Zeit läuft ab dem Alarm. Sie können sie anhalten und schneller laufen lassen.', !compact() && 'Daneben stellen Sie Wind und Wetter ein.', desk() && 'Tempo, Wind und Wetter liegen unter „Mehr“.'] },
            { big: ['#btn-open-debrief-archive'], title: 'Debriefings', text: 'Beenden Sie den Einsatz, können Sie die ganze Übung auf der Karte noch einmal abspielen und besprechen. Gespeicherte Auswertungen liegen hier.' },
            { small: [nav('more')], title: 'Mehr', text: () => [phone() ? 'Hier liegt der Rest: Neuer Einsatz, Zeichnen, Wetter, Einsatzzeit, Szenario, Debriefings, Verwaltung und Einsatz beenden.' : `Hier liegt der Rest: ${desk() ? 'Wind und Wetter, ' : ''}Einsatzzeit, ${desk() ? '' : 'Ortssuche, '}Szenario, Debriefings, Verwaltung und Einsatz beenden.`, 'Unter „Hilfe“ finden Sie dort jederzeit diesen Rundgang.'] },
            HELP
        ],
        student: [
            { big: ['#dispatch-hud-banner'], small: ['#phone-mission'], title: 'Ihr Einsatz', text: () => [stage() ? 'Stichwort und Einsatzort. Hier finden Sie auch die Einsatzmeldung wieder.' : 'Hier stehen Stichwort und Einsatzort, sobald Sie alarmiert werden. Der Alarm erscheint von selbst.', !stage() && 'Meldungen, Aufträge und Fahrzeugstatus kommen erst mit dem Alarm dazu. Der Rundgang zeigt sie dann auch.'] },
            { big: ['#hud-alarmed-units-bar'], small: ['#phone-forces'], when: stage, title: 'Alarmierte Fahrzeuge', text: 'Fahrzeug antippen und dann auf die Karte tippen, um es aufzustellen. Aufstellen und verschieben können Sie nur Fahrzeuge, die Sie führen.' },
            { big: ['#btn-student-vehicle-status'], small: [nav('status')], when: stage, title: 'Fahrzeugstatus', text: 'Hier setzen Sie den Status Ihrer Fahrzeuge, zum Beispiel 3 beim Ausrücken und 4 an der Einsatzstelle.' },
            { big: ['#btn-communication-report', '#btn-student-status-report'], small: [nav('report')], when: stage, title: 'Melden', text: 'Meldungen gehen an Ihre vorgesetzte Führungskraft, Lagemeldungen an die Leitstelle. Beide erscheinen im Einsatzprotokoll.' },
            { big: ['#btn-assignment-create'], small: [nav('order')], when: stage, title: 'Auftrag erteilen', text: 'Aufträge gehen an die Führungskräfte, die Ihnen unterstellt sind. Sie sehen, wann ein Auftrag bestätigt und erledigt ist.' },
            { big: ['#left-sidebar', '#btn-panel-left'], small: [nav('symbols')], title: 'Zeichen aufstellen', text: () => touch() ? 'Trupps, Führung, Wasser und Gefahren: Zeichen antippen, dann auf die Karte tippen.' : 'Trupps, Führung, Wasser und Gefahren: Zeichen auf die Karte ziehen oder anklicken und auf der Karte ablegen.' },
            { big: ['#drawing-toolbar'], small: [nav('draw')], title: 'Zeichnen und messen', text: 'Schlauchleitungen, Pfeile, Bereiche und Notizen für alle sichtbar einzeichnen. Der gebogene Pfeil nimmt Ihren letzten Schritt zurück.' },
            { big: ['#btn-lock-map'], small: [nav('lock')], title: 'Karte fixieren', text: 'Die Karte verrutscht dann nicht mehr, wenn Sie Zeichen verschieben. Ein weiterer Druck löst sie wieder.' },
            LAYERS,
            { big: ['#incident-log-list', '#btn-panel-right'], small: [nav('log')], title: 'Lage und Protokoll', text: () => ['Einsatzdaten, Einsatzprotokoll und der Status aller Fahrzeuge.', compact() && 'Ein pulsierender Punkt zeigt, dass es Neues von anderen gibt.'] },
            { small: [nav('more')], title: 'Mehr', text: () => `Hier liegt alles, was nicht in die Leiste passt, zum Beispiel „Zur Einsatzstelle“${desk() ? '' : ' und „Ort suchen“'}.` },
            HELP
        ],
        observer: [
            { big: ['#observer-controls'], small: [nav('watch')], title: 'Teilnehmer auswählen', text: 'Wählen Sie, wem Sie über die Schulter schauen. Sie sehen dann dessen Karte und Meldungen. Ändern können Sie nichts.' },
            { big: ['#dispatch-hud-banner'], small: ['#phone-mission'], title: 'Einsatz', text: 'Stichwort und Einsatzort der laufenden Übung.' },
            { big: ['#incident-log-list', '#btn-panel-right'], small: [nav('protocol')], title: 'Einsatzprotokoll', text: 'Alle Meldungen, Aufträge und Statuswechsel in ihrer Reihenfolge.' },
            LAYERS,
            HELP
        ]
    };
    const target = step => first(...compact() ? [...(step.small || []), ...(desk() && step.big || [])] : step.big || []);

    let stop = null; // beendet den laufenden Rundgang
    function start() {
        if (stop || dialogOpen()) return;
        const all = STEPS[role()], list = () => all.filter(step => (!step.when || step.when()) && target(step));
        let steps = list(), current = steps[0], layout = '', since = 0;
        if (!current) return;
        const dialog = Object.assign(document.createElement('dialog'), { id: 'plan-tour' });
        body.append(dialog);
        const ui = parts(dialog);
        function align() {
            // Beim Drehen des Geräts oder mit dem Einsatzende ändern sich die Stellen; dann beim nächsten vorhandenen Schritt weiter.
            const now = `${compact()}${phone()}${stage()}`;
            if (now !== layout) {
                layout = now; steps = list();
                if (!steps.length) return dialog.close();
                if (!steps.includes(current)) { current = steps.find(step => all.indexOf(step) > all.indexOf(current)) || steps[steps.length - 1]; }
                return show();
            }
            const el = target(current);
            if (el && Date.now() - since < 1000) scrollTo(el);
            dialog.classList.toggle('tour-plain', !el);
            place(ui, el);
        }
        function show() {
            const index = steps.indexOf(current), last = index === steps.length - 1;
            ui.count.textContent = `Schritt ${index + 1} von ${steps.length}`;
            ui.title.textContent = current.title;
            paragraphs(ui.text, typeof current.text === 'function' ? current.text() : current.text);
            ui.back.hidden = index === 0;
            ui.next.textContent = last ? 'Fertig' : 'Weiter';
            since = Date.now();
            align();
            ui.title.focus({ preventScroll: true });
        }
        function go(by) {
            const next = steps[steps.indexOf(current) + by];
            if (next) { current = next; show(); } else if (by > 0) dialog.close();
        }
        dialog.addEventListener('click', event => {
            const act = event.target.closest('[data-tour]')?.dataset.tour;
            if (act === 'end') return dialog.close();
            if (act) return go(act === 'back' ? -1 : 1);
            const r = !ui.card.contains(event.target) && target(current)?.getBoundingClientRect();
            if (r && event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom) go(1);
        });
        // Tastenkürzel der Anwendung (Löschen, Rückgängig) dürfen hier nicht wirken
        dialog.addEventListener('keydown', event => {
            event.stopPropagation();
            if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') { event.preventDefault(); go(event.key === 'ArrowRight' ? 1 : -1); }
        });
        const watch = new MutationObserver(() => { if (dialogOpen()) dialog.close(); });
        const clock = setInterval(align, 200);
        stop = () => dialog.close();
        dialog.addEventListener('close', () => { clearInterval(clock); watch.disconnect(); removeEventListener('resize', align); dialog.remove(); stop = null; });
        addEventListener('resize', align);
        watch.observe(body, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
        dialog.showModal();
        layout = `${compact()}${phone()}${stage()}`;
        show();
    }

    // ---- Hilfen für Aufgaben, auch für die Klickhilfe der Demo-Website ----
    // Markierte Stelle „Hierhin“ auf der Karte; ohne Ort verschwindet sie.
    let marker = null, shown = 0, touched = 0, lost = 0, filledIn = '';
    const mark = place => { marker?.remove(); marker = place ? L.marker(place, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'tour-spot', html: '<i></i><b>Hierhin</b>', iconSize: [68, 68] }) }).addTo(state.map) : null; };
    const spot = () => first('.tour-spot');
    // Umfasst mehrere Stellen, damit die Karte der Hilfe keine davon verdeckt (free)
    const surround = (...finds) => () => { const r = finds.map(find => find()).filter(Boolean).flatMap(el => el.matches('.tour-spot') ? [el, el.lastChild] : [el]).map(el => el.getBoundingClientRect()); return r.length ? { top: Math.min(...r.map(x => x.top)), bottom: Math.max(...r.map(x => x.bottom)), left: Math.min(...r.map(x => x.left)), right: Math.max(...r.map(x => x.right)) } : undefined; };
    // Auf dem Smartphone ist wenig frei: die Orte der Aufgabe zwischen Karte der Hilfe und unterer Leiste zeigen, sonst home().
    function show(places, home) {
        clearTimeout(shown);
        if (!phone() || !places) return home();
        const go = () => {
            state.map.invalidateSize();
            const map = byId('map').getBoundingClientRect(), card = document.querySelector('#plan-practice .tour-card'), stack = byId('phone-stack')?.getBoundingClientRect();
            // Quer steht die Karte der Hilfe links, die Orte rücken nach rechts.
            const wide = body.classList.contains('phone-wide'), left = wide ? (card?.offsetWidth || 320) + 16 : map.left;
            const top = wide ? map.top + 28 : Math.max(8 + (card?.offsetHeight || 150), map.top), bottom = stack?.height ? Math.min(stack.top, map.bottom) : map.bottom;
            state.map.setView(L.latLngBounds(places).getCenter(), places.length > 1 ? 19 : 20, { animate: false });
            state.map.panBy([(map.left - left) / 2, (map.top + map.bottom) / 2 - (top + bottom) / 2], { animate: false });
        };
        go(); shown = setTimeout(go, 350);
    }
    // Ist die gesuchte Stelle aus dem Bild geschoben, nach ein paar Sekunden Ruhe zurückholen.
    ['pointerdown', 'pointermove', 'wheel'].forEach(type => addEventListener(type, event => { if (type !== 'pointermove' || event.buttons) touched = Date.now(); }, { capture: true, passive: true }));
    function keepInView(el, again) {
        const r = el?.getBoundingClientRect(), b = byId('map').getBoundingClientRect();
        if (state.activeDraggingUid || Date.now() - touched < 3500 || !!r && r.left > b.left && r.right < b.right && r.top > b.top && r.bottom < b.bottom) { lost = 0; return; }
        if (!lost) lost = Date.now(); else if (Date.now() - lost > 800) { lost = 0; again(); }
    }
    // Textvorschlag: einmal je Öffnen eintragen, danach gehört das Feld dem Benutzer. Liefert die Stelle, die als Nächstes dran ist.
    function form(modal, field, text) {
        const el = byId(field);
        if (byId(modal).classList.contains('hidden')) filledIn = '';
        else if (filledIn !== modal) { filledIn = modal; if (!el.value) { el.value = text; el.dispatchEvent(new Event('input', { bubbles: true })); } }
        return el.value.trim() ? byId(modal).querySelector('button:not([type="button"])') : el;
    }

    // ---- Mitmachen ----
    // Schritt: { title, text, target, done, begin }. text und target dürfen Funktionen sein und richten sich danach, was gerade
    // offen ist. done() liefert true, sobald die Aufgabe erledigt ist; ohne done geht es mit „Weiter“ voran. success: was erreicht ist;
    // es bleibt stehen, bis „Weiter“ gedrückt wird. Bei keep führt der offene Dialog direkt zum nächsten Schritt. free: Bereich, den die Karte frei lässt.
    // Die Klickhilfe der Demo-Website nutzt dasselbe mit eigenen Beschriftungen (words), close für „Beenden“ und onStep(index).
    function practice({ steps, again, home, close = home, words = {}, onStep }) {
        const host = Object.assign(document.createElement('section'), { id: 'plan-practice' });
        body.append(host);
        const ui = parts(host), tasks = steps.filter(step => step.done).length;
        let index = -1, finished = false;
        const value = entry => typeof entry === 'function' ? entry() : entry;
        function show(next) {
            index = next; finished = false;
            const step = steps[index], last = index === steps.length - 1;
            ui.count.textContent = step.done ? `${phone() ? '' : `${words.name || 'Einweisung'} · `}Aufgabe ${steps.slice(0, index + 1).filter(s => s.done).length} von ${tasks}` : words.intro || 'Einweisung · ohne Speichern';
            ui.title.textContent = step.title;
            ui.done.hidden = true;
            ui.back.hidden = !last; ui.back.textContent = 'Noch einmal';
            ui.next.textContent = last ? words.home || 'Zur Startseite' : step.done ? 'Überspringen' : step.button || 'Weiter';
            ui.next.classList.toggle('tour-main', !step.done);
            // Auf dem Smartphone zählt jede Zeile: „Überspringen“ steht dort neben „Beenden“.
            const inHead = phone() && !!step.done;
            if (inHead) ui.end.before(ui.next); else ui.foot.append(ui.next);
            ui.next.classList.toggle('tour-quiet', inHead); ui.foot.hidden = inHead;
            step.begin?.();
            paragraphs(ui.text, value(step.text)); // auch wenn die Aufgabe schon erledigt ist
            onStep?.(index);
            tick();
        }
        function tick() {
            if (host.hidden) return;
            const step = steps[index];
            if (step.done && !finished && step.done()) {
                if (step.keep) return show(index + 1);
                finished = true; mark(null);
                ui.done.textContent = '✓ Geschafft!'; ui.done.hidden = false;
                paragraphs(ui.text, value(step.success) || []);
                ui.next.textContent = 'Weiter'; ui.next.classList.add('tour-main'); ui.next.classList.remove('tour-quiet');
                ui.foot.append(ui.next); ui.foot.hidden = false;
            }
            // Ein offener Dialog hat Vorrang; danach steht die Bestätigung wieder da.
            ui.card.hidden = finished && dialogOpen();
            if (!finished) paragraphs(ui.text, value(step.text));
            const el = finished ? null : value(step.target) || null;
            if (el) scrollTo(el);
            // Die Karte soll möglichst den ganzen offenen Dialog frei lassen, nicht nur die Stelle darin.
            const panel = [...el?.closest('.fixed.inset-0')?.children || []].find(part => part.contains(el))?.getBoundingClientRect() || (el && step.free?.());
            place(ui, el, el ? panel : step.done || finished || step.corner ? 'corner' : null);
        }
        host.addEventListener('click', event => {
            const act = event.target.closest('[data-tour]')?.dataset.tour;
            if (act === 'end') close();
            else if (act === 'back') again();
            else if (act === 'next' && index === steps.length - 1) home();
            else if (act === 'next') {
                // Übersprungenes erledigt die Einweisung selbst, sonst fehlt der nächsten Aufgabe die Grundlage
                if (steps[index].done && !finished) steps[index].skip?.();
                show(index + 1);
            }
        });
        setInterval(tick, 200);
        addEventListener('resize', tick);
        if (words.close) ui.end.textContent = words.close;
        show(0);
        return { visible(on) { host.hidden = !on; tick(); }, waiting: () => finished && !host.hidden };
    }

    // Knöpfe in den Hilfemenüs; auf Smartphone und Tablet steht der Rundgang unter „Hilfe“ (phone_view.js).
    ['btn-tour-trainer', 'btn-tour-student'].forEach(id => byId(id)?.addEventListener('click', () => setTimeout(start, 0)));
    window.planTour = { start, practice, mark, spot, surround, show, keepInView, form, first, nav, phone, compact, touch, stop: () => stop?.() };
})();
