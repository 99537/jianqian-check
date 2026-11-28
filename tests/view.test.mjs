import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate } from '../src/rules.js';
import { demoData } from '../src/demos.js';
import { topReasons, primaryAction, LEVEL_TEXT, SASW_URL } from '../src/view.js';

const snap = JSON.parse(readFileSync(new URL('./demo_snapshot.json', import.meta.url)));
const today = new Date(2026, 10, 29);

for (const w of ['A', 'B']) {
  test(`示範 ${w}：evaluate() 結果與改版前快照完全相同`, () => {
    const d = demoData(w, today);
    assert.deepEqual(evaluate(d.fields, d.answers, d.visual_flags, today), snap[w]);
  });
}

test('topReasons：只取不符／注意，依分數取前 3，同分保持原順序', () => {
  const r = topReasons(snap.B.findings);
  assert.equal(r.length, 3);
  assert.ok(r.every(f => f.cls !== 'ok'));
  const ws = r.map(f => f.w);
  assert.deepEqual(ws, [...ws].sort((a, b) => b - a));
  const maxOther = Math.max(...snap.B.findings.filter(f => f.cls !== 'ok' && !r.includes(f)).map(f => f.w));
  assert.ok(ws[2] >= maxOther);
  assert.deepEqual(topReasons(snap.A.findings), []);
  const tie = [{ cls: 'warn', w: 1, msg: 'a' }, { cls: 'bad', w: 3, msg: 'b' }, { cls: 'warn', w: 1, msg: 'c' }];
  assert.deepEqual(topReasons(tie, 2).map(f => f.msg), ['b', 'a']);
});

test('每條主要原因都附出處', () => {
  for (const f of topReasons(snap.B.findings)) assert.ok(f.ref && f.ref.length > 0);
});

test('primaryAction：依燈號給行動，沒有文號時提示用團體名稱查', () => {
  assert.equal(primaryAction('g', 'x').href, SASW_URL);
  assert.equal(primaryAction('g', 'x').label, '查官方紀錄再捐');
  assert.equal(primaryAction('y', '衛部救字第1').copy, true);
  assert.equal(primaryAction('y', '').copy, false);
  assert.match(primaryAction('y', '').hint, /團體名稱/);
  assert.equal(primaryAction('r', 'x').kind, 'scroll');
  assert.equal(primaryAction(null, ''), null);
});

test('用語紅線：介面文字不出現「詐騙」（既有 165 那句除外）', () => {
  for (const t of Object.values(LEVEL_TEXT)) assert.doesNotMatch(Object.values(t).join(''), /詐騙|危險|小心被騙/);
  for (const p of ['../src/template.html', '../src/app.js', '../src/view.js']) {
    const lines = readFileSync(new URL(p, import.meta.url), 'utf8').split('\n')
      .filter(l => /詐騙/.test(l) && !/165/.test(l));
    assert.deepEqual(lines, [], p);
  }
});

import { splitCitations, AI_TAG, SRC_TAG } from '../src/view.js';
test('splitCitations：切出引用，其餘保持原文', () => {
  assert.deepEqual(splitCitations('應開立專戶[條例第13條]，並開收據 [細則第9條]。'), [
    { text: '應開立專戶' }, { cite: '條例第13條' }, { text: '，並開收據 ' }, { cite: '細則第9條' }, { text: '。' }]);
  assert.deepEqual(splitCitations('<b>x</b>'), [{ text: '<b>x</b>' }]);
  assert.deepEqual(splitCitations(''), []);
});
test('AI 說明標示：寫明僅供參考、以條文為準、不影響燈號', () => {
  for (const t of [AI_TAG, SRC_TAG]) { assert.match(t, /參考/); assert.match(t, /不影響查核燈號/); }
  assert.match(AI_TAG, /AI/);
});
