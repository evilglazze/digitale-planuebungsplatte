/*
 * Baut die Demo-Website: Startseite, Demoseite und die echte Anwendung aus public/ mit einer Schicht, die den Server ersetzt.
 * Aufruf: node docs/demo-website/bauen.js <Zielordner> [Angaben.json]
 * Angaben.json füllt Impressum und Datenschutz: { "NAME", "STRASSE", "ORT", "EMAIL", "AUFSICHT" }. Die Datei gehört nicht ins Repository.
 * Bibliotheken und Schriften werden beim Bauen geladen und mitgeliefert, damit Besucher keine fremden Server außer den Kartendiensten ansprechen.
 */
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const HIER = __dirname, PROJEKT = path.join(HIER, '..', '..'), ZIEL = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'demo-website')), APP = path.join(ZIEL, 'demo', 'app');
const lade = async (url, kopf = {}) => {
  for (let i = 0; ; i++) {
    try { const r = await fetch(url, { headers: kopf }); if (!r.ok) throw new Error(`${r.status}`); return Buffer.from(await r.arrayBuffer()); } catch (e) { if (i > 3) throw new Error(`${url}: ${e.message}`); await new Promise(ok => setTimeout(ok, 1000 * (i + 1))); }
  }
};
const schreibe = (datei, inhalt) => { fs.mkdirSync(path.dirname(datei), { recursive: true }); fs.writeFileSync(datei, inhalt); };

