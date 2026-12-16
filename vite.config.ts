import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { cnsLayoutProxy } from './server/cnsLayoutProxy'
import { webadminProxy } from './server/webadminProxy'
import { aiProxy } from './server/aiProxy'
import { helperDev, helperPackage } from './server/helperPackage'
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

/** Env for the dev team AI: sessions are checked with the same backend the browser signs in with (VITE_API_URL, or the /api proxy). */
function teamEnv(mode: string): TeamEnv {
  const env: TeamEnv = { ...process.env, ...loadEnv(mode, process.cwd(), '') }
  const api = env.VITE_API_URL?.trim()
  if (!env.HUB_API_URL) env.HUB_API_URL = api && /^https?:\/\//.test(api) ? api : 'http://localhost:3000/api'
  return env
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), cnsLayoutProxy(), webadminProxy(), aiProxy(), helperPackage(), helperDev(), teamAi(teamEnv(mode))],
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
