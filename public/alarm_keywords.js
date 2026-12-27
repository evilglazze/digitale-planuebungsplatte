// Alarmstichworte: Kategorien mit Stufen (von niedrig nach hoch) und Schnellwahl. Einzige Stelle für Auswahllisten,
// Erkennen der Stufe im Einsatzstichwort, das vorgeschlagene Stichwort je Stufe und die Frage, was eine Erhöhung ist. Ohne eigene Liste auf dem Server
// (/api/alarm-keywords) gilt DEFAULTS. Das Einsatzstichwort bleibt überall ein Text („B3 – Wohnungsbrand“),
// Szenarien und Debriefings hängen daher nicht von der Liste ab.
(function () {
    'use strict';
    const steps = (letter, count) => Array.from({ length: count }, (_, i) => ({ code: `${letter}${i + 1}`, meaning: '' }));
    const DEFAULTS = {
        formatVersion: 1,
        categories: [['B', 'Brand', 4], ['H', 'Hilfeleistung', 4], ['G', 'Gefahrstoff', 4], ['W', 'Wasser', 4], ['S', 'Sondereinsatz', 4], ['U', 'Unwetter', 3], ['D', 'Störfallmeldungen', 4]]
            .map(([code, name, count]) => ({ code, name, levels: steps(code, count) })),
        quick: [
            { code: 'B3', text: 'Wohnhausbrand', hazard: 'vollbrand' },
            { code: 'B2', text: 'Zimmer-/Kellerbrand', hazard: 'brand_klein' },
            { code: 'H2', text: 'Verkehrsunfall PKW', hazard: 'vu' },
            { code: 'G2', text: 'Gefahrgutaustritt', hazard: 'gefahrgut' },
            { code: 'H1', text: 'Personensuche / Vermisst', hazard: 'vermisst' }
        ]
    };
    const SELECTS = { 'nm-alarm-level': 'Keine Alarmstufe', 'student-status-alarm-level': 'Keine Erhöhung', 'trainer-situation-alarm-level': 'Keine Änderung' };
    const GRIP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="9" cy="6" r="1.7"/><circle cx="15" cy="6" r="1.7"/><circle cx="9" cy="12" r="1.7"/><circle cx="15" cy="12" r="1.7"/><circle cx="9" cy="18" r="1.7"/><circle cx="15" cy="18" r="1.7"/></svg>';
    const TRASH = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5"/></svg>';
    const byId = id => document.getElementById(id);
    const copy = value => JSON.parse(JSON.stringify(value));
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const keyOf = code => String(code || '').replace(/\s+/g, '').toUpperCase();
    let catalog = copy(DEFAULTS), own = false, readable = true;

    // ---------- Lesen und Vergleichen ----------
    const allLevels = (source = catalog) => source.categories.flatMap(category => category.levels);
    const known = code => allLevels().find(level => keyOf(level.code) === keyOf(code))?.code || '';
    // Zerlegt „F2Y – Wohnungsbrand“ in Stufe und Text. Auch Stufen, die nicht (mehr) in der Liste stehen, werden
    // erkannt: die mitgelieferten immer, andere am Aufbau (Großbuchstaben mit Ziffer vor dem Gedankenstrich).
    function split(keyword) {
        const value = String(keyword || '').trim(), head = value.match(/^(.{1,20}?)\s*–\s*/);
        if (head && known(head[1])) return { level: known(head[1]), text: value.slice(head[0].length).trim() };
        const codes = [...allLevels(), ...allLevels(DEFAULTS)].map(level => level.code).sort((a, b) => keyOf(b).length - keyOf(a).length);
        for (const code of codes) {
            const pattern = [...keyOf(code)].map(c => c.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&')).join('\\s*');
            const found = value.match(new RegExp(`^${pattern}(?![\\p{L}\\p{N}])\\s*[–-]?\\s*`, 'iu'));
            if (found) return { level: code, text: value.slice(found[0].length).trim() };
        }
        if (head && /\d/.test(head[1]) && /^[A-ZÄÖÜ][A-ZÄÖÜ0-9 .:\/_+-]*$/.test(head[1])) return { level: head[1].trim(), text: value.slice(head[0].length).trim() };
        return { level: '', text: value };
    }
    const join = (level, text) => level ? `${level}${text ? ` – ${text}` : ''}` : text;
    // Innerhalb einer Kategorie muss die neue Stufe weiter unten stehen, in eine andere darf immer gewechselt werden.
    function isIncrease(from, to) {
        const category = catalog.categories.find(entry => entry.levels.some(level => keyOf(level.code) === keyOf(from)));
        if (!category) return keyOf(from) !== keyOf(to);
        const place = code => category.levels.findIndex(level => keyOf(level.code) === keyOf(code));
        return place(to) < 0 || place(to) > place(from);
    }

    // Vorgeschlagenes Alarmstichwort einer Stufe (Feld meaning)
    const suggestion = code => allLevels().find(level => keyOf(level.code) === keyOf(code))?.meaning || '';
    // Erhöhung: Ein unveränderter Vorschlag wechselt mit der Stufe, eigener Text bleibt.
    function raise(keyword, to) {
        const { level, text } = split(keyword);
        return join(to, !text || text === suggestion(level) ? suggestion(to) || text : text);
    }

    // ---------- Einsatzdialog: Stufe und Stichwort stehen in getrennten Feldern ----------
    function showMission(keyword) {
        const { level, text } = split(keyword);
        setSelect('nm-alarm-level', level);
        byId('nm-keyword').value = text;
    }
    function readMission(fallback = '') {
        const typed = split(byId('nm-keyword').value), alarmLevel = byId('nm-alarm-level').value;
        // Ohne gewählte Stufe bleibt eine eingetippte („B3 Wohnungsbrand“) erhalten
        return { alarmLevel, keyword: alarmLevel ? join(alarmLevel, typed.text || fallback) : byId('nm-keyword').value.trim() };
    }
    let missionLevel = '';
    byId('nm-alarm-level')?.addEventListener('change', event => {
        const field = byId('nm-keyword'), text = field.value.trim();
        if (!text || text === suggestion(missionLevel)) field.value = suggestion(event.target.value);
        missionLevel = event.target.value;
    });

    // ---------- Auswahllisten und Schnellwahl ----------
    function fillSelect(id) {
        const select = byId(id);
        if (!select) return;
        const value = select.value;
        select.innerHTML = `<option value="">${SELECTS[id]}</option>` + catalog.categories.filter(category => category.levels.length).map(category =>
            `<optgroup label="${esc(category.name ? `${category.code} – ${category.name}` : category.code)}">${category.levels.map(level => `<option value="${esc(level.code)}">${esc(level.meaning ? `${level.code} – ${level.meaning}` : level.code)}</option>`).join('')}</optgroup>`).join('');
        setSelect(id, value);
    }
    // Eine Stufe aus einem älteren Szenario bleibt wählbar, bis jemand eine andere nimmt.
    function setSelect(id, code) {
        const select = byId(id);
        if (!select) return;
        select.querySelector('[data-foreign]')?.remove();
        const value = known(code) || code || '';
        if (value && !known(value)) {
            const option = new Option(`${value} (nicht in der Liste)`, value);
            option.dataset.foreign = '1';
            select.options[0].after(option);
        }
        select.value = value;
        if (id === 'nm-alarm-level') missionLevel = value;
    }
    function renderChoices() {
        Object.keys(SELECTS).forEach(fillSelect);
        const chips = byId('nm-keyword-chips');
        if (chips) chips.innerHTML = catalog.quick.map(item => `<button type="button" data-kw="${esc(join(item.code, item.text))}" data-hazard="${esc(item.hazard)}" class="nm-kw-chip bg-slate-800 hover:bg-red-900/70 border border-slate-700 text-[10px] font-bold px-2 py-0.5 rounded text-slate-200">${esc(`${item.code} ${item.text}`)}</button>`).join('');
    }

    // ---------- Server ----------
    async function request(method, body) {
        const response = await fetch('/api/alarm-keywords', { method, cache: 'no-store', headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Der Server hat die Alarmstichworte nicht angenommen.');
        return data;
    }
    function use(value) {
        own = !!value?.categories;
        const next = own ? value : copy(DEFAULTS), changed = JSON.stringify(next) !== JSON.stringify(catalog);
        catalog = next;
        if (changed || !byId('nm-alarm-level')?.options.length) renderChoices();
    }
    async function load() {
        try { use((await request('GET')).alarmKeywords); readable = true; } catch (error) { readable = false; console.warn('Alarmstichworte nicht geladen:', error.message); }
        return readable;
    }
    async function save(next, message) {
        try {
            use((await request('PUT', { alarmKeywords: next })).alarmKeywords);
            render();
            if (message) showToast(message, 'success');
            return '';
        } catch (error) { render(); return error.message; }
    }
    // Für Schritte ohne eigenes Formular: Fehler als Hinweis
    async function saveOrTell(next, message) { const error = await save(next, message); if (error) showToast(error, 'error'); }

    // ---------- Verwaltung ----------
    let selected = '', editing = null, busy = false;
    const field = 'mt-1 w-full bg-slate-950 border border-slate-600 rounded-lg p-2 text-white';
    const section = (title, note, add, label, list) => `<section class="bg-slate-950/60 border border-slate-700 rounded-xl p-4">
        <div class="flex justify-between items-center gap-2 mb-3"><div class="min-w-0"><h3 class="font-extrabold text-white">${title}</h3><p class="text-xs text-slate-400">${note}</p></div><button id="${add}" type="button" class="shrink-0 px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-600 text-white text-xs font-bold disabled:opacity-40">${label}</button></div>
        <div id="${list}" class="space-y-2"></div></section>`;
    document.head.insertAdjacentHTML('beforeend', `<style>
        .ak-row { display: flex; align-items: center; gap: .5rem; padding: .5rem .6rem .5rem .25rem; background: #0F172A; border: 1px solid #334155; border-radius: .5rem; }
        .ak-row.is-selected { border-color: #38BDF8; background: #0C2A43; }
        .ak-row.is-moving { position: relative; z-index: 2; border-color: #FBBF24; box-shadow: 0 8px 20px rgb(0 0 0 / .5); }
        .ak-list-moving .ak-row:not(.is-moving) { transition: transform .15s; }
        .ak-grip { display: grid; place-items: center; width: 2.25rem; height: 2.5rem; flex: none; color: #94A3B8; cursor: grab; touch-action: none; border-radius: .4rem; -webkit-user-select: none; user-select: none; }
        .ak-grip:hover { color: #E2E8F0; }
        .ak-main { flex: 1; min-width: 0; text-align: left; min-height: 2.5rem; display: flex; flex-direction: column; justify-content: center; overflow-wrap: anywhere; }
        .ak-tool { display: grid; place-items: center; width: 2.25rem; height: 2.25rem; flex: none; border-radius: .35rem; }
    </style>`);
    document.body.insertAdjacentHTML('beforeend', `
        <div id="alarm-keywords-modal" class="fixed inset-0 z-[10050] hidden bg-slate-950/85 backdrop-blur-sm p-3 sm:p-6 overflow-y-auto" role="dialog" aria-modal="true" aria-labelledby="alarm-keywords-title">
          <div class="max-w-6xl mx-auto bg-slate-900 border border-indigo-500/40 rounded-2xl shadow-2xl overflow-hidden">
            <div class="flex items-center justify-between gap-3 p-4 border-b border-slate-700 bg-slate-950/70">
              <h2 id="alarm-keywords-title" class="text-xl font-black text-white">Alarmstichworte</h2>
              <button id="alarm-keywords-close" type="button">Schließen</button>
            </div>
            <p id="alarm-keywords-error" role="alert" class="hidden mx-4 mt-4 p-3 rounded-lg border border-red-500/50 bg-red-950/40 text-sm text-red-100">Die Alarmstichworte konnten nicht vom Server geladen werden. Bearbeiten ist erst danach wieder möglich.</p>
            <div id="alarm-keywords-body">
            <div class="p-4 grid md:grid-cols-2 gap-4 items-start">
              ${section('Kategorien', 'Antippen zeigt die zugehörigen Stufen', 'alarm-keywords-add-category', '+ Kategorie', 'alarm-keywords-categories')}
              ${section('<span id="alarm-keywords-levels-title">Stufen</span>', 'Oben die niedrigste, unten die höchste. Am Griff ziehen', 'alarm-keywords-add-level', '+ Stufe', 'alarm-keywords-levels')}
            </div>
            <div class="px-4 pb-4">${section('Schnellwahl', 'Knöpfe unter der Alarmstufe beim Anlegen eines Einsatzes', 'alarm-keywords-add-quick', '+ Schnellwahl', 'alarm-keywords-quick')}</div>
            </div>
            <div class="p-4 border-t border-slate-700 flex flex-wrap justify-between gap-2">
              <button id="alarm-keywords-reset" type="button" class="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 text-xs font-bold disabled:opacity-40">Mitgelieferte Liste wiederherstellen</button>
              <button id="alarm-keywords-done" type="button" class="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-bold">Fertig</button>
            </div>
          </div>
        </div>
        <div id="alarm-keyword-edit-modal" class="fixed inset-0 z-[10060] hidden bg-slate-950/85 p-4 grid place-items-center">
          <form id="alarm-keyword-edit-form" class="w-full max-w-lg bg-slate-900 border border-slate-600 rounded-xl p-4 space-y-3" novalidate>
            <h3 id="alarm-keyword-edit-title" class="text-lg font-extrabold text-white"></h3>
            <label id="alarm-keyword-edit-code-row" class="block text-xs font-bold text-slate-300">Kürzel<input id="alarm-keyword-edit-code" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" class="${field}"></label>
            <label id="alarm-keyword-edit-level-row" class="block text-xs font-bold text-slate-300">Alarmstufe<select id="alarm-keyword-edit-level" class="${field}"></select></label>
            <label class="block text-xs font-bold text-slate-300"><span id="alarm-keyword-edit-text-label"></span><input id="alarm-keyword-edit-text" maxlength="80" autocomplete="off" class="${field}"></label>
            <label id="alarm-keyword-edit-hazard-row" class="block text-xs font-bold text-slate-300">Gefahrensymbol (optional)<select id="alarm-keyword-edit-hazard" class="${field}"></select></label>
            <p id="alarm-keyword-edit-error" role="alert" class="hidden text-sm text-red-300"></p>
            <div class="flex justify-end gap-2"><button type="button" id="alarm-keyword-edit-cancel" class="px-3 py-2 bg-slate-700 rounded-lg text-white">Abbrechen</button><button class="px-3 py-2 bg-sky-600 rounded-lg text-white font-bold">Speichern</button></div>
          </form>
        </div>`);

    const category = (source = catalog) => source.categories.find(entry => keyOf(entry.code) === keyOf(selected)) || null;
    const listOf = (kind, source = catalog) => kind === 'category' ? source.categories : kind === 'level' ? category(source)?.levels || [] : source.quick;
    const row = (kind, index, title, note, name, on = false) => `<div class="ak-row${on ? ' is-selected' : ''}" data-kind="${kind}" data-index="${index}">
        <button type="button" class="ak-grip" title="Ziehen zum Sortieren, auch mit den Pfeiltasten" aria-label="${esc(name)} verschieben">${GRIP}</button>
        ${kind === 'category' ? `<button type="button" class="ak-main" aria-pressed="${on}">` : '<div class="ak-main">'}<span class="font-bold text-white">${esc(title)}</span>${note ? `<span class="text-xs text-slate-400">${esc(note)}</span>` : ''}${kind === 'category' ? '</button>' : '</div>'}
        <button type="button" class="ak-tool bg-slate-700 text-sky-200" data-do="edit" title="Bearbeiten" aria-label="${esc(name)} bearbeiten">✎</button><button type="button" class="ak-tool bg-red-950 text-red-200" data-do="delete" title="Löschen" aria-label="${esc(name)} löschen">${TRASH}</button></div>`;
    const empty = text => `<p class="text-sm text-slate-500 italic">${text}</p>`;
    function render() {
        if (!category()) selected = catalog.categories[0]?.code || '';
        const current = category();
        byId('alarm-keywords-categories').innerHTML = catalog.categories.map((entry, i) => row('category', i, entry.name ? `${entry.code} – ${entry.name}` : entry.code, entry.levels.map(level => level.code).join(' · ') || 'noch keine Stufen', `Kategorie ${entry.code}`, entry === current)).join('') || empty('Noch keine Kategorien angelegt.');
        byId('alarm-keywords-levels-title').textContent = current ? `Stufen von ${current.name ? `${current.code} – ${current.name}` : current.code}` : 'Stufen';
        byId('alarm-keywords-levels').innerHTML = current?.levels.map((level, i) => row('level', i, level.code, level.meaning, `Stufe ${level.code}`)).join('') || empty(current ? 'Noch keine Stufen angelegt.' : 'Zuerst links eine Kategorie anlegen.');
        byId('alarm-keywords-quick').innerHTML = catalog.quick.map((item, i) => row('quick', i, `${item.code} – ${item.text}`, hazardName(item.hazard), `Schnellwahl ${item.code}`)).join('') || empty('Keine Schnellwahl angelegt.');
        byId('alarm-keywords-add-level').disabled = !current;
        byId('alarm-keywords-add-quick').disabled = !allLevels().length;
        byId('alarm-keywords-reset').disabled = !own && readable;
        byId('alarm-keywords-error').classList.toggle('hidden', readable);
        byId('alarm-keywords-body').classList.toggle('hidden', !readable);
    }
    const hazards = () => (typeof TACTICAL_SYMBOLS === 'undefined' ? [] : TACTICAL_SYMBOLS).filter(symbol => symbol.category === 'hazards');
    const hazardName = id => hazards().find(symbol => symbol.id === id)?.name || '';

    async function open() { await load(); render(); byId('alarm-keywords-modal').classList.remove('hidden'); }
    const close = () => byId('alarm-keywords-modal').classList.add('hidden');

    // Ein Formular für Kategorie, Stufe und Schnellwahl; index < 0 legt neu an
    function openEditor(kind, index) {
        const item = listOf(kind)[index], quick = kind === 'quick', word = { category: 'Kategorie', level: 'Stufe', quick: 'Schnellwahl' }[kind];
        editing = { kind, index };
        byId('alarm-keyword-edit-title').textContent = `${word} ${item ? 'bearbeiten' : 'anlegen'}${kind === 'level' ? ` (${category().code})` : ''}`;
        byId('alarm-keyword-edit-code-row').classList.toggle('hidden', quick);
        ['level', 'hazard'].forEach(name => byId(`alarm-keyword-edit-${name}-row`).classList.toggle('hidden', !quick));
        const code = byId('alarm-keyword-edit-code'), text = byId('alarm-keyword-edit-text');
        code.value = item?.code || (kind === 'level' ? category().code : '');
        code.placeholder = kind === 'category' ? 'z. B. F' : 'z. B. F2Y';
        byId('alarm-keyword-edit-text-label').textContent = { category: 'Bezeichnung (optional)', level: 'Alarmstichwort (Vorschlag, optional)', quick: 'Alarmstichwort' }[kind];
        text.maxLength = kind === 'category' ? 60 : 80;
        text.placeholder = { category: 'z. B. Brand', level: 'z. B. Wohnungsbrand, Menschenleben in Gefahr', quick: 'z. B. Wohnungsbrand' }[kind];
        text.value = (kind === 'category' ? item?.name : kind === 'level' ? item?.meaning : item?.text) || '';
        if (quick) {
            byId('alarm-keyword-edit-level').innerHTML = allLevels().map(level => `<option value="${esc(level.code)}">${esc(level.meaning ? `${level.code} – ${level.meaning}` : level.code)}</option>`).join('');
            if (item) byId('alarm-keyword-edit-level').value = known(item.code);
            byId('alarm-keyword-edit-hazard').innerHTML = '<option value="">Unverändert lassen</option>' + hazards().map(symbol => `<option value="${esc(symbol.id)}">${esc(symbol.name)}</option>`).join('');
            byId('alarm-keyword-edit-hazard').value = hazardName(item?.hazard) ? item.hazard : '';
        }
        byId('alarm-keyword-edit-error').classList.add('hidden');
        byId('alarm-keyword-edit-modal').classList.remove('hidden');
        (quick ? text : code).focus();
    }
    const closeEditor = () => { editing = null; byId('alarm-keyword-edit-modal').classList.add('hidden'); };
    async function submitEditor(event) {
        event.preventDefault();
        if (!editing || busy) return;
        const { kind, index } = editing, next = copy(catalog), list = listOf(kind, next), before = list[index];
        const code = byId('alarm-keyword-edit-code').value.trim(), text = byId('alarm-keyword-edit-text').value.trim();
        const item = kind === 'category' ? { code, name: text, levels: before?.levels || [] } : kind === 'level' ? { code, meaning: text }
            : { code: byId('alarm-keyword-edit-level').value, text, hazard: byId('alarm-keyword-edit-hazard').value };
        if (before) list[index] = item; else list.push(item);
        // Eine umbenannte Stufe nimmt ihre Schnellwahl mit
        if (kind === 'level' && before) next.quick.filter(entry => keyOf(entry.code) === keyOf(before.code)).forEach(entry => { entry.code = code; });
        const wasSelected = selected;
        if (kind === 'category') selected = code;
        busy = true;
        const error = await save(next);
        busy = false;
        if (error) {
            selected = wasSelected; render();
            const box = byId('alarm-keyword-edit-error');
            box.textContent = error; box.classList.remove('hidden');
            return;
        }
        closeEditor();
    }
    async function remove(kind, index) {
        const next = copy(catalog), [item] = listOf(kind, next).splice(index, 1);
        if (!item) return;
        const gone = (kind === 'category' ? item.levels : kind === 'level' ? [item] : []).map(level => keyOf(level.code)), kept = next.quick.filter(entry => !gone.includes(keyOf(entry.code)));
        const lost = next.quick.length - kept.length;
        next.quick = kept;
        const title = { category: `Kategorie ${item.code} löschen?`, level: `Stufe ${item.code} löschen?`, quick: `Schnellwahl „${item.code} – ${item.text}“ löschen?` }[kind];
        const text = [kind === 'category' && item.levels.length ? `Ihre Stufen werden mitgelöscht: ${item.levels.map(level => level.code).join(', ')}.` : '', lost ? `${lost === 1 ? 'Eine Schnellwahl verwendet' : `${lost} Schnellwahlen verwenden`} die gelöschte Stufe und ${lost === 1 ? 'entfällt' : 'entfallen'} ebenfalls.` : '', kind === 'quick' ? 'Der Knopf fehlt danach beim Anlegen eines Einsatzes.' : 'Gespeicherte Szenarien und Debriefings behalten ihr Stichwort.'].filter(Boolean).join(' ');
        if (await planDialogs.ask({ title, text, confirm: 'Löschen' })) await saveOrTell(next, 'Gelöscht.');
    }
    async function reset() {
        if (!await planDialogs.ask({ title: 'Mitgelieferte Liste wiederherstellen?', text: 'Alle eigenen Kategorien, Stufen und Schnellwahlen gehen verloren.', confirm: 'Wiederherstellen' })) return;
        try { await request('DELETE'); use(null); readable = true; render(); showToast('Mitgelieferte Alarmstichworte wiederhergestellt.', 'success'); } catch (error) { showToast(error.message, 'error'); }
    }
    async function move(kind, from, to) {
        const next = copy(catalog), list = listOf(kind, next);
        if (from === to || to < 0 || to >= list.length) return;
        list.splice(to, 0, ...list.splice(from, 1));
        // Sofort zeigen, der Server bestätigt oder die alte Reihenfolge kommt zurück
        const before = catalog;
        catalog = next; render(); catalog = before;
        await saveOrTell(next);
    }

    // Ziehen mit Maus, Stift und Finger. Die Zeilen bleiben bis zum Loslassen an ihrer Stelle im DOM und werden nur
    // verschoben dargestellt, sonst bricht Safari die Berührung ab.
    function startDrag(event) {
        const grip = event.target.closest('.ak-grip'), moving = grip?.closest('.ak-row');
        if (!moving || event.button > 0 || busy) return;
        event.preventDefault();
        const box = moving.parentElement, scroller = byId('alarm-keywords-modal'), rows = [...box.children], from = rows.indexOf(moving);
        const spots = rows.map(entry => ({ top: entry.offsetTop, height: entry.offsetHeight })), gap = rows[1] ? spots[1].top - spots[0].top - spots[0].height : 0;
        const startY = event.clientY, startScroll = scroller.scrollTop, limit = [spots[0].top - spots[from].top, spots.at(-1).top + spots.at(-1).height - spots[from].top - spots[from].height];
        let y = startY, to = from, frame = 0;
        busy = true;
        grip.setPointerCapture?.(event.pointerId);
        moving.classList.add('is-moving'); box.classList.add('ak-list-moving');
        const step = () => {
            const edge = y < 70 ? -9 : y > innerHeight - 70 ? 9 : 0;
            if (edge) scroller.scrollTop += edge;
            const way = y - startY + scroller.scrollTop - startScroll, shift = Math.min(limit[1], Math.max(limit[0], way)), middle = spots[from].top + spots[from].height / 2 + way;
            to = spots.filter((spot, i) => i !== from && spot.top + spot.height / 2 < middle).length;
            moving.style.transform = `translateY(${shift}px)`;
            rows.forEach((entry, i) => { if (i !== from) entry.style.transform = i > from && i <= to ? `translateY(${-spots[from].height - gap}px)` : i < from && i >= to ? `translateY(${spots[from].height + gap}px)` : ''; });
            frame = requestAnimationFrame(step);
        };
        const onMove = e => { if (e.pointerId === event.pointerId) y = e.clientY; };
        const stop = e => {
            if (e.pointerId !== event.pointerId) return;
            if (e.type === 'pointerup') { y = e.clientY; step(); }
            cancelAnimationFrame(frame);
            ['pointermove', 'pointerup', 'pointercancel'].forEach(type => window.removeEventListener(type, type === 'pointermove' ? onMove : stop));
            moving.classList.remove('is-moving'); box.classList.remove('ak-list-moving');
            rows.forEach(entry => { entry.style.transform = ''; });
            busy = false;
            if (e.type === 'pointerup') move(moving.dataset.kind, from, to);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
        step();
    }

    const modal = byId('alarm-keywords-modal');
    modal.addEventListener('pointerdown', startDrag);
    modal.addEventListener('keydown', async event => {
        const entry = event.target.closest('.ak-grip')?.closest('.ak-row'), way = { ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!entry || !way) return;
        event.preventDefault();
        const { kind } = entry.dataset, to = Number(entry.dataset.index) + way;
        await move(kind, to - way, to);
        modal.querySelector(`[data-kind="${kind}"][data-index="${Math.min(Math.max(to, 0), listOf(kind).length - 1)}"] .ak-grip`)?.focus();
    });
    modal.addEventListener('click', event => {
        const entry = event.target.closest('.ak-row'), action = event.target.closest('[data-do]')?.dataset.do;
        if (!entry) return;
        const { kind } = entry.dataset, index = Number(entry.dataset.index);
        if (action === 'edit') openEditor(kind, index);
        else if (action === 'delete') remove(kind, index);
        else if (kind === 'category' && event.target.closest('.ak-main')) { selected = catalog.categories[index].code; render(); if (innerWidth < 768) byId('alarm-keywords-levels-title').scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    });
    const on = (id, type, handler) => byId(id)?.addEventListener(type, handler);
    on('btn-open-alarm-keywords', 'click', open);
    on('alarm-keywords-close', 'click', close);
    on('alarm-keywords-done', 'click', close);
    on('alarm-keywords-reset', 'click', reset);
    on('alarm-keywords-add-category', 'click', () => openEditor('category', -1));
    on('alarm-keywords-add-level', 'click', () => openEditor('level', -1));
    on('alarm-keywords-add-quick', 'click', () => openEditor('quick', -1));
    on('alarm-keyword-edit-form', 'submit', submitEditor);
    on('alarm-keyword-edit-cancel', 'click', closeEditor);

    renderChoices();
    window.planAlarmKeywords = { load, split, join, raise, isIncrease, setSelect, showMission, readMission, hasLevels: () => allLevels().length > 0, catalog: () => copy(catalog) };
    load();
})();
