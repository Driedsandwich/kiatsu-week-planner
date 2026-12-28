import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

process.env.TZ = 'UTC';
const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), (match) => match[1]);
const flush = () => new Promise(setImmediate);

function forecast(dates, timezone = 'Asia/Tokyo') {
  const time = dates.flatMap((date) =>
    Array.from({ length: 24 }, (_, i) => date + 'T' + String(i).padStart(2, '0') + ':00')
  );
  return {
    timezone, utc_offset_seconds: timezone === 'Asia/Tokyo' ? 32400 : 0,
    hourly: { time, surface_pressure: time.map(() => 1008) }
  };
}

function openPage(at, responses, { protocol = 'https:', search = '' } = {}) {
  let now = Date.parse(at);
  class Clock extends Date {
    constructor(value = now) { super(value); }
    static now() { return now; }
  }
  const requests = [];
  const storage = new Map();
  const elements = new Map();
  const pageEvents = new Map();
  const timers = new Map();
  let nextTimer = 0;
  function element() {
    const handlers = new Map();
    let text = '';
    return {
      nodeType: 1, value: '', hidden: false, className: '', classList: { add() {} },
      children: [], attributes: {}, parentNode: null,
      get textContent() { return text + this.children.map((child) => child.textContent).join(''); },
      set textContent(value) { text = value; this.children = []; },
      append(...children) {
        children.forEach((child) => { child.parentNode = this; });
        this.children.push(...children);
      },
      remove() {
        this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
      },
      setAttribute(name, value) { this.attributes[name] = value; },
      addEventListener(name, callback) { handlers.set(name, callback); },
      click() { handlers.get('click')?.(); }
    };
  }
  const document = {
    createElement: element, createElementNS: element,
    createTextNode(text) { const node = element(); node.textContent = text; return node; },
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, element());
      return elements.get(selector);
    },
    addEventListener(name, callback) { pageEvents.set(name, callback); }
  };
  const context = createContext({
    Date: Clock, document, URLSearchParams, AbortController,
    location: { protocol, search },
    localStorage: {
      setItem: (key, value) => storage.set(key, value),
      getItem: (key) => storage.get(key) ?? null,
      removeItem: (key) => storage.delete(key)
    },
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    addEventListener() {},
    fetch(url, options) {
      requests.push({ url, options });
      const body = responses[requests.length - 1];
      assert.ok(body, '予報の作り物が要ります');
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    }
  });
  context.window = context;
  for (const script of scripts) runInContext(script, context);
  return {
    requests, get: document.querySelector,
    inDays(className) {
      const descendants = (node) => node.children.flatMap((child) => [child, ...descendants(child)]);
      return descendants(document.querySelector('#days')).filter((node) => node.className === className);
    },
    resume(at) { now = Date.parse(at); pageEvents.get('visibilitychange')?.(); },
    advance(at) {
      now = Date.parse(at);
      for (const [id, timer] of timers) {
        if (timer.at <= now) { timers.delete(id); timer.callback(); }
      }
    }
  };
}

test('端末では日曜でも、東京で月曜になったら新しい週を開く', async () => {
  const page = openPage('2026-11-08T15:05:00Z', [forecast(['2026-11-08', '2026-11-09'])]);
  await flush();
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
  assert.match(page.get('#srcChip').textContent, /Open-Meteo/);
  assert.equal(page.requests[0].options.cache, 'no-store');
});

test('今日以降に使える日がない予報を、取得成功として表示しない', async () => {
  const page = openPage('2026-11-09T01:00:00Z', [forecast(['2026-11-04', '2026-11-05'])]);
  await flush();
  assert.match(page.get('#srcChip').textContent, /予報を読めなかった/);
  assert.equal(page.get('#loadReal').hidden, false);
});

test('今日の値も含むが、取得範囲の先頭が古い予報を断る', async () => {
  const dates = Array.from({ length: 13 }, (_, i) => '2026-11-' + String(i + 2).padStart(2, '0'));
  const page = openPage('2026-11-09T01:00:00Z', [forecast(dates)]);
  await flush();
  assert.match(page.get('#srcChip').textContent, /予報を読めなかった/);
});

test('東京時間で返っていない予報を、同じ日付の東京の気圧として扱わない', async () => {
  const page = openPage('2026-11-09T01:00:00Z', [forecast(['2026-11-08', '2026-11-09'], 'GMT')]);
  await flush();
  assert.match(page.get('#srcChip').textContent, /予報を読めなかった/);
});

test('東京の日付が変わってから画面に戻ると、今週と予報を更新する', async () => {
  const page = openPage('2026-11-08T14:55:00Z', [
    forecast(['2026-11-07', '2026-11-08']),
    forecast(['2026-11-08', '2026-11-09'])
  ]);
  await flush();
  assert.match(page.get('#weekLabel').textContent, /^11月2日/);
  page.resume('2026-11-08T15:05:00Z');
  await flush();
  assert.equal(page.requests.length, 2);
  assert.match(page.get('#srcChip').textContent, /Open-Meteo/);
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
});

