import { describe, expect, it } from 'vitest';

/** Every source file as text, keyed '/src/…'. */
const SRC = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const files = new Map(Object.entries(SRC).map(([k, v]) => [k.replace(/^\.\./, ''), v]));

function resolve(from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const parts = from.split('/').slice(0, -1);
  for (const s of spec.split('/')) {
    if (s === '..') parts.pop();
    else if (s !== '.') parts.push(s);
  }
  const base = parts.join('/');
  for (const c of [`${base}.ts`, `${base}/index.ts`]) if (files.has(c)) return c;
  return null;
}

/** The modules a page loads at start: static, non-type imports only (dynamic import() is lazy). */
function staticGraph(entry: string): Set<string> {
  const seen = new Set<string>();
  const todo = [entry];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const text = files.get(f) ?? '';
    for (const m of text.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^'";]*?from\s+'([^']+)'/gm)) {
      const r = resolve(f, m[1]!);
      if (r) todo.push(r);
    }
    for (const m of text.matchAll(/^\s*import\s+'([^']+)'/gm)) {
      const r = resolve(f, m[1]!);
      if (r) todo.push(r);
    }
  }
  return seen;
}

describe('page module graphs', () => {
  it('the F006 page does not build the whole floor at load', () => {
    const g = staticGraph('/src/pages/f006.ts');
    expect(g.has('/src/main.ts')).toBe(true);
    expect(g.has('/src/plan/f006.ts')).toBe(true);
    for (const f of ['/src/plan/floor/index.ts', '/src/plan/floor/large.ts', '/src/plan/floor/small.ts']) expect(g.has(f), f).toBe(false);
  });

  it('the floor page does', () => {
    expect(staticGraph('/src/pages/floor.ts').has('/src/plan/floor/index.ts')).toBe(true);
  });
});
