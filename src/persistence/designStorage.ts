import type { PersistStorage, StorageValue } from 'zustand/middleware'
import { getGridSize } from '../data/areaLevels'
import { validateSpatialScene } from '../spatial/scene'
import { spatialErrorMessage } from '../spatial/sceneErrors'
import type { AreaLevel, PlacedEdge, PlacedItem, SceneDocument } from '../types/editor'
import { DESIGN_STORAGE_KEY } from './storageKey'
import {
  markSaveFailed,
  markSaveReady,
  markSaveRecovery,
  markSaveSucceeded,
  markSaveUnchanged,
  useSaveStatus,
} from './saveStatus'

export const DESIGN_STORAGE_VERSION = 5
const BACKUP_KEY_PREFIX = `${DESIGN_STORAGE_KEY}:backup:`

const PERSISTED_FIELDS = [
  'placedItems',
  'placedEdges',
  'areaLevel',
  'gridSize',
  'isEditorReady',
  'inventory',
  'catalogCollapsed',
  'catalogTop',
  'costPanelOpen',
  'floatbarX',
  'activeCategory',
] as const

type PersistedField = (typeof PERSISTED_FIELDS)[number]
export type PersistedEditorState = Pick<Record<PersistedField, unknown>, PersistedField>

interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

type ValidationResult =
  | { valid: true; state: PersistedEditorState; warning?: string }
  | { valid: false; reason: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function validatePersistedEditorState(value: unknown): ValidationResult {
  if (!isRecord(value)) return { valid: false, reason: '保存数据不是有效对象。请下载原件后恢复。' }
  for (const field of PERSISTED_FIELDS) {
    if (!Object.hasOwn(value, field)) {
      return { valid: false, reason: `保存数据缺少必要字段“${field}”。请下载原件后恢复。` }
    }
  }

  if (!isRecord(value.placedItems) || !isRecord(value.placedEdges)) {
    return { valid: false, reason: '保存的物品或围栏数据格式无效。请下载原件后恢复。' }
  }
  if (!Number.isInteger(value.areaLevel) || (value.areaLevel as number) < 1 || (value.areaLevel as number) > 5) {
    return { valid: false, reason: '保存的场地等级无效。请下载原件后恢复。' }
  }
  if (
    !isRecord(value.gridSize) ||
    !Number.isInteger(value.gridSize.width) ||
    (value.gridSize.width as number) < 1 ||
    !Number.isInteger(value.gridSize.depth) ||
    (value.gridSize.depth as number) < 1
  ) {
    return { valid: false, reason: '保存的场地尺寸无效。请下载原件后恢复。' }
  }
  if (typeof value.isEditorReady !== 'boolean') {
    return { valid: false, reason: '保存的编辑器状态无效。请下载原件后恢复。' }
  }
  const hasDesign = Object.keys(value.placedItems).length > 0 || Object.keys(value.placedEdges).length > 0
  const expectedGridSize = getGridSize(value.areaLevel as AreaLevel)
  if (
    (value.isEditorReady || hasDesign) &&
    (value.gridSize.width !== expectedGridSize.width || value.gridSize.depth !== expectedGridSize.depth)
  ) {
    return {
      valid: false,
      reason: `保存的设计不符合 7.1.1 空间规则：${spatialErrorMessage({
        code: 'grid-size-mismatch',
        message: 'Saved grid dimensions do not match the pinned area level',
      })}`,
    }
  }
  if (!isRecord(value.inventory)) return { valid: false, reason: '保存的库存数据无效。请下载原件后恢复。' }
  for (const [materialId, quantity] of Object.entries(value.inventory)) {
    if (!/^[1-9]\d*$/.test(materialId) || !Number.isInteger(quantity) || (quantity as number) < 0) {
      return { valid: false, reason: '保存的库存数量无效。请下载原件后恢复。' }
    }
  }
  if (typeof value.catalogCollapsed !== 'boolean' || typeof value.costPanelOpen !== 'boolean') {
    return { valid: false, reason: '保存的显示设置无效。请下载原件后恢复。' }
  }
  if (!isFiniteNumber(value.catalogTop)) return { valid: false, reason: '保存的目录位置无效。请下载原件后恢复。' }
  if (!isFiniteNumber(value.floatbarX) || value.floatbarX < 0 || value.floatbarX > 1) {
    return { valid: false, reason: '保存的工具栏位置无效。请下载原件后恢复。' }
  }
  if (value.activeCategory !== 'all' && (!Number.isInteger(value.activeCategory) || (value.activeCategory as number) < 1)) {
    return { valid: false, reason: '保存的目录分类无效。请下载原件后恢复。' }
  }

  const scene: SceneDocument = {
    placedItems: value.placedItems as Record<string, PlacedItem>,
    placedEdges: value.placedEdges as Record<string, PlacedEdge>,
    areaLevel: value.areaLevel as AreaLevel,
    gridSize: {
      width: value.gridSize.width as number,
      depth: value.gridSize.depth as number,
    },
  }
  // 旧版允许住宅下铺路。保留原件供用户移开住宅或逐块拆除铺装。
  const { errors } = validateSpatialScene(scene)
  const issue = errors.find((error) => error.code !== 'house-underlay-overlap')
  if (issue) {
    return {
      valid: false,
      reason: `保存的设计不符合 7.1.1 空间规则：${spatialErrorMessage(issue)}`,
    }
  }

  // Merge only known, validated fields. Persisted data cannot replace store actions or transients.
  const state = Object.fromEntries(PERSISTED_FIELDS.map((field) => [field, value[field]])) as PersistedEditorState
  return { valid: true, state, warning: errors.length ? spatialErrorMessage(errors[0]) : undefined }
}

export function migratePersistedEditorState(persistedState: unknown, fromVersion: number): Record<string, unknown> {
  let migrated: Record<string, unknown> = isRecord(persistedState) ? { ...persistedState } : {}

  if (fromVersion < 2) {
    migrated = {
      ...migrated,
      catalogCollapsed: migrated.catalogCollapsed ?? false,
      costPanelOpen: migrated.costPanelOpen ?? false,
      floatbarPosition: migrated.floatbarPosition ?? 'center',
      activeCategory: migrated.activeCategory ?? 'all',
    }
  }
  if (fromVersion < 3) {
    const oldPosition = migrated.floatbarPosition
    const fraction = oldPosition === 'left' ? 0.1 : oldPosition === 'right' ? 0.9 : 0.5
    const rest = { ...migrated }
    delete rest.floatbarPosition
    migrated = {
      ...rest,
      floatbarX: typeof migrated.floatbarX === 'number' ? migrated.floatbarX : fraction,
      catalogTop: typeof migrated.catalogTop === 'number' ? migrated.catalogTop : 76,
    }
  }
  if (fromVersion < 4) migrated = { ...migrated, activeCategory: 'all' }
  if (fromVersion < 5) {
    const legacyItems = migrated.placedItems
    if (isRecord(legacyItems)) {
      migrated = {
        ...migrated,
        placedItems: Object.fromEntries(
          Object.entries(legacyItems).map(([id, item]) => [
            id,
            isRecord(item) ? { ...item, supportId: null } : item,
          ]),
        ),
      }
    }
  }

  // Fields introduced after the original save format have safe defaults. Design content and
  // inventory already present in a legacy save are retained verbatim.
  const areaLevel = migrated.areaLevel
  if (!Object.hasOwn(migrated, 'placedEdges')) migrated.placedEdges = {}
  if (!Object.hasOwn(migrated, 'inventory')) migrated.inventory = {}
  if (!Object.hasOwn(migrated, 'isEditorReady')) migrated.isEditorReady = false
  if (!Object.hasOwn(migrated, 'gridSize') && Number.isInteger(areaLevel) && (areaLevel as number) >= 1 && (areaLevel as number) <= 5) {
    migrated.gridSize = getGridSize(areaLevel as AreaLevel)
  }

  return migrated
}

function reasonForInvalidEnvelope(value: unknown): string | null {
  if (!isRecord(value)) return '保存文件格式无效，无法读取其版本和内容。请下载原件后恢复。'
  if (!Number.isInteger(value.version) || (value.version as number) < 0) {
    return '保存文件缺少有效的版本号。请下载原件后恢复。'
  }
  if (!Object.hasOwn(value, 'state')) return '保存文件缺少设计内容。请下载原件后恢复。'
  return null
}

function parseEnvelope(raw: string): StorageValue<unknown> | null {
  const parsed: unknown = JSON.parse(raw)
  const reason = reasonForInvalidEnvelope(parsed)
  if (reason) throw new Error(reason)
  return parsed as StorageValue<unknown>
}

export interface DesignStorageController {
  storage: PersistStorage<unknown>
  retryStorageCheck: () => 'empty' | 'occupied' | 'failed'
  archiveRecovery: () => string
  quarantineCurrentPayload: (reason: string) => void
}

export function createDesignStorage(
  getStorage: () => StorageLike = () => window.localStorage,
): DesignStorageController {
  let blocked = false
  let lastSuccessfulRaw: string | null | undefined

  const quarantine = (raw: string, reason: string) => {
    blocked = true
    markSaveRecovery(raw, DESIGN_STORAGE_KEY, reason)
  }

  const storage: PersistStorage<unknown> = {
    getItem: (name) => {
      let raw: string | null
      try {
        raw = getStorage().getItem(name)
      } catch (error) {
        blocked = true
        markSaveFailed(error, 'check-storage')
        return null
      }

      lastSuccessfulRaw = raw
      if (raw === null) {
        blocked = false
        markSaveReady()
        return null
      }

      let envelope: StorageValue<unknown> | null
      try {
        envelope = parseEnvelope(raw)
      } catch (error) {
        quarantine(raw, error instanceof SyntaxError ? '保存文件不是有效 JSON，无法安全读取。请下载原件后恢复。' : error instanceof Error ? error.message : '保存文件无法读取。请下载原件后恢复。')
        return null
      }
      if (!envelope) {
        quarantine(raw, '保存文件无法读取。请下载原件后恢复。')
        return null
      }
      if ((envelope.version ?? 0) > DESIGN_STORAGE_VERSION) {
        quarantine(raw, `此保存文件来自较新版本 ${envelope.version}；当前应用不会覆盖它。请下载原件后再处理。`)
        return null
      }
      return envelope
    },

    setItem: (name, value: StorageValue<unknown>) => {
      if (blocked || useSaveStatus.getState().state === 'recovery') return
      let raw: string
      try {
        raw = JSON.stringify(value)
      } catch (error) {
        markSaveFailed(error)
        return
      }
      if (raw === lastSuccessfulRaw) {
        markSaveUnchanged(typeof lastSuccessfulRaw === 'string')
        return
      }

      try {
        getStorage().setItem(name, raw)
        lastSuccessfulRaw = raw
        markSaveSucceeded()
      } catch (error) {
        markSaveFailed(error)
      }
    },

    removeItem: (name) => {
      try {
        getStorage().removeItem(name)
        lastSuccessfulRaw = null
      } catch (error) {
        markSaveFailed(error)
      }
    },
  }

  const retryStorageCheck = (): 'empty' | 'occupied' | 'failed' => {
    let raw: string | null
    try {
      raw = getStorage().getItem(DESIGN_STORAGE_KEY)
    } catch (error) {
      markSaveFailed(error, 'check-storage')
      return 'failed'
    }

    if (raw === null) {
      blocked = false
      lastSuccessfulRaw = null
      markSaveReady()
      return 'empty'
    }

    let reason = '检测到现有保存文件。替换前请先下载或备份原件。'
    try {
      const envelope = parseEnvelope(raw)
      if ((envelope?.version ?? 0) > DESIGN_STORAGE_VERSION) {
        reason = `此保存文件来自较新版本 ${envelope?.version}；替换前必须先备份原件。`
      } else {
        const candidate = (envelope?.version ?? 0) < DESIGN_STORAGE_VERSION
          ? migratePersistedEditorState(envelope?.state, envelope?.version ?? 0)
          : envelope?.state
        const validation = validatePersistedEditorState(candidate)
        if (!validation.valid) reason = validation.reason
      }
    } catch (error) {
      reason = error instanceof SyntaxError
        ? '保存文件不是有效 JSON，无法安全读取。请下载原件后恢复。'
        : error instanceof Error ? error.message : reason
    }
    quarantine(raw, reason)
    return 'occupied'
  }

  const archiveRecovery = (): string => {
    const recovery = useSaveStatus.getState().recovery
    if (!recovery) throw new Error('没有需要备份的保存文件。')

    const localStorage = getStorage()
    const currentRaw = localStorage.getItem(recovery.storageKey)
    if (currentRaw !== recovery.raw) {
      if (currentRaw !== null) quarantine(currentRaw, '保存文件已变化。替换前请下载或备份最新原件。')
      throw new Error('备份前保存文件已变化。请检查并重新尝试。')
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    let backupKey = `${BACKUP_KEY_PREFIX}${stamp}`
    let suffix = 1
    while (localStorage.getItem(backupKey) !== null) {
      backupKey = `${BACKUP_KEY_PREFIX}${stamp}-${suffix}`
      suffix += 1
    }
    localStorage.setItem(backupKey, recovery.raw)
    if (localStorage.getItem(backupKey) !== recovery.raw) {
      throw new Error('无法验证备份内容；原始保存数据仍受到保护。')
    }

    // Writes to the design key remain blocked until the original has a verified backup.
    blocked = false
    lastSuccessfulRaw = undefined
    markSaveReady()
    return backupKey
  }

  const quarantineCurrentPayload = (reason: string) => {
    if (typeof lastSuccessfulRaw === 'string') quarantine(lastSuccessfulRaw, reason)
    else {
      blocked = true
      markSaveFailed(reason, 'check-storage')
    }
  }

  return { storage, retryStorageCheck, archiveRecovery, quarantineCurrentPayload }
}

export function validateAndWhitelistPersistedState(value: unknown): ValidationResult {
  return validatePersistedEditorState(value)
}
