/*
 * Nachträgliches Bearbeiten ausgewählter Zeichnungen in 2D und 3D (dort am Boden): Griffe an Enden und Knicken, Radius von
 * Bereichen, Verschieben und Text von Notizen. Gezeichnet wird weiter in map_rendering.js, übertragen wird erst beim
 * Loslassen mit broadcastDrawingChange(). Bis dahin liegt die Änderung nur als Entwurf in drawingEdit.
 */
// Laufendes Ziehen: { id, base, draft, spec, … } oder null
let drawingEdit = null;
const EDIT_ZONES = ['work_zone', 'cordon', 'outer_zone'];
const isEditingDrawing = () => !!drawingEdit;

function editableDrawing() {
    if (!state.selectedDrawingId || !state.mapAvailable || (state.mapZooming && !state.view3dActive) || state.activeTool !== 'select') return null;
    if (isEffectiveObserver() || document.body.classList.contains('observer-mode') || document.body.classList.contains('presentation-mode')) return null;
    const item = state.drawings.find(d => d.id === state.selectedDrawingId);
    return item && isOwnDrawing(item) ? item : null;
}
// Während des Ziehens zeigt dieses Fenster den Entwurf anstelle der gespeicherten Zeichnung.
function shownDrawing(item) { return drawingEdit?.draft && drawingEdit.id === item?.id ? drawingEdit.draft : item; }

// Stellen, an denen der Verlauf spürbar abknickt, höchstens neun. Freihändig gezeichnete Linien haben sonst Hunderte Punkte.
function drawingCorners(points) {
    for (let tolerance = 10; ; tolerance *= 1.5) {
        const keep = new Set([0, points.length - 1]), open = [[0, points.length - 1]];
        while (open.length) {
            const [from, to] = open.pop();
            let farthest = 0, at = -1;
            for (let i = from + 1; i < to; i++) {
                const distance = pointSegmentDistance(points[i].x, points[i].y, points[from], points[to]);
                if (distance > farthest) { farthest = distance; at = i; }
            }
            if (farthest >= tolerance) { keep.add(at); open.push([from, at], [at, to]); }
        }
        if (keep.size <= 9) return [...keep].sort((a, b) => a - b);
    }
}

// Griffe einer Zeichnung mit ihrer Stelle in Bildpunkten.
function drawingHandles(item) {
    const points = (item.type === 'note' ? [item] : item.points || []).map(p => geoToView(p.lat, p.lng)).filter(Boolean);
    if (!points.length) return [];
    if (item.type === 'note') return [{ role: 'move', x: points[0].x - 26, y: points[0].y - 4 }];
    if (EDIT_ZONES.includes(item.type)) return points[1] ? [{ role: 'move', ...points[0] }, { role: 'edge', ...points[1] }] : [];
    if (points.length < 2 || points.length !== item.points.length) return [];
    const corners = drawingCorners(points), last = points.length - 1, handles = [];
    corners.forEach((index, i) => {
        const end = index === 0 ? 'startUid' : index === last ? 'endUid' : null;
        handles.push({ role: 'point', index, from: corners[i - 1] ?? index, to: corners[i + 1] ?? index, end: isHoseTool(item.type) ? end : null, ...points[index] });
        // Kleiner Griff zwischen zwei Knicken: Ziehen fügt dort einen neuen ein.
        if (i === corners.length - 1 || item.type === 'arrow') return;
        const middle = pathMiddle(points.slice(index, corners[i + 1] + 1));
        if (middle.total >= 100) handles.push({ role: 'bend', from: index, to: corners[i + 1], x: middle.x, y: middle.y });
    });
    // Eine angeschlossene Leitung lässt sich nicht als Ganzes verschieben, ihre Enden gehören zum Zeichen.
    if (!item.startUid && !item.endUid) {
        const next = points[corners[1]], length = Math.hypot(next.x - points[0].x, next.y - points[0].y) || 1;
        handles.push({ role: 'move', x: points[0].x - (next.x - points[0].x) / length * 40, y: points[0].y - (next.y - points[0].y) / length * 40 });
    }
    return handles;
}

