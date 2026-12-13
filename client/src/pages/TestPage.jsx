import { useMemo, useState } from 'react'
import { motion } from 'motion/react'
import { Button, SegmentedControl, TabBar } from 'glisse'
import {
  Bell, BookOpenText, CalendarDays, ClipboardList, DoorOpen, FileText,
  Link2, Moon, NotebookPen, Sun, User, UserRound,
} from 'lucide-react'
import { quickListVariants, scaleIn } from '../utils/anim'
import { useTheme } from '../context/ThemeContext'
import CalendarPopup from '../components/CalendarPopup.jsx'
import {
  addDays, DAY_LABELS, formatRuDate, fromISODate, startOfWeek, toISODate,
  todayISO, WEEKDAY_TITLES, weekdayKeyOf, isToday,
} from '../utils/dates'

/* Подставное расписание недели: ключ — день недели.
   Поля повторяют настоящую модель урока: карточка ниже рендерится
   теми же классами, что и LessonCard на главной. */
const WEEK_DATA = {
  mon: [
    {
      start: '09:00', end: '10:30', pair: '1 пара', kind: 'lecture', type: 'Лекция',
      subject: 'Математический анализ', room: 'ауд. П-6', teacher: 'доц. Иванова И.И.',
      hw: ['§ 4, задачи 3.1–3.8'], notes: 2, links: 1,
    },
    {
      start: '10:40', end: '12:10', pair: '2 пара', kind: 'practice', type: 'Семинар',
      subject: 'Линейная алгебра', room: 'каб. 607', teacher: 'Петров П.П.',
      hw: ['Матрицы: разобрать примеры 2.3, 2.5'], notes: 1,
    },
    {
      start: '12:50', end: '14:20', pair: '3 пара', kind: 'practice', type: 'Практикум',
      subject: 'Программирование на C++', room: 'каб. 515', teacher: 'Сидорова С.С.',
      note: 'С собой ноутбук и кабель питания',
      hw: ['Лабораторная №4: векторы и итераторы'], links: 2,
    },
    {
      start: '14:35', end: '16:05', pair: '4 пара', kind: 'practice', type: 'Семинар',
      subject: 'Иностранный язык', room: 'каб. 302', teacher: 'Smith A.',
      hw: ['Unit 6, ex. 1–5, слова выучить'],
    },
  ],
  tue: [
    {
      start: '09:00', end: '10:30', pair: '1 пара', kind: 'lecture', type: 'Лекция',
      subject: 'Физика', room: 'ауд. 214', teacher: 'проф. Козлов В.А.',
      hw: ['§ 12, задачи 4, 7, 11'], notes: 3,
    },
    {
      start: '10:40', end: '12:10', pair: '2 пара', kind: 'practice', type: 'Семинар',
      subject: 'Математический анализ', room: 'каб. 410', teacher: 'доц. Иванова И.И.',
      hw: ['Найти пределы: № 1–6 из раздатки'],
    },
    { start: '12:50', end: '14:20', pair: '3 пара', empty: 'Окно' },
    {
      start: '14:35', end: '16:05', pair: '4 пара', kind: 'lecture', type: 'Лекция',
      subject: 'История России', room: 'ауд. П-3', teacher: 'Орлов О.О.',
      hw: ['Конспект: реформы Александра II'], links: 1,
    },
  ],
  wed: [
    {
      start: '09:00', end: '10:30', pair: '1 пара', kind: 'lecture', type: 'Лекция',
      subject: 'Дискретная математика', room: 'ауд. П-6', teacher: 'доц. Белова Н.Н.',
      hw: ['Графы: задачи 2.4, 2.7, 2.9'], notes: 2, links: 1,
    },
    {
      start: '10:40', end: '12:10', pair: '2 пара', kind: 'practice', type: 'Семинар',
      subject: 'Алгоритмы и алгоритмические языки', room: 'каб. 607', teacher: 'Петров П.П.',
      note: 'Контрольная по сортировкам — повторить quicksort',
      hw: ['Разобрать сортировку слиянием, п. 3.2'], notes: 1,
    },
    {
      start: '12:50', end: '14:20', pair: '3 пара', kind: 'consult', type: 'Консультация',
      subject: 'Практикум на ЭВМ', room: 'каб. 515', teacher: 'Сидорова С.С.',
      hw: ['Доделать лабораторную №3 к консультации'],
    },
    { start: '14:35', end: '16:05', pair: '4 пара', empty: 'Окно' },
  ],
  thu: [
    {
      start: '09:00', end: '10:30', pair: '1 пара', kind: 'lecture', type: 'Лекция',
      subject: 'Операционные системы', room: 'ауд. 318', teacher: 'проф. Громов Г.А.',
      hw: ['Глава 4, вопросы 1–8'], notes: 4,
    },
    {
      start: '10:40', end: '12:10', pair: '2 пара', kind: 'practice', type: 'Семинар',
      subject: 'Базы данных', room: 'каб. 210', teacher: 'Ким К.К.',
      hw: ['SQL-запросы: SELECT с JOIN, задания 5–9'], links: 2,
    },
    {
      start: '12:50', end: '14:20', pair: '3 пара', kind: 'lecture', type: 'Лекция',
      subject: 'Линейная алгебра', room: 'ауд. П-6', teacher: 'доц. Иванова И.И.',
      hw: ['Определители: св-ва, задача 7.3'],
    },
  ],
  fri: [
    {
      start: '09:00', end: '10:30', pair: '1 пара', kind: 'practice', type: 'Семинар',
      subject: 'Теория вероятностей', room: 'каб. 410', teacher: 'Белова Н.Н.',
      hw: ['Биномиальное распределение: № 3.11–3.15'], notes: 1,
    },
    {
      start: '10:40', end: '12:10', pair: '2 пара', kind: 'practice', type: 'Практикум',
      subject: 'Веб-технологии', room: 'каб. 515', teacher: 'Сидорова С.С.',
      note: 'Проект в парах — вторая часть на следующей неделе',
      hw: ['Вёрстка лендинга по макету из LMS'],
    },
    {
      start: '12:50', end: '14:20', pair: '3 пара', kind: 'practice', type: 'Семинар',
      subject: 'Философия', room: 'каб. 302', teacher: 'Орлов О.О.',
      hw: ['Платон, «Апология Сократа» — до стр. 14'],
    },
  ],
  sat: [],
  sun: [],
}