test('東京の日付が変わっても、明示的に開いた別の週を維持する', async () => {
  const page = openPage('2026-11-08T14:55:00Z', [
    forecast(['2026-11-07', '2026-11-08']),
    forecast(['2026-11-08', '2026-11-09'])
  ]);
  await flush();
  page.get('#next').click();
  page.get('#next').click();
  page.resume('2026-11-08T15:05:00Z');
  await flush();
  assert.equal(page.requests.length, 2);
  assert.match(page.get('#weekLabel').textContent, /^11月16日/);
});

test('画面を開いたままでも、日本時間の午前 0 時に日付と予報を更新する', async () => {
  const page = openPage('2026-11-08T14:55:00Z', [
    forecast(['2026-11-07', '2026-11-08']),
    forecast(['2026-11-08', '2026-11-09'])
  ]);
  await flush();
  page.advance('2026-11-08T14:59:59Z');
  assert.equal(page.requests.length, 1);
  page.advance('2026-11-08T15:00:00Z');
  await flush();
  assert.equal(page.requests.length, 2);
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
});

test('日付が変わる前の遅い返答で、新しい日の予報を上書きしない', async () => {
  /** @type {(value: ReturnType<typeof forecast>) => void} */
  let respond = () => { throw new Error('予報の返答を待っていません'); };
  const late = new Promise((resolve) => { respond = resolve; });
  const page = openPage('2026-11-08T14:59:59Z', [
    late, forecast(['2026-11-08', '2026-11-09'])
  ]);
  page.advance('2026-11-08T15:00:00Z');
  await flush();
  assert.equal(page.requests.length, 2);
  respond(forecast(['2026-11-07', '2026-11-08']));
  await flush();
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
  assert.match(page.get('#srcChip').textContent, /Open-Meteo/);
});


test('選んだ週が今週になっても、次の月曜に勝手に別の週へ移らない', () => {
  const page = openPage('2026-11-08T14:55:00Z', [], { protocol: 'file:', search: '?sample=1' });
  page.get('#next').click();
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
  page.resume('2026-11-08T15:05:00Z');
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
  page.resume('2026-11-15T15:05:00Z');
  assert.match(page.get('#weekLabel').textContent, /^11月9日/);
  page.get('#thisWeek').click();
  page.resume('2026-11-22T15:05:00Z');
  assert.match(page.get('#weekLabel').textContent, /^11月23日/);
});

test('選んだ週の見本の周期とずらす案は、東京で月曜になっても同じ', () => {
  const page = openPage('2026-11-08T14:55:00Z', [], { protocol: 'file:', search: '?sample=1' });
  page.get('#next').click();
  const week = page.get('#weekLabel').textContent;
  const band = page.get('#band').textContent;
  const recommendation = page.get('#recoText').textContent;
  assert.match(recommendation, /曜にずらす案/);
  page.advance('2026-11-08T15:00:00Z');
  assert.equal(page.get('#weekLabel').textContent, week);
  assert.equal(page.get('#band').textContent, band);
  assert.equal(page.get('#recoText').textContent, recommendation);
});

test('見本から実際の予報を読み始めても、表示中のずらす案を閉じない', () => {
  const page = openPage('2026-11-09T01:00:00Z', [Promise.resolve(forecast(['2026-11-08', '2026-11-09']))],
    { protocol: 'file:' });
  page.inDays('shift')[0].click();
  assert.equal(page.inDays('shift')[0].attributes['aria-expanded'], 'true');
  page.get('#loadReal').click();
  assert.equal(page.requests.length, 1);
  assert.equal(page.inDays('shift')[0].attributes['aria-expanded'], 'true');
});

test('見本の同じ週で日付が変わっても、ずらす案を開いたまま今日の印が移る', () => {
  const page = openPage('2026-11-09T14:59:59Z', [], { protocol: 'file:', search: '?sample=1' });
  page.inDays('shift')[0].click();
  assert.equal(page.inDays('today')[0].parentNode.textContent, '11/9今日');
  page.advance('2026-11-09T15:00:00Z');
  assert.equal(page.inDays('shift')[0].attributes['aria-expanded'], 'true');
  assert.equal(page.inDays('today')[0].parentNode.textContent, '11/10今日');
});

test('今日以降の気圧が欠けても、今日まで届いた予報の過去の値を表示する', async () => {
  const body = forecast(['2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10']);
  body.hourly.surface_pressure.fill(null, 48);
  const page = openPage('2026-11-09T01:00:00Z', [body]);
  await flush();
  assert.match(page.get('#srcChip').textContent, /Open-Meteo/);
  assert.match(page.get('#chart').attributes['aria-label'], /月 なし/);
  page.get('#prev').click();
  assert.match(page.get('#chart').attributes['aria-label'], /土 1008、日 1008/);
});
