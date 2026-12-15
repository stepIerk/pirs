import { HashRouter, Routes, Route, Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { GlassButton } from '@/components/liquid-glass'
import { ConfirmHost } from './components/ConfirmDialog.jsx'
import HomePage from './pages/HomePage.jsx'
import TabBar from './components/TabBar.jsx'
import LoadingScreen from './components/LoadingScreen.jsx'
import { scaleIn } from './utils/anim'
import { useForceRepaint } from './utils/useForceRepaint'
import { useAuth } from './context/AuthContext'
import { GroupProvider, useGroup } from './context/GroupContext'
import { setActiveGroupId, dropStaleMembership, ensureFacultyClaim } from './firebase/data'
import { facultyByNameOrShort } from './utils/faculties'
import { markGroupDead, clearGroupDead, clearLastGroupId } from './utils/deadGroups'
import { LEGACY_GROUP_SLUG } from './firebase/groups'
import { RootGate, LoginPage, RegisterPage, JoinPage, CreateGroupPage } from './pages/AuthPages.jsx'

const HomeworkPage = lazy(() => import('./pages/HomeworkPage.jsx'))
const MaterialsPage = lazy(() => import('./pages/MaterialsPage.jsx'))
const ProfilePage = lazy(() => import('./pages/ProfilePage.jsx'))
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'))
const LessonPage = lazy(() => import('./pages/LessonPage.jsx'))
const NotificationsPage = lazy(() => import('./pages/NotificationsPage.jsx'))
const TestPage = lazy(() => import('./pages/TestPage.jsx'))
const SubjectMaterialsPage = lazy(() => import('./pages/SubjectMaterialsPage.jsx'))
const LibraryPage = lazy(() => import('./pages/LibraryPage.jsx'))
const LibraryMaterialPage = lazy(() => import('./pages/LibraryPage.jsx').then((m) => ({ default: m.LibraryMaterialPage })))
const LibraryUploadPage = lazy(() => import('./pages/LibraryPage.jsx').then((m) => ({ default: m.LibraryUploadPage })))
const LibraryCardsPage = lazy(() => import('./pages/LibraryStudyPages.jsx').then((m) => ({ default: m.LibraryCardsPage })))
const LibrarySubjectPage = lazy(() => import('./pages/LibraryHome.jsx').then((m) => ({ default: m.LibrarySubjectPage })))
const LibraryTestPage = lazy(() => import('./pages/LibraryStudyPages.jsx').then((m) => ({ default: m.LibraryTestPage })))
const LibraryTrainingPage = lazy(() => import('./pages/LibraryStudyPages.jsx').then((m) => ({ default: m.LibraryTrainingPage })))
const LibraryModerationPage = lazy(() => import('./pages/LibraryStudyPages.jsx').then((m) => ({ default: m.LibraryModerationPage })))
const GroupCardsPage = lazy(() => import('./pages/LibraryStudyPages.jsx').then((m) => ({ default: m.GroupCardsPage })))
const GroupTestPage = lazy(() => import('./pages/LibraryStudyPages.jsx').then((m) => ({ default: m.GroupTestPage })))

const delayed = (el) => <Suspense fallback={null}>{el}</Suspense>

/**
 * Обёртка групповых маршрутов /g/:groupId/*.
 * - без входа → /login (с returnTo на эту группу),
 * - без профиля (ФИО) → /register,
 * - не член группы → экран «нет доступа» с подсказкой про инвайт,
 * - член → GroupProvider + Outlet.
 * Ставит activeGroupId для слоя данных и запоминает последнюю группу.
 */
function GroupLayout() {
  const { groupId } = useParams()
  const { user, profile, loading } = useAuth()
  const location = useLocation()

  useEffect(() => {
    setActiveGroupId(groupId)
    // lastGroupId пишет GroupGuard — только когда группа реально открылась,
    // иначе удалённый адрес снова и снова автовыбирается на «/».
    return () => setActiveGroupId(null)
  }, [groupId])

  if (loading) {
    return <LoadingScreen />
  }
  if (!user) {
    try { sessionStorage.setItem('pendingReturn', location.pathname) } catch { /* noop */ }
    return <Navigate to="/login" replace />
  }
  if (!profile) return <Navigate to="/register" replace />

  return (
    <GroupProvider groupId={groupId}>
      <GroupGuard>
        <Outlet />
      </GroupGuard>
    </GroupProvider>
  )
}

function GroupGuard({ children }) {
  const { groupId, group, isMember, loading } = useGroup()
  const { user, memberships, refreshMemberships } = useAuth()
  const navigate = useNavigate()

  // Группа удалена — тупика «Группа не найдена» с петлёй на «/» быть не
  // должно: ставим маяк, чистим зеркало членства и lastGroupId, уходим
  // на экран «мои группы» (вступить по ссылке / создать группу).
  const dead = !loading && !group
  // Группа жива, но членства нет при живом зеркале (исключили админом) —
  // без лечения RootGate снова и снова возвращает сюда из-за зеркала.
  const staleKick = !loading && Boolean(group) && !isMember
    && memberships.some((m) => m.groupId === groupId)

  useEffect(() => {
    if (!dead && !staleKick) return undefined
    let cancelled = false
    if (dead) {
      markGroupDead(groupId)
      clearLastGroupId(groupId)
      try {
        const pending = sessionStorage.getItem('pendingReturn')
        if (pending && pending.startsWith(`/g/${groupId}`)) sessionStorage.removeItem('pendingReturn')
      } catch { /* noop */ }
    }
    ;(async () => {
      const dropped = await dropStaleMembership(groupId)
      if (dropped && memberships.some((m) => m.groupId === groupId)) {
        await refreshMemberships(user.uid).catch(() => {})
      }
      if (!cancelled) navigate('/', { replace: true })
    })()
    return () => { cancelled = true }
  }, [dead, staleKick, groupId, memberships, user, refreshMemberships, navigate])

  // Группа открылась — снимаем маяк (slug мог быть переиспользован
  // новой группой) и запоминаем её как последнюю посещённую.
  // Заодно ставим клейм факультета в профиль (если пуст) — для библиотеки.
  useEffect(() => {
    if (loading || !group || !isMember) return
    clearGroupDead(groupId)
    try { localStorage.setItem('lastGroupId', groupId) } catch { /* noop */ }
    ensureFacultyClaim({
      universityName: group.universityName ?? null,
      faculty: facultyByNameOrShort(group.universityId, group.faculty)?.name ?? group.faculty ?? null,
      universityId: group.universityId ?? null,
    })
  }, [loading, group, isMember, groupId])

  if (loading) return <LoadingScreen label="Загрузка группы" />
  if (dead || staleKick) return <LoadingScreen label="Переход…" />
  if (!isMember) {
    return (
      <div className="wrap">
        <section className="profile-card">
          <h2>Нет доступа к группе</h2>
          <p className="muted">
            Вы вошли как {group.groupName} · {group.universityName}, но не состоите в этой группе.
            Чтобы вступить, откройте ссылку-приглашение от администратора группы целиком.
          </p>
          <div className="landing-actions">
            <GlassButton material="tinted" className="bg-neutral-900 text-white dark:bg-white dark:text-neutral-900" onClick={() => navigate('/')}>К моим группам</GlassButton>
            <GlassButton onClick={() => navigate('/create-group')}>Создать свою группу</GlassButton>
          </div>
          <p className="muted" style={{ marginTop: 10 }}>Адрес группы: /g/{groupId}</p>
        </section>
      </div>
    )
  }
  return children
}

function Shell() {
  const { pathname } = useLocation()
  const inGroup = pathname.startsWith('/g/')
  const hideTabs = !inGroup || pathname.includes('/lesson/') || pathname.includes('/admin')
  useForceRepaint(pathname)
  /* Предзагрузка чанков вкладок в простое: первый переход по таб-бару
     иначе скачивает и парсит код страницы прямо во время полёта линзы —
     она дёргается/замирает посередине. После прогрева переходы мгновенные,
     данные при этом уже отдаёт кэш liveStore (подписки с keep-alive). */
  useEffect(() => {
    if (!inGroup) return undefined
    const warm = () => {
      import('./pages/HomeworkPage.jsx').catch(() => {})
      import('./pages/MaterialsPage.jsx').catch(() => {})
      import('./pages/NotificationsPage.jsx').catch(() => {})
      import('./pages/ProfilePage.jsx').catch(() => {})
      import('./pages/LessonPage.jsx').catch(() => {})
      import('./pages/AdminPage.jsx').catch(() => {})
    }
    if ('requestIdleCallback' in window) {
      const id = window.requestIdleCallback(warm, { timeout: 3000 })
      return () => window.cancelIdleCallback(id)
    }
    const t = setTimeout(warm, 1000)
    return () => clearTimeout(t)
  }, [inGroup])
  const [returnTick, setReturnTick] = useState(0)
  const hiddenAtRef = useRef(0)
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        hiddenAtRef.current = Date.now()
      } else if (hiddenAtRef.current && Date.now() - hiddenAtRef.current >= 1000) {
        hiddenAtRef.current = 0
        setReturnTick((t) => t + 1)
      } else {
        hiddenAtRef.current = 0
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
  return (
    <>
      <motion.div
        className="page-transition"
        key={`${pathname}:${returnTick}`}
        variants={scaleIn}
        initial="hidden"
        animate="show"
      >
        <Routes>
          <Route path="/" element={<RootGate />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/create-group" element={<CreateGroupPage />} />
          <Route path="/join/:groupId/:token" element={<JoinPage />} />
          <Route path="/test" element={delayed(<TestPage />)} />
          <Route path="/library" element={delayed(<LibraryPage />)} />
          <Route path="/library/upload" element={delayed(<LibraryUploadPage />)} />
          <Route path="/library/training" element={delayed(<LibraryTrainingPage />)} />
          <Route path="/library/moderation" element={delayed(<LibraryModerationPage />)} />
          <Route path="/library/subject/:subjectId" element={delayed(<LibrarySubjectPage />)} />
          <Route path="/library/:materialId/cards" element={delayed(<LibraryCardsPage />)} />
          <Route path="/library/:materialId/test" element={delayed(<LibraryTestPage />)} />
          <Route path="/library/:materialId" element={delayed(<LibraryMaterialPage />)} />
          <Route path="/g/:groupId" element={<GroupLayout />}>
            <Route index element={<HomePage />} />
            <Route path="homework" element={delayed(<HomeworkPage />)} />
            <Route path="materials" element={delayed(<MaterialsPage />)} />
            <Route path="materials/study/cards/:fileId" element={delayed(<GroupCardsPage />)} />
            <Route path="materials/study/test/:fileId" element={delayed(<GroupTestPage />)} />
            <Route path="materials/:subjectKey" element={delayed(<SubjectMaterialsPage />)} />
            <Route path="notifications" element={delayed(<NotificationsPage />)} />
            <Route path="profile" element={delayed(<ProfilePage />)} />
            <Route path="admin" element={delayed(<AdminPage />)} />
            <Route path="lesson/:date/:lessonKey" element={delayed(<LessonPage />)} />
          </Route>
          {/* Старые ссылки группы 118 → та же группа по новому адресу (данные мигрированы копированием) */}
          <Route path="/homework" element={<Navigate to={`/g/${LEGACY_GROUP_SLUG}/homework`} replace />} />
          <Route path="/materials" element={<Navigate to={`/g/${LEGACY_GROUP_SLUG}/materials`} replace />} />
          <Route path="/profile" element={<Navigate to={`/g/${LEGACY_GROUP_SLUG}/profile`} replace />} />
          <Route path="/admin" element={<Navigate to={`/g/${LEGACY_GROUP_SLUG}/admin`} replace />} />
          <Route path="/lesson/:date/:lessonKey" element={<LegacyLessonRedirect />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </motion.div>
      {!hideTabs && inGroup && <TabBar />}
      <ConfirmHost />
    </>
  )
}

function LegacyLessonRedirect() {
  const { date, lessonKey } = useParams()
  return <Navigate to={`/g/${LEGACY_GROUP_SLUG}/lesson/${date}/${lessonKey}`} replace />
}

/**
 * HashRouter: GitHub Pages не переписывает URL.
 * Адреса: группа — /#/g/mgu-vmk-118, инвайт — /#/join/:groupId/:token
 */
function App() {
  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  )
}

export default App
