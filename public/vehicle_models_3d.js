/*
 * Fahrzeuge als maßstäbliche Körper in der 3D-Ansicht (Versuch, Plan: docs/plan-3d-fahrzeuge.md).
 *
 * VEHICLE_MODELS beschreibt je Fahrzeugtyp die Form aus Quadern, Seitenprofilen und Rädern in Metern: x ab Front nach
 * hinten, y nach rechts ab Fahrzeugmitte, z ab Boden. Länge und Breite werden auf die Maße des Fahrzeugtyps gebracht.
 * attachVehicleModels() zeichnet sie als eigene MapLibre-Ebene in dieselbe Karte wie die Gebäude. Die Zeichen selbst
 * bleiben im DOM: Beschriftung, Antippen und Ziehen laufen weiter über sie, fit() legt dafür eine unsichtbare
 * Greiffläche (.token-grip) genau über den Körper. Eigene Fahrzeugtypen mit eingetragenen Maßen erhalten einen einfachen
 * Körper in der Farbe ihrer Seitenansicht (OWN_MODELS); ohne Maße behalten sie ihr Symbol.
 *
 * Alle übrigen Zeichen stehen als Schilder auf einem Pfosten (chooseSign()), der auf der Koordinate steht. Sie zeigen
 * immer zur Kamera und behalten ihre Bildschirmgröße; Strahlrohre zeigen in ihre Richtung auf der Karte. Was hinter
 * Gebäuden oder Fahrzeugen liegt, scheint halb durch. Brände (FIRES) lodern in der geneigten Karte als Flammen, ihr
 * Rauch zieht mit dem eingestellten Wind. Schläuche liegen als Rohre mit Kupplungen am Boden (hoseMesh()).
 */
