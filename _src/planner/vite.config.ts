import { defineConfig } from 'vite';

export default defineConfig({
  base: '/planner/',
  build: {
    outDir: '../../planner',
    emptyOutDir: true,
    target: 'es2022',
  },
});
