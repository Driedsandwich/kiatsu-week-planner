import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const html = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8');
const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), (match) => match[1]);
const flush = () => new Promise(setImmediate);

class Clock extends Date {
  constructor(value = Date.parse('2026-11-09T12:00:00Z')) { super(value); }
  static now() { return Date.parse('2026-11-09T12:00:00Z'); }
}

function forecast(hpa) {
  const time = ['2026-11-08', '2026-11-09', '2026-11-10'].flatMap((date) =>
    Array.from({ length: 24 }, (_, i) => date + 'T' + String(i).padStart(2, '0') + ':00')
  );
  return { timezone: 'Asia/Tokyo', utc_offset_seconds: 32400, hourly: {
    time, surface_pressure: time.map(() => hpa)
  } };
}

function openPage(protocol, search = '') {
  const requests = [];
  const elements = new Map();
  const storage = new Map();
  function element() {
    return {
      nodeType: 1, textContent: '', value: '', hidden: false, classList: { add() {} },
      attributes: {}, handlers: {},
      append(...children) { children.forEach((child) => { child.parentNode = this; }); },
      setAttribute(key, value) { this.attributes[key] = value; },
      addEventListener(name, callback) { this.handlers[name] = callback; }
    };
  }
  function get(selector) {
    if (!elements.has(selector)) elements.set(selector, element());
    return elements.get(selector);
  }
  const context = createContext({
    Date: Clock, URLSearchParams, AbortController,
    document: { querySelector: get, createElement: element, createElementNS: element,
      createTextNode: element, addEventListener() {} },
    location: { protocol, search },
    localStorage: {
      setItem: (key, value) => storage.set(key, value),
      getItem: (key) => storage.get(key) ?? null,
      removeItem: (key) => storage.delete(key)
    },
    setTimeout() {}, clearTimeout() {}, addEventListener() {},
    fetch(url) {
      return new Promise((resolve) => requests.push({
        url, respond: (hpa) => resolve({ ok: true, json: () => Promise.resolve(forecast(hpa)) })
      }));
    }
  });
  context.window = context;
  for (const script of scripts) runInContext(script, context);
  return {
    requests, get,
    select(value) { const city = get('#city'); city.value = value; city.handlers.change(); },
    chart() { return get('#chart').attributes['aria-label']; },
    source() { return get('#srcChip').textContent; }
  };
}

test('file:// で取得中に場所を変えても、前の場所の予報を選んだ場所の値として表示しない', async () => {
  const page = openPage('file:');
  assert.equal(page.requests.length, 0);
  page.get('#loadReal').handlers.click();
  assert.match(page.requests[0].url, /latitude=34\.3853/);
  page.select('1');
  page.requests[0].respond(998);
  await flush();
  assert.doesNotMatch(page.chart(), /998/, page.source() + ' ' + page.chart());
  assert.equal(page.requests.length, 2);
  assert.match(page.requests[1].url, /latitude=34\.6937/);
  page.requests[1].respond(1005);
  await flush();
  assert.match(page.source(), /Open-Meteo.*大阪/);
  assert.match(page.chart(), /1005/);
});

test('実際の予報で場所を変えた時は、切り替え中の表から前の場所の値を消す', async () => {
  const page = openPage('https:');
  page.requests[0].respond(998);
  await flush();
  assert.match(page.chart(), /998/);
  page.select('1');
  assert.match(page.source(), /大阪.*読んでいます/);
  assert.doesNotMatch(page.chart(), /998/);
  page.select('0');
  page.requests[2].respond(1018);
  await flush();
  page.requests[1].respond(1005);
  await flush();
  assert.match(page.source(), /Open-Meteo.*東京/);
  assert.match(page.chart(), /1018/);
  assert.doesNotMatch(page.chart(), /1005/);
});

test('見本を指定した画面では取得ボタンを出さず、場所を変えても予報を読まない', () => {
  for (const protocol of ['file:', 'https:']) {
    const page = openPage(protocol, '?sample=1');
    assert.equal(page.get('#loadReal').hidden, true);
    page.get('#loadReal').handlers.click();
    page.select('1');
    assert.equal(page.requests.length, 0);
    assert.match(page.source(), /見本の気圧（作り物）/);
  }
});
