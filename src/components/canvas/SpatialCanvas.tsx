import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ChevronLeft, ChevronRight, HelpCircle, Info, Layers, Minus, Plus, RotateCcw, RotateCw, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react'
import type { Fixture, PlacedEdge, PlacedItem, SceneDocument } from '../../types/editor'
import { commitSceneDocument, useEditorStore } from '../../stores/editorStore'
import { deriveElevations, deriveGridBottomLevels, getPlacementRuleLabel, getSpatialSpec, listEligibleSupportOptions, registerSpatialFixtures, type EligibleSupportOption } from '../../spatial/scene'
import { spatialErrorMessage } from '../../spatial/sceneErrors'
import { activeLayerView, ALL_LAYERS, buildLayers, hiddenLayerIds, type LayerView } from '../../spatial/layers'
import { LayerPanel } from './LayerPanel'
import { destinationFields, overlappingItems, planCommand, planErase, planFence, planMoveWithRotation } from '../../spatial/interaction'
import type { Destination, PreviewPlan } from '../../spatial/interaction'
import { SpatialRenderer } from '../../spatial/renderer'
import type { GroundStyle, RendererCameraState, SpatialHit } from '../../spatial/renderer'
import { DEFAULT_CAMERA_AZIMUTH_DEGREES, normalizeCameraAzimuth } from '../../spatial/camera'
import { getFixtureAppearance, useModelAvailability, useModelLoadState } from '../../spatial/modelAvailability'
import { SPATIAL_ASSET_MODEL_KEYS } from '../../spatial/assetManifest'
import { isClearSupportFixture } from '../../spatial/daytimeMaterials'
import { retryFixtureModel } from '../../spatial/gameModels'
import { useKeyboard } from '../../hooks/useKeyboard'
import { ToolTooltip } from '../chrome/ToolTooltip'
import { DEFAULT_HOUSE_FIXTURE_ID, getBrushInteraction, getItemLayer, getSystemRole, getSystemRoleByFixtureId, getSystemStyleCandidates, getThumbnailUrl, type SystemRole } from '../../data/fixtures'
import { getGateStyleFixture } from '../../data/gateStyles'
import { getSpriteEntrySync } from '../../data/spriteManifest'
import { getEffectiveSize, isInBounds } from '../../utils/grid'
import { rasterizeLine } from '../../utils/rasterize'
import { dominantAxis, edgeKey, rasterizeEdgeLine } from '../../utils/edgeRasterize'
import {
  endCatalogDrag,
  setCatalogDragOverStage,
  subscribeCatalogDrag,
  type CatalogDragEvent,
} from '../../utils/catalogDrag'
import './spatial.css'

const CHROME_OVERLAY_SELECTOR = [
  '[data-catalog-floating]',
  '[data-bottom-dock]',
  '[data-top-rail]',
  '[data-view-dock]',
  '.spatial-details-stack',
  '.spatial-style-drawer',
  '.workspace-cost-panel',
  '.spatial-help',
].join(', ')

function isPointOverStage(stageEl: HTMLElement | null, clientX: number, clientY: number): boolean {
  if (!stageEl) return false
  const rect = stageEl.getBoundingClientRect()
  if (rect.width > 0 && rect.height > 0) {
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
      return false
    }
  }
  if (typeof document.elementsFromPoint === 'function') {
    const stack = document.elementsFromPoint(clientX, clientY)
    for (const el of stack) {
      if (el === stageEl || stageEl.contains(el)) return true
      if (el.closest(CHROME_OVERLAY_SELECTOR)) return false
    }
  }
  return true
}

export const GROUND_APPEARANCE_STORAGE_KEY = 'mysekai:ground-appearance:v1'

function loadGroundStyle(): GroundStyle {
  try { return window.localStorage.getItem(GROUND_APPEARANCE_STORAGE_KEY) === 'neutral' ? 'neutral' : 'grass' }
  catch { return 'grass' }
}
function saveGroundStyle(style: GroundStyle): boolean {
  try { window.localStorage.setItem(GROUND_APPEARANCE_STORAGE_KEY, style); return true }
  catch { return false }
}

function getThumbSrc(fixture: Fixture): string {
  const localThumb = getSpriteEntrySync(fixture.assetbundleName)?.thumbnails?.[0]
  return localThumb ? `${import.meta.env.BASE_URL}${localThumb}` : getThumbnailUrl(fixture.assetbundleName)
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
  return (
    <label className="spatial-destination">
      <span>{label}</span>
      <select aria-label={label} value={destinationValue(value)} disabled={disabled} onChange={(event) => onChange(JSON.parse(event.target.value) as Destination)}>
        <option value={destinationValue({ kind: 'auto' })}>自动选择承托面</option>
        <option value={destinationValue({ kind: 'ground' })}>地面</option>
        {supports.map(({ support }) => (
          <option key={support.id} value={destinationValue({ kind: 'support', id: support.id })}>
            {fixtures.get(support.fixtureId)?.name ?? '承托物'} · ({support.x}, {support.y})
          </option>
        ))}
        {value.kind === 'support' && !supports.some(({ support }) => support.id === value.id) && (
          <option value={destinationValue(value)}>当前承托物（此位置不可用）</option>
        )}
      </select>
    </label>
  )
}
const ROTATIONS: readonly PlacedItem['rotation'][] = [0, 90, 180, 270]

type EditingGesture = {
  base: SceneDocument; last: SpatialHit; fixtureId: number | null; rotation: PlacedItem['rotation']; destination: Destination; overwrite: boolean
} & (
  | { kind: 'move'; id: string; anchorX: number; anchorY: number; start: SpatialHit; height: number; rotationSteps: 0 | 1 | 2 | 3 }
  | { kind: 'stamp'; id: string }
  | { kind: 'paint'; tiles: Map<string, { x: number; y: number; id: string }> }
  | { kind: 'fence'; edges: Map<string, PlacedEdge>; singleId: string }
  | { kind: 'remove'; ids: Set<string> }
)
type OrbitDrag = { kind: 'orbit'; pointerId: number; startX: number; degrees: number }
type Gesture = EditingGesture | { kind: 'pan'; clientX: number; clientY: number } | OrbitDrag
type Pending = { plan: PreviewPlan; base: SceneDocument; kind: 'hover' | 'gesture' | 'form' }

