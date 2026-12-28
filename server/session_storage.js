/*
 * Speichert laufende Übungen in data/sessions/<CODE>/uebung.json, damit sie einen Neustart des Servers überstehen.
 *
 * Geschrieben wird kurz nach jeder Änderung und nicht erst beim Beenden: Beim Schließen des Fensters oder bei
 * Stromausfall bleibt dafür keine Zeit. 24 Stunden nach der letzten Änderung wird eine Übung gelöscht, sofern
 * niemand mehr verbunden ist. Übungsbilder im selben Ordner bleiben davon unberührt.
 */
const fs = require('fs');
const path = require('path');

const FORMAT_VERSION = 1;
const FILE_NAME = 'uebung.json';
const SAVE_DELAY_MS = 250;
const RETRY_DELAY_MS = 2000;
const HEARTBEAT_MS = 30 * 1000;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
// Bis zu dieser Unterbrechung läuft die Übungszeit weiter, danach steht sie beim zuletzt gespeicherten Wert.
const TIMER_GRACE_MS = 10 * 60 * 1000;
// Ereignisnummern springen nach dem Laden vor: Fehlen die letzten Änderungen, trügen neue Ereignisse sonst Nummern,
// die das Fenster der Übungsleitung bereits als erhalten führt, und fehlten im Debriefing.
const SEQ_GAP = 1000;

const PLAIN_FIELDS = ['trainerTokenHash', 'createdAt', 'dispatchUnits', 'unitIds', 'vehicleIds', 'vehicleStatuses', 'vehicleStrengths', 'incidentLog', 'drawings', 'pendingVehicleIds', 'pendingUntil', 'pendingRealarms', 'dispatchState', 'timer', 'lastCamera', 'tokenBaseId', 'trainerSeq', 'trainerJournal'];
const MAP_FIELDS = ['tokens', 'roleAssignments', 'messages', 'controlCenterMessages'];
const SET_FIELDS = ['removedDrawingIds', 'seenMessageIds'];

function newSession(trainerTokenHash) {
  return { clients: new Set(), trainerId: null, trainerTokenHash, lastSnapshot: null, dispatchUnits: {}, unitIds: [], vehicleIds: [], vehicleStatuses: {}, vehicleStrengths: {}, incidentLog: [], drawings: [], pendingVehicleIds: [], pendingUntil: 0, tokens: new Map(), roleAssignments: new Map(), messages: new Map(), controlCenterMessages: new Map(), observerSubscriptions: new Map(), observerStateSubscriptions: new Map(), createdAt: Date.now() };
}

function serializeSession(session) {
  const value = {};
  for (const key of PLAIN_FIELDS) if (session[key] !== undefined) value[key] = session[key];
  for (const key of MAP_FIELDS) value[key] = [...session[key].entries()];
  for (const key of SET_FIELDS) if (session[key]) value[key] = [...session[key]];
  // Zeichen, Zeichnungen und Protokoll führt der Server gesondert; currentSessionSnapshot() setzt sie wieder ein.
  if (session.lastSnapshot) {
    const { tokens, drawings, incidentLog, ...payload } = session.lastSnapshot.payload || {};
    value.lastSnapshot = { ...session.lastSnapshot, payload };
  }
  return JSON.stringify(value);
}

function restoreSession(stored, aliveAt, now = Date.now()) {
  if (!stored || typeof stored !== 'object' || typeof stored.trainerTokenHash !== 'string' || !stored.trainerTokenHash) throw new Error('unvollständig');
  const session = newSession(stored.trainerTokenHash);
  for (const key of PLAIN_FIELDS) {
    if (stored[key] === undefined || stored[key] === null) continue;
    if (session[key] !== undefined && Array.isArray(session[key]) !== Array.isArray(stored[key])) throw new Error(`Feld ${key} ungültig`);
    session[key] = stored[key];
  }
  for (const key of MAP_FIELDS) session[key] = new Map(stored[key] || []);
  for (const key of SET_FIELDS) if (stored[key]) session[key] = new Set(stored[key]);
  if (stored.lastSnapshot) session.lastSnapshot = { ...stored.lastSnapshot, payload: { ...stored.lastSnapshot.payload, incidentLog: [...session.incidentLog] } };
  session.trainerSeq = (Number(session.trainerSeq) || 0) + SEQ_GAP;
  if (now - aliveAt > TIMER_GRACE_MS) {
    const pause = timer => {
      if (!timer?.running) return timer;
      const elapsed = Math.max(0, Math.floor((aliveAt - timer.snapshotAt) / 1000)) * (Number(timer.speed) || 1);
      return { ...timer, running: false, seconds: timer.seconds + elapsed, snapshotAt: now };
    };
    session.timer = pause(session.timer);
    if (session.lastSnapshot?.payload?.timer) session.lastSnapshot.payload.timer = pause(session.lastSnapshot.payload.timer);
  }
  return session;
}

