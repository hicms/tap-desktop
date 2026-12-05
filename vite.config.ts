import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.PORT ?? '8787';

export default defineConfig({
  plugins: [react()],
  resolve: {dedupe: ['react', 'react-dom']},
  optimizeDeps: {include: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime']},
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    proxy: {
      '/api': {target: `http://127.0.0.1:${apiPort}`, changeOrigin: true},
      '/files': {target: `http://127.0.0.1:${apiPort}`, changeOrigin: true},
    },
  },
});
