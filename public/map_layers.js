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
 * und zurück, sobald dort wieder Daten vorliegen. onChange(aktiv) meldet jeden Wechsel, onOutage() den
 * Ausfall beider Dienste. Die Funktion wird auch in den HTML-Export des Debriefings übernommen und
 * darf deshalb nichts außerhalb ihrer selbst verwenden.
 */
function attachFallbackMap(gl, style, fallbackStyle, onChange, onOutage) {
    let fallback = false, loaded = false, errors = 0, probedAt = '', timer = null;
    const use = on => {
        fallback = on; loaded = false; errors = 0;
        onChange?.(on);
        gl.setStyle(on ? fallbackStyle : style, { diff: false });
    };
    const centerKey = () => { const c = gl.getCenter(); return `${c.lat.toFixed(4)},${c.lng.toFixed(4)}`; };
    const hasOfficialTile = async () => {
        const c = gl.getCenter(), n = 2 ** 14, lat = c.lat * Math.PI / 180;
        const x = Math.floor((c.lng + 180) / 360 * n), y = Math.floor((1 - Math.asinh(Math.tan(lat)) / Math.PI) / 2 * n);
        try { return (await fetch(`https://sgx.geodatenzentrum.de/gdz_basemapde_vektor/tiles/v2/bm_web_de_3857/14/${x}/${y}.pbf`)).ok; }
        catch (_) { return false; }
    };
    gl.on('style.load', () => { loaded = true; errors = 0; });
    gl.on('error', () => {
        // Einzelne fehlende Kacheln sind unkritisch, ein nicht ladbarer Kartenstil nicht.
        if (loaded && ++errors < 3) return;
        if (fallback) { errors = 0; onOutage?.(); } else { probedAt = centerKey(); use(true); }
    });
    // Steht die Ersatzkarte an einem neuen Ort, kurz darauf nachsehen, ob basemap.de dort Daten hat.
    gl.on('render', () => {
        if (!fallback || timer || probedAt === centerKey()) return;
        timer = setTimeout(async () => {
            timer = null;
            if (!fallback || !gl.getCanvas()?.isConnected) return;
            const key = probedAt = centerKey();
            if (await hasOfficialTile() && fallback && gl.getCanvas()?.isConnected && key === centerKey()) use(false);
        }, 400);
    });
    gl.on('idle', () => {
        errors = 0;
        if (!loaded || fallback) return;
        const canvas = gl.getCanvas(), w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        if (gl.queryRenderedFeatures([w / 2, h / 2]).length || gl.queryRenderedFeatures().length) return;
        probedAt = centerKey();
        use(true);
    });
}

// Leaflet-Ebene für eine Karte. Mit hinterlegtem MapTiler-Schlüssel ersetzt dessen Karte die Straßenkarte.
function createMapLayer(id, apiKey) {
    const layerId = normalizeMapLayer(id);
    const watchTiles = layer => {
        let errors = 0;
        layer.on('tileload', () => { errors = 0; });
        layer.on('tileerror', () => { if (++errors >= 3) notifyMapOutage(); });
        return layer;
    };
    if (apiKey && layerId === 'buildings') {
        return watchTiles(L.tileLayer(`https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=${encodeURIComponent(apiKey)}`, {
            maxZoom: 24, maxNativeZoom: 20, tileSize: 512, zoomOffset: -1, crossOrigin: true,
            attribution: '&copy; MapTiler &copy; OpenStreetMap-Mitwirkende'
        }));
    }
    if (typeof L.maplibreGL !== 'function') {
        // Ohne MapLibre: dieselbe Karte als fertige Bilder
        return watchTiles(L.tileLayer('https://sgx.geodatenzentrum.de/wmts_basemapde/tile/1.0.0/de_basemapde_web_raster_farbe/default/GLOBAL_WEBMERCATOR/{z}/{y}/{x}.png', {
            maxZoom: 24, maxNativeZoom: 19, crossOrigin: true, attribution: MAP_ATTRIBUTION
        }));
    }
    const layer = L.maplibreGL({ style: MAP_STYLES[layerId], preserveDrawingBuffer: true, maxZoom: 24, attribution: MAP_ATTRIBUTION });
    // Leaflet legt die MapLibre-Karte bei jedem Einblenden neu an.
    layer.on('add', () => {
        const gl = layer.getMaplibreMap();
        layer.options.attribution = MAP_ATTRIBUTION;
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
    attachFallbackMap(map, MAP_STYLES.buildings, FALLBACK_MAP_STYLE, on => { fallback = on; showAttribution(); }, notifyMapOutage);
    return map;
}

// basemap.de liefert Gebäude mit amtlichen Höhen mit, blendet sie aber zunächst aus.
function showOfficial3dBuildings(map) {
    map.getStyle().layers.filter(layer => layer.type === 'fill-extrusion').forEach(layer => map.setLayoutProperty(layer.id, 'visibility', 'visible'));
}
