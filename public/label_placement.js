/*
 * Beschriftungen auf der Hauptkarte (2D) ohne gegenseitige Überdeckung. Gilt nur für die Anzeige in diesem Fenster.
 *
 * Eine Beschriftung steht unter ihrem Symbol, sonst darüber, rechts, links oder nach der Seite versetzt. Passt sie mit Notiz nirgends, entfällt
 * zuerst die Notiz, danach die ganze Beschriftung. Sie erscheint wieder, sobald Platz ist oder das Zeichen ausgewählt wird.
 * Längen, Bereichsnamen und Notizen der Zeichenfläche stehen fest, ihnen weichen die Zeichen aus. „gesetzt von …“ tritt hinter allem zurück.
 *
 * Gerechnet wird nach dem Zeichnen und kurz nach Bewegungen, nicht solange hier ein Zeichen gezogen oder gedreht wird.
 * In 3D, in der Wiedergabe und in Lagebildern bleibt die Beschriftung unter dem Symbol.
 */
const LABEL_PLACES = ['below', 'above', 'right', 'left', 'below-right', 'below-left', 'above-right', 'above-left'];
const LABEL_PRIORITY = { vehicles: 0, units: 1, hazards: 2, supplies: 3 };
const LABEL_GAP = 3;
const labelPlaces = new Map(); // uid -> { place, note }, gilt auch für neu aufgebaute Zeichen während des Ziehens
let labelRects = [], drawingLabelRects = [], creatorTags = [], labelFrame = null, labelTimer = null;

const labelsOverlap = (a, b, gap = 1) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
// Rechteck gegen gedrehtes Symbol { x, y (Mitte), halfLength, halfWidth, angle }: Es gibt eine Achse, die beide trennt, oder sie überdecken sich.
function labelCoversSymbol(rect, symbol) {
    const cos = Math.cos(symbol.angle), sin = Math.sin(symbol.angle), w = rect.width / 2, h = rect.height / 2;
    const x = rect.x + w - symbol.x, y = rect.y + h - symbol.y;
    return Math.abs(x) < w + symbol.extentX && Math.abs(y) < h + symbol.extentY
        && Math.abs(x * cos + y * sin) < symbol.halfLength + w * Math.abs(cos) + h * Math.abs(sin)
        && Math.abs(y * cos - x * sin) < symbol.halfWidth + w * Math.abs(sin) + h * Math.abs(cos);
}

// Während einer eigenen Bewegung bleiben alle Beschriftungen, wo sie sind.
function labelsBusy() { return !!state.activeDraggingUid || !!state.activeRotation; }
// Direkt nach dem Neuzeichnen, noch bevor der Browser das Bild zeigt.
function placeLabelsNextFrame() { labelFrame ??= requestAnimationFrame(() => { labelFrame = null; placeTokenLabels(); }); }
// Nach Bewegungen: erst wenn kurz Ruhe ist, damit nichts springt, während andere ein Zeichen ziehen.
function placeLabelsSoon() {
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => { if (!labelsBusy()) placeTokenLabels(); }, 150);
}

// Maße aller sichtbaren Zeichen in Punkten der Zeichenebene. Erst alles lesen, dann schreiben, damit der Browser nur einmal rechnet.
function measureTokenLabels() {
    const order = new Map(state.tokens.map((token, index) => [token.uid, { token, index }]));
    return [...document.querySelectorAll('#tokens-layer > .tactical-token')].flatMap(el => {
        const texts = el.querySelector('.token-texts'), known = order.get(el.dataset.uid);
        if (!texts || !known || !el.offsetWidth) return [];
        const { token, index } = known, symbol = tokenSymbolDefinition(token), scale = tokenScale(token, symbol), outline = el.classList.contains('as-outline');
        const box = outline ? el.querySelector('.token-outline') : null, x = parseFloat(el.style.left), y = parseFloat(el.style.top);
        const length = box ? parseFloat(box.style.width) : el.offsetWidth - 2 * TOKEN_PADDING, width = box ? parseFloat(box.style.height) : el.offsetHeight - 2 * TOKEN_PADDING;
        const angle = (Number(token.rotation) || 0) * Math.PI / 180, halfLength = length * scale / 2, halfWidth = width * scale / 2, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
        const note = texts.querySelector('.token-note'), fixed = [outline ? el.querySelector('.token-reach') : null, el.querySelector('.exploration-image-badge')];
        return [{
            el, texts, uid: token.uid, scale, note, fixed: fixed.filter(Boolean).map(node => node.getBoundingClientRect()),
            rank: (token.uid === state.selectedTokenId ? -100 : 0) + LABEL_PRIORITY[tokenLayer(token)], index,
            symbol: { x, y, angle, halfLength, halfWidth, extentX: halfLength * cos + halfWidth * sin, extentY: halfLength * sin + halfWidth * cos },
            top: (texts.offsetTop - el.offsetHeight / 2) * scale, width: texts.offsetWidth * scale, height: texts.offsetHeight * scale,
            shortHeight: note ? note.offsetTop * scale : 0, fog: el.classList.contains('hidden-fog-trainer') ? 14 * scale : 0
        }];
    });
}
// Lage einer Beschriftung an einem Platz aus LABEL_PLACES; „below“ ist der aus der Seitengestaltung, „-right“ und „-left“ versetzen um die halbe Breite.
function labelRect(item, place, height) {
    const { x, y, extentX, extentY } = item.symbol, { width } = item;
    if (place === 'right') return { x: x + extentX + LABEL_GAP, y: y - height / 2, width, height };
    if (place === 'left') return { x: x - extentX - LABEL_GAP - width, y: y - height / 2, width, height };
    const aside = place.endsWith('-right') ? 0 : place.endsWith('-left') ? -width : -width / 2;
    return { x: x + aside, y: place.startsWith('above') ? y - extentY - item.fog - LABEL_GAP - height : y + item.top, width, height };
}

