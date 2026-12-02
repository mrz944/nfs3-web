// Headless browser smoke test for the web build (dev only).
//   node tools/webtest.mjs [url] [seconds] [outdir]
// Launches Playwright's Chromium with remote debugging, logs console output,
// saves a screenshot every 5 s, and can send keys: KEYS="12:Enter,20:Enter"
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const url = process.argv[2] || 'http://localhost:8080/?devimport&autostart';
const secs = Number(process.argv[3] || 60);
const out = resolve(process.argv[4] || 'build/webtest');
if (!Number.isInteger(secs) || secs < 1) throw new Error('The timeout must be a positive number of seconds');

function browserPath() {
  const pw = homedir() + '/.cache/ms-playwright';
  const cdir = readdirSync(pw).filter((d) => /^chromium-\d+$/.test(d)).sort().at(-1);
  if (!cdir) throw new Error('Install Playwright Chromium or set CHROME to a Chromium executable');
  return `${pw}/${cdir}/chrome-linux64/chrome`;
}

const exe = process.env.CHROME || browserPath();
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + out + '/profile',
  '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required',
  '--no-first-run', '--window-size=1280,960'], { stdio: ['ignore', 'ignore', 'pipe'] });
let spawnError, stderr = '';
chrome.on('error', (err) => { spawnError = err; });
chrome.stderr.on('data', (data) => { stderr = (stderr + data).slice(-2000); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let sock;

async function openBrowser() {
  let address;
  for (let i = 0; i < 50 && !address; i++) {
    await sleep(200);
    if (spawnError) throw spawnError;
    if (chrome.exitCode !== null || chrome.signalCode !== null) break;
    try {
      const [port, path] = readFileSync(out + '/profile/DevToolsActivePort', 'utf8').trim().split('\n');
      if (port && path) address = `ws://127.0.0.1:${port}${path}`;
    } catch {}
  }
  if (!address) throw new Error(`Chrome did not start\n${stderr.trim()}`);
  sock = new WebSocket(address);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome debugger did not connect')), 5000);
    sock.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    sock.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Chrome debugger connection failed')); }, { once: true });
  });
}

let id = 0;
const pending = new Map();
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const command = ++id;
    const timer = setTimeout(() => {
      pending.delete(command);
      reject(new Error(`Chrome did not respond to ${method}`));
    }, 5000);
    pending.set(command, (msg) => {
      clearTimeout(timer);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message}`));
      else resolve(msg.result);
    });
    try {
      sock.send(JSON.stringify({ id: command, method, params, ...(sessionId ? { sessionId } : {}) }));
    } catch (error) {
      clearTimeout(timer);
      pending.delete(command);
      reject(error);
    }
  });
}

const t0 = Date.now();
const ts = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6);
const autoAttach = { autoAttach: true, waitForDebuggerOnStart: true, flatten: true };
let debuggerError;
async function watchWorker({ sessionId, targetInfo }) {
  // Workers can exit before the debugger finishes attaching, so they are not required for the smoke test.
  try {
    if (targetInfo.type === 'worker' || targetInfo.type === 'iframe') {
      await send('Runtime.enable', {}, sessionId);
      await send('Target.setAutoAttach', autoAttach, sessionId);
    }
  } catch (err) { if (process.env.CDP_DEBUG) console.error(err.message); }
  finally { await send('Runtime.runIfWaitingForDebugger', {}, sessionId).catch(() => {}); }
}
function onMessage(event) {
  const msg = JSON.parse(event.data);
  if (process.env.CDP_DEBUG) console.log('<<', String(event.data).slice(0, 200));
  const respond = pending.get(msg.id);
  if (respond) { pending.delete(msg.id); respond(msg); return; }
  const p = msg.params || {};
  if (msg.method === 'Runtime.consoleAPICalled') console.log(ts(), p.args.map((a) => a.value ?? a.description).join(' '));
  else if (msg.method === 'Runtime.exceptionThrown') console.log(ts(), 'EXCEPTION', p.exceptionDetails.exception?.description || p.exceptionDetails.text);
  else if (msg.method === 'Target.attachedToTarget') void watchWorker(p);
  else if (msg.method === 'Inspector.targetCrashed') debuggerError = new Error('Chrome tab crashed');
}

try {
  await openBrowser();
  sock.addEventListener('message', onMessage);
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: page } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, page);
  await send('Runtime.enable', {}, page);
  await send('Target.setAutoAttach', autoAttach, page);
  const navigation = await send('Page.navigate', { url }, page);
  if (navigation.errorText) throw new Error(navigation.errorText);

  const keys = (process.env.KEYS || '').split(',').filter(Boolean).map((k) => { const [t, key] = k.split(':'); return { t: Number(t), key }; });
  const codes = { Enter: 13, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Space: 32 };
  let rendered = false, status = '';
  for (let s = 1; s <= secs; s++) {
    await sleep(1000);
    if (debuggerError) throw debuggerError;
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression: `(() => {
        const log = document.getElementById('log')?.textContent || '';
        const status = document.getElementById('status')?.textContent || '';
        const error = log.split('\\n').find(line => /^\\s*[\\d.]+\\s+(ABORT\\b|ERROR game exited, code)/.test(line));
        return { error, status, rendered: document.getElementById('screen')?.style.display === 'block' &&
          document.getElementById('loading')?.hidden === true };
      })()`,
      returnByValue: true,
    }, page);
    if (exceptionDetails) throw new Error('Could not read the game startup state');
    status = result.value.status;
    if (result.value.error || /^(Failed to start:|No recompiled build found|WebGL2 is not available)/.test(status)) {
      throw new Error((result.value.error || status).trim());
    }
    rendered ||= result.value.rendered;

    for (const k of keys.filter((k) => k.t === s)) {
      const vk = codes[k.key] ?? k.key.charCodeAt(0);
      for (const type of ['rawKeyDown', 'keyUp']) {
        await send('Input.dispatchKeyEvent', { type, code: k.key.length === 1 ? 'Key' + k.key : k.key, key: k.key, windowsVirtualKeyCode: vk }, page);
        await sleep(80);
      }
      console.log(ts(), 'sent key', k.key);
    }
    if (s % 5 === 0) {
      const r = await send('Page.captureScreenshot', { format: 'png' }, page);
      writeFileSync(`${out}/shot-${String(s).padStart(3, '0')}.png`, Buffer.from(r.data, 'base64'));
    }
  }
  if (!rendered) throw new Error(`The game never rendered within ${secs} seconds.${status ? ' Page status: ' + status : ''}`);
  console.log(ts(), 'game rendered');
} catch (err) {
  console.error(`Smoke test failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  sock?.close();
  chrome.kill();
}
