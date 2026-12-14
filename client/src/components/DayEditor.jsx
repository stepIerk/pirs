import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { makeLesson } from '../utils/scheduleModel'
import subjectsData from '../data/subjects.json'

const KIND_OPTIONS = [
  { value: 'lecture', label: 'Лекция' },
  { value: 'practice', label: 'Семинар' },
  { value: 'consult', label: 'Консультация' },
  { value: 'other', label: 'Другое' },
]

/**
 * Редактор списка пар одного дня (используется и для шаблона недели,
 * и для оверрайда конкретной даты). Локальное состояние + сохранение по кнопке.
 */
function DayEditor({ initial, onSave, saving }) {
  const [lessons, setLessons] = useState(initial)

  const update = (index, field, value) => {
    setLessons((prev) => prev.map((l, i) => (i === index ? { ...l, [field]: value } : l)))
  }

  const toggleEmpty = (index, checked) => {
    setLessons((prev) =>
      prev.map((l, i) => {
        if (i !== index) return l
        if (checked) return { ...l, empty: 'Окно', subject: '', teacher: '', room: '', note: '' }
        const rest = { ...l }
        delete rest.empty
        return rest
      }),
    )
  }

  const move = (index, dir) => {
    setLessons((prev) => {
      const next = [...prev]
      const target = index + dir
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const remove = (index) => setLessons((prev) => prev.filter((_, i) => i !== index))

  const add = () => setLessons((prev) => [...prev, makeLesson(prev.length)])

  return (
    <div className="day-editor">
      {/* Подсказки предметов: своё название писать можно, datalist лишь предлагает основные */}
      <datalist id="subject-suggestions">
        {(subjectsData.subjects ?? []).map((name) => <option key={name} value={name} />)}
      </datalist>
      {lessons.map((lesson, i) => (
        <fieldset className="lesson-edit" key={`lesson-${i}`}>
          <legend>
            Пара {i + 1}
            <span className="lesson-edit-tools">
              <GlassButton size="sm" icon={<ArrowUp />} aria-label="Выше" onClick={() => move(i, -1)} />
              <GlassButton size="sm" icon={<ArrowDown />} aria-label="Ниже" onClick={() => move(i, 1)} />
              <GlassButton material="tinted" className="bg-red-600 text-white" size="sm" icon={<X />} aria-label="Удалить пару" onClick={() => remove(i)} />
            </span>
          </legend>

          <div className="lesson-edit-grid">
            <label className="field">
              <span>Начало</span>
              <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="time" aria-label={`Начало пары ${i + 1}`} value={lesson.start ?? ''} onValueChange={(v) => update(i, 'start', v)} />
            </label>
            <label className="field">
              <span>Конец</span>
              <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="time" aria-label={`Конец пары ${i + 1}`} value={lesson.end ?? ''} onValueChange={(v) => update(i, 'end', v)} />
            </label>
            <label className="field">
              <span>Подпись</span>
              <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" aria-label={`Подпись пары ${i + 1}`} value={lesson.pair ?? ''} placeholder="3 пара" onValueChange={(v) => update(i, 'pair', v)} />
            </label>
            <label className="field field-checkbox">
              <span>Окно</span>
              <Checkbox label="" color="#1e8a6b" aria-label={`Окно у пары ${i + 1}`} checked={Boolean(lesson.empty)} onChange={(c) => toggleEmpty(i, c)} />
            </label>
            {!lesson.empty && (
              <>
                <div className="field">
                  <GlassSelect
                    label="Вид"
                    className="w-full"
                    value={lesson.kind ?? 'other'}
                    onValueChange={(v) => update(i, 'kind', v ?? 'other')}
                    options={KIND_OPTIONS.map((k) => ({ value: k.value, label: k.label }))}
                  />
                </div>
                <label className="field">
                  <span>Тип</span>
                  <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" aria-label={`Тип пары ${i + 1}`} value={lesson.type ?? ''} placeholder="Лекция / Семинар" onValueChange={(v) => update(i, 'type', v)} />
                </label>
                <label className="field field-wide">
                  <span>Предмет</span>
                  <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" list="subject-suggestions" aria-label={`Предмет пары ${i + 1}`} value={lesson.subject ?? ''} onValueChange={(v) => update(i, 'subject', v)} />
                </label>
                <label className="field field-wide">
                  <span>Преподаватель</span>
                  <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" aria-label={`Преподаватель пары ${i + 1}`} value={lesson.teacher ?? ''} onValueChange={(v) => update(i, 'teacher', v)} />
                </label>
                <label className="field">
                  <span>Кабинет</span>
                  <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" aria-label={`Кабинет пары ${i + 1}`} value={lesson.room ?? ''} onValueChange={(v) => update(i, 'room', v)} />
                </label>
                <label className="field">
                  <span>Заметка</span>
                  <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" aria-label={`Заметка пары ${i + 1}`} value={lesson.note ?? ''} onValueChange={(v) => update(i, 'note', v)} />
                </label>
              </>
            )}
            {lesson.empty && (
              <label className="field field-wide">
                <span>Текст окна</span>
                <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" type="text" aria-label={`Текст окна пары ${i + 1}`} value={lesson.empty ?? ''} onValueChange={(v) => update(i, 'empty', v)} />
              </label>
            )}
          </div>
        </fieldset>
      ))}

      <div className="day-editor-actions">
        <GlassButton icon={<Plus />} onClick={add}>Добавить пару</GlassButton>
        <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" disabled={saving} onClick={() => onSave(lessons)}>
          Сохранить
        </GlassButton>
      </div>
    </div>
  )
}

export default DayEditor
