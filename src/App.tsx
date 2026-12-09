// ======== 应用根组件 ========
// INPUT: editorStore.isEditorReady
// OUTPUT: 欢迎界面 / 编辑器布局；挂载 Toaster
// POS: src/App.tsx — 应用入口视图路由

import { Toaster } from 'sonner'
import { useEditorStore } from './stores/editorStore'
import { WelcomeScreen } from './components/welcome/WelcomeScreen'
import { EditorLayout } from './components/layout/EditorLayout'
import { SaveRecoveryPanel } from './components/chrome/SaveRecoveryPanel'

function App() {
  const isEditorReady = useEditorStore((s) => s.isEditorReady)

  return (
    <div className="h-screen bg-surface text-primary">
      {isEditorReady ? <EditorLayout /> : <WelcomeScreen />}
      <SaveRecoveryPanel />
      <Toaster position="bottom-center" richColors />
    </div>
  )
}

export default App
