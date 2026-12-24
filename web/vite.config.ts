import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: '/grounded-money/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png'],
      manifest: {
        name: 'Grounded Money',
        short_name: 'Grounded',
        description: 'Household budgeting',
        theme_color: '#14201D',
        background_color: '#14201D',
        display: 'standalone',
        start_url: '/grounded-money/',
        scope: '/grounded-money/',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        navigateFallback: 'index.html',
        // Online-only app: never cache API responses.
        runtimeCaching: [],
      },
    }),
  ],
  test: {
    environment: 'node',
  },
});
