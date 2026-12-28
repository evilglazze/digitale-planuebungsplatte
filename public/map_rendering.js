/*
 * Gemeinsame Darstellung von taktischen Zeichen und Zeichnungen.
 *
 * Hauptkarte (2D), 3D-Ansicht, die Karten im Einsatzdialog sowie Wiedergabe, Kartenbilder und
 * HTML-Export des Debriefings beziehen das Aussehen ausschließlich von hier. Änderungen an Größe, Farben oder Beschriftung wirken damit überall.
 *
 * Zeichen:      tokenElement() / fillTokenElement() – das Symbol sitzt mittig auf der Koordinate,
 *               Beschriftung und Notiz hängen darunter und verschieben es nicht.
 *               Fahrzeuge mit Maßen zeigen stark herangezoomt ihren maßstäblichen Umriss (updateTokenOutline()).
 * Zeichnungen:  drawingShapes() rechnet ein Zeichnungsobjekt mit einer Projektionsfunktion in
 *               einfache Formen um; paintDrawingShapes() malt sie auf ein Canvas,
 *               drawingShapesSvg() erzeugt daraus SVG.
 * Leiterpark:   Ausgefahren gehört er zum Umriss (ladderMarkup()) und erscheint damit überall ab derselben Zoomstufe.
 * Platzbedarf:  ladderAreas() liefert die eingeblendeten Flächen der Drehleitern. Sie laufen wie
 *               Zeichnungen durch drawingShapes() und liegen damit überall unter den Zeichen.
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
// Fahrzeuge haben eine einheitliche Größe; ein früher am Zeichen gespeicherter Wert gilt nur noch für die übrigen Zeichen.
function tokenScale(token, symbol) { return symbol?.category === 'vehicles' ? 1 : Number(token.scale) || 1; }

function fillTokenElement(el, token, options = {}) {
    const symbol = options.symbol || tokenSymbolDefinition(token), size = tokenSymbolSize(symbol);
    const outline = symbol?.category === 'vehicles' ? validDimensions(symbol.dimensions) : null;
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
    if (symbol?.category === 'vehicles') el.dataset.rotation = rotation;
    if (outline) Object.assign(el.dataset, { length: outline.length, width: outline.width });
    // Ausgefahrener Leiterpark: Winkel zur Fahrtrichtung und Länge ab Drehkranzmitte für updateTokenOutline()
    const ladder = outline?.support ? ladderAngle(token) : null;
    el.classList.toggle('ladder-out', ladder !== null);
    if (ladder !== null) Object.assign(el.dataset, { ladder, reach: ladderReach(outline) });
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    el.style.transform = `translate(-50%, -50%) scale(${tokenScale(token, symbol)})`;
    el.innerHTML = `
        <div class="token-box" style="transform: rotate(${rotation}deg);">
            ${symbolGraphicMarkup(symbol, { style: 'width:100%;height:100%;object-fit:contain;display:block;' })}
        </div>
        ${outline ? `<div class="token-outline">${topViewMarkup(symbol, ladder !== null)}${ladder !== null ? ladderMarkup(outline, ladder) : ''}</div>` : ''}
        ${ladder !== null ? `<div class="token-reach">${LADDER_OUTREACH} m Nennausladung</div>` : ''}
        <div class="token-texts" style="top: calc(50% + ${halfHeight.toFixed(1)}px);">
            ${token.label ? `<div class="token-label">${escapeHtml(token.label)}${status}</div>` : ''}
            ${token.note ? `<div class="token-note">${escapeHtml(token.note)}</div>` : ''}
            ${options.imageBadge && token.linkedImage?.url && !token.hidden ? '<div class="token-image-hint">📷 Bild</div>' : ''}
        </div>`;
    return el;
}

// Länge und Breite in Metern oder null, wenn der Fahrzeugtyp keine Maße hat. support: Abstützung je Seite, nur bei Drehleitern.
function validDimensions(value) {
    const length = Number(value?.length), width = Number(value?.width), support = Number(value?.support);
    return length >= 1 && length <= 30 && width >= 0.5 && width <= 10 ? { length, width, support: support >= 0.5 && support <= 3 ? support : null } : null;
}

// Farbe eines eigenen Fahrzeugtyps, abgelesen aus seiner Seitenansicht
function vehicleColor(symbol) { return /fill="(#[0-9A-F]{6})" stroke="#15191F" stroke-width="1\.6"/i.exec(symbol.svg || '')?.[1] || '#AF2B1E'; }

// Draufsicht des Fahrzeugs, Front links. Eigene Fahrzeugtypen ohne Vorlage erhalten eine einfache in der Farbe ihrer Seitenansicht.
function topViewMarkup(symbol, withoutLadder = false) {
    const view = Object.hasOwn(VEHICLE_TOP_VIEWS, symbol.id) ? VEHICLE_TOP_VIEWS[symbol.id] : null;
    const color = vehicleColor(symbol);
    const simple = `<rect width="140" height="42" rx="4" fill="${color}" stroke="#FFFFFF" stroke-width="5"/><rect width="140" height="42" rx="4" fill="${color}" stroke="#15191F" stroke-width="1.6"/><rect x="5" y="4" width="7" height="34" rx="1" fill="#24323F"/><path d="M42 1V41" stroke="#15191F" stroke-width="1.6"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view?.box || '0 0 140 42'}" preserveAspectRatio="none">${withoutLadder && view ? view.svg.replace(/<g class="ladder">.*?<\/g>/g, '') : view?.svg || simple}</svg>`;
}

// ---- Leiterpark der Drehleiter
// Nennausladung einer DLK 23/12 in Metern, ab dem äußersten Punkt der Abstützung bis zur Korbkante.
const LADDER_OUTREACH = 12;
const LADDER_DIRECTIONS = ['nach vorn', 'schräg nach vorn rechts', 'nach rechts', 'schräg nach hinten rechts', 'nach hinten', 'schräg nach hinten links', 'nach links', 'schräg nach vorn links'];

// Winkel des ausgefahrenen Leiterparks im Uhrzeigersinn ab Fahrtrichtung (0, 45, … 315) oder null, wenn er eingefahren ist.
function ladderAngle(token) { const angle = token?.ladderAngle; return Number.isInteger(angle) && angle >= 0 && angle < 360 && angle % 45 === 0 ? angle : null; }
// Länge ab Drehkranzmitte, aus der seitlichen Stellung abgeleitet und in alle Richtungen gleich.
function ladderReach({ width, support }) { return width / 2 + support + LADDER_OUTREACH; }

// Ausgefahrener Leiterpark als Teil des Umrisses, in Metern um die Drehkranzmitte gezeichnet (x zur Spitze, y nach rechts).
function ladderMarkup(size, angle) {
    const reach = ladderReach(size), turn = angle * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn), n = value => Number(value.toFixed(3));
    const rail = reach - 0.8, sections = [1, 0.88, 0.76, 0.64].map((width, i) => ({ from: Math.max(0, i * rail / 4 - 0.4), to: (i + 1) * rail / 4, half: width / 2 })).reverse();
    const box = (x, y, width, height, look) => `<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" ${look}/>`;
    const dark = 'stroke="#15191F" stroke-width="0.09" stroke-linejoin="round"', halo = 'fill="#FFFFFF" stroke="#FFFFFF" stroke-width="0.29" stroke-linejoin="round"';
    const ladder = sections.map(({ from, to, half }) => {
        const rungs = []; for (let x = from + 0.3; x < to - 0.1; x += 0.4) rungs.push(`M${n(x)} ${n(-half + 0.17)}V${n(half - 0.17)}`);
        return box(from, -half, to - from, 2 * half, `fill="#D3D9DE" ${dark}`) + `<path d="${rungs.join('')}M${n(from)} ${n(-half + 0.17)}H${n(to)}M${n(from)} ${n(half - 0.17)}H${n(to)}" fill="none" stroke="#59636E" stroke-width="0.075"/>`;
    }).join('');
    // Nur so groß wie nötig: Der Ausschnitt umschließt den geschwenkten Leiterpark.
    const corners = [[-1.35, -1.25], [-1.35, 1.25], [reach + 0.2, -1.25], [reach + 0.2, 1.25]].map(([x, y]) => [-cos * x + sin * y, -sin * x - cos * y]);
    const left = Math.min(...corners.map(p => p[0])), top = Math.min(...corners.map(p => p[1])), width = Math.max(...corners.map(p => p[0])) - left, height = Math.max(...corners.map(p => p[1])) - top;
    const place = `left:${n((LADDER_AREAS.turntable + left / size.length) * 100)}%;top:${n((0.5 + top / size.width) * 100)}%;width:${n(width / size.length * 100)}%;height:${n(height / size.width * 100)}%`;
    // Die Platzierung steht nicht am SVG selbst, sonst wendet html2canvas sie beim Lagebild doppelt an.
    return `<div class="token-ladder" style="${place}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="${[left, top, width, height].map(n).join(' ')}" preserveAspectRatio="none"><g transform="matrix(${[-cos, -sin, sin, -cos].map(n).join(' ')} 0 0)">`
        + box(0, -0.5, rail, 1, halo) + box(reach - 0.89, -0.96, 0.89, 1.92, halo) + ladder
        + box(-1.15, -0.6, 1.15, 1.2, `rx="0.09" fill="#AF2B1E" ${dark}`) + box(-0.29, 0.6, 0.87, 0.51, `rx="0.06" fill="#AF2B1E" ${dark}`) + box(0.08, 0.69, 0.38, 0.33, 'fill="#24323F"')
        + box(reach - 0.89, -0.96, 0.89, 1.92, `rx="0.09" fill="#FFFFFF" ${dark}`) + box(reach - 0.75, -0.79, 0.58, 1.58, 'fill="#D3D9DE" stroke="#15191F" stroke-width="0.06"') + box(reach - 0.14, -0.91, 0.11, 1.82, 'fill="#E8382B"') + '</g></svg></div>';
}

// Ab dieser Zoomstufe (Leaflet-Zählung) ersetzt der maßstäbliche Umriss die Seitenansicht, bei allen Fahrzeugen zugleich.
const OUTLINE_ZOOM = 19.5;

/*
 * Schaltet ein Zeichen zwischen Seitenansicht und Umriss um und passt den Umriss an die Karte an.
 * project({lat, lng}) liefert ungerundete Bildpunkte, dadurch liegt der Umriss auch in der geneigten 3D-Ansicht am Boden.
 * Bei 0° zeigt die Front nach links, auf der Karte also nach Westen. Auch die Seitenansicht folgt dieser Richtung, wenn die 3D-Karte gedreht wird.
 */
