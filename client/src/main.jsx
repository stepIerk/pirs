import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'motion/react'
import './index.css'
import App from './App.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { firebaseConfig } from './firebase/config'
import { ThemeProvider } from './context/ThemeContext.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </ThemeProvider>
    </MotionConfig>
  </StrictMode>,
)

// Регистрация service worker (только в продакшене) — офлайн-работа и установка как приложение
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // Конфиг FCM передаём в SW query-параметрами: public/sw.js не обрабатывается Vite
    const params = new URLSearchParams(firebaseConfig)
    const swUrl = firebaseConfig.apiKey ? `${import.meta.env.BASE_URL}sw.js?${params}` : `${import.meta.env.BASE_URL}sw.js`
    navigator.serviceWorker.register(swUrl).catch((err) => {
      console.error('Service worker registration failed:', err)
    })
  })
}
