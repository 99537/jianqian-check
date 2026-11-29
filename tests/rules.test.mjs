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

// ── v0.3：依需求規格新增 ──
import { classifyPrefix, overOneYear, KNOWN_PREFIXES, LAW } from '../src/rules.js';
const F3 = { org: '財團法人示範基金會', activity: '示範計畫', permit: '衛部救字第1151369999號', start: '2026-01-01', end: '2026-12-31', phone: '02', address: '台北', boxno: 'A1', seal: 'S1' };
const OKA = { personal: 'no', receipt: 'yes', sealok: 'yes', badge: 'yes', letter: 'yes', pressure: 'no' };

test('FR-07：照片沒拍到的欄位不計入缺漏，現場確認沒有才計分', () => {
  const f = { ...F3, phone: '', address: '' };
  const counted = evaluate(f, OKA, [], '2026-06-15');
  const unseen = evaluate(f, OKA, [], '2026-06-15', ['phone', 'address']);
  assert.equal(counted.score - unseen.score, 2);
  assert.ok(unseen.findings.some(x => /照片中沒有看到：聯絡電話、聯絡地址/.test(x.msg)));
  assert.ok(!unseen.findings.some(x => /缺少標示/.test(x.msg)));
});
test('FR-07：文號或結束日沒拍到 → 至少需查證，但不亮紅燈', () => {
  const only = { org: F3.org };
  const keys = Object.keys(F3).filter(k => k !== 'org');
  assert.equal(evaluate(only, {}, [], '2026-06-15', keys).level, 'y');
  assert.equal(evaluate(only, {}, [], '2026-06-15').level, 'r');
});
test('FR-13：字軌分類', () => {
  assert.equal(classifyPrefix('衛部救字第1131361234號').kind, 'central');
  assert.equal(classifyPrefix('新北府社字第1131361234號').kind, 'local-guess');
  // 公益勸募管理系統上實際出現的寫法
  assert.deepEqual(classifyPrefix('南市社團字第1151670101號'), { prefix: '南市社團字', kind: 'local', issuer: '臺南市政府' });
  assert.equal(classifyPrefix('105.7.13衛部救字第1051362188號').kind, 'central');
  assert.equal(classifyPrefix('11年3月21日南市社團字第1110264996號').prefix, '南市社團字');
  assert.equal(classifyPrefix('府社行一字第1152608864號').kind, 'local');
  assert.equal(classifyPrefix('某某字第1131361234號').kind, 'unknown');
  assert.equal(classifyPrefix('核准中').kind, null);
  assert.ok(KNOWN_PREFIXES.every(k => k.prefix.endsWith('字') && k.issuer && ['central', 'local'].includes(k.kind)));
  const r = evaluate({ ...F3, permit: '某某字第1150000001號' }, OKA, [], '2026-06-15');
  assert.ok(r.findings.some(x => x.cls === 'warn' && /不在已知/.test(x.msg)));
});
test('FR-15：期間超過一年提醒（條例第12條）', () => {
  assert.equal(overOneYear('2026-01-01', '2026-12-31'), false);
  assert.equal(overOneYear('2024-01-01', '2024-12-31'), false); // 閏年剛好一年
  assert.equal(overOneYear('2026-01-01', '2027-01-01'), true);  // 366 天
  assert.equal(overOneYear('', '2027-01-01'), false);
  const r = evaluate({ ...F3, end: '2027-03-31' }, OKA, [], '2026-06-15');
  assert.ok(r.findings.some(x => /超過一年/.test(x.msg) && /第12條/.test(x.ref)));
});
test('NFR-14：檢核依據表註明適用範圍（條例第3條）', () => {
  assert.ok(LAW.some(r => /第3條/.test(r[1]) && /政治/.test(r[1]) && /宗教/.test(r[1])));
});

test('勸募主體：公益勸募管理系統上的真實團體名稱都通過', () => {
  for (const o of ['嘉義市日好慈善會', '社團法人中華民國大慈功德會', '台中市優力卡社區服務協會', '財團法人台南市私立天主教瑞復益智中心'])
    assert.ok(!evaluate({ ...F3, org: o }, OKA, [], '2026-06-15').findings.some(x => /法定勸募主體/.test(x.msg)), o);
  assert.ok(evaluate({ ...F3, org: '愛心流浪動物救援' }, OKA, [], '2026-06-15').findings.some(x => /法定勸募主體/.test(x.msg)));
});