function updateTokenOutline(el, point, project, zoom) {
    if (!el?.dataset.rotation) return;
    const { length, width, rotation, ladder, reach } = Object.fromEntries(Object.entries(el.dataset).map(([key, value]) => [key, Number(value)]));
    const active = !!length && zoom >= OUTLINE_ZOOM;
    el.classList.toggle('as-outline', active);
    const degree = 6371000 * Math.PI / 180, turn = rotation * Math.PI / 180, center = project(point);
    if (!active) {
        const at = meters => project({ lat: point.lat + meters * Math.sin(turn) / degree, lng: point.lng - meters * Math.cos(turn) / degree / Math.cos(point.lat * Math.PI / 180) });
        const front = at(5), rear = at(-5), angle = Math.atan2(rear.y - front.y, rear.x - front.x);
        const turned = `rotate(${(angle * 180 / Math.PI).toFixed(1)}deg)`, box = el.querySelector('.token-box');
        if (box.style.transform === turned) return;
        box.style.transform = turned;
        // Die Beschriftung bleibt waagerecht unter dem gedrehten Symbol.
        const halfHeight = (Math.abs(parseFloat(el.style.height) * Math.cos(angle)) + Math.abs(parseFloat(el.style.width) * Math.sin(angle))) / 2;
        el.querySelector('.token-texts').style.top = `calc(50% + ${halfHeight.toFixed(1)}px)`;
        return;
    }
    // Ecke des Fahrzeugs als Bildpunkt relativ zur Mitte; back und left sind 1 oder -1
    const corner = (back, left) => {
        const ahead = -back * length / 2, side = -left * width / 2;
        const east = -ahead * Math.cos(turn) + side * Math.sin(turn), north = ahead * Math.sin(turn) + side * Math.cos(turn);
        const p = project({ lat: point.lat + north / degree, lng: point.lng + east / degree / Math.cos(point.lat * Math.PI / 180) });
        return { x: p.x - center.x, y: p.y - center.y };
    };
    const corners = [corner(1, 1), corner(-1, -1), corner(1, -1), corner(-1, 1)];
    // Beschriftung des Leiterparks hinter seiner Spitze, waagerecht lesbar
    const label = reach ? el.querySelector('.token-reach') : null;
    if (label) {
        const at = meters => project(vehiclePoint({ ...point, rotation }, length / 2 - LADDER_AREAS.turntable * length + meters * Math.cos(ladder * Math.PI / 180), meters * Math.sin(ladder * Math.PI / 180)));
        const tip = at(reach), before = at(reach - 1), distance = Math.hypot(tip.x - before.x, tip.y - before.y) || 1, x = (tip.x - before.x) / distance, y = (tip.y - before.y) / distance;
        Object.assign(label.style, { left: `calc(50% + ${(tip.x - center.x).toFixed(1)}px)`, top: `calc(50% + ${(tip.y - center.y).toFixed(1)}px)`, transform: `translate(calc(-50% + ${x.toFixed(3)} * (50% + 8px)), calc(-50% + ${y.toFixed(3)} * (50% + 8px)))` });
    }
    // Perspektive entlang einer Diagonalen: Die nähere Ecke liegt weiter von der Mitte entfernt. In 2D ist der Wert 0.
    const depth = (p, q) => ((p.x + q.x) * (q.x - p.x) + (p.y + q.y) * (q.y - p.y)) / ((q.x - p.x) ** 2 + (q.y - p.y) ** 2);
    const k = depth(corners[0], corners[1]), m = depth(corners[2], corners[3]);
    // Halbe Fahrzeuglänge und halbe Breite als Bildvektoren in der Fahrzeugmitte
    const half = sign => ['x', 'y'].map(axis => (corners[0][axis] * (1 + k) + sign * corners[2][axis] * (1 + m)) / 2);
    const back = half(1), left = half(-1), w = 2 * Math.hypot(...back), h = 2 * Math.hypot(...left);
    const n = value => Number(value.toFixed(6)), a = back.map(v => n(v * 2 / w)), b = left.map(v => n(v * 2 / h)), g = n((k + m) / w), f = n((k - m) / h);
    const box = el.querySelector('.token-outline');
    const transform = `translate(-50%, -50%) ${g || f ? `matrix3d(${[...a, 0, g, ...b, 0, f, 0, 0, 1, 0, 0, 0, 0, 1].join(', ')})` : `matrix(${[...a, ...b, 0, 0].join(', ')})`}`;
    if (box.dataset.shape === `${transform}${n(w)}`) return;
    box.dataset.shape = `${transform}${n(w)}`;
    Object.assign(box.style, { width: `${w.toFixed(2)}px`, height: `${h.toFixed(2)}px`, transform });
    el.style.setProperty('--outline-bottom', `${(Math.max(...corners.map(p => p.y)) + 5).toFixed(1)}px`);
}

