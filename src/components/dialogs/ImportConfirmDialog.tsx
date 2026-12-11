// ======== 导入确认对话框 ========
// INPUT: open 布尔量 + onConfirm/onCancel 回调
// OUTPUT: Radix Dialog 模态，阻止用户在不知情时覆盖当前设计
// POS: src/components/dialogs/ImportConfirmDialog.tsx — 被 App.tsx 挂载

import * as Dialog from '@radix-ui/react-dialog'

export function ImportConfirmDialog(props: {
  open: boolean
  onConfirm: () => void
  onCancel: () => void
  error?: string | null
  onDownload?: () => void
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={(o) => !o && props.onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
        <Dialog.Content
          className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2
            bg-surface-raised text-primary p-6 rounded-lg shadow-xl
            border border-default z-50 max-w-md w-[90vw]"
        >
          <Dialog.Title className="text-lg font-semibold mb-2">替换当前设计？</Dialog.Title>
          <Dialog.Description className="text-sm text-muted mb-4">
            导入会替换当前场景的家具、围栏和区域。个人库存记录会保留；如需备份当前设计，请先导出蓝图。
          </Dialog.Description>
          {props.error && <p role="alert" className="mb-4 text-sm text-destructive">{props.error} 当前设计未更改。</p>}
          <div className="flex gap-2 justify-end">
            {props.onDownload && <button
              onClick={props.onDownload}
              className="mr-auto px-4 py-2 rounded-md border border-default hover:bg-surface-hover text-sm cursor-pointer min-h-11 min-w-11">
              下载导入蓝图
            </button>}
            <button
              onClick={props.onCancel}
              className="px-4 py-2 rounded-md border border-default hover:bg-surface-hover text-sm cursor-pointer min-h-11 min-w-11">
              取消
            </button>
            <button
              onClick={props.onConfirm}
              disabled={Boolean(props.error)}
              className="px-4 py-2 rounded-md bg-accent text-surface hover:opacity-90 text-sm cursor-pointer min-h-11 min-w-11">
              {props.error ? '无法导入' : '替换'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
