import { defineConfig } from 'vite';

// base: './' — чтобы сборка работала и на GitHub Pages (/<repo>/), и при открытии dist локально.
export default defineConfig({
  base: './',
  build: { target: 'es2022', sourcemap: true },
});
