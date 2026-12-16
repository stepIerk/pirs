/* eslint-disable react-refresh/only-export-components -- страница дополнительно экспортирует строки и хуки для MaterialsPage */
/* Библиотека «Очевидно» внутри материалов группы: вкладки Факультет/Избранное
   (таб «Группа» — сама страница MaterialsPage), вход с /library (редирект),
   страница предмета факультета LibrarySubjectPage (пагинация + фильтры). */
import { useEffect, useMemo, useState } from 'react'
import { Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, BookOpenText, FileText, GraduationCap, Heart, Link2, Search, Star,
} from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  fetchFacultyMaterials, fetchFacultySubjectMaterials, fetchPublicMaterial,
  fetchFavorites, fetchFavoritesFull, setFavorite, fetchAllReadingProgress,
  fetchMyClaim, materialSubjectId, subjectIdOf,
} from '../firebase/data'
import { useAuth } from '../context/AuthContext'
import LoadingScreen from '../components/LoadingScreen.jsx'
import { TYPE_LABELS, typeLabel, normalizeType } from '../components/library/typeLabels.js'
import subjectsData from '../data/subjects.json'

export const LIBRARY_TAB_KEY = 'pirs:library-tab'

function formatDate(ts) {
  const d = ts?.toDate?.() ?? (ts ? new Date(ts) : null)
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })
    : ''
}

const SUBJECT_HUES = [212, 160, 265, 24, 340, 190, 42, 285, 130, 232, 8, 96]

/** Приглушённый оттенок предмета по хэшу названия — тайл с первой буквы. */
export function subjectHue(name) {
  const s = String(name ?? '')
  let h = 0
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return SUBJECT_HUES[h % SUBJECT_HUES.length]
}

export function KindIcon({ kind }) {
  if (kind === 'link') return <Link2 size={18} aria-hidden="true" />
  if (kind === 'pdf') return <FileText size={18} aria-hidden="true" />
  return <BookOpenText size={18} aria-hidden="true" />
}

export function materialMeta(m) {
  return [
    typeLabel(m.type),
    m.studyYear ? `${m.studyYear} курс` : null,
    m.semester ? `${m.semester} семестр` : null,
    m.teacher,
    m.favCount > 0 ? `★ ${m.favCount}` : null,
    formatDate(m.createdAt),
  ].filter(Boolean).join(' · ')
}

