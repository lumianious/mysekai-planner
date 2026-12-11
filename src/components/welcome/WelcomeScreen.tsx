// ======== 欢迎界面 ========
// INPUT: AREA_LEVELS（区域等级配置）、editorStore.startEditor
// OUTPUT: 全屏区域等级选择界面
// POS: src/components/welcome/WelcomeScreen.tsx — 应用启动首屏

import { AREA_LEVELS } from '../../data/areaLevels'
import { useEditorStore } from '../../stores/editorStore'
import type { AreaLevel } from '../../types/editor'

export function WelcomeScreen() {
  const startEditor = useEditorStore((s) => s.startEditor)
  const levels = Object.entries(AREA_LEVELS) as [string, (typeof AREA_LEVELS)[AreaLevel]][]

  return (
    <div
      className="h-screen flex items-center justify-center px-4"
      style={{
        background: 'linear-gradient(180deg, #c8ebff 0%, #e4f4ff 48%, #d8f0b8 100%)',
      }}
    >
      <div
        className="flex flex-col items-center gap-7 p-8 rounded-[26px] max-w-lg w-full"
        style={{
          background: 'linear-gradient(180deg, rgba(255,255,255,0.96) 0%, rgba(251,246,234,0.94) 100%)',
          border: '1px solid rgba(55, 84, 130, 0.14)',
          boxShadow: '0 18px 40px -14px rgba(31, 53, 86, 0.25), inset 0 1px 0 rgba(255,255,255,0.95)',
        }}
      >
        <div className="text-center">
          <span
            className="inline-block px-3 py-1 rounded-full text-xs font-extrabold mb-3"
            style={{ background: '#e5f5ff', color: '#177ec2' }}
          >
            MySEKAI Layout Planner
          </span>
          <h1 className="text-3xl font-black text-ink tracking-tight">
            MySekai <span style={{ color: '#2ea8ee' }}>空间规划器</span>
          </h1>
          <p className="mt-2 text-sm font-bold text-ink-2">
            Project Sekai 户外区域 3D 布局设计工具
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 w-full">
          {levels.map(([key, config]) => {
            const level = Number(key) as AreaLevel
            const sizeLabel = `${config.gridSize.width}×${config.gridSize.depth}`
            return (
              <button
                key={level}
                type="button"
                className="group py-4 px-3 rounded-2xl border cursor-pointer transition-all duration-150 flex flex-col items-center gap-1.5 bg-white hover:-translate-y-0.5"
                style={{
                  borderColor: 'rgba(55, 84, 130, 0.14)',
                  boxShadow: '0 4px 12px -4px rgba(31, 53, 86, 0.14)',
                }}
                onClick={() => startEditor(level)}
              >
                <span className="text-xl font-black text-ink group-hover:text-sky-deep transition-colors">
                  {config.label}
                </span>
                <span className="text-xs font-extrabold text-ink-2 font-mono">
                  {sizeLabel}
                </span>
                <span
                  className="text-[11px] font-bold px-2 py-0.5 rounded-full"
                  style={{ background: '#fff3d1', color: '#8a6518' }}
                >
                  上限 {config.putCostLimit.toLocaleString()}
                </span>
              </button>
            )
          })}
        </div>

        <p className="text-xs font-bold text-muted">
          选择当前我的世界区域等级开始规划
        </p>
      </div>
    </div>
  )
}
