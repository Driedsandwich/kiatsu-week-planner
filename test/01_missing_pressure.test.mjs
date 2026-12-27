import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));
const weekStart = '2026-11-09';
const events = [{ title: '企画の発表', dow: '月', weight: '重い' }];

function planWeek(pressure, today = weekStart, planned = events) {
  const input = JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name: 'plan_week', arguments: { week_start: weekStart, events: planned, pressure, today } }
  });
  const result = spawnSync(process.execPath, [server], { input: input + '\n', encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  const reply = JSON.parse(result.stdout).result;
  assert.equal(reply.isError, false);
  return reply.structuredContent;
}

test('前日の気圧が無ければ、重い予定をずらす案が必要か判定できないと返す', () => {
  const plan = planWeek([{ date: weekStart, hpa: 1012 }]);
  const day = plan.days[0];
  assert.equal(day.hpa, 1012);
  assert.equal(day.drop, null);
  assert.equal(day.scored, false);
  assert.deepEqual(
    { pressure: day.points.pressure, score: day.score, level: day.level },
    { pressure: 0, score: 0, level: '穏やか' }
  );
  assert.equal(plan.tags, 0);
  assert.match(plan.summary.join('\n'), /気圧の下げ幅が分からず.*判定できない/);
  assert.doesNotMatch(plan.summary.join('\n'), /重い予定はありません/);
});

test('下げ幅が分かる予定の案と、分からない予定の案内を一緒に返す', () => {
  const planned = [...events, { title: '社内レビュー', dow: '水', weight: '重い' }];
  const plan = planWeek([
    { date: '2026-11-09', hpa: 1012 },
    { date: '2026-11-10', hpa: 1012 },
    { date: '2026-11-11', hpa: 1004 }
  ], weekStart, planned);
  assert.deepEqual(plan.suggestions.map((entry) => [entry.from.dow, entry.to?.dow]), [['水', '火']]);
  assert.equal(plan.days[1].score, 0);
  assert.match(plan.summary[0], /火曜にずらす案/);
  assert.match(plan.summary[1] ?? '', /気圧の下げ幅が分からず.*判定できない/);
});

test('気圧が無くても、過ぎた重い予定や軽い予定には判定できない旨を出さない', () => {
  const planned = [...events, { title: '資料の整理', dow: '火', weight: '軽い' }];
  const plan = planWeek([], '2026-11-10', planned);
  assert.equal(plan.tags, 0);
  assert.doesNotMatch(plan.summary.join('\n'), /判定できない/);
});
