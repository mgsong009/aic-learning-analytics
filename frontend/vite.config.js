import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig(({ mode }) => {
  // `--mode demo` (.env.demo) builds the static, backend-free demo for GitHub Pages.
  const demo = loadEnv(mode, process.cwd(), 'VITE_').VITE_DEMO === 'true'

  return {
    // Relative base so the demo works under any sub-path (e.g. /<repo>/ on Pages).
    base: demo ? process.env.DEMO_BASE || './' : '/',
    plugins: [vue()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    build: {
      outDir: demo ? 'dist-demo' : 'dist',
    },
    server: {
      proxy: {
        '/api': {
          target: 'http://localhost:8000',
          changeOrigin: true,
        },
      },
    },
  }
})
