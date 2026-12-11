/**
 * Клиент для Yandex Object Storage через pre-signed URL.
 * Ключи хранятся в Yandex Cloud Function (VITE_PRESIGNER_URL — её публичный адрес),
 * на сайт попадают только временные ссылки.
 *
 * Адаптер хранилища: вызывающий код знает только про uploadNoteFile/deleteNoteFile.
 * При переезде на Firebase Blaze реализация поменяется на Storage SDK,
 * интерфейс и страницы не затронуты. Старые файлы группы 118 (ключи notes/...)
 * продолжают работать: их URL сохранён в документах, удаление на стороне
 * функции разрешено legacy-ролям.
 */
const PRESIGNER_URL = String(import.meta.env.VITE_PRESIGNER_URL ?? '').replace(/\/+$/, '')

export const yandexReady = Boolean(PRESIGNER_URL)

export const MAX_NOTE_SIZE = 25 * 1024 * 1024 // 25 МБ

async function callPresigner(payload) {
  const res = await fetch(`${PRESIGNER_URL}/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Служба хранилища недоступна')
  return data
}

/**
 * Загружает файл в Yandex Object Storage под префикс группы:
 * groups/{groupId}/notes/... (проверяется функцией по ID-токену).
 * Возвращает { key, publicUrl }.
 */
export async function uploadNoteFile(file, { groupId, idToken } = {}) {
  if (!yandexReady) throw new Error('Хранилище не настроено (VITE_PRESIGNER_URL)')
  if (!groupId) throw new Error('Не выбрана группа')
  if (!idToken) throw new Error('Требуется вход')
  const contentType = file.type || 'application/octet-stream'
  const { url, key, publicUrl } = await callPresigner({
    action: 'put', groupId, idToken, fileName: file.name, contentType,
  })
  const upload = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': contentType },
    body: file,
  })
  if (!upload.ok) throw new Error('Не удалось загрузить файл в хранилище')
  return { key, publicUrl }
}

/** Совместимость со старым именем, если где-то ещё импортируется. */
export const uploadToYandex = uploadNoteFile

/**
 * Удаляет файл из Yandex Object Storage. Доступно только админу/старосте
 * именно этой группы — функцию вызывает с Firebase ID-токеном, она
 * проверяет членство и роль и выдаёт pre-signed DELETE URL.
 */
export async function deleteNoteFile(storagePath, { groupId, idToken } = {}) {
  const { url } = await callPresigner({ action: 'delete', groupId, key: storagePath, idToken })
  const del = await fetch(url, { method: 'DELETE' })
  if (!del.ok) throw new Error('Не удалось удалить файл из хранилища')
}

export const deleteFromYandex = deleteNoteFile

/**
 * Просит серверную функцию разослать push участникам группы (FCM).
 * Best-effort: лента уведомлений уже записана клиентом в Firestore,
 * отсутствие push-настройки на сервере не должно ломать событие.
 */
export async function sendGroupPush({ groupId, type, title, body, link, idToken }) {
  if (!yandexReady || !idToken) return { skipped: true }
  return callPresigner({ action: 'notify', groupId, type, title, body, link, idToken })
}
