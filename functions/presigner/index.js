/**
 * Yandex Cloud Function: pre-signed URL для Yandex Object Storage
 * + серверная рассылка web-push (FCM HTTP v1).
 *
 * Статические ключи Object Storage хранятся в переменных окружения ФУНКЦИИ
 * (YA_ACCESS_KEY_ID, YA_SECRET_ACCESS_KEY) и никогда не попадают на сайт.
 *
 * API (POST, JSON):
 *   { action: 'put', groupId, idToken, fileName, contentType } → { url, key, publicUrl }
 *     — pre-signed PUT на 10 минут, только члену группы groupId;
 *       ключ: groups/{groupId}/notes/<ts>-<имя>.
 *   { action: 'put-public', idToken, fileName, contentType } → { url, key, publicUrl }
 *     — публичная библиотека: только подтверждённый email;
 *       ключ: public/materials/{uid}/<ts>-<имя>.
 *   { action: 'acl-public', key, idToken } → { ok }
 *     — серверно ставит ACL public-read (pre-sign с x-amz-acl ломается
 *       о подпись заголовков в Yandex S3).
 *   { action: 'get', key, idToken } → { url }
 *     — pre-signed GET на час: groups/{gid}/notes/... только члену группы;
 *       публичный префикс — любому авторизованному. Групповые файлы прямых
 *       URL не имеют в принципе.
 *   { action: 'share', id, dir: 'to-faculty'|'to-group', groupId?, idToken }
 *     — серверное копирование файлов материала между префиксом группы
 *       и публичным (смена видимости); оригинал удаляется. Только автору
 *       материала или админу приложения; to-group — члену целевой группы.
 *   { action: 'delete-public', key, idToken } → { url }
 *     — pre-signed DELETE публичного файла: автору или админу приложения.
 *
 *   { action: 'delete-group-files', groupId, idToken } → { deleted }
 *     — удаляет все объекты префикса группы (groups/{groupId}/notes/...):
 *       только администратору группы; вызывается при удалении группы.
 *   { action: 'delete', groupId, key, idToken } → { url }
 *     — pre-signed DELETE только админу/старосте этой группы.
 *       Legacy-ключи notes/... (файлы старой группы 118) удаляют
 *       legacy-админ/староста — файлы не переезжали при миграции.
 *
 *   { action: 'notify', groupId, type, title, body, link, idToken } → { sent, failed, skipped? }
 *     — push участникам группы по FCM. Токены и настройки читает функция,
 *       список получателей клиент не задаёт. Требуется env
 *       FCM_SERVICE_ACCOUNT_JSON (JSON сервис-аккаунта Firebase);
 *       без него возвращает skipped (ленту пишет клиент в Firestore).
 */

import { createSign } from 'node:crypto'
import { S3Client, PutObjectCommand, DeleteObjectCommand, PutObjectAclCommand, ListObjectsV2Command, DeleteObjectsCommand, GetObjectCommand, CopyObjectCommand } from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Private-Network': 'true',
  'Content-Type': 'application/json',
}

const PRESIGN_TTL = 600 // 10 минут
const MAX_KEY_LEN = 300
const GROUP_ID_RE = /^[a-z0-9][a-z0-9-]{2,80}$/
const ALLOWED_EXTENSIONS = new Set([
  'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'txt', 'md',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'rtf', 'odt', 'ods', 'odp',
])
const NOTIFY_TYPES = new Set(['homework', 'schedule', 'notes', 'links', 'attendance'])

const response = (statusCode, payload) => ({
  statusCode,
  headers: CORS_HEADERS,
  body: JSON.stringify(payload),
})

let s3 = null

