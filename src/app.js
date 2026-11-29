// 介面層：只負責 DOM、照片處理與呼叫 AI；判斷一律交給 rules.js 的 evaluate()。
import { FIELDS, QS, LAW, THRESHOLDS, evaluate } from './rules.js';
import { PROMPT, cleanExtraction, parseModelJSON } from './prompt.js';
import { LAW_DOCS } from './laws.js';
import { demoData } from './demos.js';
import { LEVEL_TEXT, topReasons, primaryAction, saswLink, splitCitations, AI_TAG, SRC_TAG, SETTING_OPTIONS, DEFAULT_SETTINGS, normalizeSettings, migrateLegacyBig,
  pickImages, fitSize, redactRedline, officialQR, buildReport, MAX_PHOTOS } from './view.js';
import { buildIndex, searchWithRewrite, buildPrompt, checkCitations, rewritePrompt, parseRewrite, citeTag } from './rag.js';

const $ = s => document.querySelector(s);
let settings = { ...DEFAULT_SETTINGS }; // 介面設定，實際載入在檔案最後
const reduceMotion = () => settings.motion || matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrollOpt = block => ({ behavior: reduceMotion() ? 'auto' : 'smooth', block });
$('#lawRows').innerHTML = LAW.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
$('#fields').innerHTML = FIELDS.map(f => `<div class="fr" id="fr_${f.k}"><dt>${f.l}</dt><dd class="v" id="v_${f.k}"></dd><dd class="ed"><label class="f"><span class="fl">${f.l}</span><input id="f_${f.k}" type="${f.t || 'text'}" ${f.ph ? `placeholder="${f.ph}"` : ''} autocomplete="off"></label></dd><dd class="ea"><button type="button" class="ghost absent" data-k="${f.k}" hidden>現場確認沒有<span class="sr">${f.l}</span></button><button type="button" class="ghost edit" data-k="${f.k}" aria-expanded="false" aria-controls="f_${f.k}">修改<span class="sr">${f.l}</span></button></dd></div>`).join('');
$('#qs').innerHTML = QS.map(q => `<div class="q"><span>${q.l}</span><span class="seg" role="radiogroup" aria-label="${q.l}">${[['yes', '是'], ['no', '否'], ['na', '不確定']].map(([v, t]) => `<label><input type="radio" name="q_${q.k}" value="${v}" ${v === 'na' ? 'checked' : ''}>${t}</label>`).join('')}</span></div>`).join('');

// ── 現場問答：一次一題（手機預設，或設定強制）；否則列表。兩種版面共用同一組 radio，答案不會遺失。 ──
const narrow = matchMedia('(max-width: 599px)');
let qi = 0;
function showQ(i) {
  qi = Math.max(0, Math.min(QS.length - 1, i));
  document.querySelectorAll('#qs .q').forEach((el, j) => el.classList.toggle('cur', j === qi));
  $('#qpos').textContent = `第 ${qi + 1} 題／共 ${QS.length} 題`;
  $('#qPrev').disabled = qi === 0;
  $('#qNext').textContent = qi === QS.length - 1 ? '看結果' : '下一題';
}
function nextQ() {
  if (qi < QS.length - 1) { showQ(qi + 1); const r = document.querySelector('#qs .q.cur input:checked'); r && r.focus({ preventScroll: true }); }
  else $('#sheet').scrollIntoView(scrollOpt('start'));
}
$('#qPrev').onclick = () => showQ(qi - 1);
$('#qNext').onclick = nextQ;
let qTimer = 0;
// 只有點／觸「選項標籤」才自動跳題；鍵盤方向鍵切換選項時（click 只落在 input 上）不跳，避免誤跳
$('#qs').addEventListener('click', e => {
  if (!document.documentElement.classList.contains('qone') || !e.target.closest('.seg label') || e.target.tagName === 'INPUT') return;
  clearTimeout(qTimer); qTimer = setTimeout(nextQ, 250);
});
showQ(0);

let visualFlags = [];
let lastFindings = [];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const val = k => ($('#f_' + k).value || '').trim();
const ans = k => (document.querySelector(`input[name="q_${k}"]:checked`) || {}).value || 'na';

