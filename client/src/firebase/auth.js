import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, updateProfile,
  signOut as firebaseSignOut, onAuthStateChanged,
} from 'firebase/auth'
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore'
import { auth, db } from './config'

/**
 * Legacy-роли группы 118 (коллекции admins/leaders). Нужны только для
 * переходного периода: бутстрапа миграции старой группы в новую структуру
 * и работы живого сайта до деплоя этой ветки. После миграции удалить.
 */
export async function checkAdmin(user) {
  if (!user || !db) return false
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid))
    return snap.exists()
  } catch (err) {
    console.error('checkAdmin failed:', err)
    return false
  }
}

export async function checkLeader(user) {
  if (!user || !db) return false
  try {
    const snap = await getDoc(doc(db, 'leaders', user.uid))
    return snap.exists()
  } catch (err) {
    console.error('checkLeader failed:', err)
    return false
  }
}

/** Публичный профиль пользователя: users/{uid} (имя, фамилия обязательны при регистрации). */
export async function fetchProfile(uid) {
  if (!uid || !db) return null
  try {
    const snap = await getDoc(doc(db, 'users', uid))
    return snap.exists() ? { id: snap.id, ...snap.data() } : null
  } catch (err) {
    console.error('fetchProfile failed:', err)
    return null
  }
}

/**
 * Регистрация: создаёт Auth-пользователя, профиль users/{uid} и шлёт
 * верификацию email. Без верификации правила не дают вступать в группы
 * и загружать файлы.
 */
export async function signUpUser({ firstName, lastName, email, password }) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password)
  const displayName = `${firstName.trim()} ${lastName.trim()}`.trim()
  await updateProfile(cred.user, { displayName }).catch(() => {})
  if (db) {
    await setDoc(doc(db, 'users', cred.user.uid), {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      displayName,
      email: email.trim().toLowerCase(),
      createdAt: serverTimestamp(),
    })
  }
  await sendEmailVerification(cred.user).catch((err) => {
    console.error('sendEmailVerification failed:', err)
  })
  return cred.user
}

export async function signInUser(email, password) {
  return signInWithEmailAndPassword(auth, email.trim(), password)
}

/** Совместимость со старыми импортами (AdminPage/ProfilePage). */
export async function signInAdmin(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password)
  return { user: cred.user, isAdmin: await checkAdmin(cred.user) }
}

export async function sendVerificationEmail(user) {
  if (user) await sendEmailVerification(user)
}

export async function resetPassword(email) {
  await sendPasswordResetEmail(auth, email.trim())
}

export async function signOut() {
  if (!auth) return
  await firebaseSignOut(auth)
}

export { onAuthStateChanged }
