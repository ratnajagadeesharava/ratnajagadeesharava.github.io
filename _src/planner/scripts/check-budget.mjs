// Gzip budget check for the production build in <repo>/planner.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WARN = 350 * 1024;
const FAIL = 450 * 1024;
const out = resolve(dirname(fileURLToPath(import.meta.url)), '../../../planner');
const html = readFileSync(join(out, 'index.html'), 'utf8');

const initial = new Set();
for (const m of html.matchAll(/(?:src|href)="\/?(?:[^"\/]+\/)*?(assets\/[^"]+\.js)"/g)) initial.add(m[1]);
if (initial.size === 0) {
  console.error('FAIL: no initial JS files found in planner/index.html (did base or assetsDir change?)');
  process.exit(1);
}

const all = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.js')) all.push(p.slice(out.length + 1).replace(/\\/g, '/'));
  }
})(out);

const gz = (f) => gzipSync(readFileSync(join(out, f)), { level: 9 }).length;
const kb = (n) => (n / 1024).toFixed(1).padStart(7) + ' KB';
let total = 0;
console.log('\nPlanner bundle budget (gzip)');
console.log('-'.repeat(52));
for (const f of [...initial].sort()) {
  const s = gz(f);
  total += s;
  console.log(`initial  ${kb(s)}  ${f}`);
}
for (const f of all.filter((f) => !initial.has(f)).sort()) {
  console.log(`lazy     ${kb(gz(f))}  ${f}`);
}
console.log('-'.repeat(52));
console.log(`initial total ${kb(total)}  (warn ${WARN / 1024} KB, fail ${FAIL / 1024} KB)`);
if (total > FAIL) {
  console.error('FAIL: initial JS exceeds hard cap');
  process.exit(1);
}
if (total > WARN) console.warn('WARN: initial JS exceeds warn line');
