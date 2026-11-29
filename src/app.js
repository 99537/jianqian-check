// 介面層：只負責 DOM、照片處理與呼叫 AI；判斷一律交給 rules.js 的 evaluate()。
import { FIELDS, QS, LAW, THRESHOLDS, evaluate } from './rules.js';
import { PROMPT, cleanExtraction, parseModelJSON } from './prompt.js';
import { LAW_DOCS } from './laws.js';
import { demoData } from './demos.js';
import { LEVEL_TEXT, topReasons, primaryAction, splitCitations, AI_TAG, SRC_TAG, SETTING_OPTIONS, DEFAULT_SETTINGS, normalizeSettings, migrateLegacyBig } from './view.js';
import { buildIndex, searchWithRewrite, buildPrompt, checkCitations, rewritePrompt, parseRewrite, citeTag } from './rag.js';

const $ = s => document.querySelector(s);
let settings = { ...DEFAULT_SETTINGS }; // 介面設定，實際載入在檔案最後
const reduceMotion = () => settings.motion || matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrollOpt = block => ({ behavior: reduceMotion() ? 'auto' : 'smooth', block });
$('#lawRows').innerHTML = LAW.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
$('#fields').innerHTML = FIELDS.map(f => `<div class="fr" id="fr_${f.k}"><dt>${f.l}</dt><dd class="v" id="v_${f.k}"></dd><dd class="ed"><label class="f"><span class="fl">${f.l}</span><input id="f_${f.k}" type="${f.t || 'text'}" ${f.ph ? `placeholder="${f.ph}"` : ''} autocomplete="off"></label></dd><dd class="ea"><button type="button" class="ghost edit" data-k="${f.k}" aria-expanded="false" aria-controls="f_${f.k}">修改<span class="sr">${f.l}</span></button></dd></div>`).join('');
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

// 欄位來源：'ai' AI 讀到｜'missing-in-photo' AI 留空（照片中沒有看到）｜'user' 使用者改過。
// 目前只用於顯示；計分仍把空欄位當「缺少標示」（STATUS §5.2，待團隊決定）。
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
    if (v) el.append(v); else { const m = document.createElement('span'); m.className = 'miss'; m.textContent = src === 'user' ? '（已清空）' : '照片中沒有看到'; el.append(m); }
    if (src === 'ai' && v) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'AI 讀到'; el.append(t); }
    if (src === 'user') { const t = document.createElement('span'); t.className = 'tag user'; t.textContent = '已手動修改'; el.append(t); }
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

function update() {
  const { fields, answers } = collect();
  const r = evaluate(fields, answers, visualFlags, new Date());
  lastFindings = r.findings.filter(f => f.cls !== 'ok');
  renderChips();
  renderReview();
  render(r.level ? { ...r, p: fields.permit } : null);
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
  action = primaryAction(lv, r.p);
  const pa = $('#primary');
  pa.textContent = action.label; pa.href = action.href;
  if (action.kind === 'link') { pa.target = '_blank'; pa.rel = 'noopener'; } else { pa.removeAttribute('target'); pa.removeAttribute('rel'); }
  $('#act').className = 'act ' + lv; $('#act').hidden = false;
  $('#actHint').textContent = action.hint || (action.copy ? '點按鈕會先幫你複製許可文號，到系統貼上即可查詢。' : '');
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
    try { await navigator.clipboard.writeText(val('permit')); status('已複製許可文號，到官方系統貼上即可查詢。'); } catch (err) { status('無法自動複製，請手動輸入許可文號。', 1); }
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
function setFiles(list) {
  files = [...list].filter(f => f.type.startsWith('image/')).slice(0, 3);
  $('#thumbs').innerHTML = ''; for (const f of files) { const i = new Image(); i.alt = '已選照片'; i.src = URL.createObjectURL(f); $('#thumbs').appendChild(i); }
  $('#read').disabled = !files.length || !sampler;
}
$('#file').addEventListener('change', e => setFiles(e.target.files));
const dz = $('#drop');
dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('on'); });
dz.addEventListener('dragleave', () => dz.classList.remove('on'));
dz.addEventListener('drop', e => { e.preventDefault(); dz.classList.remove('on'); setFiles(e.dataTransfer.files); });

// 照片先縮到最長邊 1600px、JPEG q=0.85；照片不儲存
async function shrink(f) {
  try {
    const b = await createImageBitmap(f); const k = Math.min(1, 1600 / Math.max(b.width, b.height));
    const c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    return await new Promise(r => c.toBlob(x => r(x || f), 'image/jpeg', .85));
  } catch (e) { return f; }
}

