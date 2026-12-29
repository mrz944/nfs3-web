// Photographs banner.html, one loop of 32 frames, and joins them into docs/screenshots/banner.webp:
//   PLAYWRIGHT=/path/to/node_modules BROWSER=/usr/bin/chromium node docs/banner.mjs
// (needs python3 with Pillow for the animated WebP)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url), N = 32, MS = 100;
const { chromium } = createRequire(process.env.PLAYWRIGHT ? process.env.PLAYWRIGHT + '/' : import.meta.url)('playwright');
const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER ? { executablePath: process.env.BROWSER } : {}) });
const page = await browser.newPage(), dir = mkdtempSync(join(tmpdir(), 'banner-'));
page.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
await page.route('http://banner.local/**', (r) => {             // the fonts come from web/fonts
  const f = new URL('.' + new URL(r.request().url()).pathname, root);
  if (!existsSync(f)) return r.fulfill({ status: 404 });
  return r.fulfill({ body: readFileSync(f), contentType: f.pathname.endsWith('.html') ? 'text/html' : 'font/woff2' });
});
try {
  await page.goto('http://banner.local/docs/banner.html');
  await page.evaluate(() => window.ready);
  for (let i = 0; i < N; i++) writeFileSync(join(dir, `${String(i).padStart(2, '0')}.png`), Buffer.from((await page.evaluate((t) => window.frame(t), i / N)).split(',')[1], 'base64'));
  execFileSync('python3', ['-I', '-c', `
import sys, glob
from PIL import Image
f = [Image.open(p).convert('RGB') for p in sorted(glob.glob(sys.argv[1] + '/*.png'))]
f[0].save(sys.argv[2], save_all=True, append_images=f[1:], duration=${MS}, loop=0, lossless=True, quality=100, method=4)`,
  dir, fileURLToPath(new URL('docs/screenshots/banner.webp', root))], { stdio: 'inherit' });
} finally { await browser.close(); rmSync(dir, { recursive: true, force: true }); }
