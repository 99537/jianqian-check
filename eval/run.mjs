// T2：AI 讀取率評測。
// 用法：
//   ANTHROPIC_API_KEY=... node eval/run.mjs          # 送出尚未有快取結果的照片，然後計分
//   node eval/run.mjs --fresh                         # 忽略快取，全部重送
//   node eval/run.mjs --score-only                    # 不呼叫 API，只用 eval/out/predictions.json 重算報告
//   EVAL_MODEL=claude-sonnet-5-5 node eval/run.mjs    # 換模型（預設 claude-opus-5-5）
// 照片放 eval/photos/（不 commit），正解在 eval/labels.csv。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROMPT, PROMPT_VERSION, EXTRACT_KEYS, cleanExtraction, parseModelJSON } from '../src/prompt.js';
import { parseCSV, score, toMarkdown } from './score.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PHOTOS = join(here, 'photos'), OUT = join(here, 'out'), TMP = join(OUT, 'resized');
const PRED_FILE = join(OUT, 'predictions.json');
const args = new Set(process.argv.slice(2));
const MODEL = process.env.EVAL_MODEL || 'claude-opus-5-5';
const MEDIA = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' };

function loadLabels() {
  const rows = parseCSV(readFileSync(join(here, 'labels.csv'), 'utf8'));
  return rows.filter(r => r.file && !r.file.startsWith('#')).map(r => ({
    file: r.file,
    label: Object.fromEntries(EXTRACT_KEYS.map(k => [k, r[k] ?? ''])),
    visual_flags: (r.visual_flags || '').split('|').map(s => s.trim()).filter(Boolean),
  }));
}

// 與網頁一致：最長邊 1600px、JPEG q=85。macOS 用 sips；失敗就送原檔。
function loadImage(name) {
  const src = join(PHOTOS, name);
  if (!existsSync(src)) throw new Error(`找不到照片 ${src}`);
  mkdirSync(TMP, { recursive: true });
  const dst = join(TMP, basename(name, extname(name)) + '.jpg');
  try {
    execFileSync('sips', ['-Z', '1600', '-s', 'format', 'jpeg', '-s', 'formatOptions', '85', src, '--out', dst], { stdio: 'ignore' });
    return { media_type: 'image/jpeg', data: readFileSync(dst).toString('base64') };
  } catch {
    const mt = MEDIA[extname(name).toLowerCase()];
    if (!mt) throw new Error(`不支援的圖片格式 ${name}`);
    return { media_type: mt, data: readFileSync(src).toString('base64') };
  }
}

async function extract(client, files) {
  const images = files.map(loadImage).map(source => ({ type: 'image', source: { type: 'base64', ...source } }));
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    messages: [{ role: 'user', content: [...images, { type: 'text', text: PROMPT }] }],
  });
  if (res.stop_reason === 'refusal') throw new Error(`模型拒絕回應（${res.stop_details?.category ?? 'unknown'}）`);
  const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return { raw: text, clean: cleanExtraction(parseModelJSON(text)), model: res.model };
}

async function main() {
  const labels = loadLabels();
  if (!labels.length) { console.log('eval/labels.csv 沒有資料列，請先放照片並標註。'); return; }
  mkdirSync(OUT, { recursive: true });
  const cache = existsSync(PRED_FILE) && !args.has('--fresh') ? JSON.parse(readFileSync(PRED_FILE, 'utf8')) : {};
  const key = `${PROMPT_VERSION}|${MODEL}`;
  const store = cache[key] ||= {};

  if (!args.has('--score-only')) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    const client = new Anthropic();
    for (const row of labels) {
      if (store[row.file]?.clean) continue;
      process.stdout.write(`讀取 ${row.file} … `);
      try {
        store[row.file] = await extract(client, row.file.split('|').map(s => s.trim()));
        console.log('完成');
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw e;
        store[row.file] = { error: e.message };
        console.log('失敗：' + e.message);
      }
      writeFileSync(PRED_FILE, JSON.stringify(cache, null, 2));
    }
  }

  const rows = labels.map(r => ({ file: r.file, label: r.label, pred: store[r.file]?.clean ?? null }));
  const res = score(rows);
  const failures = labels.filter(r => !store[r.file]?.clean).map(r => ({ file: r.file, error: store[r.file]?.error ?? '尚未送出' }));
  const md = toMarkdown(res, { generatedAt: new Date().toISOString(), promptVersion: PROMPT_VERSION, model: MODEL, failures });
  writeFileSync(join(here, 'report.md'), md);
  console.log(`\n欄位完全正確率 ${res.cells ? (res.cellsExact / res.cells * 100).toFixed(1) : '—'}%，幻覺填值 ${res.hallucinations} 次 → eval/report.md`);
}

main().catch(e => { console.error(e.message || e); process.exit(1); });
