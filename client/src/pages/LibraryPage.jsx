import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BookOpenText, ChevronDown, ChevronLeft, ChevronRight, Download, FileCheck, FileText, FlipHorizontal, Link2, ListTree, Plus, Search, ShieldCheck, Star, Zap } from 'lucide-react'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import {
  fetchPublicMaterials, fetchPublicMaterial, fetchPendingPublicMaterials, addPublicMaterial, addLessonLink, bumpPublicDownloads,
  fetchReadingProgress, saveReadingProgress, fetchAllReadingProgress, fetchFavorites, setFavorite,
} from '../firebase/data'
import { uploadPublicFile, MAX_NOTE_SIZE } from '../firebase/yandexStorage'
import { useAuth } from '../context/AuthContext'
import LoadingScreen from '../components/LoadingScreen.jsx'
import Markdown from '../components/library/Markdown.jsx'
import SearchPalette from '../components/library/SearchPalette.jsx'
import { parseCards } from '../components/library/cards.js'
import { parseTests } from '../components/library/tests.js'
import { TYPE_LABELS } from '../components/library/typeLabels.js'
import subjectsData from '../data/subjects.json'

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

function formatDate(ts) {
  const d = ts?.toDate?.() ?? (ts ? new Date(ts) : null)
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
    : ''
}

/* Текст заголовка без скрытой MathML-аннотации KaTeX (иначе в оглавление
   и прогресс чтения попадает сырой TeX-мусор вида «∫xn dx=…\displaystyle…»). */
function headingPlainText(h) {
  const clone = h.cloneNode(true)
  clone.querySelectorAll('.katex-mathml').forEach((el) => el.remove())
  return clone.textContent.replace(/\s+/g, ' ').trim()
}

/* Индекс для поиска собирается в палитре (SearchPalette) из этих же строк. */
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

