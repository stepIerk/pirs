import { useNavigate } from 'react-router-dom'
import { motion } from 'motion/react'
import { Bell, CheckCheck } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { listVariants, itemVariants } from '../utils/anim'
import { useAuth } from '../context/AuthContext'
import {
  useNotifications, markNotificationRead, markAllNotificationsRead, tsToDate,
} from '../firebase/data'
import NotificationSettings from '../components/NotificationSettings.jsx'

const TYPE_LABELS = {
  homework: 'Новое ДЗ',
  schedule: 'Расписание',
  notes: 'Конспекты',
  links: 'Ссылки',
  attendance: 'Посещаемость',
}

/** Лента уведомлений пользователя + настройки уведомлений этой группы. */
export default function NotificationsPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const items = useNotifications(50)

  const open = async (item) => {
    if (user && !item.readAt) {
      await markNotificationRead(user.uid, item.id).catch(() => {})
    }
    if (item.link) navigate(item.link)
  }

  return (
    <motion.div className="wrap" variants={listVariants} initial="hidden" animate="show">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true"><Bell /></span>
        <div className="page-head-text">
          <h1>Лента</h1>
          <p>Новое ДЗ, изменения расписания и материалы группы</p>
        </div>
      </header>

      <motion.section className="profile-card" variants={itemVariants}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0 }}>События</h2>
          {items.some((i) => !i.readAt) && (
            <GlassButton
              size="sm"
              icon={<CheckCheck />}
              onClick={() => user && markAllNotificationsRead(user.uid).catch(() => {})}
            >
              Отметить все прочитанными
            </GlassButton>
          )}
        </div>
        {items.length === 0 ? (
          <p className="muted">Пока пусто. Здесь появятся новые домашние задания, изменения расписания и материалы.</p>
        ) : (
          <div className="groups-list">
            {items.map((item) => {
              const when = tsToDate(item.createdAt)
              return (
                <motion.button
                  key={item.id} type="button" variants={itemVariants}
                  className={`notif-row${item.readAt ? '' : ' unread'}`}
                  onClick={() => open(item)}
                >
                  <span className="notif-title">{TYPE_LABELS[item.type] ?? item.title}</span>
                  <span className="notif-body">{item.title}{item.body ? ` — ${item.body}` : ''}</span>
                  <span className="notif-meta">
                    {when ? when.toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : ''}
                  </span>
                </motion.button>
              )
            })}
          </div>
        )}
      </motion.section>

      <NotificationSettings />
    </motion.div>
  )
}