function getS3() {
  if (s3) return s3
  const { YA_ACCESS_KEY_ID, YA_SECRET_ACCESS_KEY } = process.env
  if (!YA_ACCESS_KEY_ID || !YA_SECRET_ACCESS_KEY) {
    throw new Error('S3 credentials не настроены (env функции)')
  }
  s3 = new S3Client({
    region: 'ru-central1',
    endpoint: 'https://storage.yandexcloud.net',
    credentials: {
      accessKeyId: YA_ACCESS_KEY_ID,
      secretAccessKey: YA_SECRET_ACCESS_KEY,
    },
    // S3-совместимый провайдер: без этих опций SDK может добавить
    // x-amz-checksum-*/параметры в подписанный URL, от которых Yandex
    // Object Storage отвечает 400.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return s3
}

/** Имя файла → безопасное имя объекта (сохраняем расширение и кириллицу) */
const safeFileName = (name) => {
  const cleaned = String(name ?? 'file')
    .replace(/[^\w.\-А-Яа-яЁё ]+/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
  return (cleaned || 'file').slice(-120)
}

const publicUrlOf = (key) =>
  `https://storage.yandexcloud.net/${process.env.YA_BUCKET}/${key}`

/** Проверка Firebase ID-токена через Identity Toolkit (Web API key — публичный) */
async function verifyIdToken(idToken) {
  if (!idToken || !process.env.FIREBASE_API_KEY) return null
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${process.env.FIREBASE_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      },
    )
    if (!res.ok) return null
    const data = await res.json()
    const user = data.users?.[0]
    return user?.localId ? { uid: user.localId, email: user.email ?? null, emailVerified: user.emailVerified === true } : null
  } catch (err) {
    console.error('verifyIdToken:', err)
    return null
  }
}

const firestoreBase = () =>
  `https://firestore.googleapis.com/v1/projects/${process.env.FIREBASE_PROJECT_ID}` +
  `/databases/(default)/documents`

/**
 * Документ Firestore REST с токеном самого пользователя.
 * Возвращает null если документа нет/нет доступа, иначе data.fields.
 */
async function readDocWithUserToken(idToken, docPath) {
  try {
    const res = await fetch(`${firestoreBase()}/${docPath}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    })
    if (!res.ok) return null
    const data = await res.json()
    return data.fields ?? {}
  } catch (err) {
    console.error(`readDoc(${docPath}):`, err)
    return null
  }
}

/** Роль пользователя в группе: 'admin' | 'leader' | 'student' | null */
async function groupRole(idToken, groupId, uid) {
  const fields = await readDocWithUserToken(idToken, `groups/${groupId}/members/${uid}`)
  return fields?.role?.stringValue ?? null
}

function hasLegacyRole(idToken, uid, role) {
  return readDocWithUserToken(idToken, `${role}/${uid}`)
}

/* ------------------------- FCM HTTP v1 (сервис-аккаунт) ------------------------- */

let cachedAccessToken = null
let cachedAccessTokenExpiresAt = 0

async function googleAccessToken(serviceAccount) {
  const now = Math.floor(Date.now() / 1000)
  if (cachedAccessToken && cachedAccessTokenExpiresAt > now + 60) return cachedAccessToken
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const claim = Buffer.from(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url')
  const unsigned = `${header}.${claim}`
  const signer = createSign('RSA-SHA256')
  signer.update(unsigned)
  const signature = signer.sign(String(serviceAccount.private_key).replace(/\\n/g, '\n')).toString('base64url')
  const assertion = `${unsigned}.${signature}`
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  })
  if (!res.ok) throw new Error(`Google token exchange: HTTP ${res.status}`)
  const data = await res.json()
  cachedAccessToken = data.access_token
  cachedAccessTokenExpiresAt = now + (data.expires_in ?? 3600)
  return cachedAccessToken
}

function parseServiceAccount() {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

/** Коллекция Firestore REST с сервис-токеном: [{ id, fields }] */
async function listCollectionWithSaToken(accessToken, parentPath) {
  const url = `${firestoreBase()}/${parentPath}?pageSize=300`
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
  if (!res.ok) throw new Error(`Firestore list ${parentPath}: HTTP ${res.status}`)
  const data = await res.json()
  return (data.documents ?? []).map((d) => ({
    id: d.name.split('/').pop(),
    fields: d.fields ?? {},
  }))
}

async function sendPushToTokens(accessToken, projectId, tokens, message) {
  let sent = 0
  let failed = 0
  for (const token of tokens) {
    try {
      const res = await fetch(
        `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message: { ...message, token } }),
        },
      )
      if (res.ok) sent += 1
      else { failed += 1; console.error('FCM send:', res.status, await res.text()) }
    } catch (err) {
      failed += 1
      console.error('FCM send error:', err)
    }
  }
  return { sent, failed }
}

/* ------------------------ Yandex Cloud Functions handler ------------------------ */

