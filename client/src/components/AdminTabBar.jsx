import { CalendarDays, CalendarClock, ClipboardCheck, Users } from 'lucide-react'
import NavTabs from './NavTabs.jsx'

const TABS = [
  { value: 'template', label: 'Шаблон', Icon: CalendarDays },
  { value: 'date', label: 'Дата', Icon: CalendarClock },
  { value: 'attendance', label: 'Отметки', Icon: ClipboardCheck },
  { value: 'group', label: 'Группа', Icon: Users },
]

/**
 * Нижняя навигация админки — тот же таб-бар с GlassLens, что и в расписании.
 */
function AdminTabBar({ tab, onChange }) {
  return (
    <div className="tab-bar-wrap admin-tab-wrap">
      <NavTabs
        ariaLabel="Разделы админ-панели"
        items={TABS.map(({ value, label, Icon }) => ({ value, label, icon: <Icon strokeWidth={1.9} /> }))}
        value={tab}
        onChange={onChange}
      />
    </div>
  )
}

export default AdminTabBar