// 欄位來源：'ai' AI 讀到｜'missing-in-photo' AI 留空（照片中沒有看到）｜'absent' 使用者在現場確認沒有｜'user' 使用者改過。
// FR-07：'missing-in-photo' 且仍為空的欄位不計入缺漏；'absent'、'user'、手動模式的空欄位照常計分。
const fieldSource = {};
let reviewMode = false;
function setReview(on) {
  reviewMode = on;
  $('#form').classList.toggle('review', on);
  $('#reviewHint').hidden = $('#toManual').hidden = !on;
  $('#formTitle').textContent = on ? '核對 AI 讀到的內容' : '確認標示內容（可手動修改）';
  for (const fr of document.querySelectorAll('.fr.editing')) closeEdit(fr.id.slice(3), false);
  renderReview();
}
function renderReview() {
  if (!reviewMode) return;
  for (const f of FIELDS) {
    const v = val(f.k), src = fieldSource[f.k], el = $('#v_' + f.k);
    el.textContent = '';
    const tag = (cls, t) => { const x = document.createElement('span'); x.className = cls; x.textContent = t; el.append(x); };
    if (v) el.append(v); else tag('miss', src === 'user' ? '（已清空）' : src === 'absent' ? '現場確認沒有標示' : '照片中沒有看到（不計分）');
    if (src === 'ai' && v) tag('tag', 'AI 讀到');
    if (src === 'user') tag('tag user', '已手動修改');
    const ab = $('#fr_' + f.k).querySelector('.absent');
    ab.hidden = !!v || !(src === 'missing-in-photo' || src === 'absent');
    ab.firstChild.textContent = src === 'absent' ? '改回沒拍到' : '現場確認沒有';
    ab.setAttribute('aria-pressed', String(src === 'absent'));
  }
}
function openEdit(k) {
  const fr = $('#fr_' + k), btn = fr.querySelector('.edit');
  fr.classList.add('editing'); btn.firstChild.textContent = '完成'; btn.setAttribute('aria-expanded', 'true');
  $('#f_' + k).focus();
}
function closeEdit(k, focusBtn) {
  const fr = $('#fr_' + k), btn = fr.querySelector('.edit');
  fr.classList.remove('editing'); btn.firstChild.textContent = '修改'; btn.setAttribute('aria-expanded', 'false');
  renderReview(); if (focusBtn) btn.focus();
}
$('#fields').addEventListener('click', e => {
  const a = e.target.closest('.absent');
  if (a) { const k = a.dataset.k; fieldSource[k] = fieldSource[k] === 'absent' ? 'missing-in-photo' : 'absent'; update(); a.focus(); return; }
  const b = e.target.closest('.edit'); if (!b) return;
  const k = b.dataset.k; $('#fr_' + k).classList.contains('editing') ? closeEdit(k, true) : openEdit(k);
});
// 點「完成」時不讓輸入框先失焦（Safari 的按鈕不取得焦點）
$('#fields').addEventListener('mousedown', e => { if (e.target.closest('.fr.editing .edit')) e.preventDefault(); });
$('#fields').addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== 'Escape') return;
  const fr = e.target.closest('.fr'); if (!reviewMode || !fr || e.target.tagName !== 'INPUT') return;
  e.preventDefault(); closeEdit(fr.id.slice(3), true);
});
$('#fields').addEventListener('focusout', e => {
  const fr = e.target.closest('.fr');
  if (reviewMode && fr && fr.classList.contains('editing') && !fr.contains(e.relatedTarget)) closeEdit(fr.id.slice(3), false);
});
$('#fields').addEventListener('input', e => { if (e.target.id?.startsWith('f_')) fieldSource[e.target.id.slice(2)] = 'user'; });
$('#form').addEventListener('submit', e => e.preventDefault());
$('#toManual').onclick = () => { setReview(false); $('#f_org').focus(); };

function collect() {
  const fields = {}, answers = {};
  for (const f of FIELDS) fields[f.k] = val(f.k);
  for (const q of QS) answers[q.k] = ans(q.k);
  return { fields, answers };
}

const unseenKeys = () => FIELDS.filter(f => fieldSource[f.k] === 'missing-in-photo' && !val(f.k)).map(f => f.k);
let lastResult = null;
function update() {
  const { fields, answers } = collect();
  const r = evaluate(fields, answers, visualFlags, new Date(), unseenKeys());
  lastResult = r;
  lastFindings = r.findings.filter(f => f.cls !== 'ok');
  renderChips();
  renderReview();
  render(r.level ? { ...r, p: fields.permit, org: fields.org } : null);
  const sl = saswLink(fields.permit, fields.org);
  $('#saswLink').href = sl.href;
  $('#saswBy').textContent = sl.by === 'permit' ? '查詢許可文號' : sl.by === 'org' ? '用團體名稱查詢（沒有讀到許可文號）' : '查詢許可文號';
}

