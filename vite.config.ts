import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/dunes-api': {
        target: 'http://100.88.188.121/SmallCompany/hs/dunes_api',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/dunes-api/, ''),
      },
    },
  },
});