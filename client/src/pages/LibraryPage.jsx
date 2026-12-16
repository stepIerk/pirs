import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BookOpenText, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, FileCheck, Flag, FlipHorizontal, Globe, Link2, ListTree, Lock, Search, Star, X } from 'lucide-react'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import {
  fetchPublicMaterial, addPublicMaterial, addLessonLink, bumpPublicDownloads,
  fetchReadingProgress, saveReadingProgress, fetchFavorites, setFavorite,
  submitReport, setMaterialVisibility, subjectIdOf, teacherIdOf, fetchMyClaim,
} from '../firebase/data'
import { fetchGroupMeta } from '../firebase/groups'
import { uploadPublicFile, uploadNoteFile, resolveMaterialFileUrl, MAX_NOTE_SIZE } from '../firebase/yandexStorage'
import { useAuth } from '../context/AuthContext'
import { askConfirm } from '../components/ConfirmDialog.jsx'
import LoadingScreen from '../components/LoadingScreen.jsx'
import Markdown from '../components/library/Markdown.jsx'
import { parseCards } from '../components/library/cards.js'
import { parseTests } from '../components/library/tests.js'
import { TYPE_LABELS, typeLabel } from '../components/library/typeLabels.js'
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

/* Кэш текстов файлов материалов в памяти сессии: повторное открытие того же
   материала не качает MD заново. Ключ — storagePath (у групповых файлов
   presigned-URL каждый раз новый, адрес файла при этом тот же). */
const materialTextCache = new Map()

