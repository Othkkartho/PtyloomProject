/**
 * Browser E2E checks for terminal letter spacing and Korean IME input.
 *
 * Runs against the production bundle, so build first:
 *   npm --prefix frontend run build && npm --prefix frontend run test:e2e
 *
 * Environment:
 *   PTYLOOM_E2E_BROWSERS    Comma-separated engines (default: "chromium,webkit").
 *   PTYLOOM_E2E_ALLOW_SKIP  "1" skips engines that cannot launch instead of failing.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildEffectiveTerminalFontFamily } from '../src/utils/fontUtils.ts';

const DIST_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const SUPPORTED_BROWSERS = ['chromium', 'webkit'];
const ALLOW_SKIP = process.env.PTYLOOM_E2E_ALLOW_SKIP === '1';
const WAIT_TIMEOUT_MS = 15_000;

const ASCII_TEXT = 'abcdefghij0123456789';
const HANGUL_TEXT = '가나다라마바사아자차';
const MIXED_TEXT = '한글a가b나c다d';
const LIMITS = {
  ascii: { sigma: 0.35, maxDev: 0.75 },
  hangul: { sigma: 0.5, maxDev: 1.0 },
  /** Allowed mixed-string width error: the larger of a pixel floor and a ratio. */
  mixed: { px: 2, ratio: 0.03 },
};

/**
 * Playwright's WebKit on Windows snaps DOM rects to whole pixels, so a uniform 8.203px advance
 * reads as a mix of 8px and 9px. These limits allow only that 1px rounding.
 */
const SNAPPED_LIMITS = {
  ascii: { sigma: 0.5, maxDev: 1.05 },
  hangul: { sigma: 0.55, maxDev: 1.05 },
};

const RAW_CJK_STACK = "'Apple SD Gothic Neo', 'Malgun Gothic', Menlo, Consolas, monospace";

const IME_TEXT = '안녕하세요';
const IME_STEPS = [
  'ㅇ', '아', '안', '안ㄴ', '안녕', '안녕ㅎ', '안녕하', '안녕하ㅅ', '안녕하세',
  '안녕하세ㅇ', '안녕하세여', '안녕하세', '안녕하세요',
];
const INPUT_PROBE = '#ptyloom-ime-probe';
const XTERM_TEXTAREA = '.xterm-helper-textarea';

const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

/** Collects check outcomes for the final summary. */
class Report {
  results = [];

  add(browser, name, status, detail = '') {
    this.results.push({ browser, name, status, detail });
    console.log(`  [${status}] ${name}${detail ? ` - ${detail}` : ''}`);
  }

  /** Records a check whose body throws on failure and may return a detail string. */
  async check(browser, name, body) {
    try {
      this.add(browser, name, 'PASS', (await body()) ?? '');
    } catch (err) {
      this.add(browser, name, 'FAIL', errorText(err));
    }
  }
}

