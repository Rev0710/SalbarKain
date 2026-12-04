import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  // Web workers (MapLibre's tile worker) are built as ES modules, which is how
  // MapLibre starts them.
  worker: { format: 'es' },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon.ico', 'icons/apple-touch-icon.png', 'fonts/*.woff2'],
      manifest: {
        id: '/',
        name: 'SalbarKain — Local Surplus Food Rescue',
        short_name: 'SalbarKain',
        description: 'Reserve leftover food from Iloilo bakeries and eateries before they close, and pick it up with a QR pass.',
        lang: 'en-PH',
        scope: '/',
        categories: ['food', 'lifestyle', 'social'],
        theme_color: '#15803D',
        background_color: '#F8FAFC',
        display: 'standalone',
        start_url: '/',
        // PNG sizes are what Android and desktop installers require; the SVG
        // stays for browsers that can use it at any size.
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
        // The 3D map (MapLibre, ~1 MB) downloads only when someone opens it.
        globIgnores: ['**/Map3D-*.js', '**/Map3D-*.css'],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/res\.cloudinary\.com\/.*\/image\/upload\//,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'salbarkain-food-photos', expiration: { maxEntries: 80, maxAgeSeconds: 7 * 24 * 60 * 60 } },
          },
          {
            urlPattern: /^https:\/\/(?:[a-z0-9-]+\.)?tile\.openstreetmap\.org\//,
            handler: 'CacheFirst',
            options: { cacheName: 'salbarkain-map-tiles-v3', expiration: { maxEntries: 500, maxAgeSeconds: 7 * 24 * 60 * 60 } },
          },
          {
            urlPattern: /\/assets\/Map3D-.*\.(?:js|css)$/,
            handler: 'CacheFirst',
            options: { cacheName: 'salbarkain-3d-map-code', expiration: { maxEntries: 4, maxAgeSeconds: 30 * 24 * 60 * 60 } },
          },
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\//,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'salbarkain-3d-tiles', expiration: { maxEntries: 400, maxAgeSeconds: 7 * 24 * 60 * 60 } },
          },
        ],
      },
    }),
  ],
  server: { port: 5173, proxy: { '/api': 'http://localhost:5000' } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/leaflet/')) return 'leaflet';
          if (id.includes('/node_modules/react-leaflet/')) return 'react-leaflet';
          if (id.includes('/node_modules/html5-qrcode/')) return 'qr-scanner';
          if (id.includes('/node_modules/qrcode.react/')) return 'qr-pass';
          if (id.includes('/node_modules/browser-image-compression/')) return 'image-compression';
          if (id.includes('/node_modules/animejs/')) return 'text-motion';
          if (id.includes('/node_modules/react-router') || id.includes('/node_modules/@remix-run/router/')) return 'router';
          if (id.includes('/node_modules/axios/')) return 'api-client';
          if (id.includes('/node_modules/react-dom/') || id.includes('/node_modules/react/')) return 'react';
        },
      },
    },
  },
});
