import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LAW_DOCS } from '../src/laws.js';
import { buildIndex, search, citeTag, cnToInt, articleRefs, buildPrompt, checkCitations, parseRewrite, tokenize } from '../src/rag.js';

const ix = buildIndex(LAW_DOCS);
const load = f => JSON.parse(readFileSync(new URL(f, import.meta.url), 'utf8'));
const hitRate = spec => spec.cases.filter(c => search(ix, c.q, spec.k).some(h => c.expect.includes(citeTag(h.doc)))).length;

test('法條語料完整：條例 32 條、細則 18 條，每條都有內容與連結', () => {
  assert.equal(LAW_DOCS.filter(d => d.law === '公益勸募條例').length, 32);
  assert.equal(LAW_DOCS.filter(d => d.law === '公益勸募條例施行細則').length, 18);
  for (const d of LAW_DOCS) { assert.ok(d.text.length > 5, d.id); assert.match(d.url, /^https:\/\/law\.moj\.gov\.tw\//); }
});

test('中文數字轉換與條號辨識', () => {
  assert.deepEqual(['十三', '二十', '三十二', '九', '13'].map(cnToInt), [13, 20, 32, 9, 13]);
  assert.deepEqual(articleRefs('細則第９條和第十四條'), [{ detail: true, article: '第9條' }, { detail: false, article: '第14條' }]);
});

test('tokenize：雙字詞＋單字', () => {
  assert.deepEqual(tokenize('收據'), ['u:收', 'u:據', '收據']);
});

test('檢索（調參題）：16 題 hit@3 全中', () => {
  const spec = load('./rag_cases.json');
  assert.equal(hitRate(spec), spec.cases.length);
});

test('檢索（保留題）：回歸下限，不得低於目前實測 4/10', () => {
  // 保留題沒有拿來調參；這裡只防退步。純字面檢索的限制見 STATUS.md。
  assert.ok(hitRate(load('./rag_holdout.json')) >= 4);
});

test('點名條號一定排第一', () => {
  assert.equal(citeTag(search(ix, '第二十四條是什麼')[0].doc), '條例第24條');
});

test('提示詞包含用語紅線與只依條文回答的要求', () => {
  const p = buildPrompt('可以轉帳到個人帳戶嗎', search(ix, '個人帳戶'), ['要求把錢轉入個人帳戶']);
  assert.match(p, /只能根據下方「條文」回答/);
  assert.match(p, /不得使用「詐騙」一詞/);
  assert.match(p, /\[條例第13條\]/);
  assert.match(p, /你不得改判/);
});

test('引用檢查：只允許檢索到的條文', () => {
  const hits = search(ix, '收據', 2);
  const ok = checkCitations(`應開立收據 [${citeTag(hits[0].doc)}]。`, hits);
  assert.ok(ok.ok);
  const bad = checkCitations('可以處罰 [條例第99條]。', hits);
  assert.deepEqual(bad.unknown, ['條例第99條']); assert.ok(!bad.ok);
  assert.ok(!checkCitations('沒有引用任何條文。', hits).ok);
  assert.ok(checkCitations('條文沒有直接規定這點，建議向社會局詢問。', hits).ok);
});

test('改寫結果清洗：去掉標點與換行', () => {
  assert.equal(parseRewrite('勸募團體、\n捐款專戶！'), '勸募團體  捐款專戶');
});
