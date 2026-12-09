import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'
import { DESIGN_STORAGE_KEY } from '../../../persistence/storageKey'

const originalUrlCreate = Object.getOwnPropertyDescriptor(URL, 'createObjectURL')
const originalUrlRevoke = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.resetModules()
  if (originalUrlCreate) Object.defineProperty(URL, 'createObjectURL', originalUrlCreate)
  else Reflect.deleteProperty(URL, 'createObjectURL')
  if (originalUrlRevoke) Object.defineProperty(URL, 'revokeObjectURL', originalUrlRevoke)
  else Reflect.deleteProperty(URL, 'revokeObjectURL')
  localStorage.clear()
})

describe('save recovery controls', () => {
  it('labels write failures and keeps current-memory export available', async () => {
    vi.resetModules()
    const status = await import('../../../persistence/saveStatus')
    const { AutosavePill } = await import('../AutosavePill')
    const { SaveRecoveryPanel } = await import('../SaveRecoveryPanel')
    status.markSaveFailed(new Error('QuotaExceededError'))

    render(<><AutosavePill /><SaveRecoveryPanel /></>)
    expect(screen.getByLabelText('自动保存失败')).toHaveTextContent('保存失败')
    expect(screen.getByRole('button', { name: '导出当前设计' })).toBeInTheDocument()
  })

  it('downloads both copies and archives the original before replacing it', async () => {
    const original = '{broken-save'
    localStorage.setItem(DESIGN_STORAGE_KEY, original)
    vi.resetModules()
    await import('../../../stores/editorStore')
    const { SaveRecoveryPanel } = await import('../SaveRecoveryPanel')
    const createObjectURL = vi.fn(() => 'blob:save-test')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL })
    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const storageWrites = vi.spyOn(localStorage, 'setItem')

    render(<SaveRecoveryPanel />)
    fireEvent.click(screen.getByRole('button', { name: '下载原始保存' }))
    fireEvent.click(screen.getByRole('button', { name: '导出当前设计' }))
    expect(createObjectURL).toHaveBeenCalledTimes(2)
    expect(anchorClick).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole('button', { name: '备份原始数据并保存当前设计' }))
    const backupKey = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index))
      .find((key) => key?.startsWith(`${DESIGN_STORAGE_KEY}:backup:`))
    expect(backupKey).toBeTruthy()
    expect(localStorage.getItem(backupKey!)).toBe(original)
    expect(JSON.parse(localStorage.getItem(DESIGN_STORAGE_KEY)!)).toMatchObject({ version: 5 })
    const backupWriteIndex = storageWrites.mock.calls.findIndex(([key]) => key === backupKey)
    const replacementWriteIndex = storageWrites.mock.calls.findIndex(([key]) => key === DESIGN_STORAGE_KEY)
    expect(backupWriteIndex).toBeGreaterThanOrEqual(0)
    expect(replacementWriteIndex).toBeGreaterThan(backupWriteIndex)
    expect(screen.queryByRole('alert', { name: '保存数据恢复' })).not.toBeInTheDocument()
  })

  it('keeps recovery available when the original cannot be backed up', async () => {
    const original = '{broken-save'
    localStorage.setItem(DESIGN_STORAGE_KEY, original)
    vi.resetModules()
    await import('../../../stores/editorStore')
    const { SaveRecoveryPanel } = await import('../SaveRecoveryPanel')
    const realSetItem = localStorage.setItem.bind(localStorage)
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key.startsWith(`${DESIGN_STORAGE_KEY}:backup:`)) throw new DOMException('quota', 'QuotaExceededError')
      realSetItem(key, value)
    })

    render(<SaveRecoveryPanel />)
    fireEvent.click(screen.getByRole('button', { name: '备份原始数据并保存当前设计' }))
    expect(screen.getByRole('alert', { name: '保存数据恢复' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '下载原始保存' })).toBeInTheDocument()
    expect(localStorage.getItem(DESIGN_STORAGE_KEY)).toBe(original)
  })
})
