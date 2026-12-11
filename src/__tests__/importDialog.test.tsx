// ======== ImportButton + ImportDialog 集成测试 (PERS-04 重解释) ========
// INPUT: 用户点击工具栏按钮 → dialog 粘贴代码 → 导入 → 确认 → 覆盖 store
// OUTPUT: 覆盖流程、确认对话框、malformed 内联错误、确认-替换/取消路径
// POS: src/__tests__/importDialog.test.tsx — Phase 03 Plan 03 Wave 0 (scope v2)

import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { render, fireEvent, screen, waitFor } from '@testing-library/react'
import type { PlacedItem } from '../types/editor'

// ======== sonner mock ========
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
  Toaster: () => null,
}))

// ======== ToolButton 替身 ========
vi.mock('../components/toolbar/ToolButton', () => ({
  ToolButton: (props: { label: string; onClick: () => void; disabled?: boolean }) => (
    <button aria-label={props.label} onClick={props.onClick} disabled={props.disabled}>
      {props.label}
    </button>
  ),
}))

import { ImportButton } from '../components/toolbar/ImportButton'
import { encodeBlueprint } from '../persistence/encodeBlueprint'
import { DESIGN_STORAGE_KEY } from '../persistence/storageKey'
import { useEditorStore } from '../stores/editorStore'

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')

afterEach(() => {
  vi.restoreAllMocks()
  if (originalCreateObjectURL) Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL)
  else Reflect.deleteProperty(URL, 'createObjectURL')
  if (originalRevokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL)
  else Reflect.deleteProperty(URL, 'revokeObjectURL')
})

function makeItem(overrides: Partial<PlacedItem> = {}): PlacedItem {
  return {
    id: overrides.id ?? 'id-' + Math.random().toString(36).slice(2),
    fixtureId: overrides.fixtureId ?? 10,
    x: overrides.x ?? 1,
    y: overrides.y ?? 1,
    rotation: overrides.rotation ?? 0,
    layer: overrides.layer ?? 'furniture',
    isSystem: overrides.isSystem ?? false,
  }
}

function validCode() {
  const item = makeItem({ fixtureId: 6, x: 5, y: 6 })
  return encodeBlueprint({
    placedItems: { [item.id]: item },
    placedEdges: {},
    areaLevel: 2,
  })
}

beforeEach(() => {
  useEditorStore.setState({ placedItems: {}, placedEdges: {}, areaLevel: 1, inventory: { 71: 8 } })
})

