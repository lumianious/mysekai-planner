import { Armchair, ChevronLeft, ChevronRight, DoorOpen, Eye, EyeOff, Fence, Grid2X2, House, Layers, X } from 'lucide-react'
import { computeBuildSheet } from '../../data/cost'
import { ALL_LAYERS, type BuildLayer, type LayerView, type SceneLayers } from '../../spatial/layers'
import type { Fixture } from '../../types/editor'

function LayerToggle({ layer, visible, toggle }: { layer: BuildLayer; visible: boolean; toggle: () => void }) {
  const { key, label, items, edges } = layer
  const Icon = key === 'house' ? House : key === 'gate' ? DoorOpen : key === 'paving' ? Grid2X2
    : key === 'fences' ? Fence : key === 0 ? Armchair : Layers
  return (
    <button type="button" className="layer-toggle" aria-label={`${visible ? '隐藏' : '显示'}${label}`} aria-pressed={visible} onClick={toggle}>
      <Icon size={16} />
      <span>{label}</span>
      {key !== 'house' && key !== 'gate' && <small>{edges.length ? `${edges.length} 段` : `${items.length} 件`}</small>}
      {visible ? <Eye size={16} /> : <EyeOff size={16} />}
    </button>
  )
}

export function LayerPanel({ layers, view, onChange, close, fixtures, thumbnail }: {
  layers: SceneLayers
  view: LayerView
  onChange: (view: LayerView) => void
  close: () => void
  fixtures: Map<number, Fixture>
  thumbnail: (fixture: Fixture) => string
}) {
  const { steps, structures } = layers
  const step = view.mode === 'guide' ? steps[view.step] : undefined
  const showStep = (index: number) => onChange({ mode: 'guide', step: index, solo: view.mode === 'guide' && view.solo })
  const toggleRow = (layer: BuildLayer) => {
    const hidden = view.mode === 'free' ? view.hidden : ALL_LAYERS.hidden
    const toggle = () => {
      const next = new Set(hidden)
      if (next.has(layer.key)) next.delete(layer.key)
      else next.add(layer.key)
      onChange({ mode: 'free', hidden: next })
    }
    return <LayerToggle key={layer.key} layer={layer} visible={!hidden.has(layer.key)} toggle={toggle} />
  }
  return (
    <section className="spatial-view-popover spatial-layers" aria-label="图层面板">
      <header>
        <Layers size={16} /><strong>图层</strong>
        <button type="button" onClick={() => onChange(ALL_LAYERS)}>全部显示</button>
        <button type="button" aria-label="关闭图层" onClick={close}><X size={16} /></button>
      </header>
      <div className="layer-modes">
        <button type="button" aria-pressed={!step} onClick={() => { if (step) onChange(ALL_LAYERS) }}>自由显示</button>
        <button type="button" aria-pressed={!!step} disabled={!steps.length} onClick={() => { if (!step) showStep(0) }}>逐层搭建</button>
      </div>
      {step && view.mode === 'guide' ? (
        <>
          <div className="layer-options">
            <label className="spatial-support-toggle">
              <input type="checkbox" checked={view.solo} onChange={(event) => onChange({ ...view, solo: event.target.checked })} />
              只看本层
            </label>
            {view.fixtureId !== undefined
              ? <button type="button" onClick={() => showStep(view.step)}>显示本层全部</button>
              : <span>点选物品只看同款</span>}
          </div>
          <div key={step.key} className="layer-list" aria-label="本层清单">
            {computeBuildSheet(step.items, fixtures, null, step.edges).map(({ fixtureId, name, quantity }) => {
              const fixture = fixtures.get(fixtureId)
              const chosen = view.fixtureId === fixtureId
              return (
                <button key={fixtureId} type="button" aria-pressed={chosen}
                  onClick={() => onChange({ ...view, fixtureId: chosen ? undefined : fixtureId })}>
                  {fixture && <img src={thumbnail(fixture)} loading="lazy" alt="" referrerPolicy="no-referrer" />}
                  <span lang="ja">{name}</span>
                  <small>×{quantity}</small>
                </button>
              )
            })}
          </div>
          <div className="layer-progress"><span style={{ width: `${(view.step + 1) * 100 / steps.length}%` }} /></div>
          <div className="layer-step">
            <button type="button" aria-label="上一层" disabled={view.step === 0} onClick={() => showStep(view.step - 1)}><ChevronLeft size={17} /></button>
            <strong aria-live="polite"><small>{view.step + 1} / {steps.length}</small>{step.label}</strong>
            <button type="button" aria-label="下一层" disabled={view.step === steps.length - 1} onClick={() => showStep(view.step + 1)}><ChevronRight size={17} /></button>
          </div>
        </>
      ) : (
        <>
          {!!structures.length && <div className="layer-structures">{structures.map(toggleRow)}</div>}
          {steps.length
            ? <div className="layer-list">{steps.map(toggleRow)}</div>
            : <p>放置家具、道路或围栏后即可逐层查看。</p>}
        </>
      )}
    </section>
  )
}