/*
 * dir: data/sessions, sessions: Map der laufenden Übungen, log(eintrag): Serverprotokoll,
 * onFailure(session): meldet einmalig, dass eine Übung nicht gespeichert werden kann; true = Meldung zugestellt.
 */
function createSessionStorage({ dir, sessions, log, onFailure }) {
  const states = new Map(); // Übungscode → { content, changedAt, dirty, timer, writing, failures, reported }
  const stateOf = code => { if (!states.has(code)) states.set(code, { content: null, changedAt: Date.now(), dirty: false, timer: null, writing: false, failures: 0, reported: false }); return states.get(code); };
  const fileOf = code => path.join(dir, code, FILE_NAME);
  const envelope = (code, state) => `{"formatVersion":${FORMAT_VERSION},"sessionCode":${JSON.stringify(code)},"changedAt":${state.changedAt},"aliveAt":${Date.now()},"session":${state.content}}`;
  let tempNumber = 0;
  const expired = []; // beim Laden gefundene abgelaufene Übungen
  const tempOf = code => `${fileOf(code)}.${process.pid}.${++tempNumber}.tmp`;

  // Übernimmt den aktuellen Stand; false, wenn sich nichts geändert hat.
  function capture(code, state) {
    const content = serializeSession(sessions.get(code));
    if (content === state.content) return false;
    state.content = content;
    state.changedAt = Date.now();
    return true;
  }
  function schedule(code, state, delay) {
    if (state.timer || state.writing) return;
    state.timer = setTimeout(() => { state.timer = null; write(code, state); }, delay);
    state.timer.unref();
  }
  async function write(code, state) {
    if (!sessions.has(code) || state.writing) return;
    state.writing = true;
    const force = state.dirty === 'force';
    state.dirty = false;
    const temp = tempOf(code);
    try {
      if (capture(code, state) || force || state.failures) {
        await fs.promises.mkdir(path.dirname(temp), { recursive: true });
        const handle = await fs.promises.open(temp, 'w');
        try { await handle.writeFile(envelope(code, state)); await handle.sync(); } finally { await handle.close(); }
        await fs.promises.rename(temp, fileOf(code));
      }
      if (state.reported) log({ level: 'info', category: 'storage', message: 'Übung wird wieder gespeichert.', sessionCode: code });
      state.failures = 0;
      state.reported = false;
    } catch (error) {
      fs.promises.rm(temp, { force: true }).catch(() => {});
      state.failures++;
      state.dirty = 'force';
      if (state.failures === 1) log({ level: 'error', category: 'storage', message: `Übung konnte nicht gespeichert werden: ${error.message}`, sessionCode: code });
      // Unter Windows sperrt ein Virenscanner Dateien mitunter kurz; erst nach wiederholtem Fehlschlag melden.
      if (state.failures >= 3 && !state.reported) state.reported = onFailure(sessions.get(code)) === true;
    }
    state.writing = false;
    if (state.dirty) schedule(code, state, state.failures ? RETRY_DELAY_MS : SAVE_DELAY_MS);
  }
  function markChanged(code, force = false) {
    if (!sessions.has(code)) return;
    const state = stateOf(code);
    state.dirty = force || state.dirty === 'force' ? 'force' : true;
    schedule(code, state, SAVE_DELAY_MS);
  }
  // Beim Beenden: ohne Umwege alles sichern, was noch aussteht.
  function saveAllNow() {
    for (const code of sessions.keys()) {
      const state = stateOf(code), temp = tempOf(code);
      try {
        const changed = capture(code, state), running = !!sessions.get(code).timer?.running;
        if (!changed && !running && !state.dirty && !state.writing) continue;
        fs.mkdirSync(path.dirname(temp), { recursive: true });
        fs.writeFileSync(temp, envelope(code, state));
        fs.renameSync(temp, fileOf(code));
        state.dirty = false;
      } catch (error) { console.warn(`[ÜBUNGEN] ${code} konnte beim Beenden nicht gespeichert werden: ${error.message}`); }
    }
  }
  function removeFiles(code) {
    const folder = path.join(dir, code);
    try { fs.rmSync(path.join(folder, FILE_NAME), { force: true }); } catch (error) { log({ level: 'warn', category: 'storage', message: `Abgelaufene Übung konnte nicht gelöscht werden: ${error.message}`, sessionCode: code }); }
    try { fs.rmdirSync(folder); } catch (_) {} // gelingt nur bei leerem Ordner, Bilder bleiben erhalten
  }
  function cleanup(now = Date.now()) {
    for (const [code, session] of [...sessions]) {
      if (session.clients.size || now - stateOf(code).changedAt <= RETENTION_MS) continue;
      clearTimeout(states.get(code).timer);
      sessions.delete(code);
      states.delete(code);
      removeFiles(code);
      log({ level: 'info', category: 'storage', message: 'Übung 24 Stunden nach der letzten Änderung gelöscht.', sessionCode: code });
    }
    // Reste: beschädigte oder von einer neueren Version stammende Dateien und abgebrochene Zwischendateien
    for (const code of folders()) for (const name of names(code)) {
      if (name === FILE_NAME ? sessions.has(code) : !name.startsWith(`${FILE_NAME}.`)) continue;
      const file = path.join(dir, code, name);
      try { if (now - fs.statSync(file).mtimeMs > RETENTION_MS) fs.rmSync(file, { force: true }); } catch (_) {}
    }
  }
  const folders = () => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter(item => item.isDirectory()).map(item => item.name); } catch (_) { return []; } };
  const names = code => { try { return fs.readdirSync(path.join(dir, code)); } catch (_) { return []; } };

  function loadAll(now = Date.now()) {
    for (const code of folders()) {
      const file = fileOf(code);
      if (!/^[A-Z0-9]{6}$/.test(code) || !fs.existsSync(file)) continue;
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (Number(data?.formatVersion) > FORMAT_VERSION) { console.warn(`[ÜBUNGEN] ${code} stammt aus einer neueren Version und wird nicht geladen.`); continue; }
        if (data?.formatVersion !== FORMAT_VERSION || data.sessionCode !== code || !Number.isFinite(data.changedAt) || !Number.isFinite(data.aliveAt)) throw new Error('unbekannter Aufbau');
        if (now - data.changedAt > RETENTION_MS) { expired.push(code); continue; }
        sessions.set(code, restoreSession(data.session, data.aliveAt, now));
        const state = stateOf(code);
        state.changedAt = data.changedAt;
        state.content = serializeSession(sessions.get(code)); // Laden allein ist keine Änderung und verlängert die Frist nicht
      } catch (error) {
        console.warn(`[ÜBUNGEN] ${code} konnte nicht geladen werden (${error.message}). Die Datei wurde beiseitegelegt.`);
        log({ level: 'error', category: 'storage', message: `Übung konnte nicht geladen werden: ${error.message}`, sessionCode: code });
        try { fs.renameSync(file, `${file}.defekt`); } catch (_) {}
      }
    }
    return sessions.size;
  }
  // Erst aufrufen, wenn der Server seinen Port belegt hat: Ein versehentlich doppelt gestarteter Server darf die Dateien des laufenden nicht anfassen.
  function start() {
    expired.splice(0).forEach(removeFiles);
    cleanup();
    for (const code of sessions.keys()) markChanged(code, true);
    process.on('exit', saveAllNow);
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) try { process.on(signal, () => process.exit(0)); } catch (_) {}
    setInterval(cleanup, CLEANUP_INTERVAL_MS).unref();
    // Bei laufender Übungszeit regelmäßig schreiben: Daran lässt sich nach einem Absturz die Dauer der Unterbrechung ablesen.
    setInterval(() => { for (const [code, session] of sessions) if (session.timer?.running) markChanged(code, true); }, HEARTBEAT_MS).unref();
  }
  return { markChanged, loadAll, start, changedAt: code => stateOf(code).changedAt };
}

module.exports = { createSessionStorage, newSession };