export function LibraryRow({ m, fav, pct, onToggleFav, onOpen }) {
  const meta = materialMeta(m)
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

export function useFavorites(uid) {
  const [favorites, setFavorites] = useState(() => new Set())
  const [favoritesFull, setFavoritesFull] = useState(null)
  useEffect(() => {
    let cancelled = false
    fetchFavorites(uid).then((s) => { if (!cancelled) setFavorites(s) }).catch(() => {})
    fetchFavoritesFull(uid).then((rows) => { if (!cancelled) setFavoritesFull(rows) }).catch(() => { if (!cancelled) setFavoritesFull([]) })
    return () => { cancelled = true }
  }, [uid])
  const toggleFavorite = (id) => {
    const on = !favorites.has(id)
    setFavorites((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
    setFavorite(uid, id, on)
    if (on) {
      fetchPublicMaterial(id)
        .then((doc) => {
          if (doc) setFavoritesFull((prev) => ((prev ?? []).some((m) => m.id === id) ? prev : [...(prev ?? []), doc]))
        })
        .catch(() => {})
    } else {
      setFavoritesFull((prev) => (prev ?? []).filter((m) => m.id !== id))
    }
  }
  return { favorites, favoritesFull, toggleFavorite }
}

export function useReadingMap(uid) {
  const [readingMap, setReadingMap] = useState({})
  useEffect(() => {
    let cancelled = false
    fetchAllReadingProgress(uid).then((m) => { if (!cancelled) setReadingMap(m) }).catch(() => {})
    return () => { cancelled = true }
  }, [uid])
  return readingMap
}

/* Вход в библиотеку без группы (/library): ведём в материалы последней
   группы на запомненной вкладке; без групп — на корень приложения. */
export function LibraryEntry() {
  const { memberships, loading } = useAuth()
  if (loading) return <LoadingScreen label="Библиотека" />
  let last = null
  try { last = localStorage.getItem('lastGroupId') } catch { /* noop */ }
  const gid = memberships?.find((m) => m.groupId === last)?.groupId ?? memberships?.[0]?.groupId ?? null
  if (gid) {
    let tab = 'faculty'
    try { tab = localStorage.getItem(LIBRARY_TAB_KEY) || tab } catch { /* noop */ }
    return <Navigate to={`/g/${gid}/materials?tab=${tab}`} replace />
  }
  return <Navigate to="/" replace />
}

/* ------------------------------- Факультет ------------------------------- */

export function FacultyTab({ universityName, faculty, favorites, favoritesFull, readingMap, onToggleFav, onOpen }) {
  const navigate = useNavigate()
  const [recent, setRecent] = useState(null)
  const [top, setTop] = useState(null)
  const [facQuery, setFacQuery] = useState('')

  useEffect(() => {
    if (!universityName || !faculty) return undefined
    let cancelled = false
    fetchFacultyMaterials({ universityName, faculty, order: 'recent', pageSize: 100 })
      .then((r) => { if (!cancelled) setRecent(r.items) }).catch(() => { if (!cancelled) setRecent([]) })
    fetchFacultyMaterials({ universityName, faculty, order: 'top', pageSize: 12 })
      .then((r) => { if (!cancelled) setTop(r.items) }).catch(() => { if (!cancelled) setTop([]) })
    return () => { cancelled = true }
  }, [universityName, faculty])

  const relevant = useMemo(() => {
    if (!recent) return []
    const favSubjects = new Set((favoritesFull ?? []).map((m) => materialSubjectId(m)))
    const favTeachers = new Set((favoritesFull ?? []).map((m) => m.teacherId).filter(Boolean))
    return recent
      .map((m) => {
        let s = 0
        if (favSubjects.has(materialSubjectId(m))) s += 2
        if (m.teacherId && favTeachers.has(m.teacherId)) s += 2
        if (m.cardsCount || m.testCount || m.cardsUrl || m.testUrl || m.kind === 'cards') s += 1
        return { m, s }
      })
      .sort((a, b) => b.s - a.s || (b.m.createdAt?.toMillis?.() ?? 0) - (a.m.createdAt?.toMillis?.() ?? 0))
      .slice(0, 8)
      .map((r) => r.m)
  }, [recent, favoritesFull])

  const folders = useMemo(() => {
    const map = new Map()
    for (const m of [...(recent ?? []), ...(top ?? [])]) {
      const sid = materialSubjectId(m)
      if (!sid || map.has(sid)) continue
      map.set(sid, { subjectId: sid, subjectName: m.subjectName })
    }
    return [...map.values()].sort((a, b) => a.subjectName.localeCompare(b.subjectName, 'ru'))
  }, [recent, top])

  // Поиск по уже загруженным материалам факультета — без новых запросов.
  const facResults = useMemo(() => {
    const tokens = facQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!tokens.length) return null
    const map = new Map()
    for (const m of [...(recent ?? []), ...(top ?? [])]) {
      if (m?.id && !map.has(m.id)) map.set(m.id, m)
    }
    return [...map.values()].filter((m) => {
      const hay = [m.title, m.subjectName, m.teacher, typeLabel(m.type)].filter(Boolean).join(' ').toLowerCase()
      return tokens.every((t) => hay.includes(t))
    })
  }, [facQuery, recent, top])

  if (!universityName || !faculty) {
    return <p className="mat-empty-page">У этой группы не указаны вуз и факультет — материалы факультета недоступны.</p>
  }

  const openSubject = (subjectId) => {
    const qs = new URLSearchParams({ uni: universityName, fac: faculty })
    navigate(`/library/subject/${encodeURIComponent(subjectId)}?${qs.toString()}`)
  }
  const loading = recent == null || top == null

  return (
    <div>
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }}
          start={<Search />}
          aria-label="Поиск по материалам факультета"
          placeholder="Поиск по материалам факультета…"
          value={facQuery}
          onValueChange={setFacQuery}
          clearable
          className="w-full"
      />

      <div className="faculty-badge">
        <span className="faculty-badge-icon" aria-hidden="true"><GraduationCap size={20} /></span>
        <span className="faculty-badge-text">
          <strong>{universityName}</strong>
          <span>{faculty}</span>
        </span>
      </div>

      {facResults ? (
        <section className="lib-section" aria-label="Результаты поиска">
          <div className="lib-section-head">
            <h2 className="lib-section-title">По запросу</h2>
            <span className="lib-section-count">{facResults.length}</span>
          </div>
          {facResults.length === 0 ? (
            <p className="mat-empty-page">Ничего не нашлось — попробуйте другой запрос.</p>
          ) : (
            <div className="mat-list">
              {facResults.map((m) => (
                <LibraryRow
                  key={m.id}
                  m={m}
                  fav={favorites.has(m.id)}
                  pct={readingMap[m.id]?.pct ?? 0}
                  onToggleFav={() => onToggleFav(m.id)}
                  onOpen={() => onOpen(m.id)}
                />
              ))}
            </div>
          )}
        </section>
      ) : loading ? (
        <p className="muted" style={{ marginTop: 18 }}>Загружаем материалы факультета…</p>
      ) : recent.length === 0 && top.length === 0 ? (
        <p className="mat-empty-page">На этом факультете пока нет материалов — выложите первый!</p>
      ) : (
        <>
          {relevant.length > 0 && (
            <section className="lib-section" aria-label="Новое и релевантное">
              <div className="lib-section-head">
                <h2 className="lib-section-title">Новое и релевантное</h2>
              </div>
              <div className="lib-continue">
                {relevant.map((m) => (
                  <button key={m.id} type="button" className="lib-continue-card" onClick={() => onOpen(m.id)}>
                    <span className="lib-continue-title">{m.title}</span>
                    <span className="lib-continue-meta">
                      {[m.subjectName, typeLabel(m.type), formatDate(m.createdAt)].filter(Boolean).join(' · ')}
                    </span>
                    <span className="lib-continue-meta">
                      {(m.cardsCount ? `Карточки · ${m.cardsCount} ` : '')}{(m.testCount ? `Тест · ${m.testCount}` : '')}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          {top.length > 0 && (
            <section className="lib-section" aria-label="Топ по избранному">
              <div className="lib-section-head">
                <h2 className="lib-section-title">Топ по избранному</h2>
              </div>
              <div className="mat-list">
                {top.slice(0, 8).map((m) => (
                  <LibraryRow
                    key={m.id}
                    m={m}
                    fav={favorites.has(m.id)}
                    pct={readingMap[m.id]?.pct ?? 0}
                    onToggleFav={() => onToggleFav(m.id)}
                    onOpen={() => onOpen(m.id)}
                  />
                ))}
              </div>
            </section>
          )}

          {folders.length > 0 && (
            <section className="lib-section" aria-label="Предметы факультета">
              <div className="lib-section-head">
                <h2 className="lib-section-title">Предметы</h2>
              </div>
              <div className="lib-subjects-grid">
                {folders.map((f) => (
                  <button
                    key={f.subjectId}
                    type="button"
                    className="lib-subject-folder"
                    onClick={() => openSubject(f.subjectId)}
                  >
                    <span className="subject-tile subject-tile-sm" style={{ '--subj-h': subjectHue(f.subjectName) }} aria-hidden="true">{f.subjectName.trim().charAt(0).toUpperCase()}</span>
                    <span className="lib-subject-folder-name">{f.subjectName}</span>
                    <span className="lib-subject-folder-meta">Материалы предмета</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}

/* ------------------------------- Группа ------------------------------- */

/* ------------------------------- Избранное ------------------------------- */

export function FavoritesTab({ loading, items, favorites, readingMap, onToggleFav, onOpen }) {
  const [favQuery, setFavQuery] = useState('')
  const visible = useMemo(() => {
    const tokens = favQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!tokens.length) return items
    return items.filter((m) => {
      const hay = [m.title, m.subjectName, m.teacher, typeLabel(m.type)].filter(Boolean).join(' ').toLowerCase()
      return tokens.every((t) => hay.includes(t))
    })
  }, [items, favQuery])

  if (loading) return <p className="muted" style={{ marginTop: 18 }}>Загружаем избранное…</p>
  if (!items.length) {
    return (
      <div className="library-add-box" style={{ marginTop: 18 }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 700 }}>
          <Heart size={18} aria-hidden="true" /> Избранное пусто
        </span>
        <p className="muted" style={{ margin: 0 }}>Нажимайте звёзду на материале — он сохранится здесь и синхронизируется между устройствами.</p>
      </div>
    )
  }
  return (
    <div>
      <div style={{ marginTop: 14 }}>
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }}
          start={<Search />}
          aria-label="Поиск по избранному"
          placeholder="Поиск по избранному…"
          value={favQuery}
          onValueChange={setFavQuery}
          clearable
          className="w-full"
        />
      </div>
      {visible.length === 0 ? (
        <p className="mat-empty-page">В избранном ничего не нашлось по запросу.</p>
      ) : (
        <section className="lib-section" aria-label="Избранные материалы">
          <div className="mat-list">
            {visible.map((m) => (
              <LibraryRow
                key={m.id}
                m={m}
                fav={favorites.has(m.id)}
                pct={readingMap[m.id]?.pct ?? 0}
                onToggleFav={() => onToggleFav(m.id)}
                onOpen={() => onOpen(m.id)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

/* ------------------------------- Страница предмета факультета ------------------------------- */

export function LibrarySubjectPage() {
  const { subjectId } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const [claim, setClaim] = useState(undefined)
  const { favorites, favoritesFull, toggleFavorite } = useFavorites(uid)
  const readingMap = useReadingMap(uid)

  const [pages, setPages] = useState([])
  const [cursor, setCursor] = useState(null)
  const [done, setDone] = useState(false)
  const [loadedFor, setLoadedFor] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const [typeF, setTypeF] = useState('all')
  const [yearF, setYearF] = useState('all')
  const [semF, setSemF] = useState('all')
  const [teacherF, setTeacherF] = useState('all')
  const [onlyMine, setOnlyMine] = useState(false)

  const uni = searchParams.get('uni')
  const fac = searchParams.get('fac')
  const universityName = uni || claim?.universityName || null
  const faculty = fac || claim?.faculty || null
  const pageKey = universityName && faculty ? `${universityName}|${faculty}|${subjectId}` : null
  const loading = pageKey ? loadedFor !== pageKey : false

  useEffect(() => {
    let cancelled = false
    fetchMyClaim(uid).then((v) => { if (!cancelled) setClaim(v) }).catch(() => { if (!cancelled) setClaim(null) })
    return () => { cancelled = true }
  }, [uid])

  const loadPage = async (after) => {
    setLoadingMore(true)
    try {
      const r = await fetchFacultySubjectMaterials({ universityName, faculty, subjectId, pageSize: 30, cursor: after })
      setPages((prev) => (after ? [...prev, ...r.items] : r.items))
      setCursor(r.cursor)
      setDone(r.done)
    } finally {
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    if (!pageKey) return undefined
    let cancelled = false
    fetchFacultySubjectMaterials({ universityName, faculty, subjectId, pageSize: 30 })
      .then((r) => {
        if (cancelled) return
        setPages(r.items)
        setCursor(r.cursor)
        setDone(r.done)
        setLoadedFor(pageKey)
      })
      .catch(() => { if (!cancelled) setLoadedFor(pageKey) })
    return () => { cancelled = true }
  }, [universityName, faculty, subjectId, pageKey])

  const myTeachers = useMemo(
    () => new Set((favoritesFull ?? []).map((m) => m.teacherId).filter(Boolean)),
    [favoritesFull],
  )

  const items = useMemo(() => pages.filter((m) => {
    if (typeF !== 'all' && normalizeType(m.type) !== typeF) return false
    if (yearF !== 'all' && String(m.studyYear ?? '') !== yearF) return false
    if (semF !== 'all' && String(m.semester ?? '') !== semF) return false
    if (teacherF !== 'all' && m.teacherId !== teacherF) return false
    if (onlyMine && !(m.teacherId && myTeachers.has(m.teacherId))) return false
    return true
  }), [pages, typeF, yearF, semF, teacherF, onlyMine, myTeachers])

  const presentTypes = useMemo(() => [...new Set(pages.map((m) => normalizeType(m.type)))], [pages])
  const presentYears = useMemo(() => [...new Set(pages.map((m) => m.studyYear).filter(Boolean))].sort(), [pages])
  const presentSems = useMemo(() => [...new Set(pages.map((m) => m.semester).filter(Boolean))].sort(), [pages])
  const presentTeachers = useMemo(() => {
    const map = new Map()
    for (const m of pages) if (m.teacherId && m.teacher && !map.has(m.teacherId)) map.set(m.teacherId, m.teacher)
    return [...map.entries()].map(([value, label]) => ({ value, label }))
  }, [pages])

  const subjectName = useMemo(() => {
    const fromList = (subjectsData.subjects ?? []).find((s) => subjectIdOf(s) === subjectId)
    return fromList || pages[0]?.subjectName || subjectId
  }, [subjectId, pages])

  if (claim === undefined) return <LoadingScreen label="Загрузка предмета" />

  return (
    <div className="wrap page-materials">
      <div className="subject-page-head">
        <GlassButton icon={<ArrowLeft />} onClick={() => navigate('/library?tab=faculty')}>К факультету</GlassButton>
      </div>

      <header className="library-detail-head" style={{ marginTop: 10 }}>
        <h1 className="library-detail-title">{subjectName}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {[universityName, faculty, items.length ? `загружено: ${items.length}` : null].filter(Boolean).join(' · ')}
        </p>
      </header>

      {!universityName || !faculty ? (
        <p className="mat-empty-page">
          Не указан факультет — откройте библиотеку и выберите ваш факультет на вкладке «Факультет».
        </p>
      ) : (
        <>
          <div className="lib-chip-row" role="group" aria-label="Фильтры">
            <Chip active={typeF === 'all'} onClick={() => setTypeF('all')}>Любой тип</Chip>
            {presentTypes.map((t) => (
              <Chip key={t} active={typeF === t} onClick={() => setTypeF(typeF === t ? 'all' : t)}>{TYPE_LABELS[t]}</Chip>
            ))}
            {presentYears.map((y) => (
              <Chip key={`y${y}`} active={yearF === String(y)} onClick={() => setYearF(yearF === String(y) ? 'all' : String(y))}>{y} курс</Chip>
            ))}
            {presentSems.map((s) => (
              <Chip key={`s${s}`} active={semF === String(s)} onClick={() => setSemF(semF === String(s) ? 'all' : String(s))}>{s} семестр</Chip>
            ))}
            {presentTeachers.map((t) => (
              <Chip key={t.value} active={teacherF === t.value} onClick={() => setTeacherF(teacherF === t.value ? 'all' : t.value)}>{t.label}</Chip>
            ))}
            {myTeachers.size > 0 && (
              <Chip active={onlyMine} onClick={() => setOnlyMine((v) => !v)}>Мои преподаватели</Chip>
            )}
          </div>

          {loading ? (
            <p className="muted" style={{ marginTop: 18 }}>Загружаем материалы…</p>
          ) : items.length === 0 ? (
            <p className="mat-empty-page">По выбранным фильтрам пусто — сбросьте фильтры или подгрузите ещё материалы.</p>
          ) : (
            <div className="mat-list" style={{ marginTop: 14 }}>
              {items.map((m) => (
                <LibraryRow
                  key={m.id}
                  m={m}
                  fav={favorites.has(m.id)}
                  pct={readingMap[m.id]?.pct ?? 0}
                  onToggleFav={() => toggleFavorite(m.id)}
                  onOpen={() => navigate(`/library/${m.id}`)}
                />
              ))}
            </div>
          )}

          {!done && (
            <div className="lib-loadmore">
              <GlassButton disabled={loadingMore || loading} onClick={() => loadPage(cursor)}>Показать ещё</GlassButton>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function Chip({ active, onClick, children }) {
  return (
    <button
      type="button"
      className={`lib-chip${active ? ' is-active' : ''}`}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </button>
  )
}
