'use strict';
const el = id => document.getElementById(id);
const schmal = matchMedia('(max-width: 900px)');
const ANSICHTEN = {
  teilnehmer: ['Einsatzleiter', 'Du führst den Einsatz. Was du verschiebst oder zeichnest, sieht auch die Übungsleitung.', ['Zieh den Angriffstrupp hinter das brennende Haus. Dort wird etwas aufgedeckt.', 'Tippe oben auf „1-10-1“ und stell deinen Kommandowagen auf die Karte.', 'Wähle unten „C-Leitung“ und zieh sie vom Löschfahrzeug zum Haus.', 'Fordere über „Nachalarm“ weitere Kräfte nach.', 'Miss unten über „Messen“ nach, wie weit die Drehleiter vom Haus weg steht.']],
  leitung: ['Übungsleitung', 'Du siehst alles, auch die verdeckte vermisste Person hinter dem Haus.', ['Tippe auf die verdeckte Person und decke sie auf. Wechsle dann zum Einsatzleiter.', 'Tippe die Drehleiter an und blende rechts ihren Platzbedarf ein.', 'Schalte oben rechts auf 3D um.', 'Öffne „Szenario“ und lade eine andere Lage.', 'Klapp rechts die Leiste auf, wähle „Einsatz beenden“ und starte das Debriefing.']],
  beide: ['Beide Geräte', 'Links das Notebook der Übungsleitung, rechts das Tablet des Einsatzleiters. Sie sind verbunden.', ['Zieh rechts den Angriffstrupp hinter das Haus und beobachte beide Karten.', 'Verschieb links die Drehleiter.', 'Schick rechts eine „Neue Lagemeldung“. Links landet sie im Protokoll.']]
};
const MASSE = { leitung: [1240, 800], teilnehmer: [1194, 834] }, NEBENEINANDER = [1030, 800];
let wer = 'teilnehmer', offen = 0;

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
  const [name, rolle, ideen] = ANSICHTEN[wer];
  el('name').textContent = name; el('rolle').textContent = rolle;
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
  el('r-teilnehmer').dataset.ziel = `demo/app/index.html?role=student&username=Einsatzleitung&kanal=${kanal}`;
}
addEventListener('message', e => {
  if (e.origin !== location.origin || e.data?.demo !== 'bereit') return;
  if (e.data.fenster === 'leitung') { offen = 1; el('r-teilnehmer').src = el('r-teilnehmer').dataset.ziel; } else { offen = 0; el('stand').hidden = true; passe(); }
});
document.querySelectorAll('[data-wer]').forEach(k => k.addEventListener('click', () => wechsle(k.dataset.wer)));
el('neu').addEventListener('click', starte);
new ResizeObserver(() => { if (schmal.matches && wer === 'beide') wechsle('teilnehmer'); if (!offen) passe(); }).observe(el('flaeche'));
if (schmal.matches) el('mehr').open = false;
wechsle(wer);
starte();
