import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ShieldCheck, Trash2 } from 'lucide-react'
import LoadingScreen from '../components/LoadingScreen.jsx'
import { useAuth } from '../context/AuthContext'
import { useGroup } from '../context/GroupContext'
import { signOut } from '../firebase/auth'
import {
  useScheduleData, useMembersLive, useRoster,
  saveTemplateDay, importTemplateFromJson,
  saveDayOverride, deleteDayOverride, saveGroupMeta, deleteGroup,
} from '../firebase/data'
import {
  setMemberRole, removeMember, addRosterNames, removeRosterEntry,
  fetchInvite, rotateInvite, revokeInvite, inviteLink,
  importLegacy118, LEGACY_GROUP_SLUG,
} from '../firebase/groups'
import DayEditor from '../components/DayEditor.jsx'
import AttendanceTab from '../components/AttendanceTab.jsx'
import AdminTabBar from '../components/AdminTabBar.jsx'
import { dayMeta } from '../utils/scheduleModel'
import { GlassButton, GlassCard, GlassTabs } from '@/components/liquid-glass'
import { GlassDateReel } from '@/components/liquid-glass/glass-date-reel'
import { GlassSelect } from '@/components/liquid-glass/glass-select'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { askConfirm } from '../components/ConfirmDialog.jsx'
import { facultiesForUniversity, facultyByNameOrShort } from '../utils/faculties'
import { useForceRepaint } from '../utils/useForceRepaint'
import { WEEK_KEYS, DAY_LABELS, WEEKDAY_TITLES, todayISO, formatRuDate, weekdayKeyOf } from '../utils/dates'

/* --------------------------- Нет прав --------------------------- */

function NotAdmin({ user, isLeader, role }) {
  const { groupId } = useGroup()
  const navigate = useNavigate()
  return (
    <div className="admin-card">
      {isLeader ? (
        <>
          <h1>Вы вошли как староста</h1>
          <p>
            Староста может <b>удалять конспекты и ДЗ</b> группы — прямо на страницах уроков
            (кнопка <code>×</code>). Расписание и посещаемость меняются только администратором.
          </p>
          <div className="day-editor-actions">
            <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" onClick={() => navigate(`/g/${groupId}`)}>К расписанию</GlassButton>
            <GlassButton onClick={() => signOut()}>Выйти</GlassButton>
          </div>
        </>
      ) : (
        <>
          <h1>Нет доступа</h1>
          <p>
            Пользователь <b>{user?.email}</b> состоит в группе как <b>{role ?? 'студент'}</b>.
            Панель управления доступна только администратору этой группы.
          </p>
          <div className="day-editor-actions">
            <GlassButton onClick={() => signOut()}>Выйти</GlassButton>
            <GlassButton onClick={() => navigate(`/g/${groupId}`)}>К расписанию</GlassButton>
          </div>
        </>
      )}
    </div>
  )
}

/* ------------------------- Вкладка: группа ------------------------- */

