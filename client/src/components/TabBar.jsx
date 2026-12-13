import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { CalendarDays, BookOpenText, NotebookPen, UserRound, Bell } from 'lucide-react'
import { TabBar as GlisseTabBar } from 'glisse'
import { useUnreadNotificationsCount } from '../firebase/data'

/**
 * Нижний таб-бар на Glisse (Liquid Glass): выбор «поднимается» линзой,
 * стекло преломляет прокручивающийся под ним контент (корневой контейнер
 * страницы помечен data-glisse-backdrop в App.jsx).
 *
 * Выбор оптимистичный: локальное состояние вкладки обновляется в момент
 * нажатия — линза едет сразу, а навигация/загрузка страницы догоняют
 * следом. До этого value выводился из URL, и линза ждала коммита роутера
 * и загрузки чанка страницы — на слабом устройстве или сети это давало
 * рывок посреди полёта. Внешние переходы (назад/вперёд, ссылка) всё равно
 * синхронизируют выбор из URL эффектом ниже.
 *
 * Glisse импортируется статически: модуль и так в главном чанке (Button
 * в App.jsx), а прежняя ленивая обёртка с fallback-баром при первом
 * показе меняла таб-бар на другую разметку и дёргала линзу.
 *
 * Адрес группы берём из URL: TabBar рендерится в Shell вне GroupProvider,
 * контекстный groupId там всегда null (вкладки уходили на legacy-адреса).
 */
const TABS = [
  { value: 'schedule', suffix: '', label: 'Расписание', Icon: CalendarDays },
  { value: 'homework', suffix: '/homework', label: 'Дз', Icon: NotebookPen },
  { value: 'materials', suffix: '/materials', label: 'Материалы', Icon: BookOpenText },
  { value: 'notifications', suffix: '/notifications', label: 'Лента', Icon: Bell },
  { value: 'profile', suffix: '/profile', label: 'Профиль', Icon: UserRound },
]

function TabBar() {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const unread = useUnreadNotificationsCount()
  const groupId = pathname.match(/^\/g\/([^/]+)/)?.[1] ?? null
  const base = groupId ? `/g/${groupId}` : ''
  const pathValue = (TABS.find((t) => t.suffix && (pathname === `${base}${t.suffix}` || pathname.startsWith(`${base}${t.suffix}/`))) ?? TABS[0]).value

  // Оптимистичный выбор: нажатие ставит вкладку сразу, после того как
  // роутер доезжает до цели — выбор отпускает обратно на значение из URL.
  // Сброс во время рендера при смене адреса (паттерн React для синхронизации
  // с пропсами без эффекта) — покрывает назад/вперёд и прямые ссылки.
  const [optimistic, setOptimistic] = useState(null) // { tab, path }
  const [prevPathname, setPrevPathname] = useState(pathname)
  if (pathname !== prevPathname) {
    setPrevPathname(pathname)
    setOptimistic(null)
  }
  const tab = optimistic ? optimistic.tab : pathValue

  const items = TABS.map(({ value, label, Icon }) => ({
    value,
    label: value === 'notifications' && unread > 0 ? (
      <span className="tab-badge">
        {label}
        <span className="tab-badge-count" aria-label={`Непрочитанных: ${unread}`}>
          {unread > 9 ? '9+' : unread}
        </span>
      </span>
    ) : label,
    icon: <Icon strokeWidth={1.9} />,
  }))

  return (
    <div className="tab-bar-wrap">
      <GlisseTabBar
        aria-label="Основные разделы"
        items={items}
        value={tab}
        onValueChange={(value) => {
          const next = TABS.find((t) => t.value === value)
          if (!next) return
          const path = `${base}${next.suffix}`
          setOptimistic({ tab: value, path })
          navigate(path)
        }}
      />
    </div>
  )
}

export default TabBar