// Hält die Umrisse aller Zeichen auf einer Leaflet-Karte (Einsatzdialog, Debriefing) passend zur Zoomstufe.
function attachTokenOutlines(map) {
    const update = layer => {
        const el = layer.getLatLng && layer.getElement?.()?.querySelector('.tactical-token[data-rotation]');
        if (el) updateTokenOutline(el, layer.getLatLng(), pt => map.project([pt.lat, pt.lng]), map.getZoom());
    };
    map.on('layeradd', event => update(event.layer));
    map.on('zoomend viewreset', () => map.eachLayer(update));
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
    el.style.cssText = 'width:58px;height:48px;display:block;pointer-events:none;overflow:visible;will-change:transform;';
    el.innerHTML = `<div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;align-items:center"><div style="width:54px;height:42px;background:rgba(15,23,42,.96);border:2px solid #ef4444;border-radius:10px;padding:4px;box-sizing:border-box;box-shadow:0 4px 10px rgba(0,0,0,.7)">${resolveSymbolDefinition('geraetehaus')?.svg || ''}</div><div style="margin-top:4px;background:rgba(153,27,27,.96);color:white;border:1px solid rgba(252,165,165,.8);border-radius:5px;padding:2px 7px;font:bold 10px Arial;white-space:nowrap">Feuerwehrgerätehaus</div></div>`;
    return el;
}

