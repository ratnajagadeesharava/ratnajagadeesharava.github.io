import { defineConfig } from 'vite';

export default defineConfig({
  base: '/planner/',
  build: {
    outDir: '../../planner',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      // the floor page, and the F006 page at /planner/f006/ (paths from the project root)
      input: {
        main: 'index.html',
        f006: 'f006/index.html',
      },
    },
  },
});
