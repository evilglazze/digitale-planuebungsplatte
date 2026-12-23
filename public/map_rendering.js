/*
 * Gemeinsame Darstellung von taktischen Zeichen und Zeichnungen.
 *
 * Hauptkarte (2D), 3D-Ansicht, die Karten im Einsatzdialog sowie Wiedergabe, Kartenbilder und
 * HTML-Export des Debriefings beziehen das Aussehen ausschließlich von hier. Änderungen an Größe, Farben oder Beschriftung wirken damit überall.
 *
 * Zeichen:      tokenElement() / fillTokenElement() – das Symbol sitzt mittig auf der Koordinate,
 *               Beschriftung und Notiz hängen darunter und verschieben es nicht.
 * Zeichnungen:  drawingShapes() rechnet ein Zeichnungsobjekt mit einer Projektionsfunktion in
 *               einfache Formen um; paintDrawingShapes() malt sie auf ein Canvas,
 *               drawingShapesSvg() erzeugt daraus SVG.
 */

// ---------------------------------------------------------------- Zeichen

const TOKEN_VEHICLE_SIZE = { width: 108, height: 50.4 };
const TOKEN_DEFAULT_SIZE = { width: 48, height: 40 };
const TOKEN_PADDING = 4;

function tokenSymbolDefinition(token) {
    return resolveTokenSymbolDefinition(token) || unknownHistoricalSymbolDefinition(token.symbolId);
}

// Feste Symbolgröße in Bildpunkten. Eingebaute Zeichen geben sie über ihre Klassen w-… / h-… vor.
function tokenSymbolSize(symbol) {
    if (symbol?.category === 'vehicles') return TOKEN_VEHICLE_SIZE;
    const tag = /<svg\b[^>]*>/i.exec(symbol?.svg || '')?.[0] || '';
    const size = /\bw-(\d+)\s+h-(\d+)\b/.exec(tag);
    return size ? { width: Number(size[1]) * 4, height: Number(size[2]) * 4 } : TOKEN_DEFAULT_SIZE;
}

/*
 * Füllt ein Element als Zeichen. options:
 *   selected   – Auswahlrahmen anzeigen
 *   fogStudent – verdecktes Zeichen ganz ausblenden (simulierte Teilnehmersicht)
 *   imageBadge – Hinweis auf ein Erkundungsbild anzeigen (3D)
 *   symbol     – Symbol vorgeben (Debriefing: damaliges Aussehen)
 *   vehicleStatuses – Fahrzeugstatus vorgeben (Debriefing: damaliger Stand)
 */
function fillTokenElement(el, token, options = {}) {
    const symbol = options.symbol || tokenSymbolDefinition(token), size = tokenSymbolSize(symbol);
    const width = size.width + 2 * TOKEN_PADDING, height = size.height + 2 * TOKEN_PADDING;
    const rotation = Number(token.rotation) || 0, angle = rotation * Math.PI / 180;
    // Die Beschriftung beginnt unter dem gedrehten Symbol.
    const halfHeight = (Math.abs(height * Math.cos(angle)) + Math.abs(width * Math.sin(angle))) / 2;
    const status = token.vehicleId ? ` · S${vehicleStatusDefinition((options.vehicleStatuses || state.vehicleStatuses)[token.vehicleId] ?? 2).code}` : '';

    el.classList.add('tactical-token');
    el.classList.toggle('selected', !!options.selected);
    el.classList.toggle('hidden-fog-student', !!token.hidden && !!options.fogStudent);
    el.classList.toggle('hidden-fog-trainer', !!token.hidden && !options.fogStudent);
    el.dataset.uid = token.uid || '';
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.transform = `translate(-50%, -50%) scale(${Number(token.scale) || 1})`;
    el.innerHTML = `
        <div class="token-box" style="transform: rotate(${rotation}deg);">
            ${symbolGraphicMarkup(symbol, { style: 'width:100%;height:100%;object-fit:contain;display:block;' })}
        </div>
        <div class="token-texts" style="top: calc(50% + ${halfHeight.toFixed(1)}px);">
            ${token.label ? `<div class="token-label">${escapeHtml(token.label)}${status}</div>` : ''}
            ${token.note ? `<div class="token-note">${escapeHtml(token.note)}</div>` : ''}
            ${options.imageBadge && token.linkedImage?.url && !token.hidden ? '<div class="token-image-hint">📷 Bild</div>' : ''}
        </div>`;
    return el;
}

