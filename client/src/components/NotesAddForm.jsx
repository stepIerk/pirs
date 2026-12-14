import { useState } from 'react'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { addNote, addSubjectFile, addPublicMaterial } from '../firebase/data'
import { uploadNoteFile, uploadPublicFile, MAX_NOTE_SIZE } from '../firebase/yandexStorage'
import { parseCards } from './library/cards.js'
import { parseTests } from './library/tests.js'
import { useAuth } from '../context/AuthContext'
import { useGroup } from '../context/GroupContext'

/**
 * Форма добавления материала (файл или ссылка).
 * Режимы:
 * - с lessonKey+date — конспект к конкретному уроку (страница урока);
 * - без них — файл в папку-предмет (страница предмета в материалах).
 * Видимость: «Только группе» (префикс группы в Yandex) или «Публично»
 * (публичная библиотека: файл в public-префикс + документ publicMaterials,
 * статус pending, если публикует не админ приложения).
 * Вуз/факультет/группа подставляются автоматически из метаданных группы.
 */
function NotesAddForm({ subject, lessonKey = null, date = null, onDone, onCancel }) {
  const { user, profile, isLegacyAdmin } = useAuth()
  const { groupId, group } = useGroup()
  const [title, setTitle] = useState('')
  const [file, setFile] = useState(null)
  const [link, setLink] = useState('')
  const [teacher, setTeacher] = useState('')
  const [visibility, setVisibility] = useState('group')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const groupCaption = group
    ? [group.universityName, group.faculty, group.groupName].filter(Boolean).join(' · ')
    : ''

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
      const idToken = user ? await user.getIdToken() : null
      const finalTitle = title || file?.name || 'Материал'
      const meta = {
        teacher: teacher.trim() || null,
        universityName: group?.universityName || null,
        faculty: group?.faculty || null,
      }

      if (visibility === 'public') {
        if (!user) throw new Error('Войдите, чтобы опубликовать материал')
        let url = link.trim()
        let storagePath = null
        let kind = 'link'
        let searchText = null
        let cardsCount = null
        let testCount = null
        if (file) {
          if (!idToken) throw new Error('Требуется вход')
          const uploaded = await uploadPublicFile(file, { idToken })
          storagePath = uploaded.key
          url = uploaded.publicUrl
          const ext = (file.name.split('.').pop() ?? '').toLowerCase()
          kind = ext === 'pdf'
            ? 'pdf'
            : /\.cards\./i.test(file.name)
              ? 'cards'
              : /\.test\./i.test(file.name)
                ? 'test'
                : 'md'
          if (kind !== 'pdf' && file.size <= 2 * 1024 * 1024) {
            try {
              const text = await file.text()
              searchText = text.replace(/[#>*_`~[\]()!|]/g, ' ').replace(/\s+/g, ' ').slice(0, 20000)
              if (kind === 'cards') cardsCount = parseCards(text).length
              if (kind === 'test') testCount = parseTests(text).length
            } catch { /* поиск по тексту — не критично */ }
          }
        } else {
          searchText = `${finalTitle} ${subject} ${teacher}`.slice(0, 20000)
        }
        await addPublicMaterial({
          title: finalTitle,
          type: 'other',
          kind,
          subjectId: null,
          subjectName: subject || 'Прочее',
          ...meta,
          tags: [],
          url: url || null,
          storagePath,
          cardsPath: null,
          testPath: null,
          cardsUrl: null,
          testUrl: null,
          cardsCount,
          testCount,
          authorId: user.uid,
          authorName: profile?.displayName || user.email,
          sourceGroupId: groupId,
          status: isLegacyAdmin ? 'published' : 'pending',
          searchText,
        })
      } else if (lessonKey) {
        if (file) {
          if (!user) throw new Error('Войдите, чтобы загрузить файл')
          if (!idToken) throw new Error('Требуется вход')
          const { key, publicUrl } = await uploadNoteFile(file, { groupId, idToken })
          await addNote({ lessonKey, date, subject, title: title || file.name, url: publicUrl, storagePath: key, authorEmail: user.email, groupId, ...meta, sizeBytes: file.size })
        } else {
          await addNote({ lessonKey, date, subject, title: finalTitle, url: link.trim(), authorEmail: user?.email, groupId, ...meta, sizeBytes: null })
        }
      } else {
        if (file) {
          if (!user) throw new Error('Войдите, чтобы загрузить файл')
          if (!idToken) throw new Error('Требуется вход')
          const { key, publicUrl } = await uploadNoteFile(file, { groupId, idToken })
          await addSubjectFile({ subject, title: title || file.name, url: publicUrl, storagePath: key, sizeBytes: file.size, ...meta, authorEmail: user.email, groupId })
        } else {
          await addSubjectFile({ subject, title: finalTitle, url: link.trim(), storagePath: null, sizeBytes: null, ...meta, authorEmail: user?.email, groupId })
        }
      }
      onDone()
    } catch (err) {
      console.error(err)
      setError(err.message || 'Не удалось сохранить материал')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="attach-form" onSubmit={submit}>
      {groupCaption && <p className="muted" style={{ margin: 0 }}>{groupCaption}</p>}
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="text"
        aria-label="Название материала"
        placeholder="Название (например: конспект лекции №1)"
        value={title}
        onValueChange={setTitle}
      />
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="text"
        aria-label="Преподаватель"
        placeholder="Преподаватель (необязательно)"
        value={teacher}
        onValueChange={setTeacher}
      />
      <input
        type="file"
        className="attach-file"
        aria-label="Файл материала"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="url"
        aria-label="Ссылка на материал"
        placeholder="…или ссылка на материал"
        value={link}
        onValueChange={setLink}
      />
      <GlassTabs
        aria-label="Видимость материала"
        size="sm"
        value={visibility}
        onValueChange={setVisibility}
        options={[
          { value: 'group', label: 'Только группе' },
          { value: 'public', label: 'Публично' },
        ]}
      />
      {visibility === 'public' && (
        <p className="muted" style={{ margin: 0 }}>Публичный материал попадёт в библиотеку после проверки{isLegacyAdmin ? '' : ' (статус: на проверке)'}</p>
      )}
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
