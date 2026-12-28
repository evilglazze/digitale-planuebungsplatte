// Hinweis auf neue Versionen, Neuerungen und Aktualisieren per Knopf (Server: server/update.js, server/starter.js).
// Läuft in der Hauptanwendung und auf der Startseite, dort ohne deren Gestaltung und Hilfsfunktionen.
// Nur für die Übungsleitung; Fenster von Teilnehmenden und Beobachtenden laden sich nach einem Update lediglich neu.
(function () {
    'use strict';
    const params = new URLSearchParams(location.search), app = /index\.html$/.test(location.pathname);
    const practice = params.has('einweisung'), trainer = !practice && !['student', 'observer'].includes(params.get('role'));
    const DONE_KEY = 'ffw_update_fertig';
    const byId = id => document.getElementById(id);
    let status = null, seen = null, expected = '', timer = null, confirming = false, message = '', denied = false;

    // Startseite: Der Schlüssel einer hier erstellten Übung weist die Übungsleitung aus. In der Anwendung setzt ihn index.html selbst.
    function token() {
        if (app) return '';
        try { const key = Object.keys(localStorage).filter(name => name.startsWith('ffw_trainer_token_v1_')).find(name => !badKeys.has(name)); return key ? [key, localStorage.getItem(key)] : ''; } catch (_) { return ''; }
    }
    const badKeys = new Set();
    async function call(method = 'GET', path = '', body) {
        const key = token();
        const response = await fetch(`/api/update${path}`, { method, cache: 'no-store', headers: { ...(method === 'GET' ? {} : { 'X-Plan-Update': '1' }), ...(key ? { 'X-Uebungsleitung-Token': key[1] } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        if (response.status === 403 && key) { badKeys.add(key[0]); return call(method, path, body); } // abgelaufene Übung, nächster Schlüssel
        const answer = await response.json().catch(() => ({}));
        if (!response.ok) throw Object.assign(new Error(answer.error || 'Die Anfrage ist fehlgeschlagen.'), { status: response.status });
        return answer;
    }
    const version = () => fetch('/api/version', { cache: 'no-store' }).then(response => response.ok ? response.json() : null).catch(() => null);
    const available = () => status?.enabled && status.releases?.[0]?.version || '';

    async function load() {
        try { const answer = await call(); if (typeof answer?.enabled === 'boolean') status = answer; denied = false; } catch (error) { denied = error.status === 403; /* sonst: Server kurz nicht erreichbar */ }
        showHint();
    }
    // Ohne Server verwaltet nur dieses Fenster die Lage, ein Neuladen leert sie.
    const localReason = () => app && typeof state !== 'undefined' && params.get('sync') !== 'network' && (state.dispatch?.keyword || state.tokens?.length || state.drawings?.length) ? 'Auf der Platte liegt noch eine Übung. Bitte zuerst beenden oder als Szenario speichern und die Platte leeren.' : '';

    // ---- Hinweis ----
    function showHint() {
        const found = available(), label = found ? `Update auf ${found} verfügbar` : 'Version und Updates';
        const button = byId('btn-open-update');
        if (button) {
            button.classList.toggle('hidden', !status?.enabled);
            if (button.lastElementChild.textContent !== label) button.lastElementChild.textContent = label;
        }
        const note = byId('update-note');
        if (note) { note.hidden = !found; note.firstElementChild.textContent = label; }
        window.dispatchEvent(new Event('plan-update'));
    }

    // ---- Dialog ----
    const el = (tag, attributes = {}, ...children) => { const node = document.createElement(tag); for (const [name, value] of Object.entries(attributes)) if (name === 'click') node.addEventListener('click', value); else if (name in node && name !== 'role') node[name] = value; else node.setAttribute(name, value); node.append(...children); return node; };
    // Release-Texte kommen aus dem Netz: nur Überschriften, Listen und Fettschrift, alles als reiner Text eingesetzt.
    function inline(node, text) {
        for (const part of text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').split(/(\*\*[^*]+\*\*|`[^`]+`)/)) if (part) node.append(/^\*\*/.test(part) ? el('b', { textContent: part.slice(2, -2) }) : /^`/.test(part) ? el('code', { textContent: part.slice(1, -1) }) : part);
        return node;
    }
    function notes(text) {
        const box = el('div', { className: 'update-notes' }); let list = null;
        for (const raw of text.split(/\r?\n/)) {
            const line = raw.trim(), item = /^(?:[-*•]|\d+\.)\s+(.*)$/.exec(line), head = /^#{1,6}\s+(.*)$/.exec(line);
            if (item) { if (!list) box.append(list = el('ul')); list.append(inline(el('li'), item[1])); continue; }
            list = null;
            if (!line || /^([-*_])\1{2,}$/.test(line)) continue;
            box.append(inline(el(head ? 'h4' : 'p'), head ? head[1] : line));
        }
        return box;
    }
    const day = value => { const date = new Date(value); return value && !isNaN(date) ? date.toLocaleDateString('de-DE') : ''; };
    const PHASES = { laden: 'Neue Version wird geladen', pruefen: 'Archiv wird geprüft und entpackt', neustart: 'Dateien werden ausgetauscht, der Server startet neu' };

    function build() {
        if (byId('update-modal')) return;
        document.head.append(el('style', { textContent: `
            #update-modal { position: fixed; inset: 0; z-index: 10060; display: flex; align-items: center; justify-content: center; padding: 1rem; background: rgba(2, 6, 23, .85); color: #E2E8F0; }
            #update-modal.hidden { display: none; }
            #update-modal > div { position: relative; display: flex; flex-direction: column; width: 100%; max-width: 42rem; max-height: 100%; overflow: hidden; border: 1px solid #475569; border-radius: 1rem; background: #0F172A; }
            #update-title { margin: 0; padding: 1rem 4rem 1rem 1.25rem; border-bottom: 1px solid #1E293B; background: #020617; color: #FFFFFF; font-size: 1.05rem; font-weight: 800; }
            #update-body { flex: 1; min-height: 0; overflow-y: auto; padding: 1.25rem; font-size: .9rem; line-height: 1.5; }
            #update-body p { margin: 0 0 .75rem; }
            #update-body h3 { margin: 1.25rem 0 .5rem; color: #FFFFFF; font-size: 1rem; font-weight: 800; }
            #update-body h3 small { margin-left: .5rem; color: #94A3B8; font-weight: 400; }
            .update-notes h4 { margin: .9rem 0 .3rem; color: #7DD3FC; font-size: .9rem; font-weight: 700; }
            .update-notes ul { margin: 0 0 .75rem; padding-left: 1.2rem; list-style: disc; }
            .update-notes li { margin: .25rem 0; }
            .update-notes code { font-family: ui-monospace, monospace; color: #FCD34D; }
            #update-body .update-box { margin: 0 0 1rem; padding: .75rem .9rem; border: 1px solid #475569; border-radius: .6rem; background: #1E293B; }
            #update-body .update-box.is-bad { border-color: #F87171; background: #450A0A; }
            #update-body .update-box.is-good { border-color: #34D399; background: #022C22; }
            #update-modal progress { display: block; width: 100%; height: .6rem; margin-top: .6rem; accent-color: #38BDF8; }
            #update-modal label { display: flex; align-items: center; gap: .6rem; margin-top: 1rem; min-height: 2.75rem; color: #CBD5E1; font-size: .85rem; }
            #update-modal label input { flex: none; width: 1.15rem; height: 1.15rem; margin: 0; }
            #update-foot { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .5rem; padding: .75rem 1.25rem; border-top: 1px solid #1E293B; background: #020617; }
            #update-foot :is(button, a) { width: auto; min-height: 2.75rem; margin: 0; padding: 0 1rem; display: inline-flex; align-items: center; border: 1px solid #475569; border-radius: .6rem; background: #1E293B; color: #E2E8F0; font-size: .85rem; font-weight: 700; text-decoration: none; cursor: pointer; }
            #update-foot .is-main { border-color: #0284C7; background: #0369A1; color: #FFFFFF; }
            #update-foot button:disabled { opacity: .45; cursor: default; }
            #update-close:not(.dialog-close) { position: absolute; top: .6rem; right: .75rem; width: auto; margin: 0; padding: .5rem .8rem; border: 1px solid #475569; border-radius: .6rem; background: #1E293B; color: #E2E8F0; font-size: .8rem; }
            #update-toast { position: fixed; left: 50%; bottom: 5rem; z-index: 10070; transform: translateX(-50%); max-width: calc(100vw - 2rem); padding: .75rem 1.1rem; border: 1px solid #34D399; border-radius: .75rem; background: #022C22; color: #D1FAE5; font-size: .9rem; font-weight: 600; }` }));
        document.body.append(el('div', { id: 'update-modal', className: 'hidden fixed inset-0', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'update-title' },
            el('div', {}, el('h2', { id: 'update-title', textContent: 'Version und Updates' }), el('button', { id: 'update-close', type: 'button', textContent: 'Schließen', click: close }), el('div', { id: 'update-body', tabIndex: -1 }), el('div', { id: 'update-foot' }))));
        if (!app) window.addEventListener('keydown', event => { if (event.key === 'Escape') close(); }); // sonst übernimmt das dialogs.js
    }
    const isOpen = () => !!byId('update-modal') && !byId('update-modal').classList.contains('hidden');
    function close() { byId('update-modal').classList.add('hidden'); confirming = false; }

    let drawn = '';
    function render() {
        if (!isOpen()) return;
        const reason = localReason() || status?.blocked || '', running = expected || status?.phase || '';
        const key = JSON.stringify([status && { ...status, progress: 0 }, reason, expected, confirming, message]);
        const bar = byId('update-modal').querySelector('progress');
        if (key === drawn) { if (bar && status?.phase !== 'neustart' && !expected) bar.value = status.progress; return; }
        drawn = key;
        const body = byId('update-body'), foot = byId('update-foot'), scroll = body.scrollTop, box = (text, kind = '') => el('div', { className: `update-box ${kind}`, role: 'status' }, text);
        body.replaceChildren(); foot.replaceChildren();
        if (!status?.enabled) { body.append(el('p', { textContent: 'Der Stand der Updates ließ sich nicht abrufen. Bitte die Verbindung zum Server prüfen.' })); return; }
        const next = available();
        if (running) {
            const phase = expected ? 'neustart' : status.phase, info = box(`${PHASES[phase] || PHASES.laden} …`);
            const progress = el('progress', { max: 100, 'aria-label': 'Fortschritt' });
            if (phase !== 'neustart') progress.value = status.progress;
            info.append(progress);
            body.append(info, el('p', { textContent: 'Bitte den Server nicht ausschalten. Alle Fenster verbinden sich danach von selbst wieder.' }));
        }
        if (message) body.append(box(message, 'is-bad'));
        else if (status.installError) body.append(box(`Das Update wurde abgebrochen, es läuft weiter Version ${status.installed}. ${status.installError}`, 'is-bad'));
        else if (status.result && !status.result.ok && !running) body.append(box(`Das Update auf ${status.result.to} ist fehlgeschlagen, Version ${status.installed} wurde wiederhergestellt. ${status.result.reason}`, 'is-bad'));
        body.append(el('p', { textContent: next ? `Installiert ist Version ${status.installed}, verfügbar ist ${next}.` : `Installiert ist Version ${status.installed}.` + (status.checkedAt && !status.checkError ? ' Das ist der neueste Stand.' : '') }));
        if (status.checkError) body.append(box(status.checkError, 'is-bad'));
        if (next && !running) {
            if (confirming) body.append(box('Der Server startet dabei neu und ist kurz nicht erreichbar. Szenarien, Debriefings, Bilder, Stammdaten und Übungen bleiben erhalten.'));
            else if (status.manual) body.append(box(status.manual));
            else if (reason) body.append(box(reason));
        }
        for (const release of status.releases) body.append(el('h3', { textContent: `Neu in ${release.version}` }, el('small', { textContent: day(release.date) })), notes(release.notes || 'Zu dieser Version gibt es keine Beschreibung.'));
        if (!running) {
            const box = el('input', { type: 'checkbox', checked: status.automatic });
            box.addEventListener('change', () => act('PUT', '/settings', { automatic: box.checked }));
            body.append(el('label', {}, box, 'Automatisch nach neuen Versionen suchen. Dabei fragt der Server bei GitHub nach, Angaben zu Übungen werden nicht übertragen.'));
        }
        body.scrollTop = scroll;
        if (running) return;
        if (confirming) { foot.append(el('button', { type: 'button', textContent: 'Abbrechen', click: () => { confirming = false; render(); } }), el('button', { id: 'update-confirm', type: 'button', className: 'is-main', textContent: `Auf ${next} aktualisieren`, click: install })); return; }
        foot.append(el('button', { id: 'update-search', type: 'button', textContent: status.searching ? 'Suche läuft …' : 'Nach Updates suchen', disabled: status.searching, click: search }));
        if (next && status.manual) { if (status.releases[0].page) foot.append(el('a', { className: 'is-main', href: status.releases[0].page, target: '_blank', rel: 'noopener', textContent: 'Zum Download' })); }
        else if (next) foot.append(el('button', { id: 'update-install', type: 'button', className: 'is-main', textContent: 'Jetzt aktualisieren', disabled: !!reason, click: () => { confirming = true; render(); byId('update-body').scrollTop = 0; } }));
    }
    async function act(method, path, body) {
        message = '';
        try { status = await call(method, path, body); } catch (error) { message = error.status ? error.message : 'Der Server ist nicht erreichbar.'; }
        showHint(); render();
    }
    function search() { status.searching = true; render(); return act('POST', '/search'); }
    async function install() {
        confirming = false;
        const target = available();
        await act('POST', '/install');
        if (!status.phase) return;
        seen ||= await version();
        watch(target);
    }
    // Fortschritt abfragen, danach auf den neu gestarteten Server warten
    function watch(target) {
        clearTimeout(timer);
        timer = setTimeout(async () => {
            const now = await version();
            if (now && seen && now.boot !== seen.boot) {
                expected = '';
                if (now.version === target) { try { sessionStorage.setItem(DONE_KEY, target); } catch (_) {} location.reload(); return; }
                seen = now; await load(); render(); return; // zurückgestellt: Der Dialog nennt den Grund
            }
            if (now) { const before = status; await load(); if (before.phase === 'neustart' && !status.phase) status = before; }
            if (!now || status.phase === 'neustart') expected = target;
            render();
            if (expected || status.phase) watch(target);
        }, expected ? 1200 : 700);
    }
    async function open() {
        build();
        byId('update-modal').classList.remove('hidden');
        drawn = ''; message = ''; confirming = false;
        render();
        await load(); render();
        byId('update-body').focus({ preventScroll: true });
        if (status?.phase) { seen ||= await version(); watch(available()); } else if (status?.enabled && !status.checkedAt && !status.checkError && status.automatic) search();
    }

    // Nach jeder Wiederverbindung: Läuft dort eine andere Version, passt diese Seite nicht mehr dazu.
    async function checkVersion() {
        if (practice || expected) return;
        const now = await version();
        if (!now?.boot) return;
        if (seen && now.version !== seen.version) { location.reload(); return; }
        seen = now;
    }
    window.planUpdate = { open, available, enabled: () => !!status?.enabled, label: () => available() ? `Update auf ${available()} verfügbar` : 'Version und Updates', note: () => status?.installed ? `Installiert: ${status.installed}` : '', checkVersion };

    checkVersion();
    if (!trainer) return;
    if (byId('btn-open-update')) byId('btn-open-update').addEventListener('click', open);
    if (byId('update-note')) byId('update-note').addEventListener('click', open);
    let done = ''; try { done = sessionStorage.getItem(DONE_KEY) || ''; sessionStorage.removeItem(DONE_KEY); } catch (_) {}
    if (done) { build(); const toast = el('div', { id: 'update-toast', role: 'status', textContent: `Aktualisiert: Es läuft jetzt Version ${done}.` }); document.body.append(toast); setTimeout(() => toast.remove(), 8000); }
    load();
    // Startseite auf Geräten von Teilnehmenden: nach der ersten Ablehnung nicht weiter nachfragen
    setTimeout(() => { if (!denied) load(); }, 12000); // Die erste Suche des Servers läuft erst nach seinem Start
    setInterval(() => { if (!denied && !expected && !status?.phase) load(); }, 30 * 60 * 1000);
})();
