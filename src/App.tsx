// ======== 应用根组件 ========
// INPUT: editorStore.isEditorReady
// OUTPUT: 欢迎界面 / 编辑器布局；挂载 Toaster
// POS: src/App.tsx — 应用入口视图路由

import { useEffect, useState, type ComponentType } from 'react'
import { Toaster } from 'sonner'
import { useEditorStore } from './stores/editorStore'
import { WelcomeScreen } from './components/welcome/WelcomeScreen'
import { SaveRecoveryPanel } from './components/chrome/SaveRecoveryPanel'

function EditorLoadGate() {
  const [EditorLayout, setEditorLayout] = useState<ComponentType | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true

    import('./components/layout/EditorLayout')
      .then(({ EditorLayout: loadedEditor }) => {
        if (active) setEditorLayout(() => loadedEditor)
      })
      .catch(() => {
        if (active) setFailed(true)
      })

    return () => { active = false }
  }, [])

  if (failed) {
    return (
      <main className="p-6 text-primary" role="alert">
        <h1>空间编辑器加载失败</h1>
        <p>请检查连接后重试。</p>
        <button type="button" onClick={() => window.location.reload()}>重新加载</button>
      </main>
    )
  }

  if (!EditorLayout) {
    return <main className="p-6 text-primary" role="status">正在加载空间编辑器…</main>
  }

  return <EditorLayout />
}

function App() {
  const isEditorReady = useEditorStore((s) => s.isEditorReady)

  return (
    <div className="h-screen bg-surface text-primary">
      {isEditorReady ? <EditorLoadGate /> : <WelcomeScreen />}
      <SaveRecoveryPanel />
      <Toaster position="bottom-center" richColors />
    </div>
  )
}

export default App
