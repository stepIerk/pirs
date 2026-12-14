/* eslint-disable react-refresh/only-export-components -- TYPE_LABELS нужен обеим страницам библиотеки */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BookOpenText, ChevronLeft, ChevronRight, Download, FileCheck, FileText, FlipHorizontal, Library, Link2, Plus, Search, ShieldCheck, Zap } from 'lucide-react'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import {
  fetchPublicMaterials, fetchPublicMaterial, fetchPendingPublicMaterials, addPublicMaterial, addLessonLink, bumpPublicDownloads,
  fetchReadingProgress, saveReadingProgress,
} from '../firebase/data'
import { uploadPublicFile, MAX_NOTE_SIZE } from '../firebase/yandexStorage'
import { useAuth } from '../context/AuthContext'
import LoadingScreen from '../components/LoadingScreen.jsx'
import Markdown from '../components/library/Markdown.jsx'
import { parseCards } from '../components/library/cards.js'
import { parseTests } from '../components/library/tests.js'
import subjectsData from '../data/subjects.json'

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

export const TYPE_LABELS = {
  colloquium: 'Коллоквиум',
  exam: 'Экзамен',
  kr: 'Контрольная',
  lectures: 'Лекции',
  table: 'Таблица',
  other: 'Прочее',
}

function formatDate(ts) {
  const d = ts?.toDate?.() ?? (ts ? new Date(ts) : null)
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
    : ''
}

/* Индекс для поиска: название/предмет/автор/теги + очищенный текст MD */
function searchHaystack(m) {
  return [m.title, m.subjectName, m.authorName, m.teacher, m.universityName, m.faculty, ...(m.tags ?? []), m.searchText]
    .filter(Boolean).join(' ').toLowerCase()
}

