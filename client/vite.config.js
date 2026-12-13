import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = process.env.DEV_API_TARGET || 'http://localhost:5000';
export default defineConfig({
  plugins: [react()],
  build: { rollupOptions: { output: { manualChunks: { livekit: ['livekit-client'], react: ['react', 'react-dom'] } } } },
  server: {
    host: '0.0.0.0',
    proxy: {
      '/api': { target, changeOrigin: true },
      '/media': { target, changeOrigin: true },
      '/socket.io': { target, ws: true, changeOrigin: true }
    }
  },
  test: { environment: 'jsdom', setupFiles: ['./test/setup.js'], testTimeout: 30000, hookTimeout: 30000, include: ['test/**/*.test.jsx'], env: { VITE_API_BASE_URL: process.env.TEST_BASE || 'http://127.0.0.1:5055' } }
});
