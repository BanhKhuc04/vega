import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 900,
    // scripts/check-size.mjs adds up each page's JS from the manifest (brief 0034 A3)
    manifest: true,
    // three pages: the VEGA screen, the PC app with its settings (briefs 0048, 0034) and the small knob-driven front screen of the homeserver box
    rollupOptions: {
      // Astryx and lucide mark modules "use client" (React Server Components): meaningless in a plain bundle
      onwarn(w, warn) {
        if (w.code !== 'MODULE_LEVEL_DIRECTIVE') warn(w);
      },
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        desk: fileURLToPath(new URL('desk.html', import.meta.url)),
        mini: fileURLToPath(new URL('mini.html', import.meta.url)),
      },
    },
  },
});
