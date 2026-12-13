import { useState } from 'react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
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
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="text"
        aria-label="Название конспекта"
        placeholder="Название (например: конспект лекции №1)"
        value={title}
        onValueChange={setTitle}
      />
      <input
        type="file"
        className="attach-file"
        aria-label="Файл конспекта"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="url"
        aria-label="Ссылка на материал"
        placeholder="…или ссылка на материал"
        value={link}
        onValueChange={setLink}
      />
      {error && <span className="attach-error">{error}</span>}
      <div className="attach-form-actions">
        <GlassButton type="submit" disabled={busy} material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
          Добавить
        </GlassButton>
        <GlassButton onClick={onCancel}>
          Отмена
        </GlassButton>
      </div>
    </form>
  )
}

export default NotesAddForm
