import { useMemo, useState } from 'react'
import { Globe, Library, Link2, Map as MapIcon, Plus, Search, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassAccordion, GlassAccordionContent, GlassAccordionItem, GlassAccordionTrigger } from '@/components/liquid-glass/glass-accordion'
import { askConfirm } from '../components/ConfirmDialog.jsx'
import { useSubjectLinks, useScheduleData, addGeneralLink, deleteLessonLink } from '../firebase/data'
import { useGroup } from '../context/GroupContext'
import { useForceRepaint } from '../utils/useForceRepaint'
import { collectSubjects } from '../utils/scheduleModel'
import SubjectSection from '../components/SubjectLinks.jsx'
import floorPlanPdf from '../assets/Планы этажей.pdf'

/* Секция «Общие ссылки»: складина ссылок, которые могут пригодиться.
   Тот же стиль карточки-секции, что у предметов, удаление — только админ */
function GeneralSection({ links }) {
  const { isAdmin } = useGroup()
  const [formOpen, setFormOpen] = useState(false)
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    let normalized = url.trim()
    if (!/^https?:\/\//i.test(normalized)) normalized = `https://${normalized}`
    if (!URL.canParse(normalized)) {
      setError('Некорректная ссылка')
      return
    }
    setBusy(true)
    try {
      await addGeneralLink({ url: normalized, label: label.trim() })
      setUrl('')
      setLabel('')
      setFormOpen(false)
    } catch (err) {
      console.error(err)
      setError(
        err?.code === 'permission-denied'
          ? 'Нет прав на запись — опубликуйте актуальный файл firestore.rules (Firebase Console → Firestore Database → Rules → Publish)'
          : `Не удалось сохранить ссылку${err?.message ? `: ${err.message}` : ''}`,
      )
    } finally {
      setBusy(false)
    }
  }

  const remove = async (link) => {
    if (!(await askConfirm(`Удалить «${link.label || link.url}»?`))) return
    try {
      await deleteLessonLink(link)
    } catch (err) {
      console.error(err)
    }
  }

  const countWord = links.length === 1 ? 'ссылка' : links.length < 5 ? 'ссылки' : 'ссылок'

  return (
    <GlassAccordionItem value="__general">
      <GlassAccordionTrigger>
        <span className="subject-trigger-text">
          <span className="subject-icon" aria-hidden="true">
            <Globe size={16} />
          </span>
          Общие ссылки
        </span>
        <span className="subject-meta">{links.length} {countWord}</span>
      </GlassAccordionTrigger>
      <GlassAccordionContent>
        <div className="subject-body">
          {links.length === 0 && !formOpen && (
            <p className="mat-empty">Пока пусто — добавьте ссылку, которая может пригодиться группе.</p>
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
              <form className="attach-form" onSubmit={submit}>
                <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full"
                  type="url"
                  aria-label="Общая ссылка"
                  placeholder="https://ссылка"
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
                  <GlassButton onClick={() => setFormOpen(false)}>
                    Отмена
                  </GlassButton>
                </div>
              </form>
            </div>
          ) : (
            <GlassButton size="sm" icon={<Plus />} onClick={() => setFormOpen(true)}>
              Добавить общую ссылку
            </GlassButton>
          )}
        </div>
      </GlassAccordionContent>
    </GlassAccordionItem>
  )
}

export default function MaterialsPage() {
  /* Ссылки «к предмету» и общие (lessonKey == null) — один компактный стор;
     ссылки «к уроку» здесь не нужны */
  const links = useSubjectLinks()
  /* Ссылки приходят асинхронно (Firestore) внутри анимируемых секций:
     на iOS Safari форсируем перерисовку после получения данных */
  useForceRepaint(links)
  const { template } = useScheduleData()
  const [query, setQuery] = useState('')
  const [openValues, setOpenValues] = useState([])
  const [formSubject, setFormSubject] = useState(null)

  const subjectLinks = useMemo(() => {
    const map = new Map()
    for (const l of links) {
      // На странице материалов — только общие ссылки предмета.
      // Ссылки «к уроку» (с lessonKey) живут на странице конкретного урока,
      // ссылки без subject — в отдельной секции «Общие ссылки»
      if (l.lessonKey || !l.subject) continue
      const s = (l.subject || '').trim()
      if (!s) continue
      if (!map.has(s)) map.set(s, [])
      map.get(s).push(l)
    }
    return map
  }, [links])

  /* Общие ссылки «могут пригодиться»: без предмета и урока */
  const generalLinks = useMemo(
    () => links.filter((l) => !l.lessonKey && !l.subject),
    [links],
  )

  /* Предметы: объединение расписания и предметов из самих ссылок */
  const subjects = useMemo(() => {
    const union = new Set([...collectSubjects(template), ...subjectLinks.keys()])
    return [...union].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [template, subjectLinks])

  const q = query.trim().toLowerCase()

  /* Поиск по общим ссылкам: совпадение в названии или URL */
  const visibleGeneral = useMemo(() => {
    if (!q) return generalLinks
    return generalLinks.filter(
      (l) => (l.label || '').toLowerCase().includes(q)
        || (l.url || '').toLowerCase().includes(q),
    )
  }, [generalLinks, q])

  /* Общая секция скрывается, только если поиск ничего по ней не нашёл */
  const showGeneral = Boolean(generalLinks.length) || !q
  const visibleSubjects = useMemo(() => {
    if (!q) return subjects
    return subjects.filter((s) => {
      if (s.toLowerCase().includes(q)) return true
      return (subjectLinks.get(s) ?? []).some(
        (l) => (l.label || '').toLowerCase().includes(q)
          || (l.url || '').toLowerCase().includes(q),
      )
    })
  }, [subjects, subjectLinks, q])

  const matchedLinks = (subject) => {
    const all = subjectLinks.get(subject) ?? []
    if (!q) return all
    // Совпал сам предмет — показываем все его ссылки, иначе только совпавшие
    if (subject.toLowerCase().includes(q)) return all
    return all.filter(
      (l) => (l.label || '').toLowerCase().includes(q)
        || (l.url || '').toLowerCase().includes(q),
    )
  }

  return (
    <div className="wrap page-materials">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true">
          <Library />
        </span>
        <div className="page-head-text">
          <h1>Материалы</h1>
          <p>Ссылки по предметам</p>
        </div>
      </header>

      <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }}
        start={<Search />}
        aria-label="Поиск по названиям ссылок"
        placeholder="Поиск по названиям ссылок…"
        value={query}
        onValueChange={setQuery}
        clearable
        className="w-full"
      />

      {visibleSubjects.length === 0 && !showGeneral ? (
        <p className="mat-empty-page">
          {q ? 'Ничего не найдено — попробуйте другой запрос.' : 'Предметов пока нет.'}
        </p>
      ) : (
        <GlassAccordion
          variant="tiles"
          multiple
          optics={{ borderAlpha: 0, outlineAlpha: 0 }}
          aria-label="Материалы по предметам"
          className="subject-list"
          value={q ? [...(showGeneral ? ['__general'] : []), ...visibleSubjects] : openValues}
          onValueChange={setOpenValues}
        >
          {showGeneral && (
            <GeneralSection links={visibleGeneral} />
          )}
          {visibleSubjects.map((subject) => (
            <SubjectSection
              key={subject}
              subject={subject}
              links={matchedLinks(subject)}
              formOpen={formSubject === subject}
              onFormOpen={() => setFormSubject(subject)}
              onFormClose={() => setFormSubject(null)}
            />
          ))}
        </GlassAccordion>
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
