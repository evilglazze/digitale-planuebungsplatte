/*
 * Ebenen der Lagekarte ein- und ausblenden. Gilt nur für dieses Fenster, wird weder übertragen noch gespeichert und
 * ändert nichts an der Lage. Ausgeblendetes wird nicht gezeichnet und lässt sich nicht treffen; Aufdeckung, Sperren und
 * Zählung hängen nicht davon ab.
 */
const MAP_LAYERS = [
    { id: 'vehicles', name: 'Fahrzeuge' },
    { id: 'units', name: 'Einheiten & Führung' },
    { id: 'hazards', name: 'Gefahren & Lage' },
    { id: 'supplies', name: 'Wasser & Material' },
    { id: 'hoses', name: 'Schlauchleitungen' },
    { id: 'drawings', name: 'Zeichnungen & Notizen' },
    { id: 'labels', name: 'Beschriftungen' }
];
const hiddenLayers = new Set();
const layerNews = new Set(); // Kennungen, die andere in einer ausgeblendeten Ebene ergänzt haben
let layerCapture = false; // Für Bilder der Lage ist vorübergehend alles eingeblendet

// Zeichen ohne bekannte Kategorie zählen zum Material, damit jede Ebene ihren Schalter hat.
function tokenLayer(token) {
    const category = tokenSymbolDefinition(token)?.category;
    return category === 'vehicles' || category === 'hazards' ? category : category === 'units' || category === 'command' ? 'units' : 'supplies';
}
function drawingLayer(item) { return HOSE_TYPES[item?.type] ? 'hoses' : 'drawings'; }
function layerShown(id) { return layerCapture || !hiddenLayers.has(id); }
function tokenShown(token) { return layerShown(tokenLayer(token)); }
function drawingShown(item) { return layerShown(drawingLayer(item)); }
// Formen einer Zeichnung, ohne die Längenangabe an Leitungen, solange Beschriftungen ausgeblendet sind.
function shownDrawingShapes(item, project) {
    const shapes = drawingShapes(item, project);
    return layerShown('labels') || !HOSE_TYPES[item?.type] ? shapes : shapes.filter(shape => shape.kind !== 'badge');
}

function setLayerShown(id, shown) {
    if (shown === !hiddenLayers.has(id)) return;
    if (shown) hiddenLayers.delete(id); else hiddenLayers.add(id);
    updateLayers();
}
// Blendet die Ebenen wieder ein, auf denen gerade etwas Neues entsteht oder aufgedeckt wird.
function revealLayers(ids) {
    const back = [...new Set(ids)].filter(id => hiddenLayers.has(id));
    if (!back.length) return;
    back.forEach(id => hiddenLayers.delete(id));
    updateLayers();
    showToast(`Wieder eingeblendet: ${back.map(id => MAP_LAYERS.find(layer => layer.id === id).name).join(', ')}.`, 'info');
}

// Vorhandene Zeichen und Zeichnungen mit ihrer Ebene, solange etwas ausgeblendet ist (sonst null).
function layerItems() {
    return hiddenLayers.size ? new Map([...state.tokens.map(t => [t.uid, tokenLayer(t)]), ...state.drawings.map(d => [d.id, drawingLayer(d)])]) : null;
}
// Merkt sich, was andere seit dem Stand „before“ in ausgeblendeten Ebenen ergänzt haben. Der Filter bleibt bestehen.
function noteLayerNews(before) {
    if (!before) return;
    layerItems()?.forEach((layer, id) => { if (!before.has(id) && hiddenLayers.has(layer)) layerNews.add(id); });
    if (layerNews.size) updateLayerControl();
}
// Ebenen mit ungesehenen Neuerungen. Wieder Eingeblendetes und inzwischen Gelöschtes zählt nicht mehr.
function layersWithNews() {
    const items = layerItems();
    layerNews.forEach(id => { if (!hiddenLayers.has(items?.get(id))) layerNews.delete(id); });
    return new Set([...layerNews].map(id => items.get(id)));
}