export const handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' }
  }
  if (event.httpMethod !== 'POST') {
    return response(405, { error: 'Метод не поддерживается' })
  }

  let body
  try {
    body = JSON.parse(event.isBase64Encoded
      ? Buffer.from(event.body, 'base64').toString('utf8')
      : event.body)
  } catch {
    return response(400, { error: 'Некорректный JSON' })
  }

  const bucket = process.env.YA_BUCKET
  if (!bucket) return response(500, { error: 'YA_BUCKET не настроен' })

  /* ----------------- Публичные материалы библиотеки ----------------- */
  if (body.action === 'put-public' || body.action === 'delete-public' || body.action === 'acl-public') {
    const identity = await verifyIdToken(body.idToken)
    if (!identity) return response(401, { error: 'Требуется вход' })

    if (body.action === 'put-public') {
      if (!identity.emailVerified) return response(403, { error: 'Публично загружать можно только с подтверждённым email' })
      const fileName = safeFileName(body.fileName)
      const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        return response(400, { error: 'Файл такого типа загружать нельзя' })
      }
      const key = `public/materials/${identity.uid}/${Date.now()}-${fileName}`
      if (key.length > MAX_KEY_LEN) return response(400, { error: 'Слишком длинное имя файла' })
      const contentType = String(body.contentType || 'application/octet-stream').slice(0, 100)
      const url = await getSignedUrl(
        getS3(),
        new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
        { expiresIn: PRESIGN_TTL },
      )
      return response(200, { url, key, publicUrl: publicUrlOf(key) })
    }

    const key = String(body.key || '')
    if (key.includes('..') || key.length > MAX_KEY_LEN) {
      return response(400, { error: 'Некорректный путь объекта' })
    }
    const allowed = key.startsWith(`public/materials/${identity.uid}/`)
      || Boolean(await hasLegacyRole(body.idToken, identity.uid, 'admins'))
    if (!allowed) return response(403, { error: 'Удаление доступно только автору или администратору приложения' })

    if (body.action === 'acl-public') {
      // Исполняем серверно: pre-signed PUT с x-amz-acl не работает — SDK
      // presigner выносит заголовок из подписи, и Yandex режет запрос
      // («headers present in the request which were not signed»).
      // У ключа функции прав достаточно (ту же учётку использует
      // delete-group-files).
      try {
        await getS3().send(new PutObjectAclCommand({ Bucket: bucket, Key: key, ACL: 'public-read' }))
        return response(200, { ok: true })
      } catch (err) {
        return response(500, { error: `Установка ACL не удалась: ${err.message}` })
      }
    }

    const url = await getSignedUrl(
      getS3(),
      new DeleteObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn: PRESIGN_TTL },
    )
    return response(200, { url })
  }

  /* ------- Pre-signed GET файла (групповые файлы прямых URL не имеют) -------
     Ключ groups/{gid}/notes/... — только члену группы (роль по REST с токеном
     пользователя); public/materials/... — любому авторизованному (факультетские
     файлы и так читаются по прямой ссылке). Срок — час: длинное чтение/PDF. */
  if (body.action === 'get') {
    const identity = await verifyIdToken(body.idToken)
    if (!identity) return response(401, { error: 'Требуется вход' })
    const key = String(body.key || '')
    if (key.includes('..') || key.length > MAX_KEY_LEN) {
      return response(400, { error: 'Некорректный путь объекта' })
    }
    const groupMatch = /^groups\/([a-z0-9][a-z0-9-]{2,80})\/notes\//.exec(key)
    if (groupMatch) {
      const role = await groupRole(body.idToken, groupMatch[1], identity.uid)
      if (!role) return response(403, { error: 'Файл доступен только участникам группы' })
    } else if (!/^public\/materials\/[^/]+\//.test(key)) {
      return response(400, { error: 'Ключ вне разрешённых префиксов' })
    }
    const url = await getSignedUrl(
      getS3(),
      new GetObjectCommand({ Bucket: bucket, Key: key }),
      { expiresIn: 3600 },
    )
    return response(200, { url })
  }

  /* ------- Смена видимости материала: серверное копирование файла -------
     to-faculty: groups/{gid}/notes/... → public/materials/{uid}/... (+ACL),
     оригинал удаляется. to-group: обратно в префикс группы (только члену).
     Документ правит клиент после успешного копирования. */
  if (body.action === 'share') {
    const identity = await verifyIdToken(body.idToken)
    if (!identity) return response(401, { error: 'Требуется вход' })
    const id = String(body.id || '')
    if (!/^[A-Za-z0-9_-]+$/.test(id)) return response(400, { error: 'Некорректный id материала' })

    const fields = await readDocWithUserToken(body.idToken, `publicMaterials/${id}`)
    if (!fields) return response(403, { error: 'Материал не найден или нет доступа' })
    const isAuthor = fields.authorId?.stringValue === identity.uid
    const isAdmin = Boolean(await hasLegacyRole(body.idToken, identity.uid, 'admins'))
    if (!isAuthor && !isAdmin) return response(403, { error: 'Менять видимость может автор или администратор' })
    const visibility = fields.visibility?.stringValue ?? ''

    const pathOf = (k) => fields[k]?.stringValue ?? null
    const ts = Date.now()
    const copyAndDelete = async (from, to) => {
      if (!from) return null
      await getS3().send(new CopyObjectCommand({
        Bucket: bucket,
        CopySource: `/${bucket}/${from}`,
        Key: to,
      }))
      if (to.startsWith('public/')) {
        await getS3().send(new PutObjectAclCommand({ Bucket: bucket, Key: to, ACL: 'public-read' }))
      }
      await getS3().send(new DeleteObjectCommand({ Bucket: bucket, Key: from }))
      return to
    }

    if (body.dir === 'to-faculty') {
      if (visibility !== 'group') return response(400, { error: 'Материал не является групповым' })
      const out = {}
      for (const field of ['storagePath', 'cardsPath', 'testPath']) {
        const from = pathOf(field)
        out[field] = from
          ? await copyAndDelete(from, `public/materials/${identity.uid}/${ts}-${from.split('/').pop()}`)
          : null
      }
      return response(200, {
        storagePath: out.storagePath,
        cardsPath: out.cardsPath,
        testPath: out.testPath,
        url: out.storagePath ? publicUrlOf(out.storagePath) : null,
        cardsUrl: out.cardsPath ? publicUrlOf(out.cardsPath) : null,
        testUrl: out.testPath ? publicUrlOf(out.testPath) : null,
      })
    }

    if (body.dir === 'to-group') {
      const gid = String(body.groupId || '')
      if (!GROUP_ID_RE.test(gid)) return response(400, { error: 'Некорректный groupId' })
      if (visibility !== 'faculty') return response(400, { error: 'Материал не является факультетским' })
      const role = await groupRole(body.idToken, gid, identity.uid)
      if (!role) return response(403, { error: 'Вы не состоите в этой группе' })
      const out = {}
      for (const field of ['storagePath', 'cardsPath', 'testPath']) {
        const from = pathOf(field)
        out[field] = from
          ? await copyAndDelete(from, `groups/${gid}/notes/${ts}-${from.split('/').pop()}`)
          : null
      }
      return response(200, {
        storagePath: out.storagePath,
        cardsPath: out.cardsPath,
        testPath: out.testPath,
        url: null,
        cardsUrl: null,
        testUrl: null,
      })
    }

    return response(400, { error: 'Неизвестное направление' })
  }

  const groupId = String(body.groupId ?? '')
  if (!GROUP_ID_RE.test(groupId)) return response(400, { error: 'Некорректный groupId' })

  try {
    /* ----------------- pre-signed PUT (только член группы) ----------------- */
    if (body.action === 'put') {
      const identity = await verifyIdToken(body.idToken)
      if (!identity) return response(401, { error: 'Требуется вход' })
      const role = await groupRole(body.idToken, groupId, identity.uid)
      if (!role) return response(403, { error: 'Вы не состоите в этой группе' })

      const fileName = safeFileName(body.fileName)
      const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        return response(400, { error: 'Файл такого типа загружать нельзя' })
      }
      const key = `groups/${groupId}/notes/${Date.now()}-${fileName}`
      if (key.length > MAX_KEY_LEN) return response(400, { error: 'Слишком длинное имя файла' })

      const contentType = String(body.contentType || 'application/octet-stream').slice(0, 100)
      const url = await getSignedUrl(
        getS3(),
        new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType }),
        { expiresIn: PRESIGN_TTL },
      )
      return response(200, { url, key, publicUrl: publicUrlOf(key) })
    }

    /* ----------------- pre-signed DELETE (admin/leader группы) ----------------- */
    if (body.action === 'delete') {
      const identity = await verifyIdToken(body.idToken)
      if (!identity) return response(401, { error: 'Требуется вход' })

      const key = String(body.key || '')
      if (key.includes('..') || key.length > MAX_KEY_LEN) {
        return response(400, { error: 'Некорректный путь объекта' })
      }

      let allowed = false
      if (key.startsWith(`groups/${groupId}/notes/`)) {
        const role = await groupRole(body.idToken, groupId, identity.uid)
        allowed = role === 'admin' || role === 'leader'
      } else if (key.startsWith('notes/')) {
        // Legacy-файлы старой группы 118 (не переезжали при миграции)
        allowed = Boolean(
          (await hasLegacyRole(body.idToken, identity.uid, 'leaders')) ||
          (await hasLegacyRole(body.idToken, identity.uid, 'admins')),
        )
      }
      if (!allowed) return response(403, { error: 'Удаление доступно только администратору или старосте группы' })

      const url = await getSignedUrl(
        getS3(),
        new DeleteObjectCommand({ Bucket: bucket, Key: key }),
        { expiresIn: PRESIGN_TTL },
      )
      return response(200, { url })
    }

    /* ----------------- push-рассылка участникам группы (FCM) ----------------- */
    if (body.action === 'notify') {
      const identity = await verifyIdToken(body.idToken)
      if (!identity) return response(401, { error: 'Требуется вход' })
      const role = await groupRole(body.idToken, groupId, identity.uid)
      if (!role) return response(403, { error: 'Вы не состоите в этой группе' })

      const type = String(body.type ?? '')
      const title = String(body.title ?? '').slice(0, 120)
      const text = String(body.body ?? '').slice(0, 300)
      const link = String(body.link ?? `/g/${groupId}`).slice(0, 300)
      if (!NOTIFY_TYPES.has(type) || !title) return response(400, { error: 'Некорректное уведомление' })

      const serviceAccount = parseServiceAccount()
      if (!serviceAccount) return response(200, { skipped: 'push-not-configured', sent: 0, failed: 0 })

      const accessToken = await googleAccessToken(serviceAccount)
      const projectId = serviceAccount.project_id || process.env.FIREBASE_PROJECT_ID
      const members = await listCollectionWithSaToken(accessToken, `groups/${groupId}/members`)
      const tokens = []
      for (const member of members) {
        if (member.id === identity.uid) continue
        const prefs = member.fields.notifPrefs?.mapValue?.fields ?? {}
        if (prefs[type]?.booleanValue === false) continue
        const devices = await listCollectionWithSaToken(accessToken, `users/${member.id}/devices`)
        for (const device of devices) {
          if (device.fields.enabled?.booleanValue === false) continue
          const token = device.fields.token?.stringValue
          if (token) tokens.push(token)
        }
      }
      if (!tokens.length) return response(200, { sent: 0, failed: 0, skipped: 'no-tokens' })
      const result = await sendPushToTokens(accessToken, projectId, tokens, {
        notification: { title, body: text },
        data: { title, body: text, link, type, groupId },
        webpush: { fcm_options: { link: `${process.env.APP_BASE_URL ?? ''}${link}` } },
      })
      return response(200, result)
    }

    /* --------- Удаление всех файлов группы (только админ группы) --------- */
    if (body.action === 'delete-group-files') {
      const identity = await verifyIdToken(body.idToken)
      if (!identity) return response(401, { error: 'Требуется вход' })
      const role = await groupRole(body.idToken, groupId, identity.uid)
      if (role !== 'admin') return response(403, { error: 'Удаление файлов группы доступно только её администратору' })

      const prefix = `groups/${groupId}/notes/`
      let deleted = 0
      let continuationToken
      // Потолок страниц: 50 × 1000 объектов — с запасом на любую группу,
      // защита от бесконечного цикла при странностях листинга.
      for (let page = 0; page < 50; page += 1) {
        const listed = await getS3().send(new ListObjectsV2Command({
          Bucket: bucket, Prefix: prefix, ContinuationToken: continuationToken, MaxKeys: 1000,
        }))
        const keys = (listed.Contents ?? []).map((item) => item.Key).filter(Boolean)
        if (keys.length) {
          await getS3().send(new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
          }))
          deleted += keys.length
        }
        if (!listed.IsTruncated) break
        continuationToken = listed.NextContinuationToken
        if (!continuationToken) break
      }
      return response(200, { deleted, prefix })
    }

    return response(400, { error: 'Неизвестное действие' })
  } catch (err) {
    console.error('handler:', err)
    return response(500, { error: err.message || 'Внутренняя ошибка' })
  }
}


//  ADMIN_EMAIL=... ADMIN_PASSWORD=... node client/scripts/import-obviously.mjs --apply