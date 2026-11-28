// 把 src/*.js 內嵌回單一檔案 dist/index.html（artifact 限制單檔）。
// 用法：node build.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const ORDER = ['src/rules.js', 'src/prompt.js', 'src/laws.js', 'src/rag.js', 'src/demos.js', 'src/view.js', 'src/app.js']; // 依相依順序

// 去掉 ES module 語法：import 整行刪除、行首 export 關鍵字移除
export function stripModule(code) {
  return code
    .replace(/^import\s[^;]*;\s*$/gm, '')
    .replace(/^export\s+(?=(const|let|function|async|class)\b)/gm, '');
}

export function build() {
  const js = ORDER.map(p => `// ── ${p} ──\n` + stripModule(readFileSync(join(root, p), 'utf8'))).join('\n');
  if (/^\s*(import|export)\s/m.test(js)) throw new Error('仍有未處理的 import/export');
  if (js.includes('</script')) throw new Error('JS 內含 </script，會破壞內嵌');
  const tpl = readFileSync(join(root, 'src/template.html'), 'utf8');
  if (!tpl.includes('/*__APP_JS__*/')) throw new Error('template 缺少 /*__APP_JS__*/ 佔位符');
  const html = tpl.replace('/*__APP_JS__*/', () => js);
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'dist/index.html'), html);
  return html;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = build();
  console.log(`dist/index.html 已產生（${(html.length / 1024).toFixed(1)} KB）`);
}
