// 評測計分：純函式，不呼叫 API（tests/score.test.mjs 有測）。
import { EXTRACT_KEYS } from '../src/prompt.js';

// 正規化：去空白、全形轉半形、統一破折號與括號
export function normalize(s) {
  return String(s ?? '')
    .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ')
    .replace(/[‐-―−﹘﹣ー]/g, '-')
    .replace(/[〔［【]/g, '(').replace(/[〕］】]/g, ')')
    .replace(/\s+/g, '');
}

export const ERROR_TYPES = {
  hallucination: '幻覺填值（照片上沒有卻填了）',
  missed: '漏讀',
  digit: '誤讀數字',
  era: '民國／西元轉換錯',
  other: '誤讀（其他）',
};

// 回傳 null 代表正規化後相符；否則回傳錯誤類型 key
export function classify(key, label, pred) {
  const L = normalize(label), P = normalize(pred);
  if (L === P) return null;
  if (!L && P) return 'hallucination';
  if (L && !P) return 'missed';
  if ((key === 'start' || key === 'end') && L.slice(4) === P.slice(4)) return 'era';
  const noDigit = s => s.replace(/[0-9]/g, '#');
  if (noDigit(L) === noDigit(P) || /^[0-9#\-()./]+$/.test(L + P)) return 'digit';
  return 'other';
}

// rows: [{file, label:{...}, pred:{...}|null, error?:string}]
export function score(rows) {
  const per = Object.fromEntries(EXTRACT_KEYS.map(k => [k, { n: 0, exact: 0, norm: 0, errors: {} }]));
  const errorList = [];
  let photosAllRight = 0, cells = 0, cellsExact = 0, cellsNorm = 0, failed = 0;
  for (const r of rows) {
    if (!r.pred) { failed++; continue; }
    let allRight = true;
    for (const k of EXTRACT_KEYS) {
      const l = r.label[k] ?? '', p = r.pred[k] ?? '';
      const s = per[k]; s.n++; cells++;
      if (l === p) { s.exact++; cellsExact++; }
      const t = classify(k, l, p);
      if (!t) { s.norm++; cellsNorm++; continue; }
      allRight = false;
      s.errors[t] = (s.errors[t] || 0) + 1;
      errorList.push({ file: r.file, key: k, type: t, label: l, pred: p });
    }
    if (allRight) photosAllRight++;
  }
  const scored = rows.length - failed;
  const hallucinations = errorList.filter(e => e.type === 'hallucination').length;
  return { total: rows.length, scored, failed, per, cells, cellsExact, cellsNorm, photosAllRight, errorList, hallucinations };
}

const pct = (a, b) => (b ? (a / b * 100).toFixed(1) + '%' : '—');
const cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function toMarkdown(res, meta = {}) {
  const L = [];
  L.push('# AI 讀取率評測報告', '');
  L.push(`- 產生時間：${meta.generatedAt ?? ''}`);
  L.push(`- 提示詞版本：${meta.promptVersion ?? ''}；模型：${meta.model ?? ''}`);
  L.push(`- 樣本數：${res.total}（成功取得回應 ${res.scored}，失敗 ${res.failed}）`, '');
  L.push('## 目標檢核', '');
  const exactRate = res.cells ? res.cellsExact / res.cells : 0;
  L.push('| 指標 | 實測 | 目標 | 結果 |', '|---|---|---|---|');
  L.push(`| 欄位完全正確率 | ${pct(res.cellsExact, res.cells)} | ≥ 85% | ${exactRate >= 0.85 ? '達標' : '未達標'} |`);
  L.push(`| 欄位正規化後正確率 | ${pct(res.cellsNorm, res.cells)} | — | — |`);
  L.push(`| 整張照片全對（正規化後） | ${pct(res.photosAllRight, res.scored)} | — | — |`);
  L.push(`| 幻覺填值次數 | ${res.hallucinations} | 0 | ${res.hallucinations === 0 ? '達標' : '未達標'} |`, '');
  L.push('## 各欄位準確率', '');
  const types = Object.keys(ERROR_TYPES);
  L.push(`| 欄位 | 樣本 | 完全相符 | 正規化後相符 | ${types.map(t => ERROR_TYPES[t]).join(' | ')} |`);
  L.push(`|---|---|---|---|${types.map(() => '---').join('|')}|`);
  for (const [k, s] of Object.entries(res.per))
    L.push(`| ${k} | ${s.n} | ${pct(s.exact, s.n)} | ${pct(s.norm, s.n)} | ${types.map(t => s.errors[t] || 0).join(' | ')} |`);
  L.push('', '## 錯誤明細', '');
  if (!res.errorList.length) L.push('（無）');
  else {
    L.push('| 照片 | 欄位 | 類型 | 正解 | AI 讀到 |', '|---|---|---|---|---|');
    for (const e of res.errorList) L.push(`| ${cell(e.file)} | ${e.key} | ${ERROR_TYPES[e.type]} | ${cell(e.label) || '（空）'} | ${cell(e.pred) || '（空）'} |`);
  }
  if (meta.failures?.length) {
    L.push('', '## 呼叫失敗', '');
    for (const f of meta.failures) L.push(`- ${f.file}：${f.error}`);
  }
  L.push('', '> 只列實測結果。照片未納入版本控制（eval/photos/ 已加入 .gitignore）。');
  return L.join('\n') + '\n';
}

// 簡易 CSV 解析（支援雙引號、逗號、換行）
export function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...body] = rows.filter(r => r.some(x => x.trim()));
  if (!head) return [];
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}
