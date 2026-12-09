import { useSaveStatus } from '../../persistence/saveStatus'

export function AutosavePill() {
  const { state, lastSaveAt } = useSaveStatus()
  const saved = state === 'saved'
  const failed = state === 'error'
  const recovery = state === 'recovery'
  const label = failed ? '保存失败' : recovery ? '需恢复' : saved ? '已保存' : '保存中'
  const ariaLabel = failed ? '自动保存失败' : recovery ? '保存数据需要恢复' : saved ? '设计已自动保存' : '设计尚未保存'

  return (
    <div
      className={`workspace-save-status${failed ? ' is-error' : recovery ? ' is-recovery' : saved ? ' is-saved' : ''}`}
      aria-label={ariaLabel}
      role={failed || recovery ? 'alert' : 'status'}
      title={failed && lastSaveAt !== null ? `上次成功保存：${new Date(lastSaveAt).toLocaleString()}` : ariaLabel}
    >
      <span className="workspace-save-dot" aria-hidden="true" />
      <span>{label}</span>
    </div>
  )
}
