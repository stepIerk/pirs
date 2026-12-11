import { useState } from 'react'
import { addNote } from '../firebase/data'
import { uploadNoteFile, MAX_NOTE_SIZE } from '../firebase/yandexStorage'
import { useAuth } from '../context/AuthContext'
import { useGroup } from '../context/GroupContext'

/**
 * Форма добавления конспекта — доступна участникам группы с входом.
 * Конспект привязывается к конкретному уроку (lessonKey + дата).
 * Файл уходит в Yandex Object Storage через pre-signed URL префикса группы,
 * ссылка сохраняется в Firestore как есть.
 */
function NotesAddForm({ subject, lessonKey, date, onDone, onCancel }) {
  const { user } = useAuth()
  const { groupId } = useGroup()
  const [title, setTitle] = useState('')
  const [file, setFile] = useState(null)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (!file && !link.trim()) { setError('Выберите файл или укажите ссылку'); return }
    if (file && file.size > MAX_NOTE_SIZE) {
      setError(`Файл больше ${Math.round(MAX_NOTE_SIZE / 1024 / 1024)} МБ`)
      return
    }
    setBusy(true)
    try {
      if (file) {
        if (!user) throw new Error('Войдите, чтобы загрузить файл')
        const idToken = await user.getIdToken()
        const { key, publicUrl } = await uploadNoteFile(file, { groupId, idToken })
        await addNote({ lessonKey, date, subject, title: title || file.name, url: publicUrl, storagePath: key, authorEmail: user.email, groupId })
      } else {
        await addNote({ lessonKey, date, subject, title: title || 'Материал', url: link.trim(), authorEmail: user?.email, groupId })
      }
      onDone()
    } catch (err) {
      console.error(err)
      setError(err.message || 'Не удалось сохранить конспект')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="attach-form" onSubmit={submit}>
      <input
        type="text"
        placeholder="Название (например: конспект лекции №1)"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      <input
        type="url"
        placeholder="…или ссылка на материал"
        value={link}
        onChange={(e) => setLink(e.target.value)}
      />
      {error && <span className="attach-error">{error}</span>}
      <div className="attach-form-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? 'Загружаю…' : 'Добавить'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>
          Отмена
        </button>
      </div>
    </form>
  )
}

export default NotesAddForm
