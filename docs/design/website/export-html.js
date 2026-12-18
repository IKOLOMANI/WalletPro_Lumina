// Export the WalletPro website as static HTML pages that open from a folder (no server, no JS app).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = 'http://127.0.0.1:4173';
const DIST = '/home/user/WalletPro_Lumina/apps/website/dist';
const OUT = process.argv[2];
const SLUGS = ['start-a-chama', 'three-official-approvals', 'group-loans', 'savings-interest-and-tax', 'running-a-transparent-chama', 'stay-safe-from-scams'];
const PAGES = [['/', 'index.html'], ['/products', 'products.html'], ['/resources', 'resources.html'], ['/about', 'about.html'], ['/contact', 'contact.html'], ['/privacy', 'privacy.html'], ['/terms', 'terms.html'], ['/missing-page', '404.html'], ...SLUGS.map((s) => [`/resources/${s}`, `guide-${s}.html`])];

// Map a site link to its exported file.
function localHref(href) {
  if (!href || /^(https?:|mailto:|tel:|#)/.test(href)) return href;
  const [pathAndQuery, hash] = href.split('#');
  const p = pathAndQuery.split('?')[0].replace(/\/$/, '') || '/';
  const found = PAGES.find(([route]) => route === p);
  const file = found ? found[1] : p === '/features' ? 'products.html' : p === '/faq' ? 'resources.html' : '404.html';
  return hash ? `${file}#${hash}` : file;
}

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'assets'), { recursive: true });
  // Copy built assets (CSS, fonts, images).
  for (const f of fs.readdirSync(path.join(DIST, 'assets'))) if (!f.endsWith('.js')) fs.copyFileSync(path.join(DIST, 'assets', f), path.join(OUT, 'assets', f));
  fs.cpSync(path.join(DIST, 'lovable-uploads'), path.join(OUT, 'lovable-uploads'), { recursive: true });
  for (const f of ['favicon.svg', 'favicon.ico', 'og-image.jpg']) fs.copyFileSync(path.join(DIST, f), path.join(OUT, f));
  // Fonts in the CSS use absolute /assets/ URLs; make them relative to the CSS file.
  for (const f of fs.readdirSync(path.join(OUT, 'assets')).filter((f) => f.endsWith('.css'))) {
    const p = path.join(OUT, 'assets', f);
    fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/url\(\/assets\//g, 'url(./'));
  }

  const b = await chromium.launch();
  const page = await (await b.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  // Capture the mobile menu once so the static pages can show it with a tiny script.
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menuHtml = await page.$eval('#mobile-menu', (el) => el.outerHTML);

  for (const [route, file] of PAGES) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    await page.waitForTimeout(300);
    let html = await page.evaluate((menu) => {
      document.querySelectorAll('script').forEach((s) => s.remove());
      document.querySelectorAll('link[rel="modulepreload"]').forEach((l) => l.remove());
      // Mobile menu: insert hidden, toggled by the script below.
      const header = document.querySelector('header');
      header.insertAdjacentHTML('afterend', menu);
      document.getElementById('mobile-menu').setAttribute('hidden', '');
      // Contact form: send through the visitor's email app without the React handler.
      const form = document.querySelector('form');
      if (form) { form.setAttribute('action', 'mailto:support@walletpro.com'); form.setAttribute('method', 'post'); form.setAttribute('enctype', 'text/plain'); }
      return '<!doctype html>\n' + document.documentElement.outerHTML;
    }, menuHtml);
    // Rewrite links and asset paths for a folder on disk.
    html = html
      .replace(/href="([^"]*)"/g, (m, h) => (h.startsWith('/assets/') || h.startsWith('/favicon') ? `href=".${h}"` : `href="${localHref(h)}"`))
      .replace(/src="\/(assets|lovable-uploads)\//g, 'src="./$1/')
      .replace(/content="\/og-image\.jpg"/g, 'content="./og-image.jpg"')
      .replace(/ crossorigin(="[^"]*")?/g, '');
    html = html.replace('</body>', `<script>
// Static export: open and close the mobile menu.
(function(){var b=document.querySelector('button[aria-controls="mobile-menu"]'),m=document.getElementById('mobile-menu');if(!b||!m)return;
b.addEventListener('click',function(){var o=m.hasAttribute('hidden');if(o){m.removeAttribute('hidden')}else{m.setAttribute('hidden','')}b.setAttribute('aria-expanded',o);b.setAttribute('aria-label',o?'Close menu':'Open menu');document.body.style.overflow=o?'hidden':''});})();
</script>
</body>`);
    fs.writeFileSync(path.join(OUT, file), html);
  }
  await b.close();
  console.log('exported', PAGES.length, 'pages to', OUT);
})();
