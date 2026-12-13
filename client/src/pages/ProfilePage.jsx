import { useState } from 'react'
import { motion } from 'motion/react'
import { listVariants, itemVariants } from '../utils/anim'
import { useNavigate } from 'react-router-dom'
import {
  BookOpen, CalendarDays, GraduationCap, Hash, LogOut, Moon, Settings2,
  ShieldCheck, Sun, UserRound, Users, Plus,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useGroup } from '../context/GroupContext'
import { useTheme } from '../context/ThemeContext'
import { signOut } from '../firebase/auth'
import InstallHint from '../components/InstallHint.jsx'
import NotificationSettings from '../components/NotificationSettings.jsx'
import LoadingScreen from '../components/LoadingScreen.jsx'
import { GlassButton } from '@/components/liquid-glass'

const roleLabel = (role) => (role === 'admin' ? 'Администратор' : role === 'leader' ? 'Староста' : 'Студент')

export default function ProfilePage() {
  const { user, profile, memberships, loading } = useAuth()
  const { groupId, group, role, isAdmin, isLeader } = useGroup()
  const { theme, toggleTheme } = useTheme()
  const navigate = useNavigate()
  const [, setTick] = useState(0)

  if (loading) return <LoadingScreen />

  const displayName = profile?.displayName || user?.displayName || user?.email || '—'

  return (
    <motion.div className="wrap page-profile" variants={listVariants} initial="hidden" animate="show">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true">
          <UserRound />
        </span>
        <div className="page-head-text">
          <h1>Профиль</h1>
          <p>Аккаунт, группа и настройки</p>
        </div>
      </header>

      <motion.section className="profile-hero" variants={itemVariants}>
        <span className="profile-avatar-lg" aria-hidden="true">
          <UserRound size={26} />
        </span>
        <span className="profile-hero-text">
          <strong>{displayName}</strong>
          <span className="muted" style={{ fontSize: 13 }}>{user?.email}</span>
          <span className={`role-badge${isAdmin ? ' admin' : isLeader ? ' leader' : ''}`}>
            {isAdmin && <ShieldCheck size={12} aria-hidden="true" />}
            {roleLabel(role)}
          </span>
        </span>
      </motion.section>

      <motion.section className="profile-card theme-card" variants={itemVariants}>
        <h2>
          {theme === 'dark' ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
          Оформление
        </h2>
        <div className="theme-row">
          <p className="muted">
            {theme === 'dark' ? 'Тёмная тема включена' : 'Светлая тема включена'}
          </p>
          <GlassButton icon={theme === 'dark' ? <Sun /> : <Moon />} onClick={() => { toggleTheme(); setTick((t) => t + 1) }}>
            {theme === 'dark' ? 'Светлая' : 'Тёмная'}
          </GlassButton>
        </div>
      </motion.section>

      <motion.section className="profile-card" variants={itemVariants}>
        <h2>
          <Users size={18} aria-hidden="true" />
          Моя группа
        </h2>
        <dl className="profile-facts">
          <div>
            <dt><Hash size={13} aria-hidden="true" /> Группа</dt>
            <dd>{group?.groupName ?? '—'}</dd>
          </div>
          <div>
            <dt><GraduationCap size={14} aria-hidden="true" /> Курс</dt>
            <dd>{group?.courseLabel ?? '—'}</dd>
          </div>
          <div>
            <dt><BookOpen size={13} aria-hidden="true" /> Вуз</dt>
            <dd>{group?.universityName ?? '—'}{group?.faculty ? ` · ${group.faculty}` : ''}</dd>
          </div>
          <div>
            <dt><CalendarDays size={13} aria-hidden="true" /> Формат</dt>
            <dd>Недельное расписание</dd>
          </div>
        </dl>
        <div className="profile-actions" style={{ marginTop: 12 }}>
          {(isAdmin || isLeader) && (
            <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" icon={<Settings2 />} onClick={() => navigate(`/g/${groupId}/admin`)}>
              Панель управления
            </GlassButton>
          )}
          <GlassButton icon={<LogOut />} onClick={async () => { await signOut(); navigate('/', { replace: true }) }}>
            Выйти
          </GlassButton>
        </div>
      </motion.section>

      <motion.section className="profile-card" variants={itemVariants}>
        <h2><Users size={18} aria-hidden="true" /> Все мои группы</h2>
        {memberships.length === 0 ? (
          <p className="muted">Пока нет групп.</p>
        ) : (
          <div className="groups-list">
            {memberships.map((m) => (
              <button
                key={m.groupId} type="button"
                className="group-row"
                onClick={() => navigate(`/g/${m.groupId}`)}
              >
                <span className="group-row-main">
                  <span className="group-row-title">{m.groupId === groupId ? 'Текущая группа' : m.groupId}</span>
                  <span className="group-row-sub">{roleLabel(m.role)}</span>
                </span>
                <span aria-hidden="true">›</span>
              </button>
            ))}
          </div>
        )}
        <div className="landing-actions" style={{ marginTop: 12 }}>
          <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" icon={<Plus />} onClick={() => navigate('/create-group')}>Создать группу</GlassButton>
          <GlassButton onClick={() => navigate('/')}>Вступить по ссылке</GlassButton>
        </div>
      </motion.section>

      <NotificationSettings />
      <InstallHint />
    </motion.div>
  )
}
