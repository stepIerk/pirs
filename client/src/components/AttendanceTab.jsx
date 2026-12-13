import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { useAuth } from '../context/AuthContext'
import {
  ATTENDANCE_HISTORY_PAGE, EMPTY_ATTENDANCE_DAY,
  useAttendanceWeek, useAttendanceHistory, saveAttendance, tsToDate, useRoster,
} from '../firebase/data'
import { useForceRepaint } from '../utils/useForceRepaint'
import {
  formatRuDate, todayISO, weekdayKeyOf, WEEKDAY_TITLES, DAY_LABELS,
  toISODate, fromISODate, addDays, startOfWeek,
} from '../utils/dates'


/* Статусы: null = ещё не отмечен (никаких дефолтных «присутствует») */
const STATUSES = [
  { id: 'present', emoji: '✅', title: 'Присутствует' },
  { id: 'absent', emoji: '❌', title: 'Отсутствует' },
  { id: 'sick', emoji: '🤒', title: 'Болеет' },
]

const plural = (n, one, few, many) => {
  const m10 = n % 10
  const m100 = n % 100
  if (m10 === 1 && m100 !== 11) return one
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few
  return many
}

/* Чипы дней одной недели вокруг выбранной даты */
function WeekChips({ weekStart, selectedDate, markedDates, onPick }) {
  return (
    <div className="attendance-week">
      <GlassButton
        size="lg"
        icon={<ChevronLeft />}
        aria-label="Предыдущая неделя"
        style={{ flex: 'none' }}
        onClick={() => onPick(toISODate(addDays(weekStart, -7)))}
      />
      {Array.from({ length: 7 }, (_, i) => {
        const iso = toISODate(addDays(weekStart, i))
        const marked = markedDates.has(iso)
        return (
          <button
            key={iso}
            type="button"
            className={`attendance-day-chip${iso === selectedDate ? ' active' : ''}${marked ? ' marked' : ''}`}
            aria-label={`${WEEKDAY_TITLES[weekdayKeyOf(iso)]}, ${formatRuDate(iso)}${marked ? ' · отмечено' : ''}`}
            aria-pressed={iso === selectedDate}
            onClick={() => onPick(iso)}
          >
            <span className="chip-label">{DAY_LABELS[weekdayKeyOf(iso)]}</span>
            <span className="chip-num">{fromISODate(iso).getDate()}</span>
            <span className="chip-dot" aria-hidden="true" />
          </button>
        )
      })}
      <GlassButton
        size="lg"
        icon={<ChevronRight />}
        aria-label="Следующая неделя"
        style={{ flex: 'none' }}
        onClick={() => onPick(toISODate(addDays(weekStart, 7)))}
      />
    </div>
  )
}

/**
 * Вкладка «Посещаемость»: присутствует / отсутствует / болеет.
 * Никаких дефолтных статусов: пока студента не отметили — статуса нет.
 * Отметки хранятся per-date в attendance/{date}, историю можно открыть позже.
 */