const li = f => `<li class="${f.cls}">${esc(f.msg)}<small>${esc(f.ref)}</small></li>`;
let action = null;
function render(r) {
  const st = $('#stamp'), bar = $('#bar');
  if (!r) {
    st.className = 'stamp'; st.innerHTML = '未判定<span>— —</span>'; $('#verdict').textContent = '等待資料'; $('#summary').textContent = '上傳照片或填寫左側欄位，結果會即時更新。';
    bar.style.width = '0'; $('#scoreTxt').textContent = '風險分數 0'; $('#find').innerHTML = ''; $('#permitShow').textContent = '';
    $('#act').hidden = $('#reasonsBox').hidden = $('#all').hidden = true; action = null; return;
  }
  const lv = r.level, T = LEVEL_TEXT[lv];
  // 第一層：燈號＋結論＋一個主要行動
  const prev = st.className; st.className = 'stamp ' + lv; st.innerHTML = `${T.tag}<span>分數 ${r.score}</span>`;
  if (prev !== st.className && !reduceMotion()) { st.classList.add('pop'); setTimeout(() => st.classList.remove('pop'), 350); }
  $('#verdict').textContent = T.verdict; $('#summary').textContent = T.summary;
  action = primaryAction(lv, r.p, r.org);
  const pa = $('#primary');
  pa.textContent = action.label; pa.href = action.href;
  if (action.kind === 'link') { pa.target = '_blank'; pa.rel = 'noopener'; } else { pa.removeAttribute('target'); pa.removeAttribute('rel'); }
  $('#act').className = 'act ' + lv; $('#act').hidden = false;
  $('#actHint').textContent = action.hint || (action.copy ? '會直接開啟這個許可文號在官方系統的查詢結果，也會幫你複製文號。' : '');
  // 第二層：主要原因（最多 3 條，附出處）
  const top = topReasons(r.findings);
  $('#reasons').innerHTML = top.map(li).join('');
  $('#reasonsBox').hidden = !top.length;
  // 第三層：完整明細（預設收合）
  $('#all').hidden = false;
  $('#allSum').textContent = `看全部 ${r.findings.length} 項檢查與風險分數`;
  bar.style.width = Math.min(100, r.score / 12 * 100) + '%'; bar.style.background = `var(--${lv === 'g' ? 'green' : lv === 'y' ? 'amber' : 'red'})`;
  $('#scoreTxt').textContent = `風險分數 ${r.score}（0–${THRESHOLDS.G_MAX} 低、${THRESHOLDS.G_MAX + 1}–${THRESHOLDS.Y_MAX} 需查證、${THRESHOLDS.Y_MAX + 1} 以上高）`;
  $('#find').innerHTML = r.findings.map(li).join('');
  $('#permitShow').innerHTML = r.p ? `「<span class="permit">${esc(r.p)}</span>」` : '';
}
$('#primary').addEventListener('click', async e => {
  if (!action) return;
  if (action.kind === 'scroll') {
    e.preventDefault();
    $('#next').scrollIntoView(scrollOpt('start')); $('#next').focus({ preventScroll: true });
  } else if (action.copy) {
    try { await navigator.clipboard.writeText(val('permit')); status('已開啟官方查詢結果，並複製許可文號。'); } catch (err) { status('無法自動複製，請手動輸入許可文號。', 1); }
  }
});
document.addEventListener('input', update); document.addEventListener('change', update);

function fill(o, asAI = false) {
  for (const f of FIELDS) { $('#f_' + f.k).value = o[f.k] || ''; if (asAI) fieldSource[f.k] = o[f.k] ? 'ai' : 'missing-in-photo'; }
  visualFlags = o.visual_flags || [];
  if (asAI) setReview(true);
  update();
}
function setQ(o) { for (const q of QS) { const el = document.querySelector(`input[name="q_${q.k}"][value="${o[q.k] || 'na'}"]`); if (el) el.checked = true; } }
function loadDemo(w, msg) {
  const d = demoData(w, new Date());
  setQ(d.answers); fill({ ...d.fields, visual_flags: d.visual_flags }, true); // 示範＝模擬 AI 讀取結果
  status(msg);
  if (matchMedia('(max-width: 860px)').matches) $('#sheet').scrollIntoView(scrollOpt('start'));
}
$('#demoA').onclick = () => loadDemo('A', '已載入示範資料（虛構，模擬 AI 讀取結果）。');
$('#demoB').onclick = () => loadDemo('B', '已載入可疑情境示範（虛構，模擬 AI 讀取結果）。');

