import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwind()],
  publicDir: false,
  build: { assetsDir: 'app-assets' },
  server: {
    proxy: Object.fromEntries(
      ['/api', '/assets', '/preferences.js', '/manifest.webmanifest', '/sw.js', '/offline.html', '/styles.css']
        .map((path) => [path, { target: 'http://127.0.0.1:8000' }]),
    ),
  },
});