function GroupTab() {
  const { user, refreshMemberships } = useAuth()
  const navigate = useNavigate()
  const { groupId, group } = useGroup()
  const members = useMembersLive()
  const roster = useRoster()
  const [invite, setInvite] = useState(null)
  const [rosterText, setRosterText] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    fetchInvite(groupId).then(setInvite).catch(() => setInvite(null))
  }, [groupId])

  const run = async (fn, okText) => {
    setBusy(true); setError(''); setMessage('')
    try {
      await fn()
      if (okText) setMessage(okText)
    } catch (err) {
      console.error(err); setError(err.message || 'Не удалось выполнить действие')
    } finally { setBusy(false) }
  }

  const adminCount = members.filter((m) => m.role === 'admin').length
  const inviteValid = invite && !invite.revokedAt
  const link = inviteValid ? inviteLink(groupId, invite.token) : null

  const changeRole = (member, role) => {
    if (member.uid === user?.uid && role !== 'admin' && adminCount <= 1) {
      setError('Нельзя понизить самого себя: в группе должен остаться хотя бы один администратор.')
      return
    }
    run(() => setMemberRole(groupId, member.uid, role), 'Роль обновлена')
  }

  const remove = async (member) => {
    if (member.uid === user?.uid) { setError('Нельзя удалить самого себя из группы.'); return }
    if (member.role === 'admin' && adminCount <= 1) { setError('Нельзя удалить последнего администратора группы.'); return }
    if (!(await askConfirm(`Убрать ${member.displayName ?? member.email} из группы?`, 'Убрать'))) return
    run(() => removeMember(groupId, member.uid), 'Участник удалён')
  }

  return (
    <div>
      <div className="admin-card">
        <h2>Ссылка-приглашение</h2>
        <p className="muted">
          По этой ссылке студенты регистрируются (имя и фамилия обязательны) и вступают в группу.
          Отзыв или перевыпуск мгновенно делает старую ссылку недействительной.
        </p>
        {link ? (
          <>
            <div className="link-box">{link}</div>
            <div className="day-editor-actions">
              <GlassButton disabled={busy} onClick={() => navigator.clipboard?.writeText(link).catch(() => {})}>
                Скопировать
              </GlassButton>
              <GlassButton disabled={busy} onClick={async () => { if (!(await askConfirm('Перевыпустить ссылку? Старая перестанет работать.', 'Перевыпустить'))) return; run(async () => { await rotateInvite(groupId); setInvite(await fetchInvite(groupId)) }, 'Ссылка перевыпущена') }}>
                Перевыпустить
              </GlassButton>
              <GlassButton material="tinted" className="bg-red-600 text-white" disabled={busy} onClick={async () => { if (!(await askConfirm('Отозвать ссылку-приглашение?', 'Отозвать'))) return; run(async () => { await revokeInvite(groupId); setInvite(await fetchInvite(groupId)) }, 'Ссылка отозвана') }}>
                Отозвать
              </GlassButton>
            </div>
          </>
        ) : (
          <div className="day-editor-actions">
            <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" disabled={busy} onClick={() => run(async () => { await rotateInvite(groupId); setInvite(await fetchInvite(groupId)) }, 'Ссылка создана')}>
              Создать ссылку-приглашение
            </GlassButton>
          </div>
        )}
      </div>

      <div className="admin-card">
        <h2>Участники ({members.length})</h2>
        {members.length === 0 ? <p className="muted">Пока никого нет — разошлите ссылку-приглашение.</p> : (
          <div className="groups-list">
            {members.map((m) => (
              <div key={m.uid} className="prefs-row">
                <span>
                  <b>{m.displayName ?? m.email}</b>
                  <span className="muted" style={{ display: 'block', fontSize: 13 }}>{m.email}</span>
                </span>
                <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <GlassSelect
                    label={`Роль: ${m.displayName ?? m.email}`}
                    className="w-44 [&>label]:sr-only"
                    value={m.role ?? 'student'} disabled={busy}
                    onValueChange={(role) => { if (role) changeRole(m, role) }}
                    options={[
                      { value: 'student', label: 'Студент' },
                      { value: 'leader', label: 'Староста' },
                      { value: 'admin', label: 'Администратор' },
                    ]}
                  />
                  {m.uid !== user?.uid && (
                    <GlassButton material="tinted" className="bg-red-600 text-white" size="sm" disabled={busy} onClick={() => remove(m)}>Убрать</GlassButton>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="admin-card">
        <h2>Список группы для посещаемости ({roster.length})</h2>
        <p className="muted">Имена из списка показываются во вкладке «Отметки». Участники с аккаунтами добавляются сюда вручную или автоматически не привязываются.</p>
        <label className="field">
          <span>Добавить (по одному на строку)</span>
          <GlassCard optics={{ dark: { borderAlpha: 0.22 } }} className="glass-wrap rounded-2xl">
            <textarea rows={4} value={rosterText} onChange={(e) => setRosterText(e.target.value)} placeholder={'Иванов Иван Иванович\nПетрова Анна Сергеевна'} aria-label="Добавить студентов по одному на строку" />
          </GlassCard>
        </label>
        <div className="day-editor-actions">
          <GlassButton
            material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" disabled={busy || !rosterText.trim()}
            onClick={() => run(async () => { await addRosterNames(groupId, rosterText.split('\n')); setRosterText('') }, 'Список обновлён')}
          >
            Добавить
          </GlassButton>
        </div>
        {roster.length > 0 && (
          <div className="groups-list" style={{ marginTop: 10 }}>
            {roster.map((r) => (
              <div key={r.id} className="prefs-row">
                <span>{r.fullName}</span>
                <GlassButton size="sm" disabled={busy} onClick={() => run(() => removeRosterEntry(groupId, r.id))}>Удалить</GlassButton>
              </div>
            ))}
          </div>
        )}
      </div>

      {groupId === LEGACY_GROUP_SLUG && (
        <div className="admin-card">
          <h2>Импорт данных старой группы 118</h2>
          <p className="muted">
            Копирует расписание, ДЗ, конспекты, ссылки и посещаемость из старых коллекций в эту группу.
            <b> Ничего не удаляется и не перемещается:</b> старые документы и файлы Yandex остаются на месте,
            ссылки на файлы сохраняются как есть. Повторный запуск безопасен (те же документы).
          </p>
          <GlassButton
            material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" disabled={busy}
            onClick={async () => { if (!(await askConfirm('Скопировать данные старой группы 118 в эту группу? Старые данные не будут изменены.', 'Скопировать'))) return; run(async () => {
              const report = await importLegacy118(groupId)
              setMessage(`Импорт завершён: ${JSON.stringify(report)}`)
            }) }}
          >
            Скопировать данные старой группы
          </GlassButton>
          {group?.legacy && <p className="muted">Группа является наследницей старой группы 118.</p>}
        </div>
      )}

      <div className="admin-card danger-card">
        <h2><Trash2 size={17} aria-hidden="true" /> Удаление группы</h2>
        <p className="muted">
          Безвозвратно удаляет группу целиком: участников, расписание, домашние задания,
          конспекты, ссылки, посещаемость и все файлы группы в хранилище. Студенты сразу
          потеряют доступ, ссылка-приглашение перестанет работать, адрес группы
          освободится. Восстановить группу будет нельзя.
        </p>
        <GlassButton
          material="tinted"
          className="bg-red-600 text-white"
          icon={<Trash2 />}
          disabled={busy}
          onClick={async () => {
            const name = group?.groupName ?? groupId
            if (!(await askConfirm(`Удалить группу «${name}» безвозвратно? Все данные и файлы группы будут удалены.`, 'Удалить группу'))) return
            run(async () => {
              const idToken = await user.getIdToken()
              await deleteGroup(groupId, { idToken })
              // Своё зеркало уже удалено внутри deleteGroup — перечитываем
              // членства, чтобы «/» не автовыбрал только что удалённую группу.
              await refreshMemberships(user.uid).catch(() => {})
              navigate('/', { replace: true })
            }, 'Группа удалена')
          }}
        >
          Удалить группу
        </GlassButton>
      </div>

      {message && <p className="muted">{message}</p>}
      {error && <p className="form-error">{error}</p>}
    </div>
  )
}

/* -------------------- Вкладка: шаблон недели -------------------- */

function MetaForm({ template, group, saving, onSave }) {
  const [meta, setMeta] = useState({
    groupName: group?.groupName ?? template.group ?? '',
    courseLabel: group?.courseLabel ?? template.course ?? '',
    title: template.title ?? '',
    faculty: group?.faculty ?? '',
    facultyId: group?.facultyId ?? facultyByNameOrShort(group?.universityId, group?.faculty ?? '')?.id ?? null,
  })

  return (
    <div className="admin-form meta-form">
      <label className="field">
        <span>Группа</span>
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" aria-label="Группа" value={meta.groupName} onValueChange={(v) => setMeta({ ...meta, groupName: v })} />
      </label>
      <label className="field field-wide">
        <span>Заголовок</span>
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" aria-label="Заголовок" value={meta.title} onValueChange={(v) => setMeta({ ...meta, title: v })} />
      </label>
      <label className="field field-wide">
        <span>Курс / подзаголовок</span>
        <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" aria-label="Курс" value={meta.courseLabel} onValueChange={(v) => setMeta({ ...meta, courseLabel: v })} />
      </label>
      {facultiesForUniversity(group?.universityId).length ? (
        <div className="field">
          <GlassSelect
            label="Факультет"
            className="w-full"
            value={facultyByNameOrShort(group.universityId, meta.faculty)?.id ?? meta.faculty}
            onValueChange={(value) => {
              const v = value ?? ''
              const f = facultiesForUniversity(group.universityId).find((x) => x.id === v)
              setMeta({ ...meta, faculty: f ? f.name : v, facultyId: f?.id ?? null })
            }}
            options={[
              ...(meta.faculty && !facultyByNameOrShort(group.universityId, meta.faculty)
                ? [{ value: meta.faculty, label: `${meta.faculty} (текущий)` }]
                : []),
              { value: '', label: 'Не указан' },
              ...facultiesForUniversity(group.universityId).map((f) => ({
                value: f.id,
                label: `${f.name}${f.short && f.short !== f.name ? ` (${f.short})` : ''}`,
              })),
            ]}
          />
        </div>
      ) : (
        <label className="field">
          <span>Факультет</span>
          <GlassInput optics={{ shadow: 0.65, shadowSoftness: 2 }} className="w-full" aria-label="Факультет" value={meta.faculty} onValueChange={(v) => setMeta({ ...meta, faculty: v })} />
        </label>
      )}
      <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" disabled={saving} style={{ alignSelf: 'flex-start' }} onClick={() => onSave(meta)}>
        Сохранить
      </GlassButton>
    </div>
  )
}

function TemplateTab() {
  const { template } = useScheduleData()
  const { groupId, group } = useGroup()
  const [dayKey, setDayKey] = useState('mon')
  const [saving, setSaving] = useState(false)
  useForceRepaint(template)

  const day = template.days?.[dayKey] ?? {
    label: DAY_LABELS[dayKey],
    title: WEEKDAY_TITLES[dayKey],
    lessons: [],
  }

  const saveDay = async (lessons) => {
    setSaving(true)
    try {
      await saveTemplateDay(dayKey, {
        label: day.label || DAY_LABELS[dayKey],
        title: day.title || WEEKDAY_TITLES[dayKey],
        lessons,
      })
    } finally { setSaving(false) }
  }

  const saveMeta = async (meta) => {
    setSaving(true)
    try { await saveGroupMeta(groupId, meta) } finally { setSaving(false) }
  }

  const runImport = async () => {
    const text = groupId === LEGACY_GROUP_SLUG
      ? 'Перезаписать шаблон расписания исходным файлом старой группы?'
      : 'Сбросить шаблон недели к пустому? Текущие пары будут удалены.'
    if (!(await askConfirm(text, groupId === LEGACY_GROUP_SLUG ? 'Восстановить' : 'Сбросить'))) return
    setSaving(true)
    try { await importTemplateFromJson() } finally { setSaving(false) }
  }

  return (
    <div>
      <div className="admin-card">
        <h2>Метаданные</h2>
        <MetaForm
          key={`${group?.groupName}|${group?.courseLabel}|${template.title}|${group?.faculty}`}
          template={template}
          group={group}
          saving={saving}
          onSave={saveMeta}
        />
        {group?.universityName && <p className="muted">Вуз: {group.universityName}{group.universityCity ? ` · ${group.universityCity}` : ''} (изменяется при создании группы; для смены — пересоздайте группу или напишите администратору сервиса)</p>}
      </div>

      <div className="admin-card">
        <h2>Шаблон недели</h2>
        <div className="admin-tabs">
          <GlassTabs
            aria-label="День недели"
            className="w-full [&>*]:flex-1"
            options={WEEK_KEYS.map((k) => ({ value: k, label: DAY_LABELS[k] }))}
            value={dayKey}
            onValueChange={setDayKey}
          />
        </div>
        <p className="muted">Шаблон применяется ко всем неделям, где нет переопределения конкретной даты.</p>
        <p className="muted">{dayMeta(day)}</p>
        <DayEditor key={dayKey} initial={day.lessons ?? []} onSave={saveDay} saving={saving} />
      </div>

      <div className="admin-card">
        <h2>Сброс шаблона</h2>
        <GlassButton disabled={saving} onClick={runImport}>
          {groupId === LEGACY_GROUP_SLUG ? 'Восстановить шаблон из старой группы' : 'Сбросить к пустому шаблону'}
        </GlassButton>
      </div>
    </div>
  )
}

/* -------------- Вкладка: расписание на конкретную дату -------------- */

function DateTab() {
  const { template, overrides } = useScheduleData()
  const { user } = useAuth()
  const [date, setDate] = useState(todayISO())
  const [emptyMode, setEmptyMode] = useState(false)
  const [saving, setSaving] = useState(false)
  useForceRepaint(overrides)

  const override = overrides[date]
  const key = weekdayKeyOf(date)
  const baseLessons = template.days?.[key]?.lessons ?? []
  const currentLessons = override?.lessons ?? baseLessons

  const pickDate = (iso) => { setDate(iso); setEmptyMode(false) }

  const save = async (lessons) => {
    setSaving(true)
    try { await saveDayOverride(date, lessons, user?.email) } finally { setSaving(false) }
  }

  const remove = async () => {
    if (!(await askConfirm(`Убрать переопределение на ${formatRuDate(date)}? Вернётся шаблон недели.`, 'Убрать'))) return
    setSaving(true)
    try { await deleteDayOverride(date) } finally { setSaving(false) }
  }

  return (
    <div className="admin-card">
      <h2>Расписание на конкретную дату</h2>
      <p className="muted">Нужно, когда конкретный день отличается от обычной недели. Переопределение полностью заменяет пары на эту дату.</p>
      <div className="admin-form admin-form-row">
        <div className="field">
          <span>Дата</span>
          <GlassDateReel mode="date" aria-label="Дата" value={date} onValueChange={(v) => { if (v) pickDate(v) }} />
        </div>
        {override && <span className="override-chip">есть переопределение</span>}
      </div>
      <h3>Уже есть на {formatRuDate(date)}{override ? ' (переопределение)' : ' (шаблон)'}</h3>
      <ul className="day-preview">
        {currentLessons.map((l, i) => (
          <li key={`preview-${i}`}>
            <span className="day-preview-time">{l.start}–{l.end}</span>
            <span className="day-preview-subject">{l.empty ? l.empty : l.subject}</span>
            <span className="day-preview-pair">{l.pair}</span>
          </li>
        ))}
        {!currentLessons.length && <li className="muted">Пар нет</li>}
      </ul>
      <DayEditor
        key={`${date}-${override ? 'ov' : 'tpl'}${emptyMode ? '-empty' : ''}`}
        initial={emptyMode ? [] : (override?.lessons ?? baseLessons)}
        onSave={save}
        saving={saving}
      />
      <div className="day-editor-actions">
        {!emptyMode && (
          <GlassButton onClick={() => setEmptyMode(true)}>Начать с пустого дня</GlassButton>
        )}
        {override && (
          <GlassButton material="tinted" className="bg-red-600 text-white" disabled={saving} onClick={remove}>
            Убрать переопределение (вернуть шаблон)
          </GlassButton>
        )}
      </div>
    </div>
  )
}

/* --------------------------- Панель --------------------------- */

function AdminPanel() {
  const { user } = useAuth()
  const { groupId } = useGroup()
  const navigate = useNavigate()
  const [tab, setTab] = useState('template')

  return (
    <div>
      <div className="admin-topbar">
        <span className="page-head-icon" aria-hidden="true"><ShieldCheck /></span>
        <div className="page-head-text">
          <h1>Админ-панель</h1>
          <p>{user.email}</p>
        </div>
        <div className="admin-user">
          <GlassButton onClick={() => navigate(`/g/${groupId}`)}>К расписанию</GlassButton>
        </div>
      </div>
      {tab === 'template' && <div className="admin-composite"><TemplateTab /></div>}
      {tab === 'date' && <div className="admin-composite"><DateTab /></div>}
      {tab === 'attendance' && <div className="admin-composite"><AttendanceTab /></div>}
      {tab === 'group' && <div className="admin-composite"><GroupTab /></div>}
      <AdminTabBar tab={tab} onChange={setTab} />
    </div>
  )
}

export default function AdminPage() {
  const { user, loading } = useAuth()
  const { isAdmin, isLeader, role, loading: groupLoading } = useGroup()
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setReady(true), 300)
    return () => clearTimeout(t)
  }, [])
  useForceRepaint(loading)
  useForceRepaint(user)
  useForceRepaint(groupLoading)

  if (loading || groupLoading || !ready) {
    return <LoadingScreen />
  }
  if (!user) return <LoadingScreen label="Требуется вход" />
  if (!isAdmin) {
    return <div className="wrap admin-wrap"><NotAdmin user={user} isLeader={isLeader} role={role} /></div>
  }
  return <div className="wrap admin-wrap"><AdminPanel /></div>
}
