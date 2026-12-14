import { useState } from 'react'
import { Link2, Plus, X } from 'lucide-react'
import { GlassButton, GlassTabs } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassAccordionContent, GlassAccordionItem, GlassAccordionTrigger } from '@/components/liquid-glass/glass-accordion'
import { askConfirm } from './ConfirmDialog.jsx'
import { addLessonLink, deleteLessonLink, addPublicMaterial } from '../firebase/data'
import { useGroup } from '../context/GroupContext'
import { useAuth } from '../context/AuthContext'

/** Нормализация URL: добавляем https://, если схемы нет */
function normalizeUrl(raw) {
  let url = raw.trim()
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  return url
}

export function LinkAddForm({ subject, onDone }) {
  const { user, profile, isLegacyAdmin } = useAuth()
  const { groupId, group } = useGroup()
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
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
    const normalized = normalizeUrl(url)
    if (!URL.canParse(normalized)) {
      setError('Некорректная ссылка')
      return
    }
    setBusy(true)
    try {
      if (visibility === 'public') {
        if (!user) throw new Error('Войдите, чтобы опубликовать ссылку')
        await addPublicMaterial({
          title: label.trim() || normalized,
          type: 'other',
          kind: 'link',
          subjectId: null,
          subjectName: subject || 'Прочее',
          universityName: group?.universityName || null,
          faculty: group?.faculty || null,
          teacher: teacher.trim() || null,
          tags: [],
          url: normalized,
          storagePath: null,
          cardsPath: null,
          testPath: null,
          cardsUrl: null,
          testUrl: null,
          cardsCount: null,
          testCount: null,
          authorId: user.uid,
          authorName: profile?.displayName || user.email,
          sourceGroupId: groupId,
          status: isLegacyAdmin ? 'published' : 'pending',
          searchText: `${label} ${subject} ${teacher}`.slice(0, 20000),
        })
      } else {
        await addLessonLink({ subject, url: normalized, label: label.trim(), teacher: teacher.trim() || null })
      }
      onDone?.()
    } catch (err) {
      console.error(err)
      setError('Не удалось сохранить ссылку')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="attach-form" onSubmit={submit}>
      {groupCaption && <p className="muted" style={{ margin: 0 }}>{groupCaption}</p>}
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="url"
        aria-label="Ссылка на материал"
        placeholder="https://ссылка на материал"
        value={url}
        onValueChange={setUrl}
        required
      />
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="text"
        aria-label="Название"
        placeholder="Название (необязательно)"
        value={label}
        onValueChange={setLabel}
      />
      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
        type="text"
        aria-label="Преподаватель"
        placeholder="Преподаватель (необязательно)"
        value={teacher}
        onValueChange={setTeacher}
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
      {error && <span className="attach-error">{error}</span>}
      <div className="attach-form-actions">
        <GlassButton type="submit" disabled={busy} material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900">
          Добавить
        </GlassButton>
      </div>
    </form>
  )
}

function SubjectSection({ subject, links, formOpen, onFormOpen, onFormClose }) {
  const { isAdmin } = useGroup()

  const remove = async (link) => {
    if (!(await askConfirm(`Удалить ссылку «${link.label || link.url}»?`))) return
    try {
      await deleteLessonLink(link)
    } catch (err) {
      console.error(err)
    }
  }

  const countWord = links.length === 1 ? 'ссылка' : links.length < 5 ? 'ссылки' : 'ссылок'

  return (
    <GlassAccordionItem value={subject}>
      <GlassAccordionTrigger>
        <span className="subject-trigger-text">{subject}</span>
        <span className="subject-meta">{links.length} {countWord}</span>
      </GlassAccordionTrigger>
      <GlassAccordionContent>
        <div className="subject-body">
          {links.length === 0 && !formOpen && (
            <p className="mat-empty">
              Ссылок по предмету пока нет — добавьте первой.
            </p>
          )}
          {links.length > 0 && (
            <div className="mat-list">
              {links.map((l) => (
                <span key={l.id} className="attach-item link">
                  <a href={l.url} target="_blank" rel="noreferrer">
                    <Link2 size={14} className="attach-icon" aria-hidden="true" />
                    {l.label || l.url}
                  </a>
                  {isAdmin && (
                    <GlassButton
                      material="tinted"
                      className="bg-red-600 text-white w-8 !px-0"
                      size="sm"
                      icon={<X />}
                      aria-label="Удалить ссылку"
                      onClick={() => remove(l)}
                    />
                  )}
                </span>
              ))}
            </div>
          )}

          {formOpen ? (
            <div className="subject-form">
              <LinkAddForm subject={subject} onDone={onFormClose} />
              <GlassButton size="sm" onClick={onFormClose}>
                Отмена
              </GlassButton>
            </div>
          ) : (
            <GlassButton size="sm" icon={<Plus />} onClick={onFormOpen}>
              Добавить ссылку
            </GlassButton>
          )}
        </div>
      </GlassAccordionContent>
    </GlassAccordionItem>
  )
}

export default SubjectSection
