import { useEffect, useMemo, useState } from 'react'
import { doc, collection, addDoc, deleteDoc, setDoc, updateDoc,
  getDoc, getDocs, query, where, orderBy, limit,
  serverTimestamp, Timestamp, writeBatch,
} from 'firebase/firestore'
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

export async function addNote({ lessonKey, date, subject, title, url, storagePath, authorEmail, groupId }) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'notes'), {
    lessonKey, date, subject, title, url,
    storagePath: storagePath ?? null,
    createdAt: serverTimestamp(), createdBy: authorEmail ?? null,
  })
  const note = {
    id: ref.id, lessonKey, date, subject, title, url,
    storagePath: storagePath ?? null, createdAt: null, createdBy: authorEmail ?? null,
  }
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
  const withoutNote = (list) => (list ?? []).filter((n) => n.id !== note.id)
  if (inHotWindow(note.date)) patchStore(KEY.notesHot(gid), (list) => withoutNote(list))
  else patchColdDayList(gid, note.date, 'notes', withoutNote)
  patchStoreIfExists(KEY.lessonNotes(gid, note.lessonKey, note.date), withoutNote)
}

/* ------------------------------------------------------------------ */
/*  Запись: ссылки                                                     */
/* ------------------------------------------------------------------ */

export async function addLessonLink({ subject, lessonKey, date, url, label, groupId }) {
  const gid = resolveGid(groupId)
  const ref = await addDoc(groupCol(gid, 'lessonLinks'), {
    subject,
    lessonKey: lessonKey ?? null,
    date: lessonKey ? (date ?? null) : null,
    url,
    label: label || url,
    createdAt: serverTimestamp(),
  })
  const link = {
    id: ref.id, subject, lessonKey: lessonKey ?? null,
    date: lessonKey ? (date ?? null) : null, url, label: label || url, createdAt: null,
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
