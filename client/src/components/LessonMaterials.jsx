import { useState } from 'react'
import { FileText, Link2, Plus, X } from 'lucide-react'
import { askConfirm } from './ConfirmDialog.jsx'
import { useAuth } from '../context/AuthContext'
import { useGroup } from '../context/GroupContext'
import { addLessonLink, deleteLessonLink, deleteNote } from '../firebase/data'
import { deleteNoteFile } from '../firebase/yandexStorage'
import NotesAddForm from './NotesAddForm.jsx'
import { Btn, PillInput } from '@/components/ui/controls'

/**
 * Конспекты конкретного урока (привязаны к lessonKey).
 * Добавляют участники группы, удаляют — староста/админ этой группы.
 */
export function LessonNotes({ subject, lessonKey, date, notes = [] }) {
  const { user } = useAuth()
  const { groupId, isAdmin, isLeader } = useGroup()
  const [formOpen, setFormOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const lessonNotes = notes.filter((n) => n.lessonKey === lessonKey && n.date === date)

  const removeNote = async (note) => {
    if (!(await askConfirm(`Удалить конспект «${note.title}»?`))) return
    setBusy(true)
    setError('')
    try {
      if (note.storagePath) {
        await deleteNoteFile(note.storagePath, { groupId, idToken: await user.getIdToken() })
      }
      await deleteNote(note)
    } catch (err) {
      console.error(err)
      setError(err.message || 'Не удалось удалить конспект')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {lessonNotes.length > 0 && (
        <div className="file-list">
          {lessonNotes.map((n) => (
            <span key={n.id} className="file-row">
              <a href={n.url} target="_blank" rel="noreferrer">
                <FileText size={15} className="row-icon" aria-hidden="true" />
                {n.title || 'Конспект'}
              </a>
              {(isAdmin || isLeader) && (
                <Btn
                  variant="danger"
                  size="sm"
                  className="row-delete"
                  aria-label="Удалить конспект"
                  disabled={busy}
                  onClick={() => removeNote(n)}
                  icon={<X />}
                />
              )}
            </span>
          ))}
        </div>
      )}

      {formOpen && (
        <NotesAddForm
          subject={subject}
          lessonKey={lessonKey}
          date={date}
          onDone={() => setFormOpen(false)}
          onCancel={() => setFormOpen(false)}
        />
      )}

      {error && <span className="attach-error">{error}</span>}

      {lessonNotes.length === 0 && !formOpen ? (
        <div className="empty-state">
          <span className="empty-icon" aria-hidden="true">
            <FileText size={18} />
          </span>
          <p>Конспектов пока нет</p>
          <Btn variant="primary"  icon={<Plus />} onClick={() => setFormOpen(true)}>
            Добавить конспект
          </Btn>
        </div>
      ) : (!formOpen && (
        <Btn size="sm" icon={<Plus />} onClick={() => setFormOpen(true)}>
          Добавить конспект
        </Btn>
      ))}
    </>
  )
}

/** Форма добавления ссылки (к уроку или к предмету — зависит от lessonKey) */
function LinkForm({ subject, lessonKey, date, onDone, onCancel }) {
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    let normalized = url.trim()
    if (!/^https?:\/\//i.test(normalized)) normalized = `https://${normalized}`
    try {
      new URL(normalized)
    } catch {
      setError('Некорректная ссылка')
      return
    }
    setBusy(true)
    try {
      await addLessonLink({ subject, lessonKey, date, url: normalized, label: label.trim() })
      setUrl('')
      setLabel('')
      onDone()
    } catch (err) {
      console.error(err)
      setError('Не удалось сохранить ссылку')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="attach-form" onSubmit={submit}>
      <PillInput  className="w-full"
        type="url"
        aria-label="Ссылка на материал"
        placeholder="https://ссылка на материал"
        value={url}
        onChange={setUrl}
        required
      />
      <PillInput  className="w-full"
        type="text"
        aria-label="Название"
        placeholder="Название (необязательно)"
        value={label}
        onChange={setLabel}
      />
      {error && <span className="attach-error">{error}</span>}
      <div className="attach-form-actions">
        <Btn type="submit" disabled={busy} variant="primary" >
          Добавить
        </Btn>
        <Btn onClick={onCancel}>
          Отмена
        </Btn>
      </div>
    </form>
  )
}

/**
 * Ссылки двух видов в одной секции:
 *  - к этому уроку на ЭТУ дату (lessonKey + date совпадают);
 *  - к предмету (общие для всех занятий этого предмета).
 */
export function LessonLinks({ subject, lessonKey, date, lessonLinks = [], subjectLinks = [] }) {
  const { isAdmin } = useGroup()
  const [form, setForm] = useState(null) // null | 'lesson' | 'subject'

  /* Ссылки приходят из двух разных сторов: «к уроку» — уже отобранные по
     lessonKey + date (общий «горячий» стор или точечный запрос для старой
     даты), «к предмету» и общие — один компактный общий стор; здесь
     оставляем только ссылки этого предмета */
  subjectLinks = subjectLinks.filter((l) => !l.lessonKey && l.subject === subject)

  const renderLink = (l) => (
    <span key={l.id} className="file-row">
      <a href={l.url} target="_blank" rel="noreferrer">
        <Link2 size={15} className="row-icon" aria-hidden="true" />
        {l.label || l.url}
      </a>
      {isAdmin && (
        <Btn
          variant="danger"
          size="sm"
          className="row-delete"
          aria-label="Удалить ссылку"
          onClick={() => deleteLessonLink(l)}
          icon={<X />}
        />
      )}
    </span>
  )

  return (
    <>
      <div className="link-group">
        <h3>К этому уроку</h3>
        {lessonLinks.length > 0 && (
          <div className="file-list">{lessonLinks.map(renderLink)}</div>
        )}
        {form === 'lesson' ? (
          <LinkForm
            subject={subject}
            lessonKey={lessonKey}
            date={date}
            onDone={() => setForm(null)}
            onCancel={() => setForm(null)}
          />
        ) : lessonLinks.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true">
              <Link2 size={18} />
            </span>
            <p>Ссылок к уроку пока нет</p>
            <Btn variant="primary"  icon={<Plus />} onClick={() => setForm('lesson')}>
              Добавить ссылку
            </Btn>
          </div>
        ) : (
          <Btn size="sm" icon={<Plus />} onClick={() => setForm('lesson')}>
            Добавить ссылку
          </Btn>
        )}
      </div>

      <div className="link-group">
        <h3>К предмету · для всех занятий</h3>
        {subjectLinks.length > 0 && (
          <div className="file-list">{subjectLinks.map(renderLink)}</div>
        )}
        {form === 'subject' ? (
          <LinkForm
            subject={subject}
            onDone={() => setForm(null)}
            onCancel={() => setForm(null)}
          />
        ) : subjectLinks.length === 0 ? (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true">
              <Link2 size={18} />
            </span>
            <p>Общих ссылок предмета пока нет</p>
            <Btn variant="primary"  icon={<Plus />} onClick={() => setForm('subject')}>
              Добавить ссылку
            </Btn>
          </div>
        ) : (
          <Btn size="sm" icon={<Plus />} onClick={() => setForm('subject')}>
            Добавить ссылку
          </Btn>
        )}
      </div>
    </>
  )
}