function placeTokenLabels() {
    // Lagebilder zeigen alle Beschriftungen unter dem Symbol, in 3D ist die Ebene ausgeblendet.
    if (layerCapture || state.view3dActive) return;
    const items = measureTokenLabels(), layer = document.getElementById('tokens-layer').getBoundingClientRect(), busy = labelsBusy();
    const symbols = items.map(item => item.symbol), taken = [...drawingLabelRects];
    // Reichweite der Drehleiter und Knopf für das Erkundungsbild haben feste Plätze.
    items.forEach(item => item.fixed.forEach(rect => taken.push({ x: rect.left - layer.left, y: rect.top - layer.top, width: rect.width, height: rect.height })));
    if (!busy) labelPlaces.clear();
    labelRects = [];
    items.sort((a, b) => a.rank - b.rank || a.index - b.index).forEach(item => {
        if (!item.height) return;
        const free = rect => !taken.some(other => labelsOverlap(rect, other)) && !symbols.some(symbol => symbol !== item.symbol && labelCoversSymbol(rect, symbol));
        const search = height => LABEL_PLACES.find(place => free(labelRect(item, place, height)));
        let choice = busy ? labelPlaces.get(item.uid) || { place: 'below', note: true } : null;
        if (!choice) {
            let place = search(item.height), note = true;
            if (!place && item.shortHeight > 1) { place = search(item.shortHeight); note = !place; }
            // Das ausgewählte Zeichen behält seine Beschriftung in jedem Fall.
            choice = { place: place || (item.rank < 0 ? 'below' : null), note };
            labelPlaces.set(item.uid, choice);
        }
        const { texts, scale } = item, height = choice.note ? item.height : item.shortHeight;
        texts.classList.toggle('is-away', !choice.place);
        texts.classList.toggle('note-away', !choice.note);
        if (!choice.place) { texts.style.translate = ''; return; }
        const rect = labelRect(item, choice.place, height), home = labelRect(item, 'below', height);
        texts.style.translate = choice.place === 'below' ? '' : `${((rect.x - home.x) / scale).toFixed(1)}px ${((rect.y - home.y) / scale).toFixed(1)}px`;
        taken.push(rect); labelRects.push(rect);
    });
    if (!busy && creatorTags.some(tag => tag.shown !== creatorTagFits(tag))) redrawCanvas();
}

// Alle Beschriftungen vollständig unter das Symbol, für die Kopie, aus der ein Lagebild entsteht.
function resetLabelPlaces(root) {
    root.querySelectorAll('.token-texts').forEach(texts => { texts.style.translate = ''; texts.classList.remove('is-away', 'note-away'); });
}

/*
 * Beschriftungen der Zeichenfläche. entries: [{ item, shapes, tag }] in Punkten der Platte, tag = Rechteck von „gesetzt von …“ oder null.
 * Liefert dieselben Einträge ohne die Längen und Bereichsnamen, die eine andere Beschriftung der Zeichenfläche überdecken würden.
 */
function arrangeDrawingLabels(entries) {
    if (layerCapture) return entries;
    const origin = L.DomUtil.getPosition(document.getElementById('drawing-canvas')) || { x: 0, y: 0 }, fixed = [];
    const toLayer = rect => ({ x: rect.x + origin.x, y: rect.y + origin.y, width: rect.width, height: rect.height });
    const rank = ({ item }) => item.id === state.selectedDrawingId ? 0 : item.type === 'note' ? 1 : DRAWING_ZONES[item.type] ? 2 : 3;
    const dropped = new Set();
    entries.map((entry, index) => ({ entry, index })).sort((a, b) => rank(a.entry) - rank(b.entry) || a.index - b.index).forEach(({ entry }) => {
        entry.shapes.filter(shape => shape.kind === 'badge').forEach(shape => {
            const rect = toLayer(shape);
            // Notizen sind Inhalt und bleiben immer stehen.
            if (rank(entry) > 1 && fixed.some(other => labelsOverlap(rect, other))) dropped.add(shape); else fixed.push(rect);
        });
    });
    const before = JSON.stringify(drawingLabelRects.map(rect => [rect.x, rect.y, rect.width].map(Math.round)));
    drawingLabelRects = fixed;
    if (before !== JSON.stringify(fixed.map(rect => [rect.x, rect.y, rect.width].map(Math.round)))) placeLabelsSoon();
    creatorTags = [];
    return entries.map(entry => {
        let tag = null;
        if (entry.tag) {
            const candidate = { ...toLayer(entry.tag), id: entry.item.id };
            candidate.shown = creatorTagFits(candidate);
            creatorTags.push(candidate);
            if (candidate.shown) tag = entry.tag;
        }
        return { ...entry, tag, shapes: entry.shapes.filter(shape => !dropped.has(shape)) };
    });
}
// „gesetzt von …“ hat Platz, solange dort weder eine andere Beschriftung noch ein früher gezeichneter Vermerk steht.
function creatorTagFits(tag) {
    if (tag.id === state.selectedDrawingId) return true;
    const own = creatorTags.indexOf(tag), earlier = creatorTags.slice(0, own < 0 ? undefined : own).filter(other => other.shown);
    return ![...drawingLabelRects, ...labelRects, ...earlier].some(other => labelsOverlap(tag, other, 0));
}
