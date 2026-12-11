/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { doc, onSnapshot } from 'firebase/firestore'
import { db } from '../firebase/config'
import { useAuth } from './AuthContext'

const GroupContext = createContext({
  groupId: null, group: null, member: null, role: null,
  isAdmin: false, isLeader: false, isMember: false, loading: true,
})

/**
 * Контекст текущей группы (из маршрута /g/:groupId): метаданные группы
 * и членство текущего пользователя. Подписка живая — смена роли админом
 * применяется без перезагрузки.
 * loading выводится из того, пришёл ли снапшот именно для текущего ключа
 * (без setState в теле эффекта).
 */
export function GroupProvider({ groupId, children }) {
  const { user } = useAuth()
  const [groupState, setGroupState] = useState({ groupId: null, group: null })
  const [memberState, setMemberState] = useState({ key: null, member: null })

  useEffect(() => {
    if (!db || !groupId) return undefined
    const unsubGroup = onSnapshot(doc(db, 'groups', groupId), (snap) => {
      setGroupState({ groupId, group: snap.exists() ? { id: snap.id, ...snap.data() } : null })
    }, (err) => {
      console.error('group load:', err)
      setGroupState({ groupId, group: null })
    })
    return () => unsubGroup()
  }, [groupId])

  const memberKey = groupId && user ? `${groupId}:${user.uid}` : null
  useEffect(() => {
    if (!db || !memberKey) return undefined
    const [gid, uid] = [groupId, user.uid]
    const unsub = onSnapshot(doc(db, 'groups', gid, 'members', uid), (snap) => {
      setMemberState({ key: memberKey, member: snap.exists() ? { uid: snap.id, ...snap.data() } : null })
    }, (err) => console.error('member load:', err))
    return () => unsub()
  }, [memberKey, groupId, user])

  const group = groupState.groupId === groupId ? groupState.group : null
  const member = memberState.key === memberKey ? memberState.member : null
  const role = member?.role ?? null
  const value = useMemo(() => ({
    groupId,
    group,
    member,
    role,
    isAdmin: role === 'admin',
    isLeader: role === 'leader',
    isMember: Boolean(member),
    loading: groupState.groupId !== groupId || (Boolean(memberKey) && memberState.key !== memberKey),
  }), [groupId, group, member, role, groupState.groupId, memberKey, memberState.key])

  return <GroupContext.Provider value={value}>{children}</GroupContext.Provider>
}

export const useGroup = () => useContext(GroupContext)