function tokenElement(token, options) {
    return fillTokenElement(document.createElement('div'), token, options);
}

// Zeichen als Leaflet-Symbol für die Karten im Einsatzdialog und im Debriefing.
function tokenLeafletIcon(token, options) {
    return L.divIcon({ className: 'token-map-icon', html: tokenElement(token, options), iconSize: [0, 0], iconAnchor: [0, 0] });
}

// Feuerwehrgerätehaus (3D-Ansicht und Debriefing). Das Symbol sitzt mittig, die Beschriftung hängt darunter.
function homeStationElement() {
    const el = document.createElement('div');
    el.className = 'map3d-home-station';
    el.style.cssText = 'width:58px;height:48px;display:block;pointer-events:none;overflow:visible;filter:drop-shadow(0 4px 8px rgba(0,0,0,.85));';
    el.innerHTML = `<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center"><div style="width:54px;height:42px;background:rgba(15,23,42,.96);border:2px solid #ef4444;border-radius:10px;padding:4px;box-sizing:border-box">${resolveSymbolDefinition('geraetehaus')?.svg || ''}</div><div style="margin-top:4px;background:rgba(153,27,27,.96);color:white;border:1px solid rgba(252,165,165,.8);border-radius:5px;padding:2px 7px;font:bold 10px Arial;white-space:nowrap">Feuerwehrgerätehaus</div></div>`;
    return el;
}

// Die Gestaltungsregeln der Zeichen aus der Seite, für den eigenständigen HTML-Export.
function tokenStyleRules() {
    return [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch (_) { return []; } })
        .filter(rule => /^\.(tactical-token|token-)/.test(rule.selectorText || '')).map(rule => rule.cssText).join('\n');
}

// ---------------------------------------------------------------- Zeichnungen
// Der HTML-Export des Debriefings übernimmt die Funktionen dieses Abschnitts als Quelltext (drawingExportSource()).

const DRAWING_ZONES = {
    work_zone:  { color: '#EF4444', label: 'ARBEITSBEREICH',   dash: [10, 6] },
    cordon:     { color: '#FACC15', label: 'ABSPERRBEREICH',   dash: [12, 6] },
    outer_zone: { color: '#22C55E', label: 'ÄUSSERER BEREICH', dash: [14, 7] }
};
const DRAWING_LINES = {
    hose_b: { width: 6, dash: [14, 5] },
    hose_c: { width: 4, dash: [8, 4] },
    hose:   { width: 3.5 },
    pen:    { width: 3.5 },
    arrow:  { width: 4 }
};
const DRAWING_SELECTION = { color: '#F59E0B', width: 7, dash: [7, 5] };
const DRAWING_FONT = '"Inter", sans-serif';

function drawingTextWidth(text, size) {
    const ctx = drawingTextWidth.ctx ||= document.createElement('canvas').getContext('2d');
    ctx.font = `bold ${size}px ${DRAWING_FONT}`;
    return ctx.measureText(text).width;
}

function drawingGeoPoints(item) {
    return (item?.type === 'note' ? [item] : (item?.points || []))
        .filter(pt => pt && pt.lat != null && pt.lng != null)
        .map(pt => ({ lat: Number(pt.lat), lng: Number(pt.lng) }))
        .filter(pt => Number.isFinite(pt.lat) && Number.isFinite(pt.lng));
}

// Kreis eines Bereichs als geschlossene Folge von Koordinaten.
function drawingZoneRing(item, steps = 72) {
    const [center, edge] = drawingGeoPoints(item);
    if (!center) return [];
    const radius = edge ? metersBetweenGeo(center.lat, center.lng, edge.lat, edge.lng) : Number(item.radiusMeters);
    if (!(radius > 0)) return [];
    const degrees = radius / 6371000 * 180 / Math.PI, ring = [];
    for (let i = 0; i < steps; i++) {
        const a = i / steps * Math.PI * 2;
        ring.push({ lat: center.lat + degrees * Math.cos(a), lng: center.lng + degrees * Math.sin(a) / Math.cos(center.lat * Math.PI / 180) });
    }
    return ring;
}