let sampler = null;
$('#read').onclick = async () => {
  if (!sampler || !files.length) return;
  $('#read').disabled = true; status('AI 讀取中…');
  try {
    const lim = await sampler.limits?.().catch(() => null);
    if (lim && !lim.images) { status('此檢視不支援圖片，請手動填寫第 2 步。', 1); return; }
    const imgs = await Promise.all(files.map(shrink));
    let out;
    try { out = await sampler.json(PROMPT, { images: imgs, modelTier: 'default' }); }
    catch (e) { if (e && e.text) out = parseModelJSON(e.text); else throw e; }
    if (!out || typeof out !== 'object') throw new Error('格式不符');
    const clean = cleanExtraction(out);
    fill(clean, true);
    const got = FIELDS.filter(f => clean[f.k]).length;
    status(`讀到 ${got} / ${FIELDS.length} 個欄位，請在第 2 步核對，讀錯的點「修改」，再回答第 3 步。`);
  } catch (e) {
    const c = e && e.code;
    status(c === 'not_granted' ? '未授權使用 AI，請改為手動填寫。' : c === 'rate_limited' ? '使用太頻繁，請稍後再試。' : '讀取失敗，請換一張清楚的照片或手動填寫。', 1);
  } finally { $('#read').disabled = !files.length; }
};
$('#copy').onclick = async () => {
  const p = val('permit'); if (!p) { status('尚未有許可文號可複製。', 1); return; }
  try { await navigator.clipboard.writeText(p); $('#copy').textContent = '已複製'; } catch (e) { $('#copy').textContent = '請手動複製'; }
  setTimeout(() => $('#copy').textContent = '複製許可文號', 1500);
};

(async () => {
  try { sampler = await window.claude?.use?.('sample'); } catch (e) { sampler = null; }
  if (!sampler) $('#aiNote').textContent = '此檢視無法使用 AI 讀取照片，請直接在第 2 步手動填寫，或使用示範資料。示範資料為虛構。';
  $('#read').disabled = !files.length || !sampler;
})();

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
    const r = await sampler(buildPrompt(q, hits, context), { modelTier: 'default', onText: ({ text }) => { if (seq === askSeq) ans.textContent = text; } });
    if (seq !== askSeq) return;
    renderAnswer(ans, r.text);
    const c = checkCitations(r.text, hits);
    if (!c.ok) warn(`這段說明${c.unknown.length ? `引用了下方沒有列出的條文（${c.unknown.join('、')}），這部分可能不正確` : '沒有標出條文依據'}，請以下方條文原文為準。`);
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
}
function setOpen(open, { save = true, focus = true } = {}) {
  const side = $('#side'), body = $('#sideBody');
  side.classList.toggle('open', open);
  document.documentElement.classList.toggle('side-open', open);
  body.inert = !open;
  for (const b of [$('#sideTog'), $('#setBtn')]) b.setAttribute('aria-expanded', String(open));
  $('#sideTog').setAttribute('aria-label', open ? '收合設定' : '開啟設定');
  $('#scrim').hidden = !open || wide.matches;
  if (save && wide.matches) { settings.open = open; saveSettings(); } // 只有寬螢幕記住展開狀態
  if (focus) (open ? body.querySelector('input:checked, input, button') : (wide.matches ? $('#sideTog') : $('#setBtn')))?.focus();
}
$('#sideTog').onclick = () => setOpen(!$('#side').classList.contains('open'));
$('#setBtn').onclick = () => setOpen(true);
$('#scrim').onclick = () => setOpen(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#side').classList.contains('open') && !wide.matches) setOpen(false); });
wide.addEventListener('change', () => setOpen(wide.matches && settings.open, { save: false, focus: false }));
narrow.addEventListener('change', applySettings);
$('#side').addEventListener('change', e => {
  const t = e.target; e.stopPropagation(); // 設定變更不觸發重新判定
  const m = t.name && t.name.match(/^set_(\w+)$/);
  if (m) settings[m[1]] = t.value;
  else if (t.id === 'setSimple') settings.simple = t.checked;
  else if (t.id === 'setMotion') settings.motion = t.checked;
  settings = normalizeSettings(settings); applySettings(); saveSettings();
});
$('#side').addEventListener('input', e => e.stopPropagation());
const setNote = m => { $('#setNote').textContent = m; setTimeout(() => { if ($('#setNote').textContent === m) $('#setNote').textContent = ''; }, 3000); };
$('#resetSettings').onclick = () => { settings = normalizeSettings({ open: settings.open }); applySettings(); saveSettings(); setNote('設定已恢復預設。'); };
$('#resetData').onclick = () => {
  for (const f of FIELDS) { $('#f_' + f.k).value = ''; delete fieldSource[f.k]; }
  for (const q of QS) document.querySelector(`input[name="q_${q.k}"][value="na"]`).checked = true;
  visualFlags = []; files = []; $('#thumbs').innerHTML = ''; $('#file').value = ''; $('#read').disabled = true;
  setReview(false); showQ(0); status('');
  askSeq++; $('#askQ').value = ''; $('#askAns').textContent = ''; $('#askSrc').innerHTML = ''; $('#askTag').hidden = $('#askWarn').hidden = true; $('#askBtn').disabled = false;
  update(); setNote('已清空這次填寫的內容。');
};
settings = loadSettings();
applySettings();
setOpen(wide.matches && settings.open, { save: false, focus: false });