let files = [];
const status = (m, err) => { const s = $('#status'); s.textContent = m; s.className = 'status' + (err ? ' err' : ''); };
let photosSent = false; // NFR-07：同一組照片只送 AI 一次
const readLabel = () => { $('#read').textContent = photosSent ? '已讀取（照片只送出一次）' : 'AI 讀取標示'; $('#read').disabled = !files.length || !sampler || photosSent; };
function setFiles(list) {
  const r = pickImages(list);
  files = r.files; photosSent = false;
  $('#thumbs').innerHTML = ''; for (const f of files) { const i = new Image(); i.alt = '已選照片'; i.src = URL.createObjectURL(f); $('#thumbs').appendChild(i); }
  const skip = [r.nonImage && `略過 ${r.nonImage} 個非圖片檔`, r.over && `最多 ${MAX_PHOTOS} 張，略過第 ${MAX_PHOTOS + 1} 張起的 ${r.over} 張`].filter(Boolean);
  status(files.length ? `已選 ${files.length} 張照片${skip.length ? '；' + skip.join('；') : ''}。` : skip.length ? skip.join('；') + '。' : '', !files.length && skip.length);
  readLabel(); scanQR(files);
}
// FR-28：在瀏覽器本機辨識照片中的 QR Code，只有衛福部網域才給連結；不支援的瀏覽器就不顯示
async function scanQR(list) {
  const box = $('#qrBox'); box.hidden = true; box.textContent = '';
  if (!list.length || !('BarcodeDetector' in window)) return;
  try {
    const det = new BarcodeDetector({ formats: ['qr_code'] });
    const codes = [];
    for (const f of list) { const bmp = await createImageBitmap(f); codes.push(...(await det.detect(bmp)).map(c => c.rawValue)); }
    if (list !== files || !codes.length) return;
    const official = codes.map(officialQR).find(Boolean);
    if (official) {
      box.append('照片中的 QR Code 指向衛福部網站：');
      const a = document.createElement('a'); a.href = official; a.target = '_blank'; a.rel = 'noopener'; a.textContent = '開啟官方活動頁面'; box.append(a);
    } else box.textContent = '照片中有 QR Code，但不是衛福部網站的連結，本工具不提供開啟；請改到公益勸募管理系統查詢，也不要掃碼付款到個人帳戶。';
    box.hidden = false;
  } catch (e) { /* 辨識失敗不影響其他流程 */ }
}
$('#file').addEventListener('change', e => setFiles(e.target.files));
const dz = $('#drop');
dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('on'); });
dz.addEventListener('dragleave', () => dz.classList.remove('on'));
dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('on'); setFiles(e.dataTransfer.files); });

// 照片先縮到最長邊 1600px、JPEG q=0.85；照片不儲存
async function shrink(f) {
  try {
    const b = await createImageBitmap(f); const z = fitSize(b.width, b.height, 1600);
    const c = document.createElement('canvas'); c.width = z.w; c.height = z.h; c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(x => r(x || f), 'image/jpeg', .85));
  } catch (e) { return f; }
}