function updateLayers() {
    // Unsichtbares darf nicht ausgewählt bleiben, sonst träfe es zum Beispiel die Entf-Taste.
    const token = state.tokens.find(t => t.uid === state.selectedTokenId), drawing = state.drawings.find(d => d.id === state.selectedDrawingId);
    if ((token && !tokenShown(token)) || (drawing && !drawingShown(drawing))) {
        state.selectedTokenId = state.selectedDrawingId = null;
        select3dItem(null, null);
        updateInspectorPanel();
    }
    paintLayers();
    updateLayerControl();
}
function paintLayers() {
    document.getElementById('board-container').classList.toggle('labels-hidden', !layerShown('labels'));
    renderAllTokens();
    redrawCanvas();
    refresh3dTacticalContent();
}
function updateLayerControl() {
    const count = hiddenLayers.size, news = layersWithNews(), button = document.getElementById('btn-map-layers');
    button.classList.toggle('layers-active', count > 0);
    button.classList.toggle('layers-news', news.size > 0);
    button.setAttribute('aria-label', (count ? `Ebenen, ${count} ausgeblendet` : 'Ebenen') + (news.size ? ', Neues vorhanden' : ''));
    button.title = count ? `${count} ${count === 1 ? 'Ebene' : 'Ebenen'} ausgeblendet (nur in diesem Fenster)` : 'Ebenen ein- und ausblenden (nur in diesem Fenster)';
    if (news.size) button.title += `. Neu: ${MAP_LAYERS.filter(layer => news.has(layer.id)).map(layer => layer.name).join(', ')}`;
    document.getElementById('map-layers-count').textContent = count ? `−${count}` : '';
    document.querySelectorAll('#map-layers-panel input').forEach(input => { input.checked = !hiddenLayers.has(input.dataset.layer); input.parentElement.classList.toggle('layers-news', news.has(input.dataset.layer)); });
    document.getElementById('btn-map-layers-all').disabled = !count;
}
// Lagebilder für Export und Debriefing enthalten immer alles, auch Beschriftungen, die sonst zurücktreten (label_placement.js). Liefert die Funktion zum Zurücksetzen.
function showAllLayersForCapture() {
    // Ohne ausgeblendete Ebenen genügt die Zeichenfläche. Die Zeichen setzt resetLabelPlaces() nur in der Kopie für das Bild zurück, damit nichts flackert.
    const paint = hiddenLayers.size ? paintLayers : redrawCanvas;
    layerCapture = true;
    paint();
    return () => { layerCapture = false; paint(); placeLabelsNextFrame(); };
}
// Zusatz für Rückfragen vor dem Löschen, wenn davon auch Ausgeblendetes betroffen ist.
function hiddenLayersNote() { return hiddenLayers.size ? ' Das gilt auch für ausgeblendete Ebenen.' : ''; }

function setupLayerControl() {
    const button = document.getElementById('btn-map-layers'), panel = document.getElementById('map-layers-panel');
    document.getElementById('map-layers-list').innerHTML = MAP_LAYERS.map(layer => `<label><input type="checkbox" data-layer="${layer.id}" checked><span>${escapeHtml(layer.name)}</span></label>`).join('');
    const open = shown => { panel.classList.toggle('hidden', !shown); button.setAttribute('aria-expanded', String(shown)); };
    button.addEventListener('click', () => open(panel.classList.contains('hidden')));
    panel.addEventListener('change', event => { if (event.target.dataset.layer) setLayerShown(event.target.dataset.layer, event.target.checked); });
    document.getElementById('btn-map-layers-all').addEventListener('click', () => { hiddenLayers.clear(); updateLayers(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && document.getElementById('map-layer-control').contains(document.activeElement)) { open(false); button.focus(); } });
    updateLayerControl();
}
document.addEventListener('DOMContentLoaded', setupLayerControl);
