import { defineConfig } from 'vite';

export default defineConfig({
  base: '/planner/',
  build: {
    outDir: '../../planner',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      // the floor page, and the F006 page at /planner/f006/
      // NOTE: these are resolved against the process cwd, so run vite from _src/planner (npm run
      // build does); there are no node types here to make them absolute
      input: {
        main: 'index.html',
        f006: 'f006/index.html',
      },
    },
  },
});
