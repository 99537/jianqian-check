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

// 主要行動：依燈號給一個按鈕
export function primaryAction(level, permit) {
  const hasPermit = !!String(permit || '').trim();
  const hint = hasPermit ? '' : '沒有讀到許可文號，請到系統用團體名稱查。';
  if (level === 'r') return { kind: 'scroll', label: '暫緩捐款，看怎麼處理', href: '#next', hint: '' };
  if (level === 'g') return { kind: 'link', label: '查官方紀錄再捐', href: SASW_URL, copy: hasPermit, hint };
  if (level === 'y') return { kind: 'link', label: '先查官方紀錄', href: SASW_URL, copy: hasPermit, hint };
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
