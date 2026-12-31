import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Opens one portal page in a headless local browser and returns the value of `script`
// as soon as it is not null. Needs Chrome or Edge and Node.js 22+. No npm package is used.
// Set BROWSER_PATH for a browser in another folder.
const candidates = [
  process.env.BROWSER_PATH,
  ...[process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean)
    .flatMap(dir => [join(dir, 'Google/Chrome/Application/chrome.exe'), join(dir, 'Microsoft/Edge/Application/msedge.exe')]),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
];

export async function readPage(url, cookie, script) {
  const program = candidates.find(path => path && existsSync(path));
  assert.ok(program, 'Chrome or Edge is required. Set BROWSER_PATH if it is in another folder.');
  assert.ok(globalThis.WebSocket, 'Node.js 22 or newer is required for this test.');
  const profile = mkdtempSync(join(tmpdir(), 'campusops-page-'));
  const browser = spawn(program, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise(resolve => { browser.once('exit', resolve); browser.once('error', resolve); });
  let socket;
  try {
    const portFile = join(profile, 'DevToolsActivePort');
    let port;
    for (let i = 0; i < 75 && !port; i++) {
      port = existsSync(portFile) && readFileSync(portFile, 'utf8').split('\n')[0].trim();
      if (!port) await delay(200);
    }
    assert.ok(port, 'the browser did not start');
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    socket = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to the browser')); });
    let last = 0;
    const waiting = new Map();
    socket.onmessage = event => {
      const message = JSON.parse(event.data);
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    };
    const send = async (method, params) => {
      const answer = await new Promise(resolve => {
        waiting.set(++last, resolve);
        socket.send(JSON.stringify({ id: last, method, params }));
      });
      assert.ok(!answer.error, method + ': ' + answer.error?.message);
      return answer.result;
    };
    const [name, value] = [cookie.slice(0, cookie.indexOf('=')), cookie.slice(cookie.indexOf('=') + 1)];
    await send('Network.setCookie', { name, value, url: new URL(url).origin, httpOnly: true });
    await send('Page.navigate', { url });
    for (let i = 0; i < 50; i++) {
      const { result } = await send('Runtime.evaluate', { expression: script, returnByValue: true });
      if (result.value) return result.value;
      await delay(200);
    }
    assert.fail('the page did not show the expected content');
  } finally {
    socket?.close();
    browser.kill();
    await Promise.race([exited, delay(5000)]);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* the temporary folder may still be in use */ }
  }
}
