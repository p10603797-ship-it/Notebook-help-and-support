import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, host: true },
  preview: { port: 4173, host: true },
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        // Split large libraries into their own files so browsers can cache them between app updates.
        manualChunks(id: string) {
          if (id.includes('node_modules/@supabase/')) return 'supabase';
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
          if (id.includes('node_modules/')) return 'vendor';
        },
      },
    },
  },
});
