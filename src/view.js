// 結果卡的純函式：只決定「怎麼呈現」，不改 evaluate() 的分數與燈號。
export const SASW_URL = 'https://sasw.mohw.gov.tw/app39/';

// 燈號文字：每個燈號都有文字，不只靠顏色辨識
export const LEVEL_TEXT = {
  g: { tag: '低風險', verdict: '標示大致齊全', summary: '標示與現場狀況未見明顯異常，捐款前仍建議花 30 秒上網核對文號。' },
  y: { tag: '需查證', verdict: '資訊不完整，先查證', summary: '有部分標示缺漏或狀況不明，建議先查官方系統再決定。' },
  r: { tag: '高風險', verdict: '多項不符，建議暫緩', summary: '多項必要條件不符，建議先不要捐，並依下方方式查證或反映。' },
};

// 主要原因：只取「不符」「注意」，依分數由高到低取前 n 條；同分保留原本順序（不符在前）
export function topReasons(findings, n = 3) {
  return findings
    .map((f, i) => ({ f, i }))
    .filter(x => x.f.cls !== 'ok')
    .sort((a, b) => b.f.w - a.f.w || a.i - b.i)
    .slice(0, n)
    .map(x => x.f);
}

// 公益勸募管理系統的查詢頁都接受 GET 參數，可以直接帶入文號或團體名稱
// （勸募活動：qestNo＝許可文號；勸募團體：qdisplayName＝團體名稱。2026-11-29 實測可用）
export const SASW = {
  activity: 'https://sasw.mohw.gov.tw/app39/fundactivity/fundactivityIndex',
  group: 'https://sasw.mohw.gov.tw/app39/fundgroup/fundgroupIndex',
  violation: 'https://sasw.mohw.gov.tw/app39/violation/violationIndex',
};
export function saswLink(permit, org) {
  const p = String(permit || '').trim(), o = String(org || '').trim();
  if (p) return { href: `${SASW.activity}?qestNo=${encodeURIComponent(p)}`, by: 'permit' };
  if (o) return { href: `${SASW.group}?qdisplayName=${encodeURIComponent(o)}`, by: 'org' };
  return { href: SASW_URL, by: 'none' };
}

// 主要行動：依燈號給一個按鈕；查詢連結直接帶入文號（沒有文號就帶團體名稱）
export function primaryAction(level, permit, org) {
  const link = saswLink(permit, org);
  const hint = link.by === 'permit' ? '' : link.by === 'org' ? '沒有讀到許可文號，已改用團體名稱查詢。' : '沒有讀到許可文號，請到系統用團體名稱查。';
  if (level === 'r') return { kind: 'scroll', label: '暫緩捐款，看怎麼處理', href: '#next', hint: '' };
  if (level === 'g') return { kind: 'link', label: '查官方紀錄再捐', href: link.href, copy: link.by === 'permit', hint };
  if (level === 'y') return { kind: 'link', label: '先查官方紀錄', href: link.href, copy: link.by === 'permit', hint };
  return null;
}

// 把回答切成文字段與引用段，讓介面用 DOM 節點組回去（AI 文字一律當純文字，不經 innerHTML）
export function splitCitations(text) {
  const out = [], re = /\[((?:條例|細則)第[0-9]+條)\]/g;
  let last = 0, m;
  const str = String(text ?? '');
  while ((m = re.exec(str))) {
    if (m.index > last) out.push({ text: str.slice(last, m.index) });
    out.push({ cite: m[1] });
    last = m.index + m[0].length;
  }
  if (last < str.length) out.push({ text: str.slice(last) });
  return out;
}

export const AI_TAG = 'AI 白話說明，僅供參考，以下方條文原文為準；不影響查核燈號。';
export const SRC_TAG = '以下為相關條文原文，僅供參考；不影響查核燈號。';

