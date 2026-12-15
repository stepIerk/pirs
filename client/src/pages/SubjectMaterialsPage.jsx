import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, BookOpenText, FileText, Link2, Plus, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import {
  useSubjectLinks, useSubjectFiles, useNotes, useMaterialFolders,
  deleteSubjectFile, deleteNote, deleteMaterialFolder, fetchPublicForSubject, deleteLessonLink,
} from '../firebase/data'
import { deleteNoteFile } from '../firebase/yandexStorage'
import { useGroup } from '../context/GroupContext'
import { useAuth } from '../context/AuthContext'
import { askConfirm } from '../components/ConfirmDialog.jsx'
import NotesAddForm from '../components/NotesAddForm.jsx'
import { LinkAddForm } from '../components/SubjectLinks.jsx'
import { formatBytes } from './MaterialsPage.jsx'

function formatDate(ts) {
  const d = ts?.toDate?.() ?? (ts ? new Date(ts) : null)
  return d && !Number.isNaN(d.getTime())
    ? d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
    : ''
}

/**
 * Страница предмета в материалах группы: файлы папки и конспекты по предмету,
 * ссылки предмета, публичные материалы библиотеки по этому предмету и
 * добавление файлов/ссылок (групповых или публичных — выбор в формах).
 * Данные: подписки уже открытых liveStore-запросов + один разовый запрос
 * публичной библиотеки по предмету при входе на страницу.
 */
