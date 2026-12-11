import { useEffect, useMemo, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore'
import { GraduationCap, Plus, Search, ShieldCheck, Users } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { signInUser, signUpUser, resetPassword, sendVerificationEmail } from '../firebase/auth'
import { db } from '../firebase/config'
import {
  COURSE_LEVELS, createGroup, fetchGroupMeta, joinGroupByInvite, inviteLink, bootstrapLegacyGroupForUser,
} from '../firebase/groups'
import { LEGACY_GROUP_SLUG } from '../firebase/groups'
import universitiesData from '../data/universities.json'
import { facultiesForUniversity } from '../utils/faculties'

const UNIVERSITIES = universitiesData.universities ?? []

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

  // Автовход в последнюю группу (запоминается в GroupLayout)
  useEffect(() => {
    if (loading || !user || memberships.length !== 1) return undefined
    let last = null
    try { last = localStorage.getItem('lastGroupId') } catch { /* noop */ }
    if (last && memberships.some((m) => m.groupId === last)) {
      navigate(`/g/${last}`, { replace: true })
    }
    return undefined
  }, [loading, user, memberships, navigate])

  if (loading) return <div className="wrap"><div className="admin-card muted">Загрузка…</div></div>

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
      <div className="wrap">
        <header className="page-head">
          <span className="page-head-icon" aria-hidden="true"><GraduationCap /></span>
          <div className="page-head-text">
            <h1>Расписание группы</h1>
            <p>Пары, домашнее задание, конспекты и посещаемость — своя группа, свои материалы.</p>
          </div>
        </header>
        <section className="profile-card">
          <h2>Начните с регистрации</h2>
          <p className="muted">
            Зарегистрируйтесь с именем и фамилией, затем создайте свою группу
            (вуз, курс и название) или вступите по ссылке-приглашению от одногруппника.
          </p>
          <div className="landing-actions">
            <Link className="btn btn-primary" to="/register">Регистрация</Link>
            <Link className="btn btn-ghost" to="/login">Войти</Link>
            <Link className="btn btn-ghost" to="/test">Тест интерфейса</Link>
          </div>
        </section>
        <section className="profile-card">
          <h2>Есть ссылка-приглашение?</h2>
          <InviteInput value={inviteText} onChange={setInviteText} error={inviteError} onGo={() => {
            const parsed = parseInviteInput(inviteText)
            if (!parsed) { setInviteError('Не похоже на ссылку-приглашение. Вставьте ссылку целиком.'); return }
            try { sessionStorage.setItem('pendingReturn', `/join/${parsed.groupId}/${parsed.token}`) } catch { /* noop */ }
            navigate('/register')
          }} />
        </section>
      </div>
    )
  }

  return (
    <div className="wrap">
      <header className="page-head">
        <span className="page-head-icon" aria-hidden="true"><Users /></span>
        <div className="page-head-text">
          <h1>{profile?.displayName ? `Здравствуйте, ${profile.firstName}` : 'Мои группы'}</h1>
          <p>{user.email}</p>
        </div>
      </header>

      {!user.emailVerified && (
        <section className="profile-card">
          <h2><ShieldCheck size={18} aria-hidden="true" /> Подтвердите email</h2>
          <p className="muted">
            Мы отправили письмо на {user.email}. Без подтверждения нельзя вступать в группы и загружать файлы.
          </p>
          <button type="button" className="btn btn-ghost" onClick={async () => { await sendVerificationEmail(user); setResent(true) }}>
            {resent ? 'Письмо отправлено ещё раз' : 'Отправить письмо снова'}
          </button>
        </section>
      )}

      <section className="profile-card">
        <h2>Мои группы</h2>
        {memberships.length === 0 ? (
          <p className="muted">Вы пока ни в одной группе. Создайте свою или вступите по ссылке-приглашению.</p>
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
        <div className="landing-actions" style={{ marginTop: 12 }}>
          <Link className="btn btn-primary" to="/create-group"><Plus size={16} aria-hidden="true" /> Создать группу</Link>
        </div>
      </section>

      {isLegacyAdmin && (
        <section className="profile-card">
          <h2>Старая группа 118</h2>
          <p className="muted">
            Создать группу-наследницу старой структуры (данные копируются импортом в панели группы, ничего не удаляется).
          </p>
          <button
            type="button" className="btn btn-primary"
            onClick={async () => {
              const gid = await bootstrapLegacyGroupForUser(user, profile)
              await refreshMemberships(user.uid)
              navigate(`/g/${gid}`)
            }}
          >
            Открыть перенесённую группу 118
          </button>
        </section>
      )}

      <section className="profile-card">
        <h2>Вступить по ссылке</h2>
        <InviteInput value={inviteText} onChange={setInviteText} error={inviteError} onGo={() => {
          const parsed = parseInviteInput(inviteText)
          if (!parsed) { setInviteError('Не похоже на ссылку-приглашение. Вставьте ссылку целиком.'); return }
          navigate(`/join/${parsed.groupId}/${parsed.token}`)
        }} />
      </section>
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
      <input
        type="text" placeholder="Вставьте ссылку-приглашение целиком"
        value={value} onChange={(e) => onChange(e.target.value)}
      />
      {error && <p className="form-error">{error}</p>}
      <div><button type="submit" className="btn btn-primary">Перейти по ссылке</button></div>
    </form>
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
    <div className="wrap">
      <section className="profile-card">
        <h2>Вход</h2>
        <form className="admin-form" onSubmit={submit}>
          <label className="field">
            <span>Email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </label>
          <label className="field">
            <span>Пароль</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
          </label>
          {error && <p className="form-error">{error}</p>}
          {resetSent && <p className="muted">Письмо для сброса пароля отправлено.</p>}
          <div className="profile-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Вхожу…' : 'Войти'}</button>
            <button
              type="button" className="btn btn-ghost" disabled={busy || !email}
              onClick={async () => {
                try { await resetPassword(email); setResetSent(true) } catch (err) { setError(authErrorText(err)) }
              }}
            >
              Забыли пароль?
            </button>
          </div>
        </form>
        <p className="muted">Нет аккаунта? <Link to="/register">Зарегистрироваться</Link></p>
      </section>
    </div>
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
    <div className="wrap">
      <section className="profile-card">
        <h2>{needsProfile ? 'Укажите имя и фамилию' : 'Регистрация'}</h2>
        <p className="muted">
          Имя и фамилия обязательны: группа видит вас в списке участников и в посещаемости.
          После регистрации подтвердите email по письму — без этого нельзя вступать в группы.
        </p>
        <form className="admin-form" onSubmit={submit}>
          <label className="field">
            <span>Имя</span>
            <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required autoComplete="given-name" />
          </label>
          <label className="field">
            <span>Фамилия</span>
            <input value={lastName} onChange={(e) => setLastName(e.target.value)} required autoComplete="family-name" />
          </label>
          {!needsProfile && (
            <>
              <label className="field">
                <span>Email</span>
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
              </label>
              <label className="field">
                <span>Пароль</span>
                <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} autoComplete="new-password" />
              </label>
              <label className="field">
                <span>Пароль ещё раз</span>
                <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required minLength={6} autoComplete="new-password" />
              </label>
            </>
          )}
          {error && <p className="form-error">{error}</p>}
          <div className="profile-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Создаём аккаунт…' : needsProfile ? 'Сохранить' : 'Зарегистрироваться'}
            </button>
          </div>
        </form>
        <p className="muted">Уже есть аккаунт? <Link to="/login">Войти</Link></p>
      </section>
    </div>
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
    <div className="wrap">
      <section className="profile-card">
        <h2>Вступление в группу</h2>
        {group ? (
          <>
            <dl className="profile-facts">
              <div><dt>Вуз</dt><dd>{group.universityName}{group.universityCity ? ` · ${group.universityCity}` : ''}</dd></div>
              <div><dt>Группа</dt><dd>{group.groupName}</dd></div>
              <div><dt>Курс</dt><dd>{group.courseLabel ?? group.courseNumber}</dd></div>
              {group.faculty && <div><dt>Факультет</dt><dd>{group.faculty}</dd></div>}
            </dl>
            <p className="muted">
              Вы войдёте как <b>студент</b> от имени {profile?.displayName ?? user?.email}.
              Расписание, ДЗ и материалы группы станут доступны сразу.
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
          <div className="landing-actions">
            <button type="button" className="btn btn-primary" onClick={() => navigate(`/g/${groupId}`)}>
              Открыть группу
            </button>
          </div>
        ) : (
          <div className="landing-actions">
            <button
              type="button" className="btn btn-primary" disabled={busy || !group || !user?.emailVerified}
              onClick={join}
            >
              {busy ? 'Вступаем…' : 'Вступить в группу'}
            </button>
            <Link className="btn btn-ghost" to="/">К списку моих групп</Link>
          </div>
        )}
      </section>
    </div>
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
      <div className="wrap">
        <section className="profile-card">
          <h2>Группа создана</h2>
          <p className="muted">
            Вы — администратор группы. Отправьте эту ссылку одногруппникам: по ней они
            зарегистрируются (имя и фамилия обязательны) и вступят студентами.
          </p>
          <div className="link-box">{link}</div>
          <div className="landing-actions" style={{ marginTop: 12 }}>
            <button
              type="button" className="btn btn-ghost"
              onClick={() => { navigator.clipboard?.writeText(link).catch(() => {}) }}
            >
              Скопировать ссылку
            </button>
            <button type="button" className="btn btn-primary" onClick={() => navigate(`/g/${created.groupId}`)}>
              Открыть группу · заполнить расписание
            </button>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="wrap">
      <section className="profile-card">
        <h2>Создание группы</h2>
        <p className="muted">Вы станете администратором: сможете заполнять расписание и вести посещаемость.</p>
        {!user?.emailVerified && user && (
          <p className="form-error">Подтвердите email — без этого правила не разрешают создать группу.</p>
        )}
        <form className="admin-form" onSubmit={submit}>
          <label className="field">
            <span>Вуз</span>
            {!customMode && !university && (
              <>
                <input
                  type="search" value={query} placeholder="Начните вводить название или город"
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => {}}
                  aria-label="Поиск вуза"
                />
                {results.length > 0 && (
                  <div className="uni-results">
                    {results.map((u) => (
                      <button key={u.id} type="button" className="uni-result" onClick={() => { setUniversity(u); setQuery(''); setFacultyId('') }}>
                        <span>{u.name}</span>
                        <span className="uni-result-city"><Search size={12} aria-hidden="true" /> {u.city} · {u.district}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
            {!customMode && university && (
              <span className="uni-selected">
                <span>{university.name} · {university.city}</span>
                <button type="button" className="btn btn-ghost" onClick={() => { setUniversity(null); setFacultyId('') }}>Изменить</button>
              </span>
            )}
            {customMode && (
              <input value={customUni} onChange={(e) => setCustomUni(e.target.value)} placeholder="Полное название вуза вручную" />
            )}
          </label>
          <label className="field">
            <span>Вуза нет в списке</span>
            <input type="checkbox" checked={customMode} onChange={(e) => setCustomMode(e.target.checked)} />
          </label>
          <label className="field">
            <span>Уровень образования</span>
            <select value={courseLevelId} onChange={(e) => setCourseLevelId(e.target.value)}>
              {COURSE_LEVELS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Курс</span>
            <select value={courseNumber} onChange={(e) => setCourseNumber(e.target.value)}>
              {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} курс</option>)}
            </select>
          </label>
          <label className="field">
            <span>Группа</span>
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Например: 118" required />
          </label>
          {facultiesForUniversity(customMode ? null : university?.id).length ? (
            <label className="field">
              <span>Факультет (обязательно)</span>
              <select value={facultyId} onChange={(e) => setFacultyId(e.target.value)} required>
                <option value="">Выберите факультет</option>
                {facultiesForUniversity(university?.id).map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}{f.short && f.short !== f.name ? ` (${f.short})` : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="field">
              <span>Факультет / институт (необязательно)</span>
              <input value={faculty} onChange={(e) => setFaculty(e.target.value)} placeholder="Например: ВМК" />
            </label>
          )}
          <label className="field">
            <span>Список студентов для посещаемости (необязательно, по одному на строку)</span>
            <textarea rows={5} value={rosterText} onChange={(e) => setRosterText(e.target.value)} placeholder={'Иванов Иван Иванович\nПетрова Анна Сергеевна'} />
          </label>
          {error && <p className="form-error">{error}</p>}
          <div className="profile-actions">
            <button type="submit" className="btn btn-primary" disabled={busy || !user?.emailVerified}>
              {busy ? 'Создаём…' : 'Создать группу'}
            </button>
            <Link className="btn btn-ghost" to="/">Отмена</Link>
          </div>
          {created?.groupId === LEGACY_GROUP_SLUG && <span className="muted">legacy</span>}
        </form>
      </section>
    </div>
  )
}
