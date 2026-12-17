import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox'
import { makeLesson } from '../utils/scheduleModel'
import subjectsData from '../data/subjects.json'
import { Btn, PillInput, PillSelect } from '@/components/ui/controls'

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
              <Btn size="sm" icon={<ArrowUp />} aria-label="Выше" onClick={() => move(i, -1)} />
              <Btn size="sm" icon={<ArrowDown />} aria-label="Ниже" onClick={() => move(i, 1)} />
              <Btn variant="danger"  size="sm" icon={<X />} aria-label="Удалить пару" onClick={() => remove(i)} />
            </span>
          </legend>

          <div className="lesson-edit-grid">
            <label className="field">
              <span>Начало</span>
              <PillInput  className="w-full" type="time" aria-label={`Начало пары ${i + 1}`} value={lesson.start ?? ''} onChange={(v) => update(i, 'start', v)} />
            </label>
            <label className="field">
              <span>Конец</span>
              <PillInput  className="w-full" type="time" aria-label={`Конец пары ${i + 1}`} value={lesson.end ?? ''} onChange={(v) => update(i, 'end', v)} />
            </label>
            <label className="field">
              <span>Подпись</span>
              <PillInput  className="w-full" type="text" aria-label={`Подпись пары ${i + 1}`} value={lesson.pair ?? ''} placeholder="3 пара" onChange={(v) => update(i, 'pair', v)} />
            </label>
            <label className="field field-checkbox">
              <span>Окно</span>
              <Checkbox label="" color="#1e8a6b" aria-label={`Окно у пары ${i + 1}`} checked={Boolean(lesson.empty)} onChange={(c) => toggleEmpty(i, c)} />
            </label>
            {!lesson.empty && (
              <>
                <div className="field">
                  <PillSelect
                    label="Вид"
                    className="w-full"
                    value={lesson.kind ?? 'other'}
                    onChange={(v) => update(i, 'kind', v ?? 'other')}
                    options={KIND_OPTIONS.map((k) => ({ value: k.value, label: k.label }))}
                  />
                </div>
                <label className="field">
                  <span>Тип</span>
                  <PillInput  className="w-full" type="text" aria-label={`Тип пары ${i + 1}`} value={lesson.type ?? ''} placeholder="Лекция / Семинар" onChange={(v) => update(i, 'type', v)} />
                </label>
                <label className="field field-wide">
                  <span>Предмет</span>
                  <PillInput  className="w-full" type="text" list="subject-suggestions" aria-label={`Предмет пары ${i + 1}`} value={lesson.subject ?? ''} onChange={(v) => update(i, 'subject', v)} />
                </label>
                <label className="field field-wide">
                  <span>Преподаватель</span>
                  <PillInput  className="w-full" type="text" aria-label={`Преподаватель пары ${i + 1}`} value={lesson.teacher ?? ''} onChange={(v) => update(i, 'teacher', v)} />
                </label>
                <label className="field">
                  <span>Кабинет</span>
                  <PillInput  className="w-full" type="text" aria-label={`Кабинет пары ${i + 1}`} value={lesson.room ?? ''} onChange={(v) => update(i, 'room', v)} />
                </label>
                <label className="field">
                  <span>Заметка</span>
                  <PillInput  className="w-full" type="text" aria-label={`Заметка пары ${i + 1}`} value={lesson.note ?? ''} onChange={(v) => update(i, 'note', v)} />
                </label>
              </>
            )}
            {lesson.empty && (
              <label className="field field-wide">
                <span>Текст окна</span>
                <PillInput  className="w-full" type="text" aria-label={`Текст окна пары ${i + 1}`} value={lesson.empty ?? ''} onChange={(v) => update(i, 'empty', v)} />
              </label>
            )}
          </div>
        </fieldset>
      ))}

      <div className="day-editor-actions">
        <Btn icon={<Plus />} onClick={add}>Добавить пару</Btn>
        <Btn variant="primary"  disabled={saving} onClick={() => onSave(lessons)}>
          Сохранить
        </Btn>
      </div>
    </div>
  )
}

export default DayEditor