describe('ImportButton + ImportDialog', () => {
  it('opening the dialog shows an empty paste field', () => {
    render(<ImportButton />)
    expect(screen.queryByRole('textbox')).toBeNull()
    fireEvent.click(screen.getByLabelText('导入代码'))
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(textarea.value).toBe('')
  })

  it('empty store + valid code: 导入 → confirm dialog → 替换 overwrites store', async () => {
    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: validCode() } })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))

    // ALWAYS shows confirm dialog (even when empty — D-07 relaxed to consistency)
    await waitFor(() => {
      expect(screen.getByText('替换当前设计？')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '替换' }))

    const state = useEditorStore.getState()
    const items = Object.values(state.placedItems)
    expect(items).toHaveLength(1)
    expect(items[0].fixtureId).toBe(6)
    expect(state.areaLevel).toBe(2)
    expect(state.inventory).toEqual({ 71: 8 })
  })

  it('non-empty store + valid code + 替换: overwrites', async () => {
    const existing = makeItem({ fixtureId: 6 })
    useEditorStore.setState({ placedItems: { [existing.id]: existing } })

    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: validCode() } })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))

    await waitFor(() => {
      expect(screen.getByText('替换当前设计？')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '替换' }))

    const state = useEditorStore.getState()
    const items = Object.values(state.placedItems)
    expect(items).toHaveLength(1)
    expect(items[0].fixtureId).toBe(6)
  })

  it('取消 on confirm dialog: store unchanged, dialogs closed', async () => {
    const existing = makeItem({ fixtureId: 6 })
    useEditorStore.setState({ placedItems: { [existing.id]: existing } })

    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: validCode() } })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))

    await waitFor(() => {
      expect(screen.getByText('替换当前设计？')).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: '取消' }))

    const state = useEditorStore.getState()
    expect(state.placedItems[existing.id]).toBeDefined()
    const items = Object.values(state.placedItems)
    expect(items).toHaveLength(1)
    expect(items[0].fixtureId).toBe(6)
  })

  it('malformed code: inline error shown, dialog stays open, store unchanged', async () => {
    const existing = makeItem({ fixtureId: 6 })
    useEditorStore.setState({ placedItems: { [existing.id]: existing } })

    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement
    fireEvent.change(textarea, { target: { value: 'v1.not-a-valid-code' } })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))

    // inline error indicator present (role=alert or aria-invalid semantic)
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('当前设计未更改')
    })
    // confirm dialog NOT shown
    expect(screen.queryByText('替换当前设计？')).toBeNull()
    // textarea still there
    expect(screen.getByRole('textbox')).toBeTruthy()
    // store unchanged
    const state = useEditorStore.getState()
    expect(state.placedItems[existing.id]).toBeDefined()
  })

  it('keeps a rejected import payload available and leaves the current save and history intact', async () => {
    const existing = makeItem({ id: 'keep-current', fixtureId: 6 })
    useEditorStore.setState({ placedItems: { [existing.id]: existing }, placedEdges: {} })
    const target = makeItem({ id: 'target-table', fixtureId: 7, x: 3, y: 3 })
    const stackedTable = { ...makeItem({ id: 'stacked-table', fixtureId: 7, x: 3, y: 3 }), supportId: target.id }
    const invalidCode = encodeBlueprint({
      placedItems: { [target.id]: target, [stackedTable.id]: stackedTable },
      placedEdges: {},
      areaLevel: 1,
    })
    const originalPayload = `\n${invalidCode}\n `
    const originalSave = JSON.stringify({ version: 5, state: { marker: 'known-good-save' } })
    localStorage.setItem(DESIGN_STORAGE_KEY, originalSave)
    const before = useEditorStore.getState()
    const past = useEditorStore.temporal.getState().pastStates
    const future = useEditorStore.temporal.getState().futureStates
    const downloaded: Blob[] = []
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn((blob: Blob) => { downloaded.push(blob); return 'blob:import-test' }),
    })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    fireEvent.change(screen.getByRole('textbox', { name: '蓝图代码' }), { target: { value: originalPayload } })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    await waitFor(() => expect(screen.getByText('替换当前设计？')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: '替换' }))

    expect(screen.getByRole('alert').textContent).toContain('不能叠放')
    fireEvent.click(screen.getByRole('button', { name: '下载导入蓝图' }))
    expect(downloaded).toHaveLength(1)
    const downloadedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsText(downloaded[0])
    })
    expect(downloadedText).toBe(originalPayload)
    expect(useEditorStore.getState().placedItems).toBe(before.placedItems)
    expect(useEditorStore.getState().placedEdges).toBe(before.placedEdges)
    expect(useEditorStore.getState().inventory).toBe(before.inventory)
    expect(useEditorStore.temporal.getState().pastStates).toBe(past)
    expect(useEditorStore.temporal.getState().futureStates).toBe(future)
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(originalSave)
  })

  it('empty input: inline error, no confirm, no crash', async () => {
    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy()
    })
  })

  it('explains an unsupported version and keeps the current design unchanged', async () => {
    const existing = makeItem({ fixtureId: 6 })
    useEditorStore.setState({ placedItems: { [existing.id]: existing } })

    render(<ImportButton />)
    fireEvent.click(screen.getByLabelText('导入代码'))
    fireEvent.change(screen.getByRole('textbox', { name: '蓝图代码' }), { target: { value: 'v9.example' } })
    fireEvent.click(screen.getByRole('button', { name: '导入' }))

    expect(screen.getByRole('alert').textContent).toContain('暂不支持 v9 蓝图')
    expect(useEditorStore.getState().placedItems[existing.id]).toEqual(existing)
    expect(screen.queryByText('替换当前设计？')).toBeNull()
  })
})
