/**
 * Импорт контента «Очевидно» (~/dev/Ochevidno) в публичную библиотеку pirs.
 *
 * Что делает (с --apply):
 *   1. читает content/manifest.json «Очевидно»: предметы и материалы
 *      (основной файл + опциональные .cards.md/.test.md);
 *   2. загружает каждый файл в Yandex Object Storage под префикс
 *      public/materials/{uid}/... через presigner (action put-public);
 *   3. создаёт/обновляет документы publicMaterials/{manifestId} со статусом
 *      published, ссылками url/cardsUrl/testUrl и счётчиками
 *      cardsCount/testCount (идемпотентно: повторный запуск обновляет те же
 *      документы, downloads и createdAt сохраняются).
 *
 * Предусловия для --apply:
 *   - опубликованы обновлённые firestore.rules (publicMaterials + study);
 *   - задеплоена presigner-функция с put-public/delete-public;
 *   - бакету разрешён публичный доступ на префикс public/;
 *   - ADMIN_EMAIL/ADMIN_PASSWORD — аккаунт администратора ПРИЛОЖЕНИЯ
 *     (документ admins/{uid}), иначе правила не дадут статус published.
 *
 * Запуск (из корня репозитория или client/):
 *   node client/scripts/import-obviously.mjs [--source=/path/to/Ochevidno]
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... \
 *     node client/scripts/import-obviously.mjs --apply
 * Без --apply — сухой прогон: план и счётчики, ничего не пишет.
 * Конфиг Firebase и URL presigner берутся из client/.env.local.
 */
import { initializeApp } from 'firebase/app'
import { getAuth, signInWithEmailAndPassword } from 'firebase/auth'
import { getFirestore, doc, setDoc, getDoc, serverTimestamp } from 'firebase/firestore'
import { readFile } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { parseCards } from '../src/components/library/cards.js'
import { parseTests } from '../src/components/library/tests.js'
import { toPlainText } from '../src/components/library/markdown.js'
import GithubSlugger from 'github-slugger'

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
  } catch { /* только process.env */ }
  return env
}

const CONTENT_TYPES = {
  pdf: 'application/pdf',
  md: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
}

