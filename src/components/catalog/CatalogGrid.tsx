// ======== 虚拟化缩略图网格 ========
// INPUT: filteredFixtures, activeFixtureId, mainGenres?（仅搜索激活时传入，用于渲染面包屑）, columns
// OUTPUT: 使用 TanStack Virtual 的 2/3 列虚拟化网格；搜索时显示主分类面包屑
// POS: src/components/catalog/CatalogGrid.tsx — 家具缩略图虚拟滚动列表

import { useMemo, useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import * as Tooltip from '@radix-ui/react-tooltip'
import type { Fixture, FixtureMainGenre } from '../../types/editor'
import { CatalogItem } from './CatalogItem'
import { getCategoryDisplayName } from './genreLabels'

interface CatalogGridProps {
  fixtures: Fixture[]
  activeFixtureId: number | null
  mainGenres?: FixtureMainGenre[]
  columns?: 2 | 3
  onFixtureChoose?: () => void
}

export function CatalogGrid({
  fixtures,
  activeFixtureId,
  mainGenres,
  columns = 3,
  onFixtureChoose,
}: CatalogGridProps) {
  const mainGenreNameById = useMemo(() => {
    if (!mainGenres) return null
    const m = new Map<number, string>()
    for (const g of mainGenres) m.set(g.id, getCategoryDisplayName(g.name))
    return m
  }, [mainGenres])
  const parentRef = useRef<HTMLDivElement>(null)
  const rowCount = Math.ceil(fixtures.length / columns)

  const isTestEnv =
    typeof window !== 'undefined' && typeof process !== 'undefined' &&
    process.env?.NODE_ENV === 'test'
  const rowHeight = columns === 3 ? 80 : 108
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => rowHeight,
    overscan: 5,
    initialRect: { width: 256, height: 740 },
    ...(isTestEnv
      ? {
          observeElementRect: (_instance, cb) => {
            cb({ width: 248, height: 680 })
            return () => {}
          },
        }
      : {}),
  })

  return (
    <Tooltip.Provider delayDuration={350}>
      <div
        ref={parentRef}
        className="workspace-catalog-scroll"
      >
        <div
          style={{
            height: virtualizer.getTotalSize(),
            position: 'relative',
            width: '100%',
          }}
        >
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const startIdx = virtualRow.index * columns
            const rowFixtures = fixtures.slice(startIdx, startIdx + columns)

            return (
              <div
                key={virtualRow.key}
                style={{
                  position: 'absolute',
                  top: virtualRow.start,
                  width: '100%',
                  height: rowHeight,
                }}
              >
                <div className={`workspace-catalog-grid-row cols-${columns}`}>
                  {rowFixtures.map((fixture) => (
                    <CatalogItem
                      key={fixture.id}
                      fixture={fixture}
                      isActive={fixture.id === activeFixtureId}
                      compact={columns === 3}
                      breadcrumbMainGenreName={
                        mainGenreNameById?.get(
                          fixture.mysekaiFixtureMainGenreId,
                        ) ?? null
                      }
                      onChoose={onFixtureChoose}
                    />
                  ))}
                </div>
              </div>
            )
          })}
        </div>

        <p className="workspace-grid-count">
          共 {fixtures.length} 件 · 悬停按 1–9 放入快捷栏
        </p>
      </div>
    </Tooltip.Provider>
  )
}
