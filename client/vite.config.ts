import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
    proxy: {
      '/api': 'http://localhost:8080',
      '/.well-known': 'http://localhost:8080',
    },
  },
  build: {
    outDir: 'dist',
    // خرائط مصدر مخفية عند النشر لـ Sentry فقط (SOURCEMAPS=1) — لا تُشار لعموم الزوار
    sourcemap: process.env.SOURCEMAPS === '1' ? 'hidden' : false,
    // advancedChunks (rolldown native): فصل البائعين مع إبقاء مساعد الـpreload
    // خارج حزم البائع — وإلا ينحشر vendor-motion في حزمة الإقلاع الأولية كاملة.
    rolldownOptions: {
      output: {
        advancedChunks: {
          groups: [
            // مساعد modulepreload الافتراضي (وحدة وهمية) — chunk مستقل صغير حتى لا
            // يجذب vendor-motion كاملًا إلى حزمة الإقلاع الأولية.
            { name: 'preload-helper', test: /preload-helper/ },
            { name: 'vendor-gsap', test: /[\\/]node_modules[\\/](@gsap|gsap)[\\/]/ },
            {
              name: 'vendor-motion',
              test: /[\\/]node_modules[\\/](motion|framer-motion|@number-flow|number-flow)[\\/]/,
            },
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|use-sync-external-store|zustand|immer|redux)[\\/]/,
            },
          ],
        },
      },
    },
  },
});
