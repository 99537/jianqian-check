// 抽取用提示詞與清洗函式。網頁（claude.use('sample')）與評測腳本（Anthropic API）共用同一份。
// T3 規則：不准為了提高準確率放寬「看不到就留空」的要求。改版時更新 PROMPT_VERSION 並記錄在 eval/CHANGELOG.md。

export const PROMPT_VERSION = 'v0.1';

export const EXTRACT_KEYS = ['org', 'activity', 'permit', 'start', 'end', 'phone', 'address', 'boxno', 'seal'];

export const PROMPT = `你是台灣街頭募款箱與勸募證件的「標示判讀助手」。只轉錄照片中實際看得到的文字，絕對不要猜測或補寫；看不到、看不清的欄位一律填空字串。
請只回傳一個 JSON 物件，鍵如下：
org（勸募團體名稱）、activity（勸募活動名稱）、permit（許可文號，原樣抄錄，如「衛部救字第…號」）、
start、end（勸募期間起訖，轉成西元 YYYY-MM-DD；民國年加 1911）、phone、address、boxno（募款箱編號）、
seal（彌封籤上的日期與流水號原文）、
visual_flags（字串陣列，只列你在照片中真的看到的可疑處，例如「許可文號為手寫」「文號被貼紙覆蓋」「彌封籤看似破損或重貼」「照片中不是募款箱或證件」；沒有就空陣列）。
不要輸出 JSON 以外的任何文字。`;

const MAX_LEN = 120, MAX_FLAGS = 5, MAX_FLAG_LEN = 60;

function isValidISODate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 從模型回傳的文字中取出 JSON 物件（容忍前後多餘文字或 ```json 包裝）
export function parseModelJSON(text) {
  if (text && typeof text === 'object') return text;
  const m = String(text ?? '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('回應中找不到 JSON 物件');
  return JSON.parse(m[0]);
}

// 型別、長度、日期格式清洗。非字串一律變空字串；不合法日期一律清空（寧可留空也不留錯值）。
export function cleanExtraction(raw) {
  const out = raw && typeof raw === 'object' ? raw : {};
  const clean = {};
  for (const k of EXTRACT_KEYS) {
    const v = out[k];
    clean[k] = typeof v === 'string' ? v.trim().slice(0, MAX_LEN) : '';
  }
  for (const k of ['start', 'end']) if (clean[k] && !isValidISODate(clean[k])) clean[k] = '';
  clean.visual_flags = Array.isArray(out.visual_flags)
    ? out.visual_flags.filter(x => typeof x === 'string' && x.trim()).slice(0, MAX_FLAGS).map(x => x.trim().slice(0, MAX_FLAG_LEN))
    : [];
  return clean;
}
