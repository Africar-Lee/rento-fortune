import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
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
        target: 'http://localhost:3000',
        ws: true,
      },
      '/healthz': {
        target: 'http://localhost:3000',
      },
    },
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
