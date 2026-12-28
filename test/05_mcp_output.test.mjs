import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));

test('入力を閉じた後も、大きな予定表の返答と続く返答を最後まで返す', () => {
  const events = Array.from({ length: 700 }, (_, i) => ({
    title: '打ち合わせ🗓️\n' + '資料'.repeat(20) + i, dow: '月', weight: 'ふつう'
  }));
  const requests = [
    {
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'plan_week', arguments: { week_start: '2026-11-09', events, pressure: [] }
      }
    },
    { jsonrpc: '2.0', id: 2, method: 'ping' }
  ];
  const input = requests.map((request) => JSON.stringify(request)).join('\n') + '\n';
  const result = spawnSync(process.execPath, [server], { input, encoding: 'utf8', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  const lines = result.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 2, '標準出力 ' + Buffer.byteLength(result.stdout) + ' バイト。返答は 2 行');
  const [plan, ping] = lines.map((line) => JSON.parse(line));
  assert.equal(plan.id, 1);
  assert.equal(plan.result.isError, false);
  assert.deepEqual(plan.result.structuredContent.days[0].events.map((event) => event.title), events.map((event) => event.title));
  assert.deepEqual(ping, { jsonrpc: '2.0', id: 2, result: {} });
});