// Stammdaten so holen, wie der Server sie ausliefert (temporäre Kopie, data/ bleibt unberührt)
async function stammdaten() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-bau-'));
  for (const d of ['server', 'public']) fs.cpSync(path.join(PROJEKT, d), path.join(tmp, d), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data'));
  for (const f of ['vehicle-types.json', 'tactical-symbol-types.json', 'organization.json', 'scenarios.json']) fs.copyFileSync(path.join(PROJEKT, 'data', f), path.join(tmp, 'data', f));
  fs.symlinkSync(path.join(PROJEKT, 'node_modules'), path.join(tmp, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  // Der Server öffnet beim Start sonst den Browser
  const stub = path.join(tmp, 'kein-browser.js');
  fs.writeFileSync(stub, "const cp=require('child_process');const o=cp.spawn;cp.spawn=function(c,...a){if(['xdg-open','open','cmd'].includes(c)){const e=new(require('events').EventEmitter)();e.unref=()=>{};return e;}return o.call(this,c,...a);};");
  const port = 18700 + Math.floor(Math.random() * 200), proc = spawn(process.execPath, ['--require', stub, 'server/server.js'], { cwd: tmp, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  try {
    const daten = {};
    for (const n of ['vehicle-types', 'tactical-symbol-types', 'organization', 'scenarios']) daten[`/api/${n}`] = JSON.parse(await lade(`http://127.0.0.1:${port}/api/${n}`));
    return daten;
  } finally { proc.kill(); await new Promise(ok => proc.once('exit', ok)); fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function hauptprogramm() {
  if (fs.existsSync(ZIEL) && fs.readdirSync(ZIEL).length && !fs.existsSync(path.join(ZIEL, 'demo.html'))) throw new Error(`${ZIEL} ist nicht leer und keine frühere Demo-Website.`);
  fs.rmSync(ZIEL, { recursive: true, force: true });
  fs.cpSync(path.join(HIER, 'quelle'), ZIEL, { recursive: true });
  for (const [datei, quelle] of [['text-400', 'barlow@5.1.0/files/barlow-latin-400-normal'], ['text-600', 'barlow@5.1.0/files/barlow-latin-600-normal'], ['halbschmal-700', 'barlow-semi-condensed@5.1.0/files/barlow-semi-condensed-latin-700-normal']]) schreibe(path.join(ZIEL, 'schrift', `${datei}.woff2`), await lade(`https://cdn.jsdelivr.net/npm/@fontsource/${quelle}.woff2`));
  // Impressum und Datenschutz: Die persönlichen Angaben stehen nur im gebauten Ergebnis
  const angaben = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : {}, offen = new Set(), sicher = t => String(t).replace(/[&<>"]/g, z => `&#${z.charCodeAt(0)};`);
  for (const f of ['impressum.html', 'datenschutz.html']) schreibe(path.join(ZIEL, f), fs.readFileSync(path.join(ZIEL, f), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, n) => { if (!angaben[n]) offen.add(n); return angaben[n] ? sicher(angaben[n]) : `[${n}]`; }));
  if (offen.size) console.warn(`Achtung: In Impressum und Datenschutz fehlen noch: ${[...offen].join(', ')}`);
  // Anwendung
  for (const f of fs.readdirSync(path.join(PROJEKT, 'public'))) if (f.endsWith('.js')) fs.copyFileSync(path.join(PROJEKT, 'public', f), path.join(APP, f));
  fs.copyFileSync(path.join(PROJEKT, 'public', 'Hilfe für Übungsleiter.html'), path.join(APP, 'hilfe-uebungsleiter.html'));
  fs.copyFileSync(path.join(PROJEKT, 'public', 'Hilfe für Teilnehmer.html'), path.join(APP, 'hilfe-teilnehmer.html'));
  let html = fs.readFileSync(path.join(PROJEKT, 'public', 'index.html'), 'utf8');
  const schrift = html.match(/https:\/\/fonts\.googleapis\.com\/css2[^"]+/)[0];
  const fremd = [...new Set([...html.matchAll(/(?:src|href)="(https:\/\/(?:unpkg\.com|cdn\.jsdelivr\.net|cdn\.tailwindcss\.com)[^"]*)"/g)].map(m => m[1]))];
  for (const url of fremd) {
    const name = url.includes('tailwindcss') ? 'tailwind.js' : url.includes('lucide') ? 'lucide.js' : url.split('/').pop();
    schreibe(path.join(APP, 'fremd', name), await lade(url));
    html = html.replaceAll(`"${url}"`, `"fremd/${name}"`);
  }
  for (const bild of ['layers.png', 'layers-2x.png', 'marker-icon.png', 'marker-icon-2x.png', 'marker-shadow.png']) schreibe(path.join(APP, 'fremd', 'images', bild), await lade(`https://unpkg.com/leaflet@1.9.4/dist/images/${bild}`));
  let css = (await lade(schrift.replaceAll('&amp;', '&'), { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36' })).toString();
  css = css.split('/* ').filter(t => /^latin \*\//.test(t)).map(t => '/* ' + t).join('');
  for (const [i, url] of [...new Set([...css.matchAll(/url\((https:[^)]+)\)/g)].map(m => m[1]))].entries()) { schreibe(path.join(APP, 'fremd', `schrift-${i}.woff2`), await lade(url)); css = css.replaceAll(url, `schrift-${i}.woff2`); }
  schreibe(path.join(APP, 'fremd', 'schrift.css'), css);
  html = html.replaceAll(schrift, 'fremd/schrift.css').replace(/\s*<link rel="preconnect"[^>]*>/g, '').replace(/ integrity="[^"]*"/g, '').replace(/ crossorigin(="[^"]*")?/g, '');
  if (!html.includes('<meta charset')) throw new Error('Ankerstelle in index.html fehlt.');
  html = html.replace(/(<meta charset="[^"]*"\s*\/?>)/i, '$1\n    <meta name="robots" content="noindex">\n    <script src="daten.js"></script>\n    <script src="demo-hilfe.js"></script>\n    <script src="demo-schicht.js"></script>');
  schreibe(path.join(APP, 'index.html'), html);
  // Stammdaten; die Bilder liegen verkleinert in quelle/demo/app/medien
  let daten = JSON.stringify(await stammdaten());
  for (const [, bild] of daten.matchAll(/\/media\/permanent\/([\w.-]+)/g)) if (!fs.existsSync(path.join(APP, 'medien', bild))) throw new Error(`Verkleinertes Bild fehlt: quelle/demo/app/medien/${bild}`);
  daten = daten.replaceAll('/media/permanent/', 'medien/').replaceAll('<', '\\u003c');
  schreibe(path.join(APP, 'daten.js'), `window.DEMO_DATEN=${daten};\n`);
  console.log(`Demo-Website gebaut: ${ZIEL}`);
}
hauptprogramm().catch(e => { console.error(e.message); process.exit(1); });