let sampler = null;
$('#read').onclick = async () => {
  if (!sampler || !files.length || photosSent) return;
  $('#read').disabled = true; status('AI 讀取中…');
  try {
    const lim = await sampler.limits?.().catch(() => null);
    if (lim && !lim.images) { status('此檢視不支援圖片，請手動填寫第 2 步。', 1); return; }
    const imgs = await Promise.all(files.map(shrink));
    let out;
    try { out = await sampler.json(PROMPT, { images: imgs, modelTier: 'default' }); }
    catch (e) { if (e && e.text) out = parseModelJSON(e.text); else throw e; }
    if (!out || typeof out !== 'object') throw new Error('格式不符');
    photosSent = true;
    const clean = cleanExtraction(out);
    fill(clean, true);
    const got = FIELDS.filter(f => clean[f.k]).length;
    status(`讀到 ${got} / ${FIELDS.length} 個欄位，請在第 2 步核對，讀錯的點「修改」，再回答第 3 步。`);
  } catch (e) {
    const c = e && e.code;
    status(c === 'not_granted' ? '未授權使用 AI，請改為手動填寫。' : c === 'rate_limited' ? '使用太頻繁，請稍後再試。' : '讀取失敗，請換一張清楚的照片或手動填寫。', 1);
  } finally { readLabel(); }
};
$('#copy').onclick = async () => {
  const p = val('permit'); if (!p) { $('#copy').textContent = '尚未有文號'; status('尚未有文號可複製，請到系統用團體名稱查詢。', 1); setTimeout(() => $('#copy').textContent = '複製許可文號', 1500); return; }
  try { await navigator.clipboard.writeText(p); $('#copy').textContent = '已複製'; } catch (e) { $('#copy').textContent = '請手動複製'; }
  setTimeout(() => $('#copy').textContent = '複製許可文號', 1500);
};

(async () => {
  try { sampler = await window.claude?.use?.('sample'); } catch (e) { sampler = null; }
  if (!sampler) $('#aiNote').textContent = '此檢視無法使用 AI 讀取照片，請直接在第 2 步手動填寫，或使用示範資料。示範資料為虛構。';
  readLabel();
})();

// 流程圖第二個判斷點：查完官方紀錄後資料是否一致（只給建議，不改分數）
function setMatch(v) {
  $('#matchYes').setAttribute('aria-pressed', String(v === 'yes')); $('#matchNo').setAttribute('aria-pressed', String(v === 'no'));
  $('#matchMsg').textContent = v === 'yes' ? '可以捐款，記得索取載明許可文號的收據。' : v === 'no' ? '建議暫緩捐款。可向所在縣市社會局（處）反映，下方可以整理反映資料；若已有財物損失，可撥打 165 專線。' : '';
}
$('#matchYes').onclick = () => setMatch('yes');
$('#matchNo').onclick = () => { setMatch('no'); $('#reportBox').open = true; };

// FR-29：整理反映資料
$('#rpMake').onclick = async () => {
  const t = buildReport({ when: new Date().toLocaleString('zh-TW', { hour12: false }), place: $('#rpPlace').value, fields: collect().fields, findings: lastResult ? lastResult.findings : [], level: lastResult && lastResult.level, photos: files.length });
  const ta = $('#rpText'); ta.value = t; ta.hidden = false; ta.rows = Math.min(16, t.split('\n').length + 1);
  try { await navigator.clipboard.writeText(t); $('#rpMake').textContent = '已複製'; } catch (e) { ta.select(); $('#rpMake').textContent = '請手動複製下方文字'; }
  setTimeout(() => $('#rpMake').textContent = '產生並複製', 2000);
};

