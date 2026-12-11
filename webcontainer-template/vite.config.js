import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // No error overlay: a failed hot update then just keeps the last good modules
  // running. Broken builds are reported by the host after its health check.
  server: { hmr: { overlay: false } },
  // Pre-bundle up front so the first paint doesn't wait on dep discovery.
  optimizeDeps: { include: ['react', 'react-dom/client', 'recharts', 'lucide-react', 'clsx', '@fontsource-variable/geist', '@fontsource-variable/geist-mono'] },
});
