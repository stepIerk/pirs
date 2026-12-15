/* eslint-disable react-refresh/only-export-components -- formatBytes нужен странице предмета */
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { motion } from 'motion/react'
import { Globe, Library, Map as MapIcon, Plus, Search } from 'lucide-react'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  useSubjectLinks, useScheduleData, useNotes, useMaterialFolders, addMaterialFolder,
  GROUP_STORAGE_LIMIT_BYTES, fetchGroupPublicMaterials, fetchFacultyMaterials, fetchPublicMaterials,
} from '../firebase/data'
import { useGroup } from '../context/GroupContext'
import { useAuth } from '../context/AuthContext'
import { useForceRepaint } from '../utils/useForceRepaint'
import { collectSubjects } from '../utils/scheduleModel'
import { facultyByNameOrShort } from '../utils/faculties'
import { quickListVariants, scaleIn } from '../utils/anim'
import SearchPalette from '../components/library/SearchPalette.jsx'
import {
  FacultyTab, FavoritesTab, LibraryRow, useFavorites, useReadingMap, LIBRARY_TAB_KEY,
} from './LibraryHome'
import subjectsData from '../data/subjects.json'
import floorPlanPdf from '../assets/Планы этажей.pdf'

function plural(n, one, few, many) {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 МБ'
  const mb = bytes / (1024 * 1024)
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} КБ`
  if (mb < 1024) return `${mb.toFixed(1).replace('.', ',').replace(/,0$/, '')} МБ`
  return `${(mb / 1024).toFixed(2).replace('.', ',')} ГБ`
}

const MATERIAL_TABS = [
  { value: 'group', label: 'Группа' },
  { value: 'faculty', label: 'Факультет' },
  { value: 'favorites', label: 'Избранное' },
]

/**
 * Материалы: верхние вкладки Группа / Факультет / Избранное (сохраняются
 * в localStorage и в ?tab=). «Группа» — карточки предметов группы (из
 * расписания, папок и загруженных файлов) + загрузки библиотеки группы.
 * «Факультет» — все материалы вуза/факультета этой группы (автоматически
 * из документа группы): новое/релевантное, топ по избранному, папки предметов.
 */
export default function MaterialsPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { groupId, group } = useGroup()
  const { user } = useAuth()
  const uid = user?.uid ?? null
  const links = useSubjectLinks()
  const hotNotes = useNotes()
  const folders = useMaterialFolders()
  useForceRepaint(links)
  const { template } = useScheduleData()
  const [query, setQuery] = useState('')
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)

  const { favorites, favoritesFull, toggleFavorite } = useFavorites(uid)
  const readingMap = useReadingMap(uid)
  const [groupLib, setGroupLib] = useState(null)
  const [poolAll, setPoolAll] = useState([])
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [palettePool, setPalettePool] = useState(null)

  const facultyCanonical = facultyByNameOrShort(group?.universityId, group?.faculty)?.name ?? group?.faculty ?? null
  const universityName = group?.universityName ?? null

  const tabParam = searchParams.get('tab')
  const [tab, setTabState] = useState(() => {
    if (tabParam) return tabParam
    try { return localStorage.getItem(LIBRARY_TAB_KEY) } catch { return null }
  })
  const setTab = (t) => {
    setTabState(t)
    try { localStorage.setItem(LIBRARY_TAB_KEY, t) } catch { /* noop */ }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.set('tab', t)
      return next
    }, { replace: true })
  }
  const activeTab = tab ?? 'group'

  useEffect(() => {
    let cancelled = false
    fetchGroupPublicMaterials(groupId).then((rows) => { if (!cancelled) setGroupLib(rows) }).catch(() => { if (!cancelled) setGroupLib([]) })
    fetchPublicMaterials().then((rows) => { if (!cancelled) setPoolAll(rows) }).catch(() => {})
    return () => { cancelled = true }
  }, [groupId])

  // ⌘K — поиск-палитра по библиотеке (пул собирается при первом открытии).
  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setPaletteOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Пул палитры помечен группой: при смене группы пересобирается лениво.
  const paletteItems = palettePool && palettePool.gid === groupId ? palettePool.items : null

  useEffect(() => {
    if (!paletteOpen || paletteItems) return undefined
    let cancelled = false
    ;(async () => {
      const facRows = universityName && facultyCanonical
        ? await fetchFacultyMaterials({ universityName, faculty: facultyCanonical, order: 'recent', pageSize: 60 })
            .then((r) => r.items).catch(() => [])
        : []
      if (cancelled) return
      const map = new Map()
      for (const m of [...facRows, ...poolAll, ...(groupLib ?? []), ...(favoritesFull ?? [])]) {
        if (m?.id && !map.has(m.id)) map.set(m.id, m)
      }
      setPalettePool({ gid: groupId, items: [...map.values()] })
    })()
    return () => { cancelled = true }
  }, [paletteOpen, paletteItems, universityName, facultyCanonical, groupLib, favoritesFull, poolAll, groupId])

  const continueItems = useMemo(() => {
    const ts = (v) => v?.toDate?.()?.getTime() ?? (typeof v?.seconds === 'number' ? v.seconds * 1000 : 0)
    const map = new Map()
    for (const m of [...poolAll, ...(groupLib ?? []), ...(favoritesFull ?? [])]) {
      if (m?.id && !map.has(m.id)) map.set(m.id, m)
    }
    return [...map.values()]
      .filter((m) => { const p = readingMap[m.id]; return p && p.pct > 0 && p.pct < 100 })
      .sort((a, b) => ts(readingMap[b.id]?.updatedAt) - ts(readingMap[a.id]?.updatedAt))
      .slice(0, 10)
  }, [poolAll, groupLib, favoritesFull, readingMap])

  const subjectLinks = useMemo(() => {
    const map = new Map()
    for (const l of links) {
      if (l.lessonKey || !l.subject) continue
      const s = (l.subject || '').trim()
      if (!s) continue
      if (!map.has(s)) map.set(s, [])
      map.get(s).push(l)
    }
    return map
  }, [links])

  const generalLinks = useMemo(
    () => links.filter((l) => !l.lessonKey && !l.subject),
    [links],
  )

  const subjects = useMemo(() => {
    const union = new Set([
      ...collectSubjects(template),
      ...folders.map((f) => f.name),
      ...subjectLinks.keys(),
      ...hotNotes.map((n) => n.subject).filter(Boolean),
    ])
    return [...union].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [template, folders, subjectLinks, hotNotes])

  const countsFor = (subject) => ({
    links: (subjectLinks.get(subject) ?? []).length,
    notes: hotNotes.filter((n) => n.subject === subject).length,
  })

  const q = query.trim().toLowerCase()

  const visibleGeneral = useMemo(() => {
    if (!q) return generalLinks
    return generalLinks.filter(
      (l) => (l.label || '').toLowerCase().includes(q)
        || (l.url || '').toLowerCase().includes(q),
    )
  }, [generalLinks, q])

  const showGeneral = Boolean(generalLinks.length) || !q

  const visibleSubjects = useMemo(() => {
    if (!q) return subjects
    return subjects.filter((s) => {
      if (s.toLowerCase().includes(q)) return true
      const byLink = (subjectLinks.get(s) ?? []).some(
        (l) => (l.label || '').toLowerCase().includes(q)
          || (l.url || '').toLowerCase().includes(q),
      )
      const byNote = hotNotes.some(
        (n) => n.subject === s && (n.title || '').toLowerCase().includes(q),
      )
      return byLink || byNote
    })
  }, [subjects, subjectLinks, hotNotes, q])

  const storageBytes = typeof group?.storageBytes === 'number'
    ? group.storageBytes
    : hotNotes.reduce((sum, n) => sum + (n.sizeBytes || 0), 0)
  const storagePct = Math.min(100, (storageBytes / GROUP_STORAGE_LIMIT_BYTES) * 100)

  const openSubject = (subject) => {
    navigate(`/g/${groupId}/materials/${encodeURIComponent(subject)}`)
  }

  const createFolder = async () => {
    const name = folderName.trim()
    if (!name || folderBusy) return
    if (subjects.includes(name)) {
      setFolderOpen(false)
      openSubject(name)
      return
    }
    setFolderBusy(true)
    try {
      await addMaterialFolder(name)
      setFolderName('')
      setFolderOpen(false)
      openSubject(name)
    } catch (err) {
      console.error(err)
    } finally {
      setFolderBusy(false)
    }
  }

  return (
    <div className="wrap page-materials">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true">
          <Library />
        </span>
        <div className="page-head-text">
          <h1>Материалы</h1>
          <p>Группа, факультет и избранное — в одном месте</p>
        </div>
      </header>

      <div className="materials-toolbar">
        <div className="storage-meter">
          <span className="storage-meter-text">
            Материалы группы: <b>{formatBytes(storageBytes)}</b> из {formatBytes(GROUP_STORAGE_LIMIT_BYTES)}
          </span>
          <span className="storage-meter-bar" aria-hidden="true">
            <span style={{ width: `${storagePct}%` }} />
          </span>
        </div>
      </div>

      <button type="button" className="lib-search-btn" onClick={() => setPaletteOpen(true)}>
        <Search size={18} aria-hidden="true" />
        <span>Поиск по материалам</span>
        <kbd aria-hidden="true">⌘K</kbd>
      </button>

      <div className="lib-tabs-row">
        <GlassTabs
          aria-label="Раздел материалов"
          className="w-full [&>*]:flex-1"
          options={MATERIAL_TABS}
          value={activeTab}
          onValueChange={(v) => { if (v) setTab(v) }}
        />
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

      {activeTab === 'group' && (
        <>
          <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }}
            start={<Search />}
            aria-label="Поиск по материалам группы"
            placeholder="Поиск по предметам и ссылкам…"
            value={query}
            onValueChange={setQuery}
            clearable
            className="w-full"
          />

          <datalist id="subject-suggestions">
            {(subjectsData.subjects ?? []).map((name) => <option key={name} value={name} />)}
          </datalist>

          {visibleSubjects.length === 0 && !showGeneral && !folderOpen ? (
            <p className="mat-empty-page">
              {q ? 'Ничего не найдено — попробуйте другой запрос.' : 'Предметов пока нет. Создайте папку ниже.'}
            </p>
          ) : (
            <motion.div
              className="subject-cards"
              variants={quickListVariants}
              initial="hidden"
              animate="show"
            >
              {showGeneral && (
                <motion.button
                  type="button"
                  className="subject-card-btn"
                  variants={scaleIn}
                  onClick={() => navigate(`/g/${groupId}/materials/__general`)}
                >
                  <span className="subject-card-icon" aria-hidden="true"><Globe size={20} /></span>
                  <span className="subject-card-text">
                    <span className="subject-card-name">Общие ссылки</span>
                    <span className="subject-card-meta">
                      {visibleGeneral.length} {plural(visibleGeneral.length, 'ссылка', 'ссылки', 'ссылок')}
                    </span>
                  </span>
                  <span className="subject-card-chevron" aria-hidden="true">›</span>
                </motion.button>
              )}

              {visibleSubjects.map((subject) => {
                const { links: linkCount, notes: noteCount } = countsFor(subject)
                const total = linkCount + noteCount
                return (
                  <motion.button
                    key={subject}
                    type="button"
                    className="subject-card-btn"
                    variants={scaleIn}
                    onClick={() => openSubject(subject)}
                  >
                    <span className="subject-card-icon" aria-hidden="true"><Library size={20} /></span>
                    <span className="subject-card-text">
                      <span className="subject-card-name">{subject}</span>
                      <span className="subject-card-meta">
                        {total > 0
                          ? `${total} ${plural(total, 'материал', 'материала', 'материалов')}`
                          : 'Пусто'}
                      </span>
                    </span>
                    <span className="subject-card-chevron" aria-hidden="true">›</span>
                  </motion.button>
                )
              })}

              {folderOpen ? (
                <div className="subject-folder-form">
                  <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
                    aria-label="Название папки предмета"
                    placeholder="Название предмета…"
                    list="subject-suggestions"
                    value={folderName}
                    onValueChange={setFolderName}
                    autoFocus
                  />
                  <div className="attach-form-actions">
                    <GlassButton
                      material="tinted"
                      className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900"
                      disabled={folderBusy || !folderName.trim()}
                      onClick={createFolder}
                    >
                      Создать
                    </GlassButton>
                    <GlassButton onClick={() => setFolderOpen(false)}>Отмена</GlassButton>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="subject-card-btn subject-card-new"
                  onClick={() => setFolderOpen(true)}
                >
                  <span className="subject-card-icon" aria-hidden="true"><Plus size={20} /></span>
                  <span className="subject-card-text">
                    <span className="subject-card-name">Новая папка</span>
                    <span className="subject-card-meta">Предмет вне расписания</span>
                  </span>
                </button>
              )}
            </motion.div>
          )}

          {groupLib && groupLib.length > 0 && (
            <section className="lib-section" aria-label="Загрузки библиотеки группы">
              <div className="lib-section-head">
                <h2 className="lib-section-title">Из библиотеки группы</h2>
                <span className="lib-section-count">{groupLib.length}</span>
              </div>
              <div className="mat-list">
                {groupLib.map((m) => (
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
            </section>
          )}

          {/* Доп. материал отдельно внизу списка, а не баннером сверху */}
          <section className="materials-extra" aria-label="Дополнительно">
            <h2 className="materials-extra-title">Дополнительно</h2>
            <a className="attach-item link materials-extra-link" href={floorPlanPdf} target="_blank" rel="noreferrer">
              <MapIcon size={16} className="attach-icon" aria-hidden="true" />
              <span className="materials-extra-text">
                Карта этажей
                <span>PDF · схема корпусов</span>
              </span>
              <span className="floor-arrow" aria-hidden="true">↗</span>
            </a>
          </section>
        </>
      )}

      {activeTab === 'faculty' && (
        <FacultyTab
          universityName={universityName}
          faculty={facultyCanonical}
          favorites={favorites}
          favoritesFull={favoritesFull}
          readingMap={readingMap}
          onToggleFav={toggleFavorite}
          onOpen={(id) => navigate(`/library/${id}`)}
        />
      )}

      {activeTab === 'favorites' && (
        <FavoritesTab
          loading={favoritesFull == null}
          items={favoritesFull ?? []}
          favorites={favorites}
          readingMap={readingMap}
          onToggleFav={toggleFavorite}
          onOpen={(id) => navigate(`/library/${id}`)}
        />
      )}

      {paletteOpen && paletteItems && (
        <SearchPalette
          items={paletteItems}
          favorites={favorites}
          onOpen={(id) => { setPaletteOpen(false); navigate(`/library/${id}`) }}
          onClose={() => setPaletteOpen(false)}
        />
      )}
    </div>
  )
}
