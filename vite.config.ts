/// <reference types="vitest/config" />
import { readdirSync, statSync } from 'node:fs';
import { defineConfig } from 'vite';
// @ts-expect-error: a plain JavaScript build script
import { serviceWorker } from './scripts/sw-plugin.mjs';

/** The size of a folder's files, in bytes. */
const sizeOf = (dir: string) => readdirSync(dir).reduce((n, f) => n + statSync(`${dir}/${f}`).size, 0);

export default defineConfig({
  // relative base so the build works on GitHub Pages under /<repo>/ and anywhere else
  base: './',
  plugins: [serviceWorker()],
  define: { __MEDIA_MB__: Math.round((sizeOf('public/audio') + sizeOf('public/strokes')) / 1e6) },
  // three.js is most of the bundle (~180 kB gzipped); code-splitting per game mode comes with Phase 1
  build: {
    target: 'es2022',
    sourcemap: true,
    chunkSizeWarningLimit: 800,
    // three.js and the word/sentence data in their own files, so browsers cache them separately
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three/ },
            { name: 'content', test: /src[\\/]content[\\/]generated/ }
          ]
        }
      }
    }
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node'
  }
});
