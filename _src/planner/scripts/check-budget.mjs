// Gzip budget check for a build: node scripts/check-budget.mjs [outDir] [--allow-context]
// outDir is relative to _src/planner (default: the public build in <repo>/planner).
// Without --allow-context it also fails if any output file carries the complete floor
// (its marker FLOOR_CONTEXT_V1, or the name floor-context): that geometry is local only.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WARN = 350 * 1024;
const FAIL = 450 * 1024;
const args = process.argv.slice(2);
const allowContext = args.includes('--allow-context');
const dirArg = args.find((a) => !a.startsWith('--'));
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = dirArg ? resolve(root, dirArg) : resolve(root, '../../planner');
const html = readFileSync(join(out, 'index.html'), 'utf8');

const initial = new Set();
for (const m of html.matchAll(/(?:src|href)="\/?(?:[^"\/]+\/)*?(assets\/[^"]+\.js)"/g)) initial.add(m[1]);
if (initial.size === 0) {
  console.error(`FAIL: no initial JS files found in ${out}/index.html (did base or assetsDir change?)`);
  process.exit(1);
}

const all = [];
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else {
      const rel = p.slice(out.length + 1).replace(/\\/g, '/');
      files.push(rel);
      if (f.endsWith('.js')) all.push(rel);
    }
  }
})(out);

// ---- leak check: the complete floor never ships in the public build
const LEAKS = ['FLOOR_CONTEXT_V1', 'floor-context'];
const leaked = files.filter((f) => {
  const text = readFileSync(join(out, f)).toString('latin1');
  return LEAKS.some((m) => text.includes(m)) || LEAKS.some((m) => f.includes(m));
});
if (allowContext) console.log(`context: allowed (${leaked.length} file(s) carry the complete floor)`);
else if (leaked.length) {
  console.error(`FAIL: the complete floor leaked into the build: ${leaked.join(', ')}`);
  process.exit(1);
} else console.log('leak check: OK (no complete-floor geometry in the build)');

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
