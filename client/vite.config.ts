import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
/** Game server the dev proxy talks to. */
const SERVER = process.env.RENTO_SERVER ?? 'http://localhost:3000';

export default defineConfig({
  // Relative URLs inside the build (chunk imports, fonts in CSS), so the same files work whether
  // the page loads them from the game server or from jsDelivr (see scripts/postbuild.mjs).
  base: './',
  plugins: [react()],
  resolve: {
    // The client imports types from '@rento/shared' and runtime map helpers from
    // '@rento/shared/map', so the browser bundle never pulls in the server engine.
    alias: [
      { find: /^@rento\/shared\/map$/, replacement: path.resolve(__dirname, '../shared/map/index.ts') },
      { find: /^@rento\/shared$/, replacement: path.resolve(__dirname, '../shared/index.ts') },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      '/socket.io': {
        target: SERVER,
        ws: true,
      },
      '/healthz': {
        target: SERVER,
      },
      '/api': {
        target: SERVER,
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom'],
          motion: ['framer-motion'],
          socket: ['socket.io-client'],
        },
      },
    },
  },
});
