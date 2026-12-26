'use strict';
// Am großen Bildschirm laufen Notebook und Tablet im Auftakt auf Knopfdruck wirklich. Vorher wird nichts von Kartendiensten geladen.
const gross = matchMedia('(min-width: 1000px)');
const knopf = document.getElementById('live');
knopf.hidden = !gross.matches;
gross.addEventListener('change', () => { if (!knopf.disabled) knopf.hidden = !gross.matches; });

function setzeEin(geraet, breite, hoehe, suche, titel) {
  const bild = geraet.querySelector('img'), schirm = document.createElement('div'), rahmen = document.createElement('iframe');
  schirm.className = 'schirm';
  rahmen.title = titel;
  rahmen.style.width = `${breite}px`; rahmen.style.height = `${hoehe}px`;
  const passe = () => { const f = schirm.clientWidth / breite; schirm.style.height = `${hoehe * f}px`; rahmen.style.transform = `scale(${f})`; };
  // Bis die Anwendung steht, bleibt das Bild sichtbar.
  schirm.style.cssText = 'position:absolute;inset:10px;width:auto;opacity:0;pointer-events:none';
  geraet.append(schirm); schirm.append(rahmen);
  return new Promise(fertig => {
    const bereit = e => {
      if (e.source !== rahmen.contentWindow || e.data?.demo !== 'bereit') return;
      removeEventListener('message', bereit);
      setTimeout(() => { bild.remove(); schirm.removeAttribute('style'); new ResizeObserver(passe).observe(schirm); passe(); fertig(); }, 1200);
    };
    addEventListener('message', bereit);
    rahmen.src = `demo/app/index.html${suche}`;
  });
}
knopf.addEventListener('click', async () => {
  knopf.disabled = true; knopf.textContent = 'Wird geladen …';
  const kanal = `start${Date.now()}`, [notebook, tablet] = document.querySelectorAll('.buehne .geraet');
  await setzeEin(notebook, 1240, 775, `?kanal=${kanal}`, 'Notebook der Übungsleitung');
  await setzeEin(tablet, 834, 1100, `?role=student&username=Einsatzleitung&kanal=${kanal}`, 'Tablet des Einsatzleiters');
  knopf.remove();
  document.getElementById('probier').hidden = false;
});
