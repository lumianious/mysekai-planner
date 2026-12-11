import { useState } from 'react'
import { encodeBlueprint } from '../../persistence/encodeBlueprint'
import { saveErrorMessage, useSaveStatus } from '../../persistence/saveStatus'
import {
  archiveRecoveryAndSaveCurrentMemory,
  archiveRecoveryAndStartFreshDesign,
  retrySaveCurrentMemory,
  useEditorStore,
} from '../../stores/editorStore'

function downloadText(filename: string, text: string, contentType: string): void {
  const blob = new Blob([text], { type: contentType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export function SaveRecoveryPanel() {
  const { state, error, retryMode, recovery } = useSaveStatus()
  const [actionError, setActionError] = useState<string | null>(null)
  if (state !== 'error' && state !== 'recovery') return null

  const isRecovery = state === 'recovery'
  const exportCurrentMemory = () => {
    try {
      const current = useEditorStore.getState()
      const blueprint = encodeBlueprint({
        placedItems: current.placedItems,
        placedEdges: current.placedEdges,
        areaLevel: current.areaLevel,
      })
      downloadText('mysekai-current-memory-v2.txt', blueprint, 'text/plain;charset=utf-8')
      setActionError(null)
    } catch (cause) {
      setActionError(saveErrorMessage(cause))
    }
  }

  const exportOriginal = () => {
    if (!recovery) return
    downloadText('mysekai-original-save.json', recovery.raw, 'application/json;charset=utf-8')
    setActionError(null)
  }

  const retry = () => {
    setActionError(null)
    if (!retrySaveCurrentMemory()) {
      setActionError('尚未保存。请检查浏览器存储是否可用，再重试。')
    }
  }

  const archiveAndReplace = () => {
    setActionError(null)
    try {
      archiveRecoveryAndSaveCurrentMemory()
    } catch (cause) {
      setActionError(saveErrorMessage(cause))
    }
  }

  const archiveAndReset = () => {
    setActionError(null)
    try {
      archiveRecoveryAndStartFreshDesign()
    } catch (cause) {
      setActionError(saveErrorMessage(cause))
    }
  }

  return (
    <section
      className="fixed z-[90] top-14 left-1/2 -translate-x-1/2 w-[min(92vw,520px)]
        rounded-xl border border-default bg-surface-raised p-4 shadow-xl text-primary"
      role="alert"
      aria-label={isRecovery ? '保存数据恢复' : '保存失败'}
    >
      <h2 className="font-semibold text-sm">
        {isRecovery ? '保存数据需要恢复' : '自动保存失败'}
      </h2>
      <p className="mt-1 text-xs text-muted">
        {isRecovery
          ? '原始保存数据仍保留在浏览器中。你可以下载原件或导出当前内存中的设计。替换前会先验证备份。'
          : '当前设计仍在内存中。上次成功保存时间保持不变；你可以重试或导出当前设计。'}
      </p>
      {(recovery?.reason || error) && (
        <p className="mt-2 break-words text-xs text-destructive">
          {recovery?.reason ?? error}
        </p>
      )}
      {actionError && <p className="mt-2 text-xs text-destructive">{actionError}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {recovery && (
          <button
            type="button"
            onClick={exportOriginal}
            className="rounded-md border border-default px-3 py-2 text-xs hover:bg-surface-hover"
          >
            下载原始保存
          </button>
        )}
        <button
          type="button"
          onClick={exportCurrentMemory}
          className="rounded-md border border-default px-3 py-2 text-xs hover:bg-surface-hover"
        >
          导出当前设计
        </button>
        {isRecovery ? (
          <>
            <button
              type="button"
              onClick={archiveAndReplace}
              className="rounded-md bg-accent px-3 py-2 text-xs text-white hover:opacity-90"
            >
              备份原始数据并保存当前设计
            </button>
            <button
              type="button"
              onClick={archiveAndReset}
              className="rounded-md border border-default px-3 py-2 text-xs hover:bg-surface-hover"
            >
              备份原始数据并开始新设计
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={retry}
            className="rounded-md bg-accent px-3 py-2 text-xs text-white hover:opacity-90"
          >
            {retryMode === 'check-storage' ? '重新检查存储并保存' : '重试保存当前设计'}
          </button>
        )}
      </div>
    </section>
  )
}
