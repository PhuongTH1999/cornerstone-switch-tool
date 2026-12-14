import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cnsLayoutProxy } from './server/cnsLayoutProxy'
import { webadminProxy } from './server/webadminProxy'
import { aiProxy } from './server/aiProxy'
import { handleTeamAi, type TeamEnv } from './server/teamAi'

/** The team AI on the dev server too, the same handler as the Vercel function; keys from .env.local (never committed). */
function teamAi(env: TeamEnv): Plugin {
  return {
    name: 'team-ai',
    configureServer(server) {
      server.middlewares.use('/team-ai', (req, res) => { void handleTeamAi(req, res, env) })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), cnsLayoutProxy(), webadminProxy(), aiProxy(), teamAi({ ...process.env, ...loadEnv(mode, process.cwd(), '') })],
  server: {
    port: 5173,
    open: true,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, '/api'),
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    minify: 'terser',
  },
}))
