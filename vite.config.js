import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
const here = (p) => fileURLToPath(new URL(p, import.meta.url))

// Runs the dashboard's API inside `npm run dev` and `npm run preview`, with its data in .data/.
function localApi() {
  let app
  const use = async (server) => {
    server.middlewares.use(async (req, res, next) => {
      if (/^\/admin\/?(\?|$)/.test(req.url)) { req.url = '/admin.html'; return next() }
      if (!req.url.startsWith('/api/')) return next()
      if (!app) {
        const [{ createApp }, { fileStore }] = await Promise.all([import('./server/app.mjs'), import('./server/store.mjs')])
        const store = fileStore(process.env.DATA_DIR || here('.data'))
        app = createApp(() => store, { secure: false })
      }
      const chunks = []
      for await (const c of req) chunks.push(c)
      const r = await app(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: Object.entries(req.headers).filter(([, v]) => typeof v === 'string'), body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }))
      res.writeHead(r.status, Object.fromEntries(r.headers))
      res.end(Buffer.from(await r.arrayBuffer()))
    })
  }
  return { name: 'local-api', configureServer: use, configurePreviewServer: use }
}

export default defineConfig({
  base: '/',
  plugins: [localApi()],
  assetsInclude: ['**/*.glb', '**/*.bin'],
  build: { target: 'es2022', chunkSizeWarningLimit: 1200, rollupOptions: { input: { main: here('index.html'), admin: here('admin.html') } } },
})