function LibraryRow({ m, fav, pct, onToggleFav, onOpen }) {
  const meta = [TYPE_LABELS[m.type], m.teacher, formatDate(m.createdAt)].filter(Boolean).join(' · ')
  return (
    <div className="library-row">
      <button type="button" className="library-row-inner" onClick={onOpen} aria-label={m.title}>
        <span className="subject-card-icon" aria-hidden="true"><KindIcon kind={m.kind} /></span>
        <span className="subject-card-text">
          <span className="subject-card-name">{m.title}</span>
          {meta && <span className="subject-card-meta">{meta}</span>}
        </span>
        {(m.cardsUrl || m.kind === 'cards' || m.cardsCount > 0) && (
          <span className="library-type-badge lib-badge-keep">
            Карточки{m.cardsCount ? ` · ${m.cardsCount}` : ''}
          </span>
        )}
        {(m.testUrl || m.kind === 'test' || m.testCount > 0) && (
          <span className="library-type-badge">
            Тест{m.testCount ? ` · ${m.testCount}` : ''}
          </span>
        )}
      </button>
      <button
        type="button"
        className="fav-toggle"
        aria-pressed={fav}
        aria-label={fav ? 'Убрать из избранного' : 'Добавить в избранное'}
        onClick={onToggleFav}
      >
        <Star size={19} fill={fav ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>
      {pct > 0 && <span className="lib-row-progress" style={{ width: `${pct}%` }} aria-hidden="true" />}
    </div>
  )
}

/* ------------------------------- Список ------------------------------- */

export default function LibraryPage() {
  const navigate = useNavigate()
  const { user, isLegacyAdmin } = useAuth()
  const uid = user?.uid ?? null
  const [items, setItems] = useState(null)
  const [pendingCount, setPendingCount] = useState(0)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [favorites, setFavorites] = useState(() => new Set())
  const [readingMap, setReadingMap] = useState({})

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

  // Избранное и прогресс чтения — звёзды, бейджи и «продолжить чтение».
  useEffect(() => {
    let cancelled = false
    fetchFavorites(uid).then((s) => { if (!cancelled) setFavorites(s) }).catch(() => {})
    fetchAllReadingProgress(uid).then((m) => { if (!cancelled) setReadingMap(m) }).catch(() => {})
    return () => { cancelled = true }
  }, [uid])

  // ⌘K / Ctrl+K — поиск-палитра.
  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (items) setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [items])

  const toggleFavorite = (id) => {
    const on = !favorites.has(id)
    setFavorites((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
    setFavorite(uid, id, on)
  }

  const sections = useMemo(() => {
    if (!items) return []
    const bySubject = new Map()
    for (const m of items) {
      const subj = (m.subjectName || '').trim() || 'Без предмета'
      if (!bySubject.has(subj)) bySubject.set(subj, [])
      bySubject.get(subj).push(m)
    }
    const subjectSections = [...bySubject.entries()]
      .sort(([a], [b]) => a.localeCompare(b, 'ru'))
      .map(([subject, rows]) => ({ subject, rows }))
    const favRows = items.filter((m) => favorites.has(m.id))
    return favRows.length
      ? [{ subject: 'Избранное', rows: favRows, fav: true }, ...subjectSections]
      : subjectSections
  }, [items, favorites])

  const continueItems = useMemo(() => {
    if (!items) return []
    const ts = (v) => v?.toDate?.()?.getTime() ?? (typeof v?.seconds === 'number' ? v.seconds * 1000 : 0)
    return items
      .filter((m) => { const p = readingMap[m.id]; return p && p.pct > 0 && p.pct < 100 })
      .sort((a, b) => ts(readingMap[b.id]?.updatedAt) - ts(readingMap[a.id]?.updatedAt))
      .slice(0, 10)
  }, [items, readingMap])

  if (!items) return <LoadingScreen label="Загрузка библиотеки" />

  return (
    <div className="wrap page-materials">
      <header className="lib-head">
        <div>
          <h1 className="library-word">Очевидно</h1>
          <p className="muted lib-head-sub">Материалы для подготовки — по предметам, с карточками и тестами</p>
        </div>
        <GlassButton icon={<ArrowLeft size={15} aria-hidden="true" />} onClick={() => navigate('/')}>
          В Pirs
        </GlassButton>
      </header>

      <button type="button" className="lib-search-btn" onClick={() => setPaletteOpen(true)}>
        <Search size={18} aria-hidden="true" />
        <span>Поиск по материалам</span>
        <kbd aria-hidden="true">⌘K</kbd>
      </button>

      <div className="library-actions" style={{ marginTop: 12 }}>
        <GlassButton icon={<Zap size={15} aria-hidden="true" />} onClick={() => navigate('/library/training')}>
          Ежедневная тренировка
        </GlassButton>
        <GlassButton
          material="tinted"
          className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
          icon={<Plus />}
          onClick={() => navigate(user ? '/library/upload' : '/login')}
        >
          Выложить материал
        </GlassButton>
        {isLegacyAdmin && (
          <GlassButton icon={<ShieldCheck size={15} aria-hidden="true" />} onClick={() => navigate('/library/moderation')}>
            Модерация{pendingCount > 0 ? ` (${pendingCount})` : ''}
          </GlassButton>
        )}
      </div>

      {continueItems.length > 0 && (
        <section className="lib-section" aria-label="Продолжить чтение">
          <div className="lib-section-head">
            <h2 className="lib-section-title">Продолжить чтение</h2>
          </div>
          <div className="lib-continue">
            {continueItems.map((m) => {
              const p = readingMap[m.id]
              return (
                <button
                  key={m.id}
                  type="button"
                  className="lib-continue-card"
                  onClick={() => navigate(`/library/${m.id}`)}
                >
                  <span className="lib-continue-title">{m.title}</span>
                  <span className="lib-continue-meta">
                    {[m.subjectName, p?.headingText].filter(Boolean).join(' · ')}
                  </span>
                  <span className="lib-progress" aria-hidden="true"><span style={{ width: `${p.pct}%` }} /></span>
                  <span className="lib-continue-pct">{p.pct}% прочитано</span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      {items.length === 0 ? (
        <p className="mat-empty-page">Библиотека пока пуста — выложите первый материал.</p>
      ) : (
        sections.map((s) => (
          <section key={s.subject} className="lib-section" aria-label={s.subject}>
            <div className="lib-section-head">
              {s.fav && <Star size={16} fill="currentColor" aria-hidden="true" style={{ color: 'var(--amber-on)' }} />}
              <h2 className="lib-section-title">{s.subject}</h2>
              <span className="lib-section-count">{s.rows.length}</span>
            </div>
            <div className="mat-list">
              {s.rows.map((m) => (
                <LibraryRow
                  key={`${s.subject}:${m.id}`}
                  m={m}
                  fav={favorites.has(m.id)}
                  pct={readingMap[m.id]?.pct ?? 0}
                  onToggleFav={() => toggleFavorite(m.id)}
                  onOpen={() => navigate(`/library/${m.id}`)}
                />
              ))}
            </div>
          </section>
        ))
      )}

      {paletteOpen && (
        <SearchPalette
          items={items}
          favorites={favorites}
          onOpen={(id) => { setPaletteOpen(false); navigate(`/library/${id}`) }}
          onClose={() => setPaletteOpen(false)}
        />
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
  const [favSet, setFavSet] = useState(() => new Set())
  const [tocItems, setTocItems] = useState([])
  const [activeHeading, setActiveHeading] = useState(null)
  const [tocOpen, setTocOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteItems, setPaletteItems] = useState(null)
  const isFav = favSet.has(materialId)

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
      .catch(() => { if (!cancelled) setTextError('Не удалось загрузить текст материала — скачайте файл кнопкой выше.') })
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

  // Избранное: своё множество (для кнопки и звёзд в палитре).
  useEffect(() => {
    let cancelled = false
    fetchFavorites(uid).then((s) => { if (!cancelled) setFavSet(s) }).catch(() => {})
    return () => { cancelled = true }
  }, [uid])

  const toggleFav = () => {
    const on = !isFav
    setFavSet((prev) => {
      const next = new Set(prev)
      if (on) next.add(materialId)
      else next.delete(materialId)
      return next
    })
    setFavorite(uid, materialId, on)
  }

  // Оглавление: заголовки h2/h3 отрендеренной статьи (id ставит rehypeSlug).
  useEffect(() => {
    if (text == null) return
    const root = articleRef.current
    if (!root) return
    const items = [...root.querySelectorAll('h2, h3')]
      .map((h) => ({
        id: h.id,
        text: headingPlainText(h),
        level: h.tagName === 'H3' ? 3 : 2,
      }))
      .filter((i) => i.id && i.text)
    setTocItems(items)
  }, [text])

  // Список для палитры подгружаем при открытии (кэш публичного списка — в data.js).
  useEffect(() => {
    if (!paletteOpen || paletteItems) return undefined
    let cancelled = false
    fetchPublicMaterials().then((rows) => { if (!cancelled) setPaletteItems(rows) }).catch(() => {})
    return () => { cancelled = true }
  }, [paletteOpen, paletteItems])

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
            headingText = headingPlainText(heading) || headingText
          }
        }
      }
      latest = { pct, headingId, headingText }
      setActiveHeading(headingId)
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
          (h) => headingPlainText(h) === saved.headingText,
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
        <div style={{ display: 'flex', gap: 8 }}>
          <GlassButton
            icon={<Search size={17} aria-hidden="true" />}
            aria-label="Поиск по библиотеке"
            onClick={() => setPaletteOpen(true)}
          />
          <GlassButton
            icon={<Star size={17} fill={isFav ? 'currentColor' : 'none'} aria-hidden="true" />}
            aria-label={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
            aria-pressed={isFav}
            style={isFav ? { color: 'var(--amber-on)' } : undefined}
            onClick={toggleFav}
          />
        </div>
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
            : (
              <div className="library-article-layout">
                {tocItems.length > 1 && (
                  <aside className="toc-panel" aria-label="Содержание">
                    <button
                      type="button"
                      className="toc-toggle"
                      aria-expanded={tocOpen}
                      onClick={() => setTocOpen((v) => !v)}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <ListTree size={16} aria-hidden="true" /> Содержание
                      </span>
                      <ChevronDown
                        size={16}
                        aria-hidden="true"
                        style={{ transform: tocOpen ? 'rotate(180deg)' : undefined }}
                      />
                    </button>
                    <span className="toc-toggle-label" aria-hidden="true">Содержание</span>
                    <nav className={tocOpen ? 'toc-list' : 'toc-list is-collapsed'} aria-label="Разделы материала">
                      {tocItems.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          data-level={item.level}
                          className={`toc-item${activeHeading === item.id ? ' is-active' : ''}`}
                          onClick={() => {
                            document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                            setTocOpen(false)
                          }}
                        >
                          {item.text}
                        </button>
                      ))}
                    </nav>
                  </aside>
                )}
                <div className="library-md" ref={articleRef}><Markdown source={text} /></div>
              </div>
            )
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

      {paletteOpen && paletteItems && (
        <SearchPalette
          items={paletteItems}
          favorites={favSet}
          onOpen={(id) => { setPaletteOpen(false); if (id !== materialId) navigate(`/library/${id}`) }}
          onClose={() => setPaletteOpen(false)}
        />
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
