import { useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Button, Checkbox, Input, Select } from 'glisse'
import { makeLesson } from '../utils/scheduleModel'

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
      {lessons.map((lesson, i) => (
        <fieldset className="lesson-edit" key={`lesson-${i}`}>
          <legend>
            Пара {i + 1}
            <span className="lesson-edit-tools">
              <Button size="sm" icon={<ArrowUp />} aria-label="Выше" onClick={() => move(i, -1)} />
              <Button size="sm" icon={<ArrowDown />} aria-label="Ниже" onClick={() => move(i, 1)} />
              <Button destructive size="sm" icon={<X />} aria-label="Удалить пару" onClick={() => remove(i)} />
            </span>
          </legend>

          <div className="lesson-edit-grid">
            <label className="field">
              <span>Начало</span>
              <Input type="time" aria-label={`Начало пары ${i + 1}`} value={lesson.start ?? ''} onValueChange={(v) => update(i, 'start', v)} />
            </label>
            <label className="field">
              <span>Конец</span>
              <Input type="time" aria-label={`Конец пары ${i + 1}`} value={lesson.end ?? ''} onValueChange={(v) => update(i, 'end', v)} />
            </label>
            <label className="field">
              <span>Подпись</span>
              <Input type="text" aria-label={`Подпись пары ${i + 1}`} value={lesson.pair ?? ''} placeholder="3 пара" onValueChange={(v) => update(i, 'pair', v)} />
            </label>
            <label className="field field-checkbox">
              <span>Окно</span>
              <Checkbox aria-label={`Окно у пары ${i + 1}`} checked={Boolean(lesson.empty)} onCheckedChange={(c) => toggleEmpty(i, c)} />
            </label>
            {!lesson.empty && (
              <>
                <label className="field">
                  <span>Вид</span>
                  <Select
                    aria-label={`Вид пары ${i + 1}`}
                    value={lesson.kind ?? 'other'}
                    onValueChange={(v) => update(i, 'kind', v)}
                    items={KIND_OPTIONS.map((k) => ({ value: k.value, label: k.label }))}
                  />
                </label>
                <label className="field">
                  <span>Тип</span>
                  <Input type="text" aria-label={`Тип пары ${i + 1}`} value={lesson.type ?? ''} placeholder="Лекция / Семинар" onValueChange={(v) => update(i, 'type', v)} />
                </label>
                <label className="field field-wide">
                  <span>Предмет</span>
                  <Input type="text" aria-label={`Предмет пары ${i + 1}`} value={lesson.subject ?? ''} onValueChange={(v) => update(i, 'subject', v)} />
                </label>
                <label className="field field-wide">
                  <span>Преподаватель</span>
                  <Input type="text" aria-label={`Преподаватель пары ${i + 1}`} value={lesson.teacher ?? ''} onValueChange={(v) => update(i, 'teacher', v)} />
                </label>
                <label className="field">
                  <span>Кабинет</span>
                  <Input type="text" aria-label={`Кабинет пары ${i + 1}`} value={lesson.room ?? ''} onValueChange={(v) => update(i, 'room', v)} />
                </label>
                <label className="field">
                  <span>Заметка</span>
                  <Input type="text" aria-label={`Заметка пары ${i + 1}`} value={lesson.note ?? ''} onValueChange={(v) => update(i, 'note', v)} />
                </label>
              </>
            )}
            {lesson.empty && (
              <label className="field field-wide">
                <span>Текст окна</span>
                <Input type="text" aria-label={`Текст окна пары ${i + 1}`} value={lesson.empty ?? ''} onValueChange={(v) => update(i, 'empty', v)} />
              </label>
            )}
          </div>
        </fieldset>
      ))}

      <div className="day-editor-actions">
        <Button icon={<Plus />} onClick={add}>Добавить пару</Button>
        <Button variant="filled" loading={saving} onClick={() => onSave(lessons)}>
          Сохранить
        </Button>
      </div>
    </div>
  )
}

export default DayEditor
