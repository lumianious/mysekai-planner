// ======== 成本面板（材料总计与制作清单） ========
// INPUT: grouped material and fixture requirements from the cost popover
// OUTPUT: material requirements and a per-fixture build list
// POS: src/components/costs/CostPanel.tsx — cost popover body

import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import * as Tooltip from '@radix-ui/react-tooltip'
import { Check, Copy } from 'lucide-react'
import type { BuildSheetRow, getHouseRecipe } from '../../data/cost'
import type { MaterialRow } from '../../types/cost'

type BuildItem = BuildSheetRow & { thumbnail?: string }

interface CostPanelProps {
  rows: MaterialRow[] | null
  buildRows: BuildItem[]
  houseRecipe: ReturnType<typeof getHouseRecipe>
  view: CostPanelView
  onViewChange: (view: CostPanelView) => void
}

export type CostPanelView = 'materials' | 'build'
type CopyStatus = 'idle' | 'copied' | 'unavailable' | 'failed'

const MATERIAL_TYPE_LABEL: Record<string, string> = {
  wood: '木材',
  iron: '金属',
  stone: '石材',
  wool: '毛线',
  plant: '植物',
  tone: '音色',
  jewel: '宝石',
}

function MaterialIcon({ assetbundleName }: { assetbundleName: string }) {
  const url = `https://storage.sekai.best/sekai-jp-assets/mysekai/thumbnail/material/${assetbundleName}.webp`
  return (
    <img
      src={url}
      alt=""
      referrerPolicy="no-referrer"
      className="workspace-cost-tile-icon"
    />
  )
}

function units(rows: BuildItem[]) {
  return rows.reduce((total, row) => total + row.quantity, 0).toLocaleString()
}

function BuildSheet({ rows, houseRecipe }: { rows: BuildItem[]; houseRecipe: CostPanelProps['houseRecipe'] }) {
  const [copyResult, setCopyResult] = useState<{ text: string; status: Exclude<CopyStatus, 'idle'> } | null>(null)
  const groups = useMemo(() => [
    { title: '可制作', className: 'is-craftable', rows: rows.filter(row => row.hasRecipe === true) },
    { title: '无制作配方', className: 'is-unavailable', rows: rows.filter(row => row.hasRecipe === false),
      description: '这些物品需另行准备，未计入材料总计。' },
    { title: '配方数据未加载', className: 'is-unknown', rows: rows.filter(row => row.hasRecipe === null),
      description: '暂时无法确认这些物品的配方。' },
  ].filter(group => group.rows.length > 0), [rows])
  const houseMaterials = houseRecipe?.materials.map(m => `${m.name} × ${m.quantity}`).join('、')
  const copyText = ['制作清单', ...groups.flatMap(group => [
    '', group.title, ...group.rows.map(row => `${row.name} × ${row.quantity.toLocaleString()}`),
  ]), ...(houseRecipe ? ['', '房屋外观（如需制作，另计）', houseRecipe.name + ' × 1', houseMaterials] : [])].join('\n')
  const copyStatus = copyResult?.text === copyText ? copyResult.status : 'idle'

  const copy = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setCopyResult({ text: copyText, status: 'unavailable' })
      return
    }
    try {
      await navigator.clipboard.writeText(copyText)
      setCopyResult({ text: copyText, status: 'copied' })
    } catch {
      setCopyResult({ text: copyText, status: 'failed' })
    }
  }

  if (rows.length === 0 && !houseRecipe) {
    return <p className="workspace-cost-empty">当前设计暂无需要制作的物品。</p>
  }

  return (
    <div className="workspace-build-sheet">
      <div className="workspace-build-sheet-toolbar">
        <span>共 {units(rows)} 件，不含房屋和大门</span>
        <button
          type="button"
          className="workspace-build-sheet-copy"
          onClick={() => void copy()}
          aria-label="复制制作清单"
          title="复制制作清单"
        >
          {copyStatus === 'copied' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          <span>{copyStatus === 'copied' ? '已复制' : '复制清单'}</span>
        </button>
      </div>

      {copyStatus !== 'idle' && copyStatus !== 'copied' && (
        <p className="workspace-build-sheet-copy-status" role="status">
          {copyStatus === 'unavailable' ? '当前环境不支持复制。' : '复制失败，请稍后重试。'}
        </p>
      )}
      {copyStatus === 'copied' && <span className="sr-only" role="status">制作清单已复制。</span>}

      <div className="workspace-build-sheet-groups">
        {groups.map(group => <BuildSheetGroup key={group.title} {...group} />)}
        {houseRecipe && (
          <section className="workspace-build-sheet-group">
            <h3>房屋外观<span>如需制作，另计</span></h3>
            <ul><li>{houseRecipe.name}<span className="workspace-build-sheet-quantity">×1</span></li></ul>
            <p>{houseMaterials}</p>
          </section>
        )}
      </div>
    </div>
  )
}