function errorText(err) {
  return err instanceof Error ? err.message : String(err);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** Formats text with its code points, so NFC and NFD forms can be told apart in logs. */
function describeText(text) {
  const points = [...text].map((c) => c.codePointAt(0).toString(16).toUpperCase());
  return `${JSON.stringify(text)} [${points.join(' ')}]`;
}

function assertExactText(actual, label) {
  assert(
    actual.normalize('NFC') === IME_TEXT,
    `${label}: dropped or duplicated characters: ${describeText(actual)}`
  );
  assert(actual === IME_TEXT, `${label}: not NFC: ${describeText(actual)}`);
}

// --- Static server -------------------------------------------------------------------------

function startStaticServer() {
  const server = http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const file = path.join(DIST_DIR, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(DIST_DIR + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, body) => {
      if (err) {
        res.writeHead(404).end();
        return;
      }
      const type = MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function stopServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

// --- Page setup ----------------------------------------------------------------------------

/** Runs in the page before the app loads. */
function installPageHooks() {
  // The WebGL renderer paints glyphs to a canvas. Without it xterm.js falls back to its DOM
  // renderer, whose per-character positions can be measured.
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...args) {
    return /webgl/.test(type) ? null : getContext.call(this, type, ...args);
  };

  // Terminal input is encoded right before it is written to the session, so this sees exactly
  // what a shell would receive.
  window.__e2eSent = [];
  const encode = TextEncoder.prototype.encode;
  TextEncoder.prototype.encode = function (text = '') {
    if (text && !text.startsWith('\x1b')) window.__e2eSent.push(text);
    return encode.call(this, text);
  };
}

async function openTerminal(page, url) {
  await page.goto(url);
  await page.waitForFunction(
    (selector) => {
      if (document.querySelector(selector)) return true;
      document.querySelector('.empty-state .btn-primary')?.click();
      return false;
    },
    XTERM_TEXTAREA,
    { timeout: WAIT_TIMEOUT_MS, polling: 250 }
  );
  // The prompt appears once the demo session is connected and accepts input.
  await page.waitForFunction(
    () => /\S/.test(document.querySelector('.xterm .xterm-rows')?.textContent ?? ''),
    undefined,
    { timeout: WAIT_TIMEOUT_MS }
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    // The app re-applies its font settings after preloading fonts for up to 350 ms.
    await new Promise((resolve) => setTimeout(resolve, 800));
    const input = document.createElement('input');
    input.id = 'ptyloom-ime-probe';
    input.style.cssText = 'position:fixed;left:0;top:0;width:240px;z-index:99999';
    document.body.appendChild(input);
  });
}

async function focusEmpty(page, selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    el.focus();
    el.value = '';
    if (document.activeElement !== el) throw new Error(`Could not focus ${sel}`);
    window.__e2eSent = [];
  }, selector);
}

/** Waits for terminal input to settle, then returns everything sent to the session. */
async function readSentText(page) {
  return page.evaluate(async () => {
    let previous = -1;
    // Keep watching after the first data, so a duplicated commit is caught as well.
    for (let quiet = 0, i = 0; i < 40 && quiet < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      const { length } = window.__e2eSent;
      quiet = length > 0 && length === previous ? quiet + 1 : 0;
      previous = length;
    }
    return window.__e2eSent.join('');
  });
}

// --- Check 1: letter spacing ---------------------------------------------------------------

/** Returns the x position and width of each character, measured with DOM ranges. */
function measureTextProbe({ text, fontFamily, fontSize }) {
  const span = document.createElement('span');
  span.textContent = text;
  span.style.cssText =
    'position:fixed;left:0;top:0;white-space:pre;visibility:hidden;' +
    'letter-spacing:0;font-kerning:none;font-weight:400';
  span.style.fontFamily = fontFamily;
  span.style.fontSize = fontSize;
  document.body.appendChild(span);
  try {
    return [...text].map((_, i) => {
      const range = document.createRange();
      range.setStart(span.firstChild, i);
      range.setEnd(span.firstChild, i + 1);
      const rect = range.getClientRects()[0];
      return rect ? { x: rect.left, width: rect.width } : null;
    });
  } finally {
    span.remove();
  }
}