// Die Gestaltungsregeln der Zeichen aus der Seite, für den eigenständigen HTML-Export.
function tokenStyleRules() {
    return [...document.styleSheets].flatMap(sheet => { try { return [...sheet.cssRules]; } catch (_) { return []; } })
        .filter(rule => /^\.(tactical-token|token-)/.test(rule.selectorText || '')).map(rule => rule.cssText).join('\n');
}

// ---------------------------------------------------------------- Platzbedarf der Drehleiter

/*
 * Eingeblendete Flächen der Drehleitern als Einträge für drawingShapes(), erst ab der Zoomstufe des Umrisses gezeichnet.
 * symbolOf(token) gibt das Symbol vor (Debriefing: damalige Maße).
 */
function ladderAreas(tokens, { symbolOf = tokenSymbolDefinition, fogStudent = false } = {}) {
    return (tokens || []).flatMap(token => {
        const side = ['left', 'right'].includes(token?.ladderSide) ? token.ladderSide : null, rings = token?.ladderRings === true;
        if ((!side && !rings) || (token.hidden && fogStudent) || !Number.isFinite(token.lat) || !Number.isFinite(token.lng)) return [];
        const symbol = symbolOf(token), size = symbol?.category === 'vehicles' ? validDimensions(symbol.dimensions) : null;
        return size?.support ? [{ type: 'ladder', lat: token.lat, lng: token.lng, rotation: Number(token.rotation) || 0, ...size, side, rings }] : [];
    });
}

