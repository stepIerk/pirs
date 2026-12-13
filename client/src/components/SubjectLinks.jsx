import { useState } from 'react'
import { Link2, Plus, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassAccordionContent, GlassAccordionItem, GlassAccordionTrigger } from '@/components/liquid-glass/glass-accordion'
import { askConfirm } from './ConfirmDialog.jsx'
import { addLessonLink, deleteLessonLink } from '../firebase/data'
import { useGroup } from '../context/GroupContext'

/** Нормализация URL: добавляем https://, если схемы нет */
function normalizeUrl(raw) {
  let url = raw.trim()
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`
  return url
}

export function LinkAddForm({ subject, onDone }) {
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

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
      await addLessonLink({ subject, url: normalized, label: label.trim() })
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