function BuildSheetGroup({
  title,
  description,
  rows,
  className,
}: {
  title: string
  description?: string
  rows: BuildItem[]
  className: string
}) {
  return (
    <section className={`workspace-build-sheet-group ${className}`}>
      <h3>{title}<span>{rows.length.toLocaleString()} 种 · {units(rows)} 件</span></h3>
      {description && <p>{description}</p>}
      <ul>
        {rows.map((row) => (
          <li key={row.fixtureId}>
            {row.thumbnail && <img alt="" width="24" height="24" loading="lazy" src={import.meta.env.BASE_URL + row.thumbnail} />}
            <span className="workspace-build-sheet-name" lang="ja">{row.name}</span>
            <span className="workspace-build-sheet-quantity" aria-label={`数量 ${row.quantity.toLocaleString()}`}>
              ×{row.quantity.toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function CostPanel({ rows, buildRows, houseRecipe, view, onViewChange }: CostPanelProps) {
  const handleTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    let nextView: CostPanelView
    if (event.key === 'Home') nextView = 'materials'
    else if (event.key === 'End') nextView = 'build'
    else if (view === 'materials') nextView = 'build'
    else nextView = 'materials'
    onViewChange(nextView)
    event.currentTarget.querySelector<HTMLButtonElement>(`#cost-tab-${nextView}`)?.focus()
  }

  return (
    <>
      <div className="workspace-cost-tabs" role="tablist" aria-label="布局需求类型" onKeyDown={handleTabKeyDown}>
        <button
          id="cost-tab-materials"
          type="button"
          role="tab"
          aria-selected={view === 'materials'}
          aria-controls="cost-panel-materials"
          tabIndex={view === 'materials' ? 0 : -1}
          className={view === 'materials' ? 'is-active' : ''}
          onClick={() => onViewChange('materials')}
        >
          材料总计
          {rows && rows.length > 0 && <span>{rows.length.toLocaleString()}</span>}
        </button>
        <button
          id="cost-tab-build"
          type="button"
          role="tab"
          aria-selected={view === 'build'}
          aria-controls="cost-panel-build"
          tabIndex={view === 'build' ? 0 : -1}
          className={view === 'build' ? 'is-active' : ''}
          onClick={() => onViewChange('build')}
        >
          制作清单
          {buildRows.length > 0 && <span>{buildRows.length.toLocaleString()}</span>}
        </button>
      </div>

      {view === 'materials' ? (
        <div id="cost-panel-materials" className="workspace-cost-tabpanel" role="tabpanel" aria-labelledby="cost-tab-materials" tabIndex={0}>
          {!rows || rows.length === 0 ? (
            <p className="workspace-cost-empty">
              {!rows ? '材料数据尚未加载。设计仍可继续编辑。' : '当前设计暂无材料需求。'}
            </p>
          ) : (
            <div className="workspace-cost-grid" role="list" aria-label="所需材料总计">
              {rows.map((row) => {
                const typeLabel = MATERIAL_TYPE_LABEL[row.material.mysekaiMaterialType as string]
                return (
                  <Tooltip.Root key={row.material.id}>
                    <Tooltip.Trigger asChild>
                      <div
                        className="workspace-cost-tile"
                        role="listitem"
                        tabIndex={0}
                        aria-label={`${row.material.name}：需要 ${row.needed.toLocaleString()}`}
                        title={`${row.material.name}${typeLabel ? `（${typeLabel}）` : ''} · 共需 ${row.needed.toLocaleString()}`}
                      >
                        <div className="workspace-cost-tile-thumb">
                          <MaterialIcon assetbundleName={row.material.iconAssetbundleName} />
                        </div>
                        <span className="workspace-cost-tile-count">{row.needed.toLocaleString()}</span>
                      </div>
                    </Tooltip.Trigger>
                    <Tooltip.Portal>
                      <Tooltip.Content className="workspace-catalog-tooltip" sideOffset={6} side="left">
                        <strong lang="ja">{row.material.name}</strong>
                        {typeLabel && <span>类别：{typeLabel}</span>}
                        <span>共需 {row.needed.toLocaleString()}</span>
                        <Tooltip.Arrow className="fill-white" />
                      </Tooltip.Content>
                    </Tooltip.Portal>
                  </Tooltip.Root>
                )
              })}
            </div>
          )}
        </div>
      ) : (
        <div id="cost-panel-build" className="workspace-cost-tabpanel" role="tabpanel" aria-labelledby="cost-tab-build" tabIndex={0}>
          <BuildSheet rows={buildRows} houseRecipe={houseRecipe} />
        </div>
      )}
    </>
  )
}
