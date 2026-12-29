import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { alpineWsPlugin } from './src/server/viteWsPlugin';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const useSsl = process.env.VITE_NO_SSL !== '1';

export default defineConfig({
  // Relative base works both at root (/) and on GitHub Pages subpaths (/repo-name/)
  base: './',
  plugins: [...(useSsl ? [basicSsl()] : []), alpineWsPlugin({ useSsl })],
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(rootDir, 'index.html'),
        controller: resolve(rootDir, 'controller.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three-vendor';
          return undefined;
        },
      },
    },
  },
});