/** Same as measureTextProbe, but with canvas text metrics. */
function measureCanvasProbe({ text, fontFamily, fontSize }) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${fontSize} ${fontFamily}`;
  ctx.fontKerning = 'none';
  return [...text].map((c, i) => ({
    x: ctx.measureText(text.slice(0, i)).width,
    width: ctx.measureText(c).width,
  }));
}

/** Prints text at the start of a live terminal row and measures its rendered characters. */
async function measureLiveRow(page, text) {
  await page.evaluate(
    ({ selector, payload }) => {
      const event = new Event('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { getData: () => payload } });
      const textarea = document.querySelector(selector);
      textarea.focus();
      textarea.dispatchEvent(event);
    },
    // The demo session echoes its input; the carriage return overwrites the prompt.
    { selector: XTERM_TEXTAREA, payload: `\r${text}` }
  );
  await page.waitForFunction(
    (expected) =>
      [...document.querySelectorAll('.xterm .xterm-rows > div')].some((row) =>
        row.textContent.startsWith(expected)
      ),
    text,
    { timeout: WAIT_TIMEOUT_MS }
  );
  return page.evaluate((expected) => {
    const row = [...document.querySelectorAll('.xterm .xterm-rows > div')].find((el) =>
      el.textContent.startsWith(expected)
    );
    const boxes = [];
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    while (boxes.length < expected.length && walker.nextNode()) {
      const node = walker.currentNode;
      for (let i = 0; i < node.length && boxes.length < expected.length; i += 1) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rect = range.getClientRects()[0];
        boxes.push(rect ? { x: rect.left, width: rect.width } : null);
      }
    }
    return boxes;
  }, text);
}

function advanceStats(boxes) {
  const advances = boxes.slice(1).map((box, i) => box.x - boxes[i].x);
  const mean = advances.reduce((sum, d) => sum + d, 0) / advances.length;
  const variance = advances.reduce((sum, d) => sum + (d - mean) ** 2, 0) / advances.length;
  return {
    mean,
    integerSnapped: advances.every((d) => Math.abs(d - Math.round(d)) < 1e-3),
    sigma: Math.sqrt(variance),
    maxDev: Math.max(...advances.map((d) => Math.abs(d - mean))),
  };
}

function totalWidth(boxes) {
  const last = boxes[boxes.length - 1];
  return last.x + last.width - boxes[0].x;
}

/** Derives the metrics and limit violations for one font and measuring method (DOM or canvas). */
function analyzeSpacing(label, method, { ascii, hangul, mixed }) {
  const problems = [];
  for (const [name, boxes] of Object.entries({ ascii, hangul, mixed })) {
    if (boxes.some((box) => !box || !(box.width > 0))) {
      problems.push(`${name}: some characters have no measurable box`);
    }
  }
  if (problems.length > 0) return { label, problems };

  const asciiStats = advanceStats(ascii);
  const hangulStats = advanceStats(hangul);
  const snapped = method === 'DOM' && asciiStats.integerSnapped;
  const limits = snapped ? SNAPPED_LIMITS : LIMITS;
  for (const [name, stats] of [['ascii', asciiStats], ['hangul', hangulStats]]) {
    for (const key of ['sigma', 'maxDev']) {
      if (!(stats[key] <= limits[name][key])) {
        problems.push(`${name} ${key} ${stats[key].toFixed(3)}px > ${limits[name][key]}px`);
      }
    }
  }
  const asciiCount = [...MIXED_TEXT].filter((c) => c.charCodeAt(0) < 0x80).length;
  const hangulCount = MIXED_TEXT.length - asciiCount;
  const expected = asciiCount * asciiStats.mean + hangulCount * hangulStats.mean;
  const mixedError = totalWidth(mixed) - expected;
  const tolerance = Math.max(LIMITS.mixed.px, expected * LIMITS.mixed.ratio);
  if (!(Math.abs(mixedError) <= tolerance)) {
    problems.push(
      `mixed width is off by ${mixedError.toFixed(2)}px from the expected ` +
        `${expected.toFixed(2)}px (tolerance ${tolerance.toFixed(2)}px)`
    );
  }
  const note = snapped ? '(integer-snapped)' : '';
  return { label, problems, note, asciiStats, hangulStats, mixedError };
}

function describeProblems({ problems, note }) {
  return [problems.join('; ') || 'uniform', note].filter(Boolean).join(' ');
}

function printMetricsTable(browser, rows) {
  const px = (value) => (value === undefined ? 'n/a' : value.toFixed(3));
  console.table(
    rows.map(({ label, asciiStats, hangulStats, mixedError }) => ({
      browser,
      font: label,
      'ascii mean': px(asciiStats?.mean),
      'ascii σ': px(asciiStats?.sigma),
      'ascii maxDev': px(asciiStats?.maxDev),
      'hangul mean': px(hangulStats?.mean),
      'hangul σ': px(hangulStats?.sigma),
      'hangul maxDev': px(hangulStats?.maxDev),
      'hangul/ascii': asciiStats ? px(hangulStats.mean / asciiStats.mean) : 'n/a',
      'mixed error': px(mixedError),
    }))
  );
}

async function measureAll(measure) {
  return {
    ascii: await measure(ASCII_TEXT),
    hangul: await measure(HANGUL_TEXT),
    mixed: await measure(MIXED_TEXT),
  };
}

async function runSpacingChecks(page, browser, report) {
  // .xterm itself only has the stylesheet default; the configured font is set on the rows.
  const live = await page.evaluate(() => {
    const style = getComputedStyle(document.querySelector('.xterm .xterm-rows'));
    return { fontFamily: style.fontFamily, fontSize: style.fontSize };
  });
  console.log(`  Terminal font: ${live.fontSize} ${live.fontFamily}`);

  // Use the host platform: Playwright's WebKit claims to be a Mac on every OS.
  const platform = { darwin: 'mac', win32: 'win' }[process.platform] ?? 'linux';
  const anchored = (font) =>
    buildEffectiveTerminalFontFamily(font, undefined, true, { platform });
  const probes = [
    { label: 'terminal font', fontFamily: live.fontFamily, enforced: true },
    { label: 'Apple SD Gothic Neo (app stack)', fontFamily: anchored('Apple SD Gothic Neo'), enforced: true },
    { label: 'Malgun Gothic (app stack)', fontFamily: anchored('Malgun Gothic'), enforced: true },
    // Proportional Latin glyphs are expected where the first two fonts exist. The app never
    // renders this order, so it only shows what the monospace anchor prevents.
    { label: 'raw CJK stack (info only)', fontFamily: RAW_CJK_STACK, enforced: false },
  ];

  const rows = [];
  await report.check(browser, '1 letter spacing: live terminal rows', async () => {
    const row = analyzeSpacing(
      'live terminal rows',
      'DOM',
      await measureAll((text) => measureLiveRow(page, text))
    );
    rows.push(row);
    assert(row.problems.length === 0, describeProblems(row));
    return row.note;
  });
  for (const { label, fontFamily, enforced } of probes) {
    for (const [method, measure] of [['DOM', measureTextProbe], ['canvas', measureCanvasProbe]]) {
      const name = `1 letter spacing: ${label}, ${method}`;
      const run = async () => {
        const row = analyzeSpacing(
          `${label}, ${method}`,
          method,
          await measureAll((text) =>
            page.evaluate(measure, { text, fontFamily, fontSize: live.fontSize })
          )
        );
        rows.push(row);
        return row;
      };
      if (enforced) {
        await report.check(browser, name, async () => {
          const row = await run();
          assert(row.problems.length === 0, describeProblems(row));
          return row.note;
        });
      } else {
        report.add(browser, name, 'INFO', describeProblems(await run()));
      }
    }
  }
  printMetricsTable(browser, rows);
}

// --- Check 2: Korean IME -------------------------------------------------------------------

/** 2A: drives Chromium's real IME pipeline. */
async function composeWithCdp(page, cdp, selector) {
  await focusEmpty(page, selector);
  // Every keystroke of a real IME is reported as a key with code 229.
  const withImeKey = async (action) => {
    const key = { key: 'Process', windowsVirtualKeyCode: 229 };
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
    await action();
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
  };
  for (const text of IME_STEPS) {
    await withImeKey(() =>
      cdp.send('Input.imeSetComposition', {
        text,
        selectionStart: text.length,
        selectionEnd: text.length,
      })
    );
  }
  await withImeKey(() => cdp.send('Input.insertText', { text: IME_TEXT }));
}

/** 2B: dispatches a standard composition and returns the value right before it ends. */
function composeWithEvents({ selector, steps, finalText }) {
  const el = document.querySelector(selector);
  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  const fire = (Type, type, init) =>
    el.dispatchEvent(new Type(type, { bubbles: true, composed: true, ...init }));
  return (async () => {
    const before = el.value;
    for (const [i, data] of steps.entries()) {
      fire(KeyboardEvent, 'keydown', { key: 'Process', keyCode: 229, isComposing: i > 0 });
      if (i === 0) fire(CompositionEvent, 'compositionstart', { data: '' });
      const input = { data, inputType: 'insertCompositionText', isComposing: true };
      fire(InputEvent, 'beforeinput', { ...input, cancelable: true });
      fire(CompositionEvent, 'compositionupdate', { data });
      el.value = before + data;
      fire(InputEvent, 'input', input);
      await nextTask();
    }
    const snapshot = el.value.slice(before.length);
    fire(CompositionEvent, 'compositionend', { data: finalText });
    return snapshot;
  })();
}

/**
 * 2C: types like the WebKit 2-set IME, which replaces the syllable in place without any
 * composition events. Values stay decomposed (NFD) as macOS may deliver them.
 */
function typeWithReplacements({ selector, text }) {
  const el = document.querySelector(selector);
  const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));
  return (async () => {
    let done = '';
    for (const syllable of text) {
      const jamo = [...syllable.normalize('NFD')];
      for (let count = 1; count <= jamo.length; count += 1) {
        const data = jamo.slice(0, count).join('');
        const inputType = count === 1 ? 'insertText' : 'insertReplacementText';
        const common = { bubbles: true, composed: true };
        el.dispatchEvent(
          new KeyboardEvent('keydown', { ...common, key: 'Process', keyCode: 229 })
        );
        el.value = done + data;
        el.dispatchEvent(new InputEvent('input', { ...common, data, inputType }));
        await nextTask();
      }
      done += jamo.join('');
    }
    return el.value;
  })();
}

async function runImeChecks(page, context, browser, report, pageErrors) {
  const readInput = () => page.evaluate((sel) => document.querySelector(sel).value, INPUT_PROBE);

  if (browser === 'chromium') {
    const cdp = await context.newCDPSession(page);
    await report.check(browser, '2A CDP IME: input', async () => {
      await composeWithCdp(page, cdp, INPUT_PROBE);
      assertExactText(await readInput(), 'input.value');
    });
    await report.check(browser, '2A CDP IME: xterm', async () => {
      await composeWithCdp(page, cdp, XTERM_TEXTAREA);
      assertExactText(await readSentText(page), 'terminal input');
    });
  }

  const composition = { steps: IME_STEPS, finalText: IME_TEXT };
  await report.check(browser, '2B composition events: input', async () => {
    await focusEmpty(page, INPUT_PROBE);
    await page.evaluate(composeWithEvents, { selector: INPUT_PROBE, ...composition });
    assertExactText(await readInput(), 'input.value');
  });
  await report.check(browser, '2B composition events: xterm', async () => {
    await focusEmpty(page, XTERM_TEXTAREA);
    const snapshot = await page.evaluate(composeWithEvents, {
      selector: XTERM_TEXTAREA,
      ...composition,
    });
    assertExactText(snapshot, 'textarea before compositionend');
    assertExactText(await readSentText(page), 'terminal input');
  });

  await report.check(browser, '2C NFD replacement: input', async () => {
    const errorsBefore = pageErrors.length;
    await focusEmpty(page, INPUT_PROBE);
    await page.evaluate(typeWithReplacements, { selector: INPUT_PROBE, text: IME_TEXT });
    assertExactText((await readInput()).normalize('NFC'), 'input.value');
    assert(pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join('; '));
  });
  // Only macOS WebKit types this way, and the app handles it only there.
  const isMacWebKit = await page.evaluate(
    () => /Macintosh.*AppleWebKit/.test(navigator.userAgent) &&
      !/Chrome|Chromium|Edg/.test(navigator.userAgent)
  );
  if (isMacWebKit) {
    await report.check(browser, '2C NFD replacement: xterm', async () => {
      const errorsBefore = pageErrors.length;
      await focusEmpty(page, XTERM_TEXTAREA);
      await page.evaluate(typeWithReplacements, { selector: XTERM_TEXTAREA, text: IME_TEXT });
      // The last syllable stays pending until another key commits it.
      await page.keyboard.press('Enter');
      const sent = await readSentText(page);
      assert(sent.endsWith('\r'), `Enter was not sent: ${describeText(sent)}`);
      assertExactText(sent.slice(0, -1), 'terminal input');
      assert(pageErrors.length === errorsBefore, pageErrors.slice(errorsBefore).join('; '));
    });
  } else {
    report.add(browser, '2C NFD replacement: xterm', 'INFO', 'not run, needs a macOS WebKit UA');
  }
}

// --- Runner --------------------------------------------------------------------------------

async function runBrowser(browserType, name, url, report) {
  console.log(`\n=== ${name} ===`);
  let browser;
  try {
    browser = await browserType.launch({ headless: true });
  } catch (err) {
    report.add(name, 'launch', ALLOW_SKIP ? 'SKIP' : 'FAIL', errorText(err));
    return;
  }
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(errorText(err)));
    await page.addInitScript(installPageHooks);
    await openTerminal(page, url);
    await runSpacingChecks(page, name, report);
    await runImeChecks(page, context, name, report, pageErrors);
    await report.check(name, 'no unhandled page errors', () => {
      assert(pageErrors.length === 0, pageErrors.join('; '));
    });
  } catch (err) {
    report.add(name, 'run', 'FAIL', errorText(err));
  } finally {
    await browser.close();
  }
}

function requestedBrowsers() {
  const names = (process.env.PTYLOOM_E2E_BROWSERS || SUPPORTED_BROWSERS.join(','))
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const unknown = names.filter((name) => !SUPPORTED_BROWSERS.includes(name));
  assert(unknown.length === 0, `Unsupported PTYLOOM_E2E_BROWSERS: ${unknown.join(', ')}`);
  assert(names.length > 0, 'PTYLOOM_E2E_BROWSERS lists no browser');
  return [...new Set(names)];
}

async function main() {
  const names = requestedBrowsers();
  assert(
    fs.existsSync(path.join(DIST_DIR, 'index.html')),
    `${DIST_DIR} is missing. Run "npm --prefix frontend run build" first.`
  );
  let playwright;
  try {
    playwright = await import('playwright');
  } catch (err) {
    throw new Error(`Playwright is not installed: ${errorText(err)}`);
  }

  const report = new Report();
  const server = await startStaticServer();
  try {
    const url = `http://127.0.0.1:${server.address().port}/?preview=demo`;
    for (const name of names) {
      await runBrowser(playwright[name], name, url, report);
    }
  } finally {
    await stopServer(server);
  }

  console.log('\n=== Summary ===');
  for (const { browser, name, status, detail } of report.results) {
    const showDetail = detail && status !== 'PASS';
    console.log(`${status}  ${browser}  ${name}${showDetail ? ` - ${detail}` : ''}`);
  }
  const count = (status) => report.results.filter((r) => r.status === status).length;
  console.log(`${count('PASS')} passed, ${count('FAIL')} failed, ${count('SKIP')} skipped`);
  // A run that skipped every browser has verified nothing.
  return count('FAIL') === 0 && count('PASS') > 0;
}

try {
  process.exitCode = (await main()) ? 0 : 1;
} catch (err) {
  console.error(`E2E run failed: ${errorText(err)}`);
  process.exitCode = 1;
}