// ── 問法規（RAG）：檢索條文 → 只依條文生成 → 檢查引用。不影響燈號。 ──
const LAW_INDEX = buildIndex(LAW_DOCS);
const DEFAULT_QS = ['個人可以在路邊募款嗎？', '收據上應該寫什麼？', '過了勸募期間還在募款會怎樣？'];
const FINDING_QS = [
  [/個人帳戶/, '可以轉帳到個人帳戶嗎？'], [/收據/, '募款一定要開收據嗎？'], [/工作證|許可函/, '募款人一定要出示工作證和許可文件嗎？'],
  [/催促|施壓/, '募款可以用催促、強迫的方式嗎？'], [/已於.*結束|尚未開始/, '過了勸募期間還在募款會怎樣？'],
  [/法定勸募主體/, '哪些團體可以發起勸募？'], [/許可文號|缺少標示/, '勸募活動要向誰申請許可？'],
];
function renderChips() {
  const qs = [];
  for (const f of lastFindings) for (const [re, q] of FINDING_QS) if (re.test(f.msg) && !qs.includes(q)) qs.push(q);
  for (const q of DEFAULT_QS) if (!qs.includes(q)) qs.push(q);
  $('#chips').innerHTML = qs.slice(0, 4).map(q => `<button type="button" class="ghost">${esc(q)}</button>`).join('');
}
$('#chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { $('#askQ').value = b.textContent; ask(b.textContent); } });
$('#askForm').addEventListener('submit', e => { e.preventDefault(); const q = $('#askQ').value.trim(); if (q) ask(q); });

let askSeq = 0, srcByTag = new Map();
const tagLine = t => { const el = $('#askTag'); el.textContent = t || ''; el.hidden = !t; };
const warn = t => { const el = $('#askWarn'); el.textContent = t || ''; el.hidden = !t; };
function jumpTo(tag) {
  const li = srcByTag.get(tag); if (!li) return;
  li.querySelector('details').open = true;
  li.scrollIntoView(scrollOpt('center'));
  li.querySelector('summary').focus({ preventScroll: true });
  li.classList.add('flash'); setTimeout(() => li.classList.remove('flash'), 1600);
}
// 回答組成：文字用 text node；[條例第N條] 若在檢索結果中，變成可點的錨點
function renderAnswer(el, text) {
  el.textContent = '';
  for (const part of splitCitations(text)) {
    if (part.text) { el.append(part.text); continue; }
    if (!srcByTag.has(part.cite)) { el.append(`[${part.cite}]`); continue; }
    const a = document.createElement('a');
    a.className = 'cite'; a.href = '#askSrc'; a.textContent = `[${part.cite}]`;
    a.setAttribute('aria-label', `看${part.cite}原文`);
    a.addEventListener('click', e => { e.preventDefault(); jumpTo(part.cite); });
    el.append(a);
  }
}
async function ask(q) {
  const seq = ++askSeq, ans = $('#askAns'), btn = $('#askBtn');
  ans.className = 'ans'; ans.textContent = '檢索條文中…'; $('#askSrc').innerHTML = ''; srcByTag = new Map(); tagLine(''); warn(''); btn.disabled = true;
  try {
    let rewrite = '';
    if (sampler) { try { rewrite = parseRewrite((await sampler(rewritePrompt(q), { modelTier: 'quick' })).text); } catch (e) { rewrite = ''; } }
    if (seq !== askSeq) return;
    const hits = searchWithRewrite(LAW_INDEX, q, rewrite, 4);
    $('#askSrc').innerHTML = hits.map(h => `<li><details><summary>《${esc(h.doc.law)}》${esc(h.doc.article)}</summary><p>${esc(h.doc.text)}</p><a href="${esc(h.doc.url)}" target="_blank" rel="noopener">全國法規資料庫原文</a></details></li>`).join('');
    [...$('#askSrc').children].forEach((li, i) => srcByTag.set(citeTag(hits[i].doc), li));
    if (!hits.length) { ans.textContent = '找不到相關條文，建議向所在縣市社會局（處）詢問。'; return; }
    if (!sampler) { tagLine(SRC_TAG); ans.textContent = '此檢視無法使用 AI 生成白話說明，點開下方條文可看原文。'; return; }
    tagLine(AI_TAG);
    ans.textContent = '依條文整理說明中…';
    const context = lastFindings.map(f => f.msg);
    const r = await sampler(buildPrompt(q, hits, context), { modelTier: 'default', onText: ({ text }) => { if (seq === askSeq) ans.textContent = redactRedline(text).text; } });
    if (seq !== askSeq) return;
    const red = redactRedline(r.text); // FR-23：回答不得含紅線用語
    renderAnswer(ans, red.text);
    const c = checkCitations(red.text, hits);
    if (red.hit) warn('這段說明用了不適當的指控用語，已自動移除。結果只代表標示是否齊全，請以下方條文原文為準。');
    else if (!c.ok) warn(`這段說明${c.unknown.length ? `引用了下方沒有列出的條文（${c.unknown.join('、')}），這部分可能不正確` : '沒有標出條文依據'}，請以下方條文原文為準。`);
  } catch (e) {
    if (seq !== askSeq) return;
    const code = e && e.code;
    tagLine(srcByTag.size ? SRC_TAG : '');
    ans.textContent = '';
    warn(code === 'not_granted' ? '未授權使用 AI，請直接閱讀下方條文。' : code === 'rate_limited' ? '使用太頻繁，請稍後再試；下方條文仍可閱讀。' : 'AI 說明失敗，請直接閱讀下方條文。');
  } finally { if (seq === askSeq) btn.disabled = false; }
}
renderChips();

// ── 設定側邊欄：字體大小、深淺色、問答顯示、簡化結果卡、減少動畫。只影響呈現，不影響判斷。 ──
const SET_KEY = 'jqcx-settings';
const wide = matchMedia('(min-width: 1100px)');
const hostTheme = document.documentElement.getAttribute('data-theme'); // 宿主（claude.ai）若有設定，「跟隨系統」時還原
const LABELS = { font: ['標準', '大', '特大'], theme: ['跟隨系統', '淺色', '深色'], qmode: ['自動', '一次一題', '全部列出'] };
for (const [k, id] of [['font', '#setFont'], ['theme', '#setTheme'], ['qmode', '#setQmode']]) {
  $(id).setAttribute('role', 'radiogroup');
  $(id).innerHTML = SETTING_OPTIONS[k].map((v, i) => `<label><input type="radio" name="set_${k}" value="${v}">${LABELS[k][i]}</label>`).join('');
}
function saveSettings() { try { localStorage.setItem(SET_KEY, JSON.stringify(settings)); } catch (e) { /* 無法儲存就只在這次有效 */ } }
function loadSettings() {
  try {
    const raw = localStorage.getItem(SET_KEY);
    if (raw) return normalizeSettings(JSON.parse(raw));
    return normalizeSettings(migrateLegacyBig(localStorage.getItem('jqcx-big')));
  } catch (e) { return normalizeSettings({}); }
}
function applySettings() {
  const h = document.documentElement, s = settings;
  h.classList.toggle('fs-l', s.font === 'l'); h.classList.toggle('fs-xl', s.font === 'xl');
  if (s.theme === 'system') { hostTheme ? h.setAttribute('data-theme', hostTheme) : h.removeAttribute('data-theme'); }
  else h.setAttribute('data-theme', s.theme);
  h.classList.toggle('qone', s.qmode === 'one' || (s.qmode === 'auto' && narrow.matches));
  h.classList.toggle('simple', s.simple);
  h.classList.toggle('reduce', s.motion);
  for (const k of ['font', 'theme', 'qmode']) { const r = document.querySelector(`input[name="set_${k}"][value="${s[k]}"]`); if (r) r.checked = true; }
  $('#setSimple').checked = s.simple; $('#setMotion').checked = s.motion;
  if (typeof syncNav === 'function') syncNav();
}
// 目錄展開／收合：寬螢幕是可左右收合的側欄（記住狀態）；窄螢幕是抽屜
const isOpen = () => $('#side').classList.contains('open');
function setOpen(open, { save = true, focus = false } = {}) {
  const side = $('#side');
  side.classList.toggle('open', open);
  document.documentElement.classList.toggle('side-open', open);
  side.inert = !open && !wide.matches;                 // 窄螢幕收起時不可 Tab 進去
  for (const b of [$('#sideTog'), $('#navBtn')]) b.setAttribute('aria-expanded', String(open));
  $('#sideTog').setAttribute('aria-label', open ? '收合目錄' : '展開目錄');
  $('#scrim').hidden = !open || wide.matches;
  if (save && wide.matches) { settings.open = open; saveSettings(); }
  if (focus) (open ? $('#side a[aria-current=true]') || $('#side a') : wide.matches ? $('#sideTog') : $('#navBtn'))?.focus();
}
$('#sideTog').onclick = () => setOpen(!isOpen(), { focus: !wide.matches });
$('#navBtn').onclick = () => setOpen(true, { focus: true });
$('#scrim').onclick = () => setOpen(false, { focus: true });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && isOpen() && !wide.matches && !$('#setDlg').open) setOpen(false, { focus: true }); });
wide.addEventListener('change', () => { setOpen(wide.matches && settings.open, { save: false }); spy(); });
narrow.addEventListener('change', applySettings);

