// ======== localStorage Key 常量 ========
// INPUT: (none)
// OUTPUT: 设计自动保存的 localStorage 键名
// POS: src/persistence/storageKey.ts — 被 editorStore persist 中间件引用

export const LOCAL_LAYOUT = import.meta.env.DEV && import.meta.env.MODE === 'planner'
  ? new URLSearchParams(window.location.search).get('layout')
  : null
export const LAYOUT_SUFFIX = LOCAL_LAYOUT ? `:layout:${LOCAL_LAYOUT}` : ''
export const DESIGN_STORAGE_KEY = 'mysekai:design:v1' + LAYOUT_SUFFIX
