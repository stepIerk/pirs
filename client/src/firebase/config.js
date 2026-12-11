import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
} from 'firebase/firestore'

// Конфиг Firebase — ТОЛЬКО из переменных окружения (см. client/.env.example
// и SETUP.md в корне репозитория). Никаких захардкоженных проектов:
// один и тот же код работает с любым проектом сменой .env.local / секретов CI.
export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

// Пока конфиг не вставлен — приложение работает на локальном schedule.json
// (fallback-режим), не падая на попытках обратиться к Firebase.
export const firebaseReady = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId)

let app = null
let auth = null
let db = null

if (firebaseReady) {
  app = initializeApp(firebaseConfig)
  auth = getAuth(app)
  /* Персистентный кэш (IndexedDB) вместо дефолтного in-memory:
     - без интернета (и после перезагрузки страницы) данные Firestore
       рендерятся из локального кэша, потом тихо обновляются с сервера;
     - несколько вкладок разделяют один кэш (persistentMultipleTabManager);
     - при недоступности IndexedDB (приватный режим, квота) SDK сам
       откатывается на memory-cache — приложение не падает. */
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  })
}

/* firebase/storage НЕ подключаем: вложения (конспекты) загружаются напрямую
   в Yandex Object Storage через pre-signed URL (см. yandexStorage.js),
   а SDK Storage весит заметно больше 100 КБ и попал бы в стартовый бандл
   впустую — первый рендер на медленной мобильной сети из-за этого
   задерживался на долгие секунды. */

export { app, auth, db }
