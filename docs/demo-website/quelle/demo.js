'use strict';
const el = id => document.getElementById(id);
const schmal = matchMedia('(max-width: 900px)');
const ROLLEN = {
  einsatzleiter: ['Einsatzleiter', 'Du bist Kim Berger und führst den Einsatz. Alex Vogt führt den Löschzug und meldet sich gleich bei dir.', ['Lies die Meldung des Löschzugs.', 'Erteile einen Auftrag, zum Beispiel: „Hinter dem Haus nach der vermissten Person suchen“. Der Löschzug führt ihn aus.', 'Gib eine „Neue Lagemeldung“ an die Leitstelle.', 'Fordere über „Nachalarm“ weitere Kräfte an.', 'Stell deinen Kommandowagen „1-10-1“ auf die Karte.']],
  einheitsfuehrer: ['Einheitsführer', 'Du bist Alex Vogt und führst den Löschzug. Kim Berger leitet den Einsatz, Robin Stein führt das Fahrzeug 2-23-1.', ['Bestätige den Auftrag des Einsatzleiters.', 'Zieh den Angriffstrupp hinter das brennende Haus. Dort wird etwas aufgedeckt.', 'Erteile einen Auftrag an 2-23-1, zum Beispiel: „Hinter 2-44-1 aufstellen“. Das Fahrzeug kommt dann.', 'Schick dem Einsatzleiter über „Meldung abgeben“ dein Ergebnis.', 'Drück auf „Erledigt melden“. Danach folgt der nächste Auftrag.']],
  fahrzeugfuehrer: ['Fahrzeugführer', 'Du bist Robin Stein und führst das Tanklöschfahrzeug 2-23-1. Alex Vogt ist dein Einheitsführer.', ['Bestätige den Auftrag deines Einheitsführers.', 'Tippe oben auf „2-23-1“ und stell das Fahrzeug auf die Straße. Am runden Griff lässt es sich drehen.', 'Wähle unten „C-Leitung“ und zieh sie von deinem Fahrzeug zum Haus.', 'Drück auf „Erledigt melden“. Danach folgt der nächste Auftrag.', 'Zieh den Angriffstrupp hinter das Haus und gib eine Meldung ab.']]
};
const LEITUNG = ['Übungsleitung', 'Du siehst alles, auch die verdeckte vermisste Person hinter dem Haus und jeden Auftrag.', ['Tippe auf die verdeckte Person und decke sie auf. Sie erscheint dann auch bei der Führungskraft.', 'Tippe die Drehleiter an und blende rechts ihren Platzbedarf ein.', 'Schalte oben rechts auf 3D um.', 'Klapp rechts die Leiste auf und lies im Einsatzprotokoll alle Aufträge mit.', 'Wähle dort „Einsatz beenden“ und starte das Debriefing.']];
const BEIDE = ['Beide Geräte', 'Links das Notebook der Übungsleitung, rechts dein Tablet. Sie sind verbunden.', ['Zieh rechts den Angriffstrupp hinter das Haus und beobachte beide Karten.', 'Verschieb links die Drehleiter.', 'Bearbeite rechts deinen Auftrag. Die Übungsleitung liest mit.']];
const NAMEN = { einsatzleiter: 'Kim Berger', einheitsfuehrer: 'Alex Vogt', fahrzeugfuehrer: 'Robin Stein' };
const MASSE = { leitung: [1240, 800], teilnehmer: [1194, 834] }, NEBENEINANDER = [1030, 800];
let wer = 'teilnehmer', offen = 0, rolle = null;

function passe() {
  const b = el('flaeche').clientWidth, h = el('flaeche').clientHeight, rand = schmal.matches ? 0 : 24;
  const lege = (name, x, breite, hoehe, da) => {
    const g = el(`g-${name}`), [mb, mh] = wer === 'beide' ? NEBENEINANDER : MASSE[name];
    g.classList.toggle('da', da);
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
  const [name, text, ideen] = wer === 'leitung' ? LEITUNG : wer === 'beide' ? BEIDE : ROLLEN[rolle];
  el('name').textContent = name; el('rolle').textContent = text; el('k-rolle').textContent = ROLLEN[rolle][0];
  el('ideen').replaceChildren(...ideen.map(t => Object.assign(document.createElement('li'), { textContent: t })));
  document.querySelectorAll('[data-wer]').forEach(k => k.setAttribute('aria-pressed', k.dataset.wer === wer));
  if (!offen) passe();
}
function starte() {
  const kanal = `demo${Date.now()}`;
  offen = 2; el('stand').hidden = false;
  document.querySelectorAll('.geraet').forEach(g => g.classList.remove('da'));
  passe(); document.querySelectorAll('.geraet').forEach(g => g.classList.remove('da'));
  // Erst die Übungsleitung mit der Lage, danach tritt der Einsatzleiter bei.
  el('r-leitung').src = `demo/app/index.html?kanal=${kanal}`;
  el('r-teilnehmer').dataset.ziel = `demo/app/index.html?role=student&rolle=${rolle}&username=${encodeURIComponent(NAMEN[rolle])}&kanal=${kanal}`;
}
addEventListener('message', e => {
  if (e.origin !== location.origin || e.data?.demo !== 'bereit') return;
  if (e.data.fenster === 'leitung') { offen = 1; el('r-teilnehmer').src = el('r-teilnehmer').dataset.ziel; } else { offen = 0; el('stand').hidden = true; passe(); setTimeout(() => el('r-teilnehmer').contentWindow.postMessage({ demo: 'los' }, location.origin), 1500); }
});
document.querySelectorAll('[data-wer]').forEach(k => k.addEventListener('click', () => wechsle(k.dataset.wer)));
el('neu').addEventListener('click', starte);
new ResizeObserver(() => { if (rolle && schmal.matches && wer === 'beide') wechsle('teilnehmer'); if (!offen) passe(); }).observe(el('flaeche'));
if (schmal.matches) el('mehr').open = false;

// Rollenwahl; mit ?rolle=… in der Adresse startet die Demo direkt.
function spiele(neu) {
  rolle = neu;
  el('wahl').hidden = true; ['spiel', 'wer', 'andere'].forEach(id => { el(id).hidden = false; });
  history.replaceState(null, '', `?rolle=${rolle}`);
  offen = 2; wechsle('teilnehmer'); starte();
}
function waehle() {
  rolle = null;
  el('wahl').hidden = false; ['spiel', 'wer', 'andere'].forEach(id => { el(id).hidden = true; });
  ['r-leitung', 'r-teilnehmer'].forEach(id => { el(id).src = 'about:blank'; });
  history.replaceState(null, '', location.pathname);
}
document.querySelectorAll('[data-rolle]').forEach(k => k.addEventListener('click', () => spiele(k.dataset.rolle)));
el('andere').addEventListener('click', waehle);
const gewuenscht = new URLSearchParams(location.search).get('rolle');
if (Object.hasOwn(ROLLEN, gewuenscht || '')) spiele(gewuenscht);