async function main() {
  const apply = process.argv.includes('--apply')
  const sourceArg = process.argv.find((a) => a.startsWith('--source='))
  const sourceDir = sourceArg
    ? sourceArg.slice('--source='.length)
    : process.env.OCHEVIDNO_DIR || resolve(homedir(), 'dev/Ochevidno')
  const contentDir = join(sourceDir, 'content')

  const manifest = JSON.parse(await readFile(join(contentDir, 'manifest.json'), 'utf8'))

  // --- План: читаем все файлы до любого входа и сети ---
  const plan = []
  for (const subject of manifest.subjects ?? []) {
    for (const material of subject.materials ?? []) {
      const entry = {
        id: material.id,
        title: material.title,
        type: material.type ?? 'other',
        subjectId: subject.id,
        subjectName: subject.name,
        main: null,
        cards: null,
        test: null,
        cardsCount: 0,
        testCount: 0,
        searchText: null,
      }

      const readContent = async (rel) => {
        if (!rel) return null
        const buffer = await readFile(join(contentDir, rel))
        const ext = rel.split('.').pop()?.toLowerCase() ?? ''
        return { rel, buffer, ext, contentType: CONTENT_TYPES[ext] ?? 'application/octet-stream' }
      }

      entry.main = await readContent(material.file)
      if (!entry.main) throw new Error(`У материала ${material.id} нет основного файла`)
      if (entry.main.ext === 'md') {
        entry.searchText = toPlainText(entry.main.buffer.toString('utf8')).slice(0, 19000) || null
      }

      entry.cards = await readContent(material.cards)
      if (entry.cards) {
        entry.cardsCount = parseCards(entry.cards.buffer.toString('utf8')).length
      }

      entry.test = await readContent(material.test)
      if (entry.test) {
        entry.testCount = parseTests(entry.test.buffer.toString('utf8')).length
      }

      plan.push(entry)
    }
  }

  console.log(`Источник: ${contentDir}`)
  console.log('План импорта в publicMaterials:')
  for (const item of plan) {
    console.log(
      `  ${item.id} — ${item.title} [${item.subjectName}] `
      + `файл:${item.main.rel} карточек:${item.cardsCount} тест:${item.testCount}`,
    )
  }
  console.log(`Итого материалов: ${plan.length}`)

  if (!apply) {
    console.log('\nDry-run: ничего не записано. Для применения: --apply и ADMIN_EMAIL/ADMIN_PASSWORD (админ приложения).')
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
  const presignerUrl = cfg('VITE_PRESIGNER_URL').replace(/\/+$/, '')
  if (!firebaseConfig.apiKey || !firebaseConfig.projectId) {
    console.error('Нет конфига Firebase: заполните client/.env.local (VITE_FIREBASE_*).')
    process.exit(1)
  }
  if (!presignerUrl) {
    console.error('Нет VITE_PRESIGNER_URL в client/.env.local — некуда загружать файлы.')
    process.exit(1)
  }
  const email = process.env.ADMIN_EMAIL
  const password = process.env.ADMIN_PASSWORD
  if (!email || !password) {
    console.error('Нужны ADMIN_EMAIL/ADMIN_PASSWORD (админ приложения: документ admins/{uid}).')
    process.exit(1)
  }

  const app = initializeApp(firebaseConfig)
  const auth = getAuth(app)
  const db = getFirestore(app)
  const cred = await signInWithEmailAndPassword(auth, email, password)
  const uid = cred.user.uid
  console.log(`Вход: ${cred.user.email} -> проект ${firebaseConfig.projectId}`)

  const adminSnap = await getDoc(doc(db, 'admins', uid))
  if (!adminSnap.exists()) {
    console.error('Пользователь не является администратором приложения (нет admins/{uid}) — правила не позволят выставить status=published. Импорт остановлен.')
    process.exit(1)
  }
  const idToken = await cred.user.getIdToken()

  async function upload(file) {
    const fileName = file.rel.split('/').pop()
    const res = await fetch(`${presignerUrl}/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'put-public', idToken, fileName, contentType: file.contentType }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(`presigner put-public ${file.rel}: ${data.error || res.status}`)
    const put = await fetch(data.url, { method: 'PUT', headers: { 'Content-Type': file.contentType }, body: file.buffer })
    if (!put.ok) throw new Error(`Загрузка ${file.rel} в хранилище не удалась: HTTP ${put.status}`)
    // Публичный доступ: ACL ставим best-effort (у деплойнутого presigner
    // pre-signed PUT с x-amz-acl режется Yandex'ом по подписи заголовков;
    // новый presigner исполняет ACL сам). Реальный критерий — прямой GET
    // по publicUrl: политика бакета на public/* объект уже отдаёт.
    try {
      const aclRes = await fetch(`${presignerUrl}/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'acl-public', key: data.key, idToken }),
      })
      const aclData = await aclRes.json().catch(() => ({}))
      if (aclData.url) {
        await fetch(aclData.url, { method: 'PUT', headers: { 'x-amz-acl': 'public-read' } }).catch(() => {})
      }
    } catch { /* best-effort: решает проверка GET ниже */ }
    const pub = await fetch(data.publicUrl).catch(() => null)
    if (!pub?.ok) {
      throw new Error(`Файл ${file.rel} загрузился, но не читается по публичной ссылке (HTTP ${pub?.status ?? 'нет ответа'}). Проверьте политику бакета: нужно публичное чтение префикса public/*`)
    }
    return data
  }

  let done = 0
  for (const item of plan) {
    const mainUp = await upload(item.main)
    const cardsUp = item.cards ? await upload(item.cards) : null
    const testUp = item.test ? await upload(item.test) : null

    const ref = doc(db, 'publicMaterials', item.id)
    const existing = await getDoc(ref)
    const existingData = existing.exists() ? existing.data() : null

    await setDoc(ref, {
      title: item.title,
      // Таксономия v2: colloquium → prep (подготовка), остальные как есть.
      type: item.type === 'colloquium' ? 'prep' : item.type,
      kind: item.main.ext === 'pdf' ? 'pdf' : 'md',
      subjectId: item.subjectId || new GithubSlugger().slug(item.subjectName),
      subjectName: item.subjectName,
      universityName: 'МГУ имени М.В. Ломоносова',
      faculty: 'Факультет вычислительной математики и кибернетики',
      teacher: null,
      teacherId: null,
      studyYear: null,
      semester: (() => {
        const m = /([1-9])\s*семестр/i.exec(item.title || '')
        return m ? Number(m[1]) : null
      })(),
      visibility: 'faculty',
      groupId: null,
      groupName: null,
      tags: [],
      url: mainUp.publicUrl,
      storagePath: mainUp.key,
      cardsPath: null,
      testPath: null,
      cardsUrl: cardsUp?.publicUrl ?? null,
      testUrl: testUp?.publicUrl ?? null,
      cardsCount: item.cardsCount || null,
      testCount: item.testCount || null,
      authorId: uid,
      authorName: 'Очевидно',
      anonymous: false,
      sourceGroupId: null,
      status: 'published',
      searchText: item.searchText,
      downloads: typeof existingData?.downloads === 'number' ? existingData.downloads : 0,
      favCount: typeof existingData?.favCount === 'number' ? existingData.favCount : 0,
      createdAt: existingData?.createdAt ?? serverTimestamp(),
      updatedAt: serverTimestamp(),
    })

    done += 1
    console.log(`Импортировано ${done}/${plan.length}: ${item.id}`)
  }

  console.log('\nИмпорт завершён: библиотека наполнена контентом «Очевидно».')
}

main().catch((err) => {
  console.error('Импорт не удался:', err?.code ?? '', err?.message ?? err)
  process.exit(1)
})
