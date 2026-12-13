import { TabBar } from 'glisse'
import { CalendarDays, CalendarClock, ClipboardCheck, Users } from 'lucide-react'

const TABS = [
  { value: 'template', label: 'Шаблон', icon: <CalendarDays /> },
  { value: 'date', label: 'Дата', icon: <CalendarClock /> },
  { value: 'attendance', label: 'Отметки', icon: <ClipboardCheck /> },
  { value: 'group', label: 'Группа', icon: <Users /> },
]

/**
 * Нижняя навигация админки — тот же Glisse TabBar, что и в расписании:
 * иконки с подписями на стекле, выбор поднимается линзой.
 */
function AdminTabBar({ tab, onChange }) {
  return (
    <div className="tab-bar-wrap admin-tab-wrap">
      <TabBar
        aria-label="Разделы админ-панели"
        items={TABS}
        value={tab}
        onValueChange={onChange}
      />
    </div>
  )
}

export default AdminTabBar
