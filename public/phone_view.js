/*
 * Oberfläche auf dem Smartphone (Klasse phone-view am body): hochkant schmaler als 768 Punkte, quer niedriger als 500 (phone-wide).
 * Auf dem Tablet quer (1024 bis 1399 Punkte, nur Touchgeräte) dieselbe Anordnung mit mehr Knöpfen und Seitenleisten über der
 * Karte: zusätzlich tablet-view (Plan: docs/plan-tablet.md). Dort darf keine Funktion der großen Ansicht fehlen.
 * Ab 1024 Punkten sonst (Notebook, Monitor, große Tablets) ebenso mit festen Seitenleisten und sichtbarer Werkzeugleiste:
 * tablet-view und desk-view (Plan: docs/plan-desktop.md). Leisten auf und zu wie in initSidePanels(), Reiter in #lage-tabs.
 *
 * Oben Rolle, Zeit und Einsatz, darunter die Karte mit laufendem Auftrag und alarmierten Kräften, unten (quer: rechts) eine Leiste.
 * Die Rolle steht in body.dataset.phoneRole: student, trainer (Übersicht, führen am Notebook) oder observer (nur Ansicht).
 * Alles hier ist nur eine andere Anordnung: Texte, Sperren und Rechte kommen aus den vorhandenen Knöpfen, die ausgeblendet
 * weiterlaufen und beim Antippen ausgelöst werden. Neue Knöpfe daher in actions() ergänzen (Plan: docs/plan-smartphone.md).
 */
