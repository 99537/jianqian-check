// 介面層：只負責 DOM、照片處理與呼叫 AI；判斷一律交給 rules.js 的 evaluate()。
import { FIELDS, QS, LAW, THRESHOLDS, evaluate, toISODate } from './rules.js';
import { PROMPT, cleanExtraction, parseModelJSON } from './prompt.js';

const $ = s => document.querySelector(s);
$('#lawRows').innerHTML = LAW.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('');
$('#fields').innerHTML = FIELDS.map(f => `<label class="f">${f.l}<input id="f_${f.k}" type="${f.t || 'text'}" ${f.ph ? `placeholder="${f.ph}"` : ''} autocomplete="off"></label>`).join('');
$('#qs').innerHTML = QS.map(q => `<div class="q"><span>${q.l}</span><span class="seg" role="radiogroup" aria-label="${q.l}">${[['yes', '是'], ['no', '否'], ['na', '不確定']].map(([v, t]) => `<label><input type="radio" name="q_${q.k}" value="${v}" ${v === 'na' ? 'checked' : ''}>${t}</label>`).join('')}</span></div>`).join('');

let visualFlags = [];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const val = k => ($('#f_' + k).value || '').trim();
const ans = k => (document.querySelector(`input[name="q_${k}"]:checked`) || {}).value || 'na';

function collect() {
  const fields = {}, answers = {};
  for (const f of FIELDS) fields[f.k] = val(f.k);
  for (const q of QS) answers[q.k] = ans(q.k);
  return { fields, answers };
}

function update() {
  const { fields, answers } = collect();
  const r = evaluate(fields, answers, visualFlags, new Date());
  render(r.level ? { ...r, p: fields.permit } : null);
}

function render(r) {
  const st = $('#stamp'), bar = $('#bar');
  if (!r) { st.className = 'stamp'; st.innerHTML = '未判定<span>— —</span>'; $('#verdict').textContent = '等待資料'; $('#summary').textContent = '上傳照片或填寫左側欄位，結果會即時更新。'; bar.style.width = '0'; $('#scoreTxt').textContent = '風險分數 0'; $('#find').innerHTML = ''; $('#permitShow').textContent = ''; return; }
  const lv = r.level;
  const T = {
    g: ['標示大致齊全', '低風險', '標示與現場狀況未見明顯異常，捐款前仍建議花 30 秒上網核對文號。'],
    y: ['資訊不完整，先查證', '需查證', '有部分標示缺漏或狀況不明，建議先查官方系統再決定。'],
    r: ['多項不符，建議暫緩', '高風險', '多項必要條件不符，建議先不要捐，並依下方方式查證或反映。'],
  }[lv];
  const prev = st.className; st.className = 'stamp ' + lv; st.innerHTML = `${T[1]}<span>分數 ${r.score}</span>`;
  if (prev !== st.className) { st.classList.add('pop'); setTimeout(() => st.classList.remove('pop'), 350); }
  $('#verdict').textContent = T[0]; $('#summary').textContent = T[2];
  bar.style.width = Math.min(100, r.score / 12 * 100) + '%'; bar.style.background = `var(--${lv === 'g' ? 'green' : lv === 'y' ? 'amber' : 'red'})`;
  $('#scoreTxt').textContent = `風險分數 ${r.score}（0–${THRESHOLDS.G_MAX} 低、${THRESHOLDS.G_MAX + 1}–${THRESHOLDS.Y_MAX} 需查證、${THRESHOLDS.Y_MAX + 1} 以上高）`;
  $('#find').innerHTML = r.findings.map(f => `<li class="${f.cls}">${esc(f.msg)}<small>${esc(f.ref)}</small></li>`).join('');
  $('#permitShow').innerHTML = r.p ? `「<span class="permit">${esc(r.p)}</span>」` : '';
}
document.addEventListener('input', update); document.addEventListener('change', update);

function fill(o) { for (const f of FIELDS) $('#f_' + f.k).value = o[f.k] || ''; visualFlags = o.visual_flags || []; update(); }
function setQ(o) { for (const q of QS) { const el = document.querySelector(`input[name="q_${q.k}"][value="${o[q.k] || 'na'}"]`); if (el) el.checked = true; } }
const now = new Date();
$('#demoA').onclick = () => {
  setQ({ personal: 'no', receipt: 'yes', sealok: 'yes', badge: 'yes', letter: 'yes', pressure: 'no' });
  fill({ org: '財團法人台灣示範兒童關懷基金會', activity: '2026 偏鄉孩童課後陪伴計畫', permit: '衛部救字第1151369999號', start: toISODate(new Date(now.getFullYear(), 0, 1)), end: toISODate(new Date(now.getFullYear(), 11, 31)), phone: '(02)2345-6789', address: '臺北市中正區示範路1號', boxno: 'A-0123', seal: '115.11.01 No.004512' });
  status('已載入示範資料（虛構）。');
};
$('#demoB').onclick = () => {
  setQ({ personal: 'yes', receipt: 'no', sealok: 'no', badge: 'no', letter: 'na', pressure: 'yes' });
  fill({ org: '愛心流浪動物救援', activity: '', permit: '核准中', start: '', end: toISODate(new Date(now.getFullYear() - 1, 5, 30)), phone: '0912-345-678', address: '', boxno: '', seal: '', visual_flags: ['許可文號為手寫'] });
  status('已載入可疑情境示範（虛構）。');
};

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
    fill(clean);
    const got = FIELDS.filter(f => clean[f.k]).length;
    status(`讀到 ${got} / ${FIELDS.length} 個欄位，請核對第 2 步並補答第 3 步。`);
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
