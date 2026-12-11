import {
  doc, collection, getDoc, getDocs, setDoc, addDoc, updateDoc, deleteDoc,
  writeBatch, serverTimestamp,
} from 'firebase/firestore'
import { db, auth } from './config'
import { WEEK_KEYS, DAY_LABELS, WEEKDAY_TITLES } from '../utils/dates'
import legacyTemplate from '../data/schedule.json'
import legacyStudents from '../data/students.json'

/**
 * Группы (мультитенантность): создание, вступление по инвайту, роли,
 * список группы (roster), инвайты и миграция старой группы 118.
 *
 * ВАЖНО про миграцию: данные старой группы НЕ удаляются и НЕ двигаются.
 * Импорт только КОПИРУЕТ документы из топ-левел коллекций в
 * groups/{LEGACY_GROUP_SLUG}/... с теми же ID и полями (url/storagePath
 * файлов Yandex сохраняются как есть). Повторный запуск безопасен:
 * документы перезаписываются идентичными данными.
 */
export const LEGACY_GROUP_SLUG = 'mgu-vmk-118'

export const COURSE_LEVELS = [
  { id: 'bachelor', label: 'Бакалавриат', code: 'b' },
  { id: 'specialist', label: 'Специалитет', code: 's' },
  { id: 'master', label: 'Магистратура', code: 'm' },
  { id: 'postgraduate', label: 'Аспирантура', code: 'a' },
  { id: 'other', label: 'Другое', code: 'x' },
]

export const DEFAULT_NOTIF_PREFS = {
  homework: true,
  schedule: true,
  notes: true,
  links: true,
  attendance: false,
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y',
  ь: '', э: 'e', ю: 'yu', я: 'ya',
}

