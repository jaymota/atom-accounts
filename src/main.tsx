import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/poppins/400.css'
import '@fontsource/poppins/600.css'
import '@fontsource/poppins/700.css'
import '@fontsource/prompt/400.css'
import '@fontsource/prompt/500.css'
import '@fontsource/prompt/600.css'
import './index.css'
import App from './App.tsx'
import { isUpdateError, reloadForUpdate } from './lib/update'

window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadForUpdate() })
window.addEventListener('unhandledrejection', (e) => {
  if (isUpdateError(e.reason)) reloadForUpdate()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
