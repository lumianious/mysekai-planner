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
    error: error instanceof Error ? error.message : String(error),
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
