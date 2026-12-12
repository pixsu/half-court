import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths so the build works from any folder or static host.
  base: './',
  build: {
    // Three.js is one ~570 KB chunk (~145 KB gzipped); that's expected.
    chunkSizeWarningLimit: 800,
  },
});
