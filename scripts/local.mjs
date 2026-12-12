import { createServer } from 'vite'
import { masterData } from './master-data.mjs'

const PORT = 5180
const HOST = '127.0.0.1'

function parseArguments(args) {
  let slug
  let noOpen = false

  for (const arg of args) {
    if (arg === '--no-open') {
      noOpen = true
      continue
    }
    if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`)
    }
    if (slug !== undefined) {
      throw new Error('Only one layout slug may be provided.')
    }
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(arg)) {
      throw new Error('Layout slug must contain only ASCII letters, numbers, and internal hyphens.')
    }
    slug = arg
  }

  return { slug, noOpen }
}

async function main() {
  const { slug, noOpen } = parseArguments(process.argv.slice(2))
  const files = await masterData()
  const server = await createServer({
    mode: 'planner',
    server: {
      host: HOST, port: PORT, strictPort: true, open: false,
      headers: { 'X-MySekai-Planner': 'local' },
    },
    plugins: [{
      name: 'mysekai-local-master-data',
      configureServer(vite) {
        for (const { name, url, bytes } of files) {
          vite.middlewares.use(`${vite.config.base}__local-master/${name}`, (request, response) => {
            if (!bytes) {
              response.writeHead(302, { Location: url, 'Cache-Control': 'no-store' })
              return response.end()
            }
            response.writeHead(200, {
              'Content-Type': 'application/json; charset=utf-8',
              'Content-Length': bytes.length,
              'Cache-Control': 'no-cache',
            })
            response.end(request.method === 'HEAD' ? undefined : bytes)
          })
        }
      },
    }],
  })

  const target = new URL(server.config.base, `http://${HOST}:${PORT}`)
  if (slug) target.searchParams.set('layout', slug)
  if (!noOpen) server.config.server.open = target.pathname + target.search

  try {
    await server.listen()
  } catch (error) {
    const existing = await fetch(target, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).catch(() => null)
    if (existing?.headers.get('X-MySekai-Planner') === 'local') {
      console.log(`Planner already running: ${target.href}`)
      server.resolvedUrls = { local: [target.href], network: [] }
      if (!noOpen) server.openBrowser()
      return server.close()
    }
    await server.close()
    throw error
  }
  console.log(`Local planner: ${target.href}\nPress Ctrl+C to stop.`)
  process.once('SIGINT', () => server.close())
  process.once('SIGTERM', () => server.close())
}

main().catch(error => {
  console.error(`Local planner failed: ${error.message}`)
  process.exitCode = 1
})
