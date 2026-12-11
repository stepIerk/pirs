import { lazy, Suspense } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { CalendarDays, BookOpenText, NotebookPen, UserRound, Bell } from 'lucide-react'
import { useGroup } from '../context/GroupContext'
import { useUnreadNotificationsCount } from '../firebase/data'

/**
 * Нижний таб-бар на Glisse (Liquid Glass): выбор «поднимается» линзой,
 * стекло преломляет прокручивающийся под ним контент (корневой контейнер
 * страницы помечен data-glisse-backdrop в App.jsx).
 * Glisse грузится ЛЕНИВО — в стартовый чанк не попадает; пока он едет,
 * показываем прежнюю стеклянную разметку (fallback того же вида).
 */
const GlisseTabBar = lazy(() => import('glisse').then((m) => ({ default: m.TabBar })))

const TABS = [
  { value: 'schedule', suffix: '', label: 'Расписание', Icon: CalendarDays },
  { value: 'homework', suffix: '/homework', label: 'Дз', Icon: NotebookPen },
  { value: 'materials', suffix: '/materials', label: 'Материалы', Icon: BookOpenText },
  { value: 'notifications', suffix: '/notifications', label: 'Лента', Icon: Bell },
  { value: 'profile', suffix: '/profile', label: 'Профиль', Icon: UserRound },
]

function FallbackBar({ base, activeValue }) {
  const { pathname } = useLocation()
  return (
    <nav className="tab-bar" aria-label="Основные разделы">
      {TABS.map(({ value, suffix, label, Icon }) => {
        const active = value === activeValue
        return (
          <NavLink
            key={value}
            to={`${base}${suffix}`}
            end={suffix === ''}
            className={`tab-item${active ? ' active' : ''}`}
            aria-current={active ? 'page' : undefined}
            style={{ position: 'relative' }}
          >
            <Icon size={22} aria-hidden="true" />
            <span className="tab-label">{label}</span>
            <span style={{ display: 'none' }}>{pathname}</span>
          </NavLink>
        )
      })}
    </nav>
  )
}

function TabBar() {
  const { pathname } = useLocation()
  const { groupId } = useGroup()
  const navigate = useNavigate()
  const unread = useUnreadNotificationsCount()
  const base = groupId ? `/g/${groupId}` : ''
  const activeTab = TABS.find((t) => t.suffix && (pathname === `${base}${t.suffix}` || pathname.startsWith(`${base}${t.suffix}/`))) ?? TABS[0]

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
      <Suspense fallback={<FallbackBar base={base} activeValue={activeTab.value} />}>
        <GlisseTabBar
          aria-label="Основные разделы"
          items={items}
          value={activeTab.value}
          onValueChange={(value) => {
            const tab = TABS.find((t) => t.value === value)
            if (tab) navigate(`${base}${tab.suffix}`)
          }}
        />
      </Suspense>
    </div>
  )
}

export default TabBar
