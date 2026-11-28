// RAG 檢索評測：量 hit@1 / hit@3。
//   node eval/rag.mjs                       # 只量字面檢索（不呼叫 API）
//   ANTHROPIC_API_KEY=... node eval/rag.mjs --rewrite   # 另外量「LLM 改寫查詢」後的檢索（會產生 API 費用）
// 輸出 eval/rag-report.md。調參題（tests/rag_cases.json）曾用來調整擴充表，保留題（tests/rag_holdout.json）才代表泛化能力。
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LAW_DOCS } from '../src/laws.js';
import { buildIndex, searchWithRewrite, citeTag, rewritePrompt, parseRewrite } from '../src/rag.js';

const here = dirname(fileURLToPath(import.meta.url));
const MODEL = process.env.EVAL_MODEL || 'claude-opus-5-5';
const useRewrite = process.argv.includes('--rewrite');
const ix = buildIndex(LAW_DOCS);
const sets = [['調參題', '../tests/rag_cases.json'], ['保留題', '../tests/rag_holdout.json']]
  .map(([name, f]) => ({ name, ...JSON.parse(readFileSync(join(here, f), 'utf8')) }));

let rewrite = async () => '';
if (useRewrite) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic();
  rewrite = async q => {
    const r = await client.messages.create({ model: MODEL, max_tokens: 1000, output_config: { effort: 'low' }, messages: [{ role: 'user', content: rewritePrompt(q) }] });
    return parseRewrite(r.content.filter(b => b.type === 'text').map(b => b.text).join(''));
  };
}

const rows = [], detail = [];
for (const set of sets) {
  const m = { lex: [0, 0], rw: [0, 0] };
  for (const c of set.cases) {
    const lex = searchWithRewrite(ix, c.q, '', 3).map(h => citeTag(h.doc));
    m.lex[0] += c.expect.includes(lex[0]); m.lex[1] += lex.some(t => c.expect.includes(t));
    let rw = null, rwq = '';
    if (useRewrite) {
      rwq = await rewrite(c.q);
      rw = searchWithRewrite(ix, c.q, rwq, 3).map(h => citeTag(h.doc));
      m.rw[0] += c.expect.includes(rw[0]); m.rw[1] += rw.some(t => c.expect.includes(t));
    }
    detail.push(`| ${set.name} | ${c.q} | ${c.expect.join('／')} | ${lex.join(' ') || '（無）'} | ${rw ? `${rw.join(' ')}（改寫：${rwq}）` : '—'} |`);
  }
  const n = set.cases.length, f = ([a, b]) => `${a}/${n}　${b}/${n}`;
  rows.push(`| ${set.name} | ${n} | ${f(m.lex)} | ${useRewrite ? f(m.rw) : '未執行'} |`);
}
const md = `# RAG 檢索評測

- 產生時間：${new Date().toISOString()}
- 語料：公益勸募條例 32 條＋施行細則 18 條（全國法規資料庫）
- 方法：中文雙字詞＋單字 BM25、白話詞擴充；「LLM 改寫」為先請模型把問題改寫成法條用語再檢索（模型：${useRewrite ? MODEL : '未執行'}）

| 題組 | 題數 | 字面檢索 hit@1　hit@3 | ＋LLM 改寫 hit@1　hit@3 |
|---|---|---|---|
${rows.join('\n')}

> 調參題曾用來調整擴充表，分數偏高；保留題才代表泛化能力。保留題在第一次量測（2/10）後做過一次通用調整（加入「募款→勸募」等正規化與單字比對），之後未再針對它調整。

## 明細

| 題組 | 問題 | 應命中 | 字面檢索前 3 名 | LLM 改寫後前 3 名 |
|---|---|---|---|---|
${detail.join('\n')}
`;
writeFileSync(join(here, 'rag-report.md'), md);
console.log(rows.join('\n'));
