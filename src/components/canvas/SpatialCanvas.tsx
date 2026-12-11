import { useEffect, useRef, useState } from 'react'
import type { Fixture, PlacedEdge, PlacedItem, SceneDocument } from '../../types/editor'
import { commitSceneDocument, useEditorStore } from '../../stores/editorStore'
import { deriveElevations, deriveGridBottomLevels, getPlacementRuleLabel, getSpatialSpec, listEligibleSupportOptions, registerSpatialFixtures, type EligibleSupportOption } from '../../spatial/scene'
import { spatialErrorMessage } from '../../spatial/sceneErrors'
import { destinationFields, overlappingItems, planCommand, planErase, planFence } from '../../spatial/interaction'
import type { Destination, PreviewPlan } from '../../spatial/interaction'
import { SpatialRenderer } from '../../spatial/renderer'
import type { GroundStyle, RendererCameraState, SpatialHit } from '../../spatial/renderer'
import { getFixtureAppearance, useModelAvailability, useModelLoadState } from '../../spatial/modelAvailability'
import { SPATIAL_ASSET_MODEL_KEYS } from '../../spatial/assetManifest'
import { isClearSupportFixture } from '../../spatial/daytimeMaterials'
import { retryFixtureModel } from '../../spatial/gameModels'
import { useKeyboard } from '../../hooks/useKeyboard'
import { getBrushInteraction, getItemLayer, getThumbnailUrl } from '../../data/fixtures'
import { getEffectiveSize } from '../../utils/grid'
import { rasterizeLine } from '../../utils/rasterize'
import { dominantAxis, edgeKey, rasterizeEdgeLine } from '../../utils/edgeRasterize'
import './spatial.css'

export const GROUND_APPEARANCE_STORAGE_KEY = 'mysekai:ground-appearance:v1'

function loadGroundStyle(): GroundStyle {
  try { return window.localStorage.getItem(GROUND_APPEARANCE_STORAGE_KEY) === 'grass' ? 'grass' : 'neutral' }
  catch { return 'neutral' }
}
function saveGroundStyle(style: GroundStyle): boolean {
  try { window.localStorage.setItem(GROUND_APPEARANCE_STORAGE_KEY, style); return true }
  catch { return false }
}

function sceneDocument(): SceneDocument {
  const { placedItems, placedEdges, gridSize, areaLevel } = useEditorStore.getState()
  return { placedItems, placedEdges, gridSize, areaLevel }
}
function sameScene(a: SceneDocument, b: SceneDocument): boolean {
  return a.placedItems === b.placedItems && a.placedEdges === b.placedEdges && a.gridSize === b.gridSize && a.areaLevel === b.areaLevel
}
function currentDestination(item: PlacedItem): Destination {
  return item.supportId ? { kind: 'support', id: item.supportId } : { kind: 'ground' }
}
function destinationValue(destination: Destination): string {
  return JSON.stringify(destination)
}
function supportOptions(document: SceneDocument, candidate: PlacedItem): EligibleSupportOption[] {
  return listEligibleSupportOptions(document, candidate)
}
function DestinationSelect({ value, onChange, supports, fixtures, label, disabled = false }: {
  value: Destination; onChange: (value: Destination) => void; supports: EligibleSupportOption[]; fixtures: Map<number, Fixture>; label: string; disabled?: boolean
}) {
  return <label className="spatial-destination">{label}<select aria-label={label} value={destinationValue(value)} disabled={disabled} onChange={(event) => onChange(JSON.parse(event.target.value) as Destination)}>
    <option value={destinationValue({ kind: 'auto' })}>自动选择承托面</option>
    <option value={destinationValue({ kind: 'ground' })}>地面</option>
    {supports.map(({ support }) => <option key={support.id} value={destinationValue({ kind: 'support', id: support.id })}>{fixtures.get(support.fixtureId)?.name ?? '承托物'} · ({support.x}, {support.y})</option>)}
    {value.kind === 'support' && !supports.some(({ support }) => support.id === value.id) && <option value={destinationValue(value)}>当前承托物（此位置不可用）</option>}
  </select></label>
}
type EditingGesture = {
  base: SceneDocument; last: SpatialHit; fixtureId: number | null; rotation: PlacedItem['rotation']; destination: Destination; overwrite: boolean
} & (
  | { kind: 'move'; id: string; anchorX: number; anchorY: number; start: SpatialHit; height: number }
  | { kind: 'stamp'; id: string }
  | { kind: 'paint'; tiles: Map<string, { x: number; y: number; id: string }> }
  | { kind: 'fence'; edges: Map<string, PlacedEdge>; singleId: string }
  | { kind: 'remove'; ids: Set<string> }
)
type Gesture = EditingGesture | { kind: 'pan'; clientX: number; clientY: number }
type Pending = { plan: PreviewPlan; base: SceneDocument; kind: 'hover' | 'gesture' | 'form' }

