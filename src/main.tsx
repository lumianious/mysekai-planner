import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import '@fontsource/nunito/700.css'
import '@fontsource/m-plus-rounded-1c/800.css'
import App from './App'
import { PINNED_FIXTURES } from './data/fixtures'
import { loadFixtureSpatialMetadata } from './spatial/fixtureSpatialMetadata'
import { registerSpatialFixtures } from './spatial/scene'
import { useEditorStore } from './stores/editorStore'

const root = document.getElementById('root')!

async function startApplication(): Promise<void> {
  await loadFixtureSpatialMetadata()
  registerSpatialFixtures(new Map(PINNED_FIXTURES.map((fixture) => [fixture.id, fixture])))
  await useEditorStore.persist.rehydrate()
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void startApplication().catch(() => {
  root.textContent = ''
  const message = document.createElement('main')
  message.setAttribute('role', 'alert')
  message.className = 'p-6 text-primary'
  const heading = document.createElement('h1')
  heading.textContent = '空间规则数据尚未加载'
  const detail = document.createElement('p')
  detail.textContent = '为避免误改设计，本地保存数据尚未打开。请检查连接后重试。'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = '重新加载'
  retry.onclick = () => window.location.reload()
  message.append(heading, detail, retry)
  root.append(message)
})
