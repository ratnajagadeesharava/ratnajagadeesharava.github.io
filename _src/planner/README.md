# Planner

A true-to-scale 3D flat planner built with three.js 0.187 (WebGPU renderer with WebGL 2 fallback), Vite 8 and strict TypeScript. It ships at `/planner/` on the portfolio site.

## Run

```
npm i
npm run dev      # dev server (DEV-only window.__planner debug hook)
npm test         # vitest
npm run build    # production build + gzip budget check
```

Append `?webgl` to the URL to force the WebGL 2 backend.

## Output

`npm run build` writes to `<repo>/planner/` (`base: '/planner/'`, `emptyOutDir: true`). Commit that folder; GitHub Pages serves it. Nothing in the output starts with `_` or `.` (Jekyll would drop it). The page carries `noindex` and is not listed in `sitemap.xml`.

## Bundle size (gzip)

`scripts/check-budget.mjs` runs after the build. It sums the JS referenced by `planner/index.html` (initial load), warns above 350 KB and exits 1 above 450 KB. Lazy chunks are reported separately.

| Chunk | Kind | gzip |
| --- | --- | --- |
| index | initial | 260.8 KB |
| ao | lazy | 5.1 KB |
| walk | lazy | 2.9 KB |
| io | lazy | 0.7 KB |

## Privacy rules

- Nothing under `_src/planner/reference/` is ever committed (it is git-ignored).
- No source layout, plan document or identifying detail of the real property may appear in the repo, the built output or this README.
- Before committing, run `git grep -n -i -f _src/planner/reference/forbidden.txt` and expect no hits.
- Layout data lives in the app as generic, non-identifying values only.
