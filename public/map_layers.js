/*
 * Kartenhintergründe an einer Stelle: Hauptkarte, 3D-Ansicht, Einsatzdialog und Debriefing
 * beziehen ihre Karten ausschließlich von hier.
 *
 * buildings – Straßenkarte mit Gebäuden und Hausnummern (basemap.de Farbe), auch in 3D
 * topo      – Topografische Karte mit Höhenlinien (basemap.de Relief)
 *
 * basemap.de deckt nur Deutschland ab. Außerhalb und bei einem Ausfall springt OpenFreeMap ein.
 */

const MAP_LAYER_NAMES = { buildings: 'Straßenkarte mit Gebäuden', topo: 'Topografische Karte' };
const MAP_STYLES = {
    buildings: 'https://sgx.geodatenzentrum.de/gdz_basemapde_vektor/styles/bm_web_col.json',
    topo: 'https://sgx.geodatenzentrum.de/gdz_basemapde_vektor/styles/bm_web_top.json'
};
const FALLBACK_MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';
const MAP_ATTRIBUTION = `&copy; GeoBasis-DE / BKG (${new Date().getFullYear()}) CC BY 4.0`;
const FALLBACK_MAP_ATTRIBUTION = '&copy; OpenFreeMap &copy; OpenMapTiles &copy; OpenStreetMap-Mitwirkende';

// MapLibre zählt Zoomstufen eine Stufe niedriger als Leaflet. Gespeichert und übertragen wird die Leaflet-Stufe.
const toGlZoom = zoom => zoom - 1;
const fromGlZoom = zoom => zoom + 1;

// Frühere Ebenen aus älteren Szenarien und Debriefings (Esri-Straßenkarte, Luftbild, Taktik-Brett) werden zur Straßenkarte.
function normalizeMapLayer(id) { return Object.hasOwn(MAP_LAYER_NAMES, id) ? id : 'buildings'; }

/*
 * Wechselt eine MapLibre-Karte auf die Ersatzkarte, wenn basemap.de ausfällt oder am Ort nichts liefert,
 * und zurück, sobald dort wieder Daten vorliegen. Nach einer Störung versucht sie es von selbst erneut. onChange(aktiv) meldet jeden Wechsel, onOutage() den
 * Ausfall beider Dienste. Die Funktion wird auch in den HTML-Export des Debriefings übernommen und
 * darf deshalb nichts außerhalb ihrer selbst verwenden.
 */
