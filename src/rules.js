// 規則引擎：純函式，不碰 DOM。相同輸入 → 相同輸出，每個判斷都附依據（ref）。
// 架構原則：AI 只負責「讀」，這裡負責「判」，官方系統負責「證」。
// 用語紅線：訊息只能說「標示不齊／需查證／建議暫緩」，不得寫「詐騙」或指控特定團體。

// ── 權重常數表（T4 調權重時只改這裡，並在註解寫明理由）──
// v0.1：權重為假設值，待實拍與情境測試校準。
// v0.2（2026-11-28）：依全國法規資料庫原文更正 ref 條號（專戶 13、收據 16、證件 15、強迫 14），權重未動。
export const WEIGHTS = {
  missingPermit: 3,      // 缺許可文號（條例第7條、衛福部標示規範）
  missingEnd: 2,         // 缺勸募期間結束日（衛福部標示規範）
  missingStart: 0,       // 開始日缺漏不另計分（結束日較關鍵）
  missingOther: 1,       // 缺其他必要標示，每項
  badPermitFormat: 2,    // 文號格式不符
  expired: 3,            // 已超過勸募期間（條例第24條）
  notStarted: 2,         // 勸募期間尚未開始（條例第24條）
  nonLegalOrg: 1,        // 名稱看不出是法人／學校（條例第5條）
  personal: 4,           // 要求轉入個人帳戶（條例第13條：應開立捐款專戶）
  receipt: 3,            // 不願開收據（條例第16條）
  sealok: 3,             // 彌封籤破損或沒有彌封籤（衛福部募款箱作業規範）
  badge: 1,              // 未出示工作證（條例第15條）
  letter: 1,             // 未出示許可函（條例第15條）
  pressure: 1,           // 催促施壓（條例第14條）
  visualFlag: 1,         // AI 視覺異常，每項
};

// 燈號門檻：score <= G_MAX → g；score <= Y_MAX → y；其餘 r
export const THRESHOLDS = { G_MAX: 1, Y_MAX: 4 };

export const PERMIT_RE = /字第\s*[0-9０-９]{6,}\s*號/;
export const LEGAL_ORG_RE = /財團法人|社團法人|基金會|協會|學會|促進會|聯合會|學校|大學|行政法人|醫院/;

export const FIELDS = [
  { k: 'org', l: '勸募團體名稱', w: WEIGHTS.missingOther, req: 1 },
  { k: 'activity', l: '勸募活動名稱', w: WEIGHTS.missingOther, req: 1 },
  { k: 'permit', l: '許可文號', w: WEIGHTS.missingPermit, req: 1, ph: '例：衛部救字第1131361234號' },
  { k: 'start', l: '勸募期間：開始', w: WEIGHTS.missingStart, req: 1, t: 'date' },
  { k: 'end', l: '勸募期間：結束', w: WEIGHTS.missingEnd, req: 1, t: 'date' },
  { k: 'phone', l: '聯絡電話', w: WEIGHTS.missingOther, req: 1 },
  { k: 'address', l: '聯絡地址', w: WEIGHTS.missingOther, req: 1 },
  { k: 'boxno', l: '募款箱編號', w: WEIGHTS.missingOther, req: 1 },
  { k: 'seal', l: '彌封籤（日期、流水號）', w: WEIGHTS.missingOther, req: 1 },
];

export const QS = [
  { k: 'personal', l: '要求轉帳或掃碼到「個人」帳戶／個人 LINE', bad: 'yes', w: WEIGHTS.personal, msg: '要求把錢轉入個人帳戶', ref: '勸募團體應於郵局或金融機構開立捐款專戶（條例第13條）' },
  { k: 'receipt', l: '願意當場或事後開立收據', bad: 'no', w: WEIGHTS.receipt, msg: '不願開立收據', ref: '收受勸募財物應開立收據，載明許可文號、捐贈人、金額與日期（條例第16條、施行細則第9條）' },
  { k: 'sealok', l: '募款箱彌封籤完整、未破損', bad: 'no', w: WEIGHTS.sealok, msg: '彌封籤破損或沒有彌封籤', ref: '衛福部募款箱作業規範' },
  { k: 'badge', l: '募款人出示工作證', bad: 'no', w: WEIGHTS.badge, msg: '未出示工作證', ref: '勸募人員應主動出示許可文件及工作證（條例第15條）' },
  { k: 'letter', l: '能出示勸募許可函（或影本）', bad: 'no', w: WEIGHTS.letter, msg: '無法出示許可函', ref: '勸募人員應主動出示許可文件及工作證（條例第15條）' },
  { k: 'pressure', l: '催促、情緒勒索或不讓你離開', bad: 'yes', w: WEIGHTS.pressure, msg: '有催促或情緒施壓', ref: '勸募不得以強迫方式為之（條例第14條、第25條）' },
];

