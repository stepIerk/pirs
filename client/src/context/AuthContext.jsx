/* eslint-disable react-refresh/only-export-components */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { collection, getDocs } from 'firebase/firestore'
import { firebaseReady, auth, db } from '../firebase/config'
import { checkAdmin, checkLeader, fetchProfile, onAuthStateChanged } from '../firebase/auth'

const AuthContext = createContext({
  user: null, profile: null, memberships: [], isAdmin: false, isLeader: false,
  loading: true, firebaseReady: false, refreshMemberships: async () => {},
})

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [memberships, setMemberships] = useState([])
  // Legacy-роли (только переходный период для старой группы 118)
  const [isAdmin, setIsAdmin] = useState(false)
  const [isLeader, setIsLeader] = useState(false)
  const [loading, setLoading] = useState(firebaseReady)

  const refreshMemberships = useCallback(async (uid) => {
    if (!db || !uid) { setMemberships([]); return }
    try {
      const snap = await getDocs(collection(db, 'users', uid, 'memberships'))
      setMemberships(snap.docs.map((d) => ({ groupId: d.id, ...d.data() })))
    } catch (err) {
      console.error('memberships load failed:', err)
      setMemberships([])
    }
  }, [])

  useEffect(() => {
    if (!firebaseReady) return undefined
    const unsubscribe = onAuthStateChanged(auth, async (u) => {
      setUser(u)
      if (u) {
        const [p, legacyAdmin, legacyLeader] = await Promise.all([
          fetchProfile(u.uid), checkAdmin(u), checkLeader(u),
        ])
        setProfile(p)
        setIsAdmin(legacyAdmin)
        setIsLeader(legacyLeader)
        await refreshMemberships(u.uid)
      } else {
        setProfile(null); setMemberships([]); setIsAdmin(false); setIsLeader(false)
      }
      setLoading(false)
    })
    return unsubscribe
  }, [refreshMemberships])

  const value = useMemo(
    () => ({ user, profile, memberships, isAdmin, isLegacyAdmin: isAdmin, isLeader, loading, firebaseReady, refreshMemberships }),
    [user, profile, memberships, isAdmin, isLeader, loading, refreshMemberships],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
