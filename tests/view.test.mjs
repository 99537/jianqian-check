import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate } from '../src/rules.js';
import { demoData } from '../src/demos.js';
import { topReasons, primaryAction, LEVEL_TEXT, SASW_URL, saswLink } from '../src/view.js';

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

test('primaryAction：依燈號給行動，查詢連結直接帶入文號或團體名稱', () => {
  const g = primaryAction('g', '衛部救字第1151364708號', 'X');
  assert.equal(g.label, '查官方紀錄再捐'); assert.equal(g.copy, true);
  assert.equal(g.href, 'https://sasw.mohw.gov.tw/app39/fundactivity/fundactivityIndex?qestNo=' + encodeURIComponent('衛部救字第1151364708號'));
  const y = primaryAction('y', '', '嘉義市日好慈善會');
  assert.equal(y.copy, false); assert.match(y.hint, /團體名稱/);
  assert.equal(y.href, 'https://sasw.mohw.gov.tw/app39/fundgroup/fundgroupIndex?qdisplayName=' + encodeURIComponent('嘉義市日好慈善會'));
  assert.equal(primaryAction('y', '', '').href, SASW_URL);
  assert.equal(primaryAction('r', 'x').kind, 'scroll');
  assert.equal(primaryAction(null, ''), null);
});
test('saswLink：特殊字元會被編碼，不會插入其他參數', () => {
  const u = new URL(saswLink('a&qorg=b#x').href);
  assert.equal(u.searchParams.get('qestNo'), 'a&qorg=b#x'); assert.equal(u.searchParams.get('qorg'), null);
  assert.equal(u.hostname, 'sasw.mohw.gov.tw');
});

test('用語紅線：介面文字不出現「詐騙」（既有 165 那句除外）', () => {
  for (const t of Object.values(LEVEL_TEXT)) assert.doesNotMatch(Object.values(t).join(''), /詐騙|危險|小心被騙/);
  for (const p of ['../src/template.html', '../src/app.js', '../src/view.js']) {
    const lines = readFileSync(new URL(p, import.meta.url), 'utf8').split('\n')
      .filter(l => /詐騙/.test(l) && !/165/.test(l) && !/redline-ok/.test(l));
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

import { normalizeSettings, migrateLegacyBig, DEFAULT_SETTINGS, FONT_ZOOM, SETTING_OPTIONS } from '../src/view.js';
test('normalizeSettings：壞值退回預設，合法值保留', () => {
  assert.deepEqual(normalizeSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings('x'), DEFAULT_SETTINGS);
  const s = normalizeSettings({ font: 'xl', theme: 'dark', qmode: 'one', simple: true, motion: 'yes', open: true, evil: '<script>' });
  assert.deepEqual(s, { font: 'xl', theme: 'dark', qmode: 'one', simple: true, motion: false, open: true });
  assert.equal(normalizeSettings({ font: 'huge' }).font, 'm');
  for (const f of SETTING_OPTIONS.font) assert.ok(FONT_ZOOM[f] >= 1 && FONT_ZOOM[f] <= 1.3);
});
test('舊版字放大設定可轉換', () => {
  assert.deepEqual(migrateLegacyBig('1'), { font: 'l', simple: true });
  assert.deepEqual(migrateLegacyBig(null), {});
});

import { pickImages, fitSize, redactRedline, officialQR, buildReport } from '../src/view.js';
test('FR-01：非圖片忽略、第 4 張起不收', () => {
  const f = t => ({ type: t });
  const r = pickImages([f('image/jpeg'), f('application/pdf'), f('image/png'), f('image/heic'), f('image/webp')]);
  assert.equal(r.files.length, 3); assert.equal(r.nonImage, 1); assert.equal(r.over, 1);
});
test('FR-02：最長邊縮到 ≤ 1600，小圖不放大', () => {
  assert.deepEqual(fitSize(4032, 3024), { w: 1600, h: 1200 });
  assert.deepEqual(fitSize(3024, 4032), { w: 1200, h: 1600 });
  assert.deepEqual(fitSize(800, 600), { w: 800, h: 600 });
});
test('FR-23：回答中的紅線用語會被移除並回報', () => {
  const r = redactRedline('這是詐騙集團 [條例第5條]');
  assert.equal(r.hit, true); assert.doesNotMatch(r.text, /詐騙/);
  assert.deepEqual(redactRedline('正常 [條例第5條]'), { text: '正常 [條例第5條]', hit: false });
});
test('FR-28：只接受衛福部網域 https 連結', () => {
  assert.equal(officialQR('https://sasw.mohw.gov.tw/app39/x?id=1'), 'https://sasw.mohw.gov.tw/app39/x?id=1');
  assert.equal(officialQR('http://sasw.mohw.gov.tw/'), null);
  assert.equal(officialQR('https://mohw.gov.tw.evil.com/'), null);
  assert.equal(officialQR('https://evilmohw.gov.tw/'), null);
  assert.equal(officialQR('javascript:alert(1)'), null);
  assert.equal(officialQR('不是網址'), null);
});
test('FR-29：反映資料包含時間、地點、不符項目，且不含紅線用語', () => {
  const t = buildReport({ when: '2026/11/29 14:00', place: '台北車站東三門', fields: snap.B && { org: '愛心流浪動物救援', permit: '核准中' }, findings: snap.B.findings, level: 'r', photos: 2 });
  assert.match(t, /台北車站東三門/); assert.match(t, /2026\/11\/29 14:00/); assert.match(t, /要求把錢轉入個人帳戶/); assert.match(t, /拍攝 2 張/);
  assert.doesNotMatch(t, /詐騙/);
  assert.match(buildReport({ when: 'x', findings: [], level: 'g' }), /地點：（未填）/);
});
