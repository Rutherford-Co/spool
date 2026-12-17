import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The CSP is injected for production builds only: the dev server needs inline scripts for React Fast Refresh.
const csp = {
  name: 'spool-csp', apply: 'build' as const,
  transformIndexHtml: (html: string) => html.replace('<meta name="color-scheme"', `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: media:; media-src media: data: blob:" />\n    <meta name="color-scheme"`),
};

export default defineConfig({
  base: './',
  plugins: [react(), csp],
  build: { outDir: 'dist', emptyOutDir: true, target: 'chrome130' },
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 120000, hookTimeout: 120000 },
} as any);
