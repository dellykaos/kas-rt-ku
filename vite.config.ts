/// <reference types="vitest/config" />
import { getRequestListener } from '@hono/node-server';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function devApiPlugin(): Plugin {
  return {
    name: 'kas-rt-dev-api',
    async configureServer(server) {
      const [{ createApi }, { createDatabase }] = await Promise.all([
        import('./src/server/app.js'),
        import('./src/server/db/index.js')
      ]);
      const database = createDatabase();
      const api = createApi(database.db);
      const listener = getRequestListener((request) => api.fetch(request));
      server.middlewares.use('/api', (req, res) => {
        void listener(req, res);
      });
      server.httpServer?.once('close', () => database.close());
    }
  };
}

export default defineConfig({
  plugins: [
    devApiPlugin(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png'],
      manifest: {
        name: 'Kas RT-ku',
        short_name: 'Kas RT',
        description: 'Pencatatan iuran dan kas RT untuk bendahara',
        lang: 'id',
        start_url: '/',
        display: 'standalone',
        background_color: '#f7f3ea',
        theme_color: '#23624f',
        icons: [
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any'
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable'
          }
        ]
      }
    })
  ],
  server: {
    port: 5173
  },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true
  },
  test: {
    include: ['src/**/*.test.ts']
  }
});
