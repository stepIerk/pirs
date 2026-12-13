import { useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { GlassButton } from '@/components/liquid-glass'
import { Switch } from '@/components/liquid-glass/controls/Switch'
import { useAuth } from '../context/AuthContext'
import { useGroup } from '../context/GroupContext'
import { saveNotificationPrefs } from '../firebase/data'
import { DEFAULT_NOTIF_PREFS } from '../firebase/groups'
import { enablePush, disablePush, getStoredPushToken, storePushToken, pushSupported, pushConfigured } from '../firebase/messaging'

const PREF_ROWS = [
  { id: 'homework', label: 'Новое домашнее задание' },
  { id: 'schedule', label: 'Изменения расписания' },
  { id: 'notes', label: 'Новые конспекты' },
  { id: 'links', label: 'Новые ссылки в материалах' },
  { id: 'attendance', label: 'Отметки посещаемости' },
]

/**
 * Настройки уведомлений участника в текущей группе:
 * - тумблеры ленты по типам событий (member.notifPrefs),
 * - push на этом устройстве (FCM-токен в users/{uid}/devices).
 */
export default function NotificationSettings() {
  const { user } = useAuth()
  const { groupId, member } = useGroup()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const prefs = { ...DEFAULT_NOTIF_PREFS, ...(member?.notifPrefs ?? {}) }
  const permission = typeof Notification !== 'undefined' ? Notification.permission : 'default'

  const togglePref = async (id, value) => {
    if (!user || !groupId) return
    setError('')
    try {
      await saveNotificationPrefs(groupId, user.uid, { ...prefs, [id]: value })
    } catch (err) {
      console.error(err)
      setError('Не удалось сохранить настройку. Попробуйте ещё раз.')
    }
  }

  const onEnablePush = async () => {
    if (!user) return
    setBusy(true); setError(''); setMessage('')
    try {
      const token = await enablePush(user.uid)
      storePushToken(token)
      setMessage('Push включён на этом устройстве.')
    } catch (err) {
      console.error(err)
      setError(err.message || 'Не удалось включить push.')
    } finally { setBusy(false) }
  }

  const onDisablePush = async () => {
    if (!user) return
    setBusy(true); setError(''); setMessage('')
    try {
      await disablePush(user.uid, getStoredPushToken())
      setMessage('Push выключен на этом устройстве. Лента в приложении продолжит работать.')
    } catch (err) {
      console.error(err); setError('Не удалось выключить push.')
    } finally { setBusy(false) }
  }

  return (
    <section className="profile-card">
      <h2><Bell size={18} aria-hidden="true" /> Уведомления</h2>
      <p className="muted">
        Лента работает сразу после вступления в группу. Push присылается, только если
        разрешить уведомления для этого устройства и не выключить тип ниже.
      </p>

      {PREF_ROWS.map((row) => (
        <div className="prefs-row" key={row.id}>
          <span>{row.label}</span>
          <Switch
            aria-label={row.label}
            label=""
            color="#1e8a6b"
            checked={Boolean(prefs[row.id])}
            onChange={(checked) => togglePref(row.id, checked)}
          />
        </div>
      ))}

      <div className="prefs-row">
        <span>
          Push на этом устройстве
          <span className="muted" style={{ display: 'block', fontSize: 13 }}>
            {permission === 'granted' ? 'Разрешение выдано' : permission === 'denied' ? 'Разрешение запрещено браузером' : 'Разрешение ещё не запрашивалось'}
            {!pushConfigured() ? ' · серверный ключ ещё не настроен' : ''}
            {!pushSupported() ? ' · браузер не поддерживает' : ''}
          </span>
        </span>
        {getStoredPushToken() ? (
          <GlassButton icon={<BellOff />} disabled={busy} onClick={onDisablePush}>Выключить</GlassButton>
        ) : (
          <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" icon={<Bell />} disabled={busy} onClick={onEnablePush}>Включить</GlassButton>
        )}
      </div>

      {message && <p className="muted">{message}</p>}
      {error && <p className="form-error">{error}</p>}
      <p className="muted">
        На iPhone push работает после установки приложения на экран «Домой» (iOS 16.4 и новее).
      </p>
    </section>
  )
}