/*
 * Wandelt eine Zeichnung in Formen um. project({lat, lng}) liefert den Anzeigepunkt {x, y} oder null.
 * Formen: { kind: 'path', points, closed, stroke, width, dash, fill }
 *         { kind: 'dot', x, y, radius, fill }
 *         { kind: 'badge', x, y, width, height, radius, text, size, stroke, strokeWidth, color, fill }
 */
function drawingShapes(item, project) {
    const color = item?.color || '#EF4444', zone = DRAWING_ZONES[item?.type];
    const points = drawingGeoPoints(item).map(project).filter(Boolean);
    if (!points.length) return [];

    if (item.type === 'note') {
        const text = item.text || '';
        return [{ kind: 'badge', x: points[0].x - 4, y: points[0].y - 16, width: drawingTextWidth(text, 12) + 16, height: 24, radius: 6, text, size: 12, stroke: item.color || '#F59E0B', strokeWidth: 1.5, color: '#F8FAFC', fill: 'rgba(15,23,42,0.92)' }];
    }
    if (zone) {
        const ring = drawingZoneRing(item).map(project).filter(Boolean);
        if (!ring.length) return [];
        const xs = ring.map(p => p.x), top = Math.min(...ring.map(p => p.y));
        // Nur Umrandung ohne Flächenfüllung, damit die Karte lesbar bleibt
        const shapes = [
            { kind: 'path', points: ring, closed: true, stroke: zone.color, width: 3.5, dash: zone.dash },
            { kind: 'dot', x: points[0].x, y: points[0].y, radius: 4, fill: zone.color }
        ];
        if ((Math.max(...xs) - Math.min(...xs)) / 2 >= 24) {
            const width = drawingTextWidth(zone.label, 10) + 12;
            shapes.push({ kind: 'badge', x: points[0].x - width / 2, y: top - 19, width, height: 18, radius: 5, text: zone.label, size: 10, stroke: zone.color, strokeWidth: 1.75, color: zone.color, fill: 'rgba(15,23,42,0.94)' });
        }
        return shapes;
    }
    if (points.length < 2) return [];
    const line = DRAWING_LINES[item.type] || DRAWING_LINES.pen;
    const shapes = [{ kind: 'path', points, stroke: color, width: line.width, dash: line.dash }];
    if (item.type === 'arrow') {
        const from = points[points.length - 2], to = points[points.length - 1];
        const angle = Math.atan2(to.y - from.y, to.x - from.x), length = 15;
        const wing = turn => ({ x: to.x - length * Math.cos(angle + turn), y: to.y - length * Math.sin(angle + turn) });
        shapes.push({ kind: 'path', points: [to, wing(-Math.PI / 6), wing(Math.PI / 6)], closed: true, fill: color });
    }
    return shapes;
}

// Auswahlrahmen: gestrichelte Linie über den Umrissen der Zeichnung.
function drawingSelectionShapes(item, project) {
    const outline = { closed: true, stroke: DRAWING_SELECTION.color, width: DRAWING_SELECTION.width, dash: DRAWING_SELECTION.dash };
    return drawingShapes(item, project).flatMap(shape => {
        if (shape.kind === 'path' && shape.stroke) return [{ ...outline, kind: 'path', points: shape.points, closed: !!shape.closed }];
        if (shape.kind !== 'badge' || item.type !== 'note') return [];
        const l = shape.x - 5, t = shape.y - 5, r = shape.x + shape.width + 5, b = shape.y + shape.height + 5;
        return [{ ...outline, kind: 'path', width: 4, points: [{ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b }] }];
    });
}

