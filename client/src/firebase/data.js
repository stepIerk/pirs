import { useEffect, useMemo, useState } from 'react'
import { doc, collection, addDoc, deleteDoc, setDoc, updateDoc,
  getDoc, getDocs, query, where, orderBy, limit, startAfter, increment, arrayUnion,
  serverTimestamp, Timestamp, writeBatch,
} from 'firebase/firestore'
import { EmailAuthProvider, reauthenticateWithCredential } from 'firebase/auth'
import GithubSlugger from 'github-slugger'
import { db, auth } from './config'
import {
  DEFAULT_KEEP_ALIVE, DEFAULT_CACHE_TTL, patchStore, patchStoreIfExists, patchStoresByPrefix,
  useCachedQuery, useLiveQuery,
} from './liveStore'
import { addDays, fromISODate, startOfWeek, toISODate } from '../utils/dates'
import { useForceRepaint } from '../utils/useForceRepaint'
import { EMPTY_MATERIALS } from '../utils/materials'
import { useGroup } from '../context/GroupContext'
import { useAuth } from '../context/AuthContext'
import { LEGACY_GROUP_SLUG, DEFAULT_NOTIF_PREFS, emptyTemplate } from './groups'
import templateFallback from '../data/schedule.json'

/**
 * Слой данных мульти-группового приложения.
 *
 * Все коллекции живут внутри группы: groups/{groupId}/notes и т.д.
 * groupId берётся из GroupContext (маршрут /g/:groupId); для записей из
 * обработчиков он продублирован модульной переменной activeGroupId,
 * которую выставляет GroupLayout (записи всегда происходят внутри группы).
 *
 * Экономия чтений сохранена из одно-групповой версии: cache-first
 * расписание (TTL 15 минут), один listen на запрос (liveStore),
 * «горячее окно» ±14 дней с limit(400), TTL-кэш холодных дат.
 */

let activeGroupId = null
export function setActiveGroupId(gid) { activeGroupId = gid }
export function getActiveGroupId() { return activeGroupId }

function resolveGid(explicit) {
  return explicit || activeGroupId
}

const groupCol = (gid, name) => collection(db, 'groups', gid, name)
const groupDocRef = (gid, name, id) => doc(db, 'groups', gid, name, id)

/* ------------------------------------------------------------------ */
/*  Уведомления (лента): fan-out при событиях внутри группы            */
/* ------------------------------------------------------------------ */

/**
 * Пишет уведомления всем членам группы (кроме автора), у которых этот
 * тип не отключён в member.notifPrefs. Best-effort: сбой уведомлений
 * не должен ломать основную запись. На Spark без Cloud Functions
 * fan-out делает клиент автора; на Blaze это переедет в триггер.
 */
export async function notifyGroupMembers({ groupId, type, title, body, link }) {
  const gid = resolveGid(groupId)
  if (!db || !gid || !auth.currentUser) return
  try {
    const membersSnap = await getDocs(groupCol(gid, 'members'))
    const actorUid = auth.currentUser.uid
    const targets = membersSnap.docs
      .filter((d) => d.id !== actorUid)
      .filter((d) => {
        const prefs = { ...DEFAULT_NOTIF_PREFS, ...(d.data().notifPrefs ?? {}) }
        return prefs[type] !== false
      })
    if (!targets.length) return
    const batch = writeBatch(db)
    for (const memberDoc of targets) {
      const ref = doc(collection(db, 'users', memberDoc.id, 'notifications'))
      batch.set(ref, {
        groupId: gid,
        type,
        title,
        body: (body ?? '').slice(0, 300),
        link: link ?? `/g/${gid}`,
        actorUid,
        createdAt: serverTimestamp(),
        readAt: null,
      })
    }
    await batch.commit()
    // Push рассылает серверная функция (если настроен сервис-аккаунт FCM).
    try {
      const { sendGroupPush } = await import('./yandexStorage')
      const idToken = await auth.currentUser.getIdToken()
      await sendGroupPush({ groupId: gid, type, title, body, link, idToken })
    } catch (pushErr) {
      console.error('sendGroupPush:', pushErr)
    }
  } catch (err) {
    console.error('notifyGroupMembers:', err)
  }
}

function listFromSnap(snap) { return snap.docs.map((d) => ({ id: d.id, ...d.data() })) }
function datedFromSnap(snap) { return snap.docs.map((d) => ({ date: d.id, ...d.data() })) }

/** Лента уведомлений текущего пользователя. */
export function useNotifications(limitCount = 50) {
  const { user } = useAuth()
  const q = useMemo(() => (db && user
    ? query(collection(db, 'users', user.uid, 'notifications'), orderBy('createdAt', 'desc'), limit(limitCount))
    : null), [user, limitCount])
  return useLiveQuery(user ? `notif:${user.uid}:${limitCount}` : null, q, listFromSnap)
}

export function useUnreadNotificationsCount() {
  const { user } = useAuth()
  const q = useMemo(() => (db && user
    ? query(collection(db, 'users', user.uid, 'notifications'), limit(30))
    : null), [user])
  return useLiveQuery(
    user ? `notif-count:${user.uid}` : null, q,
    (snap) => snap.docs.filter((d) => !d.data().readAt).length, DEFAULT_KEEP_ALIVE, 0,
  )
}

export async function markNotificationRead(uid, id) {
  if (!db || !uid) return
  await updateDoc(doc(db, 'users', uid, 'notifications', id), { readAt: serverTimestamp() })
}

export async function markAllNotificationsRead(uid) {
  if (!db || !uid) return
  const snap = await getDocs(query(collection(db, 'users', uid, 'notifications'), where('readAt', '==', null), limit(50)))
  if (!snap.docs.length) return
  const batch = writeBatch(db)
  snap.docs.forEach((d) => batch.update(d.ref, { readAt: serverTimestamp() }))
  await batch.commit()
}

/** Настройки уведомлений участника в группе (поле notifPrefs документа members). */
export async function saveNotificationPrefs(groupId, uid, prefs) {
  const gid = resolveGid(groupId)
  if (!db || !gid || !uid) return
  await updateDoc(doc(db, 'groups', gid, 'members', uid), { notifPrefs: prefs })
}

/* ------------------------------------------------------------------ */
/*  Расписание: cache-first на группу                                  */
/* ------------------------------------------------------------------ */

const SCHEDULE_TTL = 15 * 60 * 1000

function emptyScheduleFor(gid) {
  return {
    template: gid === LEGACY_GROUP_SLUG ? templateFallback : emptyTemplate(),
    overrides: {},
    isFallback: true,
  }
}

/** per-group сторы расписания: gid -> состояние */
const scheduleStores = new Map()

