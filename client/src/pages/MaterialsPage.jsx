/* eslint-disable react-refresh/only-export-components -- formatBytes нужен странице предмета */
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'motion/react'
import { BookOpenText, Globe, Library, Map as MapIcon, Plus, Search } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import {
  useSubjectLinks, useScheduleData, useNotes, useMaterialFolders, addMaterialFolder,
  GROUP_STORAGE_LIMIT_BYTES,
} from '../firebase/data'
import { useGroup } from '../context/GroupContext'
import { useForceRepaint } from '../utils/useForceRepaint'
import { collectSubjects } from '../utils/scheduleModel'
import { quickListVariants, scaleIn } from '../utils/anim'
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

/**
 * Материалы группы: карточки предметов (из расписания, созданных вручную
 * папок и уже загруженных материалов). Клик по карточке открывает страницу
 * предмета со всеми файлами и ссылками. Все списки — из уже открытых
 * liveStore-подписок (ссылки, горячие конспекты, папки): новые запросы
 * при поиске не делаются, фильтрация клиентская.
 */
export default function MaterialsPage() {
  const navigate = useNavigate()
  const { groupId, group } = useGroup()
  const links = useSubjectLinks()
  const hotNotes = useNotes()
  const folders = useMaterialFolders()
  useForceRepaint(links)
  const { template } = useScheduleData()
  const [query, setQuery] = useState('')
  const [folderOpen, setFolderOpen] = useState(false)
  const [folderName, setFolderName] = useState('')
  const [folderBusy, setFolderBusy] = useState(false)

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
          <p>Файлы и ссылки по предметам</p>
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
        <GlassButton icon={<BookOpenText />} onClick={() => navigate('/library')}>
          Библиотека
        </GlassButton>
      </div>

      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }}
        start={<Search />}
        aria-label="Поиск по материалам"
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

    </div>
  )
}
