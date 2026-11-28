import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, classify, score, parseCSV, toMarkdown } from '../eval/score.mjs';
import { cleanExtraction, parseModelJSON } from '../src/prompt.js';

test('normalize：去空白、全形轉半形、統一破折號與括號', () => {
  assert.equal(normalize('（０２）２３４５－６７８９'), '(02)2345-6789');
  assert.equal(normalize('A — 0123'), 'A-0123');
  assert.equal(normalize(' 衛部救字 第 113 號 '), '衛部救字第113號');
});

test('classify：各錯誤類型', () => {
  assert.equal(classify('org', 'X', 'X'), null);
  assert.equal(classify('phone', '(02)1234', '（02）1234'), null);
  assert.equal(classify('boxno', '', 'A-1'), 'hallucination');
  assert.equal(classify('boxno', 'A-1', ''), 'missed');
  assert.equal(classify('end', '2026-12-31', '0115-12-31'), 'era');
  assert.equal(classify('permit', '衛部救字第1131361234號', '衛部救字第1131367234號'), 'digit');
  assert.equal(classify('org', '甲基金會', '乙協會'), 'other');
});

test('score：統計準確率與幻覺', () => {
  const label = { org: 'A', activity: '', permit: 'P', start: '', end: '', phone: '', address: '', boxno: '', seal: '' };
  const r = score([
    { file: '1', label, pred: { ...label } },
    { file: '2', label, pred: { ...label, boxno: 'X' } },
    { file: '3', label, pred: null },
  ]);
  assert.equal(r.scored, 2); assert.equal(r.failed, 1);
  assert.equal(r.photosAllRight, 1); assert.equal(r.hallucinations, 1);
  assert.equal(r.cells, 18); assert.equal(r.cellsExact, 17);
  assert.match(toMarkdown(r), /幻覺填值次數 \| 1 \| 0 \| 未達標/);
});

test('parseCSV：引號、逗號', () => {
  assert.deepEqual(parseCSV('a,b\n"x,1","y""z"\n'), [{ a: 'x,1', b: 'y"z' }]);
});

test('cleanExtraction：型別、長度、日期清洗', () => {
  const c = cleanExtraction({ org: ' 甲 ', permit: 123, start: '115-01-01', end: '2026-02-30', seal: 'x'.repeat(200), visual_flags: ['a', 1, '', 'b'] });
  assert.equal(c.org, '甲'); assert.equal(c.permit, ''); assert.equal(c.start, ''); assert.equal(c.end, '');
  assert.equal(c.seal.length, 120); assert.deepEqual(c.visual_flags, ['a', 'b']);
  assert.equal(cleanExtraction(null).org, '');
});

test('parseModelJSON：容忍 ```json 包裝', () => {
  assert.deepEqual(parseModelJSON('```json\n{"org":"甲"}\n```'), { org: '甲' });
  assert.throws(() => parseModelJSON('沒有 JSON'));
});
