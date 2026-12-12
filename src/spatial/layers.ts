import { getSystemRoleByFixtureId, type SystemRole } from '../data/fixtures'
import type { PlacedEdge, PlacedItem } from '../types/editor'
import { deriveGridBottomLevels, getSpatialSpec } from './scene'

type LayerKey = 'paving' | 'fences' | number | SystemRole

export interface BuildLayer {
  key: LayerKey
  label: string
  items: PlacedItem[]
  edges: PlacedEdge[]
}

export type LayerView =
  | { mode: 'free'; hidden: ReadonlySet<LayerKey> }
  | { mode: 'guide'; step: number; solo: boolean; fixtureId?: number }

export const ALL_LAYERS = { mode: 'free', hidden: new Set<LayerKey>() } as const

export function buildLayers(placedItems: Record<string, PlacedItem>, placedEdges: Record<string, PlacedEdge>) {
  const bottoms = deriveGridBottomLevels(placedItems)
  const paving: PlacedItem[] = []
  const levels = new Map<number, PlacedItem[]>()
  const structures: BuildLayer[] = []
  for (const item of Object.values(placedItems)) {
    const role = item.isSystem && getSystemRoleByFixtureId(item.fixtureId)
    if (role) {
      structures.push({ key: role, label: role === 'house' ? '住宅' : '大门', items: [item], edges: [] })
    } else if (getSpatialSpec(item.fixtureId).underlay) {
      paving.push(item)
    } else {
      const y = bottoms[item.id]
      if (!levels.has(y)) levels.set(y, [])
      levels.get(y)!.push(item)
    }
  }
  const steps: BuildLayer[] = []
  if (paving.length) steps.push({ key: 'paving', label: '地面铺装', items: paving, edges: [] })
  const edges = Object.values(placedEdges)
  if (edges.length) steps.push({ key: 'fences', label: '围栏', items: [], edges })
  for (const [y, items] of [...levels].sort(([a], [b]) => a - b)) {
    steps.push({ key: y, label: y === 0 ? '落地家具' : `叠放家具 · Y${y}`, items, edges: [] })
  }
  return { steps, structures }
}

export type SceneLayers = ReturnType<typeof buildLayers>

// 删除本层或最后一件同款物品后，不让失效的筛选条件清空画布。
export function activeLayerView({ steps }: SceneLayers, view: LayerView): LayerView {
  if (view.mode === 'free') return view
  const layer = steps[view.step]
  if (!layer) return ALL_LAYERS
  if (view.fixtureId !== undefined && ![...layer.items, ...layer.edges].some((item) => item.fixtureId === view.fixtureId)) {
    return { ...view, fixtureId: undefined }
  }
  return view
}

export function hiddenLayerIds({ steps, structures }: SceneLayers, view: LayerView) {
  const hidden = new Set<string>()
  if (view.mode === 'free' && !view.hidden.size) return hidden
  for (const [index, layer] of [...steps, ...structures].entries()) {
    const hideLayer = view.mode === 'free'
      ? view.hidden.has(layer.key)
      : index > view.step || (view.solo && index !== view.step)
    const only = view.mode === 'guide' && index === view.step ? view.fixtureId : undefined
    if (!hideLayer && only === undefined) continue
    for (const item of [...layer.items, ...layer.edges]) {
      if (hideLayer || (only !== undefined && item.fixtureId !== only)) hidden.add(item.id)
    }
  }
  return hidden
}
