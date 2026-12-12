import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'

const [action, input, output] = process.argv.slice(2)
const usage = `pnpm planner catalog [query | house | gate]
pnpm planner check <plan.json>
pnpm planner export <plan.json> [blueprint.txt]
pnpm planner sheet <plan.json> [sheet.csv]
pnpm planner inspect <blueprint.txt>`

async function recipeIndex(vite) {
  const { masterData } = await import('./master-data.mjs')
  const tables = await masterData()
  const read = (name) => {
    const bytes = tables.find(file => file.name === name)?.bytes
    if (!bytes) throw Error(`Cannot verify ${name}. Connect to the network and retry.`)
    return JSON.parse(bytes.toString('utf8'))
  }
  const { buildCostIndex } = await vite.ssrLoadModule('/src/data/cost.ts')
  return buildCostIndex(read('mysekaiMaterials.json'), read('mysekaiBlueprints.json'),
    read('mysekaiBlueprintMysekaiMaterialCosts.json'))
}

function sheetCsv({ fixtures, materials, houseRecipe }) {
  const rows = [
    ['类别', 'ID', '名称', '所需数量'],
    ...fixtures.filter(f => f.hasRecipe).map(f => ['制作', f.fixtureId, f.name, f.quantity]),
    ...fixtures.filter(f => !f.hasRecipe).map(f => ['无制作配方', f.fixtureId, f.name, f.quantity]),
    ...materials.map(m => ['材料总计', m.materialId, m.name, m.quantity]),
  ]
  if (houseRecipe) {
    rows.push(['房屋外观（如需制作）', houseRecipe.fixtureId, houseRecipe.name, 1])
    for (const m of houseRecipe.materials) rows.push(['房屋另需', m.materialId, m.name, m.quantity])
  }
  return '\uFEFF' + rows.map(row => row.map(value =>
    typeof value === 'string' ? '"' + value.replaceAll('"', '""') + '"' : value,
  ).join(',')).join('\r\n') + '\r\n'
}

async function main() {
  if (!action || action === '--help') return console.log(usage)
  if (action !== 'catalog' && (!['check', 'export', 'inspect', 'sheet'].includes(action) || !input)) throw Error(usage)

  // Use the app's TypeScript and JSON loaders without opening a listening socket.
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  })
  try {
    const { loadFixtureSpatialMetadata } = await vite.ssrLoadModule('/src/spatial/fixtureSpatialMetadata.ts')
    await loadFixtureSpatialMetadata()
    const { buildPlan, catalog, summary, supplies } = await vite.ssrLoadModule('/src/agent/plan.ts')
    if (action === 'catalog') return console.log(JSON.stringify(catalog(input)))

    const raw = (await readFile(input, 'utf8')).replace(/^\uFEFF/, '')
    const plan = action === 'inspect' ? { blueprint: raw, commands: [] } : JSON.parse(raw)
    const result = buildPlan(plan)
    if (!result.ok) {
      console.error(JSON.stringify({ ...result, command: plan?.commands?.[result.index] }))
      process.exitCode = 1
      return
    }
    if (action === 'inspect') return console.log(JSON.stringify(result.document))
    const report = { ok: true, ...summary(result.document) }
    if (action === 'sheet') {
      const sheet = supplies(result.document, await recipeIndex(vite))
      if (!output) return console.log(JSON.stringify(sheet))
      await writeFile(output, sheetCsv(sheet), 'utf8')
      report.output = output
    }
    if (action === 'export') {
      const { encodeBlueprint } = await vite.ssrLoadModule('/src/persistence/encodeBlueprint.ts')
      const code = encodeBlueprint(result.document)
      if (!output) return console.log(code)
      await writeFile(output, code + '\n', 'utf8')
      report.output = output
    }
    console.log(JSON.stringify(report))
  } finally {
    await vite.close()
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: error.message }))
  process.exitCode = 1
})