// 點目錄 → 捲到該區塊並把焦點移過去（螢幕閱讀器也會跟著到）
function navClick(e) {
  const a = e.target.closest('a[data-t]'); if (!a) return;
  e.preventDefault();
  const t = document.getElementById(a.dataset.t); if (!t) return;
  if (!wide.matches) setOpen(false);
  t.scrollIntoView(scrollOpt('start')); t.focus({ preventScroll: true });
  markCurrent(a.dataset.t);
}
$('#navList').addEventListener('click', navClick);
$('#tabbar').addEventListener('click', navClick); // 底部選單（窄螢幕）
// 目前位置標示：取最後一個頂端已經捲過畫面上緣的區塊；寬螢幕的結果卡是固定欄，不參與判斷
const NAV_IDS = [...document.querySelectorAll('#navList a')].map(a => a.dataset.t);
function markCurrent(id) {
  for (const a of document.querySelectorAll('#navList a')) a.setAttribute('aria-current', String(a.dataset.t === id));
  // 底部選單項目較少，一個項目涵蓋相鄰區塊（data-also）
  for (const a of document.querySelectorAll('#tabbar a')) a.setAttribute('aria-current', String(a.dataset.t === id || (a.dataset.also || '').split(' ').includes(id)));
}
function spy() {
  const sticky = getComputedStyle($('#sheet')).position === 'sticky';
  let cur = NAV_IDS[0];
  for (const id of NAV_IDS) {
    const el = document.getElementById(id);
    if (!el || !el.offsetParent && el.tagName !== 'SECTION') continue;
    if (sticky && $('#sheet').contains(el)) continue;
    if (el.getBoundingClientRect().top <= 140) cur = id;
  }
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 4) cur = NAV_IDS[NAV_IDS.length - 1];
  markCurrent(cur);
}
let spyRaf = 0;
addEventListener('scroll', () => { cancelAnimationFrame(spyRaf); spyRaf = requestAnimationFrame(spy); }, { passive: true });
// 簡化結果卡時，問法規被收起，目錄也一起隱藏該項
function syncNav() { for (const a of document.querySelectorAll('#tabbar a')) { const t = document.getElementById(a.dataset.t); a.hidden = !t || getComputedStyle(t).display === 'none'; } for (const a of document.querySelectorAll('#navList a')) { const t = document.getElementById(a.dataset.t); a.parentElement.hidden = !t || getComputedStyle(t).display === 'none'; } }