function attachFallbackMap(gl, style, fallbackStyle, onChange, onOutage) {
    const FIRST_RETRY = 5000, LAST_RETRY = 30000, failedTiles = new WeakSet();
    let fallback = false, loaded = false, errors = 0, probedAt = '', moveTimer = null, retryTimer = null, retryDelay = FIRST_RETRY, checkTimer = null, checkDelay = FIRST_RETRY;
    const use = on => {
        fallback = on; loaded = false; errors = 0;
        clearTimeout(checkTimer); checkTimer = null; checkDelay = FIRST_RETRY;
        onChange?.(on);
        gl.setStyle(on ? fallbackStyle : style, { diff: false });
    };
    const centerKey = () => { const c = gl.getCenter(); return `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`; };
    const waiting = () => fallback && gl.getCanvas()?.isConnected;
    // true: abrufbar, false: gibt es dort nicht (außerhalb Deutschlands), null: Dienst gestört oder nicht erreichbar
    const available = async url => {
        try { const answer = await fetch(url); return answer.ok ? true : answer.status === 404 ? false : null; }
        catch (_) { return null; }
    };
    const officialMap = async () => {
        const c = gl.getCenter(), n = 2 ** 14, lat = c.lat * Math.PI / 180;
        const x = Math.floor((c.lng + 180) / 360 * n), y = Math.floor((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * n);
        const tile = await available(`https://sgx.geodatenzentrum.de/gdz_basemapde_vektor/tiles/v2/bm_web_de_3857/14/${x}/${y}.pbf`);
        // Auch den Kartenstil prüfen, sonst verschwände die Ersatzkarte für einen vergeblichen Wechsel.
        return tile ? await available(style) || null : tile;
    };
    // Bei einer Störung von selbst erneut versuchen, in wachsenden Abständen.
    const retryLater = () => {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(probe, retryDelay);
        retryDelay = Math.min(retryDelay * 2, LAST_RETRY);
    };
    const probe = async () => {
        clearTimeout(retryTimer);
        if (!waiting()) return;
        const key = probedAt = centerKey(), found = await officialMap();
        if (!waiting() || key !== centerKey()) return;
        if (found) use(false); else if (found === null) retryLater();
    };
    // Nach einem Fehler nachsehen, ob die Karte etwas zeigt. Ohne Kachelverzeichnis bleibt sie leer und MapLibre meldet
    // nie 'idle'; nah herangezoomt genügt eine fehlende Kachel. Dann basemap.de ersetzen bzw. die Ersatzkarte neu laden.
    const checkLater = () => {
        if (checkTimer) return;
        checkTimer = setTimeout(() => {
            checkTimer = null;
            const canvas = gl.getCanvas();
            if (!canvas?.isConnected) return;
            if (!canvas.clientWidth || !canvas.clientHeight || (loaded && !gl.areTilesLoaded())) { checkLater(); return; }
            if (loaded && gl.queryRenderedFeatures().length) { checkDelay = FIRST_RETRY; return; }
            if (!fallback) { probedAt = centerKey(); use(true); retryLater(); return; }
            checkDelay = Math.min(checkDelay * 2, LAST_RETRY);
            loaded = false; errors = 0;
            gl.setStyle(fallbackStyle, { diff: false });
        }, checkDelay);
    };
    gl.on('style.load', () => { loaded = true; errors = 0; });
    gl.on('error', ({ tile }) => {
        checkLater();
        // Jede Kachel zählt nur einmal, auch wenn attachTileRetry() sie mehrmals vergeblich anfordert.
        if (loaded && tile) { if (failedTiles.has(tile)) return; failedTiles.add(tile); }
        // Einzelne fehlende Kacheln sind unkritisch, ein nicht ladbarer Kartenstil nicht.
        if (loaded && ++errors < 3) return;
        if (fallback) { errors = 0; onOutage?.(); } else { probedAt = centerKey(); use(true); retryLater(); }
    });
    // Steht die Ersatzkarte an einem neuen Ort, kurz darauf nachsehen, ob basemap.de dort Daten hat.
    gl.on('render', () => {
        if (!fallback || moveTimer || probedAt === centerKey()) return;
        moveTimer = setTimeout(() => { moveTimer = null; probe(); }, 400);
    });
    gl.on('idle', () => {
        const disturbed = errors > 0;
        errors = 0;
        // Nach einem Kachelfehler meldet MapLibre 'idle' schon, während andere Kacheln noch laden; dann sieht checkLater() nach.
        if (!loaded || fallback || !gl.areTilesLoaded()) return;
        const canvas = gl.getCanvas(), w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        if (gl.queryRenderedFeatures([w / 2, h / 2]).length || gl.queryRenderedFeatures().length) {
            if (!disturbed) retryDelay = FIRST_RETRY;
            return;
        }
        probedAt = centerKey();
        use(true);
        if (disturbed) retryLater();
    });
}

/*
 * Lädt eine Kachel nach einem abgebrochenen Abruf von selbst erneut; MapLibre lässt sonst eine Lücke, bis die Karte
 * bewegt wird. Höchstens fünf Versuche in wachsenden Abständen. Kacheln, die es nicht gibt (404), meldet MapLibre nicht.
 * Eine öffentliche Schnittstelle fehlt in MapLibre 4.7, deshalb der Zugriff auf sourceCaches; bei einem Versionswechsel prüfen.
 * Die Funktion wird auch in den HTML-Export des Debriefings übernommen und darf nichts außerhalb ihrer selbst verwenden.
 */
function attachTileRetry(gl) {
    const DELAYS = [2000, 5000, 15000, 30000, 60000], attempts = new WeakMap();
    gl.on('error', ({ tile, error }) => {
        const key = tile?.tileID?.key, attempt = attempts.get(tile) || 0;
        // Verweigerte Abrufe (4xx) würden durch Wiederholen nicht besser, außer bei Überlastung (429).
        if (key === undefined || attempt >= DELAYS.length || (error?.status >= 400 && error.status < 500 && error.status !== 429)) return;
        attempts.set(tile, attempt + 1);
        setTimeout(() => {
            // Inzwischen kann die Kachel aus dem Bild oder die Karte gewechselt sein.
            const cache = Object.values(gl.style?.sourceCaches || {}).find(source => source._tiles?.[key] === tile);
            if (cache && tile.state === 'errored' && gl.getCanvas()?.isConnected) cache._reloadTile?.(key, 'expired');
        }, DELAYS[attempt]);
    });
}

/*
 * Zeichnet die Straßen von basemap.de beim Heranzoomen in ihrer wirklichen Breite. Der Kartenstil gibt ihnen eine feste
 * Breite in Bildpunkten. Ab Zoomstufe 18 (Leaflet) gilt die Breite aus den Kartendaten, sonst ein Richtwert je Straßenart;
 * bis Stufe 17 bleibt die Karte unverändert. Zusätzlich reicht der Kartenstil damit bis zur höchsten Zoomstufe.
 * Die Funktion wird auch in den HTML-Export des Debriefings übernommen und darf nichts außerhalb ihrer selbst verwenden.
 */
function attachRealRoadWidths(gl) {
    const START = 16, REAL = 17, END = 24; // MapLibre-Zählung
    const meters = ['match', ['get', 'klasse'],
        // Bei Wirtschaftswegen nennen die Kartendaten oft den ganzen Wegestreifen statt der befahrbaren Breite.
        'Wirtschaftsweg', 3, 'Hauptwirtschaftsweg', 3.5,
        ['case', ['>=', ['to-number', ['get', 'breite'], 0], 2.5], ['to-number', ['get', 'breite'], 0],
            ['match', ['get', 'klasse'], 'Bundesautobahn', 11, 'Bundesstraße', 7.5, 'Landesstraße, Staatsstraße', 6.5, 'Kreisstraße', 6, 'Gemeindestraße', 5.5, 4]]];
    // Breite einer Straße im ursprünglichen Kartenstil bei einer Zoomstufe
    const originalWidth = (value, zoom) => {
        const stops = value?.stops;
        if (!stops) return typeof value === 'number' ? value : 1;
        const next = stops.findIndex(stop => stop[0] >= zoom);
        if (next < 0) return stops[stops.length - 1][1];
        if (!next) return stops[0][1];
        const [z0, w0] = stops[next - 1], [z1, w1] = stops[next];
        return w0 + (w1 - w0) * (zoom - z0) / (z1 - z0);
    };
    let roads = [], latitude = null;
    const apply = () => {
        latitude = gl.getCenter().lat;
        const pixels = (zoom, edge) => ['+', ['*', meters, 512 * 2 ** zoom / (40075016.7 * Math.cos(latitude * Math.PI / 180))], edge];
        roads.forEach(({ id, first, width, edge }) => {
            const steps = [];
            for (let zoom = first; zoom <= START; zoom++) steps.push(zoom, originalWidth(width, zoom));
            gl.setPaintProperty(id, 'line-width', ['interpolate', ['exponential', 2], ['zoom'], ...steps, REAL, pixels(REAL, edge), END, pixels(END, edge)]);
        });
    };
    gl.on('style.load', () => {
        roads = [];
        const layers = gl.getStyle().layers.filter(layer => layer.source === 'smarttiles_de');
        layers.forEach(layer => {
            if (layer.maxzoom === 22) gl.setLayerZoomRange(layer.id, layer.minzoom ?? 0, END);
            const part = /(^|_)(Kontur|Decker)(_|$)/.exec(layer.id)?.[2];
            if (!part || layer.type !== 'line' || layer['source-layer'] !== 'Verkehrslinie' || layer.maxzoom <= START) return;
            if (!/[Ss]tr(_|$|asse)|str_|Autobahn|[Ww]irtschaftsweg/.test(layer.id)) return;
            // Die Kontur ist der Rand unter der Fahrbahn und deshalb etwas breiter. Der einfache Wirtschaftsweg besteht nur aus ihr.
            roads.push({ id: layer.id, first: Math.floor(layer.minzoom ?? 0), width: layer.paint?.['line-width'], edge: part === 'Kontur' && layer.id !== 'Kontur_Wirtschaftsweg' ? 2 : 0 });
        });
        if (roads.length) apply();
    });
    // Der Maßstab der Karte hängt vom Breitengrad ab.
    gl.on('moveend', () => { if (roads.length && Math.abs(gl.getCenter().lat - latitude) > 0.5 && gl.getSource('smarttiles_de')) apply(); });
}

// Leaflet-Ebene für eine Karte
function createMapLayer(id) {
    const layerId = normalizeMapLayer(id);
    if (typeof L.maplibreGL !== 'function') {
        // Ohne MapLibre: dieselbe Karte als fertige Bilder
        let errors = 0;
        return L.tileLayer('https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_farbe/default/GLOBAL_WEBMERCATOR/{z}/{y}/{x}.png', {
            maxZoom: 24, maxNativeZoom: 19, crossOrigin: true, attribution: MAP_ATTRIBUTION
        }).on('tileload', () => { errors = 0; }).on('tileerror', () => { if (++errors >= 3) notifyMapOutage(); });
    }
    const layer = L.maplibreGL({ style: MAP_STYLES[layerId], preserveDrawingBuffer: true, maxZoom: 24, attribution: MAP_ATTRIBUTION });
    // Nach Zoom und Größenänderung gleicht maplibre-gl-leaflet 0.0.22 die Karte erst im nächsten Bild ab. Wird sie in diesem
    // Augenblick ausgeblendet, griffe es ins Leere. Deshalb hier derselbe Ablauf, der eine entfernte Karte auslässt.
    const zoomEnd = layer._zoomEnd;
    layer._zoomEnd = function () { if (this._map) zoomEnd.call(this); };
    layer._transitionEnd = function () {
        L.Util.requestAnimFrame(() => {
            const map = this._map, gl = this._glMap;
            if (!map || !gl) return;
            L.DomUtil.setTransform(gl._actualCanvas, map.latLngToContainerPoint(map.getBounds().getNorthWest()), 1);
            gl.once('moveend', () => { if (this._glMap === gl) this._zoomEnd(); });
            gl.jumpTo({ center: map.getCenter(), zoom: map.getZoom() - 1 });
        });
    };
    // Leaflet legt die MapLibre-Karte bei jedem Einblenden neu an.
    layer.on('add', () => {
        const gl = layer.getMaplibreMap();
        layer.options.attribution = MAP_ATTRIBUTION;
        attachRealRoadWidths(gl);
        attachTileRetry(gl);
        attachFallbackMap(gl, MAP_STYLES[layerId], FALLBACK_MAP_STYLE, on => {
            if (layer.getMaplibreMap() !== gl) return;
            const control = layer._map?.attributionControl;
            control?.removeAttribution(layer.options.attribution);
            layer.options.attribution = on ? FALLBACK_MAP_ATTRIBUTION : MAP_ATTRIBUTION;
            control?.addAttribution(layer.options.attribution);
        }, notifyMapOutage);
    });
    return layer;
}

// Eigenständige MapLibre-Karte mit Gebäudekörpern (3D-Ansicht und 3D-Wiedergabe im Debriefing).
function create3dMap(options) {
    const map = new maplibregl.Map({ ...options, style: MAP_STYLES.buildings, attributionControl: false });
    let fallback = false, attribution = null;
    // Die Quellen nennt der Kartenstil selbst, der Lizenzhinweis zu basemap.de kommt hinzu.
    const showAttribution = () => {
        if (attribution) map.removeControl(attribution);
        attribution = new maplibregl.AttributionControl({ compact: false, customAttribution: fallback ? undefined : 'CC BY 4.0' });
        map.addControl(attribution);
    };
    showAttribution();
    map.on('style.load', () => { if (fallback) addFallback3dBuildings(map); else showOfficial3dBuildings(map); });
    attachRealRoadWidths(map);
    attachTileRetry(map);
    attachFallbackMap(map, MAP_STYLES.buildings, FALLBACK_MAP_STYLE, on => { fallback = on; showAttribution(); }, notifyMapOutage);
    return map;
}

// basemap.de liefert Gebäude mit amtlichen Höhen mit, blendet sie aber zunächst aus.
function showOfficial3dBuildings(map) {
    map.getStyle().layers.filter(layer => layer.type === 'fill-extrusion').forEach(layer => map.setLayoutProperty(layer.id, 'visibility', 'visible'));
}
