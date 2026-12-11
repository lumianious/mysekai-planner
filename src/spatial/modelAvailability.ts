import { create } from 'zustand'
import { getRuntimeAsset, hasRuntimeGeometry, type ModelKey } from './assetManifest'

export type ModelLoadStatus = 'idle' | 'loading' | 'ready' | 'error'
type ModelState = { status: ModelLoadStatus; retryVersion: number }
type AvailabilityState = { models: Record<ModelKey, ModelState> }
const initial = (): ModelState => ({ status: 'idle', retryVersion: 0 })

export const useModelAvailability = create<AvailabilityState>(() => ({ models: {} }))

export function getFixtureAppearance(fixtureId: number) {
  const manifestAsset = getRuntimeAsset(fixtureId)
  const assetKey = hasRuntimeGeometry(manifestAsset) ? manifestAsset.key : undefined
  return {
    assetKey,
    geometryAvailable: Boolean(assetKey),
    label: assetKey ? '游戏模型 · 近似外观' : '示意模型',
    rulesLabel: '规则待核验',
  }
}

export function setModelLoadStatus(key: ModelKey, status: ModelLoadStatus) {
  useModelAvailability.setState((state) => ({ models: {
    ...state.models, [key]: { ...(state.models[key] ?? initial()), status },
  } }))
}

export function requestModelRetry(key: ModelKey) {
  useModelAvailability.setState((state) => {
    const current = state.models[key] ?? initial()
    return { models: {
      ...state.models, [key]: { status: 'loading', retryVersion: current.retryVersion + 1 },
    } }
  })
}

export function getModelRetryVersion(fixtureId: number): number {
  const key = getFixtureAppearance(fixtureId).assetKey
  return key ? useModelAvailability.getState().models[key]?.retryVersion ?? 0 : 0
}

export function useModelLoadState(fixtureId: number): ModelLoadStatus {
  const key = getFixtureAppearance(fixtureId).assetKey
  return useModelAvailability((state) => key ? state.models[key]?.status ?? 'idle' : 'idle')
}
