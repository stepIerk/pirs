import { useState } from 'react'
import { motion } from 'motion/react'
import {
  Button, Switch, Checkbox, SegmentedControl, Select, Input, SearchField,
  Slider, Stepper, Progress, Spinner, TabBar, Dialog, Modal, Sheet, Glass,
} from 'glisse'
import {
  CalendarDays, BookOpenText, NotebookPen, UserRound, Bell, Plus, Trash2,
  Moon, Sun, Search, FlaskConical,
} from 'lucide-react'
import { listVariants, itemVariants } from '../utils/anim'
import { useTheme } from '../context/ThemeContext'
import LessonCard from '../components/LessonCard.jsx'
import CalendarPopup from '../components/CalendarPopup.jsx'
import { todayISO } from '../utils/dates'

const SWATCHES = [
  { name: '--bg холст', token: 'var(--bg)', hex: '#fff / #000' },
  { name: '--text текст', token: 'var(--text)', hex: '#000 / #fff' },
  { name: '--muted серый', token: 'var(--muted)', hex: '#6e6e73' },
  { name: '--line линия', token: 'var(--line)', hex: '#e5e5e5' },
  { name: '--surface стекло', token: 'var(--surface)', hex: 'rgba(...)' },
  { name: '--accent акцент', token: 'var(--accent)', hex: '#7c3aed' },
  { name: '--accent-soft', token: 'var(--accent-soft)', hex: '10%' },
  { name: '--surface-strong', token: 'var(--surface-strong)', hex: 'панели' },
]

const DEMO_LESSONS = [
  {
    start: '09:00', end: '10:30', pair: '1 пара', kind: 'lecture', type: 'Лекция',
    subject: 'Математический анализ', room: 'П-6', teacher: 'доц. Иванов И.И.',
  },
  {
    start: '10:40', end: '12:10', pair: '2 пара', kind: 'practice', type: 'Семинар',
    subject: 'Алгоритмы и алгоритмические языки', room: 'каб. 607', teacher: 'Петров П.П.',
  },
  {
    start: '12:50', end: '14:20', pair: '3 пара', kind: 'consult', type: 'Консультация',
    subject: 'Практикум на ЭВМ', room: 'каб. 515', teacher: 'Сидорова С.С.',
  },
  { start: '14:35', end: '16:05', pair: '4 пара', empty: 'Окно' },
]

function Section({ title, children }) {
  return (
    <motion.section className="profile-card" variants={itemVariants}>
      <h2><FlaskConical size={16} aria-hidden="true" /> {title}</h2>
      {children}
    </motion.section>
  )
}

/**
 * Витрина интерфейса: палитра, Glisse-компоненты, карточки уроков, календарь.
 * Открыта без входа: /#/test — здесь можно щёлкать всё и сравнивать темы.
 */