function AttendanceTab() {
  const { user } = useAuth()
  const roster = useRoster()
  const STUDENTS = roster.map((r) => r.fullName)
  const [date, setDate] = useState(todayISO())
  /* Отметки читаются целой неделей (≤7 док. за запрос): переключение дня
     внутри недели не создаёт новых чтений, а точки «отмечено» на чипах
     берутся из тех же данных */
  const week = useAttendanceWeek(date)
  const { recordsByName: saved, updatedAt, updatedBy, exists } = week[date] ?? EMPTY_ATTENDANCE_DAY
  /* История — «страница» последних отмеченных дат; более ранние
     подгружаются по кнопке (каждая страница = один запрос на 20 док.) */
  const [historyLimit, setHistoryLimit] = useState(ATTENDANCE_HISTORY_PAGE)
  const history = useAttendanceHistory(historyLimit)
  /* Отметки и история приходят асинхронно (Firestore) внутри анимированной
     вкладки — на iOS форсируем перерисовку после их получения */
  useForceRepaint(history)
  useForceRepaint(week)
  // Локальные правки поверх сохранённого: { имя: статус }
  const [edits, setEdits] = useState({})
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  /* Эффективные отметки: сохранённое в базе → локальные правки.
     Отсутствие в map = «не отмечен» */
  const records = useMemo(() => ({ ...saved, ...edits }), [saved, edits])
  const dirty = Object.keys(edits).length > 0

  const markedDates = useMemo(() => new Set(Object.keys(week)), [week])
  const weekStart = useMemo(() => startOfWeek(fromISODate(date)), [date])

  const counts = useMemo(() => {
    const c = { present: 0, absent: 0, sick: 0, marked: 0 }
    for (const name of STUDENTS) {
      const st = records[name]
      if (st && c[st] !== undefined) {
        c[st] += 1
        c.marked += 1
      }
    }
    return c
  }, [records, STUDENTS])

  const pickDate = (iso) => {
    setDate(iso)
    setEdits({})
    setError('')
  }

  const setStatus = (name, status) => {
    setEdits((prev) => {
      /* Повторное нажатие на активную кнопку снимает отметку */
      if (prev[name] === status) {
        const rest = { ...prev }
        delete rest[name]
        return rest
      }
      return { ...prev, [name]: status }
    })
  }

  /* Явная отметка всех одним статусом; повторное нажатие снимает отметки */
  const markAll = (status) => {
    setEdits((prev) => {
      const everyone = STUDENTS.every((n) => records[n] === status)
      if (everyone) return {}
      const marked = Object.fromEntries(STUDENTS.map((n) => [n, status]))
      return { ...prev, ...marked }
    })
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      /* Сохраняем только отмеченных: список статусов на эту дату */
      const chosen = STUDENTS
        .map((name) => ({ name, status: records[name] }))
        .filter((r) => r.status)
      await saveAttendance(date, chosen, user?.email)
      setEdits({})
    } catch (err) {
      console.error(err)
      setError(err.message || 'Не удалось сохранить. Проверьте, что правила Firestore опубликованы.')
    } finally {
      setSaving(false)
    }
  }

  const updated = updatedAt ? tsToDate(updatedAt) : null
  const notMarked = STUDENTS.length - counts.marked

  return (
    <div>
      <div className="admin-card">
        <h2>Отметить · {formatRuDate(date)}</h2>
        <p className="muted">
          {WEEKDAY_TITLES[weekdayKeyOf(date)]}
          {exists ? ' · отмечено ранее' : ' · ещё не отмечалось'}
          {updated ? ` · ${updated.toLocaleString('ru-RU')}${updatedBy ? ` · ${updatedBy}` : ''}` : ''}
        </p>

        <WeekChips
          weekStart={weekStart}
          selectedDate={date}
          markedDates={markedDates}
          onPick={pickDate}
        />

        <div className="attendance-summary">
          <span className="attendance-chip present">✅ {counts.present}</span>
          <span className="attendance-chip absent">❌ {counts.absent}</span>
          <span className="attendance-chip sick">🤒 {counts.sick}</span>
          {notMarked > 0 && (
            <span className="attendance-chip unmarked">нет статуса: {notMarked}</span>
          )}
        </div>

        <ul
          className="attendance-list"
          key={date}
        >
          {STUDENTS.map((name) => {
            const st = records[name] ?? null
            return (
              <li
                className="attendance-item"
                key={name}
              >
                <span className="attendance-name">{name}</span>
                <span className="attendance-status" role="group" aria-label={`Статус: ${name}`}>
                  {STATUSES.map((s) => {
                    const active = st === s.id
                    return (
                      <GlassButton
                        key={s.id}
                        size="lg"
                        style={{ flex: 1, fontSize: 19 }}
                        material={active ? 'tinted' : 'clear'}
                        className={active
                          ? (s.id === 'absent'
                            ? 'bg-red-600 text-white'
                            : s.id === 'sick'
                              ? 'bg-amber-500 text-white'
                              : 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900')
                          : undefined}
                        aria-label={s.title}
                        aria-pressed={active}
                        onClick={() => setStatus(name, s.id)}
                      >
                        {s.emoji}
                      </GlassButton>
                    )
                  })}
                </span>
              </li>
            )
          })}
          {!STUDENTS.length && (
            <li className="muted">
              Список пуст — добавьте студентов во вкладке «Группа» панели управления
            </li>
          )}
        </ul>

        {error && <p className="form-error">{error}</p>}

        <div className="day-editor-actions">
          <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" disabled={saving || !dirty} onClick={save}>
            {dirty ? 'Сохранить' : 'Сохранено'}
          </GlassButton>
          <GlassButton onClick={() => markAll('present')}>
            Все ✅
          </GlassButton>
          <GlassButton onClick={() => markAll('absent')}>
            Все ❌
          </GlassButton>
        </div>
      </div>

      <div className="admin-card">
        <h2>История</h2>
        <p className="muted">Нажмите на дату, чтобы открыть и изменить отметки.</p>
        <ul className="admin-list">
          {history.map((h) => {
            const c = { present: 0, absent: 0, sick: 0 }
            for (const r of h.records ?? []) {
              if (r?.status && c[r.status] !== undefined) c[r.status] += 1
            }
            const absent = c.absent + c.sick
            return (
              <li key={h.date}>
                <button
                  type="button"
                  className="attendance-history-row"
                  onClick={() => pickDate(h.date)}
                >
                  <b>{WEEKDAY_TITLES[weekdayKeyOf(h.date)]}, {formatRuDate(h.date)}</b>
                  <span className="muted">
                    {c.present} ✅ · {c.absent} ❌ · {c.sick} 🤒
                    {absent > 0 && ` · нет ${absent} ${plural(absent, 'человек', 'человека', 'человек')}`}
                  </span>
                </button>
              </li>
            )
          })}
          {!history.length && <li className="muted">Отмеченных дат пока нет</li>}
        </ul>
        {history.length >= historyLimit && (
          <div className="day-editor-actions">
            <GlassButton
              onClick={() => setHistoryLimit((limit) => limit + ATTENDANCE_HISTORY_PAGE)}
            >
              Показать более ранние
            </GlassButton>
          </div>
        )}
      </div>
    </div>
  )
}

export default AttendanceTab