import { create } from 'zustand'

export type SaveState = 'ready' | 'saved' | 'error' | 'recovery'
export type SaveRetryMode = 'write' | 'check-storage'

export interface SaveRecoveryInfo {
  raw: string
  reason: string
  storageKey: string
}

interface SaveStatus {
  state: SaveState
  lastSaveAt: number | null
  error: string | null
  retryMode: SaveRetryMode | null
  recovery: SaveRecoveryInfo | null
}

const initialStatus: SaveStatus = {
  state: 'ready',
  lastSaveAt: null,
  error: null,
  retryMode: null,
  recovery: null,
}

export const useSaveStatus = create<SaveStatus>(() => initialStatus)

export function saveErrorMessage(error: unknown, retryMode?: SaveRetryMode): string {
  const message = error instanceof Error ? error.message : String(error)
  if (/[\u3400-\u9fff]/.test(message)) return message
  const normalized = message.toLowerCase()
  if (/quota|storage.*full|disk.*full/.test(normalized)) {
    return '浏览器存储空间不足。请清理空间或先导出当前设计，再重试。'
  }
  if (/security|blocked|denied|permission|notallowed/.test(normalized)) {
    return '浏览器阻止访问本地保存。请允许此网站使用本地存储后重试，或导出当前设计。'
  }
  return retryMode === 'check-storage'
    ? '无法读取浏览器中的保存数据。请检查网站的本地存储权限后重试。'
    : '无法写入浏览器保存。当前设计仍在内存中，请导出副本并检查存储空间后重试。'
}

export function markSaveReady(): void {
  useSaveStatus.setState({ state: 'ready', error: null, retryMode: null, recovery: null })
}

export function markSaveLoaded(): void {
  useSaveStatus.setState({
    state: 'saved',
    error: null,
    retryMode: null,
    recovery: null,
  })
}

export function markSaveSucceeded(): void {
  useSaveStatus.setState({
    state: 'saved',
    lastSaveAt: Date.now(),
    error: null,
    retryMode: null,
    recovery: null,
  })
}

export function markSaveUnchanged(hasSavedPayload: boolean): void {
  useSaveStatus.setState((status) => ({
    ...status,
    state: hasSavedPayload ? 'saved' : 'ready',
    error: null,
    retryMode: null,
    recovery: null,
  }))
}

export function markSaveFailed(error: unknown, retryMode: SaveRetryMode = 'write'): void {
  useSaveStatus.setState((status) => ({
    ...status,
    state: 'error',
    error: saveErrorMessage(error, retryMode),
    retryMode,
    recovery: null,
  }))
}

export function markSaveRecovery(raw: string, storageKey: string, reason: string): void {
  useSaveStatus.setState((status) => ({
    ...status,
    state: 'recovery',
    error: null,
    retryMode: null,
    recovery: { raw, storageKey, reason },
  }))
}