function Appearance({ fixtureId }: { fixtureId: number }) {
  const appearance = getFixtureAppearance(fixtureId), status = useModelLoadState(fixtureId)
  if (!appearance.geometryAvailable && status === 'idle') return null
  if (status === 'idle') return null
  return (
    <div className="spatial-appearance">
      {status === 'loading' && <small role="status">模型加载中…</small>}
      {status === 'error' && (
        <div role="alert">
          模型加载失败，暂显示占位体。
          <button type="button" onClick={() => { void retryFixtureModel(fixtureId).catch(() => {}) }}>重试模型</button>
        </div>
      )}
    </div>
  )
}

function SystemStyleDrawer({ item, role, fixtures, close, onSelectStyle }: {
  item: PlacedItem
  role: SystemRole
  fixtures: Map<number, Fixture>
  close: () => void
  onSelectStyle: (fixtureId: number) => void
}) {
  const candidates = getSystemStyleCandidates(fixtures.values(), role).sort((left, right) => {
    const left3d = getFixtureAppearance(left.id).geometryAvailable ? 0 : 1
    const right3d = getFixtureAppearance(right.id).geometryAvailable ? 0 : 1
    if (left3d !== right3d) return left3d - right3d
    if (role === 'house') {
      if (left.id === DEFAULT_HOUSE_FIXTURE_ID && right.id !== DEFAULT_HOUSE_FIXTURE_ID) return -1
      if (right.id === DEFAULT_HOUSE_FIXTURE_ID && left.id !== DEFAULT_HOUSE_FIXTURE_ID) return 1
    }
    return left.id - right.id
  })
  const title = role === 'house' ? '更换住宅外观' : '更换ゲート外观'

  return (
    <section className="spatial-style-drawer" aria-label={title}>
      <header className="spatial-style-drawer-header">
        <div>
          <h3>{title}</h3>
          <p>点击即可切换 · 保留当前位置</p>
        </div>
        <button type="button" aria-label="收起款式抽屉" onClick={close}><X size={15} /></button>
      </header>
      <div className="spatial-style-grid">
        {candidates.map((candidate) => {
          const active = candidate.id === item.fixtureId
          const spec = getSpatialSpec(candidate.id)
          const has3d = getFixtureAppearance(candidate.id).geometryAvailable
          return (
            <button
              key={candidate.id}
              type="button"
              className={`spatial-style-card${active ? ' is-active' : ''}`}
              aria-pressed={active}
              onClick={() => onSelectStyle(candidate.id)}
            >
              <div className="spatial-style-thumb-wrap">
                <img src={getThumbSrc(candidate)} alt="" referrerPolicy="no-referrer" />
                <span className="spatial-style-size">{spec.gridSize.width}×{spec.gridSize.depth}</span>
                {has3d && <span className="spatial-style-3d">3D</span>}
              </div>
              <span className="spatial-style-name">{candidate.name}</span>
            </button>
          )
        })}
      </div>
      {candidates.length === 1 && (
        <p className="spatial-style-empty-note">当前数据仅包含 1 款ゲート外观，后续扩充后将自动显示在此处。</p>
      )}
    </section>
  )
}

function SelectedPanel({ item, document, fixtures, close, destination, setDestination, previewMove, rotate, remove, select, systemRole, styleDrawerOpen, onToggleStyleDrawer }: {
  item: PlacedItem; document: SceneDocument; fixtures: Map<number, Fixture>; close: () => void; destination: Destination;
  setDestination: (value: Destination) => void; previewMove: (x: number, y: number, destination: Destination) => void;
  rotate: (direction: 'cw' | 'ccw') => void; remove: () => void; select?: (id: string) => void;
  systemRole: SystemRole | null; styleDrawerOpen: boolean; onToggleStyleDrawer: () => void
}) {
  const [x, setX] = useState(String(item.x)), [y, setY] = useState(String(item.y))
  const fixture = getGateStyleFixture(item.fixtureId) ?? fixtures.get(item.fixtureId)
  const height = deriveElevations(document.placedItems)[item.id] ?? 0
  const gridBottom = deriveGridBottomLevels(document.placedItems)[item.id] ?? 0
  const spec = getSpatialSpec(item.fixtureId)
  const supports = supportOptions(document, item)
  const support = item.supportId ? document.placedItems[item.supportId] : null
  const showSupportPicker = !item.isSystem && (spec.canRestOnFixture || item.supportId != null || supports.length > 0)
  const typeLabel = systemRole === 'house'
    ? '住宅'
    : systemRole === 'gate'
      ? 'ゲート'
      : item.isSystem
        ? '系统物件'
        : spec.underlay
          ? '地面铺设'
          : spec.canSupport
            ? '可承托'
            : spec.canRestOnFixture
              ? '可叠放'
              : '普通家具'

  return (
    <section className="spatial-selection" aria-label="选中物品">
      <header>
        <div className="spatial-selection-badge-row">
          <span className="spatial-selection-badge">{typeLabel}</span>
          <span>物品详情</span>
        </div>
        <button type="button" aria-label="关闭物品详情" onClick={close}><X size={16} /></button>
      </header>

      <div className="spatial-selection-title">
        {fixture && <img src={getThumbSrc(fixture)} alt="游戏缩略图参考" referrerPolicy="no-referrer" />}
        <div>
          <strong>{fixture?.name ?? '未知物品'}</strong>
          <small className="spatial-selection-submeta">{spec.gridSize.width}×{spec.gridSize.depth} 格 · {item.rotation}°</small>
        </div>
      </div>

      <Appearance fixtureId={item.fixtureId} />

      <p className="spatial-selection-surface" data-testid="selection-height">
        {support ? `承托于：${fixtures.get(support.fixtureId)?.name ?? '承托物'}` : '放置在地面'}
        <span> · Y{gridBottom}–{gridBottom + spec.gridHeight - 1}{height > 0 ? `（离地 ${Number(height.toPrecision(4))}）` : ''}</span>
      </p>

      {support && select && (
        <button type="button" className="spatial-secondary-btn" onClick={() => select(support.id)}>选择承托物</button>
      )}

      <div className="spatial-selection-actions">
        <button type="button" onClick={() => rotate('ccw')}>
          <RotateCcw size={14} aria-hidden="true" />
          <span>左转</span>
        </button>
        <button type="button" onClick={() => rotate('cw')}>
          <RotateCw size={14} aria-hidden="true" />
          <span>右转</span>
        </button>
        <button type="button" className="is-danger" onClick={remove} disabled={item.isSystem}>
          <Trash2 size={14} aria-hidden="true" />
          <span>删除</span>
        </button>
      </div>

      {systemRole !== null ? (
        <div className="spatial-style-trigger-wrap">
          <button
            type="button"
            className="spatial-style-trigger"
            aria-expanded={styleDrawerOpen}
            onClick={onToggleStyleDrawer}
          >
            <span className="spatial-style-trigger-label">
              <Sparkles size={14} aria-hidden="true" />
              <span>{systemRole === 'house' ? '更换住宅外观款式' : '更换ゲート外观款式'}</span>
            </span>
            <span className="spatial-style-trigger-pill">{styleDrawerOpen ? '已展开' : '展开'}</span>
          </button>
          <small className="spatial-system-hint">住宅与ゲート不可删除，但可自由拖拽移动、旋转和更换外观。</small>
        </div>
      ) : (
        item.isSystem && <small className="spatial-system-hint">系统物品不可删除，但可移动与旋转。</small>
      )}

      {showSupportPicker && (
        <div className="spatial-support-box">
          <DestinationSelect label="移动目的地" value={destination} onChange={setDestination} supports={supports} fixtures={fixtures} />
          <div className="spatial-support-actions">
            <button
              type="button"
              disabled={destination.kind !== 'support'}
              onClick={() => {
                if (destination.kind !== 'support') return
                const target = supports.find(({ support: candidateSupport }) => candidateSupport.id === destination.id)
                if (target) { setX(String(target.x)); setY(String(target.y)); previewMove(target.x, target.y, destination) }
              }}
            >
              移到承托物上
            </button>
            <button
              type="button"
              disabled={destination.kind !== 'ground'}
              onClick={() => previewMove(Number(x), Number(y), destination)}
            >
              预览落地
            </button>
          </div>
        </div>
      )}

      <details>
        <summary>
          <span>精确位置</span>
          <span className="spatial-coord-summary">X {item.x} · Z {item.y}</span>
        </summary>
        <form onSubmit={(event) => { event.preventDefault(); previewMove(Number(x), Number(y), destination) }}>
          <label>X <input aria-label="物品 X" type="number" min="0" step="1" required value={x} onChange={(event) => setX(event.target.value)} /></label>
          <label>Z <input aria-label="物品 Z" type="number" min="0" step="1" required value={y} onChange={(event) => setY(event.target.value)} /></label>
          <button type="submit">预览移动</button>
        </form>
      </details>
    </section>
  )
}

