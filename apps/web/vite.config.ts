import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.dirname(fileURLToPath(import.meta.url));

const apiPort = process.env.PORT?.trim() || '8080';
const webPort = Number.parseInt(process.env.VITE_PORT?.trim() || '5173', 10) || 5173;
const apiTarget = process.env.VITE_API_TARGET?.trim() || `http://127.0.0.1:${apiPort}`;
const wsTarget = process.env.VITE_WS_TARGET?.trim() || apiTarget.replace(/^http/i, 'ws');

// Automatically enable file-watcher polling when running in WSL on an NTFS-mounted
// checkout (/mnt/c, /mnt/d, etc.) or when explicitly requested via env vars.
const isWslDrvFs = process.platform === 'linux' && /^\/mnt\/[a-z]\//i.test(root);
const usePolling =
  process.env.VITE_USE_POLLING === 'true' ||
  process.env.CHOKIDAR_USEPOLLING === '1' ||
  process.env.CHOKIDAR_USEPOLLING === 'true' ||
  isWslDrvFs;

export default defineConfig({
  root,
  publicDir: path.resolve(root, '../../public'),
  server: {
    host: '0.0.0.0',
    port: webPort,
    // The hosted preview is proxied from this exact port; failing loudly beats
    // silently serving on 5174 where nothing can reach it.
    strictPort: true,
    // The hosted preview serves the app from a generated *.e2b.app origin.
    // Development only; production serves the built bundle from the API server.
    allowedHosts: true,
    watch: usePolling ? { usePolling: true, interval: 300 } : undefined,
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false },
      '/ws': { target: wsTarget, ws: true, changeOrigin: false },
    },
  },
  preview: { host: '0.0.0.0', port: 4173 },
  build: {
    outDir: path.resolve(root, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rolldownOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('packages/games/') || id.includes('packages/rules-engine/')) {
            return 'games-engine';
          }
          return undefined;
        },
      },
    },
  },
});
