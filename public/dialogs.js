// Einheitliches Schließen aller Dialoge: gleiches × oben rechts, Esc-Taste und Rückfrage bei ungespeicherten Eingaben.
// Neue Dialoge hier eintragen. Dialoge ohne Eintrag (Alarmierung, eingehende Aufträge und Meldungen) müssen bestätigt
// werden und lassen sich weder mit × noch mit Esc schließen.
(function () {
    'use strict';
    // close: vorhandener Knopf, der den Dialog schließt; eingabe: Eingaben gehen beim Schließen verloren
    const DIALOGS = {
        'save-scenario-modal': { close: 'btn-close-save-modal' },
        'scenarios-modal': { close: 'btn-close-modal' },
        'new-mission-modal': { close: 'btn-close-mission-x', eingabe: true, klicks: '#nm-hazard-selector button, #nm-editor-map, #nm-preview-map' },
        'nm-replace-confirm-modal': { close: 'btn-nm-replace-cancel' },
        'student-vehicle-status-modal': { close: 'btn-cancel-vehicle-status' },
        'student-status-report-modal': { close: 'btn-cancel-status-report', eingabe: true },
        'student-realarm-modal': { close: 'btn-close-realarm' },
        'scenario-notes-popup': { close: 'btn-close-scenario-notes-popup' },
        'control-center-compose-modal': { close: 'btn-cancel-control-center-message', eingabe: true },
        'trainer-situation-report-modal': { close: 'btn-cancel-trainer-situation-report', eingabe: true },
        'control-center-image-viewer': { close: 'btn-close-control-center-image-viewer' },
        'end-exercise-choice-modal': { close: 'end-choice-cancel' },
        'debrief-archive-modal': { close: 'debrief-archive-close' },
        'vehicle-types-modal': { close: 'btn-close-vehicle-types', eingabe: true },
        'tactical-symbol-types-modal': { close: 'btn-close-tactical-symbol-types', eingabe: true },
        'organization-modal': { close: 'organization-close' },
        'organization-vehicle-modal': { close: 'organization-vehicle-cancel', eingabe: true },
        'organization-unit-modal': { close: 'organization-unit-cancel', eingabe: true },
        'alarm-keywords-modal': { close: 'alarm-keywords-close' },
        'alarm-keyword-edit-modal': { close: 'alarm-keyword-edit-cancel', eingabe: true },
        'organization-role-modal': { close: 'organization-role-cancel' },
        'assignment-compose-modal': { close: 'assignment-compose-cancel', eingabe: true },
        'assignment-complete-modal': { close: 'assignment-complete-cancel', eingabe: true },
        'communication-report-modal': { close: 'communication-report-cancel', eingabe: true },
        'exploration-library-modal': { close: 'exploration-library-close' },
        'exploration-viewer': { close: 'exploration-viewer-close' },
        'update-modal': { close: 'update-close' },
        'phone-sheet': { close: 'phone-sheet-close' },
        'confirm-dialog': { close: 'confirm-dialog-cancel' }
    };
    const CROSS = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
    const entries = new WeakMap(); // Dialog -> { fields: Feld -> Wert vor der ersten Änderung, clicked, submitted }
    const entryOf = modal => { if (!entries.has(modal)) entries.set(modal, { fields: new Map(), clicked: false, submitted: false }); return entries.get(modal); };
    const isOpen = modal => !modal.classList.contains('hidden') && modal.getClientRects().length > 0;
    const valueOf = field => field.type === 'checkbox' || field.type === 'radio' ? field.checked : field.value;

    function prepare(modal) {
        const config = DIALOGS[modal.id];
        if (!config || modal.dataset.dialogReady) return;
        const known = document.getElementById(config.close);
        if (!known) return;
        modal.dataset.dialogReady = '1';
        const panel = known.parentElement === modal ? modal : modal.firstElementChild;
        let cross = known;
        if (/^Abbrechen$/.test(known.textContent.trim())) {
            // Dialog hat nur „Abbrechen“: × ergänzen, das dasselbe tut
            cross = document.createElement('button');
            cross.type = 'button';
            cross.addEventListener('click', () => known.click());
            panel.firstElementChild.after(cross);
        }
        cross.className = 'dialog-close';
        cross.innerHTML = CROSS;
        cross.title = 'Schließen (Esc)';
        cross.setAttribute('aria-label', 'Schließen');
        if (panel !== modal) panel.classList.add('dialog-panel');
        // Nach dem Schließen beginnt der nächste Aufruf ohne alte Eingaben
        new MutationObserver(() => { if (modal.classList.contains('hidden')) entries.delete(modal); }).observe(modal, { attributes: true, attributeFilter: ['class'] });
    }

    function hasUnsavedInput(modal) {
        if (!DIALOGS[modal.id]?.eingabe || !entries.has(modal)) return false;
        const entry = entryOf(modal);
        // Nach dem Absenden gilt alles als gespeichert, solange keine Fehlermeldung zu sehen ist
        if (entry.submitted && ![...modal.querySelectorAll('[role=alert]')].some(e => e.offsetParent)) return false;
        return entry.clicked || [...entry.fields].some(([field, before]) => field.isConnected && field.offsetParent && valueOf(field) !== before);
    }

    async function requestClose(modal) {
        if (hasUnsavedInput(modal) && !await ask({ title: 'Eingaben verwerfen?', text: 'Die Eingaben in diesem Dialog sind noch nicht gespeichert und gehen beim Schließen verloren.', confirm: 'Verwerfen', cancel: 'Weiter bearbeiten' })) return;
        entries.delete(modal);
        document.getElementById(DIALOGS[modal.id].close).click();
    }

    const topDialog = () => [...document.querySelectorAll('.fixed.inset-0')].filter(isOpen)
        .reduce((top, e) => !top || Number(getComputedStyle(e).zIndex) >= Number(getComputedStyle(top).zIndex) ? e : top, null);

    window.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        const modal = topDialog();
        if (!modal || !DIALOGS[modal.id]) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        requestClose(modal);
    }, true);
    document.addEventListener('click', event => {
        const modal = event.target.closest?.('.fixed.inset-0');
        if (!modal || !DIALOGS[modal.id]) return;
        if (event.target.closest('.dialog-close') && hasUnsavedInput(modal)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            requestClose(modal);
        } else if (DIALOGS[modal.id].klicks && event.target.closest(DIALOGS[modal.id].klicks)) entryOf(modal).clicked = true;
    }, true);
    const rememberField = event => {
        const field = event.target, modal = field.closest?.('.fixed.inset-0');
        if (!modal || !DIALOGS[modal.id]?.eingabe || !field.matches('input, textarea, select') || field.type === 'search') return;
        const fields = entryOf(modal).fields;
        if (!fields.has(field)) fields.set(field, valueOf(field));
    };
    // Vor der Änderung merken: Fokus für Textfelder und Listen, Drücken für Kästchen (Safari gibt ihnen keinen Fokus)
    document.addEventListener('focusin', rememberField);
    document.addEventListener('pointerdown', event => { const field = event.target.closest?.('label')?.control || event.target; if (field.closest?.('.fixed.inset-0')) rememberField({ target: field }); }, true);
    document.addEventListener('input', event => { const modal = event.target.closest?.('.fixed.inset-0'); if (modal && entries.has(modal)) entryOf(modal).submitted = false; });
    document.addEventListener('submit', event => { const modal = event.target.closest?.('.fixed.inset-0'); if (modal) entryOf(modal).submitted = true; }, true);

    // Rückfrage im Stil der Anwendung; liefert true bei Bestätigung
    let answer = null;
    function ask({ title, text, confirm, cancel = 'Abbrechen' }) {
        answer?.(false);
        const modal = document.getElementById('confirm-dialog');
        document.getElementById('confirm-dialog-title').textContent = title;
        document.getElementById('confirm-dialog-text').textContent = text;
        document.getElementById('confirm-dialog-ok').textContent = confirm;
        document.getElementById('confirm-dialog-cancel').textContent = cancel;
        modal.classList.remove('hidden');
        document.getElementById('confirm-dialog-cancel').focus();
        return new Promise(resolve => { answer = value => { answer = null; modal.classList.add('hidden'); resolve(value); }; });
    }

    document.body.insertAdjacentHTML('beforeend', `<div id="confirm-dialog" class="hidden fixed inset-0 z-[10200] bg-slate-950/85 p-4 flex items-center justify-center" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <div class="w-full max-w-md bg-slate-900 border border-slate-600 rounded-2xl shadow-2xl overflow-hidden">
            <div class="px-5 py-4 bg-slate-950 border-b border-slate-800"><h2 id="confirm-dialog-title" class="text-base font-extrabold text-white"></h2></div>
            <p id="confirm-dialog-text" class="p-5 text-sm text-slate-200"></p>
            <div class="px-5 py-3 bg-slate-950 border-t border-slate-800 flex justify-end gap-2">
                <button id="confirm-dialog-cancel" type="button" class="bg-slate-800 border border-slate-600 text-slate-200 px-4 py-2 rounded-lg text-xs font-bold ui-btn ui-btn-secondary">Abbrechen</button>
                <button id="confirm-dialog-ok" type="button" class="text-white px-4 py-2 rounded-lg text-xs font-bold ui-btn ui-btn-danger"></button>
            </div>
        </div>
    </div>`);
    document.getElementById('confirm-dialog-cancel').addEventListener('click', () => answer?.(false));
    document.getElementById('confirm-dialog-ok').addEventListener('click', () => answer?.(true));

    const prepareAll = () => Object.keys(DIALOGS).forEach(id => { const modal = document.getElementById(id); if (modal) prepare(modal); });
    prepareAll();
    // Einige Dialoge entstehen erst beim ersten Gebrauch
    new MutationObserver(prepareAll).observe(document.body, { childList: true });
    // saved(id): Der Dialog bleibt nach dem Speichern offen, seine bisherigen Eingaben gelten als gesichert
    window.planDialogs = { ask, saved: id => entries.delete(document.getElementById(id)) };
})();
