/*
 * Fahrzeuge als maßstäbliche Körper in der 3D-Ansicht (Versuch, Plan: docs/plan-3d-fahrzeuge.md).
 *
 * VEHICLE_MODELS beschreibt je Fahrzeugtyp die Form aus Quadern, Seitenprofilen und Rädern in Metern: x ab Front nach
 * hinten, y nach rechts ab Fahrzeugmitte, z ab Boden. Länge und Breite werden auf die Maße des Fahrzeugtyps gebracht.
 * attachVehicleModels() zeichnet sie als eigene MapLibre-Ebene in dieselbe Karte wie die Gebäude. Die Zeichen selbst
 * bleiben im DOM: Beschriftung, Antippen und Ziehen laufen weiter über sie, fit() legt dafür eine unsichtbare
 * Greiffläche (.token-grip) genau über den Körper. Typen ohne Modell behalten ihren Umriss am Boden.
 */
const planVehicleModels = (() => {
    const RED = '#AF2B1E', DARK = '#15191F', GLASS = '#24323F', WHITE = '#F4F6F8', GREY = '#C3CAD1', STEEL = '#59636E', BLUE = '#1F6BFF', SIGNAL = '#E8382B', TYRE = '#1B1F26', LIGHT = '#FFF3C4';
    const GLOW = 1; // leuchtet unabhängig vom Lichteinfall

    // ---------------------------------------------------------------- Formen
    function shape() {
        const data = []; let move = p => p;
        const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
        // Ebene Fläche; die Flächennormale zeigt von inside weg
        const face = (points, color, inside, glow = 0) => {
            const p = points.map(move), c = move(inside), [a, b, d] = p, u = b.map((v, i) => v - a[i]), w = d.map((v, i) => v - a[i]);
            let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            const length = Math.hypot(...n) || 1, side = n.reduce((sum, v, i) => sum + v * (a[i] - c[i]), 0) < 0 ? -1 : 1; n = n.map(v => v / length * side);
            for (let i = 1; i < p.length - 1; i++) for (const q of [p[0], p[i], p[i + 1]]) data.push(...q, ...n, ...rgb(color), glow);
        };
        const middle = points => points[0].map((_, i) => points.reduce((sum, p) => sum + p[i], 0) / points.length);
        // Seitenprofil [[x, z], …] (nach außen gewölbt) über die Breite y0 bis y1; edges: eigene Farbe je Kante (Index)
        const side = (profile, y0, y1, color, edges = {}, glow = 0) => {
            const left = profile.map(([x, z]) => [x, y0, z]), right = profile.map(([x, z]) => [x, y1, z]), inside = middle([...left, ...right]);
            face(left, color, inside, glow); face(right, color, inside, glow);
            profile.forEach((_, i) => { const j = (i + 1) % profile.length; face([left[i], left[j], right[j], right[i]], edges[i] || color, inside, glow); });
        };
        const box = (x0, x1, y0, y1, z0, z1, color, glow = 0) => side([[x0, z0], [x1, z0], [x1, z1], [x0, z1]], y0, y1, color, {}, glow);
        // Rad mit Felge, außen bündig mit y
        const wheel = (x, y, r, width = 0.3) => {
            const inner = y - Math.sign(y) * width, ring = (radius, at) => Array.from({ length: 18 }, (_, i) => [x + radius * Math.cos(i * Math.PI / 9), at, r + radius * Math.sin(i * Math.PI / 9)]);
            const outer = ring(r, y), back = ring(r, inner), inside = [x, (y + inner) / 2, r];
            face(outer, TYRE, inside); outer.forEach((_, i) => { const j = (i + 1) % outer.length; face([outer[i], outer[j], back[j], back[i]], TYRE, inside); });
            face(ring(r * 0.58, y + Math.sign(y) * 0.015), GREY, inside); face(ring(r * 0.2, y + Math.sign(y) * 0.03), STEEL, inside);
        };
        const both = (y, draw) => { draw(y); draw(-y); };
        // Fläche knapp außen auf beiden Fahrzeugseiten (Fenster, Rollläden, Streifen); profile als [[x, z], …]
        const decal = (profile, y, color, lift = 0.012, glow = 0) => both(y, at => side(profile, at, at + Math.sign(at) * lift, color, {}, glow));
        const rect = (x0, x1, z0, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
        return { data, face, side, box, wheel, both, decal, rect, middle, within: (transform, draw) => { const before = move; move = p => before(transform(p)); draw(); move = before; } };
    }

    // ---------------------------------------------------------------- Bauteile
    // Fahrerhaus eines Lkw mit schräger Scheibe: x0 Front, x1 Rückwand, h Dachhöhe
    function truckCab(s, x1, half, h, doors) {
        const y = half - 0.02, belt = 1.62, lean = 0.42, front = z => 0.03 + Math.max(0, z - belt) / (h - belt) * lean;
        s.side([[0.03, 0.55], [x1, 0.55], [x1, h], [lean + 0.03, h], [0.03, belt]], -y, y, RED);
        // Frontscheibe in der Schräge, darunter Grill, Stoßfänger und Scheinwerfer
        const z0 = belt + 0.12, z1 = h - 0.2, pane = (dx, z) => [front(z) - dx, z];
        s.side([pane(0.02, z0), pane(-0.05, z0), pane(-0.05, z1), pane(0.02, z1)], -y + 0.14, y - 0.14, GLASS);
        s.box(0, 0.05, -y + 0.35, y - 0.35, 1.08, 1.42, DARK);
        s.box(0, 0.06, -y, y, 0.42, 0.78, WHITE);
        s.both(y - 0.3, at => s.box(-0.02, 0.05, at - 0.17, at + 0.17, 0.82, 1, LIGHT, GLOW));
        doors.forEach(([from, to], i) => s.decal(i ? s.rect(from, to, belt + 0.06, h - 0.28) : [[from, belt + 0.06], [to, belt + 0.06], [to, h - 0.28], [from + lean * 0.62, h - 0.28]], y, GLASS));
        s.both(y, at => { s.box(0.3, 0.42, at, at + Math.sign(at) * 0.2, 1.75, 2.2, DARK); });
    }
    // Blaulichtbalken quer auf dem Dach
    const lightBar = (s, x, half, z) => { s.box(x, x + 0.3, -half, half, z, z + 0.06, DARK); s.both(half * 0.55, at => s.box(x + 0.02, x + 0.28, at - half * 0.42, at + half * 0.42, z + 0.05, z + 0.2, BLUE, GLOW)); };
    const beacon = (s, x, y, z) => s.box(x - 0.1, x + 0.1, y - 0.1, y + 0.1, z, z + 0.18, BLUE, GLOW);
    const stripes = (s, x0, x1, y) => { s.decal(s.rect(x0, x1, 1.2, 1.4), y, WHITE); s.decal(s.rect(x0, x1, 0.56, 0.7), y, WHITE); };
    function shutters(s, spans, y, z0, z1) {
        for (const [x0, x1] of spans) { s.decal(s.rect(x0, x1, z0, z1), y, GREY, 0.015); for (let z = z0 + 0.22; z < z1 - 0.05; z += 0.22) s.decal(s.rect(x0, x1, z, z + 0.025), y, STEEL, 0.02); }
    }
    // Leiter in x-Richtung: zwei Holme und Sprossen; half: halbe Breite, z: Unterkante, rail: Holmhöhe
    function ladder(s, x0, x1, half, z, rail, color = GREY, step = 0.4) {
        s.both(half, at => s.box(x0, x1, at - Math.sign(at) * 0.07, at, z, z + rail, color));
        for (let x = x0 + step / 2; x < x1; x += step) s.box(x - 0.02, x + 0.02, -half + 0.05, half - 0.05, z + 0.02, z + 0.06, STEEL);
    }
    function basket(s, x0, x1, half, z) {
        s.box(x0, x1, -half, half, z, z + 0.08, STEEL);
        const wall = (a, b, c, d) => { s.box(a, b, c, d, z + 0.08, z + 0.5, WHITE); s.box(a, b, c, d, z + 0.95, z + 1.02, WHITE); };
        wall(x0, x0 + 0.05, -half, half); wall(x1 - 0.05, x1, -half, half); s.both(half - 0.025, at => wall(x0, x1, at - 0.025, at + 0.025));
        for (const x of [x0 + 0.03, x1 - 0.03]) s.both(half - 0.03, at => s.box(x - 0.03, x + 0.03, at - 0.03, at + 0.03, z, z + 1.02, STEEL));
        s.box(x0 - 0.01, x0 + 0.06, -half, half, z + 0.2, z + 0.34, SIGNAL);
    }

    // ---------------------------------------------------------------- Fahrzeugtypen
    const LADDER_TOP = 23; // Nennrettungshöhe der DLK 23/12 bei 12 m Nennausladung
    const PIVOT = 2.55;    // Drehpunkt des Leiterparks über dem Boden
    const VEHICLE_MODELS = {
        hlf20: { length: 8.5, width: 2.5, build: s => {
            const y = 1.25;
            s.box(0.5, 8.3, -0.55, 0.55, 0.42, 0.7, DARK);
            truckCab(s, 2.78, y, 2.95, [[0.62, 1.32], [1.55, 2.6]]);
            stripes(s, 0.06, 2.78, y - 0.02);
            s.box(2.86, 8.32, -y, y, 0.55, 3.1, RED); s.box(2.78, 2.86, -y + 0.08, y - 0.08, 0.6, 2.8, DARK);
            stripes(s, 2.86, 8.32, y);
            shutters(s, [[3.75, 5.05], [5.15, 6.45], [6.55, 7.85]], y, 1.5, 2.92);
            s.both(y, at => { s.wheel(1.45, at, 0.5); s.wheel(6.05, at, 0.5); });
            s.decal(s.rect(0.92, 1.98, 0.5, 1.02), y - 0.015, DARK, 0.008); s.decal(s.rect(5.5, 6.6, 0.5, 1.05), y, DARK, 0.018);
            // Heck: Rollladen, Haspel, Rückleuchten
            s.box(8.32, 8.34, -0.8, 0.8, 1, 2.85, GREY); s.both(1.1, at => s.box(8.32, 8.35, at - 0.09, at + 0.09, 0.8, 1.15, SIGNAL, GLOW));
            s.box(8.34, 8.5, -0.62, 0.62, 0.75, 1.35, SIGNAL);
            // Dach: Reling, Steckleiter und Schiebleiter
            s.both(y - 0.05, at => s.box(2.95, 8.25, at - 0.03, at + 0.03, 3.1, 3.18, GREY));
            s.within(([a, b, c]) => [a, b - 0.55, c], () => { ladder(s, 2.4, 7.9, 0.34, 3.2, 0.12); ladder(s, 2.6, 7.7, 0.26, 3.33, 0.1); });
            s.within(([a, b, c]) => [a, b + 0.62, c], () => ladder(s, 3.1, 7.6, 0.22, 3.2, 0.12));
            lightBar(s, 0.75, 0.95, 2.95); beacon(s, 8.05, 0.95, 3.1); beacon(s, 8.05, -0.95, 3.1);
        } },
        dlk: { length: 10, width: 2.5, build: s => {
            const y = 1.25, deck = 1.95;
            // Der Korb ragt eingefahren vor das Fahrerhaus, das Fahrzeug selbst beginnt dahinter
            s.within(([a, b, c]) => [a + 0.95, b, c], () => {
                s.box(0.5, 8.9, -0.55, 0.55, 0.42, 0.7, DARK);
                truckCab(s, 2.05, y, 2.75, [[0.62, 1.75]]); stripes(s, 0.06, 2.05, y - 0.02);
                s.box(2.12, 9.03, -y, y, 0.55, deck, RED); s.box(2.05, 2.12, -y + 0.08, y - 0.08, 0.6, deck, DARK);
                stripes(s, 2.12, 9.03, y); shutters(s, [[2.4, 3.5], [3.65, 4.75], [7.6, 8.8]], y, 1.46, 1.86);
                s.both(y, at => { s.wheel(1.4, at, 0.5); s.wheel(6.35, at, 0.5); });
                s.decal(s.rect(0.88, 1.92, 0.5, 1.02), y - 0.015, DARK, 0.008); s.decal(s.rect(5.8, 6.9, 0.5, 1.05), y, DARK, 0.018);
                s.box(2.15, 9, -y + 0.05, y - 0.05, deck, deck + 0.03, STEEL);
                s.both(1.1, at => s.box(9.03, 9.05, at - 0.09, at + 0.09, 0.8, 1.15, SIGNAL, GLOW)); s.box(9.03, 9.04, -0.8, 0.8, 0.85, 1.75, GREY);
                s.both(0.98, at => s.box(0.7, 1, at - 0.25, at + 0.25, 2.75, 2.93, BLUE, GLOW)); beacon(s, 8.8, 1, deck); beacon(s, 8.8, -1, deck);
            });
            const round = (r, z0, z1, color) => { const ring = z => Array.from({ length: 20 }, (_, i) => [7.8 + r * Math.cos(i * Math.PI / 10), r * Math.sin(i * Math.PI / 10), z]), low = ring(z0), top = ring(z1), inside = [7.8, 0, (z0 + z1) / 2]; s.face(top, color, inside); low.forEach((_, i) => { const j = (i + 1) % 20; s.face([low[i], low[j], top[j], top[i]], color, inside); }); };
            round(1.1, deck, deck + 0.16, STEEL); round(0.85, deck + 0.16, deck + 0.28, DARK);
        } },
        rtw: { length: 6.5, width: 2.2, build: s => {
            const y = 1.1, cab = 1;
            s.side([[0.02, 0.42], [2.5, 0.42], [2.5, 2.2], [1.95, 2.2], [1.08, 1.4], [0.2, 1.18], [0.02, 1]], -cab, cab, WHITE);
            // Frontscheibe entlang der Schräge, Seitenfenster
            s.side([[1.14, 1.475], [1.17, 1.44], [1.93, 2.14], [1.9, 2.175]], -cab + 0.1, cab - 0.1, GLASS);
            s.decal([[1.35, 1.42], [2.25, 1.42], [2.25, 2.05], [1.98, 2.05]], cab, GLASS);
            s.decal(s.rect(0.06, 2.5, 0.86, 1.1), cab, SIGNAL); s.box(0, 0.05, -0.55, 0.55, 0.62, 0.88, DARK); s.box(-0.02, 0.06, -cab, cab, 0.36, 0.56, STEEL);
            s.both(0.8, at => s.box(-0.01, 0.12, at - 0.16, at + 0.16, 0.86, 1.02, LIGHT, GLOW));
            s.both(cab, at => s.box(1.25, 1.35, at, at + Math.sign(at) * 0.2, 1.4, 1.72, DARK));
            // Kofferaufbau mit Haube über dem Fahrerhaus
            s.box(2.5, 6.45, -y, y, 0.45, 2.8, WHITE); s.side([[1.62, 2.22], [2.5, 2.2], [2.5, 2.8], [2.15, 2.8]], -y + 0.08, y - 0.08, WHITE);
            s.decal(s.rect(2.5, 6.45, 0.86, 1.2), y, SIGNAL); s.decal(s.rect(2.5, 6.45, 1.2, 1.29), y, '#F5C400'); s.decal(s.rect(2.5, 6.45, 2.6, 2.72), y, SIGNAL);
            s.decal(s.rect(2.95, 3.5, 1.6, 2.2), y, GLASS); s.decal(s.rect(3.95, 4.7, 1.72, 2.2), y, GLASS);
            for (const x of [2.8, 3.68]) s.decal(s.rect(x, x + 0.03, 0.6, 2.5), y, STEEL);
            // Rettungszeichen seitlich und auf dem Dach
            const star = (cx, cz, size, put) => [0, 60, 120].forEach(angle => { const c = Math.cos(angle * Math.PI / 180), n = Math.sin(angle * Math.PI / 180); put([[-size, -size * 0.24], [size, -size * 0.24], [size, size * 0.24], [-size, size * 0.24]].map(([a, b]) => [cx + a * n + b * c, cz + a * c - b * n]), angle); });
            star(5.6, 1.95, 0.42, (points, angle) => s.decal(points, y, '#1D4EA8', 0.012 + angle / 30000));
            star(4.4, 0, 0.62, (points, angle) => s.face(points.map(([a, b]) => [a, b, 2.812 + angle / 30000]), '#1D4EA8', [4.4, 0, 2]));
            s.both(y, at => { s.wheel(1.1, at - Math.sign(at) * 0.08, 0.37, 0.24); s.wheel(5.1, at, 0.37, 0.24); }); s.decal(s.rect(4.66, 5.54, 0.45, 0.8), y, DARK, 0.006);
            // Heck: Türen mit Fenstern, Leuchten
            s.box(6.45, 6.46, -1, 1, 0.6, 2.55, '#E3E7EB'); s.box(6.455, 6.47, -0.012, 0.012, 0.6, 2.55, STEEL); s.both(0.5, at => s.box(6.46, 6.475, at - 0.32, at + 0.32, 1.65, 2.25, GLASS)); s.box(6.46, 6.472, -1, 1, 0.9, 1.15, SIGNAL);
            s.both(0.98, at => s.box(6.45, 6.49, at - 0.07, at + 0.07, 1.3, 1.6, SIGNAL, GLOW)); s.box(6.4, 6.5, -1, 1, 0.4, 0.55, STEEL);
            lightBar(s, 2.25, 0.8, 2.8); s.both(0.85, at => beacon(s, 6.25, at, 2.8));
        } }
    };

    // Leiterpark ab Drehkranzmitte, Spitze in Richtung +x; reach: waagerechte Länge bis zur Korbkante, null = eingefahren
    function ladderPark(reach) {
        const s = shape(), stowed = reach === null, tip = stowed ? 6.75 : reach - 0.95, rise = stowed ? 0.02 : (LADDER_TOP - PIVOT) / tip, angle = Math.atan(rise), length = tip / Math.cos(angle);
        const turn = ([x, y, z]) => [x * Math.cos(angle) - z * Math.sin(angle), y, x * Math.sin(angle) + z * Math.cos(angle) + PIVOT];
        s.within(turn, () => {
            for (let i = 0; i < 4; i++) { // Leiterteile, jedes innere schmaler und höher
                const from = stowed ? 0 : Math.max(0, i * length / 4 - 0.4), to = stowed ? length - (3 - i) * 0.12 : (i + 1) * length / 4;
                ladder(s, from, to, 0.5 - i * 0.07, 0.1 + i * 0.07, stowed ? 0.26 : 0.3, i % 2 ? '#D3D9DE' : GREY, 0.45);
            }
            s.box(-1.15, 0.5, -0.42, 0.42, -0.12, 0.42, RED); // Gegengewicht und Aufrichtrahmen
        });
        s.box(-0.75, 0.55, -0.62, 0.62, 2.2, 2.42, RED);
        s.both(0.52, at => s.side([[-0.7, 2.4], [0.4, 2.4], [0.15, 2.75], [-0.25, 2.75]], at - 0.05, at + 0.05, RED));
        s.box(-0.35, 0.6, 0.66, 1.18, 2.22, 2.5, RED); s.box(-0.2, 0.15, 0.72, 1.12, 2.5, 3, GLASS); // Hauptbedienstand
        const z = stowed ? 2.05 : LADDER_TOP - 0.15; basket(s, tip, tip + 0.95, 0.95, z); s.box(tip - 0.1, tip + 0.02, -0.4, 0.4, z + 0.1, z + 0.75, STEEL);
        return s.data;
    }

    const available = symbol => symbol?.category === 'vehicles' && Object.hasOwn(VEHICLE_MODELS, symbol.id) && !!validDimensions(symbol.dimensions);

    // ---------------------------------------------------------------- Zeichnen
    const VERTEX = `
        attribute vec3 position; attribute vec3 normal; attribute vec4 paint;
        uniform mat4 matrix; uniform vec2 axis_x; uniform vec2 axis_y; varying vec3 color;
        void main() {
            gl_Position = matrix * vec4(position, 1.0);
            vec3 world = normalize(vec3(normal.x * axis_x + normal.y * axis_y, normal.z));
            float light = 0.62 + 0.32 * max(0.0, dot(world, normalize(vec3(-0.45, -0.6, 0.75)))) + 0.16 * max(0.0, world.z);
            color = paint.rgb * mix(light, 1.05, paint.a);
        }`;
    const FRAGMENT = 'precision mediump float; varying vec3 color; uniform vec4 flat_color; uniform float opacity; void main() { gl_FragColor = flat_color.a > 0.0 ? vec4(flat_color.rgb * flat_color.a, flat_color.a) : vec4(color * opacity, opacity); }';
    const SHADOW_VERTEX = 'attribute vec3 position; uniform mat4 matrix; varying vec2 at; void main() { at = position.xy; gl_Position = matrix * vec4(position, 1.0); }';
    // Weicher Bodenschatten: ab dem Fahrzeugrand (1.0) nach außen auslaufend
    const SHADOW_FRAGMENT = 'precision mediump float; varying vec2 at; uniform vec2 fade; void main() { vec2 d = clamp((1.0 - abs(at)) / fade, 0.0, 1.0); float a = 0.42 * d.x * d.y; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }';
    const STRIDE = 40;

    function multiply(a, b) { const out = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return out; }

    /*
     * Hängt die Fahrzeugkörper in eine 3D-Karte ein. items() liefert die zu zeichnenden Fahrzeuge:
     * { id, lng, lat, rotation, type, dimensions, ladder (Winkel oder null), covered (verdecktes Zeichen der Übungsleitung),
     *   enlarge (1 = maßstäblich, darüber vergrößert wie ein Symbol) }
     */
    function attachVehicleModels(map, items) {
        let gl = null, program = null, shadow = null, quad = null, meshes = new Map(), view = null, broken = false;
        const compile = (vertex, fragment, names) => {
            const made = gl.createProgram();
            for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader); }
            names.forEach((name, i) => gl.bindAttribLocation(made, i, name)); gl.linkProgram(made);
            if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made) || 'Shader');
            return { program: made, at: new Proxy({}, { get: (cache, name) => name in cache ? cache[name] : cache[name] = gl.getUniformLocation(made, name) }) };
        };
        const upload = data => { const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); return { buffer, count: data.length / 10 }; };
        const mesh = (key, make) => { if (!meshes.has(key)) meshes.set(key, upload(make())); return meshes.get(key); };
        const bodyMesh = type => mesh(type, () => { const s = shape(); VEHICLE_MODELS[type].build(s); return s.data; });

        // Kartenmatrix für ein Fahrzeug: Modellkoordinaten (Meter, x nach vorn ab Mitte, y nach rechts, z nach oben) → Bild
        function placed(matrix, item) {
            const at = maplibregl.MercatorCoordinate.fromLngLat([item.lng, item.lat]), m = at.meterInMercatorCoordinateUnits() * item.enlarge, turn = (Number(item.rotation) || 0) * Math.PI / 180, c = Math.cos(turn), n = Math.sin(turn);
            // Bei 0° zeigt die Front nach Westen; in Mercator wächst y nach Süden
            return multiply(matrix, [-c * m, -n * m, 0, 0, n * m, -c * m, 0, 0, 0, 0, m, 0, at.x, at.y, 0, 1]);
        }
        const parts = item => {
            const model = VEHICLE_MODELS[item.type], sx = item.dimensions.length / model.length, sy = item.dimensions.width / model.width, half = item.dimensions.length / 2;
            // Modell zählt x ab Front nach hinten
            const list = [{ mesh: bodyMesh(item.type), local: [-sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, half, 0, 0, 1] }];
            if (item.type === 'dlk') {
                const out = item.ladder !== null, reach = out && item.dimensions.support ? Number(ladderReach(item.dimensions).toFixed(2)) : null, angle = (reach === null ? 0 : item.ladder) * Math.PI / 180, c = Math.cos(angle), n = Math.sin(angle);
                const stretch = reach === null ? [sx, sy] : [1, 1];
                list.push({ mesh: mesh(`dlk-${reach}`, () => ladderPark(reach)), local: [c * stretch[0], n * stretch[0], 0, 0, -n * stretch[1], c * stretch[1], 0, 0, 0, 0, 1, 0, half - LADDER_AREAS.turntable * item.dimensions.length, 0, 0, 1] });
            }
            return list;
        };
        const bind = ({ buffer }) => { gl.bindBuffer(gl.ARRAY_BUFFER, buffer); [[0, 3, 0], [1, 3, 12], [2, 4, 24]].forEach(([i, size, offset]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE, offset); }); };

        function draw(matrix) {
            const list = items(); if (!list.length) return;
            const ready = list.map(item => { const place = placed(matrix, item); return { item, place, parts: parts(item).map(part => ({ ...part, matrix: multiply(place, part.local) })) }; });
            const all = entry => entry.parts.forEach(part => {
                bind(part.mesh); gl.uniformMatrix4fv(program.at.matrix, false, part.matrix);
                // Normalen aus Modell- in Kartenrichtungen (Osten, Norden, oben): erst im Fahrzeug, dann mit dem Fahrzeug gedreht
                const turn = (Number(entry.item.rotation) || 0) * Math.PI / 180, ahead = [-Math.cos(turn), Math.sin(turn)], right = [Math.sin(turn), Math.cos(turn)], world = (x, y) => [ahead[0] * x + right[0] * y, ahead[1] * x + right[1] * y];
                const n = ([x, y]) => { const length = Math.hypot(x, y); return world(x / length ** 2, y / length ** 2); }; // Kehrwert der Streckung
                gl.uniform2f(program.at.axis_x, ...n([part.local[0], part.local[1]])); gl.uniform2f(program.at.axis_y, ...n([part.local[4], part.local[5]]));
                gl.drawArrays(gl.TRIANGLES, 0, part.mesh.count);
            });
            gl.disable(gl.CULL_FACE); gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendEquation(gl.FUNC_ADD); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

            // Vergrößerte Körper ragen über Häuser hinaus. Sie stehen wie die übrigen Zeichen vor dem Kartenbild, nur untereinander verdecken sie sich.
            const enlarged = list[0].enlarge > 1;
            if (enlarged) { gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); }

            // 1. Schatten am Boden
            gl.useProgram(shadow.program); gl.depthMask(false); gl.depthFunc(gl.LEQUAL);
            gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
            for (const { item, place } of ready) {
                const x = item.dimensions.length / 2 + 0.45, y = item.dimensions.width / 2 + 0.45;
                gl.uniformMatrix4fv(shadow.at.matrix, false, multiply(place, [x, 0, 0, 0, 0, y, 0, 0, 0, 0, 1, 0, 0, 0, 0.02, 1])); gl.uniform2f(shadow.at.fade, 0.8 / x, 0.8 / y); gl.drawArrays(gl.TRIANGLES, 0, 6);
            }

            // 2. Was hinter Gebäuden liegt, scheint als Umriss durch. Der Stencil-Puffer verhindert, dass sich Flächen dabei aufaddieren.
            gl.useProgram(program.program); gl.uniform1f(program.at.opacity, 1); gl.uniform4f(program.at.flat_color, 1, 0.62, 0.1, 0.5);
            if (!enlarged) {
                gl.clearStencil(0); gl.stencilMask(255); gl.clear(gl.STENCIL_BUFFER_BIT); gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.NOTEQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
                gl.depthFunc(gl.GREATER); ready.forEach(entry => all(entry)); gl.disable(gl.STENCIL_TEST);
            }

            // 3. Sichtbare Körper; verdeckte Zeichen durchscheinend, dafür erst nur die Tiefe
            gl.uniform4f(program.at.flat_color, 0, 0, 0, 0); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
            for (const entry of ready) {
                if (entry.item.covered) { gl.colorMask(false, false, false, false); all(entry); gl.colorMask(true, true, true, true); }
                gl.uniform1f(program.at.opacity, entry.item.covered ? 0.5 : 1); all(entry);
            }
        }

        const layer = {
            id: 'plan-vehicle-models', type: 'custom', renderingMode: '3d',
            onAdd(_, context) {
                gl = context; meshes = new Map();
                try {
                    program = compile(VERTEX, FRAGMENT, ['position', 'normal', 'paint']); shadow = compile(SHADOW_VERTEX, SHADOW_FRAGMENT, ['position']);
                    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), gl.STATIC_DRAW);
                } catch (error) { broken = true; console.warn('[3D] Fahrzeugkörper nicht verfügbar:', error.message); }
            },
            onRemove() { meshes.forEach(({ buffer }) => gl.deleteBuffer(buffer)); meshes.clear(); gl.deleteBuffer(quad); [program, shadow].forEach(item => item && gl.deleteProgram(item.program)); },
            render(_, matrix) {
                view = Array.from(matrix);
                if (broken) return;
                // Ein Fehler hier darf die Karte nicht anhalten: Dann bleibt es bei den Umrissen
                try { gl.bindVertexArray?.(null); draw(view); } catch (error) { broken = true; console.warn('[3D] Fahrzeugkörper abgeschaltet:', error.message); }
            }
        };
        // Beim Wechsel auf die Ersatzkarte verschwinden eigene Ebenen
        const add = () => { if (!map.getLayer(layer.id)) map.addLayer(layer); };
        map.on('style.load', add); if (map.isStyleLoaded()) add();
        // Tablets entziehen der Seite im Hintergrund manchmal die Grafik: Danach alles neu anlegen
        map.on('webglcontextrestored', () => { broken = false; if (map.getLayer(layer.id)) map.removeLayer(layer.id); add(); });

        // Höchster Punkt je Fahrzeugtyp für die Greiffläche, ohne Leiterpark im ausgefahrenen Zustand
        const HEIGHT = { hlf20: 3.4, dlk: 3.1, rtw: 2.9 };
        return {
            ready: () => !broken && !!view,
            // Umriss des Körpers in Bildpunkten relativ zum Bodenpunkt des Fahrzeugs
            hull(item) {
                const place = placed(view, item), { clientWidth: w, clientHeight: h } = map.getCanvas(), l = item.dimensions.length / 2, b = item.dimensions.width / 2, points = [];
                const at = (x, y, z) => { const p = [0, 1, 3].map(r => place[r] * x + place[4 + r] * y + place[8 + r] * z + place[12 + r]); return p[2] > 0 ? [(p[0] / p[2] + 1) / 2 * w, (1 - p[1] / p[2]) / 2 * h] : null; };
                const center = at(0, 0, 0); if (!center) return [];
                for (const x of [-l, l]) for (const y of [-b, b]) for (const z of [0, HEIGHT[item.type]]) { const p = at(x, y, z); if (!p) return []; points.push([p[0] - center[0], p[1] - center[1]]); }
                points.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
                const chain = list => list.reduce((out, p) => { while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (p[1] - out.at(-2)[1]) - (out.at(-1)[1] - out.at(-2)[1]) * (p[0] - out.at(-2)[0]) <= 0) out.pop(); out.push(p); return out; }, []).slice(0, -1);
                return [...chain(points), ...chain([...points].reverse())];
            }
        };
    }

    // Legt die Greiffläche über den Körper und blendet dafür den Umriss am Boden aus; ohne item gilt wieder der Umriss
    function fit(el, models, item) {
        const active = !!item && models.ready(), points = active ? models.hull(item) : [];
        el.classList.toggle('as-model', points.length > 2);
        let grip = el.querySelector('.token-grip');
        if (points.length < 3) { grip?.remove(); return; }
        if (!grip) { el.insertAdjacentHTML('afterbegin', '<svg class="token-grip" width="1" height="1"><polygon></polygon></svg>'); grip = el.firstElementChild; }
        el.style.setProperty('--model-bottom', `${(Math.max(...points.map(p => p[1])) + 5).toFixed(1)}px`);
        const text = points.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '), shapeEl = grip.firstElementChild;
        if (shapeEl.getAttribute('points') !== text) shapeEl.setAttribute('points', text);
    }

    return { available, attach: attachVehicleModels, fit };
})();