// 齒輪 → 設定對話框
const dlg = $('#setDlg');
let dlgReturn = null;
function openSettings(from) { dlgReturn = from; if (!wide.matches) setOpen(false); dlg.showModal(); (dlg.querySelector('input:checked') || dlg.querySelector('input'))?.focus(); }
$('#gearRail').onclick = e => openSettings(e.currentTarget);
$('#gearTop').onclick = e => openSettings(e.currentTarget);
$('#gearTab').onclick = e => openSettings(e.currentTarget);
$('#setClose').onclick = () => dlg.close();
dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); }); // 點背景關閉
dlg.addEventListener('close', () => { (dlgReturn && dlgReturn.offsetParent ? dlgReturn : $('#gearTab').offsetParent ? $('#gearTab') : $('#gearRail')).focus(); });
dlg.addEventListener('change', e => {
  const t = e.target; e.stopPropagation(); // 設定變更不觸發重新判定
  const m = t.name && t.name.match(/^set_(\w+)$/);
  if (m) settings[m[1]] = t.value;
  else if (t.id === 'setSimple') settings.simple = t.checked;
  else if (t.id === 'setMotion') settings.motion = t.checked;
  settings = normalizeSettings(settings); applySettings(); saveSettings();
});
dlg.addEventListener('input', e => e.stopPropagation());
const setNote = m => { $('#setNote').textContent = m; setTimeout(() => { if ($('#setNote').textContent === m) $('#setNote').textContent = ''; }, 3000); };
$('#resetSettings').onclick = () => { settings = normalizeSettings({ open: settings.open }); applySettings(); saveSettings(); setNote('設定已恢復預設。'); };
$('#resetData').onclick = () => {
  for (const f of FIELDS) { $('#f_' + f.k).value = ''; delete fieldSource[f.k]; }
  for (const q of QS) document.querySelector(`input[name="q_${q.k}"][value="na"]`).checked = true;
  visualFlags = []; files = []; photosSent = false; $('#thumbs').innerHTML = ''; $('#file').value = ''; readLabel(); $('#qrBox').hidden = true;
  setMatch(''); $('#rpPlace').value = ''; $('#rpText').value = ''; $('#rpText').hidden = true; $('#reportBox').open = false;
  setReview(false); showQ(0); status('');
  askSeq++; $('#askQ').value = ''; $('#askAns').textContent = ''; $('#askSrc').innerHTML = ''; $('#askTag').hidden = $('#askWarn').hidden = true; $('#askBtn').disabled = false;
  update(); setNote('已清空這次填寫的內容。');
};
settings = loadSettings();
applySettings();
setOpen(wide.matches && settings.open, { save: false });
syncNav(); spy();
