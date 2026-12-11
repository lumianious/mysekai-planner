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
  return (
    <div className="workspace-category-strip-inner" role="group" aria-label={allAriaLabel}>
      <button
        type="button"
        className={`workspace-category-chip${activeId === null ? ' is-active' : ''}`}
        aria-pressed={activeId === null}
        onClick={() => onSelect(null)}
      >
        {allLabel}
      </button>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={`workspace-category-chip${activeId === item.id ? ' is-active' : ''}`}
          aria-pressed={activeId === item.id}
          onClick={() => onSelect(item.id)}
        >
          {getCategoryDisplayName(item.name)}
        </button>
      ))}
    </div>
  )
}
