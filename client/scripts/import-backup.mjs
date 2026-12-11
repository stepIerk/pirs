/**
 * Импорт бэкапа СТАРОГО проекта в НОВЫЙ Firebase-проект (этот репозиторий).
 *
 * Бэкап делается в старом репозитории: node client/scripts/export-backup.mjs
 * Здесь скрипт:
 *   1. читает папку бэкапа (notes.json, homework.json, ...),
 *   2. пишет КОПИИ документов в groups/{groupId}/... нового проекта с теми же ID
 *      (url/storagePath файлов Yandex сохраняются — бакет общий, файлы не двигаются),
 *   3. schedule: из экспорта коллекции ИЛИ из исходного schedule.json шаблона,
 *   4. students.json из бэкапа -> roster группы.
 *
 * Предусловие: группа {groupId} уже создана в НОВОМ проекте через сайт,
 * а пользователь из env является её администратором (членство admin).
 *
 * Запуск (из корня НОВОГО репозитория):
 *   ADMIN_EMAIL=ваш@email ADMIN_PASSWORD=*** \
 *     node client/scripts/import-backup.mjs /path/to/backup-... [--group=mgu-vmk-118] [--apply]
 * Без --apply — сухой прогон со счётчиками, ничего не пишет.
 * Конфиг нового проекта берётся из client/.env.local (VITE_FIREBASE_*)
 * или из env с теми же именами.
 */
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, doc, setDoc, getDoc, writeBatch, Timestamp } from 'firebase/firestore'
import { readFile, readdir } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const clientDir = resolve(scriptDir, '..')

async function loadEnvLocal() {
  const env = {}
  try {
    const text = await readFile(join(clientDir, '.env.local'), 'utf8')
    for (const line of text.split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i)
      if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  } catch { /* файла может не быть — тогда только process.env */ }
  return env
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i',
  й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't',
  у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y',
  ь: '', э: 'e', ю: 'yu', я: 'ya',
}

function slugify(text) {
  return String(text ?? '').toLowerCase().split('').map((ch) => TRANSLIT[ch] ?? ch).join('')
    .replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 80)
}

function deserialize(value) {
  if (Array.isArray(value)) return value.map(deserialize)
  if (value && typeof value === 'object') {
    if (value.$timestamp && typeof value.$timestamp.seconds === 'number') {
      return new Timestamp(value.$timestamp.seconds, value.$timestamp.nanoseconds ?? 0)
    }
    if (value.$date) return new Date(value.$date)
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = deserialize(v)
    return out
  }
  return value
}

const COLLECTIONS = ['dayOverrides', 'notes', 'homework', 'lessonLinks', 'attendance']

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')) } catch { return null }
}

async function main() {
  const dir = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : null
  const apply = process.argv.includes('--apply')
  const groupArg = process.argv.find((a) => a.startsWith('--group='))
  const groupId = groupArg ? groupArg.slice('--group='.length) : 'mgu-vmk-118'
  if (!dir) {
    console.error('Укажите папку бэкапа: node client/scripts/import-backup.mjs /path/to/backup-... [--group=...] [--apply]')
    process.exit(1)
  }

  // --- План импорта (читаем файлы до любого входа) ---
  const plan = [] // {label, writes: [{path:[...], data}]}
  const scheduleParsed = await readJson(join(dir, 'schedule.json'))
  if (scheduleParsed?.documents?.length) {
    for (const { id, data } of scheduleParsed.documents) {
      if (id === 'template') plan.push({ label: 'schedule/template (из экспорта)', path: ['groups', groupId, 'schedule', 'template'], data: deserialize(data) })
    }
  } else if (scheduleParsed?.days) {
    plan.push({ label: 'schedule/template (из schedule.json)', path: ['groups', groupId, 'schedule', 'template'], data: scheduleParsed })
  }

  for (const name of COLLECTIONS) {
    const parsed = await readJson(join(dir, `${name}.json`))
    if (!parsed?.documents?.length) { console.log(`${name}: пусто/нет файла`); continue }
    for (const { id, data } of parsed.documents) {
      plan.push({ label: `${name}/${id}`, path: ['groups', groupId, name, id], data: deserialize(data) })
    }
  }

  const studentsParsed = await readJson(join(dir, 'students.json'))
  const students = Array.isArray(studentsParsed?.students) ? studentsParsed.students : []
  for (const fullName of students) {
    plan.push({ label: `roster/${fullName}`, path: ['groups', groupId, 'roster', slugify(fullName) || `student-${Math.abs(hash(fullName))}`], data: { fullName } })
  }

  // Сводка по коллекциям
  const counts = {}
  for (const item of plan) counts[item.label.split('/')[0]] = (counts[item.label.split('/')[0]] ?? 0) + 1
  console.log('План импорта в группу', groupId, '(новый проект):')
  for (const [k, v] of Object.entries(counts)) console.log(`  ${k}: ${v}`)
  console.log(`  Итого документов: ${plan.length}`)

  if (!apply) {
    console.log('\nDry-run: ничего не записано. Для применения: --apply и ADMIN_EMAIL/ADMIN_PASSWORD (админ группы в НОВОМ проекте).')
    return
  }

  const localEnv = await loadEnvLocal()
  const cfg = (name) => process.env[name] || localEnv[name] || ''
  const firebaseConfig = {
    apiKey: cfg('VITE_FIREBASE_API_KEY'),
    authDomain: cfg('VITE_FIREBASE_AUTH_DOMAIN'),
    projectId: cfg('VITE_FIREBASE_PROJECT_ID'),
    storageBucket: cfg('VITE_FIREBASE_STORAGE_BUCKET'),
    messagingSenderId: cfg('VITE_FIREBASE_MESSAGING_SENDER_ID'),
    appId: cfg('VITE_FIREBASE_APP_ID'),
  }
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    console.error('Нет конфига нового проекта: заполните client/.env.local (VITE_FIREBASE_*) — см. SETUP.md.')
    process.exit(1)
  }
  const email = process.env.ADMIN_EMAIL
  const password = process.env.ADMIN_PASSWORD
  if (!email || !password) {
    console.error('Нужны ADMIN_EMAIL/ADMIN_PASSWORD (аккаунт-админ группы в НОВОМ проекте).')
    process.exit(1)
  }

  const app = initializeApp(firebaseConfig)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const cred = await signInWithEmailAndPassword(auth, email, password)
  console.log(`Вход: ${cred.user.email} -> проект ${firebaseConfig.projectId}`)

  const memberSnap = await getDoc(doc(db, 'groups', groupId, 'members', cred.user.uid))
  if (!memberSnap.exists() || memberSnap.data().role !== 'admin') {
    console.error(`Пользователь не является админом группы ${groupId} в новом проекте. Сначала создайте группу через сайт этим аккаунтом.`)
    process.exit(1)
  }

  let written = 0
  for (let i = 0; i < plan.length; i += 400) {
    const batch = writeBatch(db)
    for (const item of plan.slice(i, i + 400)) {
      batch.set(doc(db, ...item.path), item.data)
    }
    await batch.commit()
    written += Math.min(400, plan.length - i)
    console.log(`Записано: ${written}/${plan.length}`)
  }
  console.log('\nИмпорт завершён. Старый проект и бакет Yandex не изменялись.')
}

function hash(s) { let h = 0; for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) | 0; return h }

main().catch((err) => {
  console.error('Импорт не удался:', err?.code ?? '', err?.message ?? err)
  process.exit(1)
})