function Appearance({ fixtureId }: { fixtureId: number }) {
  const appearance = getFixtureAppearance(fixtureId), status = useModelLoadState(fixtureId)
  return <div className="spatial-appearance"><small>{appearance.label}</small><small>{getPlacementRuleLabel(fixtureId)}</small>
    {status === 'loading' && <small role="status">模型加载中…</small>}
    {status === 'error' && <div role="alert">模型加载失败，暂显示占位体。<button onClick={() => { void retryFixtureModel(fixtureId).catch(() => {}) }}>重试模型</button></div>}
  </div>
}
function SelectedPanel({ item, document, fixtures, close, destination, setDestination, previewMove, rotate, remove, select }: {
  item: PlacedItem; document: SceneDocument; fixtures: Map<number, Fixture>; close: () => void; destination: Destination;
  setDestination: (value: Destination) => void; previewMove: (x: number, y: number, destination: Destination) => void;
  rotate: () => void; remove: () => void; select: (id: string) => void
}) {
  const [x, setX] = useState(String(item.x)), [y, setY] = useState(String(item.y))
  const fixture = fixtures.get(item.fixtureId), height = deriveElevations(document.placedItems)[item.id] ?? 0
  const gridBottom = deriveGridBottomLevels(document.placedItems)[item.id] ?? 0
  const spec = getSpatialSpec(item.fixtureId)
  const supports = supportOptions(document, item)
  const support = item.supportId ? document.placedItems[item.supportId] : null
  return <section className="spatial-selection" aria-label="选中物品">
    <header><span>物品详情</span><button aria-label="关闭物品详情" onClick={close}>×</button></header>
    <div className="spatial-selection-title">{fixture && <img src={getThumbnailUrl(fixture.assetbundleName)} alt="游戏缩略图参考" referrerPolicy="no-referrer" />}<strong>{fixture?.name ?? '未知物品'}</strong></div>
    <Appearance fixtureId={item.fixtureId} />
    <p data-testid="selection-height">{support ? `承托：${fixtures.get(support.fixtureId)?.name ?? '承托物'}` : '放置在地面'}<br />占用网格 Y{gridBottom}–{gridBottom + spec.gridHeight - 1} · 可视离地 {Number(height.toPrecision(6))} 场地单位（1格=0.25）</p>
    {support && <button onClick={() => select(support.id)}>选择承托物</button>}
    <div className="spatial-selection-actions"><button onClick={rotate} disabled={item.isSystem}>旋转</button><button onClick={remove} disabled={item.isSystem}>删除</button></div>
    {item.isSystem ? <small>系统物品不可编辑。</small> : <>
      <DestinationSelect label="移动目的地" value={destination} onChange={setDestination} supports={supports} fixtures={fixtures} />
      <button disabled={destination.kind !== 'support'} onClick={() => {
        if (destination.kind !== 'support') return
        const target = supports.find(({ support: candidateSupport }) => candidateSupport.id === destination.id)
        if (target) { setX(String(target.x)); setY(String(target.y)); previewMove(target.x, target.y, destination) }
      }}>移到承托物上</button>
      <button disabled={destination.kind !== 'ground'} onClick={() => previewMove(Number(x), Number(y), destination)}>预览落地</button>
      <details><summary>精确位置</summary><form onSubmit={(event) => { event.preventDefault(); previewMove(Number(x), Number(y), destination) }}>
        <label>X <input aria-label="物品 X" type="number" min="0" step="1" required value={x} onChange={(event) => setX(event.target.value)} /></label>
        <label>Z <input aria-label="物品 Z" type="number" min="0" step="1" required value={y} onChange={(event) => setY(event.target.value)} /></label>
        <button type="submit">预览移动</button>
      </form></details>
    </>}
  </section>
}

