// Build of Parley that runs inside Claude (no Supabase, nothing to set up).
//   npm run build:hosted   →   hosted-dist/ (parley.js + parley.css, published as a Claude artifact)
// The UI components are shared with the normal build; only the backend modules are swapped.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const src = (p: string) => fileURLToPath(new URL(`./src/${p}`, import.meta.url));

const swap = (from: string, to: string) => ({ find: new RegExp(`^(\\.{1,2}/)+${from.replace('/', '\\/')}$`), replacement: src(to) });

export default defineConfig({
  root: src('hosted'),
  base: './',
  plugins: [react()],
  define: { 'import.meta.env.VITE_PLATFORM': JSON.stringify('claude') },
  resolve: {
    alias: [
      swap('services/chatActions', 'hosted/chatActions.ts'),
      swap('services/realtime', 'hosted/realtime.ts'),
      swap('store/auth', 'hosted/auth.ts'),
      swap('lib/storage', 'hosted/storage.ts'),
      swap('lib/router', 'hosted/router.ts'),
      swap('lib/supabase', 'hosted/supabaseStub.ts'),
    ],
  },
  build: {
    outDir: fileURLToPath(new URL('./hosted-dist', import.meta.url)),
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: 100_000,
    rollupOptions: {
      output: {
        entryFileNames: 'parley.js',
        assetFileNames: 'parley[extname]',
        codeSplitting: false,
      },
    },
  },
});
