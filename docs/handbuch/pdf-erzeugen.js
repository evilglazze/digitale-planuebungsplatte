// Erzeugt public/Benutzerhandbuch Digitale Planübungsplatte.pdf aus docs/handbuch/Benutzerhandbuch.html
// und Support/Installationsanleitung Digitale Planübungsplatte.pdf aus docs/handbuch/Installationsanleitung.html.
// Voraussetzungen (keine Projektabhängigkeiten): Playwright mit Chromium
// (z. B. einmalig `npx playwright install chromium`) und `pdfunite` (Paket poppler-utils)
// zum Zusammenfügen von Titelseite und Inhalt.
// Aufruf aus dem Projektordner: node docs/handbuch/pdf-erzeugen.js
const path = require('path');
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');

const QUELLE = path.join(__dirname, 'Benutzerhandbuch.html');
const ZIEL = path.join(__dirname, '..', '..', 'public', 'Benutzerhandbuch Digitale Planübungsplatte.pdf');
const STAND = '01.01.2027';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto('file://' + QUELLE, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'handbuch-'));
  const titel = path.join(tmp, 'titel.pdf'), inhalt = path.join(tmp, 'inhalt.pdf');
  // Titelseite randlos und ohne Kopf- und Fußzeile
  const randlos = await page.addStyleTag({ content: '@page{margin:0}' });
  await page.pdf({ path: titel, format: 'A4', printBackground: true, preferCSSPageSize: true, pageRanges: '1' });
  await randlos.evaluate(el => el.remove());
  // Inhalt mit Kopf- und Fußzeile (Titelseite ausgeblendet, Seitenzählung beginnt beim Inhalt)
  await page.addStyleTag({ content: '.titel{display:none!important}' });
  const stil = 'font-family:Arial,sans-serif;font-size:7.5pt;color:#5b6472;width:100%;padding:0 18mm;';
  const seiten = (path, name) => page.pdf({
    path,
    format: 'A4',
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: `<div style="${stil}text-align:right;letter-spacing:.08em;">DIGITALE PLANÜBUNGSPLATTE | ${name}</div>`,
    footerTemplate: `<div style="${stil}display:flex;justify-content:space-between;"><span>Ausbildung Freiwillige Feuerwehr · Stand: ${STAND}</span><span>Seite <span class="pageNumber"></span> von <span class="totalPages"></span></span></div>`
  });
  await seiten(inhalt, 'BENUTZERHANDBUCH');
  execFileSync('pdfunite', [titel, inhalt, ZIEL]);
  await page.goto('file://' + path.join(__dirname, 'Installationsanleitung.html'));
  await seiten(path.join(__dirname, '..', '..', 'Support', 'Installationsanleitung Digitale Planübungsplatte.pdf'), 'INSTALLATIONS- UND BETRIEBSANLEITUNG');
  fs.rmSync(tmp, { recursive: true, force: true });
  await browser.close();
  console.log('Benutzerhandbuch und Installationsanleitung erzeugt');
})();
