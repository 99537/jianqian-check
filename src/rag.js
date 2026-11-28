// RAG（檢索增強生成）：法規問答。純函式，不碰 DOM，可在 Node 測試。
// 角色界線：RAG 只負責「解釋」，不影響燈號與分數（燈號仍只由 rules.js 決定）。
// 檢索：中文字元雙字詞（bigram）＋ BM25，外加白話詞→法條用語的查詢擴充表；不需向量資料庫，可在瀏覽器單檔運行。
// 生成：只把檢索到的條文交給 LLM，要求逐句標註條號，並在輸出後檢查引用是否都在檢索結果內。

// 白話 → 法條用語（查詢擴充）。只加詞，不改原問題。
export const SYNONYMS = [
  [/個人帳戶|轉帳|匯款|掃碼|帳號|LINE ?Pay|街口/i, '捐款專戶 郵局 金融機構 開立'],
  [/收據|證明|抵稅/, '開立收據 載明 勸募許可文號 捐贈人 捐贈金額'],
  [/工作證|證件|許可函|許可證/, '主動出示 主管機關許可文件 工作證'],
  [/過期|期限|到期|逾期|時間|多久|期間/, '勸募活動期間 逾許可勸募活動期間 最長 一年'],
  [/個人|自己|私人|誰可以|什麼人|哪些團體/, '勸募團體 公立學校 行政法人 公益性社團法人 財團法人 勸募主體'],
  [/強迫|施壓|催促|勒索|不讓.*走|逼/, '強制攤派 強迫方式'],
  [/罰|處罰|違法|後果|會怎樣/, '罰鍰 經制止仍不遵從 處新臺幣'],
  [/還錢|退錢|退還|返還|錢.*(怎麼辦|怎麼處理|會怎樣)/, '返還捐贈人 原捐贈人 未經許可'],
  [/政府|機關|公所|區公所/, '各級政府機關 不得發起勸募 重大災害 國際救援'],
  [/申請|許可|核准|文號/, '申請許可 主管機關 勸募許可文號'],
  [/查|公告|網站|公開/, '主管機關 公告 網站 公開'],
  [/用途|用在哪|花在|支出|費用/, '勸募所得財物 使用計畫 必要支出'],
];

const CN_NUM = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
// 「三十二」「十三」「二十」→ 數字；已是阿拉伯數字則原樣
export function cnToInt(s) {
  if (/^\d+$/.test(s)) return Number(s);
  let n = 0, cur = 0;
  for (const c of s) {
    if (c === '十') { n += (cur || 1) * 10; cur = 0; }
    else if (c === '百') { n += (cur || 1) * 100; cur = 0; }
    else if (c in CN_NUM) cur = CN_NUM[c];
    else return NaN;
  }
  return n + cur;
}

const toHalf = s => String(s ?? '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
const STOP = new Set('的了是在有和與及或之而為於以其者應得不本條例第條項款'.split(''));

// 白話 → 法條固定用語（正規化，套用在所有問題上，不針對特定題目）
export const LAY_TERMS = [
  [/募款|募捐|募錢|捐款活動/g, '勸募'],
  [/捐款|捐錢|捐出/g, '捐贈'],
  [/識別證|名牌|證件/g, '工作證'],
  [/許可證|核准函|許可函/g, '許可文件'],
];
export const normalizeQuery = q => LAY_TERMS.reduce((s, [re, to]) => s.replace(re, to), toHalf(q));

// 中文：雙字詞（bigram）＋單字（以 "u:" 前綴，權重較低，用來接住部分相符）；英數：整詞
export function tokenize(text) {
  const s = toHalf(text).toLowerCase();
  const out = [];
  for (const run of s.match(/[\u4e00-\u9fff]+|[a-z0-9]+/g) || []) {
    if (/^[a-z0-9]+$/.test(run)) { out.push(run); continue; }
    const cs = [...run];
    for (const c of cs) if (!STOP.has(c)) out.push('u:' + c);
    for (let i = 0; i < cs.length - 1; i++) out.push(cs[i] + cs[i + 1]);
  }
  return out;
}
export const UNIGRAM_WEIGHT = 0.3;

// 從問題中找出明確點名的條號，例如「第十三條」「第 13 條」「細則第9條」
export function articleRefs(query) {
  const q = toHalf(query);
  const refs = [];
  for (const m of q.matchAll(/(細則)?\s*第\s*([0-9一二三四五六七八九十百〇零兩]+)\s*條/g)) {
    const n = cnToInt(m[2]);
    if (Number.isFinite(n) && n > 0) refs.push({ detail: !!m[1], article: `第${n}條` });
  }
  return refs;
}

export function expandQuery(query) {
  const q = normalizeQuery(query);
  const extra = SYNONYMS.filter(([re]) => re.test(query) || re.test(q)).map(([, add]) => add);
  return [q, ...extra].join(' ');
}

const K1 = 1.2, B = 0.75;

export function buildIndex(docs) {
  const tfs = docs.map(d => {
    const tf = new Map();
    for (const t of tokenize(d.text)) tf.set(t, (tf.get(t) || 0) + 1);
    return tf;
  });
  const lens = tfs.map(tf => [...tf.values()].reduce((a, b) => a + b, 0));
  const df = new Map();
  for (const tf of tfs) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const avg = lens.reduce((a, b) => a + b, 0) / (docs.length || 1);
  return { docs, tfs, lens, df, avg, N: docs.length };
}

/**
 * 檢索最相關的條文。
 * @returns {{doc:object, score:number}[]} 依分數排序，最多 k 筆，分數 > 0
 */
export function search(index, query, k = 4) {
  const q = [...new Set(tokenize(expandQuery(query)))];
  const refs = articleRefs(query);
  const scored = index.docs.map((doc, i) => {
    let s = 0;
    const tf = index.tfs[i];
    for (const t of q) {
      const f = tf.get(t);
      if (!f) continue;
      const n = index.df.get(t);
      const idf = Math.log(1 + (index.N - n + 0.5) / (n + 0.5));
      s += (t.startsWith('u:') ? UNIGRAM_WEIGHT : 1) * idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * index.lens[i] / index.avg));
    }
    // 明確點名條號：直接置頂（條例優先，除非寫了「細則」）
    for (const r of refs) if (doc.article === r.article && doc.law.endsWith('細則') === r.detail) s += 100;
    return { doc, score: s };
  });
  return scored.filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
}