// Koordinate eines Punkts am Fahrzeug: ahead Meter vor und right Meter rechts der Mitte. Bei 0° zeigt die Front nach Westen.
function vehiclePoint(vehicle, ahead, right) {
    const degree = 6371000 * Math.PI / 180, turn = (Number(vehicle.rotation) || 0) * Math.PI / 180;
    const east = -ahead * Math.cos(turn) + right * Math.sin(turn), north = ahead * Math.sin(turn) + right * Math.cos(turn);
    return { lat: vehicle.lat + north / degree, lng: vehicle.lng + east / degree / Math.cos(vehicle.lat * Math.PI / 180) };
}

/*
 * Richtwerte in Metern für Drehleitern der Leiterklasse 30 m nach der HAUS-Regel, Ausgabe 9 vom 15.03.2022
 * (Jan Ole Unger, Nils Beneke, DREHLEITER.info). Nur die Abstützung ist je Fahrzeugtyp einstellbar.
 * turntable: Lage der Drehkranzmitte ab Front als Anteil der Fahrzeuglänge, aus der Draufsicht der DLK abgeleitet.
 */
const LADDER_AREAS = { swing: 2, rear: 10, rings: [7, 9], turntable: 0.78 };

function ladderShapes(item, project) {
    const at = (ahead, right) => project(vehiclePoint(item, ahead, right)), front = item.length / 2, edge = item.width / 2, shapes = [], badges = [];
    const area = (from, to, left, right, color, fill) => shapes.push({ kind: 'path', points: [at(from, left), at(from, right), at(to, right), at(to, left)], closed: true, stroke: color, width: 2, dash: [8, 5], fill });
    const badge = (text, x, y, color) => { const width = drawingTextWidth(text, 11) + 12; badges.push({ kind: 'badge', x: x - width / 2, y: y - 9, width, height: 18, radius: 5, text, size: 11, stroke: color, strokeWidth: 1.5, color: '#F8FAFC', fill: 'rgba(15,23,42,0.92)' }); };
    // Beschriftet werden die Flächen neben dem Fahrzeugende, das auf dem Bildschirm weiter oben liegt (unten hängt der Name), die Kreise seitlich.
    const end = at(front, 0).y <= at(-front, 0).y + 1 ? front : -front;
    const meters = value => `${String(value).replace('.', ',')} m`;
    if (item.side) {
        const work = item.side === 'left' ? -1 : 1, outer = edge + item.support, swing = edge + LADDER_AREAS.swing;
        area(-front, -front - LADDER_AREAS.rear, -edge, edge, '#0284C7', 'rgba(2,132,199,0.14)');
        area(front, -front, -work * edge, -work * swing, '#DC2626', 'rgba(220,38,38,0.16)');
        area(front, -front, -outer, outer, '#D97706', 'rgba(217,119,6,0.2)');
        [[work, outer, `Abstützung ${meters(item.support)}`, '#D97706'], [-work, Math.max(outer, swing), `Drehbereich ${meters(LADDER_AREAS.swing)}`, '#DC2626']].forEach(([side, reach, text, color]) => {
            // Von der Ecke aus nach außen und über das Fahrzeugende hinaus schieben
            const corner = at(end, side * reach), half = drawingTextWidth(text, 11) / 2 + 10;
            const shift = [at(end, 0), at(0, side * reach)].map(from => { const x = corner.x - from.x, y = corner.y - from.y, length = Math.hypot(x, y) || 1; return { x: x / length * Math.abs(x / length) * half, y: y / length * Math.abs(y / length) * 13 }; });
            badge(text, corner.x + shift[0].x + shift[1].x, corner.y + shift[0].y + shift[1].y, color);
        });
        const rear = at(-front - LADDER_AREAS.rear * 0.65, 0);
        badge(`${meters(LADDER_AREAS.rear)} freihalten`, rear.x, rear.y, '#0284C7');
    }
    if (item.rings) {
        const middle = vehiclePoint(item, front - LADDER_AREAS.turntable * item.length, 0), center = project(middle);
        LADDER_AREAS.rings.forEach((radius, index) => {
            const ring = drawingZoneRing({ points: [middle], radiusMeters: radius }).map(project), color = ['#7C3AED', '#0F766E'][index];
            shapes.push({ kind: 'path', points: ring, closed: true, stroke: color, width: 2.5, dash: [10, 6] });
            const place = at(front - LADDER_AREAS.turntable * item.length, index ? radius : -radius);
            badge(meters(radius), place.x, place.y, color);
        });
        shapes.push({ kind: 'dot', x: center.x, y: center.y, radius: 5, fill: '#7C3AED' });
    }
    return [...shapes, ...badges];
}

// ---------------------------------------------------------------- Zeichnungen
// Der HTML-Export des Debriefings übernimmt die Funktionen dieses Abschnitts als Quelltext (drawingExportSource()).