const EDIT_HANDLE_TITLES = { move: 'Ziehen, um die Zeichnung zu verschieben', edge: 'Ziehen, um den Radius zu ändern', point: 'Ziehen, um diesen Punkt zu verschieben', bend: 'Ziehen, um hier einen Knick einzufügen' };
const EDIT_MOVE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>';

function updateDrawingHandles() {
    const layer = document.getElementById('drawing-handles');
    // Beim Ziehen bleibt der berührte Griff unangetastet, sonst bricht Safari die Bewegung ab.
    if (!layer || drawingEdit) return;
    const item = editableDrawing(), handles = item ? drawingHandles(item) : [];
    while (layer.children.length > handles.length) layer.lastElementChild.remove();
    handles.forEach((spec, i) => {
        let handle = layer.children[i];
        if (!handle) { handle = document.createElement('div'); layer.appendChild(handle); }
        if (handle.dataset.role !== spec.role) {
            handle.dataset.role = spec.role;
            handle.className = 'drawing-handle';
            handle.title = EDIT_HANDLE_TITLES[spec.role];
            handle.innerHTML = `<span class="drawing-handle-knob">${spec.role === 'move' ? EDIT_MOVE_ICON : ''}</span>`;
        }
        handle.style.transform = `translate(${spec.x.toFixed(1)}px, ${spec.y.toFixed(1)}px)`;
    });
}

// Verschiebt den Punkt target; seine Nachbarn bis from und to gehen anteilig mit, damit der gezeichnete Verlauf erhalten bleibt.
function bendPoints(points, target, from, to, delta) {
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1] + metersBetweenGeo(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng));
    return points.map((p, i) => {
        const span = i < target ? along[target] - along[from] : along[to] - along[target];
        const share = i === target ? 1 : i <= from || i >= to || !span ? 0 : i < target ? (along[i] - along[from]) / span : (along[to] - along[i]) / span;
        return share ? { lat: p.lat + delta.lat * share, lng: p.lng + delta.lng * share } : { lat: p.lat, lng: p.lng };
    });
}

// Entwurf für die Zeigerposition pos (Bildpunkte auf der Karte).
function draftDrawing({ base, spec, touch }, pos) {
    const target = viewToGeo(pos.x, pos.y), origin = viewToGeo(spec.x, spec.y);
    if (!target || !origin) return null;
    const draft = copyOf(base), delta = { lat: target.lat - origin.lat, lng: target.lng - origin.lng };
    const shift = p => ({ ...p, lat: p.lat + delta.lat, lng: p.lng + delta.lng });
    if (spec.role === 'move') {
        if (base.type === 'note') return shift(draft);
        draft.points = draft.points.map(shift);
    } else if (spec.role === 'edge') draft.points[1] = target;
    else if (spec.role === 'bend') {
        const part = base.points.slice(spec.from, spec.to + 1).map(p => geoToView(p.lat, p.lng));
        let rest = pathMiddle(part).total / 2, at = 1;
        while (at < part.length - 1 && rest > Math.hypot(part[at].x - part[at - 1].x, part[at].y - part[at - 1].y)) { rest -= Math.hypot(part[at].x - part[at - 1].x, part[at].y - part[at - 1].y); at++; }
        const index = spec.from + at, points = [...base.points.slice(0, index), { lat: origin.lat, lng: origin.lng }, ...base.points.slice(index)];
        draft.points = bendPoints(points, index, spec.from, spec.to + 1, delta);
    } else draft.points = bendPoints(base.points, spec.index, spec.from, spec.to, delta);
    if (EDIT_ZONES.includes(draft.type)) draft.radiusMeters = metersBetweenGeo(draft.points[0].lat, draft.points[0].lng, draft.points[1].lat, draft.points[1].lng);
    if (!spec.end) return draft;
    // Leitungsende: rastet wie beim Zeichnen ein oder wird vom Zeichen gelöst.
    const other = spec.end === 'startUid' ? 'endUid' : 'startUid', dock = hoseDockAt(pos, touch, base[other]);
    if (dock) draft[spec.end] = dock.uid; else delete draft[spec.end];
    markHoseDock(dock?.uid);
    const docked = dockedHosePath(draft, touch);
    if (base[other]) docked[other] = base[other];
    return docked;
}

