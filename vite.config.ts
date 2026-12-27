import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    open: false,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: ['index.html', 'room.html'],
      output: {
        manualChunks: {
          three: ['three'],
        },
      },
    },
  },
});
