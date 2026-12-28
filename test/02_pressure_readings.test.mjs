import assert from 'node:assert/strict';
import { test } from 'node:test';
import E from '../app/engine.js';

const monday = '2026-11-09';
const tuesday = '2026-11-10';
const hour = (date, index) => date + 'T' + String(index).padStart(2, '0') + ':00';

test('時刻と値が同じ長さの配列でなければ、日平均に使わない', () => {
  const times = Array.from({ length: 24 }, (_, i) => hour(monday, i));
  assert.deepEqual(E.dailyFromHourly(times, Array(20).fill(1010)), []);
  assert.deepEqual(E.dailyFromHourly(times, Object.fromEntries(times.map((_, i) => [i, 1010]))), []);
});

test('同じ時刻が繰り返されても、18 時間分の気圧があることにはならない', () => {
  const times = Array.from({ length: 17 }, (_, i) => hour(monday, i));
  times.push(times[0]);
  assert.deepEqual(E.dailyFromHourly(times, Array(18).fill(1010)), []);
});

test('あり得ない時刻や、現地時刻と異なる形の時刻は日平均に混ぜない', () => {
  const times = Array.from({ length: 16 }, (_, i) => hour(monday, i));
  times.push(monday + 'T20:67', monday + 'T21:00Z', monday + 'T22:00+09:00', monday + 'T24:00');
  assert.deepEqual(E.dailyFromHourly(times, Array(20).fill(1010)), []);
});

test('毎時の分が 00 以外でも、型付き配列の数値でも日平均を出す', () => {
  const times = Array.from({ length: 18 }, (_, i) => hour(monday, i).replace(/00$/, '30'));
  const values = new Float64Array(18).fill(1012);
  assert.deepEqual(E.dailyFromHourly(times, values), [{ date: monday, hpa: 1012 }]);
  assert.deepEqual(E.dailyFromHourly([...times.slice(0, 17), hour(monday, 0)], values), []);
});

test('気圧の欠けを埋める文字列や真偽値で日平均を作らない', () => {
  const times = [monday, tuesday].flatMap((day) => Array.from({ length: 24 }, (_, i) => hour(day, i)));
  const values = [...Array(24).fill(1010), ...Array(17).fill(1010), '0', 0, '', false, -1, null, '1010'];
  const daily = E.dailyFromHourly(times, values);
  assert.deepEqual(daily, [{ date: monday, hpa: 1010 }]);
  const plan = E.planWeek({
    weekStart: monday, pressure: daily, events: [{ title: '会議', dow: '火', weight: '重い' }]
  });
  assert.equal(plan.days[1].drop, null);
  assert.equal(plan.tags, 0);
});

test('18 時間分の値は使い、値が食い違う重複時刻は除く', () => {
  const times = Array.from({ length: 18 }, (_, i) => hour(monday, i));
  const values = Array(18).fill(1010.5);
  assert.deepEqual(E.dailyFromHourly([...times, times[0]], [...values, 1010.5]), [{ date: monday, hpa: 1010.5 }]);
  assert.deepEqual(E.dailyFromHourly([...times, times[0]], [...values, 991]), []);
});

test('日平均として渡された空欄や無効な数も、下げ幅の計算に使わない', () => {
  for (const hpa of [null, '', '1010', false, 0, -1, Infinity]) {
    const daily = [{ date: monday, hpa: 1010 }, { date: tuesday, hpa }];
    assert.equal(E.dropMap(daily).drop(tuesday), null, String(hpa));
  }
});

test('0 で欠けを埋めた日を急落とみなし、重い予定に札を付けない', () => {
  const times = [monday, tuesday].flatMap((day) => Array.from({ length: 24 }, (_, i) => hour(day, i)));
  const pressure = E.dailyFromHourly(times, [...Array(41).fill(1010), ...Array(7).fill(0)]);
  const plan = E.planWeek({
    weekStart: monday, pressure, events: [{ title: '会議', dow: '火', weight: '重い' }]
  });
  assert.deepEqual({ hpa: plan.days[1].hpa, drop: plan.days[1].drop, tags: plan.tags },
    { hpa: null, drop: null, tags: 0 });
});
