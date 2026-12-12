import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(path.join(root, 'src/data/snapshot/baseline.json'), 'utf8'))
const cache = path.join(root, 'node_modules/.cache/mysekai-planner/master', manifest.masterRevision)
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

async function verifiedFile(file) {
  const filename = path.join(cache, file.name)
  const cached = await readFile(filename).catch(() => null)
  if (cached && sha256(cached) === file.sha256) return cached

  // Cold starts can lose individual connections to the upstream host.
  const download = () => fetch(file.url, { signal: AbortSignal.timeout(10_000) })
  const response = await download().catch(download)
  if (!response.ok) throw Error(`HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (sha256(bytes) !== file.sha256) throw Error('SHA-256 mismatch')
  await writeFile(filename, bytes)
  return bytes
}

/** The fixture snapshot already ships in the app. Cache its companion tables locally. */
export async function masterData() {
  await mkdir(cache, { recursive: true })
  const tables = manifest.files.filter(file => file.name !== 'mysekaiFixtures.json')
  return Promise.all(tables.map(async file => {
    const bytes = await verifiedFile(file).catch(error => {
      console.warn(`Could not cache ${file.name} (${error.message}). Check the connection and retry.`)
      return null
    })
    return { ...file, bytes }
  }))
}
