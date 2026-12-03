import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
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
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable'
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
  }
});
