'use strict';
const el = id => document.getElementById(id);
const schmal = matchMedia('(max-width: 900px)');
const ROLLEN = {
  einsatzleiter: ['Einsatzleiter', 'Du bist Kim Berger und führst den Einsatz. Alex Vogt führt den Löschzug und meldet sich gleich bei dir.'],
  einheitsfuehrer: ['Einheitsführer', 'Du bist Alex Vogt und führst den Löschzug. Kim Berger leitet den Einsatz, Robin Stein führt das Fahrzeug 2-23-1.'],
  fahrzeugfuehrer: ['Fahrzeugführer', 'Du bist Robin Stein und führst das Tanklöschfahrzeug 2-23-1. Alex Vogt ist dein Einheitsführer.']
};
const LEITUNG = ['Übungsleitung', 'Du siehst alles, auch die verdeckte vermisste Person hinter dem Haus und jeden Auftrag.'];
const BEIDE = ['Beide Geräte', 'Links das Notebook der Übungsleitung, rechts dein Tablet. Sie sind verbunden.'];
const NAMEN = { einsatzleiter: 'Kim Berger', einheitsfuehrer: 'Alex Vogt', fahrzeugfuehrer: 'Robin Stein' };
const MASSE = { leitung: [1240, 800], teilnehmer: [1194, 834] }, NEBENEINANDER = [1030, 800];
let wer = 'teilnehmer', offen = 0, rolle = null, hilfeAn = true;
const stand = {}; // Aufgaben je Fenster, gemeldet von der Klickhilfe

// Nur das Fenster im Vordergrund zeigt die Klickhilfe, nebeneinander das des Teilnehmers.
function zeigeHilfe() {
  el('hilfe').textContent = `Klickhilfe ${hilfeAn ? 'ausblenden' : 'einblenden'}`;
  if (offen) return;
  const vorn = wer === 'leitung' ? 'leitung' : 'teilnehmer';
  ['leitung', 'teilnehmer'].forEach(n => el(`r-${n}`).contentWindow.postMessage({ demo: 'hilfe', an: hilfeAn && n === vorn }, location.origin));
  const { titel = [], nr = 0 } = stand[vorn] || {};
  el('mehr').hidden = !titel.length;
  el('aufgaben').replaceChildren(...titel.map((t, i) => { const li = Object.assign(document.createElement('li'), { textContent: t, className: i < nr ? 'fertig' : '' }); if (i === nr) li.setAttribute('aria-current', 'step'); return li; }));
}

