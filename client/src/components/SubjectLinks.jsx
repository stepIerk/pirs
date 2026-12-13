import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Link2, Plus, X } from 'lucide-react'
import { Button, Input } from 'glisse'
import { addLessonLink, deleteLessonLink } from '../firebase/data'
import { useGroup } from '../context/GroupContext'
import { listVariants, itemVariants } from '../utils/anim'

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
      <Input
        type="url"
        aria-label="Ссылка на материал"
        placeholder="https://ссылка на материал"
        value={url}
        onValueChange={setUrl}
        required
      />
      <Input
        type="text"
        aria-label="Название"
        placeholder="Название (необязательно)"
        value={label}
        onValueChange={setLabel}
      />
      {error && <span className="attach-error">{error}</span>}
      <div className="attach-form-actions">
        <Button type="submit" variant="filled" loading={busy}>
          Добавить
        </Button>
      </div>
    </form>
  )
}

function SubjectSection({ subject, links, open, onToggle, formOpen, onFormOpen, onFormClose }) {
  const { isAdmin } = useGroup()

  const remove = async (link) => {
    if (!window.confirm(`Удалить ссылку «${link.label || link.url}»?`)) return
    try {
      await deleteLessonLink(link)
    } catch (err) {
      console.error(err)
    }
  }

  const countWord = links.length === 1 ? 'ссылка' : links.length < 5 ? 'ссылки' : 'ссылок'

  return (
    <motion.section className="subject-card" variants={itemVariants}>
      <button
        type="button"
        className="subject-head"
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className="subject-name">{subject}</span>
        <span className="subject-meta">{links.length} {countWord}</span>
        <span className={`subject-chevron${open ? ' open' : ''}`} aria-hidden="true">›</span>
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key="subject-body"
            className="subject-body-anim"
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
          >
            <div className="subject-body">
              {links.length === 0 && !formOpen && (
                <p className="mat-empty">
                  Ссылок по предмету пока нет — добавьте первой.
                </p>
              )}
              {links.length > 0 && (
                <motion.div
                  className="mat-list"
                  variants={listVariants}
                  initial="hidden"
                  animate="show"
                >
                  {links.map((l) => (
                    <motion.span
                      key={l.id}
                      className="attach-item link"
                      variants={itemVariants}
                    >
                      <a href={l.url} target="_blank" rel="noreferrer">
                        <Link2 size={14} className="attach-icon" aria-hidden="true" />
                        {l.label || l.url}
                      </a>
                      {isAdmin && (
                        <Button
                          destructive
                          size="sm"
                          icon={<X />}
                          aria-label="Удалить ссылку"
                          onClick={() => remove(l)}
                        />
                      )}
                    </motion.span>
                  ))}
                </motion.div>
              )}

          {formOpen ? (
            <div className="subject-form">
              <LinkAddForm subject={subject} onDone={onFormClose} />
              <Button size="sm" onClick={onFormClose}>
                Отмена
              </Button>
            </div>
          ) : (
            <Button size="sm" icon={<Plus />} onClick={onFormOpen}>
              Добавить ссылку
            </Button>
          )}
          </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  )
}

export default SubjectSection