async function mdSearchText(file) {
  if (!file || file.size > 2 * 1024 * 1024) return null
  try {
    return (await file.text()).replace(/[#>*_`~[\]()!|]/g, ' ').replace(/\s+/g, ' ').slice(0, 20000)
  } catch {
    return null
  }
}

function KindIcon({ kind }) {
  if (kind === 'link') return <Link2 size={18} aria-hidden="true" />
  if (kind === 'pdf') return <FileText size={18} aria-hidden="true" />
  return <BookOpenText size={18} aria-hidden="true" />
}

/* ------------------------------- Список ------------------------------- */

export default function LibraryPage() {
  const navigate = useNavigate()
  const { user, isLegacyAdmin } = useAuth()
  const [items, setItems] = useState(null)
  const [query, setQuery] = useState('')
  const [type, setType] = useState('all')
  const [pendingCount, setPendingCount] = useState(0)

  // Очередь модерации — один разовый запрос только для админа приложения.
  useEffect(() => {
    if (!isLegacyAdmin) return undefined
    let cancelled = false
    fetchPendingPublicMaterials(50)
      .then((rows) => { if (!cancelled) setPendingCount(rows.length) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [isLegacyAdmin])

  useEffect(() => {
    let cancelled = false
    fetchPublicMaterials()
      .then((rows) => { if (!cancelled) setItems(rows) })
      .catch(() => { if (!cancelled) setItems([]) })
    return () => { cancelled = true }
  }, [])

  const typeOptions = useMemo(() => {
    const present = new Set((items ?? []).map((m) => m.type).filter(Boolean))
    return [
      { value: 'all', label: 'Все' },
      ...Object.entries(TYPE_LABELS)
        .filter(([value]) => present.has(value))
        .map(([value, label]) => ({ value, label })),
    ]
  }, [items])

  const visible = useMemo(() => {
    if (!items) return []
    const q = query.trim().toLowerCase()
    return items.filter((m) => {
      if (type !== 'all' && m.type !== type) return false
      if (q && !searchHaystack(m).includes(q)) return false
      return true
    })
  }, [items, query, type])

  if (!items) return <LoadingScreen label="Загрузка библиотеки" />

  return (
    <div className="wrap page-materials">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true"><Library /></span>
        <div className="page-head-text">
          <h1>Библиотека</h1>
          <p>Публичные материалы для подготовки</p>
        </div>
      </header>

      <div className="materials-toolbar">
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }}
            start={<Search />}
            aria-label="Поиск по библиотеке"
            placeholder="Поиск по материалам…"
            value={query}
            onValueChange={setQuery}
            clearable
            className="w-full"
          />
        </div>
        <GlassButton
          material="tinted"
          className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
          icon={<Plus />}
          onClick={() => navigate(user ? '/library/upload' : '/login')}
        >
          Выложить материал
        </GlassButton>
      </div>

      <div className="library-actions">
        <GlassButton icon={<Zap size={15} aria-hidden="true" />} onClick={() => navigate('/library/training')}>
          Ежедневная тренировка
        </GlassButton>
        {isLegacyAdmin && (
          <GlassButton icon={<ShieldCheck size={15} aria-hidden="true" />} onClick={() => navigate('/library/moderation')}>
            Модерация{pendingCount > 0 ? ` (${pendingCount})` : ''}
          </GlassButton>
        )}
      </div>

      {typeOptions.length > 2 && (
        <GlassTabs
          aria-label="Тип материала"
          size="sm"
          className="w-full [&>*]:flex-1"
          options={typeOptions}
          value={type}
          onValueChange={setType}
        />
      )}

      {visible.length === 0 ? (
        <p className="mat-empty-page">
          {items.length === 0
            ? 'Библиотека пока пуста — выложите первый материал.'
            : 'Ничего не найдено — попробуйте другой запрос.'}
        </p>
      ) : (
        <div className="mat-list">
          {visible.map((m) => (
            <button
              key={m.id}
              type="button"
              className="library-row"
              onClick={() => navigate(`/library/${m.id}`)}
            >
              <span className="subject-card-icon" aria-hidden="true"><KindIcon kind={m.kind} /></span>
              <span className="subject-card-text">
                <span className="subject-card-name">{m.title}</span>
                <span className="subject-card-meta">
                  {[m.subjectName, m.authorName, formatDate(m.createdAt)].filter(Boolean).join(' · ')}
                </span>
              </span>
              {(m.cardsUrl || m.kind === 'cards' || m.cardsCount > 0) && (
                <span className="library-type-badge">
                  Карточки{m.cardsCount ? ` · ${m.cardsCount}` : ''}
                </span>
              )}
              {(m.testUrl || m.kind === 'test' || m.testCount > 0) && (
                <span className="library-type-badge">
                  Тест{m.testCount ? ` · ${m.testCount}` : ''}
                </span>
              )}
              {TYPE_LABELS[m.type] && (
                <span className="library-type-badge">{TYPE_LABELS[m.type]}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ------------------------------- Материал ------------------------------- */

function PdfViewer({ url }) {
  const [numPages, setNumPages] = useState(0)
  const [page, setPage] = useState(1)
  const boxRef = useRef(null)
  const [width, setWidth] = useState(320)

  useEffect(() => {
    const fit = () => {
      if (boxRef.current) setWidth(Math.min(720, boxRef.current.clientWidth))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  return (
    <div ref={boxRef}>
      <div className="library-actions" style={{ marginBottom: 10 }}>
        <GlassButton size="sm" icon={<ChevronLeft />} disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
          Назад
        </GlassButton>
        <GlassButton size="sm" disabled={page >= numPages} onClick={() => setPage((p) => Math.min(numPages, p + 1))}>
          Вперёд <ChevronRight size={16} aria-hidden="true" />
        </GlassButton>
        {numPages > 0 && <span className="muted">Страница {page} из {numPages}</span>}
      </div>
      <Document
        file={url}
        onLoadSuccess={({ numPages: total }) => setNumPages(total)}
        loading={<p className="muted">Загружаем PDF…</p>}
        error={<p className="form-error">Не удалось открыть PDF — попробуйте скачать файл.</p>}
      >
        <Page pageNumber={page} width={width} />
      </Document>
    </div>
  )
}

/* Тренажёры карточек и тестов живут отдельными страницами
   (LibraryCardsPage/LibraryTestPage в LibraryStudyPages.jsx) —
   здесь только кнопки входа в них. */

export function LibraryMaterialPage() {
  const { materialId } = useParams()
  const navigate = useNavigate()
  const { user, memberships } = useAuth()
  const [material, setMaterial] = useState(undefined)
  const [text, setText] = useState(null)
  const [textError, setTextError] = useState('')
  const [pickedGroupId, setPickedGroupId] = useState('')
  const groupId = pickedGroupId || (memberships?.length === 1 ? memberships[0].groupId : '')
  const [added, setAdded] = useState(false)
  const uid = user?.uid ?? null
  const articleRef = useRef(null)
  const [reading, setReading] = useState(null)
  const [livePct, setLivePct] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchPublicMaterial(materialId)
      .then((row) => { if (!cancelled) setMaterial(row) })
      .catch(() => { if (!cancelled) setMaterial(null) })
    return () => { cancelled = true }
  }, [materialId])

  const fileUrl = material?.url || null

  useEffect(() => {
    if (!material || material.kind !== 'md' || !fileUrl) return undefined
    let cancelled = false
    fetch(fileUrl)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((t) => { if (!cancelled) setText(t) })
      .catch(() => { if (!cancelled) setTextError('Не удалось загрузить текст материала — откройте файл по ссылке ниже.') })
    return () => { cancelled = true }
  }, [material, fileUrl])

  // Позиция чтения (синхронизируется с сервером при входе, дебаунс 500 мс).
  useEffect(() => {
    if (!material || material.kind !== 'md') return undefined
    let cancelled = false
    fetchReadingProgress(uid, material.id)
      .then((progress) => { if (!cancelled && progress) setReading(progress) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [material, uid])

  useEffect(() => {
    if (!material || material.kind !== 'md' || text == null) return undefined
    let raf = 0
    let timer = 0
    let latest = null

    const flushSave = () => {
      if (latest) saveReadingProgress(uid, material.id, latest)
    }

    const update = () => {
      const docEl = document.documentElement
      const max = docEl.scrollHeight - window.innerHeight
      const pct = max > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / max) * 100))) : 0
      setLivePct(pct)
      if (pct < 1) return
      let headingId = null
      let headingText = null
      const root = articleRef.current
      if (root) {
        for (const heading of root.querySelectorAll('h2, h3, h4')) {
          if (heading.getBoundingClientRect().top <= 110) {
            headingId = heading.id || headingId
            headingText = heading.textContent.replace(/\s+/g, ' ').trim() || headingText
          }
        }
      }
      latest = { pct, headingId, headingText }
      if (timer) window.clearTimeout(timer)
      timer = window.setTimeout(flushSave, 500)
    }

    const onScroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(raf)
      if (timer) window.clearTimeout(timer)
      flushSave()
    }
  }, [material, text, uid])

  if (material === undefined) return <LoadingScreen label="Загрузка материала" />

  if (!material) {
    return (
      <div className="wrap page-materials">
        <p className="mat-empty-page">Материал не найден или ещё не опубликован.</p>
        <div className="library-actions" style={{ justifyContent: 'center' }}>
          <GlassButton icon={<ArrowLeft />} onClick={() => navigate('/library')}>В библиотеку</GlassButton>
        </div>
      </div>
    )
  }

  const meta = [
    material.subjectName,
    TYPE_LABELS[material.type],
    material.teacher,
    material.universityName,
    material.faculty,
    material.sourceGroupId ? `группа ${material.sourceGroupId}` : null,
    formatDate(material.createdAt),
  ].filter(Boolean).join(' · ')

  const addToGroup = async () => {
    if (!groupId) return
    const pageUrl = `${location.origin}${import.meta.env.BASE_URL}#/library/${material.id}`
    await addLessonLink({
      subject: material.subjectName || null,
      url: pageUrl,
      label: material.title,
      teacher: material.teacher || null,
      groupId,
    })
    setAdded(true)
  }

  const hasCards = Boolean(material.cardsUrl || material.kind === 'cards' || material.cardsCount > 0)
  const hasTest = Boolean(material.testUrl || material.kind === 'test' || material.testCount > 0)

  const continueReading = () => {
    const saved = reading
    if (!saved) return
    const root = articleRef.current
    if (root && (saved.headingId || saved.headingText)) {
      const byId = saved.headingId ? document.getElementById(saved.headingId) : null
      const byText = !byId && saved.headingText
        ? [...root.querySelectorAll('h2, h3, h4')].find(
          (h) => h.textContent.replace(/\s+/g, ' ').trim() === saved.headingText,
        )
        : null
      const target = byId ?? byText
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' })
        return
      }
    }
    const docEl = document.documentElement
    const max = docEl.scrollHeight - window.innerHeight
    if (max > 0) window.scrollTo({ top: (max * saved.pct) / 100, behavior: 'smooth' })
  }

  return (
    <div className="wrap page-materials">
      <div className="subject-page-head">
        <GlassButton icon={<ArrowLeft />} onClick={() => navigate('/library')}>В библиотеку</GlassButton>
      </div>

      <header className="library-detail-head">
        <h1 className="library-detail-title">{material.title}</h1>
        <p className="muted" style={{ margin: 0 }}>{meta}</p>
        {material.authorName && <p className="muted" style={{ margin: 0 }}>Автор: {material.authorName}</p>}
      </header>

      <div className="library-actions">
        {fileUrl && material.kind !== 'link' && (
          <GlassButton
            icon={<Download />}
            onClick={() => {
              if (user) bumpPublicDownloads(material.id)
              window.open(fileUrl, '_blank', 'noopener')
            }}
          >
            Скачать файл
          </GlassButton>
        )}
        {material.kind === 'link' && fileUrl && (
          <GlassButton
            material="tinted"
            className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
            icon={<Link2 />}
            onClick={() => window.open(fileUrl, '_blank', 'noopener')}
          >
            Открыть ссылку
          </GlassButton>
        )}
        {hasCards && (
          <GlassButton
            material="tinted"
            className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
            icon={<FlipHorizontal size={15} aria-hidden="true" />}
            onClick={() => navigate(`/library/${material.id}/cards`)}
          >
            Проверить знания{material.cardsCount ? ` · ${material.cardsCount}` : ''}
          </GlassButton>
        )}
        {hasTest && (
          <GlassButton
            icon={<FileCheck size={15} aria-hidden="true" />}
            onClick={() => navigate(`/library/${material.id}/test`)}
          >
            Пройти тест{material.testCount ? ` · ${material.testCount}` : ''}
          </GlassButton>
        )}
        {material.kind === 'md' && reading && reading.pct < 100 && (
          <GlassButton icon={<BookOpenText size={15} aria-hidden="true" />} onClick={continueReading}>
            Продолжить чтение · {reading.pct}%{reading.headingText ? ` · ${reading.headingText}` : ''}
          </GlassButton>
        )}
      </div>

      {material.kind === 'md' && (reading || livePct > 0) && (
        <div className="reading-progress-bar" aria-hidden="true">
          <span style={{ width: `${livePct || reading?.pct || 0}%` }} />
        </div>
      )}

      {material.kind === 'pdf' && fileUrl && <PdfViewer url={fileUrl} />}
      {material.kind === 'md' && (
        text == null && !textError
          ? <p className="muted">Загружаем текст…</p>
          : textError
            ? <p className="form-error">{textError}</p>
            : <div className="library-md" ref={articleRef}><Markdown source={text} /></div>
      )}
      {(material.kind === 'cards' || material.kind === 'test') && (
        <p className="muted">
          {material.kind === 'cards'
            ? 'Это файл карточек — тренировка открывается кнопкой «Проверить знания» выше.'
            : 'Это файл теста — он открывается кнопкой «Пройти тест» выше.'}
        </p>
      )}

      {user && memberships?.length > 0 && (
        <div className="library-add-box">
          <span className="muted" style={{ margin: 0 }}>Добавить в материалы группы</span>
          {memberships.length > 1 && (
            <GlassSelect
              label="Группа"
              className="w-full [&>label]:sr-only"
              value={groupId || null}
              onValueChange={(v) => setPickedGroupId(v ?? '')}
              placeholder="Выберите группу"
              options={memberships.map((m) => ({ value: m.groupId, label: m.groupId }))}
            />
          )}
          {added ? (
            <p className="muted" style={{ margin: 0 }}>Добавлено — материал доступен в группе по этому предмету.</p>
          ) : (
            <GlassButton disabled={!groupId} onClick={addToGroup}>В материалы группы</GlassButton>
          )}
        </div>
      )}
    </div>
  )
}

/* ------------------------------- Загрузка ------------------------------- */

export function LibraryUploadPage() {
  const { user, profile, loading, isLegacyAdmin } = useAuth()
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [subject, setSubject] = useState('')
  const [type, setType] = useState('other')
  const [teacher, setTeacher] = useState('')
  const [kindTab, setKindTab] = useState('file')
  const [file, setFile] = useState(null)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (loading) return <LoadingScreen />
  if (!user) {
    try { sessionStorage.setItem('pendingReturn', '/library/upload') } catch { /* noop */ }
    return <Navigate to="/login" replace />
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!title.trim()) { setError('Укажите название материала'); return }
    if (!subject.trim()) { setError('Укажите предмет'); return }
    if (kindTab === 'file' && !file) { setError('Выберите файл'); return }
    if (kindTab === 'link' && !url.trim()) { setError('Укажите ссылку'); return }
    if (file && file.size > MAX_NOTE_SIZE) {
      setError(`Файл больше ${Math.round(MAX_NOTE_SIZE / 1024 / 1024)} МБ`)
      return
    }
    setBusy(true)
    try {
      let finalUrl = url.trim()
      let storagePath = null
      let kind = 'link'
      let searchText = null
      let cardsCount = null
      let testCount = null
      if (kindTab === 'file') {
        const idToken = await user.getIdToken()
        const uploaded = await uploadPublicFile(file, { idToken })
        storagePath = uploaded.key
        finalUrl = uploaded.publicUrl
        const ext = (file.name.split('.').pop() ?? '').toLowerCase()
        kind = ext === 'pdf'
          ? 'pdf'
          : /\.cards\./i.test(file.name)
            ? 'cards'
            : /\.test\./i.test(file.name)
              ? 'test'
              : 'md'
        if (kind !== 'pdf') searchText = await mdSearchText(file)
        if ((kind === 'cards' || kind === 'test') && file.size <= 2 * 1024 * 1024) {
          try {
            const raw = await file.text()
            if (kind === 'cards') cardsCount = parseCards(raw).length
            else testCount = parseTests(raw).length
          } catch { /* счётчики не критичны */ }
        }
      } else {
        searchText = `${title} ${subject} ${teacher}`.slice(0, 20000)
      }
      const ref = await addPublicMaterial({
        title: title.trim(),
        type,
        kind,
        subjectId: null,
        subjectName: subject.trim(),
        universityName: null,
        faculty: null,
        teacher: teacher.trim() || null,
        tags: [],
        url: finalUrl || null,
        storagePath,
        cardsPath: null,
        testPath: null,
        cardsUrl: null,
        testUrl: null,
        cardsCount,
        testCount,
        authorId: user.uid,
        authorName: profile?.displayName || user.email,
        sourceGroupId: null,
        status: isLegacyAdmin ? 'published' : 'pending',
        searchText,
      })
      navigate(`/library/${ref.id}`)
    } catch (err) {
      console.error(err)
      setError(err.message || 'Не удалось опубликовать материал')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="wrap page-materials">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true"><Plus /></span>
        <div className="page-head-text">
          <h1>Выложить материал</h1>
          <p>Публичная библиотека — виден всем после проверки</p>
        </div>
      </header>

      <datalist id="subject-suggestions">
        {(subjectsData.subjects ?? []).map((name) => <option key={name} value={name} />)}
      </datalist>

      <form className="attach-form" onSubmit={submit} style={{ maxWidth: 560 }}>
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
          aria-label="Название материала"
          placeholder="Название (например: Коллоквиум 1)"
          value={title}
          onValueChange={setTitle}
          required
        />
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
          aria-label="Предмет"
          placeholder="Предмет"
          list="subject-suggestions"
          value={subject}
          onValueChange={setSubject}
          required
        />
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
          aria-label="Преподаватель"
          placeholder="Преподаватель (необязательно)"
          value={teacher}
          onValueChange={setTeacher}
        />
        <GlassSelect
          label="Тип материала"
          className="w-full [&>label]:sr-only"
          value={type}
          onValueChange={(v) => { if (v) setType(v) }}
          options={Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }))}
        />
        <GlassTabs
          aria-label="Что добавляем"
          size="sm"
          value={kindTab}
          onValueChange={setKindTab}
          options={[
            { value: 'file', label: 'Файл' },
            { value: 'link', label: 'Ссылка' },
          ]}
        />
        {kindTab === 'file' ? (
          <input
            type="file"
            className="attach-file"
            aria-label="Файл материала (MD или PDF)"
            accept=".md,.markdown,.pdf,.txt"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        ) : (
          <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
            type="url"
            aria-label="Ссылка на материал"
            placeholder="https://ссылка на материал"
            value={url}
            onValueChange={setUrl}
            required
          />
        )}
        {error && <span className="attach-error">{error}</span>}
        <div className="attach-form-actions">
          <GlassButton type="submit" disabled={busy} material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
            {isLegacyAdmin ? 'Опубликовать' : 'Отправить на проверку'}
          </GlassButton>
          <GlassButton onClick={() => navigate('/library')}>Отмена</GlassButton>
        </div>
      </form>
    </div>
  )
}
