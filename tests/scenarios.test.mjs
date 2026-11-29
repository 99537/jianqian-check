// T4：逐一比對情境預期燈號。不符時列出全部失敗情境與分數明細，方便調整 src/rules.js 的 WEIGHTS。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate } from '../src/rules.js';

const spec = JSON.parse(readFileSync(new URL('./scenarios.json', import.meta.url), 'utf8'));

export function runScenarios() {
  return spec.scenarios.map(s => {
    const r = evaluate({ ...spec.base.fields, ...s.fields }, { ...spec.base.answers, ...s.answers }, s.visual_flags || [], spec.today, s.unseen || []);
    return { ...s, got: r.level, score: r.score, findings: r.findings };
  });
}

test('情境數量至少 12 個', () => assert.ok(spec.scenarios.length >= 12));

test('所有情境燈號符合預期', () => {
  const bad = runScenarios().filter(r => r.got !== r.expect);
  const detail = bad.map(r => `${r.id} ${r.name}: 預期 ${r.expect}，實得 ${r.got}（分數 ${r.score}）\n` +
    r.findings.filter(f => f.w).map(f => `    +${f.w} ${f.msg}`).join('\n')).join('\n');
  assert.equal(bad.length, 0, `\n${detail}`);
});