const DRAWING_ZONES = {
    work_zone:  { color: '#EF4444', label: 'ARBEITSBEREICH',   dash: [10, 6] },
    cordon:     { color: '#FACC15', label: 'ABSPERRBEREICH',   dash: [12, 6] },
    outer_zone: { color: '#22C55E', label: 'ÄUSSERER BEREICH', dash: [14, 7] }
};
const DRAWING_LINES = {
    hose_b: { width: 8 },
    hose_c: { width: 5.5 },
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

// Schlauchlängen in Metern. Die Länge einer Leitung wird immer aus ihrem Verlauf berechnet und nie gespeichert.
const HOSE_TYPES = { hose_b: { name: 'B', length: 20 }, hose_c: { name: 'C', length: 15 }, hose: {} };

/*
 * Länge (ganze Meter) und Anzahl der Schläuche einer Leitung, gemessen in der Ebene und ohne Reserve.
 * Abweichungen unter einem Meter zählen nicht, sonst würde das Zittern beim Zeichnen die Leitung verlängern.
 */
function hoseMeasure(item) {
    const type = HOSE_TYPES[item?.type], points = type ? drawingGeoPoints(item) : [];
    if (points.length < 2) return null;
    const cache = hoseMeasure.cache ||= new WeakMap(), first = points[0], last = points[points.length - 1];
    const key = [item.type, points.length, first.lat, first.lng, last.lat, last.lng, ...['lat', 'lng'].map(axis => points.reduce((sum, p, i) => sum + p[axis] * (i + 1), 0))].join();
    if (cache.get(item)?.key === key) return cache.get(item).result;
    const degree = 6371000 * Math.PI / 180, shrink = Math.cos(first.lat * Math.PI / 180);
    const path = points.map(p => ({ x: (p.lng - first.lng) * degree * shrink, y: (p.lat - first.lat) * degree }));
    const keep = new Set([0, path.length - 1]), open = [[0, path.length - 1]];
    while (open.length) {
        const [from, to] = open.pop(), a = path[from], dx = path[to].x - a.x, dy = path[to].y - a.y, square = dx * dx + dy * dy;
        let farthest = 0, at = -1;
        for (let i = from + 1; i < to; i++) {
            const p = path[i], t = square ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / square)) : 0;
            const distance = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
            if (distance > farthest) { farthest = distance; at = i; }
        }
        if (farthest >= 1) { keep.add(at); open.push([from, at], [at, to]); }
    }
    const kept = [...keep].sort((a, b) => a - b), corners = kept.map(i => path[i]);
    const meters = Math.round(corners.reduce((sum, p, i) => i ? sum + Math.hypot(p.x - corners[i - 1].x, p.y - corners[i - 1].y) : 0, 0));
    const count = type.length ? Math.max(1, Math.ceil(meters / type.length)) : 0;
    const result = { meters, count, text: `${meters} m${count ? ` · ${count} ${count === 1 ? 'Schlauch' : 'Schläuche'}` : ''}` };
    // Kupplungen: an beiden Enden und nach jeder Schlauchlänge. Sie sitzen auf dem gezeichneten Verlauf; from und to geben die Richtung an.
    const gap = (a, b) => Math.hypot(b.x - a.x, b.y - a.y), lengths = corners.slice(1).map((p, i) => gap(corners[i], p)), total = lengths.reduce((a, b) => a + b, 0);
    const between = (a, b, t) => ({ lat: first.lat + (a.y + (b.y - a.y) * t) / degree, lng: first.lng + (a.x + (b.x - a.x) * t) / degree / shrink });
    const at = distance => {
        let part = 0, rest = Math.max(0, Math.min(total, distance));
        while (part < lengths.length - 1 && rest > lengths[part]) rest -= lengths[part++];
        const raw = path.slice(kept[part], kept[part + 1] + 1), steps = raw.slice(1).map((p, i) => gap(raw[i], p));
        let way = lengths[part] ? rest / lengths[part] * steps.reduce((a, b) => a + b, 0) : 0, i = 0;
        while (i < steps.length - 1 && way > steps[i]) way -= steps[i++];
        return between(raw[i], raw[i + 1], steps[i] ? Math.min(1, way / steps[i]) : 0);
    };
    result.couplings = count && total > 1 ? Array.from({ length: count + 1 }, (_, i) => i < count ? i * type.length : total).map(d => ({ ...at(d), from: at(d - 0.5), to: at(d + 0.5) })) : [];
    cache.set(item, { key, result });
    return result;
}

// Text des Messwerkzeugs: Strecke und wie viele B- oder C-Schläuche sie braucht.
function measureText(meters) {
    const whole = Math.round(meters), count = type => Math.max(1, Math.ceil(whole / HOSE_TYPES[type].length));
    return `${whole} m · ${count('hose_b')} B oder ${count('hose_c')} C`;
}