/* Индекс для поиска собирается из этих же строк (mdSearchText ниже). */
async function mdSearchText(file) {
  if (!file || file.size > 2 * 1024 * 1024) return null
  try {
    return (await file.text()).replace(/[#>*_`~[\]()!|]/g, ' ').replace(/\s+/g, ' ').slice(0, 20000)
  } catch {
    return null
  }
}

export { LibraryEntry as default } from './LibraryHome.jsx'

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
  const { user, memberships, isLegacyAdmin } = useAuth()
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
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findHits, setFindHits] = useState(0)
  const [findIndex, setFindIndex] = useState(0)
  const findRangesRef = useRef([])
  const findInputRef = useRef(null)
  const [visOpen, setVisOpen] = useState(false)
  const [resolvedUrl, setResolvedUrl] = useState(null)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [reportSent, setReportSent] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareNote, setShareNote] = useState('')
  const [pickedShareGroup, setPickedShareGroup] = useState('')
  const isFav = favSet.has(materialId)

  useEffect(() => {
    let cancelled = false
    fetchPublicMaterial(materialId)
      .then((row) => { if (!cancelled) setMaterial(row) })
      .catch(() => { if (!cancelled) setMaterial(null) })
    return () => { cancelled = true }
  }, [materialId])

  // Файл материала: факультетские — прямая ссылка из документа; групповые —
  // только presigned GET (прямых публичных URL у группы нет).
  useEffect(() => {
    if (!material) return undefined
    let cancelled = false
    ;(async () => {
      try {
        const idToken = user ? await user.getIdToken() : null
        const u = await resolveMaterialFileUrl(material, 'main', { idToken })
        if (!cancelled) setResolvedUrl(u)
      } catch {
        if (!cancelled) setResolvedUrl(null)
      }
    })()
    return () => { cancelled = true }
  }, [material, user])
  const fileUrl = resolvedUrl

  useEffect(() => {
    if (!material || material.kind !== 'md' || !fileUrl) return undefined
    let cancelled = false
    const cacheKey = material.storagePath || fileUrl
    let pending = materialTextCache.get(cacheKey)
    if (!pending) {
      pending = fetch(fileUrl).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      materialTextCache.set(cacheKey, pending)
    }
    pending
      .then((t) => { if (!cancelled) setText(t) })
      .catch(() => {
        if (materialTextCache.get(cacheKey) === pending) materialTextCache.delete(cacheKey)
        if (!cancelled) setTextError('Не удалось загрузить текст материала — скачайте файл кнопкой выше.')
      })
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
  // Сбор после кадра — DOM уже смонтирован, setState не в теле эффекта.
  useEffect(() => {
    if (text == null) return undefined
    let raf = 0
    raf = requestAnimationFrame(() => {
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
    })
    return () => cancelAnimationFrame(raf)
  }, [text])

  // Оглавление-шит: Esc закрывает, фон страницы не прокручивается.
  useEffect(() => {
    if (!tocOpen && !visOpen) return undefined
    const onKey = (event) => {
      if (event.key === 'Escape') { setTocOpen(false); setVisOpen(false) }
    }
    window.addEventListener('keydown', onKey)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previousOverflow
    }
  }, [tocOpen, visOpen])

  /* Поиск внутри текущего материала — через CSS Custom Highlight API:
     DOM статьи не мутируется (диапазоны поверх текстовых узлов), поэтому
     React-владение нодами не ломается и текст не портится. */
  const clearFind = useCallback(() => {
    findRangesRef.current = []
    try {
      window.CSS?.highlights?.delete('material-find')
      window.CSS?.highlights?.delete('material-find-current')
    } catch { /* API недоступен — подсветки и так нет */ }
  }, [])

  const markCurrent = useCallback((index) => {
    const range = findRangesRef.current[index]
    if (!range) return
    try {
      if (window.CSS?.highlights) {
        window.CSS.highlights.set('material-find-current', new Highlight(range))
      }
    } catch { /* noop */ }
    const rect = range.getBoundingClientRect()
    if (rect.width || rect.height) {
      window.scrollTo({
        top: window.scrollY + rect.top - window.innerHeight / 2,
        behavior: 'smooth',
      })
    }
  }, [])

  const stepFind = (dir) => {
    const total = findRangesRef.current.length
    if (!total) return
    const next = (findIndex + dir + total) % total
    setFindIndex(next)
    markCurrent(next)
  }

  useEffect(() => {
    if (!findOpen) return undefined
    const timer = window.setTimeout(() => {
      clearFind()
      const root = articleRef.current
      const needle = findQuery.trim().toLowerCase()
      if (!root || !needle) {
        setFindHits(0)
        setFindIndex(0)
        return
      }
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue) return NodeFilter.FILTER_REJECT
          if (node.parentElement?.closest('.katex, script, style')) return NodeFilter.FILTER_REJECT
          return NodeFilter.FILTER_ACCEPT
        },
      })
      const ranges = []
      let node = walker.nextNode()
      while (node) {
        const text = node.nodeValue
        const lower = text.toLowerCase()
        let idx = lower.indexOf(needle)
        while (idx >= 0) {
          const range = document.createRange()
          range.setStart(node, idx)
          range.setEnd(node, idx + needle.length)
          ranges.push(range)
          idx = lower.indexOf(needle, idx + needle.length)
        }
        node = walker.nextNode()
      }
      findRangesRef.current = ranges
      try {
        if (window.CSS?.highlights && ranges.length) {
          window.CSS.highlights.set('material-find', new Highlight(...ranges))
        }
      } catch { /* noop */ }
      setFindHits(ranges.length)
      setFindIndex(0)
      if (ranges.length) markCurrent(0)
    }, 140)
    return () => window.clearTimeout(timer)
  }, [findOpen, findQuery, clearFind, markCurrent])

  useEffect(() => {
    if (!findOpen) return undefined
    if (window.matchMedia('(pointer: fine)').matches) findInputRef.current?.focus()
    return undefined
  }, [findOpen])

  // Закрытие поиска/смена материала — снять подсветку и счётчик.
  useEffect(() => {
    if (findOpen) return undefined
    const raf = requestAnimationFrame(() => {
      clearFind()
      setFindHits(0)
      setFindIndex(0)
    })
    return () => cancelAnimationFrame(raf)
  }, [findOpen, materialId, clearFind])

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
      let seenHeading = null
      const root = articleRef.current
      if (root) {
        for (const heading of root.querySelectorAll('h2, h3, h4')) {
          if (heading.getBoundingClientRect().top <= 110) {
            headingId = heading.id || headingId
            if (heading !== seenHeading) {
              seenHeading = heading
              headingText = headingPlainText(heading) || headingText
            }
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
        <GlassButton icon={<ArrowLeft />} onClick={goBack}>К материалам</GlassButton>
        </div>
      </div>
    )
  }

  const meta = [
    material.subjectName,
    typeLabel(material.type),
    material.studyYear ? `${material.studyYear} курс` : null,
    material.semester ? `${material.semester} семестр` : null,
    material.teacher,
    material.anonymous ? 'Анонимно' : material.authorName,
    material.groupName ? `группа ${material.groupName}` : (material.groupId ? `группа ${material.groupId}` : null),
    material.universityName,
    material.faculty,
    material.favCount > 0 ? `★ ${material.favCount}` : null,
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

  const canShare = Boolean(user && material && (material.authorId === user.uid || isLegacyAdmin))

  const refreshMaterial = async () => {
    const fresh = await fetchPublicMaterial(material.id).catch(() => null)
    if (fresh) setMaterial(fresh)
  }

  const doShareToFaculty = async () => {
    if (!(await askConfirm('Сделать материал доступным всему факультету? Он уйдёт на проверку, а файлы перенесутся в публичное хранилище.', 'Поделиться'))) return
    setShareBusy(true)
    setShareNote('')
    try {
      const idToken = await user.getIdToken()
      await setMaterialVisibility(material, 'to-faculty', {
        universityName: material.universityName ?? null,
        faculty: material.faculty ?? null,
        idToken,
      })
      await refreshMaterial()
      setShareNote('Отправлено на проверку — после публикации материал увидит весь факультет.')
    } catch (err) {
      console.error('share to faculty:', err)
      setShareNote(err.message || 'Не удалось поделиться материалом')
    } finally {
      setShareBusy(false)
    }
  }

  const doShareToGroup = async () => {
    const gid = pickedShareGroup || (memberships?.length === 1 ? memberships[0].groupId : '')
    if (!gid) return
    if (!(await askConfirm('Сделать материал доступным только вашей группе? Публичная копия будет удалена.', 'Сделать групповым'))) return
    setShareBusy(true)
    setShareNote('')
    try {
      const idToken = await user.getIdToken()
      const metaGroup = await fetchGroupMeta(gid).catch(() => null)
      await setMaterialVisibility(material, 'to-group', {
        groupId: gid,
        groupName: metaGroup?.groupName ?? null,
        idToken,
      })
      await refreshMaterial()
      setShareNote('Теперь материал виден только вашей группе.')
    } catch (err) {
      console.error('share to group:', err)
      setShareNote(err.message || 'Не удалось изменить видимость')
    } finally {
      setShareBusy(false)
    }
  }

  const sendReport = async () => {
    const reason = reportReason.trim()
    if (!reason) return
    try {
      await submitReport({ materialId: material.id, reason, reporterId: user.uid })
      setReportSent(true)
      setReportOpen(false)
    } catch (err) {
      console.error('submitReport:', err)
    }
  }

  const goBack = () => {
    if (window.history.state?.idx > 0) {
      navigate(-1)
      return
    }
    let last = null
    try { last = localStorage.getItem('lastGroupId') } catch { /* noop */ }
    const gid = memberships?.find((m) => m.groupId === last)?.groupId ?? memberships?.[0]?.groupId ?? null
    navigate(gid ? `/g/${gid}/materials` : '/')
  }

  const openFile = () => {
    if (!fileUrl) return
    if (user) bumpPublicDownloads(material.id)
    window.open(fileUrl, '_blank', 'noopener')
  }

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
      <div className="mat-topbar">
        <div className="mat-toolbar">
          <button type="button" className="mat-btn" onClick={goBack}>
            <ArrowLeft size={18} aria-hidden="true" />
            <span className="mat-tb-label">К материалам</span>
          </button>
          <div className="mat-toolbar-right">
            <button
              type="button"
              className="mat-btn mat-btn-icon"
              aria-label={findOpen ? 'Закрыть поиск в материале' : 'Найти в материале'}
              aria-pressed={findOpen}
              onClick={() => setFindOpen((v) => !v)}
            >
              <Search size={18} aria-hidden="true" />
            </button>
            <div className="mat-group" role="group" aria-label="Действия с материалом">
              {tocItems.length > 1 && (
                <button type="button" className="mat-group-item" aria-label="Содержание" onClick={() => setTocOpen(true)}>
                  <ListTree size={18} aria-hidden="true" />
                  <span className="mat-tb-label">Содержание</span>
                </button>
              )}
              {(material.storagePath || material.url) && material.kind !== 'link' && (
                <button
                  type="button"
                  className="mat-group-item"
                  aria-label="Скачать файл"
                  disabled={!fileUrl}
                  onClick={openFile}
                >
                  <Download size={18} aria-hidden="true" />
                  <span className="mat-tb-label">Скачать файл</span>
                </button>
              )}
              <button
                type="button"
                className="mat-group-item"
                aria-label="Видимость материала"
                onClick={() => setVisOpen(true)}
              >
                {material.visibility === 'group'
                  ? <Lock size={18} aria-hidden="true" />
                  : <Globe size={18} aria-hidden="true" />}
                <span className="mat-tb-label">{material.visibility === 'group' ? 'Только группа' : 'Факультет'}</span>
              </button>
              <button
                type="button"
                className={`mat-group-item${isFav ? ' mat-tb-fav' : ''}`}
                aria-label={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
                aria-pressed={isFav}
                onClick={toggleFav}
              >
                <Star size={18} fill={isFav ? 'currentColor' : 'none'} aria-hidden="true" />
                <span className="mat-tb-label">{isFav ? 'В избранном' : 'В избранное'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <header className="library-detail-head">
        <h1 className="library-detail-title">{material.title}</h1>
        <p className="muted" style={{ margin: 0 }}>{meta}</p>
      </header>

      <div className="library-actions">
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
            Продолжить чтение · {reading.pct}%
          </GlassButton>
        )}
      </div>

      {material.kind === 'md' && (reading || livePct > 0) && (
        <div className="reading-progress-bar" aria-hidden="true">
          <span style={{ width: `${livePct || reading?.pct || 0}%` }} />
        </div>
      )}

      {user && material.authorId !== user.uid && (
        <div className="library-actions" style={{ marginTop: 8 }}>
          <GlassButton icon={<Flag size={15} aria-hidden="true" />} onClick={() => setReportOpen((v) => !v)}>
            Пожаловаться
          </GlassButton>
        </div>
      )}

      {shareNote && <p className="muted" style={{ marginTop: 8 }}>{shareNote}</p>}

      {reportOpen && !reportSent && (
        <div className="library-add-box" style={{ marginTop: 10 }}>
          <span className="muted" style={{ margin: 0 }}>Что не так с этим материалом?</span>
          <textarea
            className="report-input"
            aria-label="Причина жалобы"
            placeholder="Например: чужие решения целиком, неверный разбор, спам…"
            value={reportReason}
            onChange={(e) => setReportReason(e.target.value)}
            maxLength={500}
          />
          <div className="library-actions">
            <GlassButton
              material="tinted"
              className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
              disabled={!reportReason.trim()}
              onClick={sendReport}
            >
              Отправить жалобу
            </GlassButton>
            <GlassButton onClick={() => setReportOpen(false)}>Отмена</GlassButton>
          </div>
        </div>
      )}
      {reportSent && <p className="muted" style={{ marginTop: 8 }}>Жалоба отправлена администрации. Спасибо!</p>}

      {material.kind === 'pdf' && fileUrl && <PdfViewer url={fileUrl} />}
      {material.kind === 'md' && (
        text == null && !textError
          ? <p className="muted">Загружаем текст…</p>
          : textError
            ? <p className="form-error">{textError}</p>
            : (
              <div className="library-md" ref={articleRef}><Markdown source={text} /></div>
            )
      )}
      {tocOpen && tocItems.length > 1 && (
        <div
          className="toc-overlay"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setTocOpen(false) }}
        >
          <aside className="toc-sheet" role="dialog" aria-modal="true" aria-label="Содержание">
            <div className="toc-sheet-head">
              <h2>Содержание</h2>
              <button
                type="button"
                className="palette-close toc-close"
                aria-label="Закрыть содержание"
                onClick={() => setTocOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <nav className="toc-sheet-list" aria-label="Разделы материала">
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
        </div>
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

      {findOpen && (
        <div className="find-bar" role="search" aria-label="Поиск в материале">
          <Search size={16} aria-hidden="true" className="find-icon" />
          <input
            ref={findInputRef}
            className="find-input"
            type="text"
            inputMode="search"
            aria-label="Найти в материале"
            placeholder="Найти в материале…"
            value={findQuery}
            onChange={(e) => setFindQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                stepFind(e.shiftKey ? -1 : 1)
              } else if (e.key === 'Escape') {
                setFindOpen(false)
              }
            }}
            spellCheck={false}
            autoComplete="off"
          />
          <span className="find-count" aria-live="polite">
            {findQuery.trim() ? (findHits ? `${findIndex + 1} / ${findHits}` : '0 / 0') : ''}
          </span>
          <button
            type="button"
            className="find-btn"
            aria-label="Предыдущее совпадение"
            disabled={!findHits}
            onClick={() => stepFind(-1)}
          >
            <ChevronUp size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="find-btn"
            aria-label="Следующее совпадение"
            disabled={!findHits}
            onClick={() => stepFind(1)}
          >
            <ChevronDown size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="find-btn"
            aria-label="Закрыть поиск"
            onClick={() => setFindOpen(false)}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>
      )}

      {visOpen && (
        <div
          className="toc-overlay"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setVisOpen(false) }}
        >
          <aside className="toc-sheet" role="dialog" aria-modal="true" aria-label="Видимость материала">
            <div className="toc-sheet-head">
              <h2>Видимость материала</h2>
              <button
                type="button"
                className="palette-close toc-close"
                aria-label="Закрыть"
                onClick={() => setVisOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="vis-body">
              <p className="muted" style={{ margin: 0 }}>
                {material.visibility === 'group'
                  ? `Сейчас материал виден только группе${material.groupName ? ` «${material.groupName}»` : ''}. Файлы отдаются по защищённой ссылке только участникам группы.`
                  : 'Сейчас материал доступен всему факультету после проверки и читается по прямым ссылкам.'}
              </p>
              {canShare && material.visibility === 'group' && (
                <GlassButton
                  material="tinted"
                  className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                  icon={<Globe size={16} aria-hidden="true" />}
                  disabled={shareBusy}
                  onClick={doShareToFaculty}
                >
                  Поделиться с факультетом
                </GlassButton>
              )}
              {canShare && material.visibility !== 'group' && memberships?.length > 0 && (
                <>
                  {memberships.length > 1 && (
                    <GlassSelect
                      label="Группа"
                      className="w-full [&>label]:sr-only"
                      value={pickedShareGroup || null}
                      onValueChange={(v) => setPickedShareGroup(v ?? '')}
                      placeholder="Выберите группу"
                      options={memberships.map((m) => ({ value: m.groupId, label: m.groupId }))}
                    />
                  )}
                  <GlassButton
                    material="tinted"
                    className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                    icon={<Lock size={16} aria-hidden="true" />}
                    disabled={shareBusy || !(pickedShareGroup || memberships.length === 1)}
                    onClick={doShareToGroup}
                  >
                    Сделать только для группы
                  </GlassButton>
                </>
              )}
              {!canShare && (
                <p className="muted" style={{ margin: 0 }}>Видимость меняет только автор материала.</p>
              )}
              {shareNote && <p className="muted" style={{ margin: 0 }}>{shareNote}</p>}
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}

/* ------------------------------- Загрузка ------------------------------- */

export function LibraryUploadPage() {
  const { user, profile, loading, isLegacyAdmin, memberships } = useAuth()
  const navigate = useNavigate()
  const [title, setTitle] = useState('')
  const [subject, setSubject] = useState('')
  const [type, setType] = useState('other')
  const [teacher, setTeacher] = useState('')
  const [kindTab, setKindTab] = useState('file')
  const [file, setFile] = useState(null)
  const [url, setUrl] = useState('')
  const [visibility, setVisibility] = useState('faculty')
  const [shareGroupId, setShareGroupId] = useState('')
  const [studyYear, setStudyYear] = useState('')
  const [semester, setSemester] = useState('')
  const [anonymous, setAnonymous] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Группа по умолчанию для видимости «только группа» — последняя посещённая.
  const effectiveShareGroupId = (() => {
    if (shareGroupId) return shareGroupId
    let last = null
    try { last = localStorage.getItem('lastGroupId') } catch { /* noop */ }
    return memberships?.find((m) => m.groupId === last)?.groupId ?? memberships?.[0]?.groupId ?? ''
  })()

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
      const gid = visibility === 'group' ? effectiveShareGroupId : null
      let groupMeta = null
      if (visibility === 'group') {
        if (!gid) {
          setError('Выберите группу — материалы «только для группы» загружаются в группу.')
          setBusy(false)
          return
        }
        groupMeta = await fetchGroupMeta(gid).catch(() => null)
      }
      const claim = visibility === 'faculty' ? await fetchMyClaim(user.uid).catch(() => null) : null
      let finalUrl = url.trim()
      let storagePath = null
      let kind = 'link'
      let searchText = null
      let cardsCount = null
      let testCount = null
      if (kindTab === 'file') {
        const idToken = await user.getIdToken()
        if (visibility === 'group') {
          // Файл — в префикс группы (presigner проверяет членство);
          // прямого публичного URL у групповых материалов нет в принципе.
          const uploaded = await uploadNoteFile(file, { groupId: gid, idToken })
          storagePath = uploaded.key
          finalUrl = null
        } else {
          const uploaded = await uploadPublicFile(file, { idToken })
          storagePath = uploaded.key
          finalUrl = uploaded.publicUrl
        }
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
        subjectId: subjectIdOf(subject),
        subjectName: subject.trim(),
        universityName: visibility === 'group' ? (groupMeta?.universityName ?? null) : (claim?.universityName ?? null),
        faculty: visibility === 'group' ? (groupMeta?.faculty ?? null) : (claim?.faculty ?? null),
        teacher: teacher.trim() || null,
        teacherId: teacherIdOf(teacher),
        studyYear: studyYear === '' ? null : Number(studyYear),
        semester: semester === '' ? null : Number(semester),
        visibility,
        groupId: gid,
        groupName: groupMeta?.groupName ?? null,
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
        authorName: anonymous ? null : (profile?.displayName || user.email),
        anonymous,
        sourceGroupId: gid,
        status: visibility === 'group' ? 'published' : (isLegacyAdmin ? 'published' : 'pending'),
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
          aria-label="Видимость материала"
          size="sm"
          className="w-full [&>*]:flex-1"
          value={visibility}
          onValueChange={(v) => { if (v) setVisibility(v) }}
          options={[
            { value: 'faculty', label: 'Видит факультет' },
            { value: 'group', label: 'Только группа' },
          ]}
        />
        {visibility === 'group' && (
          !memberships?.length ? (
            <p className="muted" style={{ margin: 0 }}>Сначала вступите в группу — материалы «только для группы» загружаются в группу.</p>
          ) : memberships.length > 1 ? (
            <GlassSelect
              label="Группа"
              className="w-full [&>label]:sr-only"
              value={effectiveShareGroupId || null}
              onValueChange={(v) => setShareGroupId(v ?? '')}
              options={memberships.map((m) => ({ value: m.groupId, label: m.groupId }))}
              placeholder="Выберите группу"
            />
          ) : (
            <p className="muted" style={{ margin: 0 }}>Группа: {memberships[0].groupId}</p>
          )
        )}
        <GlassSelect
          label="Курс обучения"
          className="w-full [&>label]:sr-only"
          value={studyYear || null}
          onValueChange={(v) => setStudyYear(v ?? '')}
          options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} курс` }))}
          placeholder="Курс (необязательно)"
        />
        <GlassSelect
          label="Семестр"
          className="w-full [&>label]:sr-only"
          value={semester || null}
          onValueChange={(v) => setSemester(v ?? '')}
          options={[
            { value: '1', label: '1 семестр' },
            { value: '2', label: '2 семестр' },
          ]}
          placeholder="Семестр (необязательно)"
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 14.5 }}>
          <Checkbox checked={anonymous} onChange={setAnonymous} aria-label="Выложить анонимно" />
          Выложить анонимно — имя не показывается
        </label>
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
            {visibility === 'group' || isLegacyAdmin ? 'Опубликовать' : 'Отправить на проверку'}
          </GlassButton>
          <GlassButton onClick={() => navigate('/library')}>Отмена</GlassButton>
        </div>
      </form>
    </div>
  )
}