export default function SubjectMaterialsPage() {
  const { subjectKey } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { groupId, group, isAdmin, isLeader } = useGroup()
  const subject = subjectKey === '__general' ? null : subjectKey

  const allSubjectLinks = useSubjectLinks()
  const subjectFiles = useSubjectFiles(subject)
  const hotNotes = useNotes()
  const folders = useMaterialFolders()

  const [fileFormOpen, setFileFormOpen] = useState(false)
  const [linkFormOpen, setLinkFormOpen] = useState(false)
  const [publicItems, setPublicItems] = useState([])
  const [busy, setBusy] = useState(false)

  const canDeleteFiles = isAdmin || isLeader
  const folderDoc = subject ? folders.find((f) => f.name === subject) : null

  useEffect(() => {
    if (!subject) return undefined
    let cancelled = false
    fetchPublicForSubject(subject)
      .then((rows) => { if (!cancelled) setPublicItems(rows) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [subject])

  const links = useMemo(
    () => (subject
      ? allSubjectLinks.filter((l) => !l.lessonKey && l.subject === subject)
      : allSubjectLinks.filter((l) => !l.lessonKey && !l.subject)),
    [allSubjectLinks, subject],
  )

  const files = useMemo(() => {
    const fromFolder = subjectFiles.map((f) => ({ ...f, srcKind: 'file' }))
    const fromNotes = subject
      ? hotNotes.filter((n) => n.subject === subject).map((n) => ({ ...n, srcKind: 'note' }))
      : []
    const time = (x) => x.createdAt?.toMillis?.() ?? Number.POSITIVE_INFINITY
    return [...fromFolder, ...fromNotes].sort((a, b) => time(b) - time(a))
  }, [subjectFiles, hotNotes, subject])

  const removeFile = async (file) => {
    const title = file.title || 'файл'
    if (!(await askConfirm(`Удалить «${title}»?`))) return
    setBusy(true)
    try {
      if (user && file.storagePath) {
        try {
          await deleteNoteFile(file.storagePath, { groupId, idToken: await user.getIdToken() })
        } catch (err) {
          console.error(err)
        }
      }
      if (file.srcKind === 'note') await deleteNote(file)
      else await deleteSubjectFile(file)
    } catch (err) {
      console.error(err)
    } finally {
      setBusy(false)
    }
  }

  const removeLink = async (link) => {
    if (!(await askConfirm(`Удалить «${link.label || link.url}»?`))) return
    try {
      await deleteLessonLink(link)
    } catch (err) {
      console.error(err)
    }
  }

  const removeFolder = async () => {
    if (!folderDoc) return
    if (!(await askConfirm(`Удалить папку «${subject}»? Сами материалы не удаляются.`, 'Удалить папку'))) return
    try {
      await deleteMaterialFolder(folderDoc.id)
      navigate(`/g/${groupId}/materials`)
    } catch (err) {
      console.error(err)
    }
  }

  const title = subject ?? 'Общие ссылки'

  return (
    <div className="wrap page-materials">
      <div className="subject-page-head">
        <GlassButton icon={<ArrowLeft />} onClick={() => navigate(`/g/${groupId}/materials`)}>
          К материалам
        </GlassButton>
        {folderDoc && canDeleteFiles && (
          <GlassButton
            material="tinted"
            className="bg-red-600 text-white"
            size="sm"
            disabled={busy}
            onClick={removeFolder}
          >
            Удалить папку
          </GlassButton>
        )}
      </div>

      <h1 className="library-detail-title" style={{ marginTop: 12 }}>{title}</h1>
      {(group?.groupName || group?.faculty) && (
        <p className="muted" style={{ margin: '4px 0 0' }}>
          {[group?.groupName, group?.faculty].filter(Boolean).join(' · ')}
        </p>
      )}

      {subject && (
        <section className="subject-page-section" aria-label="Файлы">
          <h2 className="subject-page-title">Файлы и конспекты</h2>
          {files.length === 0 && !fileFormOpen && (
            <p className="mat-empty">Файлов пока нет — добавьте первый конспект или материал.</p>
          )}
          <div className="mat-list">
            {files.map((f) => {
              const studyKind = /\.cards\./i.test(`${f.storagePath ?? ''} ${f.url ?? ''} ${f.title ?? ''}`)
                ? 'cards'
                : /\.test\./i.test(`${f.storagePath ?? ''} ${f.url ?? ''} ${f.title ?? ''}`)
                  ? 'test'
                  : null
              return (
              <span key={`${f.srcKind}-${f.id}`} className="attach-item link">
                {studyKind ? (
                  <button
                    type="button"
                    className="subject-library-row"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flex: 1, minWidth: 0, background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                    onClick={() => navigate(`/g/${groupId}/materials/study/${studyKind}/${f.id}`)}
                  >
                    <FileText size={15} className="attach-icon" aria-hidden="true" />
                    <span className="subject-file-text">
                      {f.title || 'Материал'}
                      <span>
                        {[f.teacher, formatDate(f.createdAt), f.sizeBytes ? formatBytes(f.sizeBytes) : null]
                          .filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <span className="library-row-badge">{studyKind === 'cards' ? 'Карточки' : 'Тест'}</span>
                  </button>
                ) : (
                <a href={f.url} target="_blank" rel="noreferrer">
                  <FileText size={15} className="attach-icon" aria-hidden="true" />
                  <span className="subject-file-text">
                    {f.title || 'Материал'}
                    <span>
                      {[f.teacher, formatDate(f.createdAt), f.sizeBytes ? formatBytes(f.sizeBytes) : null]
                        .filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </a>
                )}
                {canDeleteFiles && (
                  <GlassButton
                    material="tinted"
                    className="bg-red-600 text-white w-8 !px-0"
                    size="sm"
                    icon={<X />}
                    aria-label="Удалить файл"
                    disabled={busy}
                    onClick={() => removeFile(f)}
                  />
                )}
              </span>
              )
            })}
          </div>
          {fileFormOpen ? (
            <NotesAddForm
              subject={subject}
              onDone={() => setFileFormOpen(false)}
              onCancel={() => setFileFormOpen(false)}
            />
          ) : (
            <GlassButton size="sm" icon={<Plus />} onClick={() => setFileFormOpen(true)}>
              Добавить файл
            </GlassButton>
          )}
        </section>
      )}

      <section className="subject-page-section" aria-label="Ссылки">
        <h2 className="subject-page-title">Ссылки</h2>
        {links.length === 0 && !linkFormOpen && (
          <p className="mat-empty">Ссылок пока нет.</p>
        )}
        <div className="mat-list">
          {links.map((l) => (
            <span key={l.id} className="attach-item link">
              <a href={l.url} target="_blank" rel="noreferrer">
                <Link2 size={15} className="attach-icon" aria-hidden="true" />
                <span className="subject-file-text">
                  {l.label || l.url}
                  {l.teacher && <span>{l.teacher}</span>}
                </span>
              </a>
              {isAdmin && (
                <GlassButton
                  material="tinted"
                  className="bg-red-600 text-white w-8 !px-0"
                  size="sm"
                  icon={<X />}
                  aria-label="Удалить ссылку"
                  onClick={() => removeLink(l)}
                />
              )}
            </span>
          ))}
        </div>
        {linkFormOpen ? (
          <div className="subject-form">
            <LinkAddForm subject={subject} onDone={() => setLinkFormOpen(false)} />
            <GlassButton size="sm" onClick={() => setLinkFormOpen(false)}>Отмена</GlassButton>
          </div>
        ) : (
          <GlassButton size="sm" icon={<Plus />} onClick={() => setLinkFormOpen(true)}>
            Добавить ссылку
          </GlassButton>
        )}
      </section>

      {subject && publicItems.length > 0 && (
        <section className="subject-page-section" aria-label="Из публичной библиотеки">
          <h2 className="subject-page-title">Из публичной библиотеки</h2>
          <div className="mat-list">
            {publicItems.map((m) => (
              <button
                key={m.id}
                type="button"
                className="attach-item link subject-library-row"
                onClick={() => navigate(`/library/${m.id}`)}
              >
                <BookOpenText size={15} className="attach-icon" aria-hidden="true" />
                <span className="subject-file-text">
                  {m.title}
                  <span>{[m.teacher, m.authorName].filter(Boolean).join(' · ')}</span>
                </span>
                {(m.cardsUrl || m.kind === 'cards') && (
                  <span className="library-row-badge">Карточки{m.cardsCount ? ` · ${m.cardsCount}` : ''}</span>
                )}
                {(m.testUrl || m.kind === 'test') && (
                  <span className="library-row-badge">Тест{m.testCount ? ` · ${m.testCount}` : ''}</span>
                )}
                <span className="library-row-badge">Библиотека</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