export function SpatialCanvas({ fixtureMap, selectionDetailsHidden = false }: { fixtureMap: Map<number, Fixture>; selectionDetailsHidden?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null), rendererRef = useRef<SpatialRenderer | null>(null), gestureRef = useRef<Gesture | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>()), navigating = useRef(false)
  const pendingRef = useRef<Pending | null>(null), pendingSelectionRef = useRef<{ id: string | null; hit: SpatialHit } | null>(null), overlapCell = useRef<{ x: number; y: number } | null>(null)
  const [pending, setPending] = useState<Pending | null>(null), [camera, setCamera] = useState<RendererCameraState | null>(null)
  const [showSupports, setShowSupports] = useState(true), [placementDestination, setPlacementDestination] = useState<Destination>({ kind: 'auto' })
  const [groundStyle, setGroundStyle] = useState<GroundStyle>(loadGroundStyle)
  const [moveChoice, setMoveChoice] = useState<{ id: string; destination: Destination } | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(true), [helpOpen, setHelpOpen] = useState(false), [overlapsOpen, setOverlapsOpen] = useState(false)
  const [assetError, setAssetError] = useState<string | null>(null)
  const placedItems = useEditorStore((s) => s.placedItems), placedEdges = useEditorStore((s) => s.placedEdges)
  const gridSize = useEditorStore((s) => s.gridSize), areaLevel = useEditorStore((s) => s.areaLevel)
  const selectedId = useEditorStore((s) => s.selectedItemId), error = useEditorStore((s) => s.sceneError)
  const activeId = useEditorStore((s) => s.activeFixtureId), previewRotation = useEditorStore((s) => s.previewRotation), toolMode = useEditorStore((s) => s.toolMode)
  const retries = useModelAvailability((s) => SPATIAL_ASSET_MODEL_KEYS.reduce((total, key) => total + (s.models[key]?.retryVersion ?? 0), 0))
  const failedModels = useModelAvailability((s) => SPATIAL_ASSET_MODEL_KEYS.some((key) => s.models[key]?.status === 'error'))
  const document = { placedItems, placedEdges, gridSize, areaLevel }
  const selected = selectedId ? placedItems[selectedId] : null, selectedEdge = selectedId ? placedEdges[selectedId] : null
  const moveDestination = selected && moveChoice?.id === selected.id ? moveChoice.destination : selected ? currentDestination(selected) : { kind: 'ground' } as Destination
  const present = (plan: PreviewPlan, base: SceneDocument, kind: Pending['kind']) => {
    const next = { plan, base, kind }; pendingRef.current = next; setPending(next)
    rendererRef.current?.showScenePreview(plan.document, plan.affectedIds, plan.ok)
  }
  const cancel = () => {
    gestureRef.current = null; pendingSelectionRef.current = null; pendingRef.current = null; setPending(null)
    rendererRef.current?.showScenePreview(null)
  }
  const commitPending = () => {
    const current = pendingRef.current
    cancel()
    if (!current || !sameScene(current.base, sceneDocument())) return
    if (current.plan.ok) commitSceneDocument(current.plan.document)
    else useEditorStore.setState({ sceneError: spatialErrorMessage(current.plan.issue ?? current.plan.error ?? 'Invalid operation') })
  }
  const select = (id: string) => { cancel(); useEditorStore.getState().setSelectedItem(id); setDetailsOpen(true) }
  const rotate = (direction: 'cw' | 'ccw') => {
    cancel()
    const state = useEditorStore.getState()
    if ((state.toolMode === 'stamp' || state.toolMode === 'brush') && state.activeFixtureId !== null) state.rotatePreview(direction)
    else if (state.selectedItemId) state.rotateItem(state.selectedItemId, direction)
  }
  const removeSelected = () => {
    cancel(); const state = useEditorStore.getState(), id = state.selectedItemId
    if (id) { if (state.placedEdges[id]) state.removeEdge(id); else state.removeItem(id) }
  }
  useKeyboard({ containerRef: hostRef, fixtureMap, onCancel: cancel, onRotate: rotate, onDelete: removeSelected,
    onNudge: (id, x, y) => { cancel(); useEditorStore.getState().moveItem(id, x, y, ...moveArgs(moveDestination)) },
    onCycleSelection: () => {
      const state = useEditorStore.getState(), item = state.selectedItemId ? state.placedItems[state.selectedItemId] : null
      const cell = overlapCell.current, document = sceneDocument()
      let overlaps = cell ? overlappingItems(document, cell.x, cell.y) : []
      if (item && !overlaps.some((candidate) => candidate.id === item.id)) overlaps = overlappingItems(document, item.x, item.y)
      const next = overlaps[(overlaps.findIndex((candidate) => candidate.id === state.selectedItemId) + 1) % overlaps.length]
      if (next) select(next.id)
    },
  })
  useEffect(() => { if (fixtureMap.size > 0) registerSpatialFixtures(fixtureMap) }, [fixtureMap])
  useEffect(() => {
    if (!hostRef.current) return
    try { rendererRef.current = new SpatialRenderer(hostRef.current, setAssetError, setCamera) }
    catch { hostRef.current.textContent = '无法创建 3D 画布。请启用 WebGL 后刷新；已保存的设计仍然保留。' }
    // Toolbar/hotbar/history/import changes also abandon any deferred edit.
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.placedItems !== previous.placedItems || state.placedEdges !== previous.placedEdges || state.gridSize !== previous.gridSize || state.areaLevel !== previous.areaLevel || state.activeFixtureId !== previous.activeFixtureId || state.toolMode !== previous.toolMode || state.previewRotation !== previous.previewRotation || state.overwriteEnabled !== previous.overwriteEnabled || state.selectedItemId !== previous.selectedItemId) {
        gestureRef.current = null; pendingSelectionRef.current = null; pendingRef.current = null; setPending(null); rendererRef.current?.showScenePreview(null)
      }
    })
    const blur = () => { gestureRef.current = null; pendingSelectionRef.current = null; pendingRef.current = null; setPending(null); rendererRef.current?.showScenePreview(null); pointers.current.clear(); navigating.current = false }
    window.addEventListener('blur', blur)
    return () => { unsubscribe(); window.removeEventListener('blur', blur); rendererRef.current?.dispose(); rendererRef.current = null }
  }, [])
  useEffect(() => { rendererRef.current?.sync({ placedItems, placedEdges, gridSize, areaLevel }, fixtureMap, selectedId) }, [placedItems, placedEdges, gridSize, areaLevel, fixtureMap, selectedId, retries])
  useEffect(() => { rendererRef.current?.setSupportsVisible(showSupports) }, [showSupports])
  useEffect(() => {
    let current = true
    void rendererRef.current?.setGroundStyle(groundStyle).then((loaded) => {
      if (current && groundStyle === 'grass' && !loaded) {
        setGroundStyle('neutral')
        saveGroundStyle('neutral')
      }
    })
    return () => { current = false }
  }, [groundStyle])

  function placePlan(base: SceneDocument, hit: { x: number; y: number }, id: string, fixtureId: number, destination: Destination, rotation = previewRotation, overwrite = useEditorStore.getState().overwriteEnabled): PreviewPlan {
    const fixture = fixtureMap.get(fixtureId), spec = getSpatialSpec(fixtureId)
    return planCommand(base, { type: 'place', id, fixtureId, x: hit.x, y: hit.y, rotation, ...destinationFields(destination), overwrite, layer: fixture ? getItemLayer(fixture) : spec.underlay ? 'ground' : 'furniture' })
  }
  function updateGesture(hit: SpatialHit, gesture: EditingGesture): void {
    let plan: PreviewPlan
    if (gesture.kind === 'move') {
      plan = planCommand(gesture.base, { type: 'move', id: gesture.id, x: gesture.anchorX + hit.x - gesture.start.x, y: gesture.anchorY + hit.y - gesture.start.y, ...destinationFields(gesture.destination, true) })
    } else if (gesture.kind === 'stamp') {
      if (gesture.fixtureId === null) return
      plan = placePlan(gesture.base, hit, gesture.id, gesture.fixtureId, gesture.destination, gesture.rotation, gesture.overwrite)
    } else if (gesture.kind === 'paint') {
      if (gesture.fixtureId === null) return
      const [w, d] = getEffectiveSize(getSpatialSpec(gesture.fixtureId).gridSize, gesture.rotation)
      const next = { x: Math.floor(hit.x / w) * w, y: Math.floor(hit.y / d) * d }
      // Existing brush families have square footprints; rasterize on their declared grid.
      for (const tile of rasterizeLine(gesture.last.x, gesture.last.y, next.x, next.y, w)) {
        const key = `${tile.x}:${tile.y}`
        if (!gesture.tiles.has(key)) gesture.tiles.set(key, { ...tile, id: crypto.randomUUID() })
      }
      let working = gesture.base
      const affected = new Set<string>()
      plan = { ok: true, document: working, affectedIds: [] }
      for (const tile of gesture.tiles.values()) {
        plan = placePlan(working, tile, tile.id, gesture.fixtureId, gesture.destination, gesture.rotation, gesture.overwrite)
        plan.affectedIds.forEach((id) => affected.add(id))
        working = plan.document
        if (!plan.ok) break
      }
      plan = { ...plan, document: working, affectedIds: [...affected] }
      gesture.last = { ...next, id: null }
    } else if (gesture.kind === 'fence') {
      if (gesture.fixtureId === null) return
      const axis = dominantAxis(hit.x - gesture.last.x, hit.y - gesture.last.y)
      const corner = axis === 'h' ? { x: hit.x, y: gesture.last.y } : { x: gesture.last.x, y: hit.y }
      for (const edge of [...rasterizeEdgeLine(gesture.last, corner, axis, gesture.fixtureId), ...rasterizeEdgeLine(corner, hit, axis === 'h' ? 'v' : 'h', gesture.fixtureId)]) {
        const key = edgeKey(edge.x, edge.y, edge.orientation)
        if (!gesture.edges.has(key)) gesture.edges.set(key, { ...edge, id: crypto.randomUUID() })
      }
      const proposed = [...gesture.edges.values()]
      if (!proposed.length) proposed.push({ id: gesture.singleId, fixtureId: gesture.fixtureId, x: hit.x, y: hit.y, orientation: gesture.rotation === 90 || gesture.rotation === 270 ? 'v' : 'h' })
      plan = planFence(gesture.base, proposed, gesture.overwrite)
    } else {
      if (hit.id) gesture.ids.add(hit.id)
      plan = planErase(gesture.base, [...gesture.ids])
    }
    if (gesture.kind !== 'paint') gesture.last = hit
    present(plan, gesture.base, 'gesture')
  }
  const finish = (abandon = false) => { if (abandon || gestureRef.current?.kind === 'pan') cancel(); else if (gestureRef.current) commitPending() }
  const stopTool = () => { cancel(); const state = useEditorStore.getState(); state.setActiveFixture(null); state.setToolMode('select') }
  const remembered = overlapCell.current
  const selectedSize = selected ? getEffectiveSize(getSpatialSpec(selected.fixtureId).gridSize, selected.rotation) : null
  const rememberedCoversSelection = selected && remembered && selectedSize && remembered.x >= selected.x && remembered.x < selected.x + selectedSize[0] && remembered.y >= selected.y && remembered.y < selected.y + selectedSize[1]
  const overlapPoint = selected && !rememberedCoversSelection ? selected : remembered ?? selected
  const overlaps = overlapPoint ? overlappingItems(document, overlapPoint.x, overlapPoint.y) : []
  const heights = deriveElevations(placedItems)
  const previewItem = pending?.plan.rootId ? pending.plan.document.placedItems[pending.plan.rootId] : undefined
  const previewSupport = previewItem?.supportId ? pending?.plan.document.placedItems[previewItem.supportId] : null
  let previewHeight = 0, previewGridBottom = 0
  if (previewItem && pending) {
    try {
      previewHeight = deriveElevations(pending.plan.document.placedItems)[previewItem.id] ?? 0
      previewGridBottom = deriveGridBottomLevels(pending.plan.document.placedItems)[previewItem.id] ?? 0
    } catch { /* invalid support remains visibly rejected */ }
  }
  const candidate: PlacedItem | null = activeId === null ? null : { id: '__placement__', fixtureId: activeId, x: 0, y: 0, rotation: previewRotation, layer: 'furniture', isSystem: false }
  return <div className="spatial-editor">
    <div className="spatial-view-controls" aria-label="视图控制">
      <div className="spatial-control-group"><button aria-pressed={camera?.view === 'top'} onClick={() => rendererRef.current?.setView('top')}>俯视</button><button aria-pressed={camera?.view === 'angled'} onClick={() => rendererRef.current?.setView('angled')}>斜视</button></div>
      <div className="spatial-control-group"><button aria-label="缩小" onClick={() => rendererRef.current?.zoomAt(1 / 1.2)}>−</button><span className="spatial-zoom" aria-label="缩放比例">{Math.round(camera?.zoomPercent ?? 100)}%</span><button aria-label="放大" onClick={() => rendererRef.current?.zoomAt(1.2)}>+</button></div>
      <div className="spatial-control-group spatial-frame-controls">
        <button disabled={!selected && !selectedEdge} title={!selected && !selectedEdge ? '先选择一个物品或围栏' : '包含承托在其上的物品'} onClick={() => rendererRef.current?.frame('selection')}>聚焦选中</button>
        <button disabled={!Object.values(placedItems).some((item) => !item.isSystem) && !Object.keys(placedEdges).length} onClick={() => rendererRef.current?.frame('design')}>聚焦设计</button>
        <button onClick={() => rendererRef.current?.frame('board')}>全场</button>
      </div>
      <label className="spatial-support-toggle"><input type="checkbox" checked={showSupports} onChange={(event) => setShowSupports(event.target.checked)} />透明块</label>
      <label className="spatial-ground-appearance">地面外观<select aria-label="地面外观" value={groundStyle} onChange={(event) => {
        const style = event.target.value as GroundStyle
        setGroundStyle(style)
        saveGroundStyle(style)
      }}><option value="neutral">简洁</option><option value="grass">草地</option></select></label>
      {(selected || selectedEdge) && <button aria-pressed={detailsOpen} onClick={() => setDetailsOpen(!detailsOpen)}>详情</button>}
      <button aria-expanded={helpOpen} onClick={() => setHelpOpen(!helpOpen)}>帮助</button>
    </div>
    {(toolMode === 'stamp' || toolMode === 'brush') && activeId !== null && <div className="spatial-placement-info" aria-label="正在放置">
      <span><strong>{fixtureMap.get(activeId)?.name ?? '物品'}</strong><small>{getFixtureAppearance(activeId).label} · {getPlacementRuleLabel(activeId)} · {previewRotation}°</small></span>
      {candidate && <DestinationSelect label="放置目的地" value={toolMode === 'brush' ? { kind: 'ground' } : placementDestination} onChange={(value) => { cancel(); setPlacementDestination(value) }} supports={supportOptions(document, candidate)} fixtures={fixtureMap} disabled={toolMode === 'brush'} />}
      <button onClick={stopTool}>完成放置</button><button onClick={stopTool}>取消</button>
    </div>}
    {pending && <div className="spatial-preview-info" role="status" aria-label="操作预览">
      <span>{previewItem ? `${pending.kind === 'form' ? '移动预览' : '预览'}：${previewSupport ? fixtureMap.get(previewSupport.fixtureId)?.name ?? '承托物' : '地面'} · 网格 Y${previewGridBottom} · 可视离地 ${Number(previewHeight.toPrecision(6))} 场地单位` : `预览：${pending.plan.affectedIds.length} 个物品 / 围栏`}
        {previewItem && (pending.kind === 'hover' ? placementDestination : gestureRef.current && gestureRef.current.kind !== 'pan' ? gestureRef.current.destination : moveDestination).kind === 'auto' && ' · 自动选择'}
        {pending.plan.affectedIds.length > 1 && ` · 影响 ${pending.plan.affectedIds.length} 个物品 / 围栏`}
        {!pending.plan.ok && <strong> · {spatialErrorMessage(pending.plan.issue ?? pending.plan.error ?? '')} 此次操作不会保存。</strong>}
      </span>
      {pending.kind === 'form' && <><button disabled={!pending.plan.ok} onClick={commitPending}>确认移动</button><button onClick={cancel}>取消移动</button></>}
    </div>}
    {(error || (assetError && failedModels)) && <div className="spatial-error" role="alert">{error ?? '模型加载失败，暂显示占位体。请在目录或物品详情中重试。'}<button aria-label="关闭提示" onClick={() => { useEditorStore.setState({ sceneError: null }); setAssetError(null) }}>×</button></div>}
    <div className="spatial-canvas-body">
      <div className="spatial-stage" ref={hostRef} aria-label="规划画布" data-pixels-per-cell={camera?.pixelsPerCell} data-camera-target={camera?.target.join(',')} data-view={camera?.view}
        onContextMenu={(event) => event.preventDefault()}
        onWheel={(event) => rendererRef.current?.zoomAt(event.deltaY > 0 ? 1 / 1.1 : 1.1, event.clientX, event.clientY)}
        onPointerDown={(event) => {
          const renderer = rendererRef.current
          if (!renderer) return
          event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId)
          if (event.pointerType === 'touch') {
            pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
            if (pointers.current.size > 1) { cancel(); navigating.current = true; return }
            if (navigating.current) return
          }
          cancel()
          if (event.button === 1 || event.button === 2 || event.altKey) { gestureRef.current = { kind: 'pan', clientX: event.clientX, clientY: event.clientY }; return }
          const state = useEditorStore.getState(), hit = renderer.hit(event.clientX, event.clientY, state.toolMode === 'brush' ? 0 : undefined)
          if (!hit) return
          const base = sceneDocument(), common = { base, last: hit, fixtureId: state.activeFixtureId, rotation: state.previewRotation, destination: placementDestination, overwrite: state.overwriteEnabled }
          if (state.toolMode === 'select') {
            const id = hit.id ?? overlappingItems(base, hit.x, hit.y)[0]?.id ?? null
            pendingSelectionRef.current = { id, hit }
            const item = id ? state.placedItems[id] : null
            if (item && !item.isSystem) {
              const height = heights[item.id] ?? 0, start = renderer.hit(event.clientX, event.clientY, height) ?? hit
              gestureRef.current = { ...common, kind: 'move', id: item.id, anchorX: item.x, anchorY: item.y, start, last: start, height, destination: moveChoice?.id === item.id ? moveChoice.destination : currentDestination(item) }
            } else if (!id) gestureRef.current = { kind: 'pan', clientX: event.clientX, clientY: event.clientY }
          } else if (state.toolMode === 'remove') {
            const gesture: EditingGesture = { ...common, kind: 'remove', ids: new Set() }; gestureRef.current = gesture; updateGesture(hit, gesture)
          } else if (state.toolMode === 'brush') {
            const fixture = state.activeFixtureId === null ? null : fixtureMap.get(state.activeFixtureId)
            if (!fixture) return
            const interaction = getBrushInteraction(fixture)
            if (interaction === 'drag-paint-edge') {
              const gesture: EditingGesture = { ...common, kind: 'fence', edges: new Map(), singleId: crypto.randomUUID(), destination: { kind: 'ground' } }; gestureRef.current = gesture; updateGesture(hit, gesture)
            } else if (interaction === 'drag-paint') {
              const [w, d] = getEffectiveSize(getSpatialSpec(fixture.id).gridSize, state.previewRotation)
              const gesture: EditingGesture = { ...common, kind: 'paint', last: { x: Math.floor(hit.x / w) * w, y: Math.floor(hit.y / d) * d, id: null }, tiles: new Map(), destination: { kind: 'ground' } }; gestureRef.current = gesture; updateGesture(hit, gesture)
            }
          } else if (state.activeFixtureId !== null) {
            const gesture: EditingGesture = { ...common, kind: 'stamp', id: crypto.randomUUID() }; gestureRef.current = gesture; updateGesture(hit, gesture)
          }
        }}
        onPointerMove={(event) => {
          const renderer = rendererRef.current
          if (!renderer) return
          if (pointers.current.has(event.pointerId)) {
            const before = [...pointers.current.values()]; pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
            if (navigating.current) {
              const after = [...pointers.current.values()]
              if (before.length >= 2 && after.length >= 2) {
                const from = { x: (before[0].x + before[1].x) / 2, y: (before[0].y + before[1].y) / 2 }, to = { x: (after[0].x + after[1].x) / 2, y: (after[0].y + after[1].y) / 2 }
                const oldDistance = Math.hypot(before[0].x - before[1].x, before[0].y - before[1].y)
                renderer.pan(to.x - from.x, to.y - from.y)
                if (oldDistance > 0) renderer.zoomAt(Math.hypot(after[0].x - after[1].x, after[0].y - after[1].y) / oldDistance, to.x, to.y)
              }
              return
            }
          }
          const gesture = gestureRef.current
          if (gesture?.kind === 'pan') { renderer.pan(event.clientX - gesture.clientX, event.clientY - gesture.clientY); gesture.clientX = event.clientX; gesture.clientY = event.clientY; return }
          const hit = renderer.hit(event.clientX, event.clientY, gesture?.kind === 'move' ? gesture.height : gesture?.kind === 'paint' || gesture?.kind === 'fence' ? 0 : undefined)
          if (!hit) return
          if (gesture) updateGesture(hit, gesture)
          else if (pendingRef.current?.kind !== 'form' && useEditorStore.getState().toolMode === 'stamp' && activeId !== null) present(placePlan(sceneDocument(), hit, '__hover__', activeId, placementDestination), sceneDocument(), 'hover')
        }}
        onPointerUp={(event) => {
          if (navigating.current) { pointers.current.delete(event.pointerId); if (!pointers.current.size) navigating.current = false }
          else {
            const selection = pendingSelectionRef.current
            finish(); pointers.current.delete(event.pointerId)
            if (selection) { overlapCell.current = selection.hit; useEditorStore.getState().setSelectedItem(selection.id); setDetailsOpen(true) }
          }
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={(event) => { finish(true); pointers.current.delete(event.pointerId); if (!pointers.current.size) navigating.current = false }}
        onLostPointerCapture={(event) => { if (gestureRef.current || pendingSelectionRef.current) finish(true); pointers.current.delete(event.pointerId); if (!pointers.current.size) navigating.current = false }}
        onPointerLeave={() => { if (!gestureRef.current && pendingRef.current?.kind === 'hover') cancel() }}
      />
      {(selected || selectedEdge) && detailsOpen && !selectionDetailsHidden && <div className="spatial-details-stack">
        {selected && <SelectedPanel key={`${selected.id}:${selected.x}:${selected.y}:${selected.rotation}:${selected.supportId}`} item={selected} document={document} fixtures={fixtureMap} close={() => setDetailsOpen(false)} destination={moveDestination}
          setDestination={(destination) => { cancel(); setMoveChoice({ id: selected.id, destination }) }}
          previewMove={(x, y, destination) => { cancel(); const base = sceneDocument(); present(planCommand(base, { type: 'move', id: selected.id, x, y, ...destinationFields(destination, true) }), base, 'form') }}
          rotate={() => { cancel(); useEditorStore.getState().rotateItem(selected.id, 'cw') }} remove={removeSelected} select={select} />}
        {selectedEdge && <section className="spatial-selection" aria-label="选中围栏"><header><strong>{fixtureMap.get(selectedEdge.fixtureId)?.name ?? '围栏'}</strong><button aria-label="关闭物品详情" onClick={() => setDetailsOpen(false)}>×</button></header><p>地面 · {selectedEdge.orientation === 'h' ? '横向' : '纵向'}<br />连接规则暂定</p><button onClick={removeSelected}>删除围栏</button></section>}
        {overlaps.length > 1 && <section className="spatial-overlaps"><button aria-expanded={overlapsOpen} onClick={() => setOverlapsOpen(!overlapsOpen)}>同位置物品（{overlaps.length}）</button>{overlapsOpen && <div aria-label="重叠物品">{overlaps.map((item) => <button key={item.id} aria-pressed={item.id === selectedId} onClick={() => select(item.id)}>{fixtureMap.get(item.fixtureId)?.name ?? '物品'} · 离地 {(heights[item.id] ?? 0).toFixed(2)}{isClearSupportFixture(item.fixtureId) && !showSupports && ' · 已隐藏'}</button>)}</div>}</section>}
      </div>}
      {helpOpen && <section className="spatial-help" role="dialog" aria-label="操作帮助"><header><strong>操作帮助</strong><button aria-label="关闭帮助" onClick={() => setHelpOpen(false)}>×</button></header>
        <p>选择物品后拖动；放置模式点击空位，可连续放置。移动默认保留当前承托面；在详情中选择地面、其他承托物或自动选择。精确位置可预览后确认。</p>
        <p>画刷、围栏转角、擦除和拖动在松开时一起保存；无效操作全部拒绝。Esc、取消、换工具、第二根手指和失去焦点都会取消当前预览，不改变设计或撤销记录。</p>
        <p>手机单指编辑，双指平移和缩放。滚轮缩放；右键 / Alt 拖动平移。R 旋转，方向键微调，画布内 Tab 或“同位置物品”切换重叠物品，Ctrl / ⌘ Z 撤销。</p>
        <p>场地占地、承托格、叠放高度和 15 格高度上限按 7.1.1 数据校验。模型采用近似外观，尚未转换的物品显示示意模型。聚焦设计忽略系统物品；聚焦选中包含承托物品。</p>
        <small>100% 对应桌面 24 像素 / 格，手机 20 像素 / 格。</small>
      </section>}
    </div>
  </div>
}
function moveArgs(destination: Destination): [string | null | undefined, boolean] {
  return [destination.kind === 'support' ? destination.id : destination.kind === 'ground' ? null : undefined, destination.kind === 'auto']
}
