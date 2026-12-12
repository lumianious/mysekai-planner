import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '@fontsource/nunito/700.css'
import '@fontsource/m-plus-rounded-1c/800.css'
import { loadFixtureSpatialMetadata } from './spatial/fixtureSpatialMetadata'

const root = document.getElementById('root')!
root.setAttribute('role', 'status')
root.setAttribute('aria-live', 'polite')
root.textContent = '正在加载空间规则与家具目录…'

async function startApplication(): Promise<void> {
  await loadFixtureSpatialMetadata()

  const [fixtures, scene, store, { default: App }] = await Promise.all([
    import('./data/fixtures'),
    import('./spatial/scene'),
    import('./stores/editorStore'),
    import('./App'),
  ])

  scene.registerSpatialFixtures(new Map(fixtures.PINNED_FIXTURES.map((fixture) => [fixture.id, fixture])))
  await store.useEditorStore.persist.rehydrate()
  if (import.meta.env.DEV && import.meta.env.MODE === 'planner') {
    try {
      const { installPlanner } = await import('./agent/browser')
      await installPlanner()
    } catch (error) {
      root.setAttribute('role', 'alert')
      root.textContent = `无法打开本地布局。请检查布局文件后刷新。 ${error instanceof Error ? error.message : error}`
      return
    }
  }
  root.removeAttribute('role')
  root.removeAttribute('aria-live')
  root.replaceChildren()
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void startApplication().catch(() => {
  root.removeAttribute('role')
  root.removeAttribute('aria-live')
  root.textContent = ''
  const message = document.createElement('main')
  message.setAttribute('role', 'alert')
  message.className = 'p-6 text-primary'
  const heading = document.createElement('h1')
  heading.textContent = '启动数据尚未加载'
  const detail = document.createElement('p')
  detail.textContent = '为避免误改设计，本地保存数据尚未打开。请检查连接后重试。'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '重新加载'
  retry.onclick = () => window.location.reload()
  message.append(heading, detail, retry)
  root.append(message)
})
