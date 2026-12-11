import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'favicon.ico', 'icons/apple-touch-icon.png', 'icons/badge-96.png', 'fonts/*.woff2'],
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
        // Landing-page plate artwork (~4 MB) loads on demand instead.
        globIgnores: ['plates/**'],
        // Phone alerts: push and notification-click handlers (public/push-sw.js).
        importScripts: ['push-sw.js'],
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
        ],
      },
    }),
  ],
  server: { port: 5173, proxy: { '/api': 'http://localhost:5050' } },
  build: {
    // Works on older iPhones, iPads and Macs (Safari 14+), Edge, Chrome and Firefox,
    // not only the newest browsers.
    target: ['es2020', 'safari14', 'ios14', 'chrome87', 'edge88', 'firefox78'],
    cssTarget: ['safari14', 'ios14', 'chrome87', 'edge88', 'firefox78'],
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
