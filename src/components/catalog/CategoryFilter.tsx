import { getCategoryDisplayName } from './genreLabels'

interface ChipStripItem {
  id: number
  name: string
}

interface CategoryFilterProps {
  items: ChipStripItem[]
  activeId: number | null
  onSelect: (id: number | null) => void
  allLabel?: string
  allAriaLabel?: string
}

export function CategoryFilter({
  items,
  activeId,
  onSelect,
  allLabel = '全部',
  allAriaLabel = '全部分类',
}: CategoryFilterProps) {
  const buttonStyle = (active: boolean): React.CSSProperties => ({
    minHeight: 36,
    flex: '0 0 auto',
    padding: '0 11px',
    border: `1px solid ${active ? '#b7d5c5' : '#dfe5e0'}`,
    borderRadius: 9,
    background: active ? '#e9f4ed' : '#fff',
    color: active ? '#276b4d' : '#4d5b53',
    fontSize: 11,
    fontWeight: active ? 800 : 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  })

  return (
    <div className="workspace-category-strip-inner" role="group" aria-label={allAriaLabel}>
      <button type="button" aria-pressed={activeId === null} style={buttonStyle(activeId === null)} onClick={() => onSelect(null)}>
        {allLabel}
      </button>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={activeId === item.id}
          style={buttonStyle(activeId === item.id)}
          onClick={() => onSelect(item.id)}
        >
          {getCategoryDisplayName(item.name)}
        </button>
      ))}
    </div>
  )
}
