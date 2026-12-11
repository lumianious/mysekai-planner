// ======== 目录搜索输入框 ========
// INPUT: value, onChange 回调
// OUTPUT: 带图标的搜索输入框（圆角白底 + 天蓝聚焦高亮）
// POS: src/components/catalog/CatalogSearch.tsx — 家具名搜索

import { Search, X } from 'lucide-react'

interface CatalogSearchProps {
  value: string
  onChange: (value: string) => void
}

export function CatalogSearch({ value, onChange }: CatalogSearchProps) {
  return (
    <div className="relative">
      <Search
        size={15}
        className="absolute pointer-events-none"
        style={{
          left: 11,
          top: '50%',
          transform: 'translateY(-50%)',
          color: '#7c94b3',
        }}
      />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="搜索家具名称…"
        className="w-full outline-none transition"
        style={{
          height: 38,
          background: 'rgba(255, 255, 255, 0.92)',
          border: '1px solid rgba(55, 84, 130, 0.14)',
          borderRadius: 14,
          padding: '0 32px 0 32px',
          fontFamily: "'Nunito', 'M PLUS Rounded 1c', system-ui, sans-serif",
          fontWeight: 700,
          fontSize: 12,
          color: '#1f3556',
        }}
      />
      {value.length > 0 && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="absolute"
          style={{
            right: 8,
            top: '50%',
            transform: 'translateY(-50%)',
            color: '#4f6a8e',
            background: 'transparent',
            border: 'none',
            cursor: 'pointer',
            padding: 4,
            display: 'flex',
          }}
          aria-label="清除搜索"
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}
