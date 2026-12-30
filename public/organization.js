/* Digitale Planuebungsplatte - Phase 5A/5B/5C: Organisation, Fuehrungsfunktionen und Besetzung */
(() => {
    'use strict';

    const TRASH_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5"/></svg>';
    const clone = value => JSON.parse(JSON.stringify(value));
    const uid = prefix => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const emptyOrganization = () => ({ formatVersion: 3, incidentCommand: { enabled: false, leaderEnabled: false, vehicleId: null }, vehicles: [], units: [] });

    function normalizeOrganization(value) {
        const source = value && typeof value === 'object' ? value : {};
        const vehicles = Array.isArray(source.vehicles) ? source.vehicles : [];
        const vehicleIds = new Set();
        const cleanVehicles = [];
        for (const raw of vehicles) {
            if (!raw || typeof raw !== 'object') continue;
            const id = String(raw.id || '').trim().slice(0, 100);
            const symbolId = String(raw.symbolId || '').trim().slice(0, 80);
            const callSign = String(raw.callSign || raw.label || '').trim().slice(0, 120);
            if (!id || !symbolId || vehicleIds.has(id)) continue;
            vehicleIds.add(id);
            cleanVehicles.push({ id, symbolId, callSign: callSign || vehicleTypeName(symbolId), leaderEnabled: raw.leaderEnabled === true, defaultStrength: { leaders: Math.max(0, Number(raw.defaultStrength?.leaders)||0), crew: Math.max(0, Number(raw.defaultStrength?.crew)||0), pa: Math.max(0, Number(raw.defaultStrength?.pa)||0) } });
        }
        const unitIds = new Set();
        const cleanUnits = [];
        for (const raw of (Array.isArray(source.units) ? source.units : [])) {
            if (!raw || typeof raw !== 'object') continue;
            const id = String(raw.id || '').trim().slice(0, 100);
            const name = String(raw.name || '').trim().slice(0, 160);
            const type = String(raw.type || '').trim().slice(0, 80);
            if (!id || !name || unitIds.has(id)) continue;
            unitIds.add(id);
            const assigned = [...new Set((Array.isArray(raw.vehicleIds) ? raw.vehicleIds : []).map(String))].filter(x => vehicleIds.has(x));
            cleanUnits.push({ id, name, type, vehicleIds: assigned, leaderEnabled: raw.leaderEnabled === true });
        }
        // A vehicle can belong to only one unit. First assignment wins.
        const assignedOnce = new Set();
        cleanUnits.forEach(unit => {
            unit.vehicleIds = unit.vehicleIds.filter(id => !assignedOnce.has(id) && assignedOnce.add(id));
        });
        return {
            formatVersion: 3,
            incidentCommand: {
                enabled: source.incidentCommand?.enabled === true,
                leaderEnabled: source.incidentCommand?.leaderEnabled === true,
                vehicleId: vehicleIds.has(String(source.incidentCommand?.vehicleId || '')) ? String(source.incidentCommand.vehicleId) : null
            },
            vehicles: cleanVehicles,
            units: cleanUnits
        };
    }

    function vehicleTypeName(symbolId) {
        return (typeof TACTICAL_SYMBOLS !== 'undefined' && TACTICAL_SYMBOLS.find(s => s.id === symbolId)?.name) || symbolId || 'Fahrzeug';
    }

    function vehicleTypes() {
        if (typeof TACTICAL_SYMBOLS === 'undefined') return [];
        return TACTICAL_SYMBOLS.filter(s => s.category === 'vehicles').map(s => ({ id: s.id, name: s.name || s.defaultLabel || s.id }));
    }

    let organizationSaveQueue = Promise.resolve();
    const roleAssignments = new Map();
    let openOrders = []; // Funktionen mit offenem Auftrag laut Server, auch wenn er von anderen stammt
    let selectedParticipant = null;
    state.organization = emptyOrganization();

    async function loadOrganizationFromServer() {
        try {
            const response = await fetch('/api/organization', { cache: 'no-store' });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || `Serverfehler ${response.status}`);
            state.organization = normalizeOrganization(result.organization);
            return state.organization;
        } catch (error) {
            console.error('Organisationsstammdaten konnten nicht geladen werden:', error);
            showToast('Organisationsstammdaten konnten nicht vom Server geladen werden.', 'error');
            return organization();
        }
    }

    function persistOrganizationOnServer(message = '') {
        const snapshot = clone(organization());
        organizationSaveQueue = organizationSaveQueue.catch(() => {}).then(async () => {
            const response = await fetch('/api/organization', {
                method: 'PUT', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ organization: snapshot })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result.error || `Serverfehler ${response.status}`);
            if (message) showToast(message, 'success');
            return result;
        }).catch(error => {
            console.error('Organisationsstammdaten konnten nicht gespeichert werden:', error);
            showToast(`Organisation nicht gespeichert: ${error.message}`, 'error');
        });
        return organizationSaveQueue;
    }

    function organization() {
        state.organization = normalizeOrganization(state.organization);
        return state.organization;
    }

    function injectUi() {
        const saveButton = document.getElementById('btn-open-save-modal');
        if (saveButton && !document.getElementById('btn-open-organization')) {
            saveButton.insertAdjacentHTML('beforebegin', `
                <button id="btn-open-organization" type="button" title="Fahrzeuge, Einheiten und Einsatzleitung verwalten"
                    class="trainer-only bg-indigo-700 hover:bg-indigo-600 border border-indigo-400/50 text-white px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow transition shrink-0">
                    <i data-lucide="network" class="w-3.5 h-3.5"></i>
                    <span class="hidden lg:inline">Einheiten & Führung</span>
                </button>`);
        }
        if (!document.getElementById('organization-modal')) {
            document.body.insertAdjacentHTML('beforeend', `
            <div id="organization-modal" class="fixed inset-0 z-[10050] hidden bg-slate-950/85 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto">
              <div class="max-w-6xl mx-auto bg-slate-900 border border-indigo-500/40 rounded-2xl shadow-2xl overflow-hidden">
                <div class="flex items-center justify-between gap-3 p-4 border-b border-slate-700 bg-slate-950/70">
                  <div><h2 class="text-xl font-black text-white">Einheiten & Führung</h2></div>
                  <button id="organization-close" class="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white">Schließen</button>
                </div>
                <div class="p-4 grid lg:grid-cols-2 gap-4">
                  <section class="bg-slate-950/60 border border-slate-700 rounded-xl p-4">
                    <div class="flex justify-between items-center gap-2 mb-3"><div><h3 class="font-extrabold text-white">Fahrzeuginstanzen</h3><p class="text-xs text-slate-400">Konkrete Fahrzeuge mit Rufname/Bezeichnung</p></div><button id="organization-add-vehicle" class="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-bold">+ Fahrzeug</button></div>
                    <div id="organization-vehicles" class="space-y-2"></div>
                  </section>
                  <section class="bg-slate-950/60 border border-slate-700 rounded-xl p-4">
                    <div class="flex justify-between items-center gap-2 mb-3"><div><h3 class="font-extrabold text-white">Einheiten</h3><p class="text-xs text-slate-400">Beliebige Fahrzeuge organisatorisch zusammenfassen</p></div><button id="organization-add-unit" class="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-bold">+ Einheit</button></div>
                    <div id="organization-units" class="space-y-3"></div>
                  </section>
                </div>
                <div class="mx-4 mb-4 p-4 rounded-xl border border-amber-500/40 bg-amber-950/20 space-y-3">
                  <label class="flex items-start gap-3 cursor-pointer"><input id="organization-incident-command" type="checkbox" class="mt-1 w-4 h-4 accent-amber-500"><span><b class="text-amber-200">Einsatzleitung vorsehen</b><small class="block text-slate-400 mt-1">Übergeordneter Organisationsknoten für den Einsatz.</small></span></label>
                  <label id="organization-incident-leader-row" class="flex items-start gap-3 cursor-pointer border-t border-amber-500/20 pt-3"><input id="organization-incident-leader" type="checkbox" class="mt-1 w-4 h-4 accent-amber-500"><span><b class="text-amber-100">Führungsfunktion Einsatzleiter</b></span></label>
                  <label class="block border-t border-amber-500/20 pt-3 text-xs font-bold text-amber-100">Führungsfahrzeug des Einsatzleiters<select id="organization-incident-vehicle" class="mt-1 w-full bg-slate-950 border border-amber-700/60 rounded-lg p-2 text-white"><option value="">Kein Führungsfahrzeug</option></select><small class="block mt-1 text-slate-400 font-normal">Der Einsatzleiter setzt ausschließlich für dieses Fahrzeug den Digitalfunk-Status.</small></label>
                </div>
                <div class="mx-4 mb-4 p-4 rounded-xl border border-indigo-500/30 bg-indigo-950/20">
                  <h3 class="font-extrabold text-indigo-100 mb-2">Führungsstruktur</h3>
                  <div id="organization-leadership-tree" class="space-y-2"></div>
                </div>
                <div class="p-4 border-t border-slate-700 flex justify-end"><button id="organization-done" class="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold">Übernehmen</button></div>
              </div>
            </div>

            <div id="organization-vehicle-modal" class="fixed inset-0 z-[10060] hidden bg-slate-950/85 p-4 grid place-items-center">
              <form id="organization-vehicle-form" class="w-full max-w-lg bg-slate-900 border border-slate-600 rounded-xl p-4 space-y-3">
                <h3 id="organization-vehicle-title" class="text-lg font-extrabold text-white">Fahrzeug erstellen</h3>
                <input id="organization-vehicle-id" type="hidden">
                <label class="block text-xs font-bold text-slate-300">Fahrzeugtyp<select id="organization-vehicle-type" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></select></label>
                <label class="block text-xs font-bold text-slate-300">Rufname / Bezeichnung<input id="organization-vehicle-callsign" maxlength="120" required class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white" placeholder="z. B. Florian 1/46-1"></label>
                <div class="grid grid-cols-3 gap-2"><label class="text-xs font-bold text-slate-300">Führungskräfte<input id="organization-vehicle-strength-leaders" type="number" min="0" max="99" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></label><label class="text-xs font-bold text-slate-300">Mannschaft<input id="organization-vehicle-strength-crew" type="number" min="0" max="99" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></label><label class="text-xs font-bold text-slate-300">PA-Träger<input id="organization-vehicle-strength-pa" type="number" min="0" max="99" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white"></label></div>
                <p class="text-[10px] text-slate-400">Vorgabewerte für die Ausrückstärke bei Status 3.</p>
                <div class="flex justify-end gap-2"><button type="button" id="organization-vehicle-cancel" class="px-3 py-2 bg-slate-700 rounded-lg text-white">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg text-white font-bold">Speichern</button></div>
              </form>
            </div>

            <div id="organization-role-modal" class="fixed inset-0 z-[10070] hidden bg-slate-950/85 p-4 grid place-items-center">
              <form id="organization-role-form" class="w-full max-w-2xl max-h-[90vh] flex flex-col gap-3 bg-slate-900 border border-indigo-500/50 rounded-xl p-4">
                <div><h3 class="text-lg font-extrabold text-white">Führungsfunktion zuweisen</h3><p id="organization-role-participant" class="text-sm text-indigo-200"></p></div>
                <div id="organization-role-options" class="space-y-2 min-h-0 overflow-y-auto"></div>
                <div class="flex flex-wrap justify-end gap-2"><button type="button" id="organization-role-unassign" class="px-3 py-2 bg-red-950 hover:bg-red-900 border border-red-700 rounded-lg text-red-200">Zuordnung aufheben</button><button type="button" id="organization-role-cancel" class="px-3 py-2 bg-slate-700 rounded-lg text-white">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg text-white font-bold">Übernehmen</button></div>
              </form>
            </div>
            <div id="organization-unit-modal" class="fixed inset-0 z-[10060] hidden bg-slate-950/85 p-4 grid place-items-center">
              <form id="organization-unit-form" class="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-600 rounded-xl p-4 space-y-3">
                <h3 id="organization-unit-title" class="text-lg font-extrabold text-white">Einheit erstellen</h3>
                <input id="organization-unit-id" type="hidden">
                <label class="block text-xs font-bold text-slate-300">Bezeichnung<input id="organization-unit-name" maxlength="160" required class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white" placeholder="z. B. Löschzug A"></label>
                <label class="block text-xs font-bold text-slate-300">Typ (optional)<input id="organization-unit-type" maxlength="80" class="mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white" placeholder="z. B. Löschzug, Gefahrstoffzug, IuK"></label>
                <div><div class="text-xs font-bold text-slate-300 mb-2">Fahrzeuge zuordnen</div><div id="organization-unit-vehicles" class="grid sm:grid-cols-2 gap-2"></div></div>
                <div class="flex justify-end gap-2"><button type="button" id="organization-unit-cancel" class="px-3 py-2 bg-slate-700 rounded-lg text-white">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg text-white font-bold">Speichern</button></div>
              </form>
            </div>`);
        }
        document.getElementById('btn-open-organization')?.addEventListener('click', openOrganization);
        document.getElementById('organization-close')?.addEventListener('click', closeOrganization);
        document.getElementById('organization-done')?.addEventListener('click', closeOrganization);
        document.getElementById('organization-add-vehicle')?.addEventListener('click', () => openVehicleEditor());
        document.getElementById('organization-add-unit')?.addEventListener('click', () => openUnitEditor());
        document.getElementById('organization-vehicle-cancel')?.addEventListener('click', closeVehicleEditor);
        document.getElementById('organization-unit-cancel')?.addEventListener('click', closeUnitEditor);
        document.getElementById('organization-vehicle-form')?.addEventListener('submit', saveVehicle);
        document.getElementById('organization-unit-form')?.addEventListener('submit', saveUnit);
        document.getElementById('organization-role-form')?.addEventListener('submit', saveRoleAssignment);
        document.getElementById('organization-role-cancel')?.addEventListener('click', closeRoleAssignment);
        document.getElementById('organization-role-unassign')?.addEventListener('click', unassignRole);
        document.getElementById('organization-incident-command')?.addEventListener('change', e => {
            organization().incidentCommand.enabled = e.target.checked;
            if (!e.target.checked) organization().incidentCommand.leaderEnabled = false;
            persistOrganizationOnServer('Einsatzleitungs-Einstellung gespeichert.');
            renderOrganization();
        });
        document.getElementById('organization-incident-leader')?.addEventListener('change', e => {
            const org = organization();
            org.incidentCommand.leaderEnabled = e.target.checked;
            if (e.target.checked) org.incidentCommand.enabled = true;
            persistOrganizationOnServer('Führungsfunktion Einsatzleiter gespeichert.');
            renderOrganization();
        });
        document.getElementById('organization-incident-vehicle')?.addEventListener('change', e => {
            organization().incidentCommand.vehicleId = e.target.value || null;
            persistOrganizationOnServer('Führungsfahrzeug der Einsatzleitung gespeichert.');
            renderOrganization();
        });
        if (typeof lucide !== 'undefined') lucide.createIcons();
    }

    function openOrganization() {
        renderOrganization();
        document.getElementById('organization-modal').classList.remove('hidden');
    }
    function closeOrganization() { document.getElementById('organization-modal').classList.add('hidden'); }

    function renderOrganization() {
        const org = organization();
        const assigned = new Map();
        org.units.forEach(u => u.vehicleIds.forEach(id => assigned.set(id, u.name)));
        const vehiclesBox = document.getElementById('organization-vehicles');
        vehiclesBox.innerHTML = org.vehicles.length ? org.vehicles.map(v => `
          <div class="flex items-center justify-between gap-2 p-3 bg-slate-900 border border-slate-700 rounded-lg">
            <div class="min-w-0"><div class="font-bold text-white truncate">${escapeHtml(v.callSign)}</div><div class="text-xs text-slate-400">${escapeHtml(vehicleTypeName(v.symbolId))}${assigned.has(v.id) ? ` · ${escapeHtml(assigned.get(v.id))}` : ' · nicht zugeordnet'}</div></div>
            <div class="flex gap-1"><button data-toggle-vehicle-leader="${v.id}" class="px-2 py-1 rounded ${v.leaderEnabled ? 'bg-emerald-700 text-white' : 'bg-slate-700 text-slate-300'} text-[10px] font-bold" title="Führungsfunktion Fahrzeugführer umschalten">FzFü</button><button data-edit-vehicle="${v.id}" class="p-2 rounded bg-slate-700 text-sky-200" title="Bearbeiten">✎</button><button data-delete-vehicle="${v.id}" class="p-2 rounded bg-red-950 text-red-200" title="Löschen" aria-label="Löschen">${TRASH_ICON}</button></div>
          </div>`).join('') : '<p class="text-sm text-slate-500 italic">Noch keine konkreten Fahrzeuge angelegt.</p>';
        vehiclesBox.querySelectorAll('[data-toggle-vehicle-leader]').forEach(b => b.onclick = () => {
            const vehicle = org.vehicles.find(v => v.id === b.dataset.toggleVehicleLeader);
            if (!vehicle) return;
            vehicle.leaderEnabled = !vehicle.leaderEnabled;
            persistOrganizationOnServer(`Führungsfunktion Fahrzeugführer ${vehicle.leaderEnabled ? 'aktiviert' : 'deaktiviert'}.`);
            renderOrganization();
        });
        vehiclesBox.querySelectorAll('[data-edit-vehicle]').forEach(b => b.onclick = () => openVehicleEditor(b.dataset.editVehicle));
        vehiclesBox.querySelectorAll('[data-delete-vehicle]').forEach(b => b.onclick = () => deleteVehicle(b.dataset.deleteVehicle));

        const unitsBox = document.getElementById('organization-units');
        unitsBox.innerHTML = org.units.length ? org.units.map(u => `
          <div class="p-3 bg-slate-900 border border-slate-700 rounded-lg">
            <div class="flex items-start justify-between gap-2"><div><div class="font-bold text-white">${escapeHtml(u.name)}</div><div class="text-xs text-slate-400">${escapeHtml(u.type || 'ohne Typ')} · ${u.vehicleIds.length} Fahrzeug(e)</div></div><div class="flex gap-1"><button data-toggle-unit-leader="${u.id}" class="px-2 py-1 rounded ${u.leaderEnabled ? 'bg-emerald-700 text-white' : 'bg-slate-700 text-slate-300'} text-[10px] font-bold" title="Führungsfunktion Einheitsführer umschalten">EinFü</button><button data-edit-unit="${u.id}" class="p-2 rounded bg-slate-700 text-sky-200" title="Bearbeiten">✎</button><button data-delete-unit="${u.id}" class="p-2 rounded bg-red-950 text-red-200" title="Löschen" aria-label="Löschen">${TRASH_ICON}</button></div></div>
            <div class="mt-2 text-xs text-slate-300">${u.vehicleIds.map(id => org.vehicles.find(v => v.id === id)?.callSign).filter(Boolean).map(escapeHtml).join(' · ') || '<span class="text-slate-500 italic">keine Fahrzeuge zugeordnet</span>'}</div>
          </div>`).join('') : '<p class="text-sm text-slate-500 italic">Noch keine Einheiten angelegt.</p>';
        unitsBox.querySelectorAll('[data-toggle-unit-leader]').forEach(b => b.onclick = () => {
            const unit = org.units.find(u => u.id === b.dataset.toggleUnitLeader);
            if (!unit) return;
            unit.leaderEnabled = !unit.leaderEnabled;
            persistOrganizationOnServer(`Führungsfunktion Einheitsführer ${unit.leaderEnabled ? 'aktiviert' : 'deaktiviert'}.`);
            renderOrganization();
        });
        unitsBox.querySelectorAll('[data-edit-unit]').forEach(b => b.onclick = () => openUnitEditor(b.dataset.editUnit));
        unitsBox.querySelectorAll('[data-delete-unit]').forEach(b => b.onclick = () => deleteUnit(b.dataset.deleteUnit));
        document.getElementById('organization-incident-command').checked = org.incidentCommand.enabled === true;
        const incidentLeader = document.getElementById('organization-incident-leader');
        incidentLeader.checked = org.incidentCommand.leaderEnabled === true;
        incidentLeader.disabled = !org.incidentCommand.enabled;
        document.getElementById('organization-incident-leader-row').classList.toggle('opacity-50', !org.incidentCommand.enabled);
        const incidentVehicle = document.getElementById('organization-incident-vehicle');
        incidentVehicle.innerHTML = '<option value="">Kein Führungsfahrzeug</option>' + org.vehicles.map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.callSign)} · ${escapeHtml(vehicleTypeName(v.symbolId))}</option>`).join('');
        incidentVehicle.value = org.incidentCommand.vehicleId || '';
        incidentVehicle.disabled = !org.incidentCommand.enabled;
        renderLeadershipTree(org);
    }

    function renderLeadershipTree(org) {
        const box = document.getElementById('organization-leadership-tree');
        if (!box) return;
        const incidentHtml = org.incidentCommand.enabled
            ? `<div class="p-3 rounded-lg border border-amber-500/30 bg-amber-950/20"><div class="font-bold text-amber-100">Einsatzleitung</div><div class="text-xs mt-1 ${org.incidentCommand.leaderEnabled ? 'text-emerald-300' : 'text-slate-500'}">${org.incidentCommand.leaderEnabled ? `● Einsatzleiter · ${escapeHtml(assignmentName('incident_commander', null))}` : '○ kein Einsatzleiter vorgesehen'}</div>${org.incidentCommand.vehicleId?`<div class="text-xs mt-1 text-amber-200">Führungsfahrzeug · <b>${escapeHtml(org.vehicles.find(v=>v.id===org.incidentCommand.vehicleId)?.callSign||org.incidentCommand.vehicleId)}</b></div>`:''}</div>`
            : `<div class="p-3 rounded-lg border border-slate-700 bg-slate-900/60 text-slate-500 text-sm">Keine Einsatzleitung vorgesehen.</div>`;
        const unitsHtml = org.units.map(unit => {
            const vehicles = unit.vehicleIds.map(id => org.vehicles.find(v => v.id === id)).filter(Boolean);
            return `<div class="ml-3 p-3 rounded-lg border border-slate-700 bg-slate-900/70"><div class="font-bold text-white">${escapeHtml(unit.name)}</div><div class="text-xs ${unit.leaderEnabled ? 'text-emerald-300' : 'text-slate-500'}">${unit.leaderEnabled ? `● Einheitsführer · ${escapeHtml(assignmentName('unit_leader', unit.id))}` : '○ kein Einheitsführer vorgesehen'}</div><div class="mt-2 ml-3 space-y-1">${vehicles.map(vehicle => `<div class="text-xs p-2 rounded border border-slate-800 bg-slate-950/70"><b class="text-slate-200">${escapeHtml(vehicle.callSign)}</b><span class="ml-2 ${vehicle.leaderEnabled ? 'text-emerald-300' : 'text-slate-500'}">${vehicle.leaderEnabled ? `● Fahrzeugführer · ${escapeHtml(assignmentName('vehicle_leader', vehicle.id))}` : '○ kein Fahrzeugführer vorgesehen'}</span></div>`).join('') || '<span class="text-xs text-slate-500 italic">keine Fahrzeuge zugeordnet</span>'}</div></div>`;
        }).join('');
        const unassigned = org.vehicles.filter(vehicle => vehicle.id!==org.incidentCommand.vehicleId && !org.units.some(unit => unit.vehicleIds.includes(vehicle.id)));
        const unassignedHtml = unassigned.length ? `<div class="ml-3 p-3 rounded-lg border border-slate-700 bg-slate-900/70"><div class="font-bold text-slate-300">Nicht zugeordnete Fahrzeuge</div><div class="mt-2 space-y-1">${unassigned.map(vehicle => `<div class="text-xs"><b>${escapeHtml(vehicle.callSign)}</b><span class="ml-2 ${vehicle.leaderEnabled ? 'text-emerald-300' : 'text-slate-500'}">${vehicle.leaderEnabled ? `● Fahrzeugführer · ${escapeHtml(assignmentName('vehicle_leader', vehicle.id))}` : '○ kein Fahrzeugführer vorgesehen'}</span></div>`).join('')}</div></div>` : '';
        box.innerHTML = incidentHtml + unitsHtml + unassignedHtml;
    }

    function openVehicleEditor(id = '') {
        const org = organization();
        const vehicle = org.vehicles.find(v => v.id === id);
        const select = document.getElementById('organization-vehicle-type');
        select.innerHTML = vehicleTypes().map(v => `<option value="${escapeHtml(v.id)}">${escapeHtml(v.name)}</option>`).join('');
        document.getElementById('organization-vehicle-id').value = vehicle?.id || '';
        document.getElementById('organization-vehicle-callsign').value = vehicle?.callSign || '';
        document.getElementById('organization-vehicle-strength-leaders').value = vehicle?.defaultStrength?.leaders ?? 0;
        document.getElementById('organization-vehicle-strength-crew').value = vehicle?.defaultStrength?.crew ?? 0;
        document.getElementById('organization-vehicle-strength-pa').value = vehicle?.defaultStrength?.pa ?? 0;
        if (vehicle) select.value = vehicle.symbolId;
        document.getElementById('organization-vehicle-title').textContent = vehicle ? 'Fahrzeug bearbeiten' : 'Fahrzeug erstellen';
        document.getElementById('organization-vehicle-modal').classList.remove('hidden');
    }
    function closeVehicleEditor() { document.getElementById('organization-vehicle-modal').classList.add('hidden'); }
    function saveVehicle(event) {
        event.preventDefault();
        const org = organization();
        const existingId = document.getElementById('organization-vehicle-id').value;
        const symbolId = document.getElementById('organization-vehicle-type').value;
        const callSign = document.getElementById('organization-vehicle-callsign').value.trim();
        if (!symbolId || !callSign) return;
        const defaultStrength={leaders:Math.max(0,Number(document.getElementById('organization-vehicle-strength-leaders').value)||0),crew:Math.max(0,Number(document.getElementById('organization-vehicle-strength-crew').value)||0),pa:Math.max(0,Number(document.getElementById('organization-vehicle-strength-pa').value)||0)};
        if (existingId) Object.assign(org.vehicles.find(v => v.id === existingId), { symbolId, callSign, defaultStrength });
        else org.vehicles.push({ id: uid('veh'), symbolId, callSign, leaderEnabled: false, defaultStrength });
        persistOrganizationOnServer(existingId ? 'Fahrzeug aktualisiert.' : 'Fahrzeug gespeichert.');
        closeVehicleEditor(); renderOrganization();
    }
    async function deleteVehicle(id) {
        const org = organization();
        const vehicle = org.vehicles.find(v => v.id === id);
        if (!vehicle || !await window.planDialogs.ask({ title: 'Fahrzeug löschen?', text: `Fahrzeug „${vehicle.callSign}“ wird dauerhaft gelöscht.`, confirm: 'Löschen' })) return;
        org.vehicles = org.vehicles.filter(v => v.id !== id);
        org.units.forEach(u => u.vehicleIds = u.vehicleIds.filter(x => x !== id));
        persistOrganizationOnServer('Fahrzeug gelöscht.');
        renderOrganization();
    }

    function openUnitEditor(id = '') {
        const org = organization();
        const unit = org.units.find(u => u.id === id);
        document.getElementById('organization-unit-id').value = unit?.id || '';
        document.getElementById('organization-unit-name').value = unit?.name || '';
        document.getElementById('organization-unit-type').value = unit?.type || '';
        document.getElementById('organization-unit-title').textContent = unit ? 'Einheit bearbeiten' : 'Einheit erstellen';
        const otherAssignments = new Map();
        org.units.filter(u => u.id !== id).forEach(u => u.vehicleIds.forEach(v => otherAssignments.set(v, u.name)));
        document.getElementById('organization-unit-vehicles').innerHTML = org.vehicles.length ? org.vehicles.map(v => {
            const unavailable = otherAssignments.has(v.id);
            return `<label class="flex items-start gap-2 p-2 rounded-lg border ${unavailable ? 'border-slate-800 opacity-50' : 'border-slate-700 bg-slate-950'}"><input type="checkbox" value="${v.id}" ${unit?.vehicleIds.includes(v.id) ? 'checked' : ''} ${unavailable ? 'disabled' : ''} class="mt-1 accent-sky-500"><span><b class="text-white">${escapeHtml(v.callSign)}</b><small class="block text-slate-400">${escapeHtml(vehicleTypeName(v.symbolId))}${unavailable ? ` · bereits in ${escapeHtml(otherAssignments.get(v.id))}` : ''}</small></span></label>`;
        }).join('') : '<p class="text-sm text-slate-500 italic">Bitte zuerst Fahrzeuginstanzen erstellen.</p>';
        document.getElementById('organization-unit-modal').classList.remove('hidden');
    }
    function closeUnitEditor() { document.getElementById('organization-unit-modal').classList.add('hidden'); }
    function saveUnit(event) {
        event.preventDefault();
        const org = organization();
        const existingId = document.getElementById('organization-unit-id').value;
        const name = document.getElementById('organization-unit-name').value.trim();
        const type = document.getElementById('organization-unit-type').value.trim();
        const vehicleIds = [...document.querySelectorAll('#organization-unit-vehicles input:checked')].map(x => x.value);
        if (!name) return;
        if (existingId) Object.assign(org.units.find(u => u.id === existingId), { name, type, vehicleIds });
        else org.units.push({ id: uid('unit'), name, type, vehicleIds, leaderEnabled: false });
        persistOrganizationOnServer(existingId ? 'Einheit aktualisiert.' : 'Einheit gespeichert.');
        closeUnitEditor(); renderOrganization();
    }
    async function deleteUnit(id) {
        const org = organization();
        const unit = org.units.find(u => u.id === id);
        if (!unit || !await window.planDialogs.ask({ title: 'Einheit löschen?', text: `Einheit „${unit.name}“ wird dauerhaft gelöscht. Die Fahrzeuge bleiben erhalten.`, confirm: 'Löschen' })) return;
        org.units = org.units.filter(u => u.id !== id);
        persistOrganizationOnServer('Einheit gelöscht.');
        renderOrganization();
    }

    function assignmentName(role, targetId) {
        return [...roleAssignments.values()].find(item => item.role === role && item.targetId === targetId)?.username || 'nicht besetzt';
    }
    function assignmentLabel(item) {
        if (!item) return 'keine Führungsfunktion';
        if (item.role === 'incident_commander') return 'Einsatzleiter';
        if (item.role === 'unit_leader') return `Einheitsführer · ${organization().units.find(unit => unit.id === item.targetId)?.name || 'Einheit'}`;
        if (item.role === 'vehicle_leader') return `Fahrzeugführer · ${organization().vehicles.find(vehicle => vehicle.id === item.targetId)?.callSign || 'Fahrzeug'}`;
        if (item.role === 'observer') return 'Observer';
        return 'keine Führungsfunktion';
    }
    function roleOptions() {
        const org = organization(), options = [{ role: 'observer', targetId: null, label: 'Observer', detail: 'Übung passiv beobachten' }];
        if (org.incidentCommand.enabled && org.incidentCommand.leaderEnabled) options.push({ role: 'incident_commander', targetId: null, label: 'Einsatzleiter', detail: 'Einsatzleitung' });
        org.units.filter(unit => unit.leaderEnabled).forEach(unit => options.push({ role: 'unit_leader', targetId: unit.id, label: 'Einheitsführer', detail: unit.name }));
        org.vehicles.filter(vehicle => vehicle.leaderEnabled).forEach(vehicle => options.push({ role: 'vehicle_leader', targetId: vehicle.id, label: 'Fahrzeugführer', detail: `${vehicle.callSign} · ${vehicleTypeName(vehicle.symbolId)}` }));
        return options;
    }
    function openRoleAssignment(participant) {
        if (!window.planRoleNetwork?.isNetwork?.() || window.planRoleNetwork?.isStudent?.()) return;
        selectedParticipant = participant;
        const current = roleAssignments.get(participant.senderId);
        document.getElementById('organization-role-participant').textContent = participant.connected === false ? `${participant.username} · Verbindung getrennt` : participant.username;
        const box = document.getElementById('organization-role-options');
        const options = roleOptions();
        box.innerHTML = options.length ? options.map((option, index) => {
            const occupant = option.role === 'observer' ? null : [...roleAssignments.values()].find(item => item.senderId !== participant.senderId && item.role === option.role && item.targetId === option.targetId);
            const checked = current?.role === option.role && current?.targetId === option.targetId;
            return `<label class="flex gap-3 p-3 rounded-lg border ${occupant ? 'border-slate-800 opacity-50' : 'border-slate-600 bg-slate-950'}"><input type="radio" name="organization-role-choice" value="${index}" ${checked ? 'checked' : ''} ${occupant ? 'disabled' : ''} class="mt-1 accent-indigo-500"><span><b class="text-white">${escapeHtml(option.label)}</b><small class="block text-slate-400">${escapeHtml(option.detail)}${occupant ? ` · bereits besetzt: ${escapeHtml(occupant.username)}` : ''}</small></span></label>`;
        }).join('') : '<p class="text-sm text-slate-500 italic">In Phase 5B ist derzeit keine Führungsfunktion aktiviert.</p>';
        document.getElementById('organization-role-unassign').classList.toggle('hidden', !current);
        document.getElementById('organization-role-unassign').textContent = participant.connected === false ? 'Vertreten' : 'Zuordnung aufheben';
        document.getElementById('organization-role-modal').classList.remove('hidden');
        box.scrollTop = 0;
        box.querySelector('input:checked')?.scrollIntoView({ block: 'nearest' });
    }
    function closeRoleAssignment() {
        selectedParticipant = null;
        document.getElementById('organization-role-modal')?.classList.add('hidden');
    }
    function saveRoleAssignment(event) {
        event.preventDefault();
        if (!selectedParticipant) return;
        const selected = document.querySelector('input[name="organization-role-choice"]:checked');
        const option = roleOptions()[Number(selected?.value)];
        if (!option) return showToast('Bitte eine verfügbare Führungsfunktion auswählen.', 'error');
        const sent = window.planRoleNetwork?.send?.({ kind: 'ROLE_ASSIGN', participantId: selectedParticipant.senderId, role: option.role, targetId: option.targetId });
        if (!sent) return showToast('Keine aktive Netzwerkverbindung.', 'error');
        closeRoleAssignment();
    }
    function unassignRole() {
        if (!selectedParticipant) return;
        const sent = window.planRoleNetwork?.send?.({ kind: 'ROLE_UNASSIGN', participantId: selectedParticipant.senderId });
        if (!sent) return showToast('Keine aktive Netzwerkverbindung.', 'error');
        closeRoleAssignment();
    }
    function handleRoleMessage(envelope) {
        if (Array.isArray(envelope.assignments)) {
            roleAssignments.clear();
            envelope.assignments.forEach(item => { if (item?.senderId) roleAssignments.set(item.senderId, item); });
        }
        if (envelope.assignment?.senderId) roleAssignments.set(envelope.assignment.senderId, envelope.assignment);
        if (Array.isArray(envelope.openOrders)) openOrders = envelope.openOrders;
        // Nach einem Wechsel gehen offene Aufträge auf den Nachfolger oder die Übungsleitung über.
        if (Array.isArray(envelope.communicationMessages)) window.planCommunication?.restoreMessages?.(envelope.communicationMessages, true, envelope.correction === true);
        window.planRoleNetwork?.refreshParticipants?.();
        window.dispatchEvent(new CustomEvent('plan-effective-observer-role-changed', { detail: { ownAssignment: window.planRoleAssignments?.own?.() || null } }));
        if (document.getElementById('organization-modal') && !document.getElementById('organization-modal').classList.contains('hidden')) renderOrganization();
        if (window.planRoleNetwork?.isStudent?.()) updateOwnRoleBadge();
        setTimeout(()=>{
            updateLeadershipPermissionUi();
            window.refreshVehicleStatusAction?.();
            window.updateDispatchHudBanner?.();
            window.renderDispatchUnitSelector?.();
            window.renderVehicleStatusOverview?.();
        },0);
    }
    function updateOwnRoleBadge() {
        let badge = document.getElementById('participant-role-badge');
        const own = roleAssignments.get(window.planRoleNetwork?.senderId?.());
        if (!own) { badge?.remove(); return; }
        if (!badge) {
            badge = document.createElement('div');
            badge.id = 'participant-role-badge';
            badge.className = 'fixed top-2 left-1/2 -translate-x-1/2 z-[10040] bg-indigo-950/95 border border-indigo-400 text-indigo-100 px-4 py-2 rounded-xl shadow-2xl text-xs font-extrabold';
            document.body.appendChild(badge);
        }
        badge.textContent = assignmentLabel(own).toUpperCase();
    }
    window.planRoleAssignments = {
        labelForParticipant: senderId => assignmentLabel(roleAssignments.get(senderId)),
        all: () => [...roleAssignments.values()].map(item => ({ ...item })),
        own: () => { const item = roleAssignments.get(window.planRoleNetwork?.senderId?.()); return item ? { ...item } : null; },
        vehicleLeaderFor: vehicleId => [...roleAssignments.values()].find(item => item.role === 'vehicle_leader' && item.targetId === vehicleId) || null
    };
    function effectiveClientPermissions(){
        const own=window.planRoleAssignments.own();
        if(!own)return{legacy:false,role:null,targetId:null,canSituationReport:false,canRequestReinforcement:false};
        const assignments=[...roleAssignments.values()],org=organization();
        const activeIds=new Set([...(window.planOrganizationDispatch?.canonical?.(state.dispatch)?.vehicleIds||state.dispatch?.vehicleIds||[]),...(state.pendingAlarmVehicleIds||[])]);
        const incidentAssigned=assignments.some(a=>a.role==='incident_commander');
        const incident=own.role==='incident_commander';
        const unit=own.role==='unit_leader';
        const vehicle=own.role==='vehicle_leader';
        const unitDef=unit?org.units.find(u=>u.id===own.targetId):null;
        const ownVehicle=vehicle?org.vehicles.find(v=>v.id===own.targetId):null;
        const ownVehicleActive=!!ownVehicle&&activeIds.has(ownVehicle.id);
        const vehicleUnit=vehicle?org.units.find(u=>u.vehicleIds.includes(own.targetId)):null;
        const superiorUnitAssigned=!!vehicleUnit&&assignments.some(a=>a.role==='unit_leader'&&a.targetId===vehicleUnit.id);
        const unitDispatched=!!unitDef&&unitDef.vehicleIds.some(id=>activeIds.has(id));
        const unitFallback=unit&&!incidentAssigned&&unitDispatched;
        const vehicleFallback=vehicle&&!incidentAssigned&&!superiorUnitAssigned&&ownVehicleActive;
        return{
            legacy:false,role:own.role,targetId:own.targetId,
            incidentCommanderAssigned:incidentAssigned,
            incidentCommanderFallback:unitFallback||vehicleFallback,
            canSituationReport:incident||unitFallback||vehicleFallback,
            canRequestReinforcement:incident||unitFallback||vehicleFallback
        };
    }
    function updateLeadershipPermissionUi(){if(!window.planRoleNetwork?.isStudent?.())return;const p=effectiveClientPermissions();document.getElementById('btn-student-status-report')?.classList.toggle('hidden',!p.canSituationReport);document.getElementById('btn-student-realarm')?.classList.toggle('hidden',!p.canRequestReinforcement);window.refreshVehicleStatusAction?.()}
    window.planPermissions={current:effectiveClientPermissions,refresh:updateLeadershipPermissionUi};
    window.addEventListener('plan-role-participant-selected', event => openRoleAssignment(event.detail));
    window.addEventListener('plan-role-message', event => handleRoleMessage(event.detail));

    // Extend scenario persistence without changing legacy scenarios.
    const originalBuildScenario = buildCurrentScenarioObject;
    buildCurrentScenarioObject = function(...args) {
        const scenario = originalBuildScenario.apply(this, args);
        const org = organization();
        const assignedVehicleIds = new Set(org.units.flatMap(unit => unit.vehicleIds));
        scenario.organization = {
            formatVersion: 2,
            incidentCommand: { enabled: org.incidentCommand.enabled === true, leaderEnabled: org.incidentCommand.leaderEnabled === true },
            unitIds: org.units.map(unit => unit.id),
            additionalVehicleIds: org.vehicles.filter(vehicle => !assignedVehicleIds.has(vehicle.id)).map(vehicle => vehicle.id),
            leadership: {
                unitLeaderIds: org.units.filter(unit => unit.leaderEnabled).map(unit => unit.id),
                vehicleLeaderIds: org.vehicles.filter(vehicle => vehicle.leaderEnabled).map(vehicle => vehicle.id)
            }
        };
        return scenario;
    };

    const originalApplyScenario = applyScenarioToBoard;
    applyScenarioToBoard = function(scenario, ...rest) {
        if (scenario?.organization?.vehicles || scenario?.organization?.units) {
            state.organization = normalizeOrganization(scenario.organization);
            persistOrganizationOnServer('Ältere Organisationsdaten in Stammdaten übernommen.');
        }
        const result = originalApplyScenario.call(this, scenario, ...rest);
        return result;
    };

    const originalLoadScenarioIntoModal = loadScenarioIntoNewMissionModal;
    loadScenarioIntoNewMissionModal = function(scenario, ...rest) {
        if (scenario?.organization?.vehicles || scenario?.organization?.units) {
            state.organization = normalizeOrganization(scenario.organization);
            persistOrganizationOnServer('Ältere Organisationsdaten in Stammdaten übernommen.');
        }
        return originalLoadScenarioIntoModal.call(this, scenario, ...rest);
    };

    function deriveStructuredDispatch(unitIds = [], vehicleIds = []) {
        const org = organization();
        const validUnits = new Set(org.units.map(u => u.id));
        const validVehicles = new Set(org.vehicles.map(v => v.id));
        const selectedUnitIds = [...new Set((unitIds || []).map(String))].filter(id => validUnits.has(id));
        const selected = new Set([...new Set((vehicleIds || []).map(String))].filter(id => validVehicles.has(id)));
        selectedUnitIds.forEach(id => org.units.find(u => u.id === id)?.vehicleIds.forEach(vehicleId => selected.add(vehicleId)));
        const units = {};
        selected.forEach(id => { const v = org.vehicles.find(item => item.id === id); if (v) units[v.symbolId] = (units[v.symbolId] || 0) + 1; });
        return { unitIds: selectedUnitIds, vehicleIds: [...selected], units };
    }
    function normalizeStructuredDispatch(value = {}) {
        const unitIds = Array.isArray(value.unitIds) ? value.unitIds : [];
        const vehicleIds = Array.isArray(value.vehicleIds) ? value.vehicleIds : [];
        if (!unitIds.length && !vehicleIds.length) return { unitIds: [], vehicleIds: [], units: { ...(value.units || {}) }, legacy: true };
        return deriveStructuredDispatch(unitIds, vehicleIds);
    }
    function canonicalDispatch(value = {}) {
        const normalized=normalizeStructuredDispatch(value);
        if(!normalized.legacy)return {...value,...normalized};
        const org=organization(),remaining={...(value.units||{})},vehicleIds=[];
        for(const vehicle of org.vehicles){const n=Number(remaining[vehicle.symbolId]||0);if(n>0){vehicleIds.push(vehicle.id);remaining[vehicle.symbolId]=n-1;}}
        return vehicleIds.length?{...value,unitIds:[],vehicleIds,units:deriveStructuredDispatch([],vehicleIds).units}:{...value,unitIds:[],vehicleIds:[],units:{...(value.units||{})}};
    }
    function renderStructuredDispatchSelector(container, value, onChange, excludeAlarmed = false) {
        const org = organization();
        if (!container || (!org.units.length && !org.vehicles.length)) return false;
        const chosenUnits = new Set(value?.unitIds || []), chosenVehicles = new Set(value?.vehicleIds || []);
        // Nachalarm: nichts anbieten, was schon alarmiert oder unterwegs ist, auf der Karte steht oder den Einsatzleiter gebracht hat.
        const commandVehicle = [...roleAssignments.values()].some(item => item.role === 'incident_commander') ? org.incidentCommand?.vehicleId : null;
        const alarmed = new Set(excludeAlarmed ? [...(state.dispatch?.vehicleIds || []), ...(state.pendingAlarmVehicleIds || []), ...state.tokens.map(token => token.vehicleId), commandVehicle].filter(Boolean) : []);
        const ownerFor = id => org.units.find(u => u.vehicleIds.includes(id));
        container.innerHTML = `
          <div class="sm:col-span-2 text-[10px] font-extrabold uppercase tracking-wide text-sky-300">Einheiten</div>
          ${org.units.map(unit => { const checked=chosenUnits.has(unit.id); const unavailable=unit.vehicleIds.length>0 && unit.vehicleIds.every(id=>alarmed.has(id)); const vehicles=unit.vehicleIds.map(id=>org.vehicles.find(v=>v.id===id)?.callSign).filter(Boolean).join(' · ') || 'keine Fahrzeuge'; return `<label class="flex items-start gap-2 p-2 rounded-lg border ${checked?'border-sky-500 bg-sky-950/50':'border-slate-700 bg-slate-950/70'} ${unavailable?'opacity-45':''}"><input type="checkbox" data-org-unit="${escapeHtml(unit.id)}" ${checked?'checked':''} ${unavailable?'disabled':''} class="mt-1 accent-sky-500"><span><b class="text-white">${escapeHtml(unit.name)}</b><small class="block text-slate-400">${escapeHtml(vehicles)}</small></span></label>`; }).join('') || '<div class="sm:col-span-2 text-slate-500 italic">Keine Einheiten angelegt.</div>'}
          <div class="sm:col-span-2 mt-1 text-[10px] font-extrabold uppercase tracking-wide text-amber-300">Einzelfahrzeuge</div>
          ${org.vehicles.map(vehicle => { const owner=ownerFor(vehicle.id); const viaUnit=!!owner&&chosenUnits.has(owner.id); const checked=viaUnit||chosenVehicles.has(vehicle.id); const unavailable=alarmed.has(vehicle.id)||viaUnit; return `<label class="flex items-start gap-2 p-2 rounded-lg border ${checked?'border-amber-500 bg-amber-950/40':'border-slate-700 bg-slate-950/70'} ${unavailable?'opacity-50':''}"><input type="checkbox" data-org-vehicle="${escapeHtml(vehicle.id)}" ${checked?'checked':''} ${unavailable?'disabled':''} class="mt-1 accent-amber-500"><span><b class="text-white">${escapeHtml(vehicle.callSign)}</b><small class="block text-slate-400">${escapeHtml(vehicleTypeName(vehicle.symbolId))}${owner?` · ${escapeHtml(owner.name)}`:' · keiner Einheit zugeordnet'}</small></span></label>`; }).join('')}`;
        container.querySelectorAll('[data-org-unit]').forEach(input => input.addEventListener('change', () => { input.checked ? chosenUnits.add(input.dataset.orgUnit) : chosenUnits.delete(input.dataset.orgUnit); onChange(deriveStructuredDispatch([...chosenUnits], [...chosenVehicles])); }));
        container.querySelectorAll('[data-org-vehicle]').forEach(input => input.addEventListener('change', () => { input.checked ? chosenVehicles.add(input.dataset.orgVehicle) : chosenVehicles.delete(input.dataset.orgVehicle); onChange(deriveStructuredDispatch([...chosenUnits], [...chosenVehicles])); }));
        return true;
    }
    window.planOrganizationDispatch = {
        organization: () => clone(organization()), normalize: normalizeStructuredDispatch, canonical: canonicalDispatch, derive: deriveStructuredDispatch,
        renderSelector: renderStructuredDispatchSelector,
        vehicle: id => clone(organization().vehicles.find(v => v.id === id) || null),
        unit: id => clone(organization().units.find(u => u.id === id) || null)
    };

    // Unbesetzte Führungsfunktionen vertritt die Übungsleitung (gleiche Kennung wie TRAINER_PARTICIPANT_ID in server/server.js).
    const TRAINER_ID = 'uebungsleitung';
    function leadershipContext(participantId, participantName, role, targetId = null) {
        const org = organization();
        const unit = role === 'unit_leader' ? org.units.find(u => u.id === targetId) : role === 'vehicle_leader' ? org.units.find(u => u.vehicleIds.includes(targetId)) : null;
        const vehicle = role === 'vehicle_leader' ? org.vehicles.find(v => v.id === targetId) : role === 'incident_commander' ? org.vehicles.find(v => v.id === org.incidentCommand.vehicleId) : null;
        return {
            participantId, participantName, role, roleLabel: assignmentLabel({ role, targetId }), targetId: targetId ?? null,
            unitId: unit?.id || null, unitName: unit?.name || null, vehicleId: vehicle?.id || null, vehicleCallSign: vehicle?.callSign || null
        };
    }
    function participantContext(senderId) {
        const item = roleAssignments.get(senderId);
        return item ? leadershipContext(item.senderId, item.username, item.role, item.targetId) : null;
    }
    const assignmentOfFunction = (role, targetId = null) => [...roleAssignments.values()].find(item => item.role === role && (item.targetId ?? null) === (targetId ?? null)) || null;
    function functionContext(role, targetId = null) {
        const holder = assignmentOfFunction(role, targetId);
        return holder ? participantContext(holder.senderId) : leadershipContext(TRAINER_ID, 'Übungsleitung', role, targetId);
    }
    const unitOfVehicle = id => organization().units.find(u => u.vehicleIds.includes(id));
    // Gleichlautend in server/server.js (directSuperior, directSubordinates); beide zusammen ändern.
    function directSuperiorContext(senderId) {
        const own = participantContext(senderId);
        if (own?.role === 'unit_leader') return functionContext('incident_commander');
        if (own?.role === 'vehicle_leader') {
            const unit = unitOfVehicle(own.targetId);
            return unit && assignmentOfFunction('unit_leader', unit.id) ? functionContext('unit_leader', unit.id) : functionContext('incident_commander');
        }
        if (own?.role === 'incident_commander') return { participantId:null, participantName:'Leitstelle', role:'control_center', roleLabel:'Leitstelle', targetId:null, unitId:null, unitName:null, vehicleId:null, vehicleCallSign:null };
        return null;
    }
    // senderId: Teilnehmende oder TRAINER_ID (vertritt den Einsatzleiter, solange er fehlt)
    function directSubordinateContexts(senderId) {
        const own = senderId === TRAINER_ID ? functionContext('incident_commander') : participantContext(senderId);
        if (!own || own.participantId !== senderId) return [];
        const org = organization(), items = [...roleAssignments.values()];
        const alarmed = new Set([...(canonicalDispatch(state.dispatch)?.vehicleIds || []), ...(state.pendingAlarmVehicleIds || [])]), active = id => !alarmed.size || alarmed.has(id);
        const unitLed = unit => !!unit && !!assignmentOfFunction('unit_leader', unit.id);
        const contexts = list => list.map(item => participantContext(item.senderId));
        if (own.role === 'unit_leader') return contexts(items.filter(x => x.role === 'vehicle_leader' && active(x.targetId) && unitOfVehicle(x.targetId)?.id === own.targetId));
        if (own.role !== 'incident_commander') return [];
        const result = contexts(items.filter(x => x.role === 'unit_leader' ? !alarmed.size || org.units.find(u => u.id === x.targetId)?.vehicleIds.some(active) : x.role === 'vehicle_leader' && active(x.targetId) && !unitLed(unitOfVehicle(x.targetId))));
        if (senderId === TRAINER_ID) return result;
        const open = id => alarmed.has(id) && id !== org.incidentCommand.vehicleId && !assignmentOfFunction('vehicle_leader', id);
        org.units.filter(unit => !unitLed(unit) && unit.vehicleIds.some(open)).forEach(unit => result.push(functionContext('unit_leader', unit.id)));
        org.vehicles.filter(vehicle => open(vehicle.id) && !unitOfVehicle(vehicle.id)).forEach(vehicle => result.push(functionContext('vehicle_leader', vehicle.id)));
        return result;
    }
    // Wer ein Fahrzeug führt: Fahrzeugführer, sonst Einheitsführer, beim Führungsfahrzeug der Einsatzleiter; null = Übungsleitung.
    function vehicleResponsible(vehicleId) {
        const unit = unitOfVehicle(vehicleId);
        return assignmentOfFunction('vehicle_leader', vehicleId) || (unit && assignmentOfFunction('unit_leader', unit.id)) || (organization().incidentCommand.vehicleId === vehicleId ? assignmentOfFunction('incident_commander') : null);
    }
    window.planOrganization = {
        getOrganization: () => clone(organization()),
        getAssignments: () => [...roleAssignments.values()].map(item => clone(item)),
        getOwnAssignment: () => clone(roleAssignments.get(window.planRoleNetwork?.senderId?.()) || null),
        getAssignment: participantId => clone(roleAssignments.get(participantId) || null),
        getParticipantContext: participantId => clone(participantContext(participantId)),
        getRoleLabel: assignment => assignmentLabel(assignment),
        getUnit: unitId => clone(organization().units.find(u => u.id === unitId) || null),
        getVehicle: vehicleId => clone(organization().vehicles.find(v => v.id === vehicleId) || null),
        findUnitForVehicle: vehicleId => clone(organization().units.find(u => u.vehicleIds.includes(vehicleId)) || null),
        trainerId: TRAINER_ID,
        getOpenOrders: () => clone(openOrders),
        getFunctionContext: (role, targetId) => clone(functionContext(role, targetId)),
        getVehicleResponsible: vehicleId => clone(vehicleResponsible(vehicleId)),
        releaseRole: participantId => window.planRoleNetwork?.send?.({ kind: 'ROLE_UNASSIGN', participantId }) || false,
        getDirectSuperior: participantId => clone(directSuperiorContext(participantId)),
        getDirectSubordinates: participantId => directSubordinateContexts(participantId).map(clone),
        subscribe: listener => { const handler=()=>listener?.(); window.addEventListener('plan-role-message',handler); return()=>window.removeEventListener('plan-role-message',handler); }
    };
    window.dispatchEvent(new CustomEvent('plan-organization-ready'));

    document.addEventListener('DOMContentLoaded', async () => {
        injectUi();
        await loadOrganizationFromServer();
        window.dispatchEvent(new CustomEvent('plan-organization-loaded'));
    });


})();