export function SpatialCanvas({ fixtureMap, selectionDetailsHidden = false }: { fixtureMap: Map<number, Fixture>; selectionDetailsHidden?: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null), rendererRef = useRef<SpatialRenderer | null>(null), gestureRef = useRef<Gesture | null>(null)
  const pointers = useRef(new Map<number, { x: number; y: number }>()), navigating = useRef(false)
  const orbitPress = useRef<'keyboard' | number | null>(null)
  const pendingRef = useRef<Pending | null>(null), pendingSelectionRef = useRef<{ id: string | null; hit: SpatialHit } | null>(null), overlapCell = useRef<{ x: number; y: number } | null>(null)
  const lastHoverHitRef = useRef<SpatialHit | null>(null)
  const catalogDragBaseRef = useRef<SceneDocument | null>(null)
  const catalogDragHandlerRef = useRef<(event: CatalogDragEvent) => void>(() => {})
  const [pending, setPending] = useState<Pending | null>(null), [camera, setCamera] = useState<RendererCameraState | null>(null)
  const [showSupports, setShowSupports] = useState(true), [placementDestination, setPlacementDestination] = useState<Destination>({ kind: 'auto' })
  const [groundStyle, setGroundStyle] = useState<GroundStyle>(loadGroundStyle)
  const [moveChoice, setMoveChoice] = useState<{ id: string; destination: Destination } | null>(null)
  const [detailsOpen, setDetailsOpen] = useState(true), [styleDrawerOpen, setStyleDrawerOpen] = useState(true), [helpOpen, setHelpOpen] = useState(false), [overlapsOpen, setOverlapsOpen] = useState(false)
  const [viewMenuOpen, setViewMenuOpen] = useState(false)
  const [layersOpen, setLayersOpen] = useState(false)
  const [layerChoice, setLayerChoice] = useState<LayerView>(ALL_LAYERS)
  const [assetError, setAssetError] = useState<string | null>(null)
  const placedItems = useEditorStore((s) => s.placedItems), placedEdges = useEditorStore((s) => s.placedEdges)
  const layers = useMemo(() => buildLayers(placedItems, placedEdges), [placedItems, placedEdges])
  const layerView = useMemo(() => activeLayerView(layers, layerChoice), [layers, layerChoice])
  const hiddenIds = useMemo(() => hiddenLayerIds(layers, layerView), [layers, layerView])
  const visibleOverlaps = (scene: SceneDocument, x: number, y: number) =>
    overlappingItems(scene, x, y).filter((item) => !hiddenIds.has(item.id))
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
    gestureRef.current = null; pendingSelectionRef.current = null; pendingRef.current = null; lastHoverHitRef.current = null; setPending(null)
    rendererRef.current?.showScenePreview(null)
  }
  const commitPending = () => {
    const current = pendingRef.current
    cancel()
    if (!current || !sameScene(current.base, sceneDocument())) return
    if (current.plan.ok) commitSceneDocument(current.plan.document)
    else useEditorStore.setState({ sceneError: spatialErrorMessage(current.plan.issue ?? current.plan.error ?? 'Invalid operation') })
  }
  const select = (id: string) => { cancel(); useEditorStore.getState().setSelectedItem(id); setDetailsOpen(true); setStyleDrawerOpen(true) }
  const rotate = (direction: 'cw' | 'ccw') => {
    const gesture = gestureRef.current
    if (gesture?.kind === 'move') {
      gesture.rotationSteps = ((gesture.rotationSteps + (direction === 'cw' ? 1 : 3)) % 4) as 0 | 1 | 2 | 3
      updateGesture(gesture.last, gesture)
      return
    }
    if (gesture?.kind === 'stamp') {
      const index = ROTATIONS.indexOf(gesture.rotation)
      gesture.rotation = ROTATIONS[(index + (direction === 'cw' ? 1 : 3)) % ROTATIONS.length]
      updateGesture(gesture.last, gesture)
      return
    }
    const hoverHit = pendingRef.current?.kind === 'hover' ? lastHoverHitRef.current : null
    cancel()
    const state = useEditorStore.getState()
    if ((state.toolMode === 'stamp' || state.toolMode === 'brush') && state.activeFixtureId !== null) {
      state.rotatePreview(direction)
      const updated = useEditorStore.getState()
      if (hoverHit && updated.toolMode === 'stamp' && updated.activeFixtureId !== null) {
        const base = sceneDocument()
        lastHoverHitRef.current = hoverHit
        present(placePlan(base, hoverHit, '__hover__', updated.activeFixtureId, placementDestination, updated.previewRotation, updated.overwriteEnabled), base, 'hover')
      }
    } else if (state.selectedItemId) {
      const item = state.placedItems[state.selectedItemId]
      if (item) state.rotateItem(state.selectedItemId, direction)
    }
  }
  const removeSelected = () => {
    cancel(); const state = useEditorStore.getState(), id = state.selectedItemId
    if (id) { if (state.placedEdges[id]) state.removeEdge(id); else state.removeItem(id) }
  }
  const orbit = (angleOrDirection: number | 'left' | 'right', source?: 'keyboard' | number) => {
    if (camera?.view !== 'angled' || navigating.current || gestureRef.current || pendingSelectionRef.current) return
    if (pendingRef.current?.kind === 'hover') cancel()
    orbitPress.current = source ?? null
    if (typeof angleOrDirection === 'number') return rendererRef.current?.setAzimuth(normalizeCameraAzimuth(angleOrDirection))
    const delta = angleOrDirection === 'left' ? -15 : 15
    if (source === undefined) rendererRef.current?.stepAzimuth(delta)
    else rendererRef.current?.stepAzimuth(delta, true)
  }
  const interruptOrbit = () => {
    orbitPress.current = null
    rendererRef.current?.stopOrbit()
  }
  const releaseOrbit = (source: 'keyboard' | number, cancelled = false) => {
    if (orbitPress.current !== source) return
    if (cancelled) return interruptOrbit()
    orbitPress.current = null
    rendererRef.current?.releaseOrbit()
  }
  const orbitButtonProps = (direction: 'left' | 'right') => ({
    onPointerDown: (event: ReactPointerEvent) => {
      if (event.button !== 0 || event.isPrimary === false) return
      event.currentTarget.setPointerCapture(event.pointerId)
      orbit(direction, event.pointerId)
    },
    onPointerUp: (event: ReactPointerEvent) => releaseOrbit(event.pointerId),
    onPointerCancel: (event: ReactPointerEvent) => releaseOrbit(event.pointerId, true),
    onLostPointerCapture: (event: ReactPointerEvent) => releaseOrbit(event.pointerId, true),
    // 指针已在按下时启动。键盘和辅助技术的点击仍单步旋转。
    onClick: (event: React.MouseEvent) => { if (event.detail === 0) orbit(direction) },
  })
  const startOrbit = (event: ReactPointerEvent) => {
    if (event.button !== 0 || camera?.view !== 'angled' || navigating.current || gestureRef.current) return
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.setPointerCapture(event.pointerId)
    gestureRef.current = { kind: 'orbit', pointerId: event.pointerId, startX: event.clientX, degrees: camera.azimuthDegrees }
  }
  const dragOrbit = (event: ReactPointerEvent) => {
    const drag = gestureRef.current
    if (drag?.kind !== 'orbit' || drag.pointerId !== event.pointerId) return
    rendererRef.current?.setAzimuth(normalizeCameraAzimuth(drag.degrees + (event.clientX - drag.startX) / 2))
  }
  const endOrbit = (event: ReactPointerEvent) => {
    const drag = gestureRef.current
    if (drag?.kind === 'orbit' && drag.pointerId === event.pointerId) gestureRef.current = null
  }
  useKeyboard({ containerRef: hostRef, fixtureMap, onCancel: cancel, onRotate: rotate, onDelete: removeSelected,
    onOrbit: camera?.view === 'angled' ? (direction) => orbit(direction, 'keyboard') : undefined,
    onOrbitEnd: (cancelled) => releaseOrbit('keyboard', cancelled),
    onPan: (dx, dy) => {
      if (navigating.current || gestureRef.current || pendingSelectionRef.current) return
      if (pendingRef.current?.kind === 'hover') cancel()
      rendererRef.current?.pan(dx, dy)
    },
    onNudge: (id, x, y) => { cancel(); useEditorStore.getState().moveItem(id, x, y, ...moveArgs(moveDestination)) },
    onCycleSelection: () => {
      const state = useEditorStore.getState(), item = state.selectedItemId ? state.placedItems[state.selectedItemId] : null
      const cell = overlapCell.current, document = sceneDocument()
      let overlaps = cell ? visibleOverlaps(document, cell.x, cell.y) : []
      if (item && !overlaps.some((candidate) => candidate.id === item.id)) overlaps = visibleOverlaps(document, item.x, item.y)
      const next = overlaps[(overlaps.findIndex((candidate) => candidate.id === state.selectedItemId) + 1) % overlaps.length]
      if (next) select(next.id)
    },
  })
  useEffect(() => { if (fixtureMap.size > 0) registerSpatialFixtures(fixtureMap) }, [fixtureMap])
  useEffect(() => {
    if (!hostRef.current) return
    try { rendererRef.current = new SpatialRenderer(hostRef.current, setAssetError, setCamera) }
    catch { hostRef.current.textContent = '无法创建 3D 画布。请启用 WebGL 后刷新；已保存的设计仍然保留。' }
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.placedItems !== previous.placedItems || state.placedEdges !== previous.placedEdges || state.gridSize !== previous.gridSize || state.areaLevel !== previous.areaLevel || state.activeFixtureId !== previous.activeFixtureId || state.toolMode !== previous.toolMode || state.previewRotation !== previous.previewRotation || state.overwriteEnabled !== previous.overwriteEnabled || state.selectedItemId !== previous.selectedItemId) {
        gestureRef.current = null; pendingSelectionRef.current = null; pendingRef.current = null; setPending(null); rendererRef.current?.showScenePreview(null)
      }
    })
    const blur = () => {
      if (orbitPress.current !== null) interruptOrbit()
      endCatalogDrag(false)
      gestureRef.current = null; pendingSelectionRef.current = null; pendingRef.current = null; setPending(null); rendererRef.current?.showScenePreview(null); pointers.current.clear(); navigating.current = false
    }
    window.addEventListener('blur', blur)
    const unsubscribeDrag = subscribeCatalogDrag((event) => catalogDragHandlerRef.current(event))
    return () => { unsubscribe(); unsubscribeDrag(); window.removeEventListener('blur', blur); rendererRef.current?.dispose(); rendererRef.current = null }
  }, [])
  useEffect(() => { rendererRef.current?.sync({ placedItems, placedEdges, gridSize, areaLevel }, fixtureMap, selectedId) }, [placedItems, placedEdges, gridSize, areaLevel, fixtureMap, selectedId, retries])
  useEffect(() => { rendererRef.current?.setHiddenIds(hiddenIds) }, [hiddenIds])
  useEffect(() => {
    if (selectedId && hiddenIds.has(selectedId)) useEditorStore.getState().setSelectedItem(null)
  }, [hiddenIds, selectedId])
  useEffect(() => {
    if (!import.meta.env.DEV || import.meta.env.MODE !== 'planner') return
    const renderer = rendererRef.current
    if (!renderer) return
    let disconnect: (() => void) | undefined
    void import('../../agent/browser').then(({ connectPlannerCamera }) => {
      if (renderer === rendererRef.current) disconnect = connectPlannerCamera(renderer)
    })
    return () => disconnect?.()
  }, [])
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

  catalogDragHandlerRef.current = (event: CatalogDragEvent) => {
    if (event.type === 'stage') return
    if (event.type === 'end') {
      const shouldCommit = Boolean(event.commit && event.state.overStage && pendingRef.current)
      if (shouldCommit) commitPending()
      else cancel()
      catalogDragBaseRef.current = null
      return
    }
    if (event.type === 'start') {
      interruptOrbit()
      cancel()
      catalogDragBaseRef.current = sceneDocument()
    }
    const base = catalogDragBaseRef.current
    const renderer = rendererRef.current
    if (!base || !renderer) return

    const overStage = isPointOverStage(hostRef.current, event.state.clientX, event.state.clientY)
    setCatalogDragOverStage(overStage)
    if (!overStage) {
      cancel()
      return
    }

    const { fixture, instanceId, rotation, clientX, clientY } = event.state
    const interaction = getBrushInteraction(fixture)
    const isBrush = interaction !== null
    const hit = renderer.hit(clientX, clientY, isBrush ? 0 : undefined)
    if (!hit) {
      cancel()
      return
    }

    const overwrite = useEditorStore.getState().overwriteEnabled
    let plan: PreviewPlan
    if (interaction === 'drag-paint-edge') {
      const orientation = rotation === 90 || rotation === 270 ? 'v' : 'h'
      plan = planFence(base, [{ id: instanceId, fixtureId: fixture.id, x: hit.x, y: hit.y, orientation }], overwrite)
    } else if (interaction === 'drag-paint') {
      const [w, d] = getEffectiveSize(getSpatialSpec(fixture.id).gridSize, rotation)
      const snappedHit = { x: Math.floor(hit.x / w) * w, y: Math.floor(hit.y / d) * d }
      plan = placePlan(base, snappedHit, instanceId, fixture.id, { kind: 'ground' }, rotation, overwrite)
    } else {
      plan = placePlan(base, hit, instanceId, fixture.id, placementDestination, rotation, overwrite)
    }
    present(plan, base, 'gesture')
  }
  function updateGesture(hit: SpatialHit, gesture: EditingGesture): void {
    let plan: PreviewPlan
    if (gesture.kind === 'move') {
      plan = planMoveWithRotation(
        gesture.base,
        { type: 'move', id: gesture.id, x: gesture.anchorX + hit.x - gesture.start.x, y: gesture.anchorY + hit.y - gesture.start.y, ...destinationFields(gesture.destination, true) },
        gesture.rotationSteps,
      )
    } else if (gesture.kind === 'stamp') {
      if (gesture.fixtureId === null) return
      plan = placePlan(gesture.base, hit, gesture.id, gesture.fixtureId, gesture.destination, gesture.rotation, gesture.overwrite)
    } else if (gesture.kind === 'paint') {
      if (gesture.fixtureId === null) return
      const [w, d] = getEffectiveSize(getSpatialSpec(gesture.fixtureId).gridSize, gesture.rotation)
      const next = { x: Math.floor(hit.x / w) * w, y: Math.floor(hit.y / d) * d }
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
  const finish = (abandon = false) => {
    const gesture = gestureRef.current
    if (abandon || gesture?.kind === 'pan' || gesture?.kind === 'orbit') cancel()
    else if (gesture) commitPending()
  }
  const stopTool = () => { cancel(); const state = useEditorStore.getState(); state.setActiveFixture(null); state.setToolMode('select') }
  const remembered = overlapCell.current
  const selectedSize = selected ? getEffectiveSize(getSpatialSpec(selected.fixtureId).gridSize, selected.rotation) : null
  const rememberedCoversSelection = selected && remembered && selectedSize && remembered.x >= selected.x && remembered.x < selected.x + selectedSize[0] && remembered.y >= selected.y && remembered.y < selected.y + selectedSize[1]
  const overlapPoint = selected && !rememberedCoversSelection ? selected : remembered ?? selected
  const overlaps = overlapPoint ? visibleOverlaps(document, overlapPoint.x, overlapPoint.y) : []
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
  const activeFixture = activeId === null ? null : fixtureMap.get(activeId) ?? null
  const angle = Math.round(camera?.azimuthDegrees ?? 0) % 360
  const selectedSystemRole = selected ? getSystemRole(fixtureMap.get(selected.fixtureId)) ?? getSystemRoleByFixtureId(selected.fixtureId) : null
  const candidate: PlacedItem | null = activeId === null ? null : { id: '__placement__', fixtureId: activeId, x: 0, y: 0, rotation: previewRotation, layer: 'furniture', isSystem: false }

  return (
    <div className="spatial-editor">
      <div
        className="spatial-stage"
        ref={hostRef}
        aria-label="规划画布"
        data-pixels-per-cell={camera?.pixelsPerCell}
        data-camera-target={camera?.target.join(',')}
        data-camera-azimuth={camera?.azimuthDegrees?.toFixed(2)}
        data-view={camera?.view}
        data-tool={toolMode}
        onContextMenu={(event) => event.preventDefault()}
        onWheel={(event) => rendererRef.current?.zoomAt(event.deltaY > 0 ? 1 / 1.1 : 1.1, event.clientX, event.clientY)}
        onPointerDown={(event) => {
          const renderer = rendererRef.current
          if (!renderer) return
          interruptOrbit()
          event.currentTarget.focus(); event.currentTarget.setPointerCapture(event.pointerId)
          if (event.pointerType === 'touch') {
            pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
            if (pointers.current.size > 1) { cancel(); navigating.current = true; return }
            if (navigating.current) return
          }
          cancel()
          if (event.button === 0 && !event.altKey && camera?.view === 'angled' && event.shiftKey) return startOrbit(event)
          const state = useEditorStore.getState()
          if (state.toolMode === 'pan' || event.button === 1 || event.button === 2 || event.altKey) {
            gestureRef.current = { kind: 'pan', clientX: event.clientX, clientY: event.clientY }
            return
          }
          const hit = renderer.hit(event.clientX, event.clientY, state.toolMode === 'brush' ? 0 : undefined)
          if (!hit) return
          if (event.pointerType === 'touch' && camera?.view === 'angled' && state.toolMode === 'select' && !hit.id &&
            !isInBounds(hit.x, hit.y, 1, 1, gridSize.width, gridSize.depth)) return startOrbit(event)
          const base = sceneDocument(), common = { base, last: hit, fixtureId: state.activeFixtureId, rotation: state.previewRotation, destination: placementDestination, overwrite: state.overwriteEnabled }
          if (state.toolMode === 'select') {
            const id = hit.id ?? visibleOverlaps(base, hit.x, hit.y)[0]?.id ?? null
            pendingSelectionRef.current = { id, hit }
            const item = id ? state.placedItems[id] : null
            if (item) {
              const height = heights[item.id] ?? 0, start = renderer.hit(event.clientX, event.clientY, height) ?? hit
              gestureRef.current = { ...common, kind: 'move', id: item.id, anchorX: item.x, anchorY: item.y, start, last: start, height, rotationSteps: 0, destination: moveChoice?.id === item.id ? moveChoice.destination : currentDestination(item) }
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
          if (gesture?.kind === 'orbit') return dragOrbit(event)
          if (gesture?.kind === 'pan') { renderer.pan(event.clientX - gesture.clientX, event.clientY - gesture.clientY); gesture.clientX = event.clientX; gesture.clientY = event.clientY; return }
          if (toolMode === 'pan') return
          const hit = renderer.hit(event.clientX, event.clientY, gesture?.kind === 'move' ? gesture.height : gesture?.kind === 'paint' || gesture?.kind === 'fence' ? 0 : undefined)
          if (!hit) return
          if (gesture) updateGesture(hit, gesture)
          else if (pendingRef.current?.kind !== 'form' && useEditorStore.getState().toolMode === 'stamp' && activeId !== null) {
            lastHoverHitRef.current = hit
            present(placePlan(sceneDocument(), hit, '__hover__', activeId, placementDestination), sceneDocument(), 'hover')
          }
        }}
        onPointerUp={(event) => {
          if (navigating.current) { pointers.current.delete(event.pointerId); if (!pointers.current.size) navigating.current = false }
          else {
            const selection = pendingSelectionRef.current
            finish(); pointers.current.delete(event.pointerId)
            if (selection) {
              const changed = selection.id !== useEditorStore.getState().selectedItemId
              overlapCell.current = selection.hit
              useEditorStore.getState().setSelectedItem(selection.id)
              if (selection.id) setLayersOpen(false)
              setDetailsOpen(true)
              if (changed) setStyleDrawerOpen(true)
            }
          }
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={(event) => { finish(true); pointers.current.delete(event.pointerId); if (!pointers.current.size) navigating.current = false }}
        onLostPointerCapture={(event) => { if (gestureRef.current || pendingSelectionRef.current) finish(true); pointers.current.delete(event.pointerId); if (!pointers.current.size) navigating.current = false }}
        onPointerLeave={() => { if (!gestureRef.current && pendingRef.current?.kind === 'hover') cancel() }}
      />

      {(toolMode === 'stamp' || toolMode === 'brush') && activeId !== null && (
        <div className="spatial-placement-info" aria-label="正在放置">
          {activeFixture && <img className="spatial-placement-thumb" src={getThumbSrc(activeFixture)} alt="" referrerPolicy="no-referrer" />}
          <span className="spatial-placement-text">
            <strong>{activeFixture?.name ?? '物品'}</strong>
            <small>{getPlacementRuleLabel(activeId)} · {previewRotation}°</small>
          </span>
          {candidate && (
            <DestinationSelect
              label="放置目的地"
              value={toolMode === 'brush' ? { kind: 'ground' } : placementDestination}
              onChange={(value) => { cancel(); setPlacementDestination(value) }}
              supports={supportOptions(document, candidate)}
              fixtures={fixtureMap}
              disabled={toolMode === 'brush'}
            />
          )}
          <button type="button" className="spatial-btn-primary" onClick={stopTool}>完成放置</button>
          <button type="button" onClick={stopTool}>取消</button>
        </div>
      )}

      {(error || (assetError && failedModels)) && (
        <div className="spatial-error" role="alert">
          <span>{error ?? '模型加载失败，暂显示占位体。请在目录或物品详情中重试。'}</span>
          <button type="button" aria-label="关闭提示" onClick={() => { useEditorStore.setState({ sceneError: null }); setAssetError(null) }}>×</button>
        </div>
      )}

      {pending && (
        <div className={`spatial-preview-info${!pending.plan.ok ? ' is-error' : ''}`} role="status" aria-label="操作预览">
          <span>
            {previewItem
              ? `${pending.kind === 'form' ? '移动预览' : '预览'}：${previewSupport ? fixtureMap.get(previewSupport.fixtureId)?.name ?? '承托物' : '地面'} · 网格 Y${previewGridBottom} · 离地 ${Number(previewHeight.toPrecision(4))}`
              : `预览：${pending.plan.affectedIds.length} 个物品 / 围栏`}
            {previewItem && (pending.kind === 'hover' ? placementDestination : gestureRef.current && 'destination' in gestureRef.current ? gestureRef.current.destination : moveDestination).kind === 'auto' && ' · 自动'}
            {pending.plan.affectedIds.length > 1 && ` · 共 ${pending.plan.affectedIds.length} 项`}
            {!pending.plan.ok && <strong> · {spatialErrorMessage(pending.plan.issue ?? pending.plan.error ?? '')} 此次操作不会保存。</strong>}
          </span>
          {pending.kind === 'form' && (
            <>
              <button type="button" className="spatial-btn-primary" disabled={!pending.plan.ok} onClick={commitPending}>确认移动</button>
              <button type="button" onClick={cancel}>取消移动</button>
            </>
          )}
        </div>
      )}

      {(selected || selectedEdge) && detailsOpen && !selectionDetailsHidden && !layersOpen && (
        <div className="spatial-inspector-dock">
          {selected && selectedSystemRole !== null && styleDrawerOpen && (
            <SystemStyleDrawer
              item={selected}
              role={selectedSystemRole}
              fixtures={fixtureMap}
              close={() => setStyleDrawerOpen(false)}
              onSelectStyle={(fixtureId) => {
                cancel()
                useEditorStore.getState().swapItemFixture(selected.id, fixtureId)
              }}
            />
          )}
          <div className="spatial-details-stack">
            {selected && (
              <SelectedPanel
                key={`${selected.id}:${selected.x}:${selected.y}:${selected.rotation}:${selected.supportId}`}
                item={selected}
                document={document}
                fixtures={fixtureMap}
                close={() => setDetailsOpen(false)}
                destination={moveDestination}
                setDestination={(destination) => { cancel(); setMoveChoice({ id: selected.id, destination }) }}
                previewMove={(x, y, destination) => { cancel(); const base = sceneDocument(); present(planCommand(base, { type: 'move', id: selected.id, x, y, ...destinationFields(destination, true) }), base, 'form') }}
                rotate={(direction) => { cancel(); useEditorStore.getState().rotateItem(selected.id, direction) }}
                remove={removeSelected}
                select={selected.supportId && hiddenIds.has(selected.supportId) ? undefined : select}
                systemRole={selectedSystemRole}
                styleDrawerOpen={styleDrawerOpen}
                onToggleStyleDrawer={() => setStyleDrawerOpen((open) => !open)}
              />
            )}
            {selectedEdge && (
              <section className="spatial-selection" aria-label="选中围栏">
                <header>
                  <div className="spatial-selection-badge-row">
                    <span className="spatial-selection-badge">围栏</span>
                    <strong>{fixtureMap.get(selectedEdge.fixtureId)?.name ?? '围栏'}</strong>
                  </div>
                  <button type="button" aria-label="关闭物品详情" onClick={() => setDetailsOpen(false)}><X size={16} /></button>
                </header>
                <p className="spatial-selection-surface">地面边缘 · {selectedEdge.orientation === 'h' ? '横向' : '纵向'}</p>
                <div className="spatial-selection-actions">
                  <button type="button" className="is-danger" onClick={removeSelected}>
                    <Trash2 size={14} aria-hidden="true" />
                    <span>删除围栏</span>
                  </button>
                </div>
              </section>
            )}
            {overlaps.length > 1 && (
              <section className="spatial-overlaps">
                <button type="button" aria-expanded={overlapsOpen} onClick={() => setOverlapsOpen(!overlapsOpen)}>
                  同位置物品（{overlaps.length}）
                </button>
                {overlapsOpen && (
                  <div aria-label="重叠物品">
                    {overlaps.map((item) => (
                      <button key={item.id} type="button" aria-pressed={item.id === selectedId} onClick={() => select(item.id)}>
                        {fixtureMap.get(item.fixtureId)?.name ?? '物品'} · 离地 {(heights[item.id] ?? 0).toFixed(2)}
                        {isClearSupportFixture(item.fixtureId) && !showSupports && ' · 已隐藏'}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      )}

      {/* Bottom-Right Floating View & Camera Dock */}
      <div className="spatial-view-dock" data-view-dock aria-label="视图控制">
        {layersOpen && (
          <LayerPanel
            layers={layers} view={layerView} fixtures={fixtureMap} thumbnail={getThumbSrc}
            onChange={(view) => { cancel(); setLayerChoice(view) }}
            close={() => setLayersOpen(false)}
          />
        )}
        {viewMenuOpen && (
          <div className="spatial-view-popover" role="region" aria-label="视图与镜头设置">
            <label className="spatial-ground-appearance">
              <span>地面外观</span>
              <select
                aria-label="地面外观"
                value={groundStyle}
                onChange={(event) => {
                  const style = event.target.value as GroundStyle
                  setGroundStyle(style)
                  saveGroundStyle(style)
                }}
              >
                <option value="grass">晴天草地</option>
                <option value="neutral">简洁</option>
              </select>
            </label>

            <label className="spatial-support-toggle">
              <input type="checkbox" checked={showSupports} onChange={(event) => setShowSupports(event.target.checked)} />
              <span>透明块</span>
            </label>

            {camera?.view === 'angled' && (
              <div className="spatial-orbit-controls">
                <div className="spatial-orbit-heading">
                  <label htmlFor="spatial-camera-azimuth">水平视角</label>
                  <output htmlFor="spatial-camera-azimuth">
                    {angle}°
                  </output>
                </div>
                <input
                  id="spatial-camera-azimuth"
                  type="range"
                  min="0"
                  max="359"
                  step="1"
                  aria-label="水平视角"
                  value={angle}
                  onChange={(event) => rendererRef.current?.setAzimuth(Number(event.target.value))}
                />
                <div className="spatial-orbit-presets">
                  <button
                    type="button"
                    aria-pressed={camera.azimuthDegrees < 0.5 || camera.azimuthDegrees > 359.5}
                    onClick={() => rendererRef.current?.setAzimuth(0)}
                  >正面</button>
                  <button
                    type="button"
                    aria-pressed={Math.abs(camera.azimuthDegrees - DEFAULT_CAMERA_AZIMUTH_DEGREES) < 0.5}
                    onClick={() => rendererRef.current?.setAzimuth(DEFAULT_CAMERA_AZIMUTH_DEGREES)}
                  >恢复默认</button>
                </div>
              </div>
            )}

            <div className="spatial-frame-controls">
              <button type="button" disabled={!selected && !selectedEdge} title={!selected && !selectedEdge ? '先选择一个物品或围栏' : '包含承托在其上的物品'} onClick={() => rendererRef.current?.frame('selection')}>聚焦选中</button>
              <button type="button" disabled={!Object.values(placedItems).some((item) => !item.isSystem) && !Object.keys(placedEdges).length} onClick={() => rendererRef.current?.frame('design')}>聚焦设计</button>
              <button type="button" onClick={() => rendererRef.current?.frame('board')}>全场</button>
            </div>
          </div>
        )}

        <div className="spatial-dock-pill">
          <button type="button" aria-pressed={camera?.view === 'top'} onClick={() => rendererRef.current?.setView('top')}>俯视</button>
          <button type="button" aria-pressed={camera?.view === 'angled'} onClick={() => rendererRef.current?.setView('angled')}>斜视</button>
        </div>

        {camera?.view === 'angled' && (
          <div className="spatial-dock-pill spatial-orbit-dock" role="group" aria-label="旋转镜头">
            <ToolTooltip label="向左环绕 15°" shortcut="Q">
              <button type="button" className="spatial-dock-icon" aria-label="向左环绕" aria-keyshortcuts="Q" {...orbitButtonProps('left')}>
                <ChevronLeft size={16} strokeWidth={2.4} />
              </button>
            </ToolTooltip>
            <span
              className="spatial-orbit-dial"
              role="slider"
              tabIndex={0}
              aria-label="环绕视角"
              aria-valuemin={0}
              aria-valuemax={359}
              aria-valuenow={angle}
              aria-valuetext={`${angle}°`}
              title="左右拖动旋转镜头 · 双击回到正面"
              onPointerDown={(event) => { interruptOrbit(); startOrbit(event) }}
              onPointerMove={dragOrbit}
              onPointerUp={endOrbit}
              onPointerCancel={endOrbit}
              onLostPointerCapture={endOrbit}
              onDoubleClick={() => orbit(0)}
              onKeyDown={(event) => {
                const key = event.key
                if (key === 'ArrowRight' || key === 'ArrowUp') orbit(angle + 1)
                else if (key === 'ArrowLeft' || key === 'ArrowDown') orbit(angle - 1)
                else if (key === 'Home') orbit(0)
                else if (key === 'End') orbit(359)
                else return
                event.preventDefault()
                event.stopPropagation()
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="10.75" fill="#fff" stroke="#9fcde7" strokeWidth="1.5" />
                <path d="M12 2v1.5M22 12h-1.5M12 22v-1.5M2 12h1.5" stroke="#76a6c5" strokeWidth="1.5" strokeLinecap="round" />
                <g transform={`rotate(${camera.azimuthDegrees} 12 12)`}>
                  <path d="M12 3.5 15.25 12h-6.5Z" fill="#128ed5" />
                  <path d="M12 20.5 8.75 12h6.5Z" fill="#9bbed6" />
                  <circle cx="12" cy="12" r="1.4" fill="#fff" />
                </g>
              </svg>
              <span>{angle}°</span>
            </span>
            <ToolTooltip label="向右环绕 15°" shortcut="E">
              <button type="button" className="spatial-dock-icon" aria-label="向右环绕" aria-keyshortcuts="E" {...orbitButtonProps('right')}>
                <ChevronRight size={16} strokeWidth={2.4} />
              </button>
            </ToolTooltip>
          </div>
        )}

        <div className="spatial-dock-pill">
          <button type="button" className="spatial-dock-icon" aria-label="缩小" onClick={() => rendererRef.current?.zoomAt(1 / 1.2)}>
            <Minus size={15} />
          </button>
          <span className="spatial-zoom" aria-label="缩放比例">{Math.round(camera?.zoomPercent ?? 100)}%</span>
          <button type="button" className="spatial-dock-icon" aria-label="放大" onClick={() => rendererRef.current?.zoomAt(1.2)}>
            <Plus size={15} />
          </button>
          <span className="spatial-dock-divider" aria-hidden="true" />
          <button
            type="button"
            className="spatial-layer-button"
            aria-label="图层"
            aria-expanded={layersOpen}
            aria-pressed={layersOpen || hiddenIds.size > 0}
            title={hiddenIds.size ? `图层 · 已隐藏 ${hiddenIds.size} 件` : '图层与逐层搭建'}
            onClick={() => { setViewMenuOpen(false); setHelpOpen(false); setLayersOpen(!layersOpen) }}
          >
            <Layers size={16} /><span>图层</span>
          </button>
          <button
            type="button"
            className="spatial-dock-icon"
            aria-label="视图设置"
            aria-expanded={viewMenuOpen}
            aria-pressed={viewMenuOpen}
            title="水平视角、地面外观、透明块与聚焦"
            onClick={() => { setLayersOpen(false); setHelpOpen(false); setViewMenuOpen((open) => !open) }}
          >
            <SlidersHorizontal size={15} />
          </button>
          {(selected || selectedEdge) && (
            <button
              type="button"
              className="spatial-dock-icon"
              aria-label="详情"
              aria-pressed={detailsOpen && !layersOpen}
              title="切换选中详情"
              onClick={() => { setLayersOpen(false); setDetailsOpen(layersOpen || !detailsOpen) }}
            >
              <Info size={15} />
            </button>
          )}
          <button
            type="button"
            className="spatial-dock-icon"
            aria-label="帮助"
            aria-expanded={helpOpen}
            aria-pressed={helpOpen}
            title="操作帮助"
            onClick={() => { setLayersOpen(false); setViewMenuOpen(false); setHelpOpen(!helpOpen) }}
          >
            <HelpCircle size={15} />
          </button>
        </div>
      </div>

      {helpOpen && (
        <section className="spatial-help" role="dialog" aria-label="操作帮助">
          <header>
            <strong>操作帮助</strong>
            <button type="button" aria-label="关闭帮助" onClick={() => setHelpOpen(false)}><X size={16} /></button>
          </header>
          <p>选择物品后拖动；放置模式点击空位，可连续放置。悬停左侧目录家具并按 1–9 可快速分配到下方快捷栏。</p>
          <p>画刷、围栏转角、擦除和拖动在松开时一起保存；无效操作全部拒绝。Esc、取消、换工具、第二根手指和失去焦点都会取消当前预览，不改变设计或撤销记录。</p>
          <p>按住 W / A / S / D 平移镜头。按 H 切换到手形工具，在家具上拖动也只平移画布。按 V 或 Esc 返回选择模式。</p>
          <p>选择模式下，鼠标左键拖动空地或蓝色背景可平移画面，拖动物品可移动物品。</p>
          <p>斜视下，轻按 Q / E 或点击角度两侧的按钮可向左 / 右旋转 15°。按住可连续旋转，松开即停。</p>
          <p>按住 Shift 拖动鼠标左键或横拖角度也可旋转镜头。双击角度回到正面。触屏上，选择模式下可单指横拖蓝色背景旋转镜头。</p>
          <p>在“视图设置”中选择“全场”，旋转时可保持整个场地可见。</p>
          <p>手机单指编辑，双指平移和缩放。滚轮缩放，右键 / Alt 拖动平移。R 旋转，方向键微调，画布内 Tab 或“同位置物品”切换重叠物品，Ctrl / ⌘ Z 撤销。</p>
          <p>场地占地、承托格、叠放高度和 15 格高度上限按 7.1.1 数据校验。聚焦设计忽略系统物品；聚焦选中包含承托物品。</p>
          <small>100% 对应桌面 24 像素 / 格，手机 20 像素 / 格。</small>
        </section>
      )}
    </div>
  )
}
function moveArgs(destination: Destination): [string | null | undefined, boolean] {
  return [destination.kind === 'support' ? destination.id : destination.kind === 'ground' ? null : undefined, destination.kind === 'auto']
}