function getScheduleStore(gid) {
  let store = scheduleStores.get(gid)
  if (!store) {
    // Инициализация из localStorage (модульный кэш между визитами в группу)
    let initial = emptyScheduleFor(gid)
    let fetchedAt = 0
    try {
      const raw = localStorage.getItem(`schedule-cache:${gid}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed?.template) {
          initial = { template: reviveTimestamps(parsed.template), overrides: reviveTimestamps(parsed.overrides ?? {}), isFallback: false }
          fetchedAt = parsed.savedAt ?? 0
        }
      }
    } catch { /* остаёмся на fallback */ }
    store = { ...initial, fetchedAt, inflight: null, listeners: new Set() }
    scheduleStores.set(gid, store)
  }
  return store
}

function reviveTimestamps(value) {
  if (Array.isArray(value)) return value.map(reviveTimestamps)
  if (value && typeof value === 'object') {
    if (value && typeof value.seconds === 'number' && typeof value.nanoseconds === 'number') {
      return new Timestamp(value.seconds, value.nanoseconds)
    }
    const out = {}
    for (const [key, val] of Object.entries(value)) out[key] = reviveTimestamps(val)
    return out
  }
  return value
}

function persistScheduleCache(gid, store) {
  try {
    localStorage.setItem(`schedule-cache:${gid}`, JSON.stringify({
      template: store.template, overrides: store.overrides, savedAt: store.fetchedAt,
    }))
  } catch { /* приватный режим / квота */ }
}

function notifySchedule(store) {
  for (const listener of store.listeners) listener()
}

function applyScheduleWrite(gid, mutation) {
  const store = getScheduleStore(gid)
  Object.assign(store, mutation(store))
  store.fetchedAt = 0
  persistScheduleCache(gid, store)
  notifySchedule(store)
  refreshSchedule(gid, { force: true })
}

export function refreshSchedule(gid, { force = false } = {}) {
  const groupId = resolveGid(gid)
  if (!db || !groupId) return
  const store = getScheduleStore(groupId)
  if (!force && Date.now() - store.fetchedAt < SCHEDULE_TTL) return
  if (store.inflight) return
  store.inflight = (async () => {
    try {
      const [templateSnap, overridesSnap] = await Promise.all([
        getDoc(doc(db, 'groups', groupId, 'schedule', 'template')),
        getDocs(groupCol(groupId, 'dayOverrides')),
      ])
      const overrides = {}
      overridesSnap.forEach((d) => { overrides[d.id] = d.data() })
      if (templateSnap.exists()) {
        store.template = templateSnap.data()
        store.overrides = overrides
        store.isFallback = false
      } else {
        store.overrides = overrides
      }
      store.fetchedAt = Date.now()
      persistScheduleCache(groupId, store)
      notifySchedule(store)
    } catch (err) {
      console.error('schedule refresh:', err)
    } finally {
      store.inflight = null
    }
  })()
}

export function useScheduleData() {
  const { groupId } = useGroup()
  const [, forceTick] = useState(0)
  const store = groupId ? getScheduleStore(groupId) : null
  useForceRepaint(store?.template)
  useForceRepaint(store?.overrides)
  useEffect(() => {
    if (!groupId) return undefined
    const s = getScheduleStore(groupId)
    const listener = () => forceTick((t) => t + 1)
    s.listeners.add(listener)
    refreshSchedule(groupId)
    return () => { s.listeners.delete(listener) }
  }, [groupId])
  if (!store) return { template: emptyTemplate(), overrides: {}, isFallback: true }
  return { template: store.template, overrides: store.overrides, isFallback: store.isFallback }
}

/** Метаданные группы + поля шапки расписания (синхронизирует оба документа). */
export async function saveGroupMeta(groupId, meta) {
  const gid = resolveGid(groupId)
  if (!db || !gid) return
  await updateDoc(doc(db, 'groups', gid), { ...meta, updatedAt: serverTimestamp() })
  const templateMeta = {}
  if (meta.groupName !== undefined) templateMeta.group = meta.groupName
  if (meta.courseLabel !== undefined) templateMeta.course = meta.courseLabel
  if (meta.title !== undefined) templateMeta.title = meta.title
  if (Object.keys(templateMeta).length) {
    await setDoc(doc(db, 'groups', gid, 'schedule', 'template'), templateMeta, { merge: true })
    applyScheduleWrite(gid, (s) => ({ template: { ...s.template, ...templateMeta } }))
  }
}

/* ------------------------------------------------------------------ */
/*  «Живые» коллекции группы: горячее окно ±14 дней                    */
/* ------------------------------------------------------------------ */

const HOT_DAYS_BACK = 14
const HOT_DAYS_AHEAD = 14
const HOT_LIMIT = 400
const LESSON_LIMIT = 100
const DAY_LIMIT = 100

const HOT = (() => {
  const today = new Date()
  return {
    from: toISODate(addDays(today, -HOT_DAYS_BACK)),
    to: toISODate(addDays(today, HOT_DAYS_AHEAD)),
  }
})()

const inHotWindow = (iso) => Boolean(iso) && iso >= HOT.from && iso <= HOT.to

const KEY = {
  notesHot: (g) => `${g}:notes:hot:${HOT.from}:${HOT.to}`,
  linksHot: (g) => `${g}:links:hot:${HOT.from}:${HOT.to}`,
  homeworkHot: (g) => `${g}:homework:hot:${HOT.from}:${HOT.to}`,
  linksMeta: (g) => `${g}:links:meta`,
  lessonNotes: (g, k, d) => `${g}:notes:lesson:${k}:${d}`,
  lessonLinks: (g, k, d) => `${g}:links:lesson:${k}:${d}`,
  lessonHomework: (g, k, d) => `${g}:homework:lesson:${k}:${d}`,
  attendanceWeek: (g, w) => `${g}:attendance:week:${w}`,
  attendanceHistory: (g, p) => `${g}:attendance:history:${p}`,
  roster: (g) => `${g}:roster`,
  members: (g) => `${g}:members`,
  subjectFiles: (g, s) => `${g}:subjectFiles:${s}`,
  materialFolders: (g) => `${g}:materialFolders`,
}

/* Лимит хранилища группы (будущие платные тарифы будут его двигать отсюда) */
export const GROUP_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024 // 1 ГБ

/** Двигает счётчик занятого места группы (поле storageBytes на документе группы).
    Атомарный increment на сервере; ошибка счётчика не должна ломать загрузку файла. */
async function adjustStorage(gid, delta) {
  if (!db || !gid || !delta) return
  try {
    await updateDoc(doc(db, 'groups', gid), { storageBytes: increment(delta) })
  } catch (err) {
    console.error('storage counter:', err)
  }
}

const ATTENDANCE_HISTORY_PREFIX = (g) => `${g}:attendance:history:`

function hotQuery(gid, name) {
  return query(
    groupCol(gid, name),
    where('date', '>=', HOT.from),
    where('date', '<=', HOT.to),
    orderBy('date', 'asc'),
    limit(HOT_LIMIT),
  )
}

export function useHomework() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId ? hotQuery(groupId, 'homework') : null), [groupId])
  return useLiveQuery(groupId ? KEY.homeworkHot(groupId) : null, q, listFromSnap)
}

export function useNotes() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId ? hotQuery(groupId, 'notes') : null), [groupId])
  return useLiveQuery(groupId ? KEY.notesHot(groupId) : null, q, listFromSnap)
}

export function useLessonLinks() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId ? hotQuery(groupId, 'lessonLinks') : null), [groupId])
  return useLiveQuery(groupId ? KEY.linksHot(groupId) : null, q, listFromSnap)
}

export function useSubjectLinks() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId
    ? query(groupCol(groupId, 'lessonLinks'), where('lessonKey', '==', null), limit(HOT_LIMIT))
    : null), [groupId])
  return useLiveQuery(groupId ? KEY.linksMeta(groupId) : null, q, listFromSnap)
}

/** Файлы отдельной папки-предмета (страница предмета в материалах группы).
    Один live-запрос на посещённый предмет, keep-alive после ухода со страницы. */
export function useSubjectFiles(subject) {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId && subject
    ? query(groupCol(groupId, 'subjectFiles'), where('subject', '==', subject), limit(100))
    : null), [groupId, subject])
  const rows = useLiveQuery(groupId && subject ? KEY.subjectFiles(groupId, subject) : null, q, listFromSnap)
  return useMemo(
    () => [...rows].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)),
    [rows],
  )
}

/** Папки-предметы, созданные вручную (могут не быть в расписании). */
export function useMaterialFolders() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId
    ? query(groupCol(groupId, 'materialFolders'), limit(100))
    : null), [groupId])
  return useLiveQuery(groupId ? KEY.materialFolders(groupId) : null, q, listFromSnap)
}

export async function addMaterialFolder(name, { groupId, authorEmail } = {}) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'materialFolders'), {
    name: name.trim(),
    createdAt: serverTimestamp(), createdBy: authorEmail ?? null,
  })
  const folder = { id: ref.id, name: name.trim(), createdAt: null, createdBy: authorEmail ?? null }
  patchStore(KEY.materialFolders(gid), (list) => [...(list ?? []), folder])
  return ref
}

export async function deleteMaterialFolder(id, { groupId } = {}) {
  const gid = resolveGid(groupId)
  await deleteDoc(doc(db, 'groups', gid, 'materialFolders', id))
  patchStore(KEY.materialFolders(gid), (list) => (list ?? []).filter((f) => f.id !== id))
}

/** Файл в папку-предмет (не привязан к уроку). */
export async function addSubjectFile({ subject, title, url, storagePath, sizeBytes, teacher, universityName, faculty, authorEmail, groupId }) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'subjectFiles'), {
    subject, title, url,
    storagePath: storagePath ?? null,
    sizeBytes: sizeBytes ?? null,
    teacher: teacher || null,
    universityName: universityName || null, faculty: faculty || null,
    createdAt: serverTimestamp(), createdBy: authorEmail ?? null,
  })
  const file = {
    id: ref.id, subject, title, url,
    storagePath: storagePath ?? null, sizeBytes: sizeBytes ?? null,
    teacher: teacher || null, universityName: universityName || null, faculty: faculty || null,
    createdAt: null, createdBy: authorEmail ?? null,
  }
  patchStoreIfExists(KEY.subjectFiles(gid, subject), (list) => [...(list ?? []), file])
  adjustStorage(gid, sizeBytes || 0)
  notifyGroupMembers({
    groupId: gid, type: 'notes', title: `Новый материал: ${subject}`,
    body: title, link: `/g/${gid}/materials/${encodeURIComponent(subject)}`,
  })
  return ref
}

export async function deleteSubjectFile(file) {
  const gid = resolveGid(file.groupId)
  await deleteDoc(doc(db, 'groups', gid, 'subjectFiles', file.id))
  adjustStorage(gid, -(file.sizeBytes || 0))
  patchStoreIfExists(KEY.subjectFiles(gid, file.subject), (list) => (list ?? []).filter((f) => f.id !== file.id))
}

/* ------------------------------------------------------------------ */
/*  Публичная библиотека (publicMaterials)                            */
/* ------------------------------------------------------------------ */

/** Создаёт публичный материал. status ставит вызывающий код:
    'published' — только админ приложения (правила это проверяют),
    иначе 'pending' ждёт модерации. */
export async function addPublicMaterial(data) {
  const ref = await addDoc(collection(db, 'publicMaterials'), {
    downloads: 0,
    favCount: 0,
    ...data,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
  })
  invalidateLibraryCaches()
  return ref
}

/* Короткий кэш списка библиотеки в памяти сессии: список → страница
   материала → тренировка не должны перечитывать коллекцию каждый раз. */
let publicListCache = null

/* Сессионные кэши библиотеки: документы материалов (TTL 5 мин) и первые
   страницы scoped-выборок (TTL 60 c). Повторные открытия материала/вкладок
   в пределах сессии не ходят в сеть; мутации сбрасывают всё разом. */
const materialDocCache = new Map() // id -> { doc, at }
const scopedCache = new Map() // key -> { value, at }

export function invalidateLibraryCaches(id) {
  publicListCache = null
  scopedCache.clear()
  if (id) materialDocCache.delete(id)
  else materialDocCache.clear()
}

function scopedGet(key) {
  const hit = scopedCache.get(key)
  return hit && Date.now() - hit.at < 60_000 ? hit.value : null
}

function scopedSet(key, value) {
  scopedCache.set(key, { value, at: Date.now() })
}

/** Пул опубликованных факультетских материалов (для тренировок и палитры).
    Один разовый запрос, кэш сессии 60 c. Правила требуют equality по
    visibility+status в запросе — глобальный запрос без них новые правила
    отклонят. */
export async function fetchPublicMaterials(force = false) {
  if (!db) return []
  if (!force && publicListCache && Date.now() - publicListCache.at < 60_000) {
    return publicListCache.data
  }
  try {
    const snap = await getDocs(query(
      collection(db, 'publicMaterials'),
      where('visibility', '==', 'faculty'),
      where('status', '==', 'published'),
      orderBy('createdAt', 'desc'),
      limit(100),
    ))
    const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
    publicListCache = { at: Date.now(), data: rows }
    return rows
  } catch (err) {
    console.error('fetchPublicMaterials:', err)
    return publicListCache?.data ?? []
  }
}

export async function fetchPublicMaterial(id) {
  if (!db || !id) return null
  const hit = materialDocCache.get(id)
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.doc
  const snap = await getDoc(doc(db, 'publicMaterials', id))
  const row = snap.exists() ? { id: snap.id, ...snap.data() } : null
  if (row) materialDocCache.set(id, { doc: row, at: Date.now() })
  return row
}

/** Публичные материалы по названию предмета — один разовый запрос на страницу предмета. */
export async function fetchPublicForSubject(subjectName) {
  if (!db || !subjectName) return []
  const cacheKey = `fps:${subjectName}`
  const cached = scopedGet(cacheKey)
  if (cached) return cached
  const base = [
    where('visibility', '==', 'faculty'),
    where('status', '==', 'published'),
  ]
  try {
    const byId = await getDocs(query(
      collection(db, 'publicMaterials'), ...base,
      where('subjectId', '==', subjectIdOf(subjectName)),
      orderBy('createdAt', 'desc'),
      limit(20),
    ))
    if (byId.docs.length) {
      const rows = byId.docs.map((d) => ({ id: d.id, ...d.data() }))
      scopedSet(cacheKey, rows)
      return rows
    }
  } catch (err) { console.error('fetchPublicForSubject(id):', err) }
  try {
    const byName = await getDocs(query(
      collection(db, 'publicMaterials'), ...base,
      where('subjectName', '==', subjectName),
      orderBy('createdAt', 'desc'),
      limit(20),
    ))
    const rows = byName.docs.map((d) => ({ id: d.id, ...d.data() }))
    scopedSet(cacheKey, rows)
    return rows
  } catch (err) {
    console.error('fetchPublicForSubject(name):', err)
    return []
  }
}

/* ---------- Scoped-выборки библиотеки (табы/папки, курсорная пагинация) ---------- */

async function pageQuery(constraints, pageSize, cursor) {
  const parts = [...constraints, limit(pageSize)]
  if (cursor) parts.splice(parts.length - 1, 0, startAfter(cursor))
  const snap = await getDocs(query(collection(db, 'publicMaterials'), ...parts))
  return {
    items: snap.docs.map((d) => ({ id: d.id, ...d.data() })),
    cursor: snap.docs[snap.docs.length - 1] ?? null,
    done: snap.docs.length < pageSize,
  }
}

/** Материалы факультета с пагинацией: order — 'recent' (createdAt) | 'top' (favCount).
    Первая страница кэшируется на 60 c (повторные открытия вкладки — без сети). */
export async function fetchFacultyMaterials({ universityName, faculty, order = 'recent', pageSize = 30, cursor = null } = {}) {
  if (!db || !universityName || !faculty) return { items: [], cursor: null, done: true }
  const key = !cursor ? `fac:${universityName}|${faculty}|${order}|${pageSize}` : null
  if (key) {
    const cached = scopedGet(key)
    if (cached) return cached
  }
  const result = await pageQuery([
    where('visibility', '==', 'faculty'),
    where('status', '==', 'published'),
    where('universityName', '==', universityName),
    where('faculty', '==', faculty),
    orderBy(order === 'top' ? 'favCount' : 'createdAt', 'desc'),
  ], pageSize, cursor)
  if (key) scopedSet(key, result)
  return result
}

/** Материалы одного предмета факультета с пагинацией (страница предмета). */
export async function fetchFacultySubjectMaterials({ universityName, faculty, subjectId, pageSize = 30, cursor = null } = {}) {
  if (!db || !universityName || !faculty || !subjectId) return { items: [], cursor: null, done: true }
  const key = !cursor ? `facsub:${universityName}|${faculty}|${subjectId}|${pageSize}` : null
  if (key) {
    const cached = scopedGet(key)
    if (cached) return cached
  }
  const result = await pageQuery([
    where('visibility', '==', 'faculty'),
    where('status', '==', 'published'),
    where('universityName', '==', universityName),
    where('faculty', '==', faculty),
    where('subjectId', '==', subjectId),
    orderBy('createdAt', 'desc'),
  ], pageSize, cursor)
  if (key) scopedSet(key, result)
  return result
}

/** Библиотечные загрузки конкретной группы (групповая видимость — членам;
    факультетская этой группы — опубликованные). Два scoped-запроса:
    правила доказывают list только по equality-ограничениям веток. */
export async function fetchGroupPublicMaterials(groupId) {
  if (!db || !groupId) return []
  const cacheKey = `glp:${groupId}`
  const cached = scopedGet(cacheKey)
  if (cached) return cached
  const byId = new Map()
  const collect = (snap) => { for (const d of snap.docs) byId.set(d.id, { id: d.id, ...d.data(), srcKind: 'library' }) }
  try {
    const grp = await getDocs(query(
      collection(db, 'publicMaterials'),
      where('groupId', '==', groupId),
      where('visibility', '==', 'group'),
      orderBy('createdAt', 'desc'),
      limit(100),
    ))
    collect(grp)
  } catch (err) { console.error('fetchGroupPublicMaterials(group):', err) }
  try {
    const fac = await getDocs(query(
      collection(db, 'publicMaterials'),
      where('groupId', '==', groupId),
      where('visibility', '==', 'faculty'),
      where('status', '==', 'published'),
      orderBy('createdAt', 'desc'),
      limit(100),
    ))
    collect(fac)
  } catch (err) { console.error('fetchGroupPublicMaterials(faculty):', err) }
  const rows = [...byId.values()].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
  scopedSet(cacheKey, rows)
  return rows
}

/** Разовые выборки файлов разделов группы (subjectFiles + notes) для вкладки «Группа».
    Один проход на открытие таба; живые подписки не держим (экономия чтений). */
export async function fetchGroupLibraryItems(groupId) {
  if (!db || !groupId) return []
  const cacheKey = `gli:${groupId}`
  const cached = scopedGet(cacheKey)
  if (cached) return cached
  const out = []
  const extKind = (urlOrPath, title) => {
    const s = `${urlOrPath || ''} ${title || ''}`.toLowerCase()
    if (s.includes('.pdf')) return 'pdf'
    if (s.includes('.cards.')) return 'cards'
    if (s.includes('.test.')) return 'test'
    return 'md'
  }
  try {
    const files = await getDocs(query(groupCol(groupId, 'subjectFiles'), limit(100)))
    for (const d of files.docs) {
      const f = d.data()
      out.push({
        key: `file:${d.id}`,
        srcKind: 'subjectFile',
        id: d.id,
        title: f.title,
        subjectName: f.subject,
        teacher: f.teacher ?? null,
        kind: extKind(f.url || f.storagePath, f.title),
        storagePath: f.storagePath ?? null,
        url: f.url ?? null,
        createdAt: f.createdAt ?? null,
      })
    }
  } catch (err) { console.error('group subjectFiles:', err) }
  try {
    const notes = await getDocs(query(groupCol(groupId, 'notes'), limit(100)))
    for (const d of notes.docs) {
      const f = d.data()
      out.push({
        key: `note:${d.id}`,
        srcKind: 'note',
        id: d.id,
        title: f.title,
        subjectName: f.subject,
        teacher: f.teacher ?? null,
        kind: extKind(f.url || f.storagePath, f.title),
        storagePath: f.storagePath ?? null,
        url: f.url ?? null,
        createdAt: f.createdAt ?? null,
      })
    }
  } catch (err) { console.error('group notes:', err) }
  const rows = out.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))
  scopedSet(cacheKey, rows)
  return rows
}

/** Счётчик скачиваний: одно поле, редкие записи (только по кнопке скачивания). */
export async function bumpPublicDownloads(id) {
  if (!db || !id) return
  try { await updateDoc(doc(db, 'publicMaterials', id), { downloads: increment(1) }) } catch { /* noop */ }
}

/* ------------------------- Модерация библиотеки ------------------------- */

/** Очередь на проверку: только админ приложения (правила это разрешают читать). */
export async function fetchPendingPublicMaterials(limitCount = 50) {
  if (!db) return []
  const snap = await getDocs(query(
    collection(db, 'publicMaterials'),
    where('visibility', '==', 'faculty'),
    where('status', '==', 'pending'),
    orderBy('createdAt', 'asc'),
    limit(limitCount),
  ))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
}

export async function setPublicMaterialStatus(id, status) {
  if (!db || !id) return
  await updateDoc(doc(db, 'publicMaterials', id), { status, updatedAt: serverTimestamp() })
  invalidateLibraryCaches(id)
}

export async function deletePublicMaterialDoc(id) {
  if (!db || !id) return
  await deleteDoc(doc(db, 'publicMaterials', id))
  invalidateLibraryCaches(id)
}

/* ------------------------------------------------------------------ */
/*  Учебный прогресс: карточки, тесты, активность, чтение             */
/*                                                                     */
/*  Серверная модель (синхронизация между устройствами одного          */
/*  аккаунта):                                                         */
/*    users/{uid}/cardProgress/{materialKey}__{cardId}                 */
/*      { materialId, cardId, status: 'learned'|'forgot', updatedAt }  */
/*    users/{uid}/testProgress/{materialKey}                           */
/*      { materialId, attempts[≤20], best*, last*, lastDate, updatedAt }*/
/*    users/{uid}/activity/main  { days: ['YYYY-MM-DD', …], updatedAt }*/
/*    users/{uid}/readingProgress/{materialKey}                        */
/*      { materialId, pct, headingId, headingText, page, pages }       */
/*  Чтения — разовые (getDocs/getDoc) при открытии тренировки/материала */
/*  с кэшем в памяти сессии; записи — по одному документу на действие. */
/*  Без входа (uid=null) тот же интерфейс работает на localStorage    */
/*  гостя — прогресс не теряется в рамках этого браузера.              */
/* ------------------------------------------------------------------ */

export const CARD_STATUS_LEARNED = 'learned'
export const CARD_STATUS_FORGOT = 'forgot'
const CARD_STATUSES = new Set([CARD_STATUS_LEARNED, CARD_STATUS_FORGOT])

/** Ключ материала для id документов прогресса (id Firestore не любят
    разделители вида «group:gid:fileId» — приводим к безопасному виду). */
export function studyKey(materialId) {
  return String(materialId ?? '').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 120)
}

/** Нормализованный id предмета (slug от названия) — для фильтров и роутов.
    Экземпляр слаггера каждый раз новый: slugger дедуплицирует суффиксами. */
export function subjectIdOf(name) {
  const t = String(name ?? '').trim()
  return t ? new GithubSlugger().slug(t) : null
}

/** Нормализованный id преподавателя (slug от полного имени) — фильтр
    «мои преподаватели» и буст релевантности. */
export function teacherIdOf(name) {
  const t = String(name ?? '').trim()
  return t ? new GithubSlugger().slug(t) : null
}

/** Канонический subjectId материала: сохранённый или slug от названия. */
export function materialSubjectId(m) {
  return m?.subjectId || subjectIdOf(m?.subjectName)
}

const GUEST_KEYS = {
  cards: 'pirs:card-progress:v1',
  tests: 'pirs:test-progress:v1',
  activity: 'pirs:activity-days:v1',
  reading: 'pirs:reading-progress:v1',
  favorites: 'pirs:favorites:v1',
}

function readGuest(key, fallback) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writeGuest(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* квота/приватный режим */ }
}

const studyCache = {
  cardsByMaterial: new Map(), // `${uid}:${materialId}` -> { cardId: status }
  allCards: new Map(), // uid|'guest' -> [{ materialId, cardId, status }]
  tests: new Map(), // `${uid}:${materialId}` -> progress | null
  activity: new Map(), // uid|'guest' -> string[]
  reading: new Map(), // `${uid}:${materialId}` -> progress | null
  favorites: new Map(), // uid|'guest' -> Set<materialId>
}

function serverUid(uid) {
  return db && uid ? uid : null
}

/** Статусы карточек одного материала: { [cardId]: 'learned'|'forgot' }. */
export async function fetchCardProgress(uid, materialId) {
  if (!materialId) return {}
  const cacheKey = `${uid ?? 'guest'}:${materialId}`
  const cached = studyCache.cardsByMaterial.get(cacheKey)
  if (cached) return { ...cached }
  const suid = serverUid(uid)
  let result = {}
  if (suid) {
    try {
      const snap = await getDocs(query(
        collection(db, 'users', suid, 'cardProgress'),
        where('materialId', '==', materialId),
        limit(1000),
      ))
      for (const d of snap.docs) {
        const data = d.data()
        if (CARD_STATUSES.has(data.status) && data.cardId) result[data.cardId] = data.status
      }
    } catch (err) {
      console.error('cardProgress load:', err)
    }
  } else {
    const all = readGuest(GUEST_KEYS.cards, {})
    result = { ...(all[materialId] ?? {}) }
  }
  studyCache.cardsByMaterial.set(cacheKey, result)
  return { ...result }
}

/** Отметка карточки. Оптимистично обновляет кэш сессии и пишет документ
    (офлайн-запись подхватит persistentLocalCache SDK). */
export function setCardStatus(uid, materialId, cardId, status) {
  if (!materialId || !cardId || !CARD_STATUSES.has(status)) return Promise.resolve()
  const cacheKey = `${uid ?? 'guest'}:${materialId}`
  const cached = studyCache.cardsByMaterial.get(cacheKey)
  if (cached) cached[cardId] = status
  studyCache.allCards.delete(uid ?? 'guest')
  const suid = serverUid(uid)
  if (!suid) {
    const all = readGuest(GUEST_KEYS.cards, {})
    all[materialId] = { ...(all[materialId] ?? {}), [cardId]: status }
    writeGuest(GUEST_KEYS.cards, all)
    return Promise.resolve()
  }
  const ref = doc(db, 'users', suid, 'cardProgress', `${studyKey(materialId)}__${studyKey(cardId)}`)
  return setDoc(ref, {
    materialId: String(materialId).slice(0, 200),
    cardId: String(cardId).slice(0, 100),
    status,
    updatedAt: serverTimestamp(),
  }, { merge: true }).catch((err) => console.error('cardProgress save:', err))
}

/** Все отметки карточек пользователя (для ежедневной тренировки по всей библиотеке). */
export async function fetchAllCardProgress(uid) {
  const cacheKey = uid ?? 'guest'
  const cached = studyCache.allCards.get(cacheKey)
  if (cached) return [...cached]
  const suid = serverUid(uid)
  let records = []
  if (suid) {
    try {
      const snap = await getDocs(query(collection(db, 'users', suid, 'cardProgress'), limit(1000)))
      records = snap.docs
        .map((d) => d.data())
        .filter((r) => r && CARD_STATUSES.has(r.status) && r.materialId && r.cardId)
        .map((r) => ({ materialId: r.materialId, cardId: r.cardId, status: r.status }))
    } catch (err) {
      console.error('cardProgress load all:', err)
    }
  } else {
    const all = readGuest(GUEST_KEYS.cards, {})
    for (const [materialId, byCard] of Object.entries(all)) {
      for (const [cardId, status] of Object.entries(byCard ?? {})) {
        if (CARD_STATUSES.has(status)) records.push({ materialId, cardId, status })
      }
    }
  }
  studyCache.allCards.set(cacheKey, records)
  return [...records]
}

function normalizeTestProgress(raw) {
  if (!raw || !Array.isArray(raw.attempts) || raw.attempts.length === 0) return null
  const attempts = raw.attempts.filter((a) => a && typeof a.correct === 'number' && typeof a.total === 'number')
  if (!attempts.length) return null
  const best = attempts.reduce((acc, item) => {
    if (!acc) return item
    const accRatio = acc.correct / (acc.total || 1)
    const itemRatio = item.correct / (item.total || 1)
    if (itemRatio > accRatio || (itemRatio === accRatio && item.correct > acc.correct)) return item
    return acc
  }, null)
  const last = attempts[attempts.length - 1]
  return {
    attempts,
    bestCorrect: best.correct, bestTotal: best.total,
    lastCorrect: last.correct, lastTotal: last.total, lastDate: last.date,
  }
}

/** Статистика теста по материалу (попытки, лучший/последний результат) или null. */
export async function fetchTestProgress(uid, materialId) {
  if (!materialId) return null
  const cacheKey = `${uid ?? 'guest'}:${materialId}`
  if (studyCache.tests.has(cacheKey)) return studyCache.tests.get(cacheKey)
  const suid = serverUid(uid)
  let result = null
  if (suid) {
    try {
      const snap = await getDoc(doc(db, 'users', suid, 'testProgress', studyKey(materialId)))
      result = snap.exists() ? normalizeTestProgress(snap.data()) : null
    } catch (err) {
      console.error('testProgress load:', err)
    }
  } else {
    const all = readGuest(GUEST_KEYS.tests, {})
    result = normalizeTestProgress(all[materialId])
  }
  studyCache.tests.set(cacheKey, result)
  return result
}

/** Записывает попытку теста и возвращает обновлённую статистику. */
export async function saveTestAttempt(uid, materialId, correct, total) {
  const cacheKey = `${uid ?? 'guest'}:${materialId}`
  const current = studyCache.tests.has(cacheKey)
    ? studyCache.tests.get(cacheKey)
    : await fetchTestProgress(uid, materialId)
  const attempts = [...(current?.attempts ?? []), { date: new Date().toISOString(), correct, total }].slice(-20)
  const normalized = normalizeTestProgress({ attempts })
  studyCache.tests.set(cacheKey, normalized)
  const suid = serverUid(uid)
  if (!suid) {
    const all = readGuest(GUEST_KEYS.tests, {})
    all[materialId] = { attempts }
    writeGuest(GUEST_KEYS.tests, all)
    return normalized
  }
  try {
    await setDoc(doc(db, 'users', suid, 'testProgress', studyKey(materialId)), {
      materialId: String(materialId).slice(0, 200),
      attempts,
      bestCorrect: normalized.bestCorrect, bestTotal: normalized.bestTotal,
      lastCorrect: normalized.lastCorrect, lastTotal: normalized.lastTotal,
      lastDate: normalized.lastDate,
      updatedAt: serverTimestamp(),
    }, { merge: true })
  } catch (err) {
    console.error('testProgress save:', err)
  }
  return normalized
}

/** Локальный календарный ключ даты `YYYY-MM-DD` (не UTC — день пользователя). */
export function studyDayKey(date = new Date()) {
  const pad = (v) => String(v).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

/** Дни тренировок пользователя (для серии/streak). */
export async function fetchActivityDays(uid) {
  const cacheKey = uid ?? 'guest'
  const cached = studyCache.activity.get(cacheKey)
  if (cached) return [...cached]
  const suid = serverUid(uid)
  let days = []
  if (suid) {
    try {
      const snap = await getDoc(doc(db, 'users', suid, 'activity', 'main'))
      const raw = snap.exists() ? snap.data().days : []
      days = Array.isArray(raw) ? raw.filter((d) => typeof d === 'string' && DAY_KEY_RE.test(d)) : []
    } catch (err) {
      console.error('activity load:', err)
    }
    // Дни из уже записанных отметок (updatedAt сервера не храним — добираем
    // только локальный кэш предыдущей загрузки).
  } else {
    const raw = readGuest(GUEST_KEYS.activity, [])
    days = Array.isArray(raw) ? raw.filter((d) => typeof d === 'string' && DAY_KEY_RE.test(d)) : []
  }
  days = [...new Set(days)].sort()
  studyCache.activity.set(cacheKey, days)
  return [...days]
}

/** Отмечает сегодня днём тренировки (идемпотентно через arrayUnion). */
export async function recordActivityDay(uid) {
  const today = studyDayKey()
  const cacheKey = uid ?? 'guest'
  const cached = studyCache.activity.get(cacheKey)
  if (cached && !cached.includes(today)) cached.push(today)
  const suid = serverUid(uid)
  if (!suid) {
    const raw = readGuest(GUEST_KEYS.activity, [])
    const days = [...new Set([...(Array.isArray(raw) ? raw : []), today])].sort()
    writeGuest(GUEST_KEYS.activity, days)
    studyCache.activity.set(cacheKey, days)
    return days
  }
  try {
    const known = cached ?? await fetchActivityDays(uid)
    if (known.length > 380) {
      const trimmed = [...new Set([...known, today])].sort().slice(-380)
      await setDoc(doc(db, 'users', suid, 'activity', 'main'), {
        days: trimmed, updatedAt: serverTimestamp(),
      }, { merge: true })
      studyCache.activity.set(cacheKey, trimmed)
    } else {
      await setDoc(doc(db, 'users', suid, 'activity', 'main'), {
        days: arrayUnion(today), updatedAt: serverTimestamp(),
      }, { merge: true })
    }
  } catch (err) {
    console.error('activity save:', err)
  }
  return studyCache.activity.get(cacheKey) ?? [today]
}

function normalizeReading(raw) {
  if (!raw) return null
  const pct = Math.min(100, Math.max(0, Math.round(Number(raw.pct) || 0)))
  const page = Number.isInteger(raw.page) && raw.page > 0 ? raw.page : null
  if (pct < 1 && !(page && page > 1)) return null
  return {
    pct,
    headingId: typeof raw.headingId === 'string' && raw.headingId ? raw.headingId : null,
    headingText: typeof raw.headingText === 'string' && raw.headingText ? raw.headingText : null,
    page,
    pages: Number.isInteger(raw.pages) && raw.pages > 0 ? raw.pages : null,
    updatedAt: raw.updatedAt ?? null,
  }
}

/** Позиция чтения материала или null, если ещё не начинали. */
export async function fetchReadingProgress(uid, materialId) {
  if (!materialId) return null
  const cacheKey = `${uid ?? 'guest'}:${materialId}`
  if (studyCache.reading.has(cacheKey)) return studyCache.reading.get(cacheKey)
  const suid = serverUid(uid)
  let result = null
  if (suid) {
    try {
      const snap = await getDoc(doc(db, 'users', suid, 'readingProgress', studyKey(materialId)))
      result = snap.exists() ? normalizeReading(snap.data()) : null
    } catch (err) {
      console.error('readingProgress load:', err)
    }
  } else {
    const all = readGuest(GUEST_KEYS.reading, {})
    result = normalizeReading(all[materialId])
  }
  studyCache.reading.set(cacheKey, result)
  return result
}

/** Сохраняет позицию чтения (вызывающий код дебаунсит вызовы). */
export function saveReadingProgress(uid, materialId, patch) {
  if (!materialId || !patch) return Promise.resolve()
  const cacheKey = `${uid ?? 'guest'}:${materialId}`
  const prev = studyCache.reading.get(cacheKey) ?? null
  const next = normalizeReading({
    pct: prev?.pct ?? 0, headingId: prev?.headingId ?? null,
    headingText: prev?.headingText ?? null, page: prev?.page ?? null,
    pages: prev?.pages ?? null, ...patch,
  })
  studyCache.reading.set(cacheKey, next)
  const suid = serverUid(uid)
  if (!suid) {
    const all = readGuest(GUEST_KEYS.reading, {})
    all[materialId] = { ...(all[materialId] ?? {}), ...patch }
    writeGuest(GUEST_KEYS.reading, all)
    return Promise.resolve()
  }
  return setDoc(doc(db, 'users', suid, 'readingProgress', studyKey(materialId)), {
    materialId: String(materialId).slice(0, 200),
    pct: Math.min(100, Math.max(0, Math.round(Number(patch.pct) || 0))),
    headingId: patch.headingId ?? prev?.headingId ?? null,
    headingText: patch.headingText ?? prev?.headingText ?? null,
    page: Number.isInteger(patch.page) && patch.page > 0 ? patch.page : (prev?.page ?? null),
    pages: Number.isInteger(patch.pages) && patch.pages > 0 ? patch.pages : (prev?.pages ?? null),
    updatedAt: serverTimestamp(),
  }, { merge: true }).catch((err) => console.error('readingProgress save:', err))
}

/** Весь прогресс чтения разом — для бейджей и «продолжить чтение» на главной
    библиотеки: { [materialId]: progress }. Заодно греет кэш одиночных чтений. */
export async function fetchAllReadingProgress(uid) {
  const suid = serverUid(uid)
  if (!suid) {
    const all = readGuest(GUEST_KEYS.reading, {})
    const out = {}
    for (const [mid, v] of Object.entries(all)) {
      const n = normalizeReading(v)
      if (n) out[mid] = n
    }
    return out
  }
  try {
    const snap = await getDocs(collection(db, 'users', suid, 'readingProgress'))
    const out = {}
    for (const d of snap.docs) {
      const data = d.data()
      const mid = data.materialId || d.id
      const n = normalizeReading(data)
      if (n && mid) {
        out[mid] = n
        studyCache.reading.set(`${uid}:${mid}`, n)
      }
    }
    return out
  } catch (err) {
    console.error('allReadingProgress load:', err)
    return {}
  }
}

/* ------------------------- Избранное библиотеки -------------------------
   users/{uid}/favorites/{materialKey}  { materialId, createdAt }
   Гость — localStorage. Оптимистично обновляет кэш сессии.               */

/** Множество materialId избранного. */
export async function fetchFavorites(uid) {
  const key = uid ?? 'guest'
  if (studyCache.favorites.has(key)) return new Set(studyCache.favorites.get(key))
  const suid = serverUid(uid)
  const result = new Set()
  if (suid) {
    try {
      const snap = await getDocs(collection(db, 'users', suid, 'favorites'))
      for (const d of snap.docs) {
        const mid = d.data().materialId || d.id
        if (mid) result.add(mid)
      }
    } catch (err) {
      console.error('favorites load:', err)
    }
  } else {
    const all = readGuest(GUEST_KEYS.favorites, {})
    for (const [mid, on] of Object.entries(all)) if (on) result.add(mid)
  }
  studyCache.favorites.set(key, new Set(result))
  return result
}

/** Ставит/снимает избранное (оптимистично в кэше сессии). */
export function setFavorite(uid, materialId, on) {
  if (!materialId) return Promise.resolve()
  const key = uid ?? 'guest'
  const cached = studyCache.favorites.get(key)
  if (cached) {
    if (on) cached.add(materialId)
    else cached.delete(materialId)
  }
  const suid = serverUid(uid)
  if (!suid) {
    const all = readGuest(GUEST_KEYS.favorites, {})
    if (on) all[materialId] = true
    else delete all[materialId]
    writeGuest(GUEST_KEYS.favorites, all)
    return Promise.resolve()
  }
  const ref = doc(db, 'users', suid, 'favorites', studyKey(materialId))
  const write = on
    ? setDoc(ref, { materialId: String(materialId).slice(0, 200), createdAt: serverTimestamp() })
        .catch((err) => console.error('favorite set:', err))
    : deleteDoc(ref).catch((err) => console.error('favorite unset:', err))
  // Счётчик «топа»: правила разрешают только ±1 одним полем (increment).
  const counter = updateDoc(doc(db, 'publicMaterials', materialId), { favCount: increment(on ? 1 : -1) })
    .catch((err) => console.warn('favCount update:', err))
  return Promise.all([write, counter]).then(() => {})
}

/** Полные документы избранного (вкладка «Избранное» и пул палитры).
    Недоступные/удалённые материалы выпадают молча (правила режут чтение). */
export async function fetchFavoritesFull(uid) {
  const ids = [...(await fetchFavorites(uid))]
  if (!ids.length || !db) return []
  const docs = await Promise.all(ids.map((id) => fetchPublicMaterial(id).catch(() => null)))
  return docs.filter(Boolean)
}

/* ------------------------- Клейм факультета профиля -------------------------
   users/{uid}.universityName/faculty/universityId — факультет пользователя
   для вкладки «Факультет» (фильтр клиента; правила факультетские материалы
   отдают всем опубликованным). Ставится из группы при входе в неё. */

export async function fetchMyClaim(uid) {
  const suid = serverUid(uid)
  if (!suid) return null
  try {
    const snap = await getDoc(doc(db, 'users', suid))
    const d = snap.exists() ? snap.data() : null
    return d?.universityName && d?.faculty
      ? { universityName: d.universityName, faculty: d.faculty, universityId: d.universityId ?? null }
      : null
  } catch (err) {
    console.warn('fetchMyClaim:', err)
    return null
  }
}

let claimEnsuredFor = null

/** Ставит клейм из группы, если в профиле пусто (вызывается из GroupGuard). */
export async function ensureFacultyClaim({ universityName, faculty, universityId } = {}) {
  const uid = auth?.currentUser?.uid
  if (!db || !uid || !universityName || !faculty) return
  const key = `${uid}:${universityName}|${faculty}`
  if (claimEnsuredFor === key) return
  claimEnsuredFor = key
  try {
    const snap = await getDoc(doc(db, 'users', uid))
    const d = snap.exists() ? snap.data() : {}
    if (!d.universityName || !d.faculty) {
      await updateDoc(doc(db, 'users', uid), { universityName, faculty, universityId: universityId ?? null })
    }
  } catch (err) {
    console.warn('ensureFacultyClaim:', err)
  }
}

/** Явно сохраняет клейм (пикер на вкладке «Факультет»). */
export async function saveFacultyClaim(uid, { universityName, faculty, universityId } = {}) {
  const suid = serverUid(uid)
  if (!suid || !universityName || !faculty) return
  claimEnsuredFor = `${suid}:${universityName}|${faculty}`
  await updateDoc(doc(db, 'users', suid), { universityName, faculty, universityId: universityId ?? null })
}

/* ------------------------- Жалобы и модерация ------------------------- */

export async function submitReport({ materialId, reason, reporterId }) {
  const ref = await addDoc(collection(db, 'reports'), {
    materialId,
    reason: String(reason ?? '').trim(),
    status: 'open',
    reporterId,
    createdAt: serverTimestamp(),
  })
  return ref
}

/** Открытые жалобы для главного админа (правила: читает только он). */
export async function fetchOpenReports(limitCount = 50) {
  if (!db) return []
  try {
    const snap = await getDocs(query(
      collection(db, 'reports'),
      where('status', '==', 'open'),
      orderBy('createdAt', 'desc'),
      limit(limitCount),
    ))
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }))
  } catch (err) {
    console.error('fetchOpenReports:', err)
    return []
  }
}

export async function closeReport(id) {
  if (!db || !id) return
  await updateDoc(doc(db, 'reports', id), { status: 'done' })
}

/** Уведомление автору об удалении материала модерацией (правила: ветка legacy-админа). */
export async function notifyAuthorModeration({ authorId, materialTitle, reason } = {}) {
  const me = auth?.currentUser
  if (!db || !me || !authorId || authorId === me.uid) return
  try {
    const ref = doc(collection(db, 'users', authorId, 'notifications'))
    await setDoc(ref, {
      groupId: 'library',
      type: 'moderation',
      title: 'Материал удалён модерацией',
      body: reason
        ? `Ваш материал «${materialTitle}» был удалён. Причина: ${reason}`
        : `Ваш материал «${materialTitle}» был удалён администрацией библиотеки.`,
      link: '/library/moderation',
      actorUid: me.uid,
      createdAt: serverTimestamp(),
      readAt: null,
    })
  } catch (err) {
    console.warn('notifyAuthorModeration:', err)
  }
}

/* ------------------------- Смена видимости материала ------------------------- */

/**
 * group → faculty (копирование файлов серверно через presigner, статус pending)
 * или faculty → group (копирование обратно, без прямых URL, статус published).
 * Документ обновляется после успешного копирования.
 */
export async function setMaterialVisibility(material, dir, { groupId = null, groupName = null, universityName = null, faculty = null, idToken } = {}) {
  const { shareMaterialFiles } = await import('./yandexStorage')
  const moved = await shareMaterialFiles(material.id, dir, { groupId, idToken })
  const patch = {
    storagePath: moved.storagePath ?? null,
    cardsPath: moved.cardsPath ?? null,
    testPath: moved.testPath ?? null,
    url: moved.url ?? null,
    cardsUrl: moved.cardsUrl ?? null,
    testUrl: moved.testUrl ?? null,
    updatedAt: serverTimestamp(),
  }
  if (dir === 'to-faculty') {
    patch.visibility = 'faculty'
    patch.status = 'pending'
    if (universityName) patch.universityName = universityName
    if (faculty) patch.faculty = faculty
  } else {
    patch.visibility = 'group'
    patch.status = 'published'
    patch.groupId = groupId
    patch.groupName = groupName
  }
  await updateDoc(doc(db, 'publicMaterials', material.id), patch)
  invalidateLibraryCaches(material.id)
}

/** Документ группового файла (папка предмета или конспект урока) для
    страниц карточек/тестов группы. Сначала папки, затем конспекты. */
export async function getGroupFile(gid, fileId) {
  if (!db || !gid || !fileId) return null
  const fromFolder = await getDoc(doc(db, 'groups', gid, 'subjectFiles', fileId)).catch(() => null)
  if (fromFolder?.exists()) return { id: fromFolder.id, srcKind: 'file', ...fromFolder.data() }
  const fromNote = await getDoc(doc(db, 'groups', gid, 'notes', fileId)).catch(() => null)
  if (fromNote?.exists()) return { id: fromNote.id, srcKind: 'note', ...fromNote.data() }
  return null
}

/* ------------------------------------------------------------------ */
/*  Удаление аккаунта и группы (необратимо, только с подтверждением)  */
/* ------------------------------------------------------------------ */

/** Удаляет все документы коллекции пачками по 450 (лимит батча — 500). */
async function deleteCollectionInBatches(colRef) {
  const snap = await getDocs(colRef)
  let deleted = 0
  for (let i = 0; i < snap.docs.length; i += 450) {
    const batch = writeBatch(db)
    for (const d of snap.docs.slice(i, i + 450)) batch.delete(d.ref)
    await batch.commit()
    deleted += Math.min(450, snap.docs.length - i)
  }
  return deleted
}

const GROUP_SUBCOLLECTIONS = [
  'schedule', 'dayOverrides', 'roster', 'materialFolders',
  'subjectFiles', 'notes', 'lessonLinks', 'homework', 'attendance',
]

/**
 * Удаляет своё зеркало членства в группе (best-effort). Нужно, когда
 * группа удалена или пользователь исключён, а зеркало осталось: с ним
 * RootGate снова и снова автопереходит в мёртвый адрес. Правило разрешает
 * удаление зеркала самим владельцем, поэтому работает и после смерти
 * документа группы. false — не удалось (сеть/правила), маяк всё равно спасёт.
 */
export async function dropStaleMembership(groupId) {
  const uid = auth?.currentUser?.uid
  if (!db || !uid || !groupId) return false
  try {
    await deleteDoc(doc(db, 'users', uid, 'memberships', groupId))
    return true
  } catch (err) {
    console.error('dropStaleMembership:', err)
    return false
  }
}

/**
 * Полностью удаляет группу. Порядок продикован правилами Firestore:
 * зеркала членств, инвайт, slug и документ группы умеют удалять только
 * пока существует членство админа (isGroupAdmin → exists members/{uid}),
 * а чужие members/{uid} удаляет админ только пока сам состоит в группе.
 * Отсюда последовательность:
 *   1) файлы в хранилище (best-effort — сироты недоступны без группы);
 *   2) зеркала членств у ВСЕХ участников (нужен живой isGroupAdmin);
 *   3) инвайт и slug (те же правила);
 *   4) чужие members/{uid} — документ админа НЕ трогаем;
 *   5) остальные подколлекции;
 *   6) документ группы (isGroupAdmin всё ещё жив);
 *   7) собственный member-документ админа (правило самоудаления).
 * Сбой зеркала не срывает удаление: осиротевшие зеркала подчищает
 * клиент (маяк deadGroups + GroupGuard/RootGate).
 */
export async function deleteGroup(groupId, { idToken } = {}) {
  const gid = resolveGid(groupId)
  const myUid = auth?.currentUser?.uid
  if (!db || !gid || !myUid) throw new Error('Группа не найдена')

  let filesDeleted = null
  if (idToken) {
    try {
      const { deleteGroupFiles } = await import('./yandexStorage')
      const result = await deleteGroupFiles({ groupId: gid, idToken })
      filesDeleted = result?.deleted ?? null
    } catch (err) {
      console.error('deleteGroupFiles:', err)
    }
  }

  const membersSnap = await getDocs(groupCol(gid, 'members'))
  const memberUids = membersSnap.docs.map((d) => d.id)
  const otherUids = memberUids.filter((u) => u !== myUid)

  // 2. Зеркала членств — пока members и группа существуют (isGroupAdmin).
  for (let i = 0; i < memberUids.length; i += 450) {
    const slice = memberUids.slice(i, i + 450)
    const batch = writeBatch(db)
    for (const uid of slice) batch.delete(doc(db, 'users', uid, 'memberships', gid))
    try {
      await batch.commit()
    } catch (err) {
      console.error('membership mirrors batch:', err)
      for (const uid of slice) {
        await deleteDoc(doc(db, 'users', uid, 'memberships', gid))
          .catch((e) => console.error(`mirror ${uid}:`, e))
      }
    }
  }

  // 3. Инвайт и slug — тоже под isGroupAdmin, т.е. до удаления members.
  await deleteDoc(doc(db, 'invites', gid)).catch((err) => console.error('delete invite:', err))
  await deleteDoc(doc(db, 'slugs', gid)).catch((err) => console.error('delete slug:', err))

  // 4. Чужие членства — админ удаляет, пока сам состоит в группе.
  for (let i = 0; i < otherUids.length; i += 450) {
    const batch = writeBatch(db)
    for (const uid of otherUids.slice(i, i + 450)) {
      batch.delete(groupDocRef(gid, 'members', uid))
    }
    await batch.commit()
  }

  // 5. Остальные подколлекции (members обработаны выше).
  for (const name of GROUP_SUBCOLLECTIONS) {
    await deleteCollectionInBatches(groupCol(gid, name))
  }

  // 6. Документ группы — пока жив member-документ админа.
  await deleteDoc(doc(db, 'groups', gid))

  // 7. Собственное членство админа — самоудалением, уже после группы.
  await deleteDoc(groupDocRef(gid, 'members', myUid))
    .catch((err) => console.error('own member doc:', err))

  invalidateLibraryCaches()
  return { filesDeleted, members: memberUids.length }
}

/**
 * Безвозвратно удаляет аккаунт текущего пользователя:
 * переавторизация по паролю → публичные материалы с файлами → членство
 * во всех группах → весь прогресс/уведомления/устройства → профиль →
 * сам Auth-пользователь. Идемпотентно на случай сбоя посередине:
 * повторный запуск с тем же паролем доделывает остаток.
 */
export async function deleteAccount({ password } = {}) {
  const currentUser = auth?.currentUser
  if (!db || !currentUser) throw new Error('Требуется вход')
  if (!password) throw new Error('Укажите пароль для подтверждения')
  await reauthenticateWithCredential(
    currentUser,
    EmailAuthProvider.credential(currentUser.email, password),
  )
  const uid = currentUser.uid
  const idToken = await currentUser.getIdToken()

  // Свои публичные материалы: файлы из хранилища + документы.
  try {
    const snap = await getDocs(query(
      collection(db, 'publicMaterials'), where('authorId', '==', uid), limit(100),
    ))
    if (snap.docs.length) {
      try {
        const { deletePublicFile } = await import('./yandexStorage')
        for (const d of snap.docs) {
          const storagePath = d.data().storagePath
          if (storagePath) {
            await deletePublicFile(storagePath, { idToken }).catch((err) => console.error('delete public file:', err))
          }
        }
      } catch (err) {
        console.error('public files cleanup:', err)
      }
      const batch = writeBatch(db)
      snap.docs.forEach((d) => batch.delete(d.ref))
      await batch.commit()
      invalidateLibraryCaches()
    }
  } catch (err) {
    console.error('public materials cleanup:', err)
  }

  // Членство во всех группах (свой документ участника удаляет владелец).
  const membershipsSnap = await getDocs(collection(db, 'users', uid, 'memberships'))
  for (const m of membershipsSnap.docs) {
    await deleteDoc(doc(db, 'groups', m.id, 'members', uid))
      .catch((err) => console.error(`member cleanup ${m.id}:`, err))
  }

  // Собственные подколлекции пользователя.
  for (const name of ['cardProgress', 'testProgress', 'activity', 'readingProgress', 'favorites', 'notifications', 'devices', 'memberships']) {
    await deleteCollectionInBatches(collection(db, 'users', uid, name))
      .catch((err) => console.error(`user subcollection ${name}:`, err))
  }

  await deleteDoc(doc(db, 'users', uid))
  await currentUser.delete()
}

/** Живой список участников группы (для админки). */
export function useMembersLive() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId ? query(groupCol(groupId, 'members'), limit(200)) : null), [groupId])
  return useLiveQuery(groupId ? KEY.members(groupId) : null, q, listFromSnap)
}

/** Список группы для посещаемости (roster), сортировка по ФИО на клиенте. */
export function useRoster() {
  const { groupId } = useGroup()
  const q = useMemo(() => (db && groupId ? query(groupCol(groupId, 'roster'), limit(200)) : null), [groupId])
  const rows = useLiveQuery(groupId ? KEY.roster(groupId) : null, q, listFromSnap)
  return useMemo(
    () => [...rows].sort((a, b) => (a.fullName ?? '').localeCompare(b.fullName ?? '', 'ru')),
    [rows],
  )
}

/* ------------------------- Холодные даты (TTL-кэш) ------------------------- */

const coldDays = new Map() // `${gid}|${iso}` -> { data, fetchedAt }
const coldDaysInflight = new Set()
const coldDaysListeners = new Set()

function notifyColdDays() {
  for (const listener of coldDaysListeners) listener()
}

function loadColdDay(gid, iso) {
  const key = `${gid}|${iso}`
  const cached = coldDays.get(key)
  if (cached && Date.now() - cached.fetchedAt < DEFAULT_CACHE_TTL) return
  if (coldDaysInflight.has(key)) return
  coldDaysInflight.add(key)
  Promise.all([
    getDocs(query(groupCol(gid, 'notes'), where('date', '==', iso), limit(DAY_LIMIT))),
    getDocs(query(groupCol(gid, 'lessonLinks'), where('date', '==', iso), limit(DAY_LIMIT))),
    getDocs(query(groupCol(gid, 'homework'), where('date', '==', iso), limit(DAY_LIMIT))),
  ])
    .then(([notesSnap, linksSnap, homeworkSnap]) => {
      coldDays.set(key, {
        data: { notes: listFromSnap(notesSnap), links: listFromSnap(linksSnap), homework: listFromSnap(homeworkSnap) },
        fetchedAt: Date.now(),
      })
      notifyColdDays()
    })
    .catch((err) => console.error(`материалы дня ${iso}:`, err))
    .finally(() => { coldDaysInflight.delete(key) })
}

function patchColdDayList(gid, iso, field, mutate) {
  const key = `${gid}|${iso}`
  const cached = coldDays.get(key)
  if (!cached) return
  coldDays.set(key, { ...cached, data: { ...cached.data, [field]: mutate(cached.data[field]) } })
  notifyColdDays()
}

export function useDaysMaterials(dates) {
  const { groupId } = useGroup()
  const hotNotes = useNotes()
  const hotLinks = useLessonLinks()
  const hotHomework = useHomework()
  const datesKey = dates.join('|')
  const [coldTick, setColdTick] = useState(0)

  useEffect(() => {
    const listener = () => setColdTick((tick) => tick + 1)
    coldDaysListeners.add(listener)
    if (!db || !groupId) return () => { coldDaysListeners.delete(listener) }
    datesKey.split('|').forEach((iso) => {
      if (iso && !inHotWindow(iso)) loadColdDay(groupId, iso)
    })
    return () => { coldDaysListeners.delete(listener) }
  }, [datesKey, groupId])

  return useMemo(() => {
    const byDate = {}
    for (const iso of datesKey.split('|')) {
      if (!iso) continue
      if (inHotWindow(iso)) {
        byDate[iso] = {
          notes: hotNotes.filter((n) => n.date === iso),
          links: hotLinks.filter((l) => l.date === iso),
          homework: hotHomework.filter((h) => h.date === iso),
        }
      } else {
        byDate[iso] = groupId ? (coldDays.get(`${groupId}|${iso}`)?.data ?? EMPTY_MATERIALS) : EMPTY_MATERIALS
      }
    }
    return byDate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datesKey, hotNotes, hotLinks, hotHomework, coldTick, groupId])
}

export function useLessonNotes(lessonKey, date) {
  const { groupId } = useGroup()
  const hot = useNotes()
  const cold = !inHotWindow(date)
  const lessonQuery = useMemo(
    () => (cold && db && groupId && lessonKey && date
      ? query(groupCol(groupId, 'notes'), where('lessonKey', '==', lessonKey), where('date', '==', date), limit(LESSON_LIMIT))
      : null),
    [cold, groupId, lessonKey, date],
  )
  const coldNotes = useCachedQuery(groupId ? KEY.lessonNotes(groupId, lessonKey, date) : null, lessonQuery, listFromSnap)
  return useMemo(
    () => (cold ? coldNotes : hot.filter((n) => n.lessonKey === lessonKey && n.date === date)),
    [cold, hot, coldNotes, lessonKey, date],
  )
}

export function useLessonHomework(lessonKey, date) {
  const { groupId } = useGroup()
  const hot = useHomework()
  const cold = !inHotWindow(date)
  const lessonQuery = useMemo(
    () => (cold && db && groupId && lessonKey && date
      ? query(groupCol(groupId, 'homework'), where('lessonKey', '==', lessonKey), where('date', '==', date), limit(LESSON_LIMIT))
      : null),
    [cold, groupId, lessonKey, date],
  )
  const coldHomework = useCachedQuery(groupId ? KEY.lessonHomework(groupId, lessonKey, date) : null, lessonQuery, listFromSnap)
  return useMemo(
    () => (cold ? coldHomework : hot.filter((h) => h.lessonKey === lessonKey && h.date === date)),
    [cold, hot, coldHomework, lessonKey, date],
  )
}

export function useLessonLinksFor(lessonKey, date) {
  const { groupId } = useGroup()
  const hot = useLessonLinks()
  const cold = !inHotWindow(date)
  const lessonQuery = useMemo(
    () => (cold && db && groupId && lessonKey && date
      ? query(groupCol(groupId, 'lessonLinks'), where('lessonKey', '==', lessonKey), where('date', '==', date), limit(LESSON_LIMIT))
      : null),
    [cold, groupId, lessonKey, date],
  )
  const coldLinks = useCachedQuery(groupId ? KEY.lessonLinks(groupId, lessonKey, date) : null, lessonQuery, listFromSnap)
  return useMemo(
    () => (cold ? coldLinks : hot.filter((l) => l.lessonKey === lessonKey && l.date === date)),
    [cold, hot, coldLinks, lessonKey, date],
  )
}

/* ------------------------------------------------------------------ */
/*  Запись: шаблон расписания                                          */
/* ------------------------------------------------------------------ */

export async function saveTemplateMeta(template, meta) {
  const gid = resolveGid()
  await setDoc(doc(db, 'groups', gid, 'schedule', 'template'), { ...meta }, { merge: true })
  applyScheduleWrite(gid, (s) => ({ template: { ...s.template, ...meta } }))
}

export async function saveTemplateDay(dayKey, day) {
  const gid = resolveGid()
  await setDoc(doc(db, 'groups', gid, 'schedule', 'template'), { days: { [dayKey]: day } }, { merge: true })
  applyScheduleWrite(gid, (s) => ({
    template: { ...s.template, days: { ...s.template.days, [dayKey]: day } },
  }))
  notifyGroupMembers({
    groupId: gid, type: 'schedule', title: 'Изменилось расписание',
    body: 'Админ обновил шаблон недели', link: `/g/${gid}`,
  })
}

export async function importTemplateFromJson() {
  const gid = resolveGid()
  // Старая группа 118: импортируем её исходный schedule.json.
  // Новые группы: импорт означает сброс к пустому шаблону (случайно чужое расписание не подтянется).
  const source = gid === LEGACY_GROUP_SLUG ? templateFallback : emptyTemplate()
  await setDoc(doc(db, 'groups', gid, 'schedule', 'template'), { ...source, importedAt: serverTimestamp() })
  applyScheduleWrite(gid, () => ({ template: { ...source, importedAt: null } }))
}

/* ------------------------------------------------------------------ */
/*  Запись: оверрайды дат                                              */
/* ------------------------------------------------------------------ */

export async function saveDayOverride(isoDate, lessons, authorEmail) {
  const gid = resolveGid()
  await setDoc(doc(db, 'groups', gid, 'dayOverrides', isoDate), {
    date: isoDate, lessons, updatedAt: serverTimestamp(), updatedBy: authorEmail ?? null,
  })
  applyScheduleWrite(gid, (s) => ({
    overrides: { ...s.overrides, [isoDate]: { date: isoDate, lessons, updatedAt: null, updatedBy: authorEmail ?? null } },
  }))
  notifyGroupMembers({
    groupId: gid, type: 'schedule', title: 'Изменилось расписание',
    body: `Изменён день ${isoDate}`, link: `/g/${gid}?d=${isoDate}`,
  })
}

export async function deleteDayOverride(isoDate) {
  const gid = resolveGid()
  await deleteDoc(doc(db, 'groups', gid, 'dayOverrides', isoDate))
  applyScheduleWrite(gid, (s) => {
    const overrides = { ...s.overrides }
    delete overrides[isoDate]
    return { overrides }
  })
}

/* ------------------------------------------------------------------ */
/*  Запись: конспекты                                                  */
/* ------------------------------------------------------------------ */

export async function addNote({ lessonKey, date, subject, title, url, storagePath, authorEmail, groupId, teacher = null, sizeBytes = null, universityName = null, faculty = null }) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'notes'), {
    lessonKey, date, subject, title, url,
    storagePath: storagePath ?? null,
    teacher: teacher || null, sizeBytes: sizeBytes ?? null,
    universityName: universityName || null, faculty: faculty || null,
    createdAt: serverTimestamp(), createdBy: authorEmail ?? null,
  })
  const note = {
    id: ref.id, lessonKey, date, subject, title, url,
    storagePath: storagePath ?? null, createdAt: null, createdBy: authorEmail ?? null,
    teacher: teacher || null, sizeBytes: sizeBytes ?? null,
    universityName: universityName || null, faculty: faculty || null,
  }
  adjustStorage(gid, sizeBytes || 0)
  if (inHotWindow(date)) patchStore(KEY.notesHot(gid), (list) => [...(list ?? []), note])
  else patchColdDayList(gid, date, 'notes', (list) => [...(list ?? []), note])
  patchStoreIfExists(KEY.lessonNotes(gid, lessonKey, date), (list) => [...(list ?? []), note])
  notifyGroupMembers({
    groupId: gid, type: 'notes', title: `Новый конспект: ${subject}`,
    body: title, link: `/g/${gid}/lesson/${date}/${encodeURIComponent(lessonKey)}`,
  })
  return ref
}

export async function deleteNote(note) {
  const gid = resolveGid(note.groupId)
  await deleteDoc(doc(db, 'groups', gid, 'notes', note.id))
  adjustStorage(gid, -(note.sizeBytes || 0))
  const withoutNote = (list) => (list ?? []).filter((n) => n.id !== note.id)
  if (inHotWindow(note.date)) patchStore(KEY.notesHot(gid), (list) => withoutNote(list))
  else patchColdDayList(gid, note.date, 'notes', withoutNote)
  patchStoreIfExists(KEY.lessonNotes(gid, note.lessonKey, note.date), withoutNote)
}

/* ------------------------------------------------------------------ */
/*  Запись: ссылки                                                     */
/* ------------------------------------------------------------------ */

export async function addLessonLink({ subject, lessonKey, date, url, label, groupId, teacher = null }) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'lessonLinks'), {
    subject,
    lessonKey: lessonKey ?? null,
    date: lessonKey ? (date ?? null) : null,
    url,
    label: label || url,
    teacher: teacher || null,
    createdAt: serverTimestamp(),
  })
  const link = {
    id: ref.id, subject, lessonKey: lessonKey ?? null,
    date: lessonKey ? (date ?? null) : null, url, label: label || url, createdAt: null,
    teacher: teacher || null,
  }
  if (!link.lessonKey) {
    patchStore(KEY.linksMeta(gid), (list) => [...(list ?? []), link])
  } else {
    if (inHotWindow(link.date)) patchStore(KEY.linksHot(gid), (list) => [...(list ?? []), link])
    else patchColdDayList(gid, link.date, 'links', (list) => [...(list ?? []), link])
    patchStoreIfExists(KEY.lessonLinks(gid, link.lessonKey, link.date), (list) => [...(list ?? []), link])
  }
  notifyGroupMembers({
    groupId: gid, type: 'links', title: subject ? `Новая ссылка: ${subject}` : 'Новая ссылка',
    body: link.label, link: `/g/${gid}/materials`,
  })
  return ref
}

export async function addGeneralLink({ url, label, groupId }) {
  return addLessonLink({ subject: null, lessonKey: null, date: null, url, label, groupId })
}

export async function deleteLessonLink(link) {
  const gid = resolveGid(link.groupId)
  await deleteDoc(doc(db, 'groups', gid, 'lessonLinks', link.id))
  const withoutLink = (list) => (list ?? []).filter((l) => l.id !== link.id)
  if (!link.lessonKey) {
    patchStore(KEY.linksMeta(gid), withoutLink)
    return
  }
  if (inHotWindow(link.date)) patchStore(KEY.linksHot(gid), withoutLink)
  else patchColdDayList(gid, link.date, 'links', withoutLink)
  patchStoreIfExists(KEY.lessonLinks(gid, link.lessonKey, link.date), withoutLink)
}

/* ------------------------------------------------------------------ */
/*  Запись: домашние задания                                           */
/* ------------------------------------------------------------------ */

export async function addHomework({ lessonKey, date, subject, text, authorEmail, groupId }) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'homework'), {
    lessonKey, date, subject, text,
    createdAt: serverTimestamp(), createdBy: authorEmail ?? null,
  })
  const item = {
    id: ref.id, lessonKey, date, subject, text, createdAt: null, createdBy: authorEmail ?? null,
  }
  if (inHotWindow(date)) patchStore(KEY.homeworkHot(gid), (list) => [...(list ?? []), item])
  else patchColdDayList(gid, date, 'homework', (list) => [...(list ?? []), item])
  patchStoreIfExists(KEY.lessonHomework(gid, lessonKey, date), (list) => [...(list ?? []), item])
  notifyGroupMembers({
    groupId: gid, type: 'homework', title: `Новое ДЗ: ${subject}`,
    body: text, link: `/g/${gid}/lesson/${date}/${encodeURIComponent(lessonKey)}`,
  })
  return ref
}

export async function deleteHomework(item) {
  const gid = resolveGid(item.groupId)
  await deleteDoc(doc(db, 'groups', gid, 'homework', item.id))
  const withoutItem = (list) => (list ?? []).filter((h) => h.id !== item.id)
  if (inHotWindow(item.date)) patchStore(KEY.homeworkHot(gid), withoutItem)
  else patchColdDayList(gid, item.date, 'homework', withoutItem)
  patchStoreIfExists(KEY.lessonHomework(gid, item.lessonKey, item.date), withoutItem)
}

/* ------------------------------------------------------------------ */
/*  Посещаемость                                                       */
/* ------------------------------------------------------------------ */

export const EMPTY_ATTENDANCE_DAY = { recordsByName: {}, updatedAt: null, updatedBy: null, exists: false }
const EMPTY_ATTENDANCE_WEEK = {}

function attendanceDayFrom(data) {
  const recordsByName = {}
  for (const entry of data.records ?? []) {
    if (entry?.name) recordsByName[entry.name] = entry.status ?? 'present'
  }
  return { recordsByName, updatedAt: data.updatedAt ?? null, updatedBy: data.updatedBy ?? null, exists: true }
}

const attendanceWeekFromSnap = (snap) => {
  const week = {}
  for (const d of snap.docs) week[d.id] = attendanceDayFrom(d.data())
  return week
}

export function useAttendanceWeek(isoDate) {
  const { groupId } = useGroup()
  const weekStart = useMemo(() => toISODate(startOfWeek(fromISODate(isoDate))), [isoDate])
  const weekQuery = useMemo(
    () => (db && groupId
      ? query(
        groupCol(groupId, 'attendance'),
        where('date', '>=', weekStart),
        where('date', '<=', toISODate(addDays(fromISODate(weekStart), 6))),
        orderBy('date', 'asc'),
      )
      : null),
    [groupId, weekStart],
  )
  return useLiveQuery(
    groupId ? KEY.attendanceWeek(groupId, weekStart) : null,
    weekQuery, attendanceWeekFromSnap, DEFAULT_KEEP_ALIVE, EMPTY_ATTENDANCE_WEEK,
  )
}

export const ATTENDANCE_HISTORY_PAGE = 20

export function useAttendanceHistory(pageLimit = ATTENDANCE_HISTORY_PAGE) {
  const { groupId } = useGroup()
  const historyQuery = useMemo(
    () => (db && groupId
      ? query(groupCol(groupId, 'attendance'), orderBy('date', 'desc'), limit(pageLimit))
      : null),
    [groupId, pageLimit],
  )
  return useCachedQuery(groupId ? KEY.attendanceHistory(groupId, pageLimit) : null, historyQuery, datedFromSnap)
}

export async function saveAttendance(isoDate, records, authorEmail) {
  const gid = resolveGid()
  await setDoc(doc(db, 'groups', gid, 'attendance', isoDate), {
    date: isoDate, records, updatedAt: serverTimestamp(), updatedBy: authorEmail ?? null,
  })
  const weekStart = toISODate(startOfWeek(fromISODate(isoDate)))
  patchStore(KEY.attendanceWeek(gid, weekStart), (week) => ({
    ...(week ?? {}),
    [isoDate]: {
      recordsByName: Object.fromEntries(records.map((r) => [r.name, r.status])),
      updatedAt: null, updatedBy: authorEmail ?? null, exists: true,
    },
  }))
  const entry = { date: isoDate, records, updatedAt: null, updatedBy: authorEmail ?? null }
  patchStoresByPrefix(ATTENDANCE_HISTORY_PREFIX(gid), (list) => (
    [entry, ...(list ?? [])].filter((item) => item.date !== isoDate)
      .sort((a, b) => (a.date < b.date ? 1 : -1))
  ))
  notifyGroupMembers({
    groupId: gid, type: 'attendance', title: 'Отмечена посещаемость',
    body: `День ${isoDate}`, link: `/g/${gid}/admin`,
  })
}

export const tsToDate = (ts) => (ts instanceof Timestamp ? ts.toDate() : null)