export function slugify(text) {
  return String(text ?? '')
    .toLowerCase()
    .split('')
    .map((ch) => TRANSLIT[ch] ?? ch)
    .join('')
    .replace(/[^a-z0-9а-яё-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
}

function randomToken(bytes = 24) {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Пустой недельный шаблон для новой группы (структура как у schedule.json). */
export function emptyTemplate(meta = {}) {
  const days = {}
  for (const key of WEEK_KEYS) {
    days[key] = { label: DAY_LABELS[key], title: WEEKDAY_TITLES[key], lessons: [] }
  }
  return {
    group: meta.groupName ?? '',
    course: meta.courseLabel ?? '',
    title: meta.title ?? '',
    days,
  }
}

export function buildSlug({ universityId, courseLevelId, courseNumber, groupName }) {
  const level = COURSE_LEVELS.find((l) => l.id === courseLevelId) ?? COURSE_LEVELS[0]
  const uni = slugify(universityId || 'university') || 'university'
  const grp = slugify(groupName) || 'group'
  return `${uni}-${level.code}${courseNumber || 1}-${grp}`
}

async function reserveSlug(baseSlug) {
  for (let n = 1; n <= 50; n += 1) {
    const slug = n === 1 ? baseSlug : `${baseSlug}-${n}`
    const snap = await getDoc(doc(db, 'slugs', slug))
    if (!snap.exists()) return slug
  }
  throw new Error('Не удалось подобрать уникальный адрес группы, попробуйте другое название')
}

/**
 * Создание группы: резервирует slug, создаёт документ группы, членство
 * создателя (admin), зеркало memberships, пустой шаблон и инвайт.
 * Возвращает { groupId, inviteToken }.
 */
export async function createGroup({ user, profile, university, courseLevelId, courseNumber, groupName, faculty, title, rosterNames = [] }) {
  if (!db || !user) throw new Error('Firebase не настроен или вы не вошли')
  const level = COURSE_LEVELS.find((l) => l.id === courseLevelId) ?? COURSE_LEVELS[0]
  const baseSlug = buildSlug({
    universityId: university.id, courseLevelId, courseNumber, groupName,
  })
  const groupId = await reserveSlug(baseSlug)
  const courseLabel = `${level.label.toLowerCase()} · ${courseNumber} курс`
  const finalTitle = (title || '').trim() || `Расписание группы ${groupName.trim()}`
  const displayName = profile?.displayName || user.displayName || user.email
  const inviteToken = randomToken(24)

  // Последовательные записи (НЕ одним batch): правила проверяют уже
  // закоммиченные документы (создатель группы, членство админа) — внутри
  // одного batch get() их не видит.
  await setDoc(doc(db, 'slugs', groupId), { groupId, createdBy: user.uid, createdAt: serverTimestamp() })
  await setDoc(doc(db, 'groups', groupId), {
    slug: groupId,
    universityId: university.id ?? null,
    universityName: university.name,
    universityCity: university.city ?? '',
    faculty: ((typeof faculty === 'string' ? faculty : faculty?.name) || '').trim() || null,
    facultyId: (typeof faculty === 'object' && faculty?.id) ? faculty.id : null,
    courseLevel: level.id,
    courseLevelLabel: level.label,
    courseNumber: Number(courseNumber) || 1,
    courseLabel,
    groupName: groupName.trim(),
    title: finalTitle,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
  })
  await setDoc(doc(db, 'groups', groupId, 'members', user.uid), {
    role: 'admin',
    displayName,
    email: user.email,
    joinedAt: serverTimestamp(),
    notifPrefs: { ...DEFAULT_NOTIF_PREFS },
  })
  const batch = writeBatch(db)
  batch.set(doc(db, 'users', user.uid, 'memberships', groupId), {
    role: 'admin', displayName, joinedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'groups', groupId, 'schedule', 'template'), {
    ...emptyTemplate({ groupName: groupName.trim(), courseLabel, title: finalTitle }),
    createdAt: serverTimestamp(),
  })
  batch.set(doc(db, 'invites', groupId), {
    token: inviteToken,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    revokedAt: null,
    expiresAt: null,
  })
  const names = [...new Set(rosterNames.map((n) => n.trim()).filter(Boolean))]
  for (const fullName of names) {
    batch.set(doc(db, 'groups', groupId, 'roster', slugify(fullName) || randomToken(6)), { fullName })
  }
  await batch.commit()
  return { groupId, inviteToken }
}

/** Метаданные группы (разрешён get авторизованным; список групп не отдаём). */
export async function fetchGroupMeta(groupId) {
  if (!db || !groupId) return null
  const snap = await getDoc(doc(db, 'groups', groupId))
  return snap.exists() ? { id: snap.id, ...snap.data() } : null
}

/**
 * Вступление по инвайту. Токен проверяется правилами при создании
 * members/{uid} (сверить токен можно только внутри правила по get(),
 * прочитать invites/{groupId} вступающему нельзя специально).
 * После создания членства поле inviteToken сразу зачищается.
 */
export async function joinGroupByInvite({ groupId, inviteToken, profile }) {
  const user = auth.currentUser
  if (!db || !user) throw new Error('Сначала войдите или зарегистрируйтесь')
  const displayName = profile?.displayName || user.displayName || user.email
  const memberRef = doc(db, 'groups', groupId, 'members', user.uid)
  const existing = await getDoc(memberRef)
  if (existing.exists()) return { alreadyMember: true }
  // Последовательно: правило зеркала memberships требует уже существующее членство
  await setDoc(memberRef, {
    role: 'student',
    displayName,
    email: user.email,
    joinedAt: serverTimestamp(),
    inviteToken,
    notifPrefs: { ...DEFAULT_NOTIF_PREFS },
  })
  await setDoc(doc(db, 'users', user.uid, 'memberships', groupId), {
    role: 'student', displayName, joinedAt: serverTimestamp(),
  })
  // Токен в документе членства больше не нужен: зачищаем, чтобы не светился.
  await updateDoc(memberRef, { inviteToken: null }).catch(() => {})
  return { alreadyMember: false }
}

/** Активный инвайт группы (только для админа — для экрана «поделиться»). */
export async function fetchInvite(groupId) {
  if (!db) return null
  const snap = await getDoc(doc(db, 'invites', groupId))
  return snap.exists() ? snap.data() : null
}

export async function rotateInvite(groupId) {
  const user = auth.currentUser
  const token = randomToken(24)
  await setDoc(doc(db, 'invites', groupId), {
    token, createdBy: user?.uid ?? null, createdAt: serverTimestamp(),
    revokedAt: null, expiresAt: null,
  })
  return token
}

export async function revokeInvite(groupId) {
  await updateDoc(doc(db, 'invites', groupId), { revokedAt: serverTimestamp() })
}

export function inviteLink(groupId, token) {
  return `${location.origin}${import.meta.env.BASE_URL}#/join/${groupId}/${token}`
}

/* ------------------------------- Члены и roster ------------------------------ */

export async function listMembers(groupId) {
  if (!db) return []
  const snap = await getDocs(collection(db, 'groups', groupId, 'members'))
  return snap.docs.map((d) => ({ uid: d.id, ...d.data() }))
}

export async function setMemberRole(groupId, uid, role) {
  const batch = writeBatch(db)
  batch.update(doc(db, 'groups', groupId, 'members', uid), { role })
  batch.set(doc(db, 'users', uid, 'memberships', groupId), { role }, { merge: true })
  await batch.commit()
}

export async function removeMember(groupId, uid) {
  const batch = writeBatch(db)
  batch.delete(doc(db, 'groups', groupId, 'members', uid))
  batch.delete(doc(db, 'users', uid, 'memberships', groupId))
  await batch.commit()
}

export async function listRoster(groupId) {
  if (!db) return []
  const snap = await getDocs(collection(db, 'groups', groupId, 'roster'))
  return snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => a.fullName.localeCompare(b.fullName, 'ru'))
}

export async function addRosterNames(groupId, names) {
  const clean = [...new Set(names.map((n) => n.trim()).filter(Boolean))]
  if (!clean.length) return 0
  const batch = writeBatch(db)
  for (const fullName of clean) {
    batch.set(doc(db, 'groups', groupId, 'roster', slugify(fullName) || randomToken(6)), { fullName }, { merge: true })
  }
  await batch.commit()
  return clean.length
}

export async function removeRosterEntry(groupId, rosterId) {
  await deleteDoc(doc(db, 'groups', groupId, 'roster', rosterId))
}

/* -------- Миграция старой группы 118: только КОПИРОВАНИЕ, ничего не удаляем -------- */

async function copyCollection(groupId, name, transform) {
  const snap = await getDocs(collection(db, name))
  const batch = writeBatch(db)
  let count = 0
  for (const d of snap.docs) {
    const data = transform ? transform(d.data()) : d.data()
    batch.set(doc(db, 'groups', groupId, name, d.id), data)
    count += 1
    if (count % 400 === 0) await batch.commit()
  }
  if (count % 400 !== 0) await batch.commit()
  return count
}

/**
 * Идемпотентный импорт данных старой группы 118 в новую группу:
 * - schedule/template и schedule.json-fallback (если в Firestore пусто),
 * - dayOverrides, notes, homework, lessonLinks, attendance — КОПИИ с теми же ID,
 * - roster из students.json.
 * Старые коллекции и файлы в Yandex не трогаются вообще; url/storagePath
 * конспектов остаются прежними, поэтому все существующие ссылки живы.
 */
export async function importLegacy118(groupId) {
  if (!db) throw new Error('Firebase не настроен')
  const report = {}
  const templateSnap = await getDoc(doc(db, 'schedule', 'template'))
  if (templateSnap.exists()) {
    await setDoc(doc(db, 'groups', groupId, 'schedule', 'template'), templateSnap.data())
    report.template = 'firestore'
  } else {
    await setDoc(doc(db, 'groups', groupId, 'schedule', 'template'), { ...legacyTemplate })
    report.template = 'schedule.json'
  }
  report.dayOverrides = await copyCollection(groupId, 'dayOverrides')
  report.notes = await copyCollection(groupId, 'notes')
  report.homework = await copyCollection(groupId, 'homework')
  report.lessonLinks = await copyCollection(groupId, 'lessonLinks')
  report.attendance = await copyCollection(groupId, 'attendance')
  await addRosterNames(groupId, legacyStudents.students ?? [])
  report.roster = (legacyStudents.students ?? []).length
  return report
}

/** Создать группу-наследницу 118, если её ещё нет (идемпотентно). */
export async function ensureLegacyGroup() {
  const existing = await fetchGroupMeta(LEGACY_GROUP_SLUG)
  if (existing) return existing
  const batch = writeBatch(db)
  batch.set(doc(db, 'groups', LEGACY_GROUP_SLUG), {
    slug: LEGACY_GROUP_SLUG,
    universityId: 'msu',
    universityName: 'МГУ имени М.В. Ломоносова',
    universityCity: 'Москва',
    faculty: 'ВМК',
    courseLevel: 'bachelor',
    courseLevelLabel: 'Бакалавриат',
    courseNumber: 1,
    courseLabel: 'бакалавриат · 1 курс',
    groupName: '118',
    title: legacyTemplate.title ?? 'Расписание группы 118',
    createdBy: auth.currentUser?.uid ?? null,
    createdAt: serverTimestamp(),
    legacy: true,
  })
  await batch.commit()
  return fetchGroupMeta(LEGACY_GROUP_SLUG)
}

export { addDoc }

/** Бутстрап группы 118 для legacy-админа: создаёт группу (если нет),
 * добавляет вызывающего админом и зеркало членства. Данные не копирует —
 * копирование отдельно делает importLegacy118. */
export async function bootstrapLegacyGroupForUser(user, profile) {
  await ensureLegacyGroup()
  const memberRef = doc(db, 'groups', LEGACY_GROUP_SLUG, 'members', user.uid)
  const existing = await getDoc(memberRef)
  if (existing.exists()) return LEGACY_GROUP_SLUG
  const displayName = profile?.displayName || user.displayName || user.email
  await setDoc(memberRef, {
    role: 'admin', displayName, email: user.email,
    joinedAt: serverTimestamp(), notifPrefs: { ...DEFAULT_NOTIF_PREFS },
  })
  const batch = writeBatch(db)
  batch.set(doc(db, 'users', user.uid, 'memberships', LEGACY_GROUP_SLUG), {
    role: 'admin', displayName, joinedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'invites', LEGACY_GROUP_SLUG), {
    token: randomToken(24), createdBy: user.uid,
    createdAt: serverTimestamp(), revokedAt: null, expiresAt: null,
  }, { merge: true })
  await batch.commit()
  return LEGACY_GROUP_SLUG
}