// Formen der Messstrecke; points sind Bildpunkte, preview (Zeigerposition) ist noch nicht gesetzt.
function measureShapes(points, preview, meters) {
    const all = preview ? [...points, preview] : points, shapes = [];
    if (all.length > 1) {
        shapes.push({ kind: 'path', points: all, stroke: '#0F172A', width: 6 }, { kind: 'path', points: all, stroke: '#F8FAFC', width: 2.5, dash: [8, 6] });
    }
    points.forEach(p => shapes.push({ kind: 'dot', x: p.x, y: p.y, radius: 6, fill: '#0F172A' }, { kind: 'dot', x: p.x, y: p.y, radius: 4, fill: '#F8FAFC' }));
    if (all.length > 1) {
        const last = all[all.length - 1], text = measureText(meters), width = drawingTextWidth(text, 12) + 14;
        shapes.push({ kind: 'badge', x: last.x + 14, y: last.y - 32, width, height: 22, radius: 6, text, size: 12, stroke: '#F8FAFC', strokeWidth: 1.5, color: '#F8FAFC', fill: 'rgba(15,23,42,0.94)' });
    }
    return shapes;
}

// Mitte eines Linienzugs in Bildpunkten, entlang der Linie gemessen.
function pathMiddle(points) {
    const lengths = points.map((p, i) => i ? Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y) : 0), total = lengths.reduce((a, b) => a + b, 0);
    let rest = total / 2;
    for (let i = 1; i < points.length; i++) {
        if (rest <= lengths[i] && lengths[i] > 0) {
            const t = rest / lengths[i], a = points[i - 1], b = points[i];
            return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, total, along: { x: (b.x - a.x) / lengths[i], y: (b.y - a.y) / lengths[i] } };
        }
        rest -= lengths[i];
    }
    return { x: points[0].x, y: points[0].y, total };
}

/*
 * Setzt angeschlossene Leitungsenden (startUid/endUid) auf die aktuelle Position ihrer Zeichen. Der Server führt
 * die Enden nach derselben Regel nach (alignHoseEnds() in server.js), deshalb wird dafür nichts übertragen.
 */
function alignHoseEnds(drawings, tokens) {
    for (const item of drawings || []) {
        if (!HOSE_TYPES[item?.type] || !(item.points?.length >= 2)) continue;
        for (const [uid, index] of [[item.startUid, 0], [item.endUid, item.points.length - 1]]) {
            const token = uid && (tokens || []).find(t => t.uid === uid);
            if (token && !token.hidden && Number.isFinite(token.lat) && Number.isFinite(token.lng)) item.points[index] = { lat: token.lat, lng: token.lng };
        }
    }
}