export default function TestPage() {
  const { theme, toggleTheme } = useTheme()
  const [switchOn, setSwitchOn] = useState(true)
  const [checkOn, setCheckOn] = useState(false)
  const [segment, setSegment] = useState('week')
  const [selectValue, setSelectValue] = useState('2')
  const [inputValue, setInputValue] = useState('ВМК')
  const [searchValue, setSearchValue] = useState('')
  const [sliderValue, setSliderValue] = useState(40)
  const [stepperValue, setStepperValue] = useState(2)
  const [tabValue, setTabValue] = useState('homework')
  const [loadingDemo, setLoadingDemo] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [pickedDate, setPickedDate] = useState(todayISO())

  return (
    <motion.div className="wrap" variants={listVariants} initial="hidden" animate="show" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true"><FlaskConical /></span>
        <div className="page-head-text">
          <h1>Тест интерфейса</h1>
          <p>Glisse Liquid Glass + монохром с фиолетовым акцентом. Всё можно трогать.</p>
        </div>
      </header>

      <Section title="Тема и палитра">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <Button variant="filled" icon={theme === 'dark' ? <Sun /> : <Moon />} onClick={toggleTheme}>
            Тема: {theme === 'dark' ? 'тёмная' : 'светлая'} — переключить
          </Button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(120px,1fr))', gap: 10 }}>
          {SWATCHES.map((s) => (
            <div key={s.name} style={{ border: '1px solid var(--line)', borderRadius: 14, overflow: 'hidden' }}>
              <div style={{ height: 44, background: s.token }} />
              <div style={{ padding: '6px 10px', fontSize: 12, color: 'var(--muted)' }}>
                {s.name}<br />{s.hex}
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Glisse: кнопки">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button variant="filled">Primary filled</Button>
          <Button>Glass</Button>
          <Button destructive icon={<Trash2 />}>Destructive</Button>
          <Button icon={<Plus />} aria-label="Добавить" />
          <Button size="sm">sm 28</Button>
          <Button size="lg">lg 40</Button>
          <Button disabled>Disabled</Button>
          <Button variant="filled" loading={loadingDemo} onClick={() => setLoadingDemo((v) => !v)}>
            {loadingDemo ? 'Загружается…' : 'Loading (нажми)'}
          </Button>
        </div>
        <div style={{ height: 10 }} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <span className="btn btn-primary">.btn-primary</span>
          <span className="btn btn-ghost">.btn-ghost</span>
          <span className="btn btn-danger">.btn-danger</span>
          <span className="btn btn-primary btn-small">.btn-small</span>
        </div>
      </Section>

      <Section title="Glisse: переключатели, сегменты, выбор">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="prefs-row">
            <span>Switch: уведомления {switchOn ? 'вкл' : 'выкл'}</span>
            <Switch aria-label="Демо-переключатель" checked={switchOn} onCheckedChange={setSwitchOn} />
          </div>
          <label className="prefs-row" style={{ cursor: 'pointer' }}>
            <span>Checkbox: {checkOn ? 'отмечено' : 'пусто'}</span>
            <Checkbox checked={checkOn} onCheckedChange={setCheckOn} aria-label="Демо-чекбокс" />
          </label>
          <SegmentedControl
            aria-label="Диапазон"
            items={[
              { value: 'day', label: 'День' },
              { value: 'week', label: 'Неделя' },
              { value: 'month', label: 'Месяц' },
            ]}
            value={segment}
            onValueChange={setSegment}
          />
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className="muted">Select курса:</span>
            <Select
              aria-label="Курс"
              value={selectValue}
              onValueChange={setSelectValue}
              items={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} курс` }))}
            />
            <span className="muted">выбрано: {selectValue}</span>
          </div>
        </div>
      </Section>

      <Section title="Glisse: поля ввода, слайдеры, прогресс">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Input aria-label="Факультет" value={inputValue} onValueChange={setInputValue} clearable />
          <SearchField aria-label="Поиск" value={searchValue} onValueChange={setSearchValue} />
          <div className="prefs-row">
            <span>Slider: {Math.round(sliderValue)}</span>
            <Slider aria-label="Демо-слайдер" value={sliderValue} max={100} onValueChange={setSliderValue} style={{ flex: 1, maxWidth: 260 }} />
          </div>
          <div className="prefs-row">
            <span>Stepper: пара №{stepperValue}</span>
            <Stepper aria-label="Номер пары" value={stepperValue} min={1} max={6} onValueChange={setStepperValue} />
          </div>
          <div>
            <div className="muted" style={{ marginBottom: 6 }}>Progress {Math.round(sliderValue)}%</div>
            <Progress aria-label="Прогресс загрузки" value={sliderValue} max={100} />
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Spinner aria-label="Загрузка" />
            <span className="muted">Spinner + indeterminate:</span>
            <Progress aria-label="Неопределённый прогресс" />
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <Search size={16} aria-hidden="true" />
            <span className="muted">иконка lucide в тексте</span>
          </div>
        </div>
      </Section>

      <Section title="Glisse: стекло поверх подложки">
        <div style={{ position: 'relative', height: 220, borderRadius: 24, overflow: 'hidden' }}>
          <div
            data-glisse-backdrop=""
            style={{
              position: 'absolute', inset: 0,
              background:
                'radial-gradient(circle at 20% 20%, #a78bfa, transparent 55%), radial-gradient(circle at 85% 30%, #52525b, transparent 55%), linear-gradient(135deg, #7c3aed, #27272a)',
            }}
          />
          <Glass style={{ position: 'absolute', left: 16, right: 16, bottom: 16, borderRadius: 24, padding: 16 }}>
            <strong>Обычная стеклянная панель</strong>
            <div className="muted">regular — мороз поверх подложки, текст читается везде.</div>
          </Glass>
          <Glass
            variant="clear"
            style={{ position: 'absolute', top: 14, left: 14, borderRadius: 999, padding: '8px 14px' }}
          >
            <strong>clear-пилюля</strong>
          </Glass>
          <Glass
            interactive
            aria-label="Интерактивная линза"
            style={{
              position: 'absolute', top: 14, right: 14, width: 64, height: 64,
              borderRadius: '50%', display: 'grid', placeItems: 'center', fontWeight: 800,
            }}
          >
            118
          </Glass>
        </div>
      </Section>

      <Section title="Glisse: TabBar (демо без навигации приложения)">
        <TabBar
          aria-label="Демо таб-бара"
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
        <p className="muted" style={{ marginTop: 8 }}>Выбрано: {tabValue} — в приложении этот бар внизу экрана ведёт между разделами группы.</p>
      </Section>

      <Section title="Glisse: Dialog / Modal / Sheet + календарь">
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button onClick={() => setDialogOpen(true)}>Dialog</Button>
          <Button onClick={() => setModalOpen(true)}>Modal</Button>
          <Button onClick={() => setSheetOpen(true)}>Sheet</Button>
          <Button variant="filled" onClick={() => setCalendarOpen(true)}>
            Календарь (Sheet): {pickedDate}
          </Button>
        </div>
      </Section>

      <Section title="Карточки уроков (Lecture / Practice / Consult / Окно)">
        <div className="schedule" style={{ marginTop: 4 }}>
          {DEMO_LESSONS.map((lesson, i) => (
            <LessonCard
              key={lesson.pair}
              lesson={lesson}
              date={pickedDate}
              status={i === 0 ? 'now' : i === 1 ? 'next' : undefined}
              progress={i === 0 ? 0.45 : undefined}
              animated={false}
            />
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <span className="type lecture">Лекция</span>
          <span className="type practice">Семинар</span>
          <span className="type consult">Консультация</span>
          <span className="active-badge"><span className="pulse" /> Идёт сейчас</span>
          <span className="next-badge">Следующая</span>
        </div>
      </Section>

      <Section title="Кастомные панели приложения">
        <div className="groups-list">
          <div className="group-row">
            <span className="group-row-main">
              <span className="group-row-title">118 · МГУ имени М.В. Ломоносова</span>
              <span className="group-row-sub">бакалавриат · 1 курс · ВМК · Администратор</span>
            </span>
            <span aria-hidden="true">›</span>
          </div>
          <div className="notif-row unread">
            <span className="notif-title">Новое ДЗ: Математический анализ</span>
            <span className="notif-body">§3, задачи 1–12</span>
            <span className="notif-meta">сегодня</span>
          </div>
          <div className="link-box">https://example.com/invite/mgu-vmk-118#token — link-box</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <button type="button" className="attendance-chip present active">Присутствует</button>
          <button type="button" className="attendance-chip absent">Отсутствует</button>
          <button type="button" className="attendance-chip sick">Болеет</button>
          <button type="button" className="attendance-chip unmarked">Не отмечен</button>
        </div>
      </Section>

      <Dialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        title="Удалить конспект?"
        description="Действие нельзя отменить. Файл будет удалён из хранилища группы."
        actions={(
          <>
            <Button onClick={() => setDialogOpen(false)}>Отмена</Button>
            <Button destructive onClick={() => setDialogOpen(false)}>Удалить</Button>
          </>
        )}
      />

      <Modal open={modalOpen} onOpenChange={setModalOpen} title="Форма демо">
        <Modal.Body>
          <p className="muted">Modal — для форм и панелей. Внутри Glisse-контролы сами подхватывают размер Modal.</p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
            <Input aria-label="Демо-поле модалки" placeholder="Текст внутри Modal" />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <Button onClick={() => setModalOpen(false)}>Отмена</Button>
              <Button variant="filled" onClick={() => setModalOpen(false)}>Сохранить</Button>
            </div>
          </div>
        </Modal.Body>
      </Modal>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen} title="Демо-панель снизу" handle>
        <div style={{ padding: '4px 4px 12px' }}>
          <p className="muted">Sheet выезжает снизу, тянется пальцем и закрывается свайпом вниз, Escape или тапом снаружи.</p>
          <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
            <Button variant="filled" onClick={() => setSheetOpen(false)}>Понятно</Button>
          </div>
        </div>
      </Sheet>

      <CalendarPopup
        open={calendarOpen}
        selectedDate={pickedDate}
        onPick={setPickedDate}
        onClose={() => setCalendarOpen(false)}
      />
    </motion.div>
  )
}