const DEMO_HW = [
  { id: 'hw1', subject: 'Алгоритмы и алгоритмические языки', text: 'Разобрать сортировку слиянием, п. 3.2' },
  { id: 'hw2', subject: 'Дискретная математика', text: 'Графы: задачи 2.4, 2.7, 2.9' },
  { id: 'hw3', subject: 'Практикум на ЭВМ', text: 'Доделать лабораторную №3 к консультации' },
]

/* Карточка пары — та же разметка и классы, что у LessonCard,
   только без перехода на страницу урока (это витрина дневника). */
function MockLesson({ lesson, status, progress }) {
  const kind = lesson.kind ?? 'other'
  if (lesson.empty) {
    return (
      <motion.article className={`lesson ${kind}`} variants={scaleIn}>
        <div className="time">
          <div className="time-main">{lesson.start}–{lesson.end}</div>
          <div className="time-num">{lesson.pair}</div>
        </div>
        <div className="card empty">{lesson.empty}</div>
      </motion.article>
    )
  }

  return (
    <motion.article
      className={[
        'lesson', kind,
        status === 'now' ? 'active' : '',
        status === 'past' ? 'past' : '',
      ].filter(Boolean).join(' ')}
      variants={scaleIn}
    >
      <div className="time">
        <div className="time-main">{lesson.start}–{lesson.end}</div>
        <div className="time-num">{lesson.pair}</div>
      </div>

      <div className="card">
        <div className="topline">
          <span className={`type ${kind}`}>{lesson.type}</span>
          {status === 'now' && (
            <span className="active-badge">
              <span className="pulse" />
              Идёт сейчас
            </span>
          )}
          {status === 'next' && <span className="next-badge">Следующая</span>}
        </div>

        <div className="subject">{lesson.subject}</div>

        {status === 'now' && typeof progress === 'number' && (
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}

        {lesson.note && <div className="note">{lesson.note}</div>}

        {(lesson.teacher || lesson.room) && (
          <div className="details">
            {lesson.teacher && (
              <span className="detail">
                <User size={14} aria-hidden="true" />
                {lesson.teacher}
              </span>
            )}
            {lesson.room && (
              <span className="detail">
                <DoorOpen size={14} aria-hidden="true" />
                {lesson.room}
              </span>
            )}
          </div>
        )}

        {lesson.hw?.length > 0 && (
          <div className="hw-preview">
            <span className="hw-preview-head">
              <ClipboardList size={13} aria-hidden="true" />
              ДЗ
              {lesson.hw.length > 1 && (
                <span className="hw-preview-more">+{lesson.hw.length - 1}</span>
              )}
            </span>
            {lesson.hw.slice(0, 2).map((text) => (
              <span key={text} className="hw-preview-text">{text}</span>
            ))}
          </div>
        )}

        {(lesson.notes > 0 || lesson.links > 0) && (
          <div className="attach-summary">
            <span className="attach-counts">
              {lesson.notes > 0 && (
                <span className="attach-count notes" title="Конспекты этого урока">
                  <FileText size={14} aria-hidden="true" />
                  {lesson.notes}
                </span>
              )}
              {lesson.links > 0 && (
                <span className="attach-count links" title="Ссылки этого урока">
                  <Link2 size={14} aria-hidden="true" />
                  {lesson.links}
                </span>
              )}
            </span>
          </div>
        )}
      </div>
    </motion.article>
  )
}

/**
 * Витрина дневника: настоящая главная страница с подставными данными.
 * Без входа: /#/test. Неделя, день, календарь и таб-бар кликабельны,
 * тема переключается — как в приложении, только уроки выдуманные.
 */
/* Стартовый день витрины: сегодня, а в выходные — пятницу этой недели,
   чтобы дневник не встретил пустым «выходным» днём. */
function initialDemoDate() {
  const today = todayISO()
  const key = weekdayKeyOf(today)
  if (key === 'sat') return toISODate(addDays(fromISODate(today), -1))
  if (key === 'sun') return toISODate(addDays(fromISODate(today), -2))
  return today
}

export default function TestPage() {
  const { theme, toggleTheme } = useTheme()
  const [selectedDate, setSelectedDate] = useState(initialDemoDate)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [tabValue, setTabValue] = useState('schedule')
  const [doneHw, setDoneHw] = useState(() => new Set(['hw2']))

  const today = todayISO()
  const weekday = weekdayKeyOf(selectedDate)
  const lessons = WEEK_DATA[weekday] ?? []
  const isSelectedToday = selectedDate === today

  const weekDates = useMemo(() => {
    const start = startOfWeek(fromISODate(selectedDate))
    return Array.from({ length: 7 }, (_, i) => toISODate(addDays(start, i)))
  }, [selectedDate])

  /* Демо-статусы учебного дня: первая пара прошла, вторая идёт,
     третья — следующая (в приложении статусы только у сегодняшнего дня). */
  const statusOf = (index) => {
    if (lessons[index]?.empty) return undefined
    const real = lessons.map((l, i) => (l.empty ? -1 : i)).filter((i) => i >= 0)
    if (index === real[0]) return 'past'
    if (index === real[1]) return 'now'
    if (index === real[2]) return 'next'
    return undefined
  }

  const realCount = lessons.filter((l) => !l.empty).length
  const lastEnd = lessons[lessons.length - 1]?.end

  const toggleHw = (id) => setDoneHw((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  return (
    <div className="wrap page-home">
      {/* Панель дней недели — как на главной: фиксирована сверху */}
      <nav className="day-dots" aria-label="Дни недели">
        <SegmentedControl
          aria-label="Дни недели"
          size="lg"
          items={weekDates.map((date) => {
            const key = weekdayKeyOf(date)
            return {
              value: date,
              label: (
                <span className="day-seg-label">
                  <span className="day-seg-num">{fromISODate(date).getDate()}</span>
                  <span className="day-seg-weekday">{DAY_LABELS[key]}</span>
                  {isToday(date) && <span className="day-seg-today-dot" aria-hidden="true" />}
                </span>
              ),
            }
          })}
          value={selectedDate}
          onValueChange={(v) => { if (v) setSelectedDate(v) }}
        />
      </nav>

      <main>
        {/* Строка группы с переключателем темы */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, margin: '2px 2px 10px' }}>
          <span className="muted">Группа 118 · ВМК · бакалавриат, 1 курс</span>
          <Button
            size="lg"
            icon={theme === 'dark' ? <Sun /> : <Moon />}
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
          />
        </div>

        <div className="day-head">
          <div className="day-head-row">
            <h2 className="day-title">
              {WEEKDAY_TITLES[weekday]}
              <span className="day-date"> · {formatRuDate(selectedDate)}</span>
              {isSelectedToday && <span className="today-chip">сегодня</span>}
            </h2>
            <Button
              size="lg"
              className="day-cal-btn"
              variant={calendarOpen ? 'filled' : undefined}
              icon={<CalendarDays />}
              onClick={() => setCalendarOpen(true)}
              aria-label="Открыть календарь"
              aria-haspopup="dialog"
              aria-expanded={calendarOpen}
            />
          </div>
          <div className="day-meta">
            {realCount > 0 ? `${realCount} ${realCount === 1 ? 'пара' : realCount < 5 ? 'пары' : 'пар'} · до ${lastEnd}` : 'выходной'}
          </div>
        </div>

        <motion.div className="schedule" variants={quickListVariants} initial="hidden" animate="show" key={selectedDate}>
          {lessons.length === 0 && (
            <motion.article className="lesson" variants={scaleIn}>
              <div className="time">
                <div className="time-main">—</div>
                <div className="time-num">весь день</div>
              </div>
              <div className="card empty">Занятий нет — выходной</div>
            </motion.article>
          )}

          {lessons.map((lesson, i) => (
            <MockLesson
              key={`${lesson.pair}-${lesson.start}`}
              lesson={lesson}
              status={statusOf(i)}
              progress={statusOf(i) === 'now' ? 0.45 : undefined}
            />
          ))}
        </motion.div>

        {/* Ближайшее домашнее задание: строки переключают отметку, как в приложении */}
        <motion.section className="profile-card" variants={scaleIn} style={{ marginTop: 14 }}>
          <h2><ClipboardList size={18} aria-hidden="true" /> Домашнее задание</h2>
          <div className="hw-task-list">
            {DEMO_HW.map((item) => {
              const done = doneHw.has(item.id)
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`hw-task${done ? ' done' : ''}`}
                  onClick={() => toggleHw(item.id)}
                  aria-pressed={done}
                  title={done ? 'Снять отметку' : 'Отметить выполненным'}
                >
                  <span className="hw-task-check" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  </span>
                  <span className="task-text">
                    <strong style={{ display: 'block', fontSize: 12.5 }}>{item.subject}</strong>
                    {item.text}
                  </span>
                </button>
              )
            })}
          </div>
          <p className="muted" style={{ marginTop: 10, marginBottom: 0 }}>
            Выполнено {doneHw.size} из {DEMO_HW.length}
          </p>
        </motion.section>
      </main>

      <CalendarPopup
        open={calendarOpen}
        selectedDate={selectedDate}
        onPick={setSelectedDate}
        onClose={() => setCalendarOpen(false)}
      />

      {/* Нижний таб-бар — как в приложении, ведёт только выделение */}
      <div className="tab-bar-wrap">
        <TabBar
          aria-label="Основные разделы"
          value={tabValue}
          onValueChange={setTabValue}
          items={[
            { value: 'schedule', label: 'Расписание', icon: <CalendarDays /> },
            { value: 'homework', label: 'Дз', icon: <NotebookPen /> },
            { value: 'materials', label: 'Материалы', icon: <BookOpenText /> },
            { value: 'notifications', label: 'Лента', icon: <Bell /> },
            { value: 'profile', label: 'Профиль', icon: <UserRound /> },
          ]}
        />
      </div>
    </div>
  )
}