// Umkreis, in dem ein verdecktes Element aufgedeckt wird (3D; in 2D und im Einsatzdialog zeichnet ihn Leaflet).
const REVEAL_COLOR = '#A855F7';
function revealRadiusShapes(token, radiusMeters, project) {
    const points = drawingZoneRing({ points: [token], radiusMeters }).map(project).filter(Boolean);
    return points.length ? [{ kind: 'path', points, closed: true, stroke: REVEAL_COLOR, width: 2.5, dash: [8, 7], fill: 'rgba(168,85,247,0.08)' }] : [];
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
 * B- und C-Leitung als Schlauch: gewebter Mantel mit Kupplungen im Abstand der Schlauchlängen. Die Breite ist zur
 * Lesbarkeit überhöht. detail kennzeichnet Formen, die der Auswahlrahmen auslässt.
 */
function hoseShapes(item, points, hose, project) {
    const color = item.color || '#EF4444', dark = '#0F172A', pixelsPerMeter = pathMiddle(points).total / Math.max(1, hose.meters);
    const scale = Math.max(0.8, Math.min(1.5, pixelsPerMeter / 8)), width = DRAWING_LINES[item.type].width * scale;
    const shapes = [
        { kind: 'path', points, stroke: dark, width: width + 2.5 },
        { kind: 'path', points, stroke: color, width, detail: true },
        { kind: 'path', points, stroke: 'rgba(255,255,255,0.28)', width: width - 1, dash: [1.2, 2.6], cap: 'butt', detail: true },
        { kind: 'path', points, stroke: 'rgba(255,255,255,0.6)', width: Math.max(1, width * 0.16), detail: true }
    ];
    // Weit herausgezoomt lägen die Kupplungen zu dicht beieinander.
    if (HOSE_TYPES[item.type].length * pixelsPerMeter < 22) return shapes;
    hose.couplings.forEach(coupling => {
        const at = project(coupling), from = project(coupling.from), to = project(coupling.to), length = at && from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
        if (!length) return;
        const x = (to.x - from.x) / length * scale, y = (to.y - from.y) / length * scale;
        const band = (half, stroke, thickness) => shapes.push({ kind: 'path', points: [{ x: at.x - x * half, y: at.y - y * half }, { x: at.x + x * half, y: at.y + y * half }], stroke, width: thickness, cap: 'butt', detail: true });
        // Einband, darüber die beiden Kupplungshälften mit der Trennfuge
        band(9, dark, width + 3.5); band(8, '#94A3B8', width + 1);
        band(5, dark, width + 7.5); band(3.8, '#E2E8F0', width + 5); band(0.7, dark, width + 5);
    });
    return shapes;
}

/*
 * Wandelt eine Zeichnung in Formen um. project({lat, lng}) liefert den Anzeigepunkt {x, y} oder null.
 * Formen: { kind: 'path', points, closed, stroke, width, dash, fill, cap, detail }
 *         { kind: 'dot', x, y, radius, fill }
 *         { kind: 'badge', x, y, width, height, radius, text, size, stroke, strokeWidth, color, fill }
 */
function drawingShapes(item, project) {
    if (item?.type === 'ladder') return ladderShapes(item, project);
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
    const hose = hoseMeasure(item);
    const shapes = hose?.count ? hoseShapes(item, points, hose, project) : [{ kind: 'path', points, stroke: color, width: line.width }];
    if (hose) {
        // Beschriftung neben der Mitte der Leitung, sofern diese auf dem Bildschirm lang genug ist
        const text = `${HOSE_TYPES[item.type].name ? `${HOSE_TYPES[item.type].name} · ` : ''}${hose.text}`, width = drawingTextWidth(text, 11) + 12, middle = pathMiddle(points);
        const across = middle.along ? { x: middle.along.y, y: -middle.along.x } : { x: 0, y: -1 }, side = across.y > 0.01 || (Math.abs(across.y) <= 0.01 && across.x < 0) ? -1 : 1;
        const away = Math.abs(across.x) * width / 2 + Math.abs(across.y) * 9 + 14, places = [side, -side].map(s => ({ x: middle.x + across.x * away * s, y: middle.y + across.y * away * s }));
        // Bevorzugt oberhalb; knickt die Leitung dorthin ab, auf der anderen Seite.
        const covers = place => points.some((b, i) => {
            const a = points[i - 1] || b, steps = Math.min(200, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6)) || 1;
            return Array.from({ length: steps + 1 }, (_, n) => n / steps).some(t => Math.abs(a.x + (b.x - a.x) * t - place.x) < width / 2 + 6 && Math.abs(a.y + (b.y - a.y) * t - place.y) < 15);
        });
        const place = covers(places[0]) && !covers(places[1]) ? places[1] : places[0];
        if (middle.total >= width + 24) shapes.push({ kind: 'badge', x: place.x - width / 2, y: place.y - 9, width, height: 18, radius: 5, text, size: 11, stroke: color, strokeWidth: 1.5, color: '#F8FAFC', fill: 'rgba(15,23,42,0.92)' });
    }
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
    // Schläuche bleiben unter einer schmaleren Linie mit ihren Kupplungen erkennbar.
    if (HOSE_TYPES[item?.type]?.length) outline.width = 3;
    return drawingShapes(item, project).flatMap(shape => {
        if (shape.detail) return [];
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
        ctx.lineCap = shape.cap || 'round';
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
            fill: shape.fill || 'none', stroke: shape.stroke, 'stroke-width': shape.stroke ? shape.width : undefined, 'stroke-dasharray': shape.dash?.join(' '), 'stroke-linecap': shape.cap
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
            this._svg.replaceChildren(...drawings.filter(item => item?.type !== 'ladder' || this._map.getZoom() >= OUTLINE_ZOOM).map(item => drawingShapesSvg(drawingShapes(item, project))));
        }
    });
    return new Layer();
}

// Quelltext für Seiten ohne diese Datei: stellt dort drawingsLeafletLayer() und attachTokenOutlines() bereit.
function drawingExportSource() {
    const values = { OUTLINE_ZOOM, LADDER_AREAS, DRAWING_ZONES, DRAWING_LINES, DRAWING_FONT, HOSE_TYPES };
    return 'const state={};' + Object.entries(values).map(([name, value]) => `const ${name}=${JSON.stringify(value)};`).join('')
        + [metersBetweenGeo, drawingTextWidth, hoseMeasure, pathMiddle, drawingGeoPoints, drawingZoneRing, vehiclePoint, ladderShapes, hoseShapes, drawingShapes, drawingShapesSvg, drawingsLeafletLayer, updateTokenOutline, attachTokenOutlines].map(String).join('\n');
}