function paintDrawingShapes(ctx, shapes) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    shapes.forEach(shape => {
        ctx.setLineDash(shape.dash || []);
        ctx.beginPath();
        if (shape.kind === 'dot') ctx.arc(shape.x, shape.y, shape.radius, 0, Math.PI * 2);
        else if (shape.kind === 'badge') {
            if (ctx.roundRect) ctx.roundRect(shape.x, shape.y, shape.width, shape.height, shape.radius);
            else ctx.rect(shape.x, shape.y, shape.width, shape.height);
        } else {
            shape.points.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
            if (shape.closed) ctx.closePath();
        }
        if (shape.fill) { ctx.fillStyle = shape.fill; ctx.fill(); }
        if (shape.stroke) { ctx.strokeStyle = shape.stroke; ctx.lineWidth = shape.width && shape.kind === 'path' ? shape.width : shape.strokeWidth; ctx.stroke(); }
        if (shape.kind === 'badge') {
            ctx.font = `bold ${shape.size}px ${DRAWING_FONT}`;
            ctx.fillStyle = shape.color;
            ctx.textAlign = 'center';
            ctx.fillText(shape.text, shape.x + shape.width / 2, shape.y + shape.height / 2 + shape.size * 0.35);
        }
    });
    ctx.restore();
}

// Liefert eine SVG-Gruppe mit allen Formen einer Zeichnung.
function drawingShapesSvg(shapes) {
    const NS = 'http://www.w3.org/2000/svg';
    const make = (name, attributes) => {
        const el = document.createElementNS(NS, name);
        Object.entries(attributes).forEach(([key, value]) => { if (value !== undefined) el.setAttribute(key, String(value)); });
        return el;
    };
    const group = make('g', { 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    shapes.forEach(shape => {
        if (shape.kind === 'dot') group.appendChild(make('circle', { cx: shape.x, cy: shape.y, r: shape.radius, fill: shape.fill }));
        else if (shape.kind === 'badge') {
            group.appendChild(make('rect', { x: shape.x, y: shape.y, width: shape.width, height: shape.height, rx: shape.radius, fill: shape.fill, stroke: shape.stroke, 'stroke-width': shape.strokeWidth }));
            const text = make('text', { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 + shape.size * 0.35, fill: shape.color, 'font-size': shape.size, 'font-weight': 700, 'font-family': 'Inter, sans-serif', 'text-anchor': 'middle' });
            text.textContent = shape.text;
            group.appendChild(text);
        } else group.appendChild(make('path', {
            d: shape.points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + (shape.closed ? ' Z' : ''),
            fill: shape.fill || 'none', stroke: shape.stroke, 'stroke-width': shape.stroke ? shape.width : undefined, 'stroke-dasharray': shape.dash?.join(' ')
        }));
    });
    return group;
}

// Zeichnungen als schreibgeschützte Leaflet-Ebene für die Karten im Einsatzdialog und im Debriefing.
function drawingsLeafletLayer(drawings) {
    const Layer = L.Layer.extend({
        onAdd(map) {
            this._svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            this._svg.setAttribute('class', 'map-drawings-layer leaflet-zoom-hide');
            this._svg.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;pointer-events:none;';
            map.getPanes().overlayPane.appendChild(this._svg);
            this._redraw();
        },
        onRemove() { this._svg.remove(); },
        getEvents() { return { viewreset: this._redraw, zoomend: this._redraw }; },
        getBounds() { return L.latLngBounds(drawings.flatMap(item => DRAWING_ZONES[item?.type] ? drawingZoneRing(item) : drawingGeoPoints(item))); },
        _redraw() {
            const project = pt => this._map.latLngToLayerPoint([pt.lat, pt.lng]);
            this._svg.replaceChildren(...drawings.map(item => drawingShapesSvg(drawingShapes(item, project))));
        }
    });
    return new Layer();
}

// Quelltext für Seiten ohne diese Datei: stellt dort drawingsLeafletLayer() bereit.
function drawingExportSource() {
    const values = { DRAWING_ZONES, DRAWING_LINES, DRAWING_FONT };
    return 'const state={};' + Object.entries(values).map(([name, value]) => `const ${name}=${JSON.stringify(value)};`).join('')
        + [metersBetweenGeo, drawingTextWidth, drawingGeoPoints, drawingZoneRing, drawingShapes, drawingShapesSvg, drawingsLeafletLayer].map(String).join('\n');
}
