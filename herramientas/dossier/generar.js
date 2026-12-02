// Genera assets/docs/dossier-los-himnoticos.pdf a partir de dossier.html.
//
//   node herramientas/dossier/generar.js [carpeta para capturas de comprobación]
//
// Necesita Playwright con Chromium (`npm i playwright`). Todo lo que usa el dossier (tipografías,
// fotos, plano de escenario y logo) se lee del repositorio y se incrusta en la página antes de imprimirla.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const out = path.join(root, 'assets', 'docs', 'dossier-los-himnoticos.pdf');
const shots = process.argv[2];

const MIME = { '.woff2': 'font/woff2', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const dataUri = rel => {
  const file = path.join(root, rel);
  return `data:${MIME[path.extname(file)]};base64,${fs.readFileSync(file).toString('base64')}`;
};

// El logo se toma de los símbolos `logo-word` y `logo-jaleo` de la home, para no tener dos copias de los trazados
const home = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const logo = (home.match(/<symbol id="logo-word"[^>]*><path d="([^"]+)"/) || [])[1];
if (!logo) throw new Error('No se ha encontrado el símbolo logo-word en index.html');
const jaleo = (home.match(/<symbol id="logo-jaleo"[^>]*><path d="([^"]+)"/) || [])[1];
if (!jaleo) throw new Error('No se ha encontrado el símbolo logo-jaleo en index.html');

let html = fs.readFileSync(path.join(__dirname, 'dossier.html'), 'utf8');
html = html.replace(/\{\{data:([^}]+)\}\}/g, (_, rel) => dataUri(rel)).replace('{{logo}}', logo).replace('{{jaleo}}', jaleo);

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 } });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);

  const fonts = await page.evaluate(() => [...document.fonts].map(f => `${f.family.replace(/"/g, '')}:${f.status}`).join(', '));
  const images = await page.evaluate(() => `${[...document.images].filter(i => i.complete && i.naturalWidth).length}/${document.images.length}`);
  // cada página debe caber en su hoja: si el contenido se sale, se avisa
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.page')].map((p, i) => {
    const limit = (p.querySelector('.contact') || p.querySelector('.foot')).getBoundingClientRect().top;
    const last = Math.max(...[...p.children].filter(c => !c.matches('.foot, .contact, .format, .cover__bolt, .cover__meta, .cover__intro, .cover__text')).map(c => c.getBoundingClientRect().bottom), 0);
    return last > limit - 4 ? `página ${i + 1}: el contenido llega a ${Math.round(last)} px y el pie empieza en ${Math.round(limit)} px` : null;
  }).filter(Boolean));

  await page.pdf({ path: out, format: 'A4', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  if (shots) {
    const pages = await page.$$('.page');
    for (let i = 0; i < pages.length; i++) await pages[i].screenshot({ path: path.join(shots, `dossier-${i + 1}.png`) });
  }
  await browser.close();

  console.log(`fuentes: ${fonts} · imágenes: ${images} · ${Math.round(fs.statSync(out).size / 1024)} KB`);
  console.log(overflow.length ? 'AVISO · ' + overflow.join(' · ') : 'todas las páginas caben en su hoja');
})();