export const citeTag = doc => `${doc.law.endsWith('細則') ? '細則' : '條例'}${doc.article}`;

/**
 * 組出「只能根據條文回答」的提示詞。
 * @param {string} question 使用者問題
 * @param {{doc:object}[]} hits 檢索結果
 * @param {string[]} context 目前查核結果中的發現（只當背景，不得據以改判）
 */
export function buildPrompt(question, hits, context = []) {
  const passages = hits.map(h => `[${citeTag(h.doc)}]《${h.doc.law}》${h.doc.article}\n${h.doc.text}`).join('\n\n');
  return `你是台灣《公益勸募條例》的條文解說助手，對象是在街頭遇到募款的一般民眾。
規則：
1. 只能根據下方「條文」回答，不得使用條文以外的知識，也不得自行推論罰則或金額。
2. 每一句陳述後面用方括號標出依據，例如 [條例第16條]，標籤必須和條文前的標籤一字不差。
3. 條文沒有直接規定的事，就回答「條文沒有直接規定這點，建議向所在縣市社會局（處）或衛福部詢問」，不要猜。
4. 不得使用「詐騙」一詞，不得指控或評價任何特定團體；只能說「標示不齊」「需查證」「建議暫緩」。
5. 這不是法律意見。用繁體中文、白話、150 字以內，不要用 Markdown 標題。
${context.length ? `\n使用者目前的查核結果（只當背景，燈號已由規則決定，你不得改判）：\n- ${context.join('\n- ')}\n` : ''}
條文：
${passages || '（沒有找到相關條文）'}

問題：${question}`;
}

// 檢查回答中的 [條例第N條] 引用是否都在檢索結果中；沒有引用也算不合格。
export function checkCitations(answer, hits) {
  const allowed = new Set(hits.map(h => citeTag(h.doc)));
  const cited = [...String(answer).matchAll(/\[((?:條例|細則)第[0-9]+條)\]/g)].map(m => m[1]);
  const unknown = [...new Set(cited.filter(c => !allowed.has(c)))];
  const declined = /條文沒有直接規定/.test(answer);
  return { cited: [...new Set(cited)], unknown, ok: unknown.length === 0 && (cited.length > 0 || declined), declined };
}

// ── 查詢改寫（query rewriting）：有 LLM 時，先把白話問題改寫成法條用語再檢索 ──
// 只產生檢索用關鍵詞，不回答問題；改寫結果與原問題一起檢索，改寫失敗就只用原問題。
export function rewritePrompt(question) {
  return `把下面民眾的問題，改寫成《公益勸募條例》條文裡可能出現的法律用語關鍵詞，用來搜尋條文。
只輸出一行、以空白分隔的 3 到 10 個關鍵詞，不要回答問題、不要解釋、不要編造條號。
可用詞彙舉例：勸募團體、勸募活動、許可、主管機關、捐款專戶、收據、工作證、許可文件、勸募活動期間、強迫方式、罰鍰、返還捐贈人、公告、使用計畫、必要支出、公益性社團法人、財團法人。
問題：${question}`;
}
export const parseRewrite = text => String(text ?? '').replace(/[\r\n]+/g, ' ').replace(/[^一-鿿0-9a-zA-Z ]/g, ' ').trim().slice(0, 200);

// 合併原問題與改寫後的檢索結果（原問題中明確點名的條號仍會置頂）
export function searchWithRewrite(index, question, rewrite, k = 4) {
  if (!rewrite) return search(index, question, k);
  return search(index, question + ' ' + rewrite, k);
}
