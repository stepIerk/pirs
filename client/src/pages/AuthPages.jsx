import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore'
import { Plus, ShieldCheck } from 'lucide-react'
import { Button, Checkbox, Combobox, Glass, Input, Select } from 'glisse'
import { useAuth } from '../context/AuthContext'
import { signInUser, signUpUser, resetPassword, sendVerificationEmail } from '../firebase/auth'
import { db } from '../firebase/config'
import {
  COURSE_LEVELS, createGroup, fetchGroupMeta, joinGroupByInvite, inviteLink, bootstrapLegacyGroupForUser,
} from '../firebase/groups'
import { LEGACY_GROUP_SLUG } from '../firebase/groups'
import universitiesData from '../data/universities.json'
import { facultiesForUniversity } from '../utils/faculties'
import LoadingScreen from '../components/LoadingScreen.jsx'

const UNIVERSITIES = universitiesData.universities ?? []

/* Иконка приложения (π на чёрном) из public/ — логотип лендинга
   и размытый водяной знак на фоне входа/регистрации */
const APP_ICON = `${import.meta.env.BASE_URL}apple-touch-icon.png`

const authErrorText = (err) => {
  switch (err?.code) {
    case 'auth/email-already-in-use': return 'Такой email уже зарегистрирован — войдите.'
    case 'auth/invalid-email': return 'Некорректный email.'
    case 'auth/weak-password': return 'Пароль слишком короткий (минимум 6 символов).'
    case 'auth/invalid-credential': return 'Неверный email или пароль.'
    case 'auth/user-not-found': return 'Пользователь с таким email не найден.'
    case 'auth/too-many-requests': return 'Слишком много попыток. Подождите немного и попробуйте снова.'
    case 'auth/operation-not-allowed': return 'Вход по email сейчас отключён в Firebase Auth.'
    default: return err?.message || 'Что-то пошло не так. Попробуйте ещё раз.'
  }
}

function pendingReturn() {
  try { return sessionStorage.getItem('pendingReturn') } catch { return null }
}

function clearPendingReturn() {
  try { sessionStorage.removeItem('pendingReturn') } catch { /* noop */ }
}

