/**
 * Восстановление legacy-коллекций из бэкапа (export-backup.mjs).
 * Без флага --apply только печатает план (dry-run), ничего не пишет.
 *
 * Запуск (из корня репозитория):
 *   ADMIN_EMAIL=ваш@email ADMIN_PASSWORD=*** \
 *     node client/scripts/restore-backup.mjs backups/backup-<timestamp> --apply
 */
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, doc, setDoc, Timestamp } from 'firebase/firestore'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const firebaseConfig = {
  apiKey: 'AIzaSyAWHvrU8QUIgwEfKGH5CkWxIVvmbrfauis',
  authDomain: 'oneoneeight-4c24d.firebaseapp.com',
  projectId: 'oneoneeight-4c24d',
  storageBucket: 'oneoneeight-4c24d.firebasestorage.app',
  messagingSenderId: '1058095714678',
  appId: '1:1058095714678:web:0d74472ee7a1615f80ea57',
}

const ALLOWED = new Set(['schedule', 'dayOverrides', 'notes', 'homework', 'lessonLinks', 'attendance', 'admins', 'leaders'])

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

async function main() {
  const dir = process.argv[2]
  const apply = process.argv.includes('--apply')
  if (!dir) {
    console.error('Укажите папку бэкапа: node client/scripts/restore-backup.mjs backups/backup-<timestamp> [--apply]')
    process.exit(1)
  }

  const files = (await readdir(dir)).filter((f) => f.endsWith('.json') && ALLOWED.has(f.replace('.json', '')))
  const plan = []
  for (const file of files) {
    const parsed = JSON.parse(await readFile(join(dir, file), 'utf8'))
    const name = file.replace('.json', '')
    plan.push({ name, count: parsed.documents?.length ?? 0, documents: parsed.documents ?? [] })
    console.log(`${name}: ${parsed.documents?.length ?? 0} документов`)
  }

  if (!apply) {
    console.log('\nDry-run: ничего не записано. Для применения добавьте --apply и ADMIN_EMAIL/ADMIN_PASSWORD.')
    return
  }

  const email = process.env.ADMIN_EMAIL
  const password = process.env.ADMIN_PASSWORD
  if (!email || !password) {
    console.error('Для --apply нужны ADMIN_EMAIL и ADMIN_PASSWORD в окружении.')
    process.exit(1)
  }

  const app = initializeApp(firebaseConfig)
  const auth = getAuth(app)
  const db = getFirestore(app)
  await signInWithEmailAndPassword(auth, email, password)

  let total = 0
  for (const { name, documents } of plan) {
    for (const { id, data } of documents) {
      await setDoc(doc(db, name, id), deserialize(data))
      total += 1
    }
    console.log(`${name}: записано ${documents.length}`)
  }
  console.log(`\nВосстановление завершено: ${total} документов.`)
}

main().catch((err) => {
  console.error('Восстановление не удалось:', err?.code ?? '', err?.message ?? err)
  process.exit(1)
})