const planVehicleModels = (() => {
    const RED = '#AF2B1E', DARK = '#15191F', GLASS = '#24323F', WHITE = '#F4F6F8', GREY = '#C3CAD1', STEEL = '#59636E', BLUE = '#1F6BFF', SIGNAL = '#E8382B', TYRE = '#1B1F26', LIGHT = '#FFF3C4', TARP = '#8A1F16', YELLOW = '#F5C400', ORANGE = '#F57C1F';
    const GLOW = 1; // leuchtet unabhängig vom Lichteinfall

    // ---------------------------------------------------------------- Formen
    function shape(paint = RED) {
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
        // Körper aus Ringen quer zur Fahrtrichtung, je [x, halbe Breite, Mitte z, halbe Höhe]; look(Abschnitt, Höhe von -1 bis 1) liefert die Farbe
        const loft = (rings, look) => {
            const steps = 16, points = rings.map(([x, w, z, h]) => Array.from({ length: steps }, (_, i) => [x, w * Math.cos((i + 0.5) * Math.PI * 2 / steps), z + h * Math.sin((i + 0.5) * Math.PI * 2 / steps)]));
            for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < steps; i++) { const j = (i + 1) % steps, [a, b] = [rings[k], rings[k + 1]]; face([points[k][i], points[k][j], points[k + 1][j], points[k + 1][i]], look(k, Math.sin((i + 1) * Math.PI * 2 / steps)), [(a[0] + b[0]) / 2, 0, (a[2] + b[2]) / 2]); }
        };
        return { data, paint, loft, face, side, box, wheel, both, decal, rect, middle, within: (transform, draw) => { const before = move; move = p => before(transform(p)); draw(); move = before; } };
    }

    // ---------------------------------------------------------------- Bauteile
    // Fahrerhaus eines Lkw mit schräger Scheibe: x0 Front, x1 Rückwand, h Dachhöhe
    function truckCab(s, x1, half, h, doors) {
        const y = half - 0.02, belt = 1.62, lean = 0.42, front = z => 0.03 + Math.max(0, z - belt) / (h - belt) * lean;
        s.side([[0.03, 0.55], [x1, 0.55], [x1, h], [lean + 0.03, h], [0.03, belt]], -y, y, s.paint);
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

    const antenna = (s, x, y, z, height = 1) => s.box(x - 0.015, x + 0.015, y - 0.015, y + 0.015, z, z + height, DARK);
    const roofBox = (s, x0, x1, half, z, color = GREY, height = 0.12) => s.box(x0, x1, -half, half, z, z + height, color);
    // Steckleiter oder Schiebleiter auf dem Dach, neben der Fahrzeugmitte
    const roofLadder = (s, x0, x1, y, z, half = 0.24) => s.within(([a, b, c]) => [a, b + y, c], () => ladder(s, x0, x1, half, z, 0.12));
    const wheels = (s, places, y, r = 0.5, arch = 0) => places.forEach(x => { s.both(y, at => s.wheel(x, at, r, r * 0.6)); if (arch) s.decal(s.rect(x - r - 0.05, x + r + 0.05, r, r * 2 + 0.05), y, DARK, arch); });
    // Wasserzeichen der Löschfahrzeuge: weißer Kreis mit Tropfen, seitlich (y) und auf dem Dach (Höhe roof)
    function drop(s, x, z, r, y, roof = 0) {
        const disc = Array.from({ length: 16 }, (_, i) => [Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]), tear = [[0, 0.72], [0.24, 0.3], [0.4, -0.08], [0.36, -0.36], [0.18, -0.55], [-0.18, -0.55], [-0.36, -0.36], [-0.4, -0.08], [-0.24, 0.3]];
        if (y) { s.decal(disc.map(([a, b]) => [x + a * r, z + b * r]), y, WHITE, 0.022); s.decal(tear.map(([a, b]) => [x + a * r, z + b * r]), y, '#1B7FD4', 0.03); }
        if (roof) { s.face(disc.map(([a, b]) => [x + a * r, b * r, roof + 0.012]), WHITE, [x, 0, 0]); s.face(tear.map(([a, b]) => [x - b * r, a * r, roof + 0.02]), '#1B7FD4', [x, 0, 0]); }
    }
    // Rettungszeichen, auf dem Dach in Höhe roof oder auf beiden Seiten im Abstand y
    const star = (s, cx, cz, size, roof, y = 0) => [0, 60, 120].forEach(angle => {
        const c = Math.cos(angle * Math.PI / 180), n = Math.sin(angle * Math.PI / 180), lift = 0.012 + angle / 30000, points = [[-size, -size * 0.24], [size, -size * 0.24], [size, size * 0.24], [-size, size * 0.24]].map(([a, b]) => [cx + a * n + b * c, cz + a * c - b * n]);
        if (roof) s.face(points.map(([a, b]) => [a, b, roof + lift]), '#1D4EA8', [cx, 0, 0]); else s.decal(points, y, '#1D4EA8', lift);
    });
    // Dachmonitor (Wasserwerfer)
    const monitor = (s, x, z) => { s.box(x - 0.1, x + 0.1, -0.1, 0.1, z, z + 0.32, SIGNAL); s.side([[x + 0.1, z + 0.24], [x + 0.1, z + 0.38], [x - 0.95, z + 0.56], [x - 0.95, z + 0.46]], -0.07, 0.07, SIGNAL); };
    const rearLights = (s, x, y, z0 = 0.8, z1 = 1.15) => s.both(y, at => s.box(x, x + 0.03, at - 0.09, at + 0.09, z0, z1, SIGNAL, GLOW));
    // Gefahrgut: orangefarbene Tafel an beiden Seiten
    const hazardPlate = (s, x0, x1, z0, z1, y) => { s.decal(s.rect(x0 - 0.05, x1 + 0.05, z0 - 0.05, z1 + 0.05), y, DARK, 0.016); const m = (z0 + z1) / 2; for (const [a, b] of [[z0, m - 0.02], [m + 0.02, z1]]) s.decal(s.rect(x0, x1, a, b), y, ORANGE, 0.024); };
    // Plane oder Container mit Spriegeln
    function tarp(s, x0, x1, y, z0, z1, ribs, color = TARP) {
        s.box(x0, x1, -y, y, z0, z1, color);
        for (let i = 1; i <= ribs; i++) { const x = x0 + (x1 - x0) * i / (ribs + 1); s.decal(s.rect(x - 0.025, x + 0.025, z0 + 0.1, z1 - 0.05), y, '#B4402F'); s.box(x - 0.025, x + 0.025, -y + 0.05, y - 0.05, z1, z1 + 0.015, '#B4402F'); }
    }

    // Lkw mit Fahrerhaus und Aufbau. cab: Rückwand des Fahrerhauses, rear: Ende des Aufbaus, top: seine Höhe, axles: Achsen
    function truck(s, { cab, rear, top, axles, doors, y = 1.25, cabHeight = 2.85, body = cab + 0.08, spans = [], tail = true }) {
        s.box(0.5, rear - 0.1, -0.55, 0.55, 0.42, 0.7, DARK);
        truckCab(s, cab, y, cabHeight, doors); stripes(s, 0.06, cab, y - 0.02);
        s.decal(s.rect(axles[0] - 0.53, axles[0] + 0.53, 0.5, 1.02), y - 0.015, DARK, 0.008); wheels(s, [axles[0]], y); wheels(s, axles.slice(1), y, 0.5, top ? 0.018 : 0);
        lightBar(s, 0.75, y - 0.3, cabHeight);
        if (!top) return;
        s.box(body, rear, -y, y, 0.55, top, s.paint); s.box(cab, body, -y + 0.08, y - 0.08, 0.6, Math.min(cabHeight, top) - 0.15, DARK);
        stripes(s, body, rear, y); shutters(s, spans, y, 1.5, top - 0.18);
        if (tail) s.box(rear, rear + 0.02, -0.8, 0.8, 1, top - 0.25, GREY);
        rearLights(s, rear, y - 0.15); s.both(y - 0.05, at => s.box(body + 0.09, rear - 0.07, at - 0.03, at + 0.03, top, top + 0.08, GREY));
        s.both(y - 0.3, at => beacon(s, rear - 0.27, at, top));
    }

    // Transporter mit Haube. end: Ende des Fahrerhauses bzw. des ganzen Kastens, windows: Seitenfenster hinter der Tür
    function van(s, { end, height, y = 1, base = 0.95, roof = 1.85, belt = 1.38, nose = 1.02, low = 0.42, door = roof + 0.5, windows = [], closed = true, stripe = WHITE }) {
        const top = height - 0.02;
        s.side([[0.02, low], [end, low], [end, closed ? height - 0.3 : height], [end - (closed ? 0.12 : 0), height], [roof, height], [base, belt], [0.2, nose + 0.16], [0.02, nose]], -y, y, s.paint);
        // Frontscheibe entlang der Schräge, leicht davor
        const at = (t, out) => { const dx = roof - base, dz = height - belt, l = Math.hypot(dx, dz); return [base + dx * t - dz / l * out, belt + dz * t + dx / l * out]; };
        s.side([at(0.07, -0.01), at(0.07, 0.02), at(0.93, 0.02), at(0.93, -0.01)], -y + 0.1, y - 0.1, GLASS);
        const sill = belt + 0.04, head = top - 0.28, lean = z => base + (roof - base) * (z - belt) / (height - belt);
        s.decal([[lean(sill) + 0.22, sill], [door, sill], [door, head], [lean(head) + 0.18, head]], y, GLASS);
        windows.forEach(([a, b]) => s.decal(s.rect(a, b, sill, head), y, GLASS));
        if (stripe) { s.decal(s.rect(0.06, end, low + 0.5, low + 0.66), y, stripe); s.decal(s.rect(0.06, end, low + 0.04, low + 0.16), y, stripe); }
        s.box(0, 0.05, -y * 0.5, y * 0.5, low + 0.22, nose - 0.12, DARK); s.box(-0.02, 0.06, -y, y, low - 0.06, low + 0.16, stripe || STEEL);
        s.both(y - 0.2, v => s.box(-0.01, 0.1, v - 0.15, v + 0.15, nose - 0.2, nose - 0.04, LIGHT, GLOW));
        s.both(y, v => s.box(base + 0.25, base + 0.35, v, v + Math.sign(v) * 0.18, belt + 0.02, belt + 0.32, DARK));
        s.decal(s.rect(door + 0.07, door + 0.095, low + 0.1, height - 0.2), y, STEEL, 0.02);
        if (closed) { s.both(0.45, v => s.box(end, end + 0.015, v - 0.36, v + 0.36, sill, head, GLASS)); s.box(end, end + 0.02, -0.012, 0.012, low + 0.1, height - 0.35, STEEL); rearLights(s, end, y - 0.09, low + 0.55, low + 0.95); s.box(end - 0.05, end + 0.05, -y, y, low - 0.04, low + 0.1, STEEL); }
        lightBar(s, roof + 0.12, y * 0.72, height);
    }
    // Aufbau hinter einem Transporter-Fahrerhaus
    function vanBody(s, { from, to, top, y = 1, spans = [], low = 0.45 }) {
        s.box(from, to, -y, y, low, top, s.paint); s.decal(s.rect(from, to, 0.92, 1.08), y, WHITE); shutters(s, spans, y, 1.2, top - 0.15);
        s.box(to, to + 0.02, -y + 0.25, y - 0.25, 0.75, top - 0.2, GREY); rearLights(s, to, y - 0.12, 0.7, 1.05); s.both(y - 0.2, at => beacon(s, to - 0.2, at, top));
    }

    // MZF mit Doppelkabine und Plane
    function crewCarrier(s) {
        van(s, { end: 3.1, height: 2.3, belt: 1.32, y: 0.97, door: 2.25, windows: [[2.42, 2.95]], closed: false }); s.box(3.1, 5.9, -0.8, 0.8, 0.5, 0.88, STEEL);
        s.box(3.17, 5.95, -1, 1, 0.88, 1.25, s.paint); s.decal(s.rect(3.17, 5.95, 0.98, 1.12), 1, WHITE); tarp(s, 3.17, 5.95, 1, 1.25, 2.55, 2); wheels(s, [1, 4.7], 1, 0.38); rearLights(s, 5.95, 0.85, 0.92, 1.2);
    }

    // Pkw. body: Karosserie, side: Farbe der Seitenfläche unter den Fenstern, edge: schmaler Streifen darüber
    function car(s, { length, y = 0.95, body = s.paint, side = null, edge = null, height = 1.55 }) {
        const end = length - 0.03, sill = 0.98;
        s.side([[0.02, 0.34], [end, 0.34], [end, 0.9], [end - 0.1, 1.02], [1.35, 1], [0.18, 0.82], [0.02, 0.68]], -y, y, body);
        s.side([[1.15, 0.99], [end - 0.12, 1], [end - 0.62, height], [2.05, height]], -y + 0.12, y - 0.12, body, { 1: GLASS, 3: GLASS });
        const lean = y - 0.12, w = (a, b, c, d) => s.decal([[a, 1.04], [b, 1.04], [c, height - 0.08], [d, height - 0.08]], lean, GLASS, 0.02), third = end - 1.62;
        w(1.42, 2.55, 2.55, 2.08); w(2.65, third + 0.05, third + 0.05, 2.65); w(third + 0.15, end - 0.32, end - 0.68, third + 0.15);
        if (side) s.decal([[0.06, 0.45], [end - 0.02, 0.45], [end - 0.02, 0.8], [0.06, 0.66]], y, side);
        if (edge) s.decal([[0.3, 0.76], [end - 0.02, 0.83], [end - 0.02, 0.9], [0.3, 0.82]], y, edge, 0.018);
        for (const x of [2.6, third + 0.1]) s.decal(s.rect(x, x + 0.02, 0.42, 0.97), y, STEEL, 0.022);
        s.box(0, 0.06, -0.45, 0.45, 0.45, 0.64, DARK); s.both(y - 0.22, at => s.box(-0.01, 0.1, at - 0.16, at + 0.16, 0.58, 0.7, LIGHT, GLOW)); rearLights(s, end, y - 0.14, 0.72, 0.9);
        s.both(y, at => s.box(1.62, 1.72, at - Math.sign(at) * 0.06, at + Math.sign(at) * 0.14, 1, 1.15, DARK));
        s.decal(s.rect(0.55, 1.25, 0.32, 0.7), y, DARK, 0.024); s.decal(s.rect(length - 1.35, length - 0.65, 0.32, 0.7), y, DARK, 0.024); s.both(y + 0.03, at => { s.wheel(0.9, at, 0.33, 0.22); s.wheel(length - 1, at, 0.33, 0.22); });
        lightBar(s, 2.35, y * 0.66, height);
    }

    // Boot im Wasser: Rumpf mit Bordwand und tiefer liegendem Boden. outline: Deckskante einer Seite von vorn nach hinten [[x, halbe Breite, Höhe], …]
    function hull(s, outline, rim = 0.14, floor = 0.3) {
        const ring = (inset, z, low = 1) => { const one = outline.map(([x, w, h], i) => [i ? Math.min(x + inset, outline.at(-1)[0] - inset) : x + inset * 1.6, Math.max(0, w - inset) * low, z ?? h]); return [...one, ...one.map(([x, w, h]) => [x, -w, h]).reverse()]; };
        const top = ring(0, null), inner = ring(rim, null), base = ring(0, 0, 0.78).map(([x, y, z], i) => [i === 0 || i === outline.length * 2 - 1 ? x + 0.45 : x, y, z]), ground = ring(rim, floor), n = top.length, half = [outline.at(-1)[0] / 2, 0, 0.3];
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, mid = top[i].map((v, k) => (v + top[j][k]) / 2), low = base[i].map((v, k) => (v + base[j][k]) / 2), away = mid.map((v, k) => k === 2 ? v : 2 * v - half[k]);
            s.face([top[i], top[j], base[j], base[i]], s.paint, half); s.face([top[i], top[j], inner[j], inner[i]], s.paint, [mid[0], mid[1], -5]); s.face([inner[i], inner[j], ground[j], ground[i]], STEEL, away);
            // Weißer Streifen entlang der Bordwand
            const at = (p, q, t) => p.map((v, k) => (v + (q[k] - v) * t) * (k === 1 ? 1.012 : 1)); if (i !== outline.length - 1) s.face([at(top[i], base[i], 0.22), at(top[j], base[j], 0.22), at(top[j], base[j], 0.4), at(top[i], base[i], 0.4)], WHITE, [low[0], 0, 0]);
        }
        s.face(ground, '#D7DDE3', [half[0], 0, -5]);
    }
    const outboard = (s, x, z) => { s.box(x, x + 0.34, -0.2, 0.2, z, z + 0.52, DARK); s.box(x + 0.1, x + 0.24, -0.07, 0.07, 0, z, STEEL); };
    function console3d(s, x, half, z, height) { s.box(x, x + 0.6, -half, half, z, z + height, '#D7DDE3'); s.side([[x - 0.05, z + height], [x + 0.6, z + height], [x + 0.6, z + height + 0.5], [x + 0.22, z + height + 0.5]], -half, half, GLASS); }
    function rescueBoat(s, length, half) {
        hull(s, [[0, 0.06, 0.92], [length * 0.13, half * 0.5, 0.82], [length * 0.3, half * 0.88, 0.72], [length * 0.45, half, 0.66], [length - 0.35, half * 0.96, 0.62]]);
        console3d(s, length * 0.46, 0.34, 0.3, 0.62); s.box(length * 0.68, length * 0.68 + 0.35, -half * 0.7, half * 0.7, 0.3, 0.55, STEEL);
        s.box(length * 0.62, length * 0.62 + 0.05, -0.025, 0.025, 0.3, 1.95, STEEL); beacon(s, length * 0.62 + 0.025, 0, 1.95); outboard(s, length - 0.4, 0.45);
    }

    // ---------------------------------------------------------------- Fahrzeugtypen
    const LADDER_TOP = 14; // Korbhöhe bei 12 m Nennausladung, nur Darstellung: Mit 23 m Nennrettungshöhe wirkte der Leiterpark zu lang
    const PIVOT = 2.55;    // Drehpunkt des Leiterparks über dem Boden
    const VEHICLE_MODELS = {
        hlf20: { length: 8.5, width: 2.5, height: 3.4, build: s => {
            truck(s, { cab: 2.78, cabHeight: 2.95, doors: [[0.62, 1.32], [1.55, 2.6]], rear: 8.32, top: 3.1, axles: [1.45, 6.05], spans: [[3.75, 5.05], [5.15, 6.45], [6.55, 7.85]] });
            s.box(8.34, 8.5, -0.62, 0.62, 0.75, 1.35, SIGNAL); // Haspel
            roofLadder(s, 2.4, 7.9, -0.55, 3.2, 0.34); roofLadder(s, 2.6, 7.7, -0.55, 3.33, 0.26); roofLadder(s, 3.1, 7.6, 0.62, 3.2, 0.22);
        } },
        hlf10: { length: 7.5, width: 2.5, height: 3.3, build: s => {
            truck(s, { cab: 2.7, doors: [[0.62, 1.32], [1.5, 2.55]], rear: 7.46, top: 3, axles: [1.45, 5.45], spans: [[4.05, 5.6], [5.75, 7.2]] });
            drop(s, 3.4, 2.2, 0.36, 1.25); roofLadder(s, 1.8, 7, -0.55, 3.1, 0.32); roofLadder(s, 2.9, 6.9, 0.6, 3.1, 0.22);
        } },
        mlf: { length: 6.5, width: 2.3, height: 3, build: s => {
            truck(s, { y: 1.15, cab: 2.65, cabHeight: 2.6, doors: [[0.62, 1.3], [1.45, 2.5]], rear: 6.46, top: 2.75, axles: [1.4, 4.85], spans: [[3.65, 6.1]] });
            drop(s, 3.2, 2.05, 0.32, 1.15); roofLadder(s, 1.6, 6, 0.5, 2.85, 0.24); roofLadder(s, 1.6, 6, 0.5, 2.98, 0.2);
        } },
        tlf: { length: 8, width: 2.5, height: 3.1, build: s => {
            truck(s, { cab: 2.15, doors: [[0.62, 1.95]], rear: 7.96, top: 2.95, axles: [1.45, 5.95], spans: [[2.5, 3.6], [6.6, 7.65]] });
            roofBox(s, 3.3, 6.8, 0.75, 2.95, TARP, 0.08); s.decal(s.rect(3.85, 6.35, 1.55, 2.7), 1.25, TARP); drop(s, 5.1, 2.12, 0.5, 1.25); drop(s, 6.1, 0, 0.42, 0, 3.03); monitor(s, 5.05, 3.03);
        } },
        tlf1625: { length: 7.5, width: 2.5, height: 3.3, build: s => {
            truck(s, { cab: 2.7, doors: [[0.62, 1.32], [1.5, 2.55]], rear: 7.46, top: 3, axles: [1.45, 5.45], spans: [[3, 4.25], [5.9, 7.1]] });
            drop(s, 5.07, 2.15, 0.46, 1.25); roofLadder(s, 2.3, 6.9, -0.7, 3.1, 0.24); monitor(s, 5.1, 3); roofBox(s, 5.9, 7, 0.4, 3, GREY, 0.1);
        } },
        tlf818: { length: 6, width: 2.3, height: 2.7, build: s => {
            const y = 1.15; s.box(0.4, 5.8, -0.5, 0.5, 0.55, 0.85, DARK);
            van(s, { end: 2.3, height: 2.6, y: y - 0.03, base: 1, roof: 1.32, belt: 1.65, nose: 1.4, low: 0.72, door: 2.1, closed: false });
            s.box(2.38, 5.9, -y, y, 0.8, 2.45, s.paint); s.box(2.3, 2.38, -y + 0.1, y - 0.1, 0.85, 2.2, DARK); s.decal(s.rect(2.38, 5.9, 1.22, 1.38), y, WHITE);
            shutters(s, [[2.55, 3.5], [4.9, 5.7]], y, 1.5, 2.32); drop(s, 4.2, 1.9, 0.38, y); drop(s, 5.2, 0, 0.38, 0, 2.45); monitor(s, 4.3, 2.45); wheels(s, [1.05, 4.45], y, 0.6, 0.02);
            s.box(5.9, 5.92, -0.7, 0.7, 1.05, 2.25, GREY); rearLights(s, 5.9, 1, 0.95, 1.25); s.both(0.9, at => beacon(s, 5.65, at, 2.45));
        } },
        rw: { length: 8.5, width: 2.5, height: 3.2, build: s => {
            truck(s, { cab: 2.2, doors: [[0.62, 2]], body: 2.75, rear: 8.46, top: 3.05, axles: [1.45, 6.15], spans: [[2.95, 4.2], [4.3, 5.55], [5.65, 6.9], [7, 8.25]] });
            s.box(-0.1, 0.06, -0.35, 0.35, 0.5, 0.85, YELLOW); // Seilwinde
            s.box(2.25, 2.7, -1.1, 1.1, 0.5, 0.75, STEEL); s.box(2.4, 2.55, -0.08, 0.08, 0.75, 3.1, GREY); s.box(2.3, 2.65, -0.75, 0.75, 3.1, 3.32, YELLOW); // Lichtmast
            roofLadder(s, 3.6, 7.6, -0.6, 3.15, 0.24); s.box(3.2, 8, 0.25, 0.95, 3.05, 3.27, STEEL);
        } },
        gwg: { length: 8.5, width: 2.5, height: 3.1, build: s => {
            truck(s, { cab: 2.2, doors: [[0.62, 2]], rear: 8.28, top: 3.05, axles: [1.45, 5.95], spans: [[2.55, 3.75], [6.05, 7.25]], tail: false });
            hazardPlate(s, 4.05, 5.75, 1.75, 2.8, 1.25); s.box(8.3, 8.42, -1.15, 1.15, 0.6, 2.4, GREY); // Ladebordwand
            for (const x of [4.55, 5.4]) s.box(x - 0.4, x + 0.4, -0.6, 0.6, 3.05, 3.09, ORANGE);
        } },
        elw2: { length: 10, width: 2.5, height: 3.3, build: s => {
            truck(s, { cab: 2.4, doors: [[0.62, 2.15]], rear: 9.96, top: 3.15, axles: [1.45, 7.05] });
            s.decal(s.rect(2.95, 3.95, 0.62, 2.85), 1.25, STEEL, 0.014); s.decal(s.rect(3, 3.9, 0.67, 2.8), 1.25, TARP, 0.02); s.decal(s.rect(3.15, 3.75, 1.75, 2.6), 1.25, GLASS, 0.028);
            for (const x of [4.5, 6.85]) s.decal(s.rect(x, x + 2, 1.7, 2.65), 1.25, GLASS, 0.015);
            s.within(([x, y, z]) => [x, y + 1.32, z], () => s.box(4.2, 9.2, -0.07, 0.07, 2.92, 3.06, GREY)); // Markise
            roofBox(s, 5, 6.3, 0.65, 3.15, GREY, 0.2); antenna(s, 7.6, -0.7, 3.15, 1.2); antenna(s, 8.5, 0.7, 3.15, 1.5);
        } },
        wlf: { length: 9, width: 2.5, height: 3, build: s => {
            truck(s, { cab: 2.2, doors: [[0.62, 2]], rear: 9, axles: [1.45, 6.35, 7.6] });
            s.box(2.2, 8.9, -0.95, 0.95, 0.72, 0.95, STEEL); s.box(2.55, 2.75, -0.18, 0.18, 0.95, 2.85, YELLOW); s.box(2.7, 3.1, -0.12, 0.12, 2.6, 2.8, YELLOW); // Hakengerät
            tarp(s, 3.05, 8.95, 1.25, 1.02, 2.95, 6); rearLights(s, 8.92, 0.8, 0.72, 0.95);
        } },
        mzf3: { length: 7.5, width: 2.5, height: 3.1, build: s => {
            truck(s, { cab: 2.7, doors: [[0.62, 1.32], [1.5, 2.55]], rear: 7.3, axles: [1.45, 5.35] });
            s.box(2.78, 7.25, -1.1, 1.1, 0.75, 1.05, STEEL); s.box(2.78, 7.28, -1.25, 1.25, 1.05, 1.45, s.paint); s.decal(s.rect(2.78, 7.28, 1.17, 1.33), 1.25, WHITE); tarp(s, 2.78, 7.28, 1.25, 1.45, 3.05, 4);
            s.box(7.32, 7.45, -1.15, 1.15, 0.6, 2.4, GREY); rearLights(s, 7.28, 0.95, 0.75, 1);
        } },
        elw1: { length: 6, width: 2, height: 2.6, build: s => {
            van(s, { end: 5.95, height: 2.55, door: 2.4, windows: [[2.65, 3.75]] }); wheels(s, [1, 4.6], 1, 0.37, 0.02);
            s.decal(s.rect(4, 5.6, 1.4, 2.2), 1, YELLOW, 0.014); s.decal(s.rect(4.04, 5.56, 1.44, 2.16), 1, TARP, 0.022);
            roofBox(s, 3.4, 4.4, 0.5, 2.55); s.within(([x, y, z]) => [x, y + 0.98, z], () => s.box(2.9, 5.6, -0.05, 0.05, 2.45, 2.57, GREY)); antenna(s, 4.8, -0.5, 2.55, 0.8); antenna(s, 5.35, 0.5, 2.55, 1.05);
        } },
        mefg: { length: 6, width: 2, height: 2.6, build: s => {
            van(s, { end: 5.95, height: 2.55, door: 2.4, windows: [[2.65, 3.5]] }); wheels(s, [1, 4.6], 1, 0.37, 0.02);
            hazardPlate(s, 3.95, 5.25, 1.42, 2.18, 1); for (const x of [3.6, 4.45]) s.box(x - 0.4, x + 0.4, -0.45, 0.45, 2.55, 2.59, ORANGE); antenna(s, 5.4, 0.5, 2.55, 1);
        } },
        mtw: { length: 5.5, width: 2, height: 2.3, build: s => {
            van(s, { end: 5.45, height: 2.2, belt: 1.25, door: 2.35, windows: [[2.6, 3.75], [3.9, 5.1]] }); wheels(s, [1, 4.3], 1, 0.36, 0.02);
        } },
        tsf: { length: 5.8, width: 2, height: 2.7, build: s => {
            van(s, { end: 3.4, height: 2.3, belt: 1.32, y: 0.97, door: 2.3, windows: [[2.5, 3.2]], closed: false }); vanBody(s, { from: 3.45, to: 5.76, top: 2.35, spans: [[3.65, 5.5]] });
            wheels(s, [1, 4.4], 1, 0.37, 0.02); roofLadder(s, 1.9, 5.8, 0, 2.55, 0.26); roofLadder(s, 1.9, 5.8, 0, 2.68, 0.22);
        } },
        tsfw: { length: 6.3, width: 2.2, height: 2.9, build: s => {
            van(s, { end: 3.35, height: 2.35, belt: 1.32, y: 1.05, door: 2.3, windows: [[2.5, 3.2]], closed: false }); vanBody(s, { from: 3.42, to: 6.26, top: 2.6, y: 1.1, spans: [[4.3, 6]] });
            drop(s, 3.86, 1.8, 0.3, 1.1); wheels(s, [1, 4.85], 1.1, 0.38, 0.02); roofLadder(s, 1.7, 5.9, 0, 2.7, 0.26); roofLadder(s, 1.7, 5.9, 0, 2.83, 0.22);
        } },
        vrw: { length: 5.9, width: 2, height: 2.4, build: s => {
            s.box(-0.12, 0.03, -0.3, 0.3, 0.45, 0.75, YELLOW); // Seilwinde
            van(s, { end: 2.62, height: 2.25, belt: 1.3, y: 0.97, door: 2.45, closed: false }); vanBody(s, { from: 2.7, to: 5.86, top: 2.35, spans: [[2.9, 4.15], [4.3, 5.6]] });
            wheels(s, [1, 4.4], 1, 0.38, 0.02); s.box(3.95, 4.35, -0.7, 0.7, 2.35, 2.55, YELLOW);
        } },
        mzf1: { length: 6, width: 2, height: 2.6, build: s => crewCarrier(s) },
        mzf2: { length: 6, width: 2, height: 2.6, build: s => crewCarrier(s) },
        kdow: { length: 4.8, width: 1.9, height: 1.7, build: s => { car(s, { length: 4.8, side: WHITE }); antenna(s, 3.6, 0.3, 1.55, 0.6); } },
        nef: { length: 5, width: 1.9, height: 1.8, build: s => { car(s, { length: 5, body: WHITE, side: SIGNAL, edge: YELLOW, height: 1.62 }); star(s, 3.45, 0, 0.42, 1.62); } },
        polizei: { length: 4.8, width: 1.9, height: 1.7, build: s => { car(s, { length: 4.8, body: '#D3D9DE', side: '#1D4EA8', edge: YELLOW }); s.side([[0.3, 0.84], [1.12, 0.968], [1.12, 0.98], [0.3, 0.855]], -0.7, 0.7, '#1D4EA8'); } },
        rtb1: { length: 4.5, width: 1.8, height: 1.4, build: s => rescueBoat(s, 4.5, 0.9) },
        rtb2: { length: 5.2, width: 2, height: 1.4, build: s => rescueBoat(s, 5.2, 1) },
        mzb: { length: 7, width: 2.5, height: 2, build: s => {
            hull(s, [[0.1, 1.1, 0.95], [0.9, 1.25, 0.85], [6.65, 1.25, 0.8]]);
            s.side([[0, 0.98], [0.12, 0.98], [0.62, 0.05], [0.5, 0.05]], -1, 1, GREY); // Bugklappe
            console3d(s, 3, 0.6, 0.3, 1.05); beacon(s, 3.42, 0, 1.85); s.both(0.85, at => s.box(5, 5.06, at - 0.03, at + 0.03, 0.3, 1.7, STEEL)); s.box(5, 5.06, -0.88, 0.88, 1.64, 1.7, STEEL); outboard(s, 6.62, 0.6);
        } },
        // Rumpflänge und -breite; der Rotor (10,2 m) ragt darüber hinaus. Eingetragene Maße vergrößern gleichmäßig nach der Länge.
        rth: { length: 10.2, width: 1.9, height: 3, uniform: true, build: s => {
            const gold = '#FFC900';
            s.loft([[0, 0.05, 1.05, 0.05], [0.25, 0.45, 1.15, 0.42], [0.9, 0.8, 1.35, 0.72], [1.7, 0.95, 1.5, 0.9], [2.9, 0.95, 1.55, 0.95], [4, 0.85, 1.62, 0.85], [4.9, 0.42, 1.85, 0.5], [5.6, 0.24, 1.95, 0.27], [8.9, 0.14, 2.05, 0.17], [9.1, 0.02, 2.05, 0.05]], (k, up) => k < 3 && up > 0.05 && up < 0.98 ? GLASS : gold);
            for (const [a, b] of [[1.85, 2.65], [2.8, 3.6]]) s.decal(s.rect(a, b, 1.6, 2.1), 0.92, GLASS, 0.03);
            s.side([[1.8, 2.4], [4.4, 2.3], [3.9, 2.75], [2.2, 2.75]], -0.42, 0.42, '#D9A800'); s.box(2.72, 2.88, -0.08, 0.08, 2.75, 3.1, STEEL); s.box(2.6, 3, -0.2, 0.2, 3.1, 3.2, STEEL);
            for (let i = 0; i < 4; i++) { const turn = (i * 90 + 45) * Math.PI / 180, c = Math.cos(turn), n = Math.sin(turn); s.within(([x, y, z]) => [2.8 + x * c - y * n, x * n + y * c, z], () => s.box(0.2, 5.1, -0.13, 0.13, 3.13, 3.17, DARK)); }
            // Leitwerk mit ummanteltem Heckrotor
            s.side([[8.75, 1.6], [9.75, 1.45], [10.15, 3], [9.55, 3]], -0.07, 0.07, gold); s.decal(Array.from({ length: 14 }, (_, i) => [9.42 + 0.36 * Math.cos(i * Math.PI / 7), 2.05 + 0.36 * Math.sin(i * Math.PI / 7)]), 0.07, DARK); s.box(8.2, 8.6, -1.1, 1.1, 2.02, 2.08, gold); s.both(1.1, at => s.box(8.1, 8.75, at - 0.03, at + 0.03, 1.8, 2.3, gold));
            s.both(0.95, at => { s.box(0.9, 4.2, at - 0.05, at + 0.05, 0.05, 0.14, DARK); for (const x of [1.6, 3.3]) s.box(x, x + 0.08, Math.min(at, at * 0.55), Math.max(at, at * 0.55), 0.1, 0.18, DARK); });
            for (const x of [1.6, 3.3]) s.both(0.55, at => s.box(x, x + 0.08, at - 0.04, at + 0.04, 0.1, 0.85, DARK)); beacon(s, 4.3, 0, 2.3);
        } },
        dlk: { length: 10, width: 2.5, height: 3.1, build: s => {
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
        rtw: { length: 6.5, width: 2.2, height: 2.9, build: s => {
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
            star(s, 5.6, 1.95, 0.42, 0, y); star(s, 4.4, 0, 0.62, 2.8);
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

    // Eigene Fahrzeugtypen: Pkw, Transporter oder Lkw, je nach Länge
    const OWN_MODELS = {
        'eigen-pkw': { length: 4.8, width: 1.9, height: 1.7, build: s => car(s, { length: 4.8 }) },
        'eigen-transporter': { length: 6, width: 2, height: 2.6, build: s => { van(s, { end: 5.95, height: 2.5, door: 2.4 }); wheels(s, [1, 4.6], 1, 0.37, 0.02); } },
        'eigen-lkw': { length: 8.5, width: 2.5, height: 3.1, build: s => truck(s, { cab: 2.3, doors: [[0.62, 2.1]], rear: 8.46, top: 3, axles: [1.45, 6.1] }) }
    };
    const modelOf = type => VEHICLE_MODELS[type] || OWN_MODELS[type];
    // Modell und Maße eines Fahrzeugtyps oder null; Boote und Hubschrauber ohne eingetragene Maße erhalten die des Modells
    function choose(symbol) {
        if (symbol?.category !== 'vehicles') return null;
        const size = validDimensions(symbol.dimensions);
        if (Object.hasOwn(VEHICLE_MODELS, symbol.id)) {
            const model = VEHICLE_MODELS[symbol.id];
            return { type: symbol.id, color: null, dimensions: !size ? { length: model.length, width: model.width, support: null } : model.uniform ? { ...size, width: model.width * size.length / model.length } : size };
        }
        return size && { type: size.length < 5.2 ? 'eigen-pkw' : size.length <= 7 ? 'eigen-transporter' : 'eigen-lkw', color: vehicleColor(symbol).toUpperCase(), dimensions: size };
    }

    // ---------------------------------------------------------------- Schilder
    const POST = 34;                 // Länge des Pfostens in Bildpunkten; die Beschriftung hängt als Tafel daran
    const SIGN_IMAGE = 256;          // Kantenlänge des Schildbilds (Zweierpotenz für die Verkleinerungsstufen)
    const FIRES = { brand_klein: { tongues: 1, smoke: 0.55 }, vollbrand: { tongues: 3, smoke: 1 } }; // Flammen ohne Pfosten: Zahl der Zungen, Stärke des Rauchs
    const FLAME = [[-0.42, 0], [-0.44, -0.3], [-0.26, -0.72], [0, -1], [0.26, -0.72], [0.44, -0.3], [0.42, 0]]; // Greiffläche der Flammen
    const POINTING = new Set(['crohr', 'drohr', 'brohr', 'schaum']);         // Pfeil zeigt auf der Karte in Strahlrichtung
    const FLAGPOLE = { befehlsstelle: 0.2, abschnittsleitung: 0.2 };         // Stelle des Fahnenmasts im Symbol, sonst die Mitte
    const signs = new Map();

    // Äußere Ecken einer Punktmenge im Uhrzeigersinn
    function convexHull(points) {
        const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
        const chain = list => list.reduce((out, p) => { while (out.length > 1 && (out.at(-1)[0] - out.at(-2)[0]) * (p[1] - out.at(-2)[1]) - (out.at(-1)[1] - out.at(-2)[1]) * (p[0] - out.at(-2)[0]) <= 0) out.pop(); out.push(p); return out; }, []).slice(0, -1);
        return [...chain(sorted), ...chain([...sorted].reverse())];
    }

    // Schild zu einem Zeichen oder null, solange sein Bild noch geladen wird; ready() meldet, dass es da ist
    function chooseSign(symbol, ready) {
        if (!symbol || symbol.category === 'vehicles') return null;
        const url = runtimeSymbolGraphicUrl(symbol), key = url || symbol.svg; if (!key) return null;
        if (!signs.has(key)) {
            const sign = { image: null, hull: [], size: tokenSymbolSize(symbol) }, picture = new Image(); signs.set(key, sign);
            picture.onload = () => {
                try {
                    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d', { willReadFrequently: true }), n = canvas.width = canvas.height = SIGN_IMAGE;
                    // Das Symbol füllt seinen Rahmen wie im Zeichen: Seitenverhältnis bleibt, mittig
                    const { width, height } = sign.size, wide = picture.naturalWidth || width, high = picture.naturalHeight || height, fit = Math.min(width / wide, height / high), w = wide * fit / width * n, h = high * fit / height * n;
                    ctx.drawImage(picture, (n - w) / 2, (n - h) / 2, w, h);
                    const { data } = ctx.getImageData(0, 0, n, n), edge = [];
                    for (let y = 0; y < n; y += 3) { let first = -1, last = -1; for (let x = 0; x < n; x++) if (data[(y * n + x) * 4 + 3] > 60) { if (first < 0) first = x; last = x; } if (first >= 0) edge.push([first / n - 0.5, y / n - 0.5], [(last + 1) / n - 0.5, y / n - 0.5]); }
                    if (edge.length < 3) return; // leeres Bild: Das Zeichen bleibt, wie es ist
                    sign.hull = convexHull(edge); sign.image = canvas; ready();
                } catch (error) { console.warn('[3D] Schild nicht verfügbar:', error.message); }
            };
            const { width, height } = sign.size, box = /viewBox="[\d.\s-]*?([\d.]+)\s+([\d.]+)"/.exec(key);
            picture.src = url || `data:image/svg+xml;charset=utf-8,${encodeURIComponent(symbol.svg.replace(/<svg\b[^>]*>/, tag => tag.replace(/\s(xmlns|width|height)=("[^"]*"|'[^']*')/g, '')).replace(/<svg\b/, `<svg xmlns="http://www.w3.org/2000/svg" width="${(box?.[1] || width) * 4}" height="${(box?.[2] || height) * 4}"`))}`;
        }
        const sign = signs.get(key);
        return sign.image && { sign, post: Object.hasOwn(FIRES, symbol.id) ? 0 : POST, fire: Object.hasOwn(FIRES, symbol.id) ? FIRES[symbol.id] : null, pole: FLAGPOLE[symbol.id] ?? 0.5, pointing: POINTING.has(symbol.id) };
    }

    // ---------------------------------------------------------------- Schläuche
    // Durchmesser in Bildpunkten, damit die Leitung auch von weitem zu sehen ist; nie dünner als 16 cm
    const HOSE_WIDTH = { hose_b: 5.5, hose_c: 4.2, hose: 3.6 }, HOSE_MIN = 0.16, HOSE_FLAT = 0.7;
    const HOSE_STRIDE = 44;
    const metersPerPixel = map => 40075016.7 * Math.cos(map.getCenter().lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
    const hoseRadius = (map, item) => Math.max(HOSE_MIN, HOSE_WIDTH[item.type] * metersPerPixel(map)) / 2;

    // Leitung als Rohr in Metern ab ihrem ersten Punkt (x Osten, y Norden). Je Ecke: Punkt auf dem Verlauf, Abstand dazu als
    // Vielfaches des Halbmessers (den Halbmesser setzt der Shader), Normale und Farbe. Reihenfolge: Schatten, Mantel, Kupplungen.
    function hoseMesh(item) {
        const source = drawingGeoPoints(item), first = source[0], degree = 6371000 * Math.PI / 180, shrink = Math.cos(first.lat * Math.PI / 180), data = [];
        const meters = p => [(p.lng - first.lng) * degree * shrink, (p.lat - first.lat) * degree], points = source.map(meters).filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 0.02);
        if (points.length < 2) return null;
        const rgb = color => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255), unit = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
        const corner = (at, offset, normal, color) => data.push(...at, ...offset, ...normal, ...color), quad = (a, b, c, d) => [a, b, c, a, c, d].forEach(p => corner(...p));
        // Quer zum Verlauf, an Knicken auf der Winkelhalbierenden und dort entsprechend länger
        const across = points.map((p, i) => { const before = unit(points[Math.max(0, i - 1)], points[Math.max(1, i)]), after = unit(points[Math.min(points.length - 2, i)], points[Math.min(points.length - 1, i + 1)]), n = [-(before[1] + after[1]), before[0] + after[0]], l = Math.hypot(...n); if (l < 0.3) return [-after[1], after[0]]; const long = Math.min(1.6, 2 / l); return [n[0] / l * long, n[1] / l * long]; });
        const steps = 8, color = rgb(/^#[0-9a-f]{6}$/i.test(item.color) ? item.color : '#EF4444'), turns = Array.from({ length: steps }, (_, i) => [Math.cos((i + 0.5) * Math.PI * 2 / steps), Math.sin((i + 0.5) * Math.PI * 2 / steps)]);
        const ring = (at, side, [c, n], size, ahead, along, paint) => [at, [side[0] * c * size + along[0] * ahead, side[1] * c * size + along[1] * ahead, HOSE_FLAT * (1 + n * size)], [side[0] * c, side[1] * c, n], paint];
        for (let i = 1; i < points.length; i++) { const edge = (j, s) => [points[j], [across[j][0] * s * 1.7, across[j][1] * s * 1.7, 0.02], [0, 0, 1], [0, 0, 0]]; quad(edge(i - 1, -1), edge(i, -1), edge(i, 1), edge(i - 1, 1)); }
        const shadow = data.length / 11;
        for (let i = 1; i < points.length; i++) turns.forEach((turn, k) => { const next = turns[(k + 1) % steps]; quad(ring(points[i - 1], across[i - 1], turn, 1, 0, [0, 0], color), ring(points[i], across[i], turn, 1, 0, [0, 0], color), ring(points[i], across[i], next, 1, 0, [0, 0], color), ring(points[i - 1], across[i - 1], next, 1, 0, [0, 0], color)); });
        const body = data.length / 11;
        for (const coupling of hoseMeasure(item)?.couplings || []) {
            const at = meters(coupling), along = unit(meters(coupling.from), meters(coupling.to)), side = [-along[1], along[0]];
            // Einband, die beiden Kupplungshälften und ihre Trennfuge: von, bis, Halbmesser, Farbe
            for (const [from, to, size, paint] of [[-3.4, 3.4, 1.14, '#94A3B8'], [-1.9, -0.25, 1.6, '#E2E8F0'], [-0.25, 0.25, 1.4, '#334155'], [0.25, 1.9, 1.6, '#E2E8F0']]) {
                const tone = rgb(paint);
                turns.forEach((turn, k) => { const next = turns[(k + 1) % steps]; quad(ring(at, side, turn, size, from, along, tone), ring(at, side, turn, size, to, along, tone), ring(at, side, next, size, to, along, tone), ring(at, side, next, size, from, along, tone)); });
                for (const end of [from, to]) { const cap = turns.map(turn => { const p = ring(at, side, turn, size, end, along, tone); p[2] = [along[0] * Math.sign(end), along[1] * Math.sign(end), 0]; return p; }); for (let k = 1; k < steps - 1; k++) [cap[0], cap[k], cap[k + 1]].forEach(p => corner(...p)); }
            }
        }
        return { data, first, shadow, body, total: data.length / 11 };
    }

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
    // Schilder werden in Bildpunkten gezeichnet und stehen ganz in der Tiefe ihres Fußpunkts, damit sie keine Hauswand schneiden
    const SIGN_VERTEX = 'attribute vec2 corner; uniform vec4 foot; uniform vec2 screen; uniform vec2 offset; uniform vec2 along; uniform vec2 down; varying vec2 at; void main() { at = corner + 0.5; vec2 p = offset + corner.x * along + corner.y * down; gl_Position = vec4(foot.xy + vec2(p.x, -p.y) * 2.0 / screen * foot.w, foot.zw); }';
    const SIGN_FRAGMENT = 'precision mediump float; varying vec2 at; uniform sampler2D image; uniform vec4 paint; uniform float opacity; uniform float round_shape; void main() { if (paint.a == 0.0) gl_FragColor = texture2D(image, at) * opacity; else { float a = round_shape > 1.5 ? texture2D(image, at).a : round_shape > 0.5 ? smoothstep(0.5, 0.3, length(at - 0.5)) : 1.0; gl_FragColor = vec4(paint.rgb, 1.0) * paint.a * a * opacity; } }';

    const HOSE_VERTEX = 'attribute vec2 position; attribute vec3 offset; attribute vec3 normal; attribute vec3 paint; uniform mat4 matrix; uniform float radius; varying vec3 color; void main() { gl_Position = matrix * vec4(vec3(position, 0.0) + offset * radius, 1.0); color = paint * (0.62 + 0.3 * max(0.0, dot(normalize(normal), normalize(vec3(-0.45, -0.6, 0.75)))) + 0.2 * max(0.0, normal.z)); }';
    const HOSE_FRAGMENT = 'precision mediump float; varying vec3 color; uniform float opacity; void main() { gl_FragColor = vec4(color, 1.0) * opacity; }';
    // Flammen und Rauch als bewegtes Rauschen auf einer Fläche zur Kamera; at läuft quer von -1 bis 1 und vom Boden 0 nach oben
    const FIRE_FRAGMENT = `precision highp float;
        varying vec2 at; uniform float time; uniform float seed; uniform float tongues; uniform float smoke; uniform vec2 drift; uniform float opacity;
        float hash(vec2 p) { p = fract(p * vec2(0.3183, 0.3679) + 0.1); p += dot(p, p.yx + 19.19); return fract(p.x * p.y * 95.43); }
        float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
        float tongue(vec2 p, float x, float high, float wide, float n) {
            float y = p.y / (high * (0.88 + 0.16 * noise(vec2(time * 1.7, n * 7.0 + seed))));
            if (y < 0.0 || y > 1.0) return -1.0;
            float sway = (noise(vec2(p.y * 3.0 - time * 2.2, n * 5.0 + seed)) - 0.5) * 0.55 * y;
            return wide * pow(1.0 - y, 0.8) * sqrt(min(1.0, y * 5.0 + 0.35)) - abs(p.x - x - sway);
        }
        void main() {
            vec2 p = vec2((at.x - 0.5) * 2.0, 1.0 - at.y);
            if (smoke > 0.0) {
                float clear = 1.0;
                for (int i = 0; i < 9; i++) {
                    float n = float(i), age = fract(n / 9.0 + time * 0.09), side = noise(vec2(n * 3.7 + seed, floor(n / 9.0 + time * 0.09))) - 0.5;
                    vec2 middle = vec2(side * 0.14 * (1.0 + age), 0.06) + vec2(drift.x, 0.66 + drift.y) * age;
                    float radius = 0.07 + 0.17 * age, d = length(p - middle) + (noise(p * 9.0 + n * 4.0 + time * 0.3) - 0.5) * 0.09;
                    clear *= 1.0 - 0.5 * smoke * smoothstep(radius, radius * 0.35, d) * smoothstep(0.0, 0.12, age) * (1.0 - age);
                }
                gl_FragColor = vec4(vec3(0.2, 0.21, 0.23), 1.0) * (1.0 - clear) * opacity; return;
            }
            float d = tongue(p, 0.0, 1.0, tongues > 1.5 ? 0.42 : 0.5, 1.0);
            if (tongues > 1.5) d = max(d, max(tongue(p, -0.45, 0.66, 0.34, 2.0), tongue(p, 0.45, 0.76, 0.34, 3.0)));
            d += (noise(vec2(p.x * 5.0, p.y * 5.0 - time * 3.0) + seed) - 0.5) * 0.16 * p.y;
            vec3 color = mix(vec3(0.86, 0.13, 0.08), vec3(0.98, 0.42, 0.06), smoothstep(0.05, 0.13, d));
            color = mix(color, vec3(1.0, 0.76, 0.12), smoothstep(0.17, 0.25, d)); color = mix(color, vec3(1.0, 0.95, 0.68), smoothstep(0.3, 0.38, d));
            gl_FragColor = vec4(color, 1.0) * smoothstep(0.0, 0.035, d) * opacity;
        }`;
    const FRAME = 80;                // Millisekunden zwischen zwei Bildern der Flammen
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');

    function multiply(a, b) { const out = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return out; }

    /*
     * Hängt die Fahrzeugkörper in eine 3D-Karte ein. items() liefert die zu zeichnenden Fahrzeuge:
     * { lng, lat, rotation, type, color, dimensions (alle drei aus choose()), ladder (Winkel oder null), covered (verdecktes Zeichen der Übungsleitung),
     *   enlarge (1 = maßstäblich, darüber vergrößert wie ein Symbol) } oder als Schild
     * { lng, lat, rotation, scale, covered, enlarge, sign, post, pole, pointing (alle vier aus chooseSign()) }, bei Bränden dazu
     * fire (aus FIRES), grow (Vergrößerung beim Heranzoomen) und wind { angle (Herkunft in Grad), speed (km/h) }
     * hoses() liefert die Schlauchleitungen (Zeichnungen).
     */
    function attachVehicleModels(map, items, hoses = () => []) {
        let gl = null, program = null, shadow = null, quad = null, board = null, corners = null, meshes = new Map(), images = new Map(), view = null, broken = false, hoseProgram = null, fireProgram = null, hoseMeshes = new Map();
        // Die Flammen brauchen laufend neue Kartenbilder. quiet kennzeichnet solche, an denen sich sonst nichts geändert hat:
        // Dann bleibt alles über der Karte unberührt (Rechenzeit, und Safari verwirft sonst ein gerade laufendes Antippen).
        // Was MapLibre am Ende eines Bildes selbst nachfordert (Einblenden der Kartenschrift), zählt nicht als Änderung.
        let quiet = false, wanted = true, internal = false, timer = null; const repaint = map.triggerRepaint.bind(map);
        map.triggerRepaint = () => { if (!internal) wanted = true; return repaint(); };
        map.on('render', () => { internal = true; queueMicrotask(() => { internal = false; }); });
        const seen = () => { const box = map.getContainer(), r = box.getBoundingClientRect(); return !document.hidden && r.width > 0 && box.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); };
        const animate = () => { if (timer || still?.matches) return; timer = setTimeout(function next() { if (seen()) { timer = null; repaint(); } else timer = map.getContainer().isConnected ? setTimeout(next, 500) : null; }, FRAME); };
        const compile = (vertex, fragment, names) => {
            const made = gl.createProgram();
            for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); gl.attachShader(made, shader); }
            names.forEach((name, i) => gl.bindAttribLocation(made, i, name)); gl.linkProgram(made);
            if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(made) || 'Shader');
            return { program: made, at: new Proxy({}, { get: (cache, name) => name in cache ? cache[name] : cache[name] = gl.getUniformLocation(made, name) }) };
        };
        const upload = data => { const buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW); return { buffer, count: data.length / 10 }; };
        const mesh = (key, make) => { if (!meshes.has(key)) meshes.set(key, upload(make())); return meshes.get(key); };
        const bodyMesh = ({ type, color }) => mesh(`${type}${color || ''}`, () => { const s = shape(color || RED); modelOf(type).build(s); return s.data; });

        // Kartenmatrix für ein Fahrzeug: Modellkoordinaten (Meter, x nach vorn ab Mitte, y nach rechts, z nach oben) → Bild
        function placed(matrix, item) {
            const at = maplibregl.MercatorCoordinate.fromLngLat([item.lng, item.lat]), m = at.meterInMercatorCoordinateUnits() * item.enlarge, turn = (Number(item.rotation) || 0) * Math.PI / 180, c = Math.cos(turn), n = Math.sin(turn);
            // Bei 0° zeigt die Front nach Westen; in Mercator wächst y nach Süden
            return multiply(matrix, [-c * m, -n * m, 0, 0, n * m, -c * m, 0, 0, 0, 0, m, 0, at.x, at.y, 0, 1]);
        }
        const parts = item => {
            const model = modelOf(item.type), sx = item.dimensions.length / model.length, sy = item.dimensions.width / model.width, half = item.dimensions.length / 2;
            // Modell zählt x ab Front nach hinten
            const list = [{ mesh: bodyMesh(item), local: [-sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, half, 0, 0, 1] }];
            if (item.type === 'dlk') {
                const out = item.ladder !== null, reach = out && item.dimensions.support ? Number(ladderReach(item.dimensions).toFixed(2)) : null, angle = (reach === null ? 0 : item.ladder) * Math.PI / 180, c = Math.cos(angle), n = Math.sin(angle);
                const stretch = reach === null ? [sx, sy] : [1, 1];
                list.push({ mesh: mesh(`dlk-${reach}`, () => ladderPark(reach)), local: [c * stretch[0], n * stretch[0], 0, 0, -n * stretch[1], c * stretch[1], 0, 0, 0, 0, 1, 0, half - LADDER_AREAS.turntable * item.dimensions.length, 0, 0, 1] });
            }
            return list;
        };
        const bind = ({ buffer }) => { gl.bindBuffer(gl.ARRAY_BUFFER, buffer); [[0, 3, 0], [1, 3, 12], [2, 4, 24]].forEach(([i, size, offset]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE, offset); }); };

        // Lage eines Schilds in Bildpunkten: Fußpunkt, Mitte des Schilds relativ dazu und seine beiden Achsen
        const toClip = (matrix, lng, lat) => { const p = maplibregl.MercatorCoordinate.fromLngLat([lng, lat]); return [0, 1, 2, 3].map(r => matrix[r] * p.x + matrix[4 + r] * p.y + matrix[12 + r]); };
        function placedSign(matrix, item) {
            const foot = toClip(matrix, item.lng, item.lat); if (foot[3] <= 0) return null;
            const { clientWidth: w, clientHeight: h } = map.getCanvas(), center = map.getCenter(), middle = toClip(matrix, center.lng, center.lat)[3];
            // Entfernte Schilder werden kleiner, aber nur halb so stark wie die Fahrzeuge, damit sie lesbar bleiben
            const flames = !!item.fire && Math.sin(map.getPitch() * Math.PI / 180) > 0.3;
            const size = item.scale * (flames ? item.grow : 1) * Math.min(1.5, Math.max(0.6, Math.sqrt(middle / foot[3]))), width = item.sign.size.width * size, height = item.sign.size.height * size;
            let angle = item.rotation * Math.PI / 180;
            if (item.pointing) { const step = 1e-5, tip = toClip(matrix, item.lng + step * Math.cos(angle) / Math.cos(item.lat * Math.PI / 180), item.lat - step * Math.sin(angle)); angle = Math.atan2(-(tip[1] / tip[3] - foot[1] / foot[3]) * h, (tip[0] / tip[3] - foot[0] / foot[3]) * w); }
            if (flames) {
                // Wind als Verschiebung im Bild: der Rauch zieht in die dem Wind abgewandte Richtung
                const wide = width * 1.1, high = height * 1.35, to = (item.wind.angle + 180) * Math.PI / 180, step = 1e-5, tip = toClip(matrix, item.lng + step * Math.sin(to) / Math.cos(item.lat * Math.PI / 180), item.lat + step * Math.cos(to));
                const x = (tip[0] / tip[3] - foot[0] / foot[3]) * w, y = (tip[1] / tip[3] - foot[1] / foot[3]) * h, meters = step * 111195, strength = Math.min(0.75, item.wind.speed / 45), east = Math.hypot(x, y) || 1;
                const flat = Math.min(1, east / (2 * meters / metersPerPixel(map)));
                return { item, foot, flames: true, wide, high, size, drift: [x / east * flat * strength, y / east * flat * strength], shape: FLAME.map(([a, b]) => [a * wide, b * high]) };
            }
            const c = Math.cos(angle), n = Math.sin(angle), turn = ([x, y]) => [x * width * c - y * height * n, x * width * n + y * height * c], shape = item.sign.hull.map(turn);
            // In der Draufsicht liegt das Zeichen wie in 2D mittig auf der Koordinate, beim Neigen richtet es sich auf
            const upright = Math.min(1, Math.sin(map.getPitch() * Math.PI / 180) / Math.sin(Math.PI / 4)), post = item.post * size * upright, low = Math.max(...shape.map(p => p[1])), pole = turn([item.pole - 0.5, 0])[0] * upright;
            const offset = [-pole, -(post + low * upright)];
            return { item, foot, offset, along: [width * c, width * n], down: [-height * n, height * c], post: post + 3 * upright, size, upright, shape: shape.map(p => [p[0] + offset[0], p[1] + offset[1]]) };
        }
        const image = canvas => {
            if (!images.has(canvas)) {
                const texture = gl.createTexture(); images.set(canvas, texture); gl.bindTexture(gl.TEXTURE_2D, texture);
                gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
                gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
                for (const edge of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, edge, gl.CLAMP_TO_EDGE);
            }
            return images.get(canvas);
        };
        function drawSigns(list) {
            const { clientWidth, clientHeight } = map.getCanvas(), at = board.at;
            gl.useProgram(board.program); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
            gl.activeTexture(gl.TEXTURE0); gl.uniform1i(at.image, 0); gl.uniform2f(at.screen, clientWidth, clientHeight); gl.depthMask(false);
            const part = (offset, along, down, paint, round = 0) => { gl.uniform2f(at.offset, ...offset); gl.uniform2f(at.along, ...along); gl.uniform2f(at.down, ...down); gl.uniform4f(at.paint, ...paint); gl.uniform1f(at.round_shape, round); gl.drawArrays(gl.TRIANGLES, 0, 6); };
            // Von hinten nach vorn; jeweils erst der verdeckte Teil halb durchscheinend, dann der sichtbare
            for (const entry of list.sort((a, b) => b.foot[3] - a.foot[3])) {
                if (entry.flames) { drawFire(entry); gl.useProgram(board.program); continue; }
                const { item, foot, offset, along, down, post, size, upright } = entry;
                gl.bindTexture(gl.TEXTURE_2D, image(item.sign.image)); gl.uniform4f(at.foot, ...foot);
                for (const [depth, opacity] of [[gl.GREATER, 0.45], [gl.LEQUAL, 1]]) {
                    gl.depthFunc(depth); gl.uniform1f(at.opacity, opacity * (item.covered ? 0.55 : 1));
                    if (upright > 0.05) {
                        part([0, 0], [(item.post ? 16 : 34) * size, 0], [0, (item.post ? 8 : 13) * size], [0, 0, 0, 0.45], 1); // Fußpunkt
                        if (item.post) { part([0, -post / 2], [5, 0], [0, post], [1, 1, 1, 1]); part([0, -post / 2], [2.6, 0], [0, post], [0.2, 0.25, 0.32, 1]); }
                        part([offset[0] + 1.6 * upright, offset[1] + 1.8 * upright], along, down, [0.06, 0.08, 0.12, 0.85], 2); // Dicke des Schilds
                    }
                    part(offset, along, down, [0, 0, 0, 0]);
                }
            }
        }

        function drawFire({ item, foot, wide, high, size, drift }) {
            const at = fireProgram.at, { clientWidth, clientHeight } = map.getCanvas(), seed = Math.abs(item.lng * 7919 + item.lat * 6101) % 50;
            // Fußpunkt als weicher Schein am Boden
            gl.useProgram(board.program); gl.uniform4f(board.at.foot, ...foot); gl.uniform2f(board.at.offset, 0, 0); gl.uniform2f(board.at.along, wide * 1.15, 0); gl.uniform2f(board.at.down, 0, wide * 0.36); gl.uniform4f(board.at.paint, 0.12, 0.05, 0.02, 0.5); gl.uniform1f(board.at.round_shape, 1); gl.uniform1f(board.at.opacity, item.covered ? 0.5 : 1); gl.depthFunc(gl.LEQUAL); gl.drawArrays(gl.TRIANGLES, 0, 6);
            gl.useProgram(fireProgram.program); gl.uniform4f(at.foot, ...foot); gl.uniform2f(at.screen, clientWidth, clientHeight);
            gl.uniform1f(at.time, still?.matches ? 3 : performance.now() / 1000 % 3600); gl.uniform1f(at.seed, seed); gl.uniform1f(at.tongues, item.fire.tongues); gl.uniform2f(at.drift, ...drift);
            const part = (offset, width, height, smoke) => {
                gl.uniform2f(at.offset, ...offset); gl.uniform2f(at.along, width, 0); gl.uniform2f(at.down, 0, height); gl.uniform1f(at.smoke, smoke);
                // Brände liegen meist in Gebäuden: Dort scheinen sie kräftiger durch als andere Zeichen
                for (const [depth, opacity] of [[gl.GREATER, 0.65], [gl.LEQUAL, 1]]) { gl.depthFunc(depth); gl.uniform1f(at.opacity, opacity * (item.covered ? 0.5 : 1)); gl.drawArrays(gl.TRIANGLES, 0, 6); }
            };
            const reach = high * 2.6; // Rauch: Fläche doppelt so breit wie hoch, in Einheiten der Höhe
            part([0, -high * 0.45 - reach / 2], reach * 2, reach, item.fire.smoke); part([0, -high / 2], wide, high, 0);
        }

        // Schläuche: list aus Zeichnung und ihrem Körper; through = nur, was hinter Gebäuden liegt
        function drawHoses(list, matrix, through) {
            const at = hoseProgram.at, meters = metersPerPixel(map);
            gl.useProgram(hoseProgram.program); gl.disable(gl.STENCIL_TEST);
            for (const { item, mesh: { buffer, first, shadow: ground, body, total } } of list) {
                const origin = maplibregl.MercatorCoordinate.fromLngLat([first.lng, first.lat]), m = origin.meterInMercatorCoordinateUnits(), radius = hoseRadius(map, item);
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer); [[0, 2, 0], [1, 3, 8], [2, 3, 20], [3, 3, 32]].forEach(([i, size, offset]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, HOSE_STRIDE, offset); });
                gl.uniformMatrix4fv(at.matrix, false, multiply(matrix, [m, 0, 0, 0, 0, -m, 0, 0, 0, 0, m, 0, origin.x, origin.y, 0, 1])); gl.uniform1f(at.radius, radius);
                // Weit herausgezoomt lägen die Kupplungen zu dicht beieinander
                const end = HOSE_TYPES[item.type].length / meters < 22 ? body : total;
                if (through) {
                    gl.clear(gl.STENCIL_BUFFER_BIT); gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.NOTEQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
                    gl.depthMask(false); gl.depthFunc(gl.GREATER); gl.uniform1f(at.opacity, 0.45); gl.drawArrays(gl.TRIANGLES, ground, end - ground); gl.disable(gl.STENCIL_TEST);
                } else {
                    gl.depthFunc(gl.LEQUAL); gl.depthMask(false); gl.uniform1f(at.opacity, 0.3); gl.drawArrays(gl.TRIANGLES, 0, ground);
                    gl.depthMask(true); gl.uniform1f(at.opacity, 1); gl.drawArrays(gl.TRIANGLES, ground, end - ground);
                }
            }
            gl.disableVertexAttribArray(3);
        }
        // Körper der Leitungen; neu gebaut wird nur, was sich geändert hat
        function hoseList() {
            const list = [], used = new Set();
            for (const item of hoses()) {
                const points = drawingGeoPoints(item), id = item.id ?? points[0]?.lat, key = `${item.type}${item.color}${points.map(p => `${p.lat},${p.lng}`).join()}`;
                if (points.length < 2) continue;
                let cached = hoseMeshes.get(id);
                if (cached?.key !== key) {
                    if (cached?.mesh) gl.deleteBuffer(cached.mesh.buffer);
                    const made = hoseMesh(item); cached = { key, mesh: made && { ...made, data: null, buffer: upload(made.data).buffer } }; hoseMeshes.set(id, cached);
                }
                used.add(id); if (cached.mesh) list.push({ item, mesh: cached.mesh });
            }
            for (const [id, { mesh: old }] of hoseMeshes) if (!used.has(id)) { if (old) gl.deleteBuffer(old.buffer); hoseMeshes.delete(id); }
            return list;
        }

        function draw(matrix) {
            const everything = items(), list = everything.filter(item => !item.sign), boards = everything.filter(item => item.sign).map(item => placedSign(matrix, item)).filter(Boolean);
            const lines = hoseList(); if (!everything.length && !lines.length) return;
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
            const enlarged = fromGlZoom(map.getZoom()) < OUTLINE_ZOOM;
            if (enlarged) { gl.depthMask(true); gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); }

            // 1. Schatten am Boden
            gl.useProgram(shadow.program); gl.depthMask(false); gl.depthFunc(gl.LEQUAL);
            gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2);
            for (const { item, place } of ready) {
                const x = item.dimensions.length / 2 + 0.45, y = item.dimensions.width / 2 + 0.45;
                gl.uniformMatrix4fv(shadow.at.matrix, false, multiply(place, [x, 0, 0, 0, 0, y, 0, 0, 0, 0, 1, 0, 0, 0, 0.02, 1])); gl.uniform2f(shadow.at.fade, 0.8 / x, 0.8 / y); gl.drawArrays(gl.TRIANGLES, 0, 6);
            }

            gl.clearStencil(0); gl.stencilMask(255);
            if (lines.length && !enlarged) drawHoses(lines, matrix, true);

            // 2. Was hinter Gebäuden liegt, scheint als Umriss durch. Der Stencil-Puffer verhindert, dass sich Flächen dabei aufaddieren.
            gl.useProgram(program.program); gl.uniform1f(program.at.opacity, 1); gl.uniform4f(program.at.flat_color, 1, 0.62, 0.1, 0.5);
            if (!enlarged) {
                gl.clear(gl.STENCIL_BUFFER_BIT); gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.NOTEQUAL, 1, 255); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
                gl.depthFunc(gl.GREATER); ready.forEach(entry => all(entry)); gl.disable(gl.STENCIL_TEST);
            }

            // 3. Sichtbare Körper; verdeckte Zeichen durchscheinend, dafür erst nur die Tiefe
            gl.uniform4f(program.at.flat_color, 0, 0, 0, 0); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
            for (const entry of ready) {
                if (entry.item.covered) { gl.colorMask(false, false, false, false); all(entry); gl.colorMask(true, true, true, true); }
                gl.uniform1f(program.at.opacity, entry.item.covered ? 0.5 : 1); all(entry);
            }

            // 4. Schläuche am Boden, 5. Schilder und Brände
            if (lines.length) drawHoses(lines, matrix, false);
            if (boards.length) drawSigns(boards);
            if (boards.some(entry => entry.flames)) animate();
        }

        const layer = {
            id: 'plan-vehicle-models', type: 'custom', renderingMode: '3d',
            onAdd(_, context) {
                gl = context; meshes = new Map(); images = new Map(); hoseMeshes = new Map();
                try {
                    program = compile(VERTEX, FRAGMENT, ['position', 'normal', 'paint']); shadow = compile(SHADOW_VERTEX, SHADOW_FRAGMENT, ['position']); board = compile(SIGN_VERTEX, SIGN_FRAGMENT, ['corner']);
                    hoseProgram = compile(HOSE_VERTEX, HOSE_FRAGMENT, ['position', 'offset', 'normal', 'paint']); fireProgram = compile(SIGN_VERTEX, FIRE_FRAGMENT, ['corner']);
                    corners = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, corners); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, -0.5, 0.5, 0.5, -0.5, 0.5]), gl.STATIC_DRAW);
                    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), gl.STATIC_DRAW);
                } catch (error) { broken = true; console.warn('[3D] Fahrzeugkörper nicht verfügbar:', error.message); }
            },
            onRemove() { meshes.forEach(({ buffer }) => gl.deleteBuffer(buffer)); meshes.clear(); images.forEach(texture => gl.deleteTexture(texture)); images.clear(); gl.deleteBuffer(quad); gl.deleteBuffer(corners); hoseMeshes.forEach(({ mesh: old }) => old && gl.deleteBuffer(old.buffer)); hoseMeshes.clear(); quiet = false; clearTimeout(timer); timer = null; [program, shadow, board, hoseProgram, fireProgram].forEach(item => item && gl.deleteProgram(item.program)); },
            render(_, matrix) {
                const before = view; view = Array.from(matrix);
                quiet = !wanted && !!before && view.every((value, i) => value === before[i]); wanted = false;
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

        return {
            ready: () => !broken && !!view,
            // Nur die Flammen haben sich bewegt: Zeichen und Zeichnungen über der Karte brauchen keine neue Lage
            quiet: () => quiet,
            // Umriss des Körpers in Bildpunkten relativ zum Bodenpunkt des Fahrzeugs; height am Modell ist der höchste Punkt ohne ausgefahrenen Leiterpark
            hull(item) {
                if (item.sign) return placedSign(view, item)?.shape || [];
                const place = placed(view, item), { clientWidth: w, clientHeight: h } = map.getCanvas(), l = item.dimensions.length / 2, b = item.dimensions.width / 2, points = [];
                const at = (x, y, z) => { const p = [0, 1, 3].map(r => place[r] * x + place[4 + r] * y + place[8 + r] * z + place[12 + r]); return p[2] > 0 ? [(p[0] / p[2] + 1) / 2 * w, (1 - p[1] / p[2]) / 2 * h] : null; };
                const center = at(0, 0, 0); if (!center) return [];
                for (const x of [-l, l]) for (const y of [-b, b]) for (const z of [0, modelOf(item.type).height]) { const p = at(x, y, z); if (!p) return []; points.push([p[0] - center[0], p[1] - center[1]]); }
                return convexHull(points);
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
        // Beschriftung unter dem Fahrzeug, beim Schild gleich unter dem Zeichen; „VERDECKT“ darüber
        const heights = points.map(p => p[1]);
        el.style.setProperty('--model-bottom', `${(Math.max(...heights) + (item.sign ? 1 : 5)).toFixed(1)}px`); el.style.setProperty('--model-top', `${Math.min(...heights).toFixed(1)}px`);
        const text = points.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '), shapeEl = grip.firstElementChild;
        if (shapeEl.getAttribute('points') !== text) shapeEl.setAttribute('points', text);
    }

    // Körper oder Schild zu einem Zeichen an der Stelle point, null ohne beides (Hauptkarte und Debriefing-Wiedergabe)
    function item(map, token, symbol, point, wind) {
        const model = choose(symbol) || chooseSign(symbol, () => map.triggerRepaint()); if (!model) return null;
        // Weiter herausgezoomt bleibt der Körper auf dem Bildschirm so groß wie an der Grenze zum Maßstab, sonst wäre er kaum zu erkennen.
        // Ein ausgefahrener Leiterpark würde dabei eine falsche Reichweite zeigen und bleibt deshalb eingefahren.
        const zoom = fromGlZoom(map.getZoom()), enlarge = Math.max(1, 2 ** (OUTLINE_ZOOM - zoom)), blow = [wind?.windAngle, wind?.windSpeed].map(Number);
        return { lng: point.lng, lat: point.lat, rotation: Number(token.rotation) || 0, scale: tokenScale(token, symbol), ...model, ladder: enlarge > 1 ? null : ladderAngle(token), covered: !!token.hidden, enlarge,
            grow: Math.min(2, Math.max(1, 2 ** (zoom - OUTLINE_ZOOM))), wind: { angle: Number.isFinite(blow[0]) ? blow[0] : 0, speed: Number.isFinite(blow[1]) ? blow[1] : 0 } };
    }

    // Umrisse aller Körper und Schilder auf der Karte in Bildpunkten: Zeichnungen liegen am Boden, also dahinter, und werden dort ausgespart
    function outlines(markers, map) {
        return markers.map(marker => {
            const points = marker.getElement().querySelector('.as-model .token-grip polygon')?.getAttribute('points'); if (!points) return null;
            const at = map.project(marker.getLngLat()); return points.split(' ').map(p => p.split(',')).map(([x, y]) => [Number(x) + at.x, Number(y) + at.y]);
        }).filter(Boolean);
    }
    // Aussparung für die Zeichnungen im SVG über der Karte, null ohne Körper
    function mask(markers, map, id) {
        const holes = outlines(markers, map); if (!holes.length) return null;
        const el = document.createElementNS('http://www.w3.org/2000/svg', 'mask'), { clientWidth: width, clientHeight: height } = map.getCanvas();
        for (const [name, value] of Object.entries({ id, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width, height })) el.setAttribute(name, value);
        el.innerHTML = `<rect width="${width}" height="${height}" fill="#fff"/>${holes.map(points => `<polygon points="${points.map(p => p.map(v => v.toFixed(1)).join(',')).join(' ')}" fill="#000"/>`).join('')}`;
        return el;
    }

    // Schläuche aus einer Liste von Zeichnungen; ihre Formen im SVG bleiben zum Antippen, sind als Körper aber unsichtbar
    const hosesOf = drawings => (drawings || []).filter(drawing => HOSE_TYPES[drawing?.type]);
    const ghostHose = (group, shapes) => [...group.children].slice(0, shapes.filter(form => form.kind === 'path').length).forEach(el => el.setAttribute('opacity', '0'));

    return { choose, chooseSign, hosesOf, ghostHose, item, outlines, mask, attach: attachVehicleModels, fit };
})();