function parseInviteInput(text) {
  const m = String(text ?? '').match(/join\/([^/\s#?]+)\/([^/\s#?]+)/)
  return m ? { groupId: decodeURIComponent(m[1]), token: decodeURIComponent(m[2]) } : null
}

/* ------------------------------- Корень: лендинг / мои группы ------------------------------- */

export function RootGate() {
  const { user, profile, memberships, loading, firebaseReady, isAdmin: isLegacyAdmin, refreshMemberships } = useAuth()
  const navigate = useNavigate()
  const [inviteText, setInviteText] = useState('')
  const [inviteError, setInviteError] = useState('')
  const [groupsMeta, setGroupsMeta] = useState({})
  const [resent, setResent] = useState(false)

  useEffect(() => {
    if (!db || !memberships.length) return
    let cancelled = false
    Promise.all(memberships.map(async (m) => {
      const meta = await fetchGroupMeta(m.groupId).catch(() => null)
      return [m.groupId, meta]
    })).then((pairs) => {
      if (!cancelled) setGroupsMeta(Object.fromEntries(pairs))
    })
    return () => { cancelled = true }
  }, [memberships])

  // Сразу в группу, без экрана «Мои группы»: единственная группа — в неё,
  // несколько — в последнюю посещённую (запоминается в GroupLayout).
  // Экран выбора остаётся только без групп или с несколькими известными.
  useEffect(() => {
    if (loading || !user || !memberships.length) return undefined
    let last = null
    try { last = localStorage.getItem('lastGroupId') } catch { /* noop */ }
    const target = memberships.find((m) => m.groupId === last)?.groupId
      ?? (memberships.length === 1 ? memberships[0].groupId : null)
    if (target) navigate(`/g/${target}`, { replace: true })
    return undefined
  }, [loading, user, memberships, navigate])

  if (loading) return <LoadingScreen />

  if (!firebaseReady) {
    return (
      <div className="wrap">
        <section className="profile-card">
          <h2>Firebase не настроен</h2>
          <p className="muted">Приложение работает только в fallback-режиме. Для входа и групп нужен firebaseConfig.</p>
        </section>
      </div>
    )
  }

  if (!user) {
    return (
      <div className="auth-page landing-page">
        <AuthBg />
        <main className="landing">
          <img className="landing-logo" src={APP_ICON} alt="" />
          <h1>Расписание групп</h1>
          <Glass className="landing-card" style={{ borderRadius: 36 }}>
            <div className="landing-actions-col">
              <Button variant="filled" style={{ width: '100%' }} onClick={() => navigate('/register')}>Регистрация</Button>
              <Button style={{ width: '100%' }} onClick={() => navigate('/login')}>Войти</Button>
              <Button style={{ width: '100%' }} onClick={() => navigate('/test')}>Тест интерфейса</Button>
            </div>
            <section className="landing-invite">
              <h2>Есть ссылка-приглашение?</h2>
              <InviteInput value={inviteText} onChange={setInviteText} error={inviteError} onGo={() => {
                const parsed = parseInviteInput(inviteText)
                if (!parsed) { setInviteError('Не похоже на ссылку-приглашение. Вставьте ссылку целиком.'); return }
                try { sessionStorage.setItem('pendingReturn', `/join/${parsed.groupId}/${parsed.token}`) } catch { /* noop */ }
                navigate('/register')
              }} />
            </section>
          </Glass>
        </main>
      </div>
    )
  }

  return (
    <div className="auth-page">
      <AuthBg />
      <main className="groups-page">
        <Glass className="groups-card" style={{ borderRadius: 36 }}>
          <header className="groups-head">
            <h1>{profile?.displayName ? `Здравствуйте, ${profile.firstName}` : 'Мои группы'}</h1>
            <p className="muted">{user.email}</p>
          </header>

          {!user.emailVerified && (
            <div className="warn-note groups-warn">
              <p>
                <ShieldCheck size={15} aria-hidden="true" /> Подтвердите email по письму — без этого нельзя вступать в группы и загружать файлы.
              </p>
              <Button size="sm" onClick={async () => { await sendVerificationEmail(user); setResent(true) }}>
                {resent ? 'Письмо отправлено ещё раз' : 'Отправить письмо снова'}
              </Button>
            </div>
          )}

          <h2 className="groups-section-title">Мои группы</h2>
          {memberships.length === 0 ? (
            <p className="muted">Групп пока нет</p>
          ) : (
            <div className="groups-list">
              {memberships.map((m) => {
                const meta = groupsMeta[m.groupId]
                return (
                  <button
                    key={m.groupId} type="button" className="group-row"
                    onClick={() => navigate(`/g/${m.groupId}`)}
                  >
                    <span className="group-row-main">
                      <span className="group-row-title">{meta ? `${meta.groupName} · ${meta.universityName}` : m.groupId}</span>
                      <span className="group-row-sub">
                        {meta ? `${meta.courseLabel ?? ''}${meta.faculty ? ` · ${meta.faculty}` : ''} · ` : ''}{roleLabel(m.role)}
                      </span>
                    </span>
                    <span aria-hidden="true">›</span>
                  </button>
                )
              })}
            </div>
          )}
          <div className="groups-create">
            <Button variant="filled" icon={<Plus />} style={{ width: '100%' }} onClick={() => navigate('/create-group')}>Создать группу</Button>
          </div>

          <section className="landing-invite">
            <h2>Вступить по ссылке</h2>
            <InviteInput value={inviteText} onChange={setInviteText} error={inviteError} onGo={() => {
              const parsed = parseInviteInput(inviteText)
              if (!parsed) { setInviteError('Не похоже на ссылку-приглашение. Вставьте ссылку целиком.'); return }
              navigate(`/join/${parsed.groupId}/${parsed.token}`)
            }} />
          </section>

          {isLegacyAdmin && (
            <section className="landing-invite">
              <h2>Старая группа 118</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Создать группу-наследницу старой структуры (данные копируются импортом в панели группы, ничего не удаляется).
              </p>
              <Button
                variant="filled"
                onClick={async () => {
                  const gid = await bootstrapLegacyGroupForUser(user, profile)
                  await refreshMemberships(user.uid)
                  navigate(`/g/${gid}`)
                }}
              >
                Открыть перенесённую группу 118
              </Button>
            </section>
          )}
        </Glass>
      </main>
    </div>
  )
}

function roleLabel(role) {
  return role === 'admin' ? 'Администратор' : role === 'leader' ? 'Староста' : 'Студент'
}

function InviteInput({ value, onChange, error, onGo }) {
  return (
    <form
      className="invite-form"
      onSubmit={(e) => { e.preventDefault(); onGo() }}
    >
      <Input
        type="text" placeholder="Вставьте ссылку-приглашение целиком"
        aria-label="Ссылка-приглашение"
        value={value} onValueChange={onChange}
        style={{ maxWidth: 'none' }}
      />
      {error && <p className="form-error">{error}</p>}
      <Button type="submit" variant="filled" style={{ width: '100%' }}>Перейти по ссылке</Button>
    </form>
  )
}

/* Оболочка входа/регистрации: стеклянная плашка Glisse (дефолтная
   вариантность стекла) поверх цветного фона — оттенки фона те же,
   что кодируют типы пар в дневнике (индиго/бирюза/янтарь).
   Фон помечен data-glisse-backdrop, чтобы стекло его преломляло. */
/* Фон входных экранов: три цветных огня медленно дрейфуют и пульсируют
   (CSS в groups.css). Помечен data-glisse-backdrop — стекло плашек
   преломляет его по краю. В расписании этого фона нет. */
function AuthBg() {
  return (
    <div className="auth-bg" data-glisse-backdrop="" aria-hidden="true">
      <span className="auth-blob auth-blob-indigo" />
      <span className="auth-blob auth-blob-teal" />
      <span className="auth-blob auth-blob-amber" />
    </div>
  )
}

function AuthShell({ title, children }) {
  return (
    <div className="auth-page">
      <AuthBg />
      <Glass className="auth-card" style={{ borderRadius: 36 }}>
        <h1>{title}</h1>
        {children}
      </Glass>
    </div>
  )
}

/* ------------------------------------- Вход ------------------------------------- */

export function LoginPage() {
  const { user, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [resetSent, setResetSent] = useState(false)

  if (!loading && user) {
    const to = location.state?.from || pendingReturn() || '/'
    clearPendingReturn()
    return <Navigate to={to} replace />
  }

  const submit = async (e) => {
    e.preventDefault(); setError(''); setBusy(true)
    try {
      await signInUser(email, password)
      const to = location.state?.from || pendingReturn() || '/'
      clearPendingReturn()
      navigate(to, { replace: true })
    } catch (err) {
      console.error(err); setError(authErrorText(err))
    } finally { setBusy(false) }
  }

  return (
    <AuthShell title="Вход">
      <form className="auth-form" onSubmit={submit}>
        <label className="auth-field">
          <span>Email</span>
          <Input type="email" aria-label="Email" placeholder="you@example.com" value={email} onValueChange={setEmail} required autoComplete="email" />
        </label>
        <label className="auth-field">
          <span>Пароль</span>
          <Input type="password" aria-label="Пароль" value={password} onValueChange={setPassword} required autoComplete="current-password" />
        </label>
        {error && <p className="form-error">{error}</p>}
        {resetSent && <p className="muted">Письмо для сброса пароля отправлено.</p>}
        <div className="auth-actions">
          <Button type="submit" variant="filled" loading={busy} style={{ flex: '1 1 150px' }}>Войти</Button>
          <Button
            disabled={busy || !email}
            onClick={async () => {
              try { await resetPassword(email); setResetSent(true) } catch (err) { setError(authErrorText(err)) }
            }}
          >
            Забыли пароль?
          </Button>
        </div>
      </form>
      <p className="muted auth-switch">Нет аккаунта? <Link to="/register">Зарегистрироваться</Link></p>
    </AuthShell>
  )
}

/* ----------------------------------- Регистрация ----------------------------------- */

export function RegisterPage() {
  const { user, profile, loading } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [doneUser, setDoneUser] = useState(false)

  // Уже авторизован, но без профиля — дозаполняем ФИО (например, после Google/старой сессии)
  const needsProfile = Boolean(user && !profile && !doneUser)
  if (!loading && user && profile && !doneUser) {
    const to = location.state?.from || pendingReturn() || '/'
    clearPendingReturn()
    return <Navigate to={to} replace />
  }

  const submit = async (e) => {
    e.preventDefault(); setError('')
    if (!firstName.trim() || !lastName.trim()) { setError('Укажите имя и фамилию — они нужны группе для списка участников.'); return }
    if (needsProfile) {
      setBusy(true)
      try {
        await setDoc(doc(db, 'users', user.uid), {
          firstName: firstName.trim(), lastName: lastName.trim(),
          displayName: `${firstName.trim()} ${lastName.trim()}`,
          email: user.email, createdAt: serverTimestamp(),
        }, { merge: true })
        setDoneUser(true)
        const to = location.state?.from || pendingReturn() || '/'
        clearPendingReturn()
        navigate(to, { replace: true })
      } catch (err) { console.error(err); setError(authErrorText(err)) } finally { setBusy(false) }
      return
    }
    if (password !== confirm) { setError('Пароли не совпадают.'); return }
    setBusy(true)
    try {
      await signUpUser({ firstName, lastName, email, password })
      setDoneUser(true)
      const to = location.state?.from || pendingReturn() || '/'
      clearPendingReturn()
      navigate(to, { replace: true })
    } catch (err) {
      console.error(err); setError(authErrorText(err))
    } finally { setBusy(false) }
  }

  return (
    <AuthShell title={needsProfile ? 'Укажите имя и фамилию' : 'Регистрация'}>
      <form className="auth-form" onSubmit={submit}>
        <label className="auth-field">
          <span>Имя</span>
          <Input aria-label="Имя" value={firstName} onValueChange={setFirstName} required autoComplete="given-name" />
        </label>
        <label className="auth-field">
          <span>Фамилия</span>
          <Input aria-label="Фамилия" value={lastName} onValueChange={setLastName} required autoComplete="family-name" />
        </label>
        {!needsProfile && (
          <>
            <label className="auth-field">
              <span>Email</span>
              <Input type="email" aria-label="Email" placeholder="you@example.com" value={email} onValueChange={setEmail} required autoComplete="email" />
            </label>
            <label className="auth-field">
              <span>Пароль</span>
              <Input type="password" aria-label="Пароль" value={password} onValueChange={setPassword} required minLength={6} autoComplete="new-password" />
            </label>
            <label className="auth-field">
              <span>Пароль ещё раз</span>
              <Input type="password" aria-label="Пароль ещё раз" value={confirm} onValueChange={setConfirm} required minLength={6} autoComplete="new-password" />
            </label>
          </>
        )}
        {error && <p className="form-error">{error}</p>}
        <div className="auth-actions">
          <Button type="submit" variant="filled" loading={busy} style={{ flex: '1 1 170px' }}>
            {needsProfile ? 'Сохранить' : 'Зарегистрироваться'}
          </Button>
        </div>
      </form>
      <p className="muted auth-switch">Уже есть аккаунт? <Link to="/login">Войти</Link></p>
    </AuthShell>
  )
}

/* -------------------------------- Вступление по инвайту -------------------------------- */

export function JoinPage() {
  const { groupId, token } = useParams()
  const { user, profile, loading, refreshMemberships } = useAuth()
  const navigate = useNavigate()
  const [group, setGroup] = useState(null)
  const [alreadyMember, setAlreadyMember] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [joined, setJoined] = useState(false)

  useEffect(() => {
    if (!groupId) return
    fetchGroupMeta(groupId).then(setGroup).catch(() => setGroup(null))
  }, [groupId])

  useEffect(() => {
    if (!db || !user || !groupId) return
    getDoc(doc(db, 'groups', groupId, 'members', user.uid))
      .then((snap) => setAlreadyMember(snap.exists()))
      .catch(() => {})
  }, [user, groupId])

  if (!loading && !user) {
    try { sessionStorage.setItem('pendingReturn', `/join/${groupId}/${token}`) } catch { /* noop */ }
    return <Navigate to="/register" replace />
  }
  if (!loading && user && !profile) return <Navigate to="/register" replace />

  const join = async () => {
    setError(''); setBusy(true)
    try {
      await joinGroupByInvite({ groupId, inviteToken: token, profile })
      await refreshMemberships(user.uid)
      setJoined(true)
      navigate(`/g/${groupId}`, { replace: true })
    } catch (err) {
      console.error(err)
      setError(err?.code === 'permission-denied'
        ? 'Ссылка недействительна, отозвана или истекла. Попросите новую у админа группы.'
        : authErrorText(err))
    } finally { setBusy(false) }
  }

  return (
    <AuthShell title="Вступление в группу">
      {group ? (
        <>
          <dl className="profile-facts" style={{ marginTop: 16 }}>
            <div><dt>Вуз</dt><dd>{group.universityName}{group.universityCity ? ` · ${group.universityCity}` : ''}</dd></div>
            <div><dt>Группа</dt><dd>{group.groupName}</dd></div>
            <div><dt>Курс</dt><dd>{group.courseLabel ?? group.courseNumber}</dd></div>
            {group.faculty && <div><dt>Факультет</dt><dd>{group.faculty}</dd></div>}
          </dl>
          <p className="muted">
            Вы войдёте как <b>студент</b> от имени {profile?.displayName ?? user?.email}.
          </p>
        </>
      ) : (
        <p className="muted">Загружаем данные группы… Если группа не нашлась, ссылка могла быть изменена.</p>
      )}
      {!user?.emailVerified && user && (
        <p className="form-error">Подтвердите email по письму, затем обновите страницу — без подтверждения вступление запрещено.</p>
      )}
      {error && <p className="form-error">{error}</p>}
      {alreadyMember || joined ? (
        <div className="landing-actions" style={{ marginTop: 16 }}>
          <Button variant="filled" onClick={() => navigate(`/g/${groupId}`)}>
            Открыть группу
          </Button>
        </div>
      ) : (
        <div className="landing-actions" style={{ marginTop: 16 }}>
          <Button
            variant="filled" loading={busy} disabled={!group || !user?.emailVerified}
            onClick={join}
          >
            Вступить в группу
          </Button>
          <Button onClick={() => navigate('/')}>К списку моих групп</Button>
        </div>
      )}
    </AuthShell>
  )
}

/* ----------------------------------- Создание группы ----------------------------------- */

export function CreateGroupPage() {
  const { user, profile, loading, refreshMemberships } = useAuth()
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [university, setUniversity] = useState(null)
  const [customUni, setCustomUni] = useState('')
  const [customMode, setCustomMode] = useState(false)
  const [courseLevelId, setCourseLevelId] = useState('bachelor')
  const [courseNumber, setCourseNumber] = useState(1)
  const [groupName, setGroupName] = useState('')
  const [faculty, setFaculty] = useState('')
  const [facultyId, setFacultyId] = useState('')
  const [rosterText, setRosterText] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState(null)

  const results = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/ё/g, 'е')
    if (q.length < 2) return []
    return UNIVERSITIES.filter((u) => u.name.toLowerCase().replace(/ё/g, 'е').includes(q)
      || u.city.toLowerCase().replace(/ё/g, 'е').includes(q)).slice(0, 12)
  }, [query])

  if (!loading && !user) {
    try { sessionStorage.setItem('pendingReturn', '/create-group') } catch { /* noop */ }
    return <Navigate to="/register" replace />
  }
  if (!loading && user && !profile) return <Navigate to="/register" replace />

  const submit = async (e) => {
    e.preventDefault(); setError('')
    const uni = customMode
      ? { id: null, name: customUni.trim(), city: '' }
      : university
    if (!uni?.name) { setError('Выберите вуз из списка или укажите вручную.'); return }
    if (!groupName.trim()) { setError('Укажите название группы, например 118.'); return }
    const facultyOptions = facultiesForUniversity(customMode ? null : uni.id)
    const selectedFaculty = facultyOptions.find((f) => f.id === facultyId) ?? null
    if (facultyOptions.length && !selectedFaculty) { setError('Выберите факультет из списка.'); return }
    setBusy(true)
    try {
      const rosterNames = rosterText.split('\n').map((s) => s.trim()).filter(Boolean)
      const result = await createGroup({
        user, profile, university: uni, courseLevelId,
        courseNumber: Number(courseNumber), groupName, faculty: selectedFaculty ?? faculty, rosterNames,
      })
      await refreshMemberships(user.uid)
      setCreated(result)
    } catch (err) {
      console.error(err); setError(authErrorText(err))
    } finally { setBusy(false) }
  }

  if (created) {
    const link = inviteLink(created.groupId, created.inviteToken)
    return (
      <AuthShell title="Группа создана">
        <p className="muted">
          Вы — администратор группы. Отправьте эту ссылку одногруппникам: по ней они
          зарегистрируются и вступят студентами.
        </p>
        <div className="link-box">{link}</div>
        <div className="landing-actions" style={{ marginTop: 16 }}>
          <Button
            onClick={() => { navigator.clipboard?.writeText(link).catch(() => {}) }}
          >
            Скопировать ссылку
          </Button>
          <Button variant="filled" onClick={() => navigate(`/g/${created.groupId}`)}>
            Открыть группу · заполнить расписание
          </Button>
        </div>
      </AuthShell>
    )
  }

  return (
    <AuthShell title="Создание группы">
      {!user?.emailVerified && user && (
        <p className="form-error" style={{ marginTop: 12 }}>Подтвердите email — без этого правила не разрешают создать группу.</p>
      )}
      <form className="auth-form" onSubmit={submit}>
        <label className="auth-field">
          <span>Вуз</span>
          {/* Текст поля не контролируем: Glisse сам ставит в поле label
              выбранного пункта. Label обязан быть просто названием вуза —
              с суффиксом города выбор тут же сбрасывался (нет пункта
              с таким label в отфильтрованном списке → пустой текст).
              Очистка поля сам Combobox сообщает onValueChange(null). */}
          {!customMode && (
            <Combobox
              aria-label="Вуз"
              placeholder="Начните вводить название или город"
              items={results.map((u) => ({ value: String(u.id), label: u.name }))}
              filter={() => true}
              empty={query.trim().length >= 2 ? 'Ничего не найдено' : 'Введите хотя бы 2 символа'}
              value={university ? String(university.id) : null}
              onInputValueChange={setQuery}
              onValueChange={(v) => {
                if (v == null) { setUniversity(null); setFacultyId(''); return }
                const u = UNIVERSITIES.find((x) => String(x.id) === v)
                if (u) { setUniversity(u); setQuery(u.name); setFacultyId('') }
              }}
            />
          )}
          {customMode && (
            <Input aria-label="Вуз вручную" value={customUni} onValueChange={setCustomUni} placeholder="Полное название вуза вручную" />
          )}
        </label>
        <label className="auth-check-row">
          <Checkbox aria-label="Вуза нет в списке" checked={customMode} onCheckedChange={setCustomMode} />
          Вуза нет в списке
        </label>
        <label className="auth-field">
          <span>Уровень образования</span>
          <Select
            aria-label="Уровень образования"
            value={courseLevelId}
            onValueChange={setCourseLevelId}
            items={COURSE_LEVELS.map((l) => ({ value: l.id, label: l.label }))}
          />
        </label>
        <label className="auth-field">
          <span>Курс</span>
          <Select
            aria-label="Курс"
            value={String(courseNumber)}
            onValueChange={(v) => setCourseNumber(Number(v))}
            items={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} курс` }))}
          />
        </label>
        <label className="auth-field">
          <span>Группа</span>
          <Input aria-label="Группа" value={groupName} onValueChange={setGroupName} placeholder="Например: 118" required />
        </label>
        {facultiesForUniversity(customMode ? null : university?.id).length ? (
          <label className="auth-field">
            <span>Факультет (обязательно)</span>
            <Select
              aria-label="Факультет"
              value={facultyId}
              onValueChange={setFacultyId}
              required
              items={[
                { value: '', label: 'Выберите факультет' },
                ...facultiesForUniversity(university?.id).map((f) => ({
                  value: f.id,
                  label: `${f.name}${f.short && f.short !== f.name ? ` (${f.short})` : ''}`,
                })),
              ]}
            />
          </label>
        ) : (
          <label className="auth-field">
            <span>Факультет / институт (необязательно)</span>
            <Input aria-label="Факультет" value={faculty} onValueChange={setFaculty} placeholder="Например: ВМК" />
          </label>
        )}
        <label className="auth-field">
          <span>Список студентов для посещаемости (необязательно, по одному на строку)</span>
          <Glass className="glass-wrap" style={{ borderRadius: 20 }}>
            <textarea rows={5} value={rosterText} onChange={(e) => setRosterText(e.target.value)} placeholder={'Иванов Иван Иванович\nПетрова Анна Сергеевна'} aria-label="Список студентов для посещаемости" />
          </Glass>
        </label>
        {error && <p className="form-error">{error}</p>}
        <div className="auth-actions">
          <Button type="submit" variant="filled" loading={busy} disabled={!user?.emailVerified} style={{ flex: '1 1 160px' }}>
            Создать группу
          </Button>
          <Button onClick={() => navigate('/')}>Отмена</Button>
        </div>
        {created?.groupId === LEGACY_GROUP_SLUG && <span className="muted">legacy</span>}
      </form>
    </AuthShell>
  )
}
