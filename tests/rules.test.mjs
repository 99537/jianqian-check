import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, PERMIT_RE, levelOf } from '../src/rules.js';

const TODAY = '2026-06-15';
const FULL = {
  org: '財團法人台灣示範兒童關懷基金會', activity: '偏鄉孩童課後陪伴計畫', permit: '衛部救字第1151369999號',
  start: '2026-01-01', end: '2026-12-31', phone: '(02)2345-6789', address: '臺北市中正區示範路1號',
  boxno: 'A-0123', seal: '115.11.01 No.004512',
};
const ALL_OK = { personal: 'no', receipt: 'yes', sealok: 'yes', badge: 'yes', letter: 'yes', pressure: 'no' };

test('7 項標示齊全＋現場全部正常 → g', () => {
  const r = evaluate(FULL, ALL_OK, [], TODAY);
  assert.equal(r.score, 0);
  assert.equal(r.level, 'g');
  assert.ok(r.findings.every(f => f.cls === 'ok'));
});

test('缺文號＋逾期 → r', () => {
  const r = evaluate({ ...FULL, permit: '', end: '2026-06-14' }, ALL_OK, [], TODAY);
  assert.equal(r.level, 'r');
});

test('只要求轉入個人帳戶這一項，燈號至少到 y', () => {
  const r = evaluate(FULL, { ...ALL_OK, personal: 'yes' }, [], TODAY);
  assert.notEqual(r.level, 'g');
});

test('文號格式：合法樣式通過', () => {
  for (const p of ['衛部救字第1131361234號', '府社助字第1130012345號', '衛部救字第 1131361234 號'])
    assert.ok(PERMIT_RE.test(p), p);
});

test('文號格式：不合法樣式不通過，並加分', () => {
  for (const p of ['核准中', '123456', '衛部救字第12345號']) {
    assert.ok(!PERMIT_RE.test(p), p);
    const r = evaluate({ ...FULL, permit: p }, ALL_OK, [], TODAY);
    assert.ok(r.findings.some(f => f.msg.startsWith('許可文號格式不像')), p);
  }
});

test('全形數字的文號通過', () => {
  assert.ok(PERMIT_RE.test('衛部救字第１１３１３６１２３４號'));
  assert.equal(evaluate({ ...FULL, permit: '衛部救字第１１３１３６１２３４號' }, ALL_OK, [], TODAY).score, 0);
});

test('期間邊界：結束日是今天 → 仍在期間內', () => {
  const r = evaluate({ ...FULL, end: TODAY }, ALL_OK, [], TODAY);
  assert.equal(r.score, 0);
  assert.ok(r.findings.some(f => f.msg.startsWith('今天在勸募期間內')));
});

test('期間邊界：結束日是昨天 → 逾期', () => {
  const r = evaluate({ ...FULL, end: '2026-06-14' }, ALL_OK, [], TODAY);
  assert.ok(r.findings.some(f => f.cls === 'bad' && f.msg.includes('已於 2026-06-14 結束')));
});

test('期間邊界：開始日是今天 → 不算尚未開始；明天 → 尚未開始', () => {
  assert.equal(evaluate({ ...FULL, start: TODAY }, ALL_OK, [], TODAY).score, 0);
  assert.ok(evaluate({ ...FULL, start: '2026-06-16' }, ALL_OK, [], TODAY).findings.some(f => f.msg.startsWith('勸募期間尚未開始')));
});

test('today 可傳 Date 物件，與字串結果相同', () => {
  const a = evaluate({ ...FULL, end: '2026-06-14' }, ALL_OK, [], new Date(2026, 5, 15));
  const b = evaluate({ ...FULL, end: '2026-06-14' }, ALL_OK, [], TODAY);
  assert.deepEqual(a, b);
});

test('沒有任何輸入 → level 為 null', () => {
  assert.deepEqual(evaluate({}, {}, [], TODAY), { score: 0, level: null, findings: [] });
});

test('決定性：同樣輸入兩次結果相同', () => {
  const x = () => evaluate({ ...FULL, permit: '核准中' }, { personal: 'yes' }, ['許可文號為手寫'], TODAY);
  assert.deepEqual(x(), x());
});

test('每個判斷都附依據', () => {
  const r = evaluate({ org: '愛心救援', permit: '核准中', end: '2025-01-01' }, { personal: 'yes', receipt: 'no' }, ['x'], TODAY);
  assert.ok(r.findings.length > 0);
  for (const f of r.findings) assert.ok(f.ref && f.ref.length > 0, f.msg);
});

test('用語紅線：輸出不得出現「詐騙」字樣', () => {
  const r = evaluate({ org: '愛心救援', permit: '核准中', end: '2025-01-01' },
    { personal: 'yes', receipt: 'no', sealok: 'no', badge: 'no', letter: 'no', pressure: 'yes' }, ['許可文號為手寫'], TODAY);
  for (const f of r.findings) { assert.ok(!f.msg.includes('詐騙'), f.msg); assert.ok(!f.ref.includes('詐騙'), f.ref); }
});

test('燈號門檻 0–1 g、2–4 y、≥5 r', () => {
  assert.deepEqual([0, 1, 2, 4, 5, 20].map(levelOf), ['g', 'g', 'y', 'y', 'r', 'r']);
});