// Ersetzt eine Zeichnung im Lagebild, merkt den Schritt und sendet ihn.
function changeDrawing(id, base, draft) {
    const index = state.drawings.findIndex(d => d.id === id);
    if (index < 0 || !isOwnDrawing(state.drawings[index]) || (draft.type !== 'note' && !(draft.points?.length >= 2))) return false;
    state.drawings[index] = draft;
    rememberStep({ kind: 'edit', id, from: base, to: copyOf(draft) });
    broadcastDrawingChange([draft]);
    return true;
}
// Vergleichswert für „Rückgängig“. Angeschlossene Enden zählen nicht, sie wandern mit ihrem Zeichen.
function drawingSignature(item) {
    const round = p => [Number(p.lat).toFixed(8), Number(p.lng).toFixed(8)], last = (item.points?.length || 0) - 1;
    return JSON.stringify([item.type, item.text || '', item.startUid || '', item.endUid || '', item.type === 'note' ? round(item) : item.points.map((p, i) => (i === 0 && item.startUid) || (i === last && item.endUid) ? '' : round(p))]);
}

let editingNoteId = null;
function editSelectedNote() {
    const item = editableDrawing(), at = item?.type === 'note' && geoToView(item.lat, item.lng);
    if (!at) return;
    openInlineNoteInput(at.x, at.y + 24, item);
}

function setupDrawingEdit() {
    const layer = document.getElementById('drawing-handles'), board = document.getElementById('board-container');
    if (!layer) return;
    document.getElementById('btn-edit-selected-note').addEventListener('click', editSelectedNote);
    const place = (handle, pos) => { handle.style.transform = `translate(${pos.x.toFixed(1)}px, ${pos.y.toFixed(1)}px)`; };
    layer.addEventListener('pointerdown', event => {
        const handle = event.target.closest('.drawing-handle'), item = editableDrawing();
        if (!handle || !item || drawingEdit || event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const spec = drawingHandles(item)[[...layer.children].indexOf(handle)], rect = board.getBoundingClientRect();
        if (!spec) return;
        const x = event.clientX - rect.left, y = event.clientY - rect.top;
        drawingEdit = { id: item.id, base: copyOf(item), draft: null, spec, handle, pointer: event.pointerId, touch: event.pointerType !== 'mouse', startX: x, startY: y, offsetX: spec.x - x, offsetY: spec.y - y };
        try { handle.setPointerCapture(event.pointerId); } catch (_) {}
    });
    layer.addEventListener('pointermove', event => {
        const edit = drawingEdit;
        if (!edit || event.pointerId !== edit.pointer) return;
        event.preventDefault();
        const rect = board.getBoundingClientRect(), x = event.clientX - rect.left, y = event.clientY - rect.top;
        if (!edit.draft && Math.hypot(x - edit.startX, y - edit.startY) < 4) return;
        const pos = { x: x + edit.offsetX, y: y + edit.offsetY };
        edit.draft = draftDrawing(edit, pos) || edit.draft;
        layer.classList.add('is-dragging');
        edit.handle.classList.add('is-active');
        place(edit.handle, pos);
        if (edit.spec.role === 'edge' && edit.draft) edit.handle.dataset.value = `Radius ${Math.round(edit.draft.radiusMeters)} m`;
        redrawCanvas();
    });
    const finish = event => {
        const edit = drawingEdit;
        if (!edit || event.pointerId !== edit.pointer) return;
        drawingEdit = null;
        layer.classList.remove('is-dragging');
        edit.handle.classList.remove('is-active');
        delete edit.handle.dataset.value;
        markHoseDock(null);
        if (edit.draft) changeDrawing(edit.id, edit.base, edit.draft);
        else if (edit.base[edit.spec.end] && event.type === 'pointerup') {
            // Antippen ohne Ziehen meint das Zeichen unter dem Griff.
            selectDrawing(null);
            if (state.view3dActive) select3dItem('token', edit.base[edit.spec.end]); else selectToken(edit.base[edit.spec.end]);
            return;
        }
        redrawCanvas();
    };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(name => layer.addEventListener(name, finish));
    // Hält Safari davon ab, das Ziehen zugunsten eigener Gesten abzubrechen.
    layer.addEventListener('touchstart', event => { if (event.cancelable) event.preventDefault(); }, { passive: false });
}