// ── 設定（側邊欄）：只影響呈現，不影響判斷 ──
export const SETTING_OPTIONS = {
  font: ['m', 'l', 'xl'],              // 標準／大／特大
  theme: ['system', 'light', 'dark'],  // 跟隨系統／淺色／深色
  qmode: ['auto', 'one', 'all'],       // 現場問答：自動／一次一題／全部列出
};
export const FONT_ZOOM = { m: 1, l: 1.15, xl: 1.3 };
export const DEFAULT_SETTINGS = { font: 'm', theme: 'system', qmode: 'auto', simple: false, motion: false, open: false };

// 把存下來的設定（可能是舊版、壞掉或被竄改的 JSON）整理成合法值
export function normalizeSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const s = { ...DEFAULT_SETTINGS };
  for (const [k, opts] of Object.entries(SETTING_OPTIONS)) if (opts.includes(o[k])) s[k] = o[k];
  for (const k of ['simple', 'motion', 'open']) if (typeof o[k] === 'boolean') s[k] = o[k];
  return s;
}

// 舊版 U5「字放大」(localStorage 'jqcx-big' = '1') 轉成新設定
export function migrateLegacyBig(flag) {
  return flag === '1' ? { font: 'l', simple: true } : {};
}

// ── 依需求規格（v0.3）新增的純函式 ──
export const MAX_PHOTOS = 3;
// FR-01：只收圖片、最多 3 張；回報略過的數量讓介面提示
export function pickImages(list, max = MAX_PHOTOS) {
  const all = [...list];
  const imgs = all.filter(f => String(f.type || '').startsWith('image/'));
  return { files: imgs.slice(0, max), nonImage: all.length - imgs.length, over: Math.max(0, imgs.length - max) };
}

// FR-02：縮到最長邊 ≤ max，不放大
export function fitSize(w, h, max = 1600) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

// FR-23／NFR-03：AI 回答若出現紅線用語，改寫掉並回報（介面會加註提示）
export function redactRedline(text) {
  const str = String(text ?? '');
  const hit = /詐騙/.test(str); // redline-ok：偵測用
  return { text: hit ? str.replace(/詐騙/g, '［不當用語已移除］') : str, hit }; // redline-ok
}

// FR-28：只接受衛福部網域、https 的 QR Code 連結，其餘一律不給連結
export function officialQR(raw) {
  try {
    const u = new URL(String(raw).trim());
    if (u.protocol !== 'https:') return null;
    if (!(u.hostname === 'mohw.gov.tw' || u.hostname.endsWith('.mohw.gov.tw'))) return null;
    return u.href;
  } catch (e) { return null; }
}

// FR-29：整理反映資料（純文字，可複製）。只陳述標示與現場狀況，不下結論、不寫紅線用語。
export function buildReport({ when, place = '', fields = {}, findings = [], level, photos = 0 }) {
  const lv = LEVEL_TEXT[level]?.tag || '未判定';
  const issues = findings.filter(f => f.cls !== 'ok');
  const lines = [
    '【街頭勸募標示查核紀錄】',
    `時間：${when}`,
    `地點：${place.trim() || '（未填）'}`,
    `勸募團體名稱：${fields.org || '（未見）'}`,
    `勸募活動名稱：${fields.activity || '（未見）'}`,
    `許可文號：${fields.permit || '（未見）'}`,
    `勸募期間：${fields.start || '？'} 至 ${fields.end || '？'}`,
    `募款箱編號：${fields.boxno || '（未見）'}`,
    `查核結果：${lv}（僅代表標示是否齊全，需以主管機關紀錄為準）`,
    '標示不齊或需查證的項目：',
    ...(issues.length ? issues.map((f, i) => `${i + 1}. ${f.msg}（${f.ref}）`) : ['（無）']),
    `照片：${photos ? `拍攝 ${photos} 張，請另行附上` : '無'}（本工具不儲存照片）`,
    `官方查詢：${saswLink(fields.permit, fields.org).href}`,
    '反映管道：所在縣市社會局（處）；衛福部公益勸募管理系統 https://sasw.mohw.gov.tw/app39/',
  ];
  return lines.join('\n');
}
