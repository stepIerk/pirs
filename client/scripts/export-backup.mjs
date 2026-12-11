/**
 * Бэкап Firestore в JSON на тарифе Spark (встроенный Managed Export
 * там недоступен — он требует Blaze и бакет GCS).
 *
 * Как работает: вход существующим админом (email/пароль из env — в репозиторий
 * и в чат пароль не пишем), чтение всех legacy-коллекций клиентским SDK,
 * запись в backups/backup-<timestamp>/ по файлу на коллекцию.
 * Чтения тарифицируются как обычные (у вас сотни документов — пренебрежимо
 * на фоне лимита Spark 50k чтений/день).
 *
 * Запуск (из корня репозитория):
 *   ADMIN_EMAIL=ваш@email ADMIN_PASSWORD=*** node client/scripts/export-backup.mjs
 * Опционально BACKUP_DIR=/path — куда писать (по умолчанию ../../backups).
 */
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, collection, getDocs } from 'firebase/firestore'
import { mkdir, writeFile, copyFile } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const firebaseConfig = {
  apiKey: 'AIzaSyAWHvrU8QUIgwEfKGH5CkWxIVvmbrfauis',
  authDomain: 'oneoneeight-4c24d.firebaseapp.com',
  projectId: 'oneoneeight-4c24d',
  storageBucket: 'oneoneeight-4c24d.firebasestorage.app',
  messagingSenderId: '1058095714678',
  appId: '1:1058095714678:web:0d74472ee7a1615f80ea57',
}

const COLLECTIONS = [
  'schedule', 'dayOverrides', 'notes', 'homework', 'lessonLinks', 'attendance', 'admins', 'leaders',
]

function serialize(value) {
  if (value == null) return value
  if (typeof value === 'object' && typeof value.seconds === 'number' && typeof value.nanoseconds === 'number') {
    return { $timestamp: { seconds: value.seconds, nanoseconds: value.nanoseconds } }
  }
  if (value instanceof Date) return { $date: value.toISOString() }
  if (Array.isArray(value)) return value.map(serialize)
  if (typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) out[k] = serialize(v)
    return out
  }
  return value
}

async function main() {
  const email = process.env.ADMIN_EMAIL
  const password = process.env.ADMIN_PASSWORD
  if (!email || !password) {
    console.error('Нужны ADMIN_EMAIL и ADMIN_PASSWORD в окружении (пароль в файлы/репозиторий не пишите).')
    process.exit(1)
  }

  const app = initializeApp(firebaseConfig)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const cred = await signInWithEmailAndPassword(auth, email, password)
  console.log(`Вход выполнен: ${cred.user.email} (uid ${cred.user.uid})`)

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const scriptDir = dirname(fileURLToPath(import.meta.url))
  const backupRoot = process.env.BACKUP_DIR
    ? resolve(process.env.BACKUP_DIR)
    : resolve(scriptDir, '..', '..', 'backups')
  const dir = join(backupRoot, `backup-${stamp}`)
  await mkdir(dir, { recursive: true })

  let total = 0
  for (const name of COLLECTIONS) {
    const snap = await getDocs(collection(db, name))
    const documents = snap.docs.map((d) => ({ id: d.id, data: serialize(d.data()) }))
    total += documents.length
    await writeFile(
      join(dir, `${name}.json`),
      JSON.stringify({ exportedAt: new Date().toISOString(), collection: name, documents }, null, 2),
    )
    console.log(`${name}: ${documents.length} документов`)
  }

  // Исходники расписания/студентов из кода — тоже в бэкап
  for (const file of ['schedule.json', 'students.json']) {
    try {
      await copyFile(resolve(scriptDir, '..', 'src', 'data', file), join(dir, file))
    } catch { /* файла может не быть в этой ветке — не критично */ }
  }

  await writeFile(join(dir, 'MANIFEST.json'), JSON.stringify({
    exportedAt: new Date().toISOString(),
    projectId: firebaseConfig.projectId,
    totalDocuments: total,
    collections: COLLECTIONS,
    note: 'Файлы конспектов лежат в Yandex Object Storage и экспортом не затрагиваются (в документах — url/storagePath).',
  }, null, 2))

  console.log(`\nГотово: ${total} документов -> ${dir}`)
  console.log('Скопируйте папку бэкапа в надёжное место (папка backups/ в .gitignore).')
}

main().catch((err) => {
  console.error('Экспорт не удался:', err?.code ?? '', err?.message ?? err)
  process.exit(1)
})
