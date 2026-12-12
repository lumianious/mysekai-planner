import { buildCostIndex, fetchBlueprints, fetchMaterialCosts, fetchMaterials } from '../data/cost'
import { applyBlueprint } from '../persistence/applyBlueprint'
import { encodeBlueprint } from '../persistence/encodeBlueprint'
import { useSaveStatus } from '../persistence/saveStatus'
import { LOCAL_LAYOUT } from '../persistence/storageKey'
import type { SpatialRenderer, ViewMode } from '../spatial/renderer'
import { commitSceneDocument, useEditorStore } from '../stores/editorStore'
import { buildPlan, catalog, runCommands, summary, supplies, type AgentCommand, type LayoutPlan } from './plan'

let camera: SpatialRenderer | null = null
let firstView = false

export function connectPlannerCamera(renderer: SpatialRenderer) {
  camera = renderer
  if (firstView) {
    firstView = false
    planner.view({ view: 'angled', azimuthDegrees: 0, frame: 'board' })
  }
  return () => { camera = null }
}

function currentScene() {
  const { areaLevel, gridSize, placedItems, placedEdges } = useEditorStore.getState()
  return { areaLevel, gridSize, placedItems, placedEdges }
}

function edit(commands: AgentCommand[], commit: boolean) {
  if (!useEditorStore.getState().isEditorReady) return { ok: false, error: 'Start a design first' }
  const status = useSaveStatus.getState()
  if (commit && (status.state === 'recovery' || status.retryMode === 'check-storage')) {
    return { ok: false, error: 'Resolve save recovery in the editor first' }
  }
  const result = runCommands(currentScene(), commands)
  if (!result.ok) return result
  if (commit && !commitSceneDocument(result.document)) {
    return { ok: false, error: useEditorStore.getState().sceneError }
  }
  return { ok: true, ...summary(result.document), affectedIds: result.affectedIds,
    ...(commit ? { save: useSaveStatus.getState().state } : {}) }
}

export const planner = {
  catalog,
  start(plan: LayoutPlan) {
    if (useEditorStore.getState().isEditorReady || useSaveStatus.getState().state !== 'ready') {
      return { ok: false, error: 'Start requires an empty editor. Use apply to edit the open design.' } as const
    }
    const result = buildPlan(plan)
    if (!result.ok) return result
    const loaded = applyBlueprint({ ...result.document, sourceVersion: 2 })
    if (!loaded.ok) return loaded
    return { ok: true, ...summary(result.document), save: useSaveStatus.getState().state } as const
  },
  blueprint: () => encodeBlueprint(currentScene()),
  async buildSheet() {
    const data = await Promise.all([fetchMaterials(), fetchBlueprints(), fetchMaterialCosts()]).catch(() => null)
    return supplies(currentScene(), data && buildCostIndex(...data))
  },
  summary: () => summary(currentScene()),
  read: () => structuredClone(currentScene()),
  view({ view, azimuthDegrees, frame }: {
    view?: ViewMode; azimuthDegrees?: number; frame?: 'selection' | 'design' | 'board'
  } = {}) {
    if (!camera) return { ok: false, error: 'Canvas is not ready' }
    if (view === 'angled' || view === 'top') camera.setView(view)
    if (azimuthDegrees !== undefined) camera.setAzimuth(azimuthDegrees)
    const ok = frame === undefined || camera.frame(frame)
    return { ok, ...camera.getCameraState() }
  },
  preview: (commands: AgentCommand[]) => edit(commands, false),
  apply: (commands: AgentCommand[]) => edit(commands, true),
}

export async function installPlanner() {
  Object.assign(window, { mysekai: planner })
  if (!LOCAL_LAYOUT) return
  document.title = `${LOCAL_LAYOUT} · MySekai Planner`
  // A named layout seeds its own autosave once. Later visits keep edits and recovery intact.
  if (useSaveStatus.getState().state !== 'ready') return
  const layouts = import.meta.glob<LayoutPlan>('../../layouts/*.json', { import: 'default' })
  const load = layouts[`../../layouts/${LOCAL_LAYOUT}.json`]
  if (!load) throw Error(`找不到本地布局 layouts/${LOCAL_LAYOUT}.json`)
  const result = planner.start(await load())
  if (!result.ok) throw Error(result.error)
  firstView = true
  useEditorStore.getState().setCatalogCollapsed(true)
}
