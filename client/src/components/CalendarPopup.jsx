import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, Sheet } from 'glisse'
import {
  addDays, fromISODate, startOfWeek, toISODate, todayISO,
  formatRuDate, formatMonthYear, weekdayKeyOf, DAY_LABELS, WEEK_KEYS,
} from '../utils/dates'

const WEEKEND = new Set(['sat', 'sun'])

/* Первое число месяца, которому принадлежит ISO-дата */
function monthStartOf(iso) {
  const d = fromISODate(iso)
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

/**
 * Календарь выбора даты — Glisse Sheet (панель снизу: свайп вниз,
 * Escape и тап снаружи закрывают; затемнение и стеклопанель — из Glisse).
 * Внешний API прежний: { open, selectedDate, onPick, onClose }.
 * Содержимое монтируется только при открытии, поэтому показываемый месяц
 * задаётся инициализатором useState: при каждом открытии это месяц
 * выбранной даты (без setState в эффекте).
 */
function CalendarWindow({ selectedDate, onPick, onClose }) {
  const [viewMonth, setViewMonth] = useState(() => monthStartOf(selectedDate))

  const days = useMemo(() => {
    const start = startOfWeek(viewMonth)
    return Array.from({ length: 42 }, (_, i) => toISODate(addDays(start, i)))
  }, [viewMonth])

  const month = viewMonth.getMonth()
  const today = todayISO()
  const shift = (n) => setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1))
  const pick = (iso) => { onPick(iso); onClose() }

  return (
    <div className="calendar calendar-sheet-inner">
      <div className="calendar-head">
        <Button
          size="lg"
          icon={<ChevronLeft />}
          onClick={() => shift(-1)}
          aria-label="Предыдущий месяц"
        />
        <div className="calendar-month" aria-live="polite">{formatMonthYear(viewMonth)}</div>
        <Button
          size="lg"
          icon={<ChevronRight />}
          onClick={() => shift(1)}
          aria-label="Следующий месяц"
        />
      </div>

      <div className="calendar-grid">
        {WEEK_KEYS.map((key) => (
          <span
            key={key}
            className={`calendar-weekday${WEEKEND.has(key) ? ' weekend' : ''}`}
            aria-hidden="true"
          >
            {DAY_LABELS[key]}
          </span>
        ))}

        {days.map((iso) => {
          const d = fromISODate(iso)
          const out = d.getMonth() !== month
          const selected = iso === selectedDate
          const isToday = iso === today
          return (
            <button
              key={iso}
              type="button"
              className={[
                'calendar-day',
                out ? 'out' : '',
                selected ? 'selected' : '',
                isToday ? 'today' : '',
              ].filter(Boolean).join(' ')}
              onClick={() => pick(iso)}
              tabIndex={out ? -1 : 0}
              aria-label={`${DAY_LABELS[weekdayKeyOf(iso)]}, ${formatRuDate(iso)}`}
              aria-current={selected ? 'date' : undefined}
            >
              {d.getDate()}
            </button>
          )
        })}
      </div>

      <div className="calendar-foot">
        <Button variant="filled" style={{ width: '100%' }} onClick={() => pick(today)}>
          Сегодня
        </Button>
      </div>
    </div>
  )
}

export default function CalendarPopup({ open, selectedDate, onPick, onClose }) {
  if (!open) return null
  return (
    <Sheet
      open
      onOpenChange={(isOpen) => { if (!isOpen) onClose() }}
      aria-label="Календарь"
      handle
    >
      <CalendarWindow selectedDate={selectedDate} onPick={onPick} onClose={onClose} />
    </Sheet>
  )
}