(function () {
    'use strict';
    const narrow = window.matchMedia('(max-width: 767px)'), wide = window.matchMedia('(min-width: 560px) and (max-width: 1023px) and (max-height: 500px) and (pointer: coarse)'),
        tablet = window.matchMedia('(min-width: 1024px) and (max-width: 1399px) and (orientation: landscape) and (pointer: coarse)'), large = window.matchMedia('(min-width: 1024px)'), body = document.body, byId = id => document.getElementById(id);
    const icon = (name, size = 22) => `<i data-lucide="${name}" style="width:${size}px;height:${size}px"></i>`;
    const desk = () => large.matches && !tablet.matches, roomy = () => tablet.matches || desk();
    const active = () => body.classList.contains('phone-view');
    const shown = el => !!el && !el.classList.contains('hidden');
    const role = () => body.classList.contains('observer-mode') ? 'observer' : state.isStudentWindow ? 'student' : 'trainer';
    // Dialoge, die als Blatt von unten kommen
    const SHEETS = ['student-alarm-modal', 'student-control-center-modal', 'student-realarm-modal', 'student-status-report-modal', 'student-vehicle-status-modal', 'vehicle-status-current-modal', 'assignment-compose-modal', 'assignment-receive-modal', 'assignment-complete-modal', 'communication-report-modal', 'communication-report-receive-modal', 'confirm-dialog', 'control-center-compose-modal', 'trainer-situation-report-modal', 'end-exercise-choice-modal', 'organization-role-modal', 'scenario-notes-popup', 'save-scenario-modal'].map(id => `#${id}`).join(', ');
    const text = id => (byId(id)?.textContent || '').replace(/\s+/g, ' ').trim();

    document.head.insertAdjacentHTML('beforeend', `<style id="phone-view-styles">
        #phone-top, #phone-mission, #phone-stack, #phone-nav, #phone-connection { display: none; }
        body.phone-view :is(#top-navbar, #mobile-nav-tabs, #participant-role-badge, #map-hud, #network-connection-banner), body.phone-view:not(.desk-view) .leaflet-control-zoom { display: none !important; }
        body.phone-view { height: 100dvh; }
        body.phone-view :is(#phone-top, #phone-mission, #phone-nav, #phone-stack) button { touch-action: manipulation; }
        body.phone-view #phone-top { display: flex; align-items: center; gap: .6rem; flex: none; min-height: 3.25rem; padding: 0 .25rem 0 .75rem; background: #0F172A; color: #F1F5F9; }
        .phone-lines { flex: 1; min-width: 0; text-align: left; }
        .phone-lines b, .phone-lines small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
        .phone-lines b { font-size: 1rem; line-height: 1.25rem; font-weight: 800; }
        .phone-lines small { font-size: .78rem; line-height: 1rem; color: #A3B3C8; }
        #phone-time { font: 700 1rem ui-monospace, monospace; color: #FCD34D; }
        .phone-icon { display: grid; place-items: center; width: 2.75rem; height: 2.75rem; flex: none; border-radius: .75rem; color: #E2E8F0; }
        body.phone-view.phone-offline #phone-connection { display: block; flex: none; padding: .4rem .75rem; background: #FACC15; color: #111827; font-size: .8rem; line-height: 1.05rem; font-weight: 700; }
        body.phone-view #phone-mission { display: flex; align-items: center; gap: .5rem; width: 100%; min-height: 2.9rem; flex: none; padding: .25rem .75rem; background: #1E293B; color: #E2E8F0; }
        body.phone-view #phone-mission.has-mission { background: #B91C1C; color: #FFFFFF; }
        #phone-mission b { font-size: .92rem; }
        #phone-mission.has-mission small { color: #FECACA; }
        body.phone-view #phone-stack { display: flex; flex-direction: column; gap: .5rem; position: absolute; left: 0; right: 0; bottom: 1.35rem; z-index: 33; pointer-events: none; }
        #phone-stack > * { pointer-events: auto; }
        .phone-card { display: flex; align-items: center; gap: .6rem; margin: 0 .6rem; padding: .5rem .5rem .5rem .75rem; border: 1px solid #F59E0B; border-radius: .9rem; background: rgba(15, 23, 42, .96); color: #F8FAFC; box-shadow: 0 6px 18px rgba(2, 6, 23, .35); }
        .phone-card small { color: #FCD34D; font-weight: 700; }
        .phone-card p { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-size: .88rem; line-height: 1.15rem; }
        .phone-button { min-height: 2.75rem; flex: none; padding: 0 .85rem; border-radius: .65rem; background: #334155; color: #FFFFFF; font-size: .88rem; font-weight: 700; }
        .phone-button.is-green { background: #047857; }
        #phone-forces { display: flex; gap: .5rem; overflow-x: auto; padding: 0 .6rem; scrollbar-width: none; }
        #phone-forces::-webkit-scrollbar { display: none; }
        #phone-forces button { display: flex; align-items: center; gap: .4rem; flex: none; min-height: 2.75rem; padding: 0 .8rem; border: 1px solid #475569; border-radius: .75rem; background: rgba(15, 23, 42, .95); color: #E2E8F0; font-size: .84rem; font-weight: 600; white-space: nowrap; }
        #phone-forces b { color: #FCD34D; }
        #phone-forces button.is-placed { border-color: #334155; color: #7C8AA0; }
        #phone-forces .is-placed :is(b, em) { color: inherit; }
        #phone-forces em { font-style: normal; font-weight: 700; color: #6EE7B7; }
        body.phone-view #phone-nav { display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; flex: none; min-height: 3.9rem; padding-bottom: env(safe-area-inset-bottom); border-top: 1px solid #334155; background: #0B1220; }
        #phone-nav button { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .2rem; color: #E2E8F0; font-size: .78rem; font-weight: 700; }
        #phone-nav button.is-off, .phone-row.is-off { color: #7C8AA0; }
        #phone-nav button:active, .phone-row:active { background: #1E293B; }
        /* Zeichnen: Werkzeugleiste anstelle von Auftrag und Kräften */
        body.phone-view:not(.phone-draw, .desk-view) #drawing-toolbar { display: none !important; }
        body.phone-view:not(.desk-view) #drawing-toolbar { left: .5rem; right: 5.6rem; bottom: 1.35rem; width: auto; min-width: 0; max-width: none; transform: none; translate: none; margin: 0; justify-content: flex-start; overflow-x: auto; }
        body.phone-view.phone-draw #phone-stack { left: auto; right: .5rem; min-height: 3.4rem; justify-content: center; }
        /* Blatt von unten, auch für die vorhandenen Dialoge */
        #phone-sheet { align-items: flex-end; }
        #phone-sheet > div { width: 100%; max-height: 82dvh; overflow-y: auto; padding: .9rem .75rem calc(1rem + env(safe-area-inset-bottom)); border-radius: 1.25rem 1.25rem 0 0; background: #0F172A; color: #F1F5F9; }
        #phone-sheet h2 { padding: 0 3rem .6rem .4rem; font-size: 1.1rem; line-height: 1.4rem; font-weight: 800; }
        .phone-row { display: flex; align-items: center; gap: .9rem; width: 100%; min-height: 3.4rem; padding: .4rem .5rem; border-top: 1px solid #1E293B; color: #F1F5F9; text-align: left; }
        .phone-row b { display: block; font-size: .95rem; line-height: 1.25rem; }
        .phone-row small { display: block; font-size: .8rem; line-height: 1.05rem; color: #A3B3C8; }
        .phone-row svg { flex: none; }
        .phone-step { display: flex; align-items: center; gap: .5rem; min-height: 3.4rem; padding: .3rem .5rem; border-top: 1px solid #1E293B; color: #F1F5F9; }
        .phone-step svg { flex: none; margin-right: .4rem; }
        .phone-step > span { flex: 1; min-width: 0; }
        .phone-step b { display: block; font-size: .95rem; line-height: 1.25rem; }
        .phone-step small { display: block; font-size: .8rem; line-height: 1.05rem; color: #A3B3C8; }
        .phone-step button { flex: none; width: 2.75rem; height: 2.75rem; border: 1px solid #334155; border-radius: .6rem; background: #1E293B; font-size: 1.3rem !important; font-weight: 700; touch-action: manipulation; }
        .phone-step button:active { background: #334155; }
        .phone-fact { padding: .5rem; border-top: 1px solid #1E293B; }
        .phone-fact small { display: block; font-size: .78rem; color: #A3B3C8; }
        .phone-fact span { display: block; font-size: .95rem; line-height: 1.35rem; white-space: pre-wrap; overflow-wrap: anywhere; }
        body.phone-view:not(.desk-view) :is(${SHEETS}) { align-items: end; place-items: end center; padding: 0 0 var(--phone-keyboard, 0px); }
        body.phone-view:not(.desk-view) :is(${SHEETS}) > * { max-width: none !important; max-height: calc(var(--phone-visible, 100dvh) * .92); overflow-y: auto; border-radius: 1.25rem 1.25rem 0 0; border-width: 1px 0 0; padding-bottom: calc(.75rem + env(safe-area-inset-bottom)); }
        body.phone-view:not(.desk-view) .fixed.inset-0 :is(input:not([type=checkbox], [type=radio], [type=range]), textarea, select), body.phone-view:not(.desk-view) #right-inspector :is(input:not([type=checkbox], [type=range]), textarea, select), body.phone-view:not(.desk-view) :is(#symbol-filter-input, #inp-inline-note) { font-size: 16px !important; }
        body.phone-view:not(.desk-view) .fixed.inset-0 button:not(.dialog-close), body.phone-view:not(.desk-view) :is(#right-inspector button, .fixed.inset-0 select, .cat-tab, #map-3d-controls button, #drawing-toolbar button, #measure-toolbar button, #drawing-selection-toolbar button, #inline-note-box button) { min-width: 2.75rem; min-height: 2.75rem; }
        body.phone-view:not(.desk-view) :is(#btn-measure-close, #map-3d-help) { display: none !important; }
        body.phone-view #map-3d-controls > :first-child { padding: .2rem; }
        body.phone-view:not(.desk-view) #btn-map-layers { min-width: 3.2rem; min-height: 3.2rem; justify-content: center; }
        body.phone-view:not(.desk-view) .fixed.inset-0 button:not(.dialog-close, .phone-row) { font-size: .88rem; }
        /* Hinweise oben über der Rolle, immer nur der neueste: Kartenknöpfe und Dialoge bleiben frei */
        body.phone-view:not(.desk-view) #toast-container { top: calc(.35rem + env(safe-area-inset-top)); bottom: auto; left: .5rem; right: .5rem; max-width: none; }
        body.phone-view:not(.desk-view) #toast-container > * { pointer-events: none; }
        body.phone-view:not(.desk-view) #toast-container > :not(:last-child) { display: none; }
        body.phone-view #communication-report-form > .text-xs { padding-right: 3rem; }
        body.phone-view.phone-typing .fixed.inset-0 textarea { height: 5.5rem; }
        body.phone-view #map-layers-panel { max-height: 50dvh; }
        body.phone-view #map-layers-list label { min-height: 2.75rem; }
        /* Beobachtende: nur Ansicht, die eigene Bedienung bleibt nutzbar */
        body.phone-view.observer-mode :is(#phone-top button, #phone-mission, #phone-nav button, #phone-sheet button) { pointer-events: auto !important; }
        #phone-top .phone-dot { display: inline-block; width: .55rem; height: .55rem; margin-right: .35rem; border-radius: 50%; }
        #phone-top button[hidden] { display: none; }
        #phone-pause.is-paused { background: #B45309; color: #FFFFFF; }
        /* Zeichenauswahl rollt als Ganzes, sonst bleibt neben Suche und Kartenwahl kaum Platz */
        body.phone-view:not(.desk-view) #left-sidebar { overflow-y: auto; }
        body.phone-view:not(.desk-view) #left-sidebar > * { flex: none; overflow: visible; max-height: none; }
        body.phone-view:not(.desk-view) #left-sidebar button { min-width: 2.75rem; min-height: 2.75rem; }
        /* Neues im Protokoll, wie der Punkt am Ebenenknopf */
        .phone-news { flex: none; width: .9rem; height: .9rem; border: 2px solid #FFFFFF; border-radius: 50%; background: #22D3EE; animation: layers-news 1.4s ease-out infinite; }
        #phone-nav button { position: relative; }
        #phone-nav .phone-news { position: absolute; top: calc(50% - 1.55rem); left: calc(50% + .55rem); }
        .phone-row .phone-news { margin-left: auto; margin-right: .4rem; }
        @media (prefers-reduced-motion: reduce) { .phone-news { animation: none; } }
        .phone-log { padding: .4rem .2rem; }
        .phone-log button { display: none; }
        /* Querformat: eine Kopfzeile, Leiste rechts am Daumen */
        body.phone-view.phone-wide { display: grid; grid-template: 'top mission nav' auto 'line line nav' auto 'main main nav' minmax(0, 1fr) / minmax(0, 2fr) minmax(0, 3fr) 5rem; }
        body.phone-wide #phone-top { grid-area: top; min-height: 2.9rem; }
        body.phone-wide #phone-mission { grid-area: mission; }
        body.phone-wide #phone-connection { grid-area: line; }
        body.phone-wide > div:has(> #left-sidebar) { grid-area: main; }
        body.phone-view.phone-wide #phone-nav { grid-area: nav; grid-auto-flow: row; grid-auto-columns: auto; grid-auto-rows: minmax(0, 1fr); padding: 0 env(safe-area-inset-right) 0 0; border-top: 0; border-left: 1px solid #334155; }
        body.phone-view.phone-wide #phone-stack { flex-direction: row; align-items: flex-end; }
        body.phone-wide #phone-stack > * { min-width: 0; }
        body.phone-wide #phone-stack > .phone-card { flex: 0 1 24rem; margin-right: 0; }
        body.phone-wide #phone-forces { flex: 1; }
        body.phone-view.phone-wide:not(.desk-view) :is(${SHEETS}, #phone-sheet) > * { width: 100%; max-width: 40rem !important; margin: 0 auto; }
        /* Knöpfe am Ende eines Dialogs bleiben ohne Rollen erreichbar */
        body.phone-view:not(.desk-view):is(.phone-wide, .phone-typing) :is(${SHEETS}) > * { padding-bottom: 0; }
        body.phone-view:not(.desk-view):is(.phone-wide, .phone-typing) :is(${SHEETS}) > * > :last-child { position: sticky; bottom: 0; padding-top: .5rem; padding-bottom: .6rem; background: #0F172A; }
        body.phone-view.phone-wide:not(.desk-view) :is(${SHEETS}) textarea { height: 4.5rem; min-height: 0; }
        body.phone-view.phone-wide:not(.desk-view) #student-status-report-modal .p-5 { padding: .75rem 1.25rem; }
        body.phone-view[data-phone-role=observer] #phone-time { padding-right: .6rem; }
        body.phone-wide #phone-sheet { justify-content: center; }
        /* Tablet quer: Seitenleisten liegen über der Karte, damit sie sich beim Öffnen nicht verschiebt */
        body.phone-view.phone-wide.tablet-view { grid-template-columns: minmax(0, 2fr) minmax(0, 5fr) 5.5rem; }
        body.tablet-view #phone-top { min-height: 3.25rem; }
        #phone-weather { display: flex; align-items: center; gap: .4rem; flex: none; font-size: .82rem; font-weight: 600; }
        #phone-weather svg:nth-of-type(2) { margin-left: .8rem; }
        body.tablet-view .panel-handle { display: none !important; }
        body.tablet-view:not(.desk-view) :is(#left-sidebar, #right-inspector) { display: none !important; position: absolute; top: 0; bottom: 0; z-index: 36; box-shadow: 0 0 24px rgba(2, 6, 23, .45); }
        body.tablet-view:not(.desk-view) #left-sidebar { left: 0; width: 18rem; }
        body.tablet-view:not(.desk-view) #right-inspector { right: 0; width: 21rem; }
        body.tablet-view:not(.desk-view)[data-mobile-view=symbols] #left-sidebar, body.tablet-view:not(.desk-view)[data-mobile-view=dispatch] #right-inspector { display: flex !important; }
        body.tablet-view:not(.desk-view).phone-view[data-mobile-view=symbols] #phone-stack { left: 18rem; }
        body.tablet-view:not(.desk-view).phone-view[data-mobile-view=dispatch] #phone-stack { right: 21rem; }
        body.tablet-view:not(.desk-view)[data-mobile-view=dispatch] #map-corner { translate: -21rem 0; }
        body.tablet-view:not(.desk-view).phone-view #drawing-toolbar { flex-wrap: nowrap; }
        body.tablet-view #phone-nav button { padding: 0 .5rem; line-height: 1rem; }
        /* Lange Listen zweispaltig, damit ohne Rollen alles zu sehen ist */
        body.phone-view.phone-wide.tablet-view #phone-sheet:has(.phone-row:nth-of-type(8)) > * { max-width: 54rem !important; }
        body.tablet-view #phone-sheet-body:has(.phone-row:nth-of-type(8)) { display: grid; grid-template-columns: 1fr 1fr; column-gap: 1.5rem; }
        body.phone-view.tablet-view:not(.desk-view) #toast-container { top: 3.8rem; left: 25%; right: calc(25% + 5.5rem); align-items: center; }
        #phone-stack .phone-undo { margin: 0 .6rem 0 auto; border: 1px solid #475569; background: rgba(15, 23, 42, .95); }
        #phone-nav button.is-open { background: #155E75; color: #FFFFFF; }
        body.phone-view.phone-wide.tablet-view:not(.desk-view) :is(${SHEETS}) textarea { height: 7rem; }
        /* Laufender Nachalarm; die Sekunden schreibt showRole() einzeln, damit die Reihe darunter nicht jede Sekunde neu entsteht */
        .phone-alarm { display: flex; align-items: center; align-self: flex-start; gap: .45rem; flex: none; min-height: 2.4rem; margin: 0 .6rem; padding: 0 .75rem; border: 1px solid #F59E0B; border-radius: .75rem; background: #78350F; color: #FEF3C7; font-size: .84rem; font-weight: 700; white-space: nowrap; }
        .phone-alarm b { min-width: 2.6rem; text-align: right; font: 700 .95rem ui-monospace, monospace; color: #FCD34D; }
        /* Große Ansicht: Zeichenauswahl und Lage neben der Karte, Kräfte und Auftrag oben auf der Karte */
        body.phone-view.phone-wide.desk-view { grid-template-columns: 17rem minmax(0, 1fr) 4.9rem; }
        body.desk-view #phone-top { gap: .35rem; }
        body.desk-view #phone-top .phone-icon { width: 2.25rem; }
        body.desk-view :is(#phone-role, #phone-time) { font-size: .95rem; }
        body.desk-view #left-sidebar { width: 17rem; }
        body.desk-view #right-inspector { width: 19.5rem; }
        body.phone-view.phone-wide.desk-view #phone-nav { grid-template-columns: minmax(0, 1fr); grid-auto-rows: minmax(0, 4.6rem); align-content: start; gap: .2rem; padding: .4rem .35rem; }
        body.desk-view #phone-nav button { min-height: 0; padding: 0; font-size: .75rem; border-radius: .75rem; }
        body.desk-view :is(#phone-nav button, .phone-row, .phone-icon):hover { background: #1E293B; }
        body.desk-view #phone-nav [data-nav=mission] { background: #B91C1C; color: #FFFFFF; }
        body.desk-view #phone-nav [data-nav=mission]:hover { background: #DC2626; }
        body.desk-view #phone-nav button.is-open { background: #155E75; }
        body.desk-view :is(#phone-top, #phone-mission, #phone-nav, #phone-stack, #phone-sheet, #lage-tabs, #btn-map-options) button:focus-visible, body.desk-view :is(#phone-mission, #btn-map-options):focus-visible { outline: 3px solid #38BDF8; outline-offset: -3px; }
        body.phone-view.phone-wide.desk-view #phone-stack { flex-direction: column; align-items: flex-start; top: .75rem; bottom: auto; right: calc(var(--map-switch-width, 6rem) + 1.2rem); }
        body.desk-view #phone-forces { flex: none; flex-wrap: wrap; gap: .4rem; max-width: 100%; }
        body.desk-view #phone-forces button { gap: .3rem; min-height: 2.4rem; padding: 0 .6rem; font-size: .8rem; }
        body.desk-view #phone-forces button:not(.is-placed):hover { border-color: #FCD34D; }
        body.phone-wide.desk-view #phone-stack > .phone-card { flex: none; max-width: min(40rem, calc(100% - 1.2rem)); }
        body.desk-view .phone-card p { -webkit-line-clamp: 4; }
        body.desk-view #toast-container { right: 5.6rem; }
        body.desk-view .phone-button { min-height: 2.4rem; }
        body.desk-view.right-collapsed.inspector-peek #map-corner { translate: -19.5rem 0; }
        body.phone-view.phone-wide.desk-view.right-collapsed.inspector-peek #phone-stack { right: calc(var(--map-switch-width, 6rem) + 20.7rem); }
        body.desk-view .symbol-map-options label { white-space: nowrap; }
        body.desk-view .symbol-map-options-title { display: none; }
        /* Ein Menü neben der Leiste statt eines Blattes von unten */
        body.desk-view #phone-sheet { justify-content: flex-end; padding: 0 5.3rem .5rem 0; background: rgba(2, 6, 23, .4); }
        body.desk-view #phone-sheet > div { width: 24rem; max-height: calc(100dvh - 1rem); border: 1px solid #334155; border-radius: 1rem; }
        body.desk-view #phone-sheet:has(.phone-row:nth-of-type(8)) > div { width: 44rem; }
        /* Werkzeugleiste: Beschriftung nur, wenn die Karte breit genug ist */
        body.desk-view #board-container { container: karte / inline-size; }
        body.desk-view #drawing-toolbar { bottom: 1.5rem; }
        body.desk-view #drawing-toolbar button:not(.color-swatch) { min-width: 2.4rem; min-height: 2.4rem; justify-content: center; font-size: .78rem; }
        body.desk-view :is(#drawing-toolbar .tool-btn.active, #category-tabs .cat-tab.active) { background: #155E75 !important; border-color: #155E75 !important; }
        @container karte (max-width: 70rem) {
            body.desk-view #drawing-toolbar button > span { display: none; }
            body.desk-view #drawing-toolbar button svg { width: 1.15rem; height: 1.15rem; }
        }
        @container karte (max-width: 42rem) {
            body.desk-view #drawing-toolbar { gap: 0; max-width: 98%; padding-inline: .35rem; }
            body.desk-view #drawing-toolbar button:not(.color-swatch) { min-width: 2.1rem; padding-inline: .3rem; }
        }
        @media (max-width: 1240px) {
            body.phone-view.phone-wide.desk-view { grid-template-columns: 15rem minmax(0, 1fr) 4.9rem; }
            body.desk-view #left-sidebar { width: 15rem; }
            body.desk-view #right-inspector { width: 17rem; }
            body.desk-view.right-collapsed.inspector-peek #map-corner { translate: -17rem 0; }
        }
        /* Zoomstufe und Maßstab unten links, die übrige bisherige Einsatzleiste bleibt ausgeblendet */
        body.phone-view.desk-view #map-hud { display: flex !important; top: auto; right: auto; bottom: .15rem; left: .4rem; }
        body.desk-view #map-hud > :not(:first-child), body.desk-view #map-hud > :first-child > :not(#scale-badge) { display: none !important; }
        body.desk-view #scale-badge { padding: 0 .5rem; font-size: .75rem; line-height: 1.15rem; }
        /* Zeichenauswahl: Karte und Startpunkt eingeklappt */
        #btn-map-options, #lage-tabs { display: none; }
        body.desk-view #btn-map-options { display: flex; align-items: center; gap: .5rem; flex: none; min-height: 2.75rem; padding: 0 .8rem; border-top: 1px solid #334155; color: #E2E8F0; font-size: .85rem; font-weight: 700; }
        #btn-map-options svg:last-child { margin-left: auto; }
        body.desk-view:not(.map-options-open) .symbol-map-options { display: none; }
        body.desk-view.map-options-open #btn-map-options svg:last-child { transform: rotate(180deg); }
        body.desk-view #category-tabs .cat-tab { min-height: 2.1rem; border-radius: .55rem; }
        /* Lage in drei Reitern */
        body.desk-view:has(#inspector-empty-panel:not(.hidden)) #lage-tabs { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: .25rem; width: 100%; padding: .25rem; border: 1px solid #334155; border-radius: .75rem; background: #020617; }
        body.desk-view:has(#inspector-empty-panel:not(.hidden)) :is(#inspector-header-title, #token-count-badge) { display: none; }
        #lage-tabs button { min-height: 2.1rem; border-radius: .55rem; color: #CBD5E1; font-size: .85rem; font-weight: 700; }
        #lage-tabs button[aria-pressed=true] { background: #155E75; color: #FFFFFF; }
        body.desk-view #inspector-empty-panel:not(.hidden) { display: flex; flex-direction: column; gap: .6rem; }
        body.desk-view #inspector-empty-panel > * { flex: none; margin: 0; }
        body.desk-view #inspector-empty-panel .inspector-section { border: 0; background: none; padding: 0; overflow: visible; }
        body.desk-view #inspector-empty-panel .inspector-section-title { display: none; }
        body.desk-view #inspector-empty-panel .inspector-section-body { padding: 0; }
        body.desk-view #inspector-empty-panel .ui-panel { border-color: #334155; border-radius: .9rem; background: #0B1220; }
        body.desk-view[data-lage=lage] #inspector-empty-panel > :not(.inspector-section-situation), body.desk-view[data-lage=kraefte] #inspector-empty-panel > :not(.inspector-section-vehicles), body.desk-view[data-lage=einsatz] #inspector-empty-panel > :is(.inspector-section-situation, .inspector-section-vehicles) { display: none; }
        body.desk-view #inspector-empty-panel .inspector-section-situation { flex: 1 0 auto; display: flex; }
        body.desk-view .inspector-section-situation > .inspector-section-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: .6rem; }
        body.desk-view .inspector-section-situation .ui-panel { margin: 0; }
        body.desk-view .inspector-section-situation .ui-panel:has(#scenario-notes-textarea) { order: 2; }
        body.desk-view .inspector-section-situation .ui-panel:has(#incident-log-list) { flex: 1 0 0; min-height: 16rem; display: flex; flex-direction: column; }
        body.desk-view #incident-log-list { flex: 1 1 0; height: auto !important; min-height: 0 !important; max-height: none !important; resize: none !important; }
        body:is(.phone-view, .desk-view) #vehicle-status-overview { height: auto !important; min-height: 0 !important; max-height: none !important; resize: none !important; }
        /* Lesbar: nichts unter 12 Punkten, Bedienung mindestens 34 Punkte hoch, auf großen Bildschirmen alles etwas größer */
        body.desk-view :is(#left-sidebar, #right-inspector, .fixed.inset-0, #map-corner, #drawing-toolbar) :is([class*="text-[8px]"], [class*="text-[9px]"], [class*="text-[10px]"], [class*="text-[11px]"], .ui-badge, .inspector-zone-label) { font-size: .77rem; }
        body.desk-view #right-inspector :is(input:not([type=checkbox], [type=range]), select, button.ui-btn), body.desk-view #left-sidebar :is(select, input:not([type=checkbox]), .symbol-map-options button) { min-height: 2.15rem; }
        @media (min-width: 1700px) and (min-height: 900px) { html:has(body.desk-view) { font-size: 17.5px; } }
        @media (pointer: coarse) { body.desk-view :is(#phone-top .phone-icon, #phone-forces button, #lage-tabs button, .phone-button, #drawing-toolbar button, .cat-tab, #right-inspector button, .fixed.inset-0 button:not(.dialog-close)) { min-width: 2.75rem; min-height: 2.75rem; } }
        /* Präsentation: nur Einsatz, Zeit und Karte */
        #presentation-bar { display: none; }
        body.presentation-mode :is(#top-navbar, #map-hud) { display: none !important; }
        body.presentation-mode #presentation-bar { display: flex; align-items: center; gap: 1.5rem; flex: none; min-height: 3.75rem; padding: .4rem 1.25rem; background: #1E293B; color: #FFFFFF; }
        body.presentation-mode #presentation-bar.has-mission { background: #B91C1C; }
        #presentation-bar b { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: clamp(1.1rem, 2vw, 2rem); font-weight: 800; }
        #presentation-bar span { flex: 0 99 auto; min-width: 0; overflow: hidden; font-size: clamp(.95rem, 1.35vw, 1.4rem); font-weight: 600; white-space: nowrap; text-overflow: ellipsis; }
        #presentation-bar time { margin-left: auto; font: 700 clamp(1.1rem, 2vw, 2rem) ui-monospace, monospace; }
        #presentation-bar button { flex: none; min-height: 2.75rem; padding: 0 1rem; border: 1px solid rgba(255, 255, 255, .45); border-radius: .75rem; font-size: .95rem; font-weight: 700; }
        #phone-place { width: 100%; min-height: 2.9rem; margin: .3rem 0 .6rem; padding: 0 .9rem; border: 1px solid #475569; border-radius: .75rem; background: #1E293B; color: #F1F5F9; }
    </style>`);

    byId('top-navbar').insertAdjacentHTML('beforebegin', `
        <div id="phone-top"><div class="phone-lines"><b id="phone-role"></b><small id="phone-unit"></small></div><span id="phone-time"></span><button id="phone-pause" type="button" class="phone-icon"></button><button id="phone-help" type="button" class="phone-icon" aria-label="Hilfe">${icon('circle-help', 24)}</button></div>
        <div id="phone-connection" role="status"></div>
        <button id="phone-mission" type="button"></button>
        <div id="presentation-bar"><b></b><span></span><time></time><button type="button">Beenden</button></div>`);
    byId('inspector-header-title').insertAdjacentHTML('beforebegin', '<div id="lage-tabs" role="group" aria-label="Bereich">' + [['lage', 'Lage'], ['kraefte', 'Kräfte'], ['einsatz', 'Einsatz']].map(([key, title]) => `<button type="button" data-lage-tab="${key}">${title}</button>`).join('') + '</div>');
    document.querySelector('.symbol-map-options').insertAdjacentHTML('beforebegin', `<button id="btn-map-options" type="button" aria-expanded="false">${icon('map', 18)}<span>${state.isStudentWindow ? 'Karte' : 'Karte und Startpunkt'}</span>${icon('chevron-up', 18)}</button>`);
    byId('board-container').insertAdjacentHTML('beforeend', '<div id="phone-stack" data-html2canvas-ignore></div>');
    byId('mobile-nav-tabs').insertAdjacentHTML('afterend', '<nav id="phone-nav" aria-label="Bedienung"></nav>');
    body.insertAdjacentHTML('beforeend', '<div id="phone-sheet" class="hidden fixed inset-0 z-[90] bg-slate-950/70 flex" role="dialog" aria-modal="true" aria-labelledby="phone-sheet-title"><div><h2 id="phone-sheet-title"></h2><button id="phone-sheet-close" type="button">Schließen</button><div id="phone-sheet-body"></div></div></div>');

    // Nur bei echten Änderungen schreiben: Safari verwirft sonst einen Klick, und das Wischen in der Reihe bräche ab.
    const written = new WeakMap();
    function write(el, html) {
        if (written.get(el) === html) return;
        written.set(el, html);
        const scroll = el.querySelector('#phone-forces')?.scrollLeft;
        el.innerHTML = html;
        if (scroll) { const forces = el.querySelector('#phone-forces'); if (forces) forces.scrollLeft = scroll; }
        window.lucide?.createIcons();
    }

    // ---- Was gerade möglich ist, abgelesen an den vorhandenen Knöpfen ----
    // off: Grund, warum es im Moment nicht geht
    function actions() {
        if (role() === 'observer') return observerActions();
        const from = (id, reason) => { const el = byId(id); return shown(el) ? { run: () => el.click(), off: el.disabled ? reason(el) : '' } : null; };
        const report = from('btn-communication-report', el => el.title), situation = from('btn-student-status-report', () => 'Derzeit nicht möglich');
        const reinforcement = from('btn-student-realarm', () => text('student-realarm-countdown') || 'Nachalarm läuft bereits');
        const view = name => () => {
            if (desk()) return toggleSide(name === 'symbols' ? 'left' : 'right');
            // Auf dem Tablet schließt erneutes Antippen die Leiste; stehen dort Eigenschaften, erscheint erst die Lage.
            const open = body.dataset.mobileView === name && !(name === 'dispatch' && state.selectedTokenId);
            if (tablet.matches && body.classList.contains('phone-draw')) stopDrawing();
            selectToken(null);
            setMobileView(tablet.matches && open ? 'board' : name);
        };
        const messages = [
            report && { ...report, icon: 'corner-left-up', title: 'Meldung abgeben', note: 'An die vorgesetzte Führungskraft', color: '#34D399' },
            situation && { ...situation, icon: 'message-square-plus', title: 'Neue Lagemeldung', note: 'An die Leitstelle, erscheint im Einsatzprotokoll', color: '#38BDF8' }
        ].filter(Boolean);
        const usable = messages.filter(item => !item.off), list = {};
        if (messages.length) list.report = { icon: 'message-square', title: 'Melden', off: usable.length ? '' : messages[0].off, run: () => usable.length > 1 ? openSheet('Melden', () => rows(messages)) : usable[0].run() };
        const order = from('btn-assignment-create', el => el.title), status = from('btn-student-vehicle-status', () => 'Derzeit nicht möglich');
        if (order) list.order = { ...order, icon: 'clipboard-pen', title: 'Auftrag', note: 'Auftrag erteilen' };
        if (status) list.status = { ...status, icon: 'radio', title: 'Status', note: 'Fahrzeugstatus setzen' };
        if (reinforcement) list.reinforcement = { ...reinforcement, icon: 'radio-tower', title: 'Nachalarm', note: 'Weitere Kräfte anfordern', color: '#F59E0B' };
        list.log = { icon: 'clipboard-list', title: 'Lage & Protokoll', short: 'Lage', note: 'Einsatzdaten, Meldungen und Fahrzeuge', run: view('dispatch') };
        list.log.news = logNews();
        list.symbols = { icon: 'shield', title: 'Zeichen aufstellen', short: 'Zeichen', note: 'Trupps, Führung, Wasser und Gefahren', run: view('symbols') };
        list.draw = { icon: 'pencil', title: 'Zeichnen und messen', note: 'Schläuche, Pfeile, Bereiche, Notizen', off: state.view3dActive ? 'Zeichnen und Messen gehen nur in der 2D-Ansicht.' : '', run: () => tablet.matches && body.classList.contains('phone-draw') ? stopDrawing() : startDrawing() };
        if (desk()) delete list.draw; // die Werkzeugleiste ist immer da
        list.locate = { icon: 'crosshair', title: 'Zur Einsatzstelle', note: 'Karte wieder auf den Einsatz richten', off: missionActive() ? '' : 'Kein laufender Einsatz.', run: () => locateActiveMissionFromHud() };
        list.lock = { icon: state.mapLocked ? 'lock-open' : 'lock', short: state.mapLocked ? 'Lösen' : 'Fixieren', title: state.mapLocked ? 'Karte lösen' : 'Karte fixieren', note: state.mapLocked ? 'Karte lässt sich wieder verschieben' : 'Karte verrutscht beim Aufstellen nicht', run: () => toggleMapLock() };
        list.search = { icon: 'search', title: 'Ort suchen', note: 'Adresse, Straße oder eigener Standort', run: openSearch };
        return role() === 'trainer' ? trainerActions(list) : list;
    }
    // Große Ansicht: Seitenleiste auf oder zu. Stehen rechts Eigenschaften oder gibt es Neues, erscheint erst die Lage.
    function toggleSide(side) {
        const closed = () => body.classList.contains(`${side}-collapsed`), hold = side === 'right' && (state.selectedTokenId || body.dataset.lage !== 'lage' && unreadLog().length);
        if (side === 'right' && (state.selectedTokenId || closed() || hold)) { selectToken(null); showTab('lage'); if (!closed()) return; }
        byId(`btn-panel-${side}`).click();
    }
    function showTab(key) {
        body.dataset.lage = key;
        document.querySelectorAll('[data-lage-tab]').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.lageTab === key)));
        byId('inspector-empty-panel').scrollTop = 0;
        refreshSoon();
    }
    const press = id => () => byId(id).click();
    const submenu = (title, items) => () => openSheet(title, () => rows(items()));
    function trainerActions({ log, symbols, draw, locate, lock, search, order }) {
        const network = shown(byId('network-menu-wrap')), code = text('network-session-code');
        const update = window.planUpdate, updateItem = update?.enabled() && { icon: 'download', title: update.label(), note: update.available() ? 'Neuerungen ansehen und aktualisieren' : update.note(), run: press('btn-open-update') };
        const list = { ...(update?.available() ? { update: { ...updateItem, news: true, color: '#38BDF8' } } : {}), symbols, log };
        if (network) list.people = { icon: 'users', title: 'Teilnehmer', note: '', run: () => openSheet(`Übung ${code}`, peopleSheet) };
        return Object.assign(list, {
            ...(order ? { order } : {}),
            mission: { icon: 'siren', title: 'Neuer Einsatz', note: roomy() ? 'Einsatz vorbereiten und alarmieren' : 'Vorbereiten geht am Notebook oder Tablet besser', run: press('btn-new-mission'), color: '#F87171' },
            ...(draw ? { draw } : {}), locate, search, lock,
            view: { icon: 'eye', title: state.fogStudentView ? 'Alles anzeigen' : 'Sicht der Teilnehmenden', note: `Jetzt: ${text('fog-label')}`, run: press('btn-fog-mode') },
            weather: { icon: 'cloud-sun', title: 'Wind und Wetter', note: `${text('wind-dir-label')}, ${text('weather-label')}`, run: openWeather },
            time: { icon: 'timer', title: 'Einsatzzeit', note: `Tempo ${text('btn-timer-speed')}`, run: submenu('Einsatzzeit', () => [
                { icon: 'gauge', title: 'Tempo wechseln', note: `Jetzt ${text('btn-timer-speed')}`, run: press('btn-timer-speed'), stay: true },
                { icon: 'rotate-ccw', title: 'Zeit zurücksetzen', note: text('scenario-timer'), run: press('btn-timer-reset') }]) },
            scenario: { icon: 'map', title: 'Szenario', note: 'Laden oder speichern', run: submenu('Szenario', () => [
                { icon: 'folder-open', title: 'Szenario laden', note: 'Gespeicherte Lage öffnen', run: press('btn-open-load-modal') },
                { icon: 'save', title: 'Szenario speichern', note: 'Aktuelle Lage sichern', run: press('btn-open-save-modal') }]) },
            ...(roomy() ? {
                ...(shown(byId('btn-open-student-window')) ? { observe: { icon: 'external-link', title: 'Teilnehmer beobachten', note: 'Öffnet ein eigenes Fenster', run: press('btn-open-student-window') } } : {}),
                camera: { icon: 'cast', title: 'Kartenausschnitt übertragen', note: 'Teilnehmende sehen denselben Ausschnitt', run: press('btn-sync-student-camera') },
                picture: { icon: 'camera', title: 'Lagebild speichern', note: 'Karte als Bild (PNG)', run: press('btn-export-png-header') },
                present: { icon: 'maximize-2', title: 'Präsentation', note: 'Große Karte für Beamer, ohne verdeckte Zeichen', run: press('btn-presentation-mode') }
            } : {}),
            debriefs: { icon: 'history', title: 'Debriefings', note: 'Gespeicherte Übungen ansehen', run: press('btn-open-debrief-archive') },
            admin: { icon: 'settings', title: 'Verwaltung', note: roomy() ? 'Einheiten, Fahrzeugtypen, Zeichen, Stichworte' : 'Am Notebook oder Tablet bequemer', run: submenu('Verwaltung', () => [
                { icon: 'network', title: 'Einheiten & Führung', note: 'Fahrzeuge, Einheiten, Funktionen', run: press('btn-open-organization') },
                { icon: 'truck', title: 'Fahrzeugtypen', note: 'Symbole und Maße', run: press('btn-open-vehicle-types') },
                { icon: 'shapes', title: 'Taktische Zeichen', note: 'Eigene Zeichen', run: press('btn-open-tactical-symbol-types') },
                { icon: 'siren', title: 'Alarmstichworte', note: 'Kategorien, Stufen und Schnellwahl', run: press('btn-open-alarm-keywords') },
                updateItem].filter(Boolean)) },
            help: { icon: 'circle-help', title: 'Hilfe', note: 'Hilfe und Handbuch', run: openHelp },
            end: { icon: 'circle-stop', title: 'Einsatz beenden', note: 'Mit Auswahl zum Debriefing', off: missionActive() ? '' : 'Kein laufender Einsatz.', run: press('btn-end-mission'), color: '#F87171' }
        });
    }
    function observerActions() {
        return {
            watch: { icon: 'users', title: 'Teilnehmer', note: '', run: () => openSheet('Wen beobachten?', watchSheet) },
            protocol: { icon: 'clipboard-list', title: 'Protokoll', note: '', news: logNews(), run: () => openSheet('Einsatzprotokoll', () => ({ html: `<div class="phone-log">${byId('incident-log-list').innerHTML}</div>` })) },
            mission: { icon: 'siren', title: 'Einsatz', note: '', run: openMission }
        };
    }
    // Windstärke und Temperatur mit − und +, der Rest als Zeilen. Die Knöpfe lösen die im Wettermenü aus.
    const openWeather = () => openSheet('Wind und Wetter', () => {
        const content = rows(weatherItems());
        const step = (name, value, symbol, less, more) => {
            const knob = (id, sign) => { content.items.push({ run: press(id), stay: true }); return `<button type="button" data-row="${content.items.length - 1}" aria-label="${escapeHtml(byId(id).title)}">${sign}</button>`; };
            return `<div class="phone-step">${icon(symbol, 24)}<span><b>${name}</b><small>${escapeHtml(text(value))}</small></span>${knob(less, '−')}${knob(more, '+')}</div>`;
        };
        content.html = step('Windstärke', 'wind-speed-value', 'wind', 'btn-wind-weaker', 'btn-wind-stronger') + step('Temperatur', 'temperature-value', 'thermometer', 'btn-temperature-down', 'btn-temperature-up') + content.html;
        return content;
    });
    function weatherItems() {
        return [{ icon: 'compass', title: 'Wind drehen', note: `Jetzt ${text('wind-dir-label')}`, run: press('wind-widget'), stay: true },
            ...WEATHER_OPTIONS.map((option, index) => ({ icon: option.icon, title: option.label, note: option.id === state.weatherId ? 'Aktuelle Wetterlage' : option.desc, color: option.id === state.weatherId ? '#FCD34D' : '', stay: true, run: () => byId('weather-options-list').children[index].click() }))];
    }
    // Verbindung und Teilnehmende; Antippen öffnet die Rollenzuweisung
    function peopleSheet() {
        const content = rows([...byId('network-participant-list').querySelectorAll('[data-role-participant]')].map(source => {
            const id = source.dataset.roleParticipant, connected = source.dataset.roleConnected === 'true';
            return { icon: connected ? 'user-check' : 'user-x', title: source.dataset.roleUsername, note: (window.planRoleAssignments?.labelForParticipant?.(id) || 'keine Führungsfunktion') + (connected ? '' : ' · getrennt'), color: connected ? '#34D399' : '#FBBF24', run: () => byId('network-participant-list').querySelector(`[data-role-participant="${CSS.escape(id)}"]`)?.click() };
        }));
        content.html = facts([['Verbindung', text('network-connection-text')]]) + (content.html || facts([['Teilnehmende', 'Noch niemand beigetreten']]));
        return content;
    }
    function watchSheet() {
        const select = byId('observer-participant-select');
        const content = rows([...select.options].filter(option => option.value).map(({ value, textContent }) => ({ icon: value === select.value ? 'eye' : 'user', title: textContent, note: value === select.value ? 'Wird beobachtet' : 'Antippen zum Beobachten', color: value === select.value ? '#FCD34D' : '', run: () => { select.value = value; select.dispatchEvent(new Event('change')); } })));
        if (!content.items.length) content.html = facts([['Teilnehmende', 'Noch niemand beigetreten']]);
        return content;
    }
    // Drei feste Plätze und „Mehr“, auf dem Tablet alles Häufige; was eine Rolle nicht darf, rückt nach.
    const TABLET_NAV = { trainer: ['mission', 'order', 'symbols', 'draw', 'log', 'people', 'weather', 'view', 'lock'], student: ['report', 'order', 'status', 'reinforcement', 'symbols', 'draw', 'log', 'lock'] };
    const DESK_NAV = { trainer: ['mission', 'order', 'symbols', 'log', 'people', 'view', 'lock', 'search'], student: ['report', 'order', 'status', 'reinforcement', 'symbols', 'log', 'lock', 'search'] };
    const NAV_LABELS = { draw: 'Zeichnen', weather: 'Wetter', view: 'Sicht', search: 'Suchen' };
    const roomyNav = () => (desk() ? DESK_NAV : TABLET_NAV)[role()];
    const navItems = list => roomy() && roomyNav() ? roomyNav().filter(key => list[key]) : (role() === 'observer' ? ['watch', 'protocol', 'mission'] : role() === 'trainer' ? ['symbols', 'log', 'people'] : ['report', 'order', 'status', 'symbols', 'log']).filter(key => list[key]).slice(0, 3);
    const missionActive = () => shown(byId('hud-active-mission-state'));

    // ---- Neues im Einsatzprotokoll ----
    // Punkt am Knopf, solange Meldungen, Aufträge oder Nachalarme von anderen ungelesen sind. Statuswechsel und bloße
    // Bestätigungen zählen nicht, sonst leuchtete er ständig. Gilt nur für dieses Fenster und übersteht ein Neuladen.
    const LOG_NEWS = ['status', 'alarmlevel', 'realarm', 'controlcenter', 'communication_report', 'ASSIGNMENT_CREATED', 'ASSIGNMENT_COMPLETED'];
    const seenKey = `ffw_protokoll_gelesen_${NETWORK_SESSION_CODE || 'lokal'}`;
    let seenLog = new Set();
    try { seenLog = new Set(JSON.parse(sessionStorage.getItem(seenKey) || '[]')); } catch (_) {}
    const logKey = entry => entry.id ? [entry.type, entry.id, entry.assignmentEvent].join('|') : [entry.type, entry.time, entry.text, entry.to].join('|');
    const ownLog = entry => role() !== 'observer' && (entry.actor === currentActorName() || role() === 'trainer' && !!(entry.type === 'controlcenter' || entry.sourceKind || entry.sourceActor));
    const unreadLog = () => state.incidentLog.filter(entry => LOG_NEWS.includes(entry.assignmentEvent || entry.type) && !ownLog(entry) && !seenLog.has(logKey(entry)));
    const logOpen = () => role() === 'observer' ? shown(byId('phone-sheet')) && text('phone-sheet-title') === 'Einsatzprotokoll' : !state.selectedTokenId && (desk() ? !body.classList.contains('right-collapsed') && body.dataset.lage === 'lage' : body.dataset.mobileView === 'dispatch');
    function logNews() {
        const unread = unreadLog();
        if (unread.length && logOpen()) {
            unread.forEach(entry => seenLog.add(logKey(entry)));
            try { sessionStorage.setItem(seenKey, JSON.stringify([...seenLog])); } catch (_) {}
            return false;
        }
        // Bei der Übungsleitung auch, solange in „Offen“ etwas auf sie wartet.
        return unread.length > 0 || role() === 'trainer' && !logOpen() && window.planCommunication.openForTrainer() > 0;
    }
    const newsDot = '<span class="phone-news" role="img" aria-label="Neue Einträge"></span>';

    // ---- Blatt von unten ----
    let sheetActions = [], sheetContent = null; // sheetContent liefert den Inhalt neu, solange das Blatt offen ist
    const rows = items => ({ items, html: items.map((item, index) => `<button type="button" class="phone-row${item.off ? ' is-off' : ''}" data-row="${index}"><span${item.color && !item.off ? ` style="color:${item.color}"` : ''}>${icon(item.icon, 24)}</span><span><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.off || item.note)}</small></span>${item.news ? newsDot : ''}</button>`).join('') });
    const facts = list => list.filter(([, value]) => value).map(([name, value]) => `<div class="phone-fact"><small>${escapeHtml(name)}</small><span>${escapeHtml(value)}</span></div>`).join('');
    function fillSheet() {
        const { items = [], html = '' } = sheetContent();
        sheetActions = items;
        write(byId('phone-sheet-body'), html);
    }
    function openSheet(title, content) {
        sheetContent = content;
        byId('phone-sheet-title').textContent = title;
        fillSheet();
        byId('phone-sheet').classList.remove('hidden');
        byId('phone-sheet').firstElementChild.scrollTop = 0;
    }
    const closeSheet = () => byId('phone-sheet').classList.add('hidden');
    function runAction(item) {
        if (!item) return;
        if (item.off) { showToast(item.off, 'info'); return; }
        if (item.stay) { item.run(); refreshSoon(); return; }
        closeSheet();
        item.run();
    }
    const weather = () => [['Wind', text('wind-dir-label')], ['Wetter', text('weather-label')]];
    function openMore() {
        openSheet('Mehr', () => { const list = actions(), inNav = navItems(list); return rows(Object.keys(list).filter(key => !inNav.includes(key)).map(key => list[key])); });
    }
    const openMission = () => openSheet('Einsatz', missionSheet);
    function missionSheet() {
        // Die Übungsleitung stellt der Meldung Stichwort, Ort und Zeit voran; die stehen hier schon.
        const notes = byId('scenario-notes-textarea').value.trim(), marker = 'Einsatzmeldung / Lage:';
        const dispatch = canonicalDispatch(state.dispatch), content = role() === 'observer' ? { html: '' } : rows([role() === 'trainer' && { ...actions().weather, title: 'Wind und Wetter ändern', note: 'Richtung, Stärke, Temperatur und Wetterlage' }, actions().locate].filter(Boolean));
        content.html = facts([['Stichwort', missionActive() ? text('hud-keyword-badge') : 'Kein laufender Einsatz'], ['Adresse', dispatch.address], ['Alarmzeit', dispatch.datetime ? formatGermanDateTime(dispatch.datetime) : ''], ['Einsatzmeldung', notes.startsWith('ALARMIERUNG (') && !notes.includes(marker) ? '' : notes.split(marker).pop().trim()], ...weather()]) + content.html;
        return content;
    }
    function openSearch() {
        openSheet('Ort suchen', () => {
            const content = rows([
                { icon: 'search', title: 'Suchen', note: 'Karte auf die Adresse richten', run: () => { byId('location-search-input').value = byId('phone-place').value; byId('btn-search-location').click(); } },
                { icon: 'locate-fixed', title: 'Eigener Standort', note: 'Ohne Freigabe die Wache', run: press('btn-gps-locate') }]);
            content.html = `<input id="phone-place" type="search" enterkeyhint="search" autocomplete="off" aria-label="Ort, Straße oder Adresse" placeholder="Ort, Straße oder Adresse">${content.html}`;
            return content;
        });
    }
    function openHelp() {
        const trainer = role() === 'trainer', kind = trainer ? 'trainer' : 'student';
        openSheet('Hilfe', () => rows([{ icon: 'circle-help', title: trainer ? 'Hilfe für die Übungsleitung' : 'Hilfe für Teilnehmende', note: 'Öffnet sich in einem neuen Tab', run: press(`btn-help-${kind}`) }, { icon: 'book-open', title: 'Handbuch', note: 'PDF in einem neuen Tab', run: press(`btn-manual-${kind}`) }, { icon: 'signpost', title: 'Rundgang', note: 'Zeigt die wichtigsten Stellen, etwa 2 Minuten', run: () => window.planTour?.start() }]));
    }
    function openOrder() {
        openSheet('Aktueller Auftrag', () => ({ html: facts([[text('assignment-current-source'), byId('assignment-current-text').textContent]]) + rows([{ icon: 'check', title: 'Erledigt melden', note: 'Mit kurzer Rückmeldung', color: '#34D399' }]).html, items: [{ run: () => byId('assignment-current-complete').click() }] }));
    }

    // ---- Zeichnen ----
    function startDrawing() { selectToken(null); setMobileView('board'); body.classList.add('phone-draw'); refresh(); }
    function stopDrawing() { setActiveTool('select'); selectDrawing(null); body.classList.remove('phone-draw'); refresh(); }

    // ---- Anzeige ----
    function stackMarkup() {
        const card = (small, main, buttons, id = '') => `<div class="phone-card"${id}><div class="phone-lines"><small>${escapeHtml(small)}</small><p>${escapeHtml(main)}</p></div>${buttons}</div>`;
        const button = (act, label, green) => `<button type="button" class="phone-button${green ? ' is-green' : ''}" data-act="${act}">${label}</button>`;
        const pending = state.pendingSymbolPlacement;
        if (pending) return card(desk() ? 'Auf die Karte klicken, Esc bricht ab' : 'Auf die Karte tippen', pending.customProps?.label || resolveSymbolDefinition(pending.symbolId)?.name || 'Zeichen', button('cancel', 'Abbrechen'));
        if (body.classList.contains('phone-draw')) return button('draw-done', 'Fertig', true);
        const token = role() !== 'observer' && state.selectedTokenId && state.tokens.find(item => item.uid === state.selectedTokenId);
        if (token && !desk() && !(tablet.matches && body.dataset.mobileView === 'dispatch')) return card('Ausgewählt', token.label || tokenSymbolDefinition(token)?.name || 'Zeichen', button('properties', 'Eigenschaften'));
        const order = shown(byId('assignment-current-hud')) ? `<div class="phone-card"><button type="button" class="phone-lines" data-act="order"><small>${escapeHtml(text('assignment-current-source').split(' · ')[0].replace(/^Von/, 'Auftrag von'))}</small><p>${escapeHtml(byId('assignment-current-text').textContent)}</p></button>${role() === 'observer' ? '' : button('order-done', 'Erledigt', true)}</div>` : '';
        const forces = missionActive() ? [...byId('hud-alarmed-units-bar').children].map((source, index) => {
            const parts = text2(source).match(/^(\S+)\s+(.*?)\s+(S\d)$/);
            return `<button type="button" data-force="${index}"${source.disabled ? ' class="is-placed"' : ''}>${parts ? `<b>${escapeHtml(parts[1])}</b>${escapeHtml(parts[2])}<em>${parts[3]}</em>` : escapeHtml(text2(source))}</button>`;
        }).join('') : '';
        const reinforcement = shown(realarmSource()) ? `<div class="phone-alarm" role="status">${icon('radio-tower', 18)}Nachalarm unterwegs<b aria-hidden="true"></b></div>` : '';
        const row = forces ? `<div id="phone-forces">${forces}</div>` : '';
        return desk() ? row + reinforcement + order : reinforcement + order + row;
    }
    const realarmSource = () => byId(role() === 'observer' ? 'observer-realarm-countdown' : 'student-realarm-countdown');
    const text2 = el => [...el.childNodes].map(node => node.textContent.trim()).filter(Boolean).join(' ').replace(/\s+/g, ' ');

    const headings = {
        student() {
            const own = window.planRoleAssignments?.own?.(), label = own ? window.planRoleAssignments.labelForParticipant(window.planRoleNetwork.senderId()) : '', [name, ...unit] = label.split(' · ');
            return [own ? name : 'Teilnehmende', escapeHtml(unit.join(' · ') || window.planRoleNetwork?.username?.() || 'Noch keine Führungsrolle')];
        },
        trainer() {
            const code = text('network-session-code'), count = byId('network-participant-list').querySelectorAll('[data-role-connected="true"]').length;
            const dot = /emerald/.test(byId('network-menu-dot').className) ? '#34D399' : /red/.test(byId('network-menu-dot').className) ? '#F87171' : '#FBBF24';
            return ['Übungsleitung', shown(byId('network-menu-wrap')) ? `<span class="phone-dot" style="background:${dot}"></span>${escapeHtml(code)} · ${count} dabei` : 'Einzelplatz'];
        },
        observer() {
            const select = byId('observer-participant-select');
            return ['Beobachtung', escapeHtml(select.value ? select.selectedOptions[0].textContent : 'Noch niemand ausgewählt')];
        }
    };
    let shownLayout = '';
    function refresh() {
        const on = (narrow.matches || wide.matches || large.matches) && !body.classList.contains('presentation-mode'), kind = role();
        const layout = on ? `${kind}${wide.matches ? ' quer' : tablet.matches ? ' tablet' : desk() ? ' gross' : ''}` : '';
        if (layout !== shownLayout) {
            const sameRole = layout.split(' ')[0] === shownLayout.split(' ')[0];
            shownLayout = layout;
            body.classList.toggle('phone-view', on);
            body.classList.toggle('phone-wide', on && (wide.matches || roomy()));
            body.classList.toggle('tablet-view', on && roomy());
            body.classList.toggle('desk-view', on && desk());
            if (desk()) { body.classList.remove('phone-draw'); body.dataset.mobileView = 'board'; }
            body.dataset.phoneRole = on ? kind : '';
            if (!sameRole) { body.classList.remove('phone-draw'); closeSheet(); }
        }
        if (on) showRole(kind); else if (body.classList.contains('presentation-mode')) showPresentation();
        fitMap();
    }
    function showPresentation() {
        const [keyword, address, time] = byId('presentation-bar').children, set = (el, value) => { if (el.textContent !== value) el.textContent = value; };
        byId('presentation-bar').classList.toggle('has-mission', missionActive());
        set(keyword, missionActive() ? text('hud-keyword-badge') : 'Kein laufender Einsatz');
        set(address, missionActive() ? text('hud-address-text') : '');
        set(time, text('scenario-timer'));
    }
    // Ändert sich die Höhe der Karte, sofort im selben Bild umrechnen, sonst stehen die Zeichen kurz versetzt.
    function fitMap() {
        if (!state.map) return;
        const box = state.map.getContainer(), size = state.map.getSize();
        if (!box.clientWidth || (box.clientWidth === size.x && box.clientHeight === size.y)) return;
        state.map.invalidateSize();
        renderTacticalGrid(); resizeDrawCanvas(); updateGeoAnchoredOverlays();
    }
    function showRole(kind) {
        const heading = headings[kind]();
        write(byId('phone-role'), escapeHtml(heading[0]));
        write(byId('phone-unit'), heading[1]);
        byId('phone-help').hidden = kind === 'trainer';
        const pause = byId('phone-pause'), paused = !state.timerRunning;
        pause.hidden = kind !== 'trainer';
        pause.classList.toggle('is-paused', paused && missionActive());
        pause.setAttribute('aria-label', paused ? 'Einsatzzeit starten' : 'Einsatzzeit anhalten');
        write(pause, icon(paused ? 'play' : 'pause', 22));
        byId('phone-time').textContent = text('scenario-timer');
        const banner = byId('network-connection-banner'), offline = shown(banner);
        body.classList.toggle('phone-offline', offline);
        if (offline) byId('phone-connection').textContent = banner.textContent.replace(/\s+/g, ' ').trim();
        const view = body.dataset.mobileView, onMap = roomy() || view === 'board', mission = byId('phone-mission');
        mission.classList.toggle('has-mission', onMap && missionActive());
        const lines = (main, small) => `<span class="phone-lines"><b>${escapeHtml(main)}</b>${small ? `<small>${escapeHtml(small)}</small>` : ''}</span>`;
        write(mission, onMap
            ? (missionActive() ? lines(text('hud-keyword-badge'), text('hud-address-text')) : lines('Kein laufender Einsatz', kind === 'trainer' ? roomy() ? '„Neuer Einsatz“ oder unter „Mehr“ ein Szenario laden' : 'Neuer Einsatz oder Szenario unter „Mehr“' : 'Der Alarm erscheint hier von selbst')) 
                + (roomy() ? `<span id="phone-weather">${icon('wind', 18)}${escapeHtml(text('wind-dir-label'))}${icon('cloud-sun', 18)}${escapeHtml(text('weather-label'))}</span>` : '') + icon('chevron-down', 20)
            : icon('arrow-left', 20) + lines('Zurück zur Karte', ''));
        const list = actions(), sides = desk() ? [!body.classList.contains('left-collapsed') && 'symbols', !body.classList.contains('right-collapsed') && 'log'] : [{ symbols: 'symbols', dispatch: 'log' }[view]];
        const open = !roomy() ? [] : [...sides, body.classList.contains('phone-draw') && 'draw', state.mapLocked && 'lock', state.fogStudentView && 'view'];
        write(byId('phone-nav'), navItems(list).map(key => `<button type="button" data-nav="${key}" class="${[list[key].off && 'is-off', open.includes(key) && 'is-open'].filter(Boolean).join(' ')}">${icon(list[key].icon, 23)}${roomy() && NAV_LABELS[key] || list[key].short || list[key].title}${list[key].news ? newsDot : ''}</button>`).join('') + (Object.keys(list).length > 3 ? `<button type="button" data-nav="more">${icon('ellipsis', 23)}Mehr${Object.keys(list).some(key => list[key].news && !navItems(list).includes(key)) ? newsDot : ''}</button>` : ''));
        const drawing = body.classList.contains('phone-draw') || state.pendingSymbolPlacement;
        write(byId('phone-stack'), stackMarkup() + (tablet.matches && kind !== 'observer' && !drawing ? `<button type="button" class="phone-button phone-undo" data-act="undo" aria-label="Rückgängig" title="Letzten eigenen Schritt rückgängig machen">${icon('undo-2', 22)}</button>` : ''));
        const seconds = byId('phone-stack').querySelector('.phone-alarm b'), left = seconds && (text(realarmSource().id).match(/\d+\s*s/) || [''])[0];
        if (seconds && seconds.textContent !== left) seconds.textContent = left;
        if (shown(byId('phone-sheet'))) fillSheet();
    }
    let frame = null;
    window.addEventListener('plan-update', () => refreshSoon());
    const refreshSoon = () => { frame ??= requestAnimationFrame(() => { frame = null; refresh(); }); };

    byId('phone-help').addEventListener('click', openHelp);
    byId('phone-pause').addEventListener('click', () => byId('btn-timer-toggle').click());
    byId('phone-mission').addEventListener('click', () => { if (roomy() || body.dataset.mobileView === 'board') openMission(); else setMobileView('board'); });
    byId('phone-nav').addEventListener('click', event => {
        const key = event.target.closest('[data-nav]')?.dataset.nav;
        if (key === 'more') openMore(); else if (key) runAction(actions()[key]);
    });
    byId('lage-tabs').addEventListener('click', event => { const key = event.target.closest('[data-lage-tab]')?.dataset.lageTab; if (key) showTab(key); });
    byId('btn-map-options').addEventListener('click', event => event.currentTarget.setAttribute('aria-expanded', String(body.classList.toggle('map-options-open'))));
    byId('presentation-bar').querySelector('button').addEventListener('click', () => byId('btn-presentation-mode').click());
    byId('phone-sheet').addEventListener('click', event => {
        const row = event.target.closest('[data-row]');
        if (row) runAction(sheetActions[Number(row.dataset.row)]);
        else if (event.target === byId('phone-sheet')) closeSheet();
    });
    byId('phone-sheet').addEventListener('keydown', event => { if (event.key === 'Enter' && event.target.id === 'phone-place') { event.preventDefault(); event.target.blur(); runAction(sheetActions[0]); } });
    byId('phone-sheet-close').addEventListener('click', closeSheet);
    byId('phone-stack').addEventListener('click', event => {
        const force = event.target.closest('[data-force]'), act = event.target.closest('[data-act]')?.dataset.act;
        const source = force && byId('hud-alarmed-units-bar').children[Number(force.dataset.force)];
        if (source?.disabled) showToast('Dieses Fahrzeug steht schon auf der Karte.', 'info'); else source?.click();
        if (act === 'cancel') cancelSymbolPlacement(false);
        if (act === 'draw-done') stopDrawing();
        if (act === 'undo') byId('btn-undo-draw').click();
        if (act === 'properties') setMobileView('dispatch');
        if (act === 'order') openOrder();
        if (act === 'order-done') byId('assignment-current-complete').click();
        refreshSoon();
    });

    // Bildschirmtastatur: iPhones verkleinern die Seite nicht. Dialoge rücken darüber, damit „Senden“ erreichbar bleibt.
    const visible = window.visualViewport;
    const fitKeyboard = () => {
        const covered = active() && visible.scale < 1.05 ? Math.max(0, Math.round(window.innerHeight - visible.height - visible.offsetTop)) : 0, keyboard = covered > 80;
        body.classList.toggle('phone-typing', keyboard);
        body.style.setProperty('--phone-keyboard', keyboard ? `${covered}px` : '0px');
        if (keyboard) body.style.setProperty('--phone-visible', `${Math.round(visible.height)}px`); else body.style.removeProperty('--phone-visible');
    };
    ['resize', 'scroll'].forEach(type => visible?.addEventListener(type, fitKeyboard));

    // Quellen beobachten statt jede Stelle anzufassen, die etwas ändert.
    const watch = new MutationObserver(refreshSoon), content = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'disabled', 'title'] };
    ['map-hud', 'scenario-timer', 'inspector-selected-panel', 'lock-map-text', 'inspector-type-name', 'btn-timer-toggle', 'btn-timer-speed', 'wind-dir-label', 'weather-label', 'fog-label', 'network-menu-wrap', 'observer-controls', 'incident-log-list'].forEach(id => watch.observe(byId(id), content));
    watch.observe(byId('board-container'), { attributes: true, attributeFilter: ['class'] }); // Aufstellen begonnen oder beendet
    new MutationObserver(records => {
        records.forEach(({ addedNodes }) => addedNodes.forEach(node => { if (/^(participant-role-badge|network-connection-banner)$/.test(node.id)) watch.observe(node, content); }));
        refreshSoon();
    }).observe(body, { childList: true, attributes: true, attributeFilter: ['class', 'data-mobile-view'] });
    const banner = byId('network-connection-banner');
    if (banner) watch.observe(banner, content);
    [narrow, wide, tablet, large].forEach(query => query.addEventListener('change', refreshSoon));
    window.addEventListener('plan-role-message', refreshSoon);
    window.addEventListener('plan-trainer-open-changed', refreshSoon);
    window.lucide?.createIcons();
    showTab('lage');
})();