export const LAW = [
  ['必要標示 7 項', '衛福部：募款箱應標示團體名稱、活動名稱、許可文號、勸募期間、聯絡電話及地址、編號及彌封籤', 'AI 讀取後逐欄檢查是否缺漏'],
  ['許可文號', '條例第7條：勸募活動須向主管機關申請許可', '檢查格式，並引導到公益勸募管理系統查證'],
  ['勸募期間', '條例第12條：期間最長一年；第24條：逾許可期間仍勸募，經制止仍不遵從者處 4–20 萬元罰鍰', '比對今天日期是否在期間內'],
  ['勸募主體', '條例第5條：限公立學校、行政法人、公益性社團法人、財團法人；個人不得發起', '從團體名稱判斷是否像法定主體'],
  ['收據與專戶', '條例第13、16條：應開立捐款專戶；收受財物應開立收據', '現場問答：收據、是否轉入個人帳戶'],
  ['出示證件、不得強迫', '條例第14、15條：應主動出示許可文件及工作證；不得以強迫方式勸募', '現場問答：工作證、許可函、是否催促施壓'],
  ['未許可的後果', '條例第22條：未經許可勸募所得應返還捐贈人', '結果卡提醒保留收據與照片'],
];

// 把 Date 或 'YYYY-MM-DD' 轉成本地日期字串 'YYYY-MM-DD'，以字串比較避免時區問題
export function toISODate(d) {
  if (typeof d === 'string') return d.slice(0, 10);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function levelOf(score) {
  return score <= THRESHOLDS.G_MAX ? 'g' : score <= THRESHOLDS.Y_MAX ? 'y' : 'r';
}

/**
 * @param {Record<string,string>} fields  抽取欄位（org, activity, permit, start, end, phone, address, boxno, seal）
 * @param {Record<string,'yes'|'no'|'na'>} answers 現場問答
 * @param {string[]} visualFlags AI 視覺提示
 * @param {Date|string} today 今天（測試時傳固定值）
 * @returns {{score:number, level:'g'|'y'|'r'|null, findings:{cls:'bad'|'warn'|'ok',msg:string,ref:string,w:number}[]}}
 *          沒有任何輸入時 level 為 null。
 */
export function evaluate(fields = {}, answers = {}, visualFlags = [], today = new Date()) {
  const val = k => String(fields[k] ?? '').trim();
  const ans = k => answers[k] || 'na';
  const findings = [];
  let score = 0, filled = 0;
  const add = (cls, msg, ref, w = 0) => { findings.push({ cls, msg, ref, w }); score += w; };

  const missing = [];
  let missingW = 0;
  for (const f of FIELDS) {
    if (val(f.k)) filled++;
    else if (f.req) { missing.push(f.l); missingW += f.w; }
  }
  const answered = QS.some(q => ans(q.k) !== 'na');
  if (!filled && !answered && !visualFlags.length) return { score: 0, level: null, findings: [] };

  if (missing.length) add(missing.length > 3 ? 'bad' : 'warn', `缺少標示：${missing.join('、')}`, '衛福部募款箱必要標示規範', missingW);
  else add('ok', '7 項必要標示都有填寫', '衛福部募款箱必要標示規範');

  const p = val('permit');
  if (p) {
    if (PERMIT_RE.test(p)) add('ok', '許可文號格式符合常見樣式（仍須上網核對）', '條例第7條');
    else add('warn', '許可文號格式不像主管機關常見文號（應為「○○字第…號」）', '條例第7條', WEIGHTS.badPermitFormat);
  }

  const s = val('start'), e = val('end'), t = toISODate(today);
  if (e) {
    if (e < t) add('bad', `勸募期間已於 ${e} 結束，仍在募款`, '條例第24條：逾期勸募可處罰鍰', WEIGHTS.expired);
    else if (s && s > t) add('warn', `勸募期間尚未開始（${s} 起）`, '條例第24條', WEIGHTS.notStarted);
    else add('ok', `今天在勸募期間內（至 ${e}）`, '條例第24條');
  }

  const o = val('org');
  if (o) {
    if (LEGAL_ORG_RE.test(o)) add('ok', '團體名稱看得出是法人或學校', '條例第5條（仍需確認為公益性法人）');
    else add('warn', '從名稱看不出是法定勸募主體（個人不得發起勸募）', '條例第5條', WEIGHTS.nonLegalOrg);
  }

  for (const q of QS) {
    const a = ans(q.k);
    if (a === q.bad) add(q.w >= 3 ? 'bad' : 'warn', q.msg, q.ref, q.w);
    else if (a !== 'na' && q.w >= 3) add('ok', q.l.replace('要求', '未要求'), q.ref);
  }
  for (const v of visualFlags) add('warn', '照片判讀：' + v, 'AI 視覺提示，請人工確認', WEIGHTS.visualFlag);

  const order = { bad: 0, warn: 1, ok: 2 };
  findings.sort((a, b) => order[a.cls] - order[b.cls]);
  return { score, level: levelOf(score), findings };
}
