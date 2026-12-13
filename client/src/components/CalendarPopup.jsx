import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from '@/components/liquid-glass/glass-popover'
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
 * Календарь выбора даты — GlassPopover из Liquid Glass UI: кнопка календаря
 * разворачивается в панель с сеткой дней. Внешний API прежний:
 * { open, selectedDate, onPick, onClose } (open управляет поповером).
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
    <div className="calendar">
      <div className="calendar-head">
        <GlassButton
          size="lg"
          className="w-12 !px-0"
          icon={<ChevronLeft />}
          onClick={() => shift(-1)}
          aria-label="Предыдущий месяц"
        />
        <div className="calendar-month" aria-live="polite">{formatMonthYear(viewMonth)}</div>
        <GlassButton
          size="lg"
          className="w-12 !px-0"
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
        <GlassButton
          material="tinted"
          className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 w-full"
          onClick={() => pick(today)}
        >
          Сегодня
        </GlassButton>
      </div>
    </div>
  )
}

export default function CalendarPopup({ open, onOpen, selectedDate, onPick, onClose }) {
  return (
    <GlassPopover
      open={open}
      onOpenChange={(isOpen) => { if (isOpen) onOpen?.(); else onClose() }}
    >
      <GlassPopoverTrigger
        className="day-cal-btn w-12 !px-0"
        aria-label="Открыть календарь"
      >
        <CalendarDays />
      </GlassPopoverTrigger>
      <GlassPopoverContent over="edge" side="bottom" align="end" className="w-auto">
        <CalendarWindow selectedDate={selectedDate} onPick={onPick} onClose={onClose} />
      </GlassPopoverContent>
    </GlassPopover>
  )
}
