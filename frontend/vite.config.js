import { defineConfig, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';

// Treat application .js modules as JSX so Vite/Rollup can parse React without .jsx.
function jsAsJsx() {
  return {
    name: 'cha-bagan-js-as-jsx',
    enforce: 'pre',
    /**
     * @param {string} code
     * @param {string} id
     */
    async transform(code, id) {
      if (!id.includes('/src/') && !id.includes('\\src\\')) {
        return null;
      }
      if (!id.endsWith('.js')) {
        return null;
      }
      return transformWithEsbuild(code, id, {
        loader: 'jsx',
        jsx: 'automatic',
      });
    },
  };
}

export default defineConfig({
  plugins: [
    jsAsJsx(),
    react({
      include: /\.js$/,
    }),
  ],
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.js': 'jsx',
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.js'],
  },
});