// Unsichtbare Fenster bleiben für Tastatur und Vorlesen gesperrt.
function zeige(geraet, da) {
  const rahmen = geraet.querySelector('iframe'), neu = da && !geraet.classList.contains('da');
  geraet.classList.toggle('da', da);
  rahmen.tabIndex = da ? 0 : -1; rahmen.setAttribute('aria-hidden', String(!da));
  if (!neu || offen) return;
  // Safari auf dem iPhone zeichnet den Inhalt sonst mitunter erst nach dem Drehen des Geräts.
  rahmen.style.height = 'calc(100% - 1px)';
  setTimeout(() => { rahmen.style.height = ''; }, 150);
}
function passe() {
  const b = el('flaeche').clientWidth, h = el('flaeche').clientHeight, rand = schmal.matches ? 0 : 24;
  const lege = (name, x, breite, hoehe, da) => {
    const g = el(`g-${name}`), [mb, mh] = wer === 'beide' ? NEBENEINANDER : MASSE[name];
    zeige(g, da);
    // Verdeckte Fenster laufen in voller Größe weiter, damit beide verbunden bleiben.
    const f = schmal.matches ? 1 : Math.min(1, breite / (mb + rand), hoehe / (mh + rand));
    const [gb, gh] = schmal.matches ? [b, h] : [mb + rand, mh + rand];
    g.style.width = `${gb}px`; g.style.height = `${gh}px`;
    g.style.transform = `translate(${x + Math.max(0, breite - gb * f) / 2}px, ${Math.max(0, hoehe - gh * f) / 2}px) scale(${f})`;
  };
  if (wer === 'beide') { const l = (b - 20) / 2; lege('leitung', 0, l, h, true); lege('teilnehmer', l + 20, b - 20 - l, h, true); }
  else ['leitung', 'teilnehmer'].forEach(n => lege(n, 0, b, h, n === wer));
}
function wechsle(neu) {
  wer = neu;
  const [name, text] = wer === 'leitung' ? LEITUNG : wer === 'beide' ? BEIDE : ROLLEN[rolle];
  el('name').textContent = name; el('rolle').textContent = text; el('k-rolle').textContent = ROLLEN[rolle][0];
  document.querySelectorAll('[data-wer]').forEach(k => k.setAttribute('aria-pressed', k.dataset.wer === wer));
  if (!offen) passe();
  zeigeHilfe();
}
function starte() {
  const kanal = `demo${Date.now()}`;
  offen = 2; el('stand').hidden = false; hilfeAn = true;
  delete stand.leitung; delete stand.teilnehmer; el('mehr').hidden = true;
  passe(); document.querySelectorAll('.geraet').forEach(g => zeige(g, false));
  // Erst die Übungsleitung mit der Lage, danach tritt der Einsatzleiter bei.
  el('r-leitung').src = `demo/app/index.html?rolle=${rolle}&kanal=${kanal}`;
  el('r-teilnehmer').dataset.ziel = `demo/app/index.html?role=student&rolle=${rolle}&username=${encodeURIComponent(NAMEN[rolle])}&kanal=${kanal}`;
}
addEventListener('message', e => {
  if (e.origin !== location.origin || e.source === window) return;
  const d = e.data || {};
  if (d.demo === 'aufgabe') { stand[d.fenster] = d; zeigeHilfe(); }
  if (d.demo === 'ausblenden') { hilfeAn = false; zeigeHilfe(); el('hilfe').focus(); }
  if (d.demo === 'nochmal') { wechsle('teilnehmer'); starte(); }
  if (d.demo === 'weiter') { if (wer === 'leitung') waehle(); else wechsle('leitung'); }
  if (d.demo !== 'bereit') return;
  if (e.data.fenster === 'leitung') { offen = 1; el('r-teilnehmer').src = el('r-teilnehmer').dataset.ziel; } else { offen = 0; el('stand').hidden = true; passe(); zeigeHilfe(); }
});
document.querySelectorAll('[data-wer]').forEach(k => k.addEventListener('click', () => wechsle(k.dataset.wer)));
el('neu').addEventListener('click', starte);
el('hilfe').addEventListener('click', () => { hilfeAn = !hilfeAn; zeigeHilfe(); });
new ResizeObserver(() => { if (rolle && schmal.matches && wer === 'beide') wechsle('teilnehmer'); if (!offen) passe(); }).observe(el('flaeche'));
if (schmal.matches) el('mehr').open = false;

// Rollenwahl; mit ?rolle=… in der Adresse startet die Demo direkt.
function spiele(neu) {
  rolle = neu;
  el('wahl').hidden = true; ['spiel', 'wer', 'andere', 'hilfe'].forEach(id => { el(id).hidden = false; });
  history.replaceState(null, '', `?rolle=${rolle}`);
  offen = 2; wechsle('teilnehmer'); starte();
}
function waehle() {
  rolle = null;
  el('wahl').hidden = false; ['spiel', 'wer', 'andere', 'hilfe'].forEach(id => { el(id).hidden = true; });
  ['r-leitung', 'r-teilnehmer'].forEach(id => { el(id).src = 'about:blank'; });
  history.replaceState(null, '', location.pathname);
}
document.querySelectorAll('[data-rolle]').forEach(k => k.addEventListener('click', () => spiele(k.dataset.rolle)));
el('andere').addEventListener('click', waehle);
const gewuenscht = new URLSearchParams(location.search).get('rolle');
if (Object.hasOwn(ROLLEN, gewuenscht || '')) spiele(gewuenscht);
