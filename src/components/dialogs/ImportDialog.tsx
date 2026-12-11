// ======== 导入代码对话框 ========
// INPUT: open 布尔 + onSubmit(decoded) + onClose
// OUTPUT: 粘贴 textarea + 「导入」按钮；解析成功提交给上层确认；失败内联报错
// POS: src/components/dialogs/ImportDialog.tsx — 被 ImportButton 挂载

import { useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { decodeBlueprint, type DecodedBlueprint } from '../../persistence/decodeBlueprint'

export function ImportDialog(props: {
  open: boolean
  onSubmit: (decoded: DecodedBlueprint, originalPayload: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  const handleClose = () => {
    setValue('')
    setError(null)
    props.onClose()
  }

  const handleImport = () => {
    const originalPayload = value
    const trimmed = originalPayload.trim()
    if (!trimmed) {
      setError('请粘贴蓝图代码。当前设计未更改。')
      return
    }
    const version = trimmed.match(/^v(\d+)\./)?.[1]
    if (!version) {
      setError('代码格式不正确；请确认复制内容以 v1. 或 v2. 开头。当前设计未更改。')
      return
    }
    if (version !== '1' && version !== '2') {
      setError(`暂不支持 v${version} 蓝图；目前支持 v1. 和 v2.。当前设计未更改。`)
      return
    }
    const decoded = decodeBlueprint(trimmed)
    if (!decoded) {
      setError('无法解析蓝图；代码可能不完整或内容无效。当前设计未更改。')
      return
    }
    setError(null)
    setValue('')
    props.onSubmit(decoded, originalPayload)
  }

  return (
    <Dialog.Root open={props.open} onOpenChange={(o) => !o && handleClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
            bg-surface-raised text-primary p-6 rounded-lg shadow-xl
            border border-default z-50 max-w-lg w-[90vw]"
        >
          <Dialog.Title className="text-lg font-semibold mb-2">导入蓝图代码</Dialog.Title>
          <Dialog.Description className="text-sm text-muted mb-3">
            粘贴蓝图代码（支持旧版 v1. 和空间版 v2.）。导入前会再次确认以防覆盖当前设计。
          </Dialog.Description>
          <textarea
            value={value}
            onChange={(e) => { setValue(e.target.value); setError(null) }}
            placeholder="v2..."
            className="w-full h-32 p-2 rounded-md border border-default bg-surface
              text-primary text-xs font-mono resize-none mb-2"
            aria-label="蓝图代码"
            aria-describedby={error ? 'import-error' : undefined}
            aria-invalid={error !== null}
          />
          {error && (
            <div id="import-error" role="alert" className="text-sm text-destructive mb-3">
              {error}
            </div>
          )}
          <div className="flex gap-2 justify-end mt-2">
            <button
              onClick={handleClose}
              className="px-4 py-2 rounded-md border border-default hover:bg-surface-hover text-sm cursor-pointer min-h-11 min-w-11">
              取消
            </button>
            <button
              onClick={handleImport}
              className="px-4 py-2 rounded-md bg-accent text-surface hover:opacity-90 text-sm cursor-pointer min-h-11 min-w-11">
              导入
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
