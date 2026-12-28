// Draws server-icon.png and bot-avatar.png (1024x1024) from icons.html, with a Chromium browser:
//   PLAYWRIGHT=/path/to/node_modules BROWSER=/usr/bin/chromium node tools/discord/render-icons.mjs
import { createRequire } from 'node:module';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../../', import.meta.url), here = new URL('./', import.meta.url);
const { chromium } = createRequire(process.env.PLAYWRIGHT ? process.env.PLAYWRIGHT + '/' : import.meta.url)('playwright');
const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER ? { executablePath: process.env.BROWSER } : {}) });
const page = await browser.newPage();
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
await page.route('http://icons.local/**', (r) => {               // the fonts come from web/fonts
  const f = new URL('.' + new URL(r.request().url()).pathname, root);
  if (!existsSync(f)) return r.fulfill({ status: 404 });
  return r.fulfill({ body: readFileSync(f), contentType: f.pathname.endsWith('.html') ? 'text/html' : 'font/woff2' });
});
await page.goto('http://icons.local/tools/discord/icons.html');
for (const [name, file] of [['server', 'server-icon.png'], ['bot', 'bot-avatar.png']]) {
  const url = await page.evaluate((n) => window.draw(n), name);
  writeFileSync(new URL(file, here), Buffer.from(url.split(',')[1], 'base64'));
  console.log(file);
}
await browser.close();
