import { defineConfig } from 'vite';

// Mode "full" (dev:full / build:full / preview:full) is the local-only complete floor: it builds
// into the git-ignored dist-full/ and serves on its own port, beside the public dev server.
export default defineConfig(({ mode }) => {
  const full = mode === 'full';
  return {
    base: '/planner/',
    build: {
      outDir: full ? 'dist-full' : '../../planner',
      emptyOutDir: true,
      target: 'es2022',
    },
    server: full ? { port: 5180, strictPort: true } : undefined,
    preview: full ? { port: 5181, strictPort: true } : undefined,
  };
});
