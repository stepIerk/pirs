/**
 * Emulator-тесты firestore.rules (мульти-группы).
 * Запуск: (из корня репозитория, нужен Java 11+ для эмулятора Firestore)
 *   npm --prefix tests install
 *   npm --prefix tests run test:rules
 * либо напрямую:
 *   firebase emulators:exec --only firestore --project demo-vmktable "node --test tests/rules.test.mjs"
 */
import { readFile } from 'node:fs/promises'
import { describe, it, before, after, beforeEach } from 'node:test'
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing'
import { doc, collection, getDoc, getDocs, setDoc, deleteDoc, updateDoc, serverTimestamp } from 'firebase/firestore'

const G1 = 'g1'
const G2 = 'g2'

let testEnv

const verified = (uid, email) => testEnv.authenticatedContext(uid, { email, email_verified: true })

async function seed() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    const groupMeta = (slug, createdBy) => ({
      slug, universityId: 'msu', universityName: 'МГУ', universityCity: 'Москва',
      faculty: 'ВМК', facultyId: 'vmk', courseLevel: 'bachelor', courseLevelLabel: 'Бакалавриат',
      courseNumber: 1, courseLabel: 'бакалавриат · 1 курс', groupName: '118',
      title: 'Расписание группы 118', createdBy, createdAt: serverTimestamp(),
    })
    await setDoc(doc(db, 'groups', G1), groupMeta(G1, 'admin1'))
    await setDoc(doc(db, 'groups', G2), groupMeta(G2, 'outsider1'))
    const member = (uid, role) => setDoc(doc(db, 'groups', G1, 'members', uid), {
      role, displayName: uid, email: `${uid}@example.com`, notifPrefs: {},
    })
    await member('admin1', 'admin')
    await member('leader1', 'leader')
    await member('student1', 'student')
    await setDoc(doc(db, 'groups', G2, 'members', 'outsider1'), {
      role: 'admin', displayName: 'outsider1', email: 'outsider1@example.com', notifPrefs: {},
    })
    await setDoc(doc(db, 'groups', G1, 'schedule', 'template'), { group: '118', days: {} })
    await setDoc(doc(db, 'groups', G1, 'homework', 'hw1'), {
      lessonKey: 'k1', date: '2026-09-01', subject: 'Матан', text: 'ДЗ', createdAt: serverTimestamp(), createdBy: 'a@b.c',
    })
    await setDoc(doc(db, 'invites', G1), {
      token: 'secret-token', createdBy: 'admin1', createdAt: serverTimestamp(), revokedAt: null, expiresAt: null,
    })
    // Профиль получателя уведомлений
    await setDoc(doc(db, 'users', 'leader1'), {
      firstName: 'Лидер', lastName: 'Л', displayName: 'Лидер Л', email: 'leader1@example.com', createdAt: serverTimestamp(),
    })
    // Legacy старой группы 118
    await setDoc(doc(db, 'schedule', 'template'), { group: '118', days: {} })
    await setDoc(doc(db, 'admins', 'legacyAdmin'), { email: 'legacy@example.com' })
    await setDoc(doc(db, 'leaders', 'legacyLeader'), { email: 'legacy-leader@example.com' })
  })
}

const homeworkDoc = () => ({
  lessonKey: 'k2', date: '2026-09-02', subject: 'Алгебра', text: 'Параграф 1',
  createdAt: serverTimestamp(), createdBy: 'student1@example.com',
})

const noteDoc = (storagePath) => ({
  lessonKey: 'k1', date: '2026-09-01', subject: 'Матан', title: 'Конспект',
  url: 'https://storage.yandexcloud.net/bucket/groups/g1/notes/x.pdf',
  storagePath, createdAt: serverTimestamp(), createdBy: 'student1@example.com',
})

describe('firestore.rules: группы и роли', () => {
  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: 'demo-vmktable',
      firestore: {
        rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8'),
        host: '127.0.0.1',
        port: 8080,
      },
    })
  })

  after(async () => { await testEnv.cleanup() })

  beforeEach(async () => {
    await testEnv.clearFirestore()
    await seed()
  })

  it('член группы читает расписание, чужой и аноним — нет', async () => {
    const student = verified('student1', 'student1@example.com').firestore()
    const outsider = verified('outsider1', 'outsider1@example.com').firestore()
    const anon = testEnv.unauthenticatedContext().firestore()
    await assertSucceeds(getDoc(doc(student, 'groups', G1, 'schedule', 'template')))
    await assertFails(getDoc(doc(outsider, 'groups', G1, 'schedule', 'template')))
    await assertFails(getDoc(doc(anon, 'groups', G1, 'schedule', 'template')))
  })

  it('метаданные группы: get подтверждённому можно, неподтверждённому и анониму нельзя, list нельзя', async () => {
    const outsider = verified('outsider1', 'outsider1@example.com').firestore()
    const unverified = testEnv.authenticatedContext('new1', { email: 'new1@example.com', email_verified: false }).firestore()
    const anon = testEnv.unauthenticatedContext().firestore()
    await assertSucceeds(getDoc(doc(outsider, 'groups', G1)))
    await assertFails(getDoc(doc(unverified, 'groups', G1)))
    await assertFails(getDoc(doc(anon, 'groups', G1)))
    await assertFails(getDocs(collection(outsider, 'groups')))
  })

  it('ДЗ: студент создаёт, чужой не может; удаляет только лидер/админ', async () => {
    const student = verified('student1', 'student1@example.com').firestore()
    const leader = verified('leader1', 'leader1@example.com').firestore()
    const outsider = verified('outsider1', 'outsider1@example.com').firestore()
    await assertSucceeds(setDoc(doc(student, 'groups', G1, 'homework', 'hw2'), homeworkDoc()))
    await assertFails(setDoc(doc(outsider, 'groups', G1, 'homework', 'hw3'), homeworkDoc()))
    await assertFails(deleteDoc(doc(student, 'groups', G1, 'homework', 'hw1')))
    await assertSucceeds(deleteDoc(doc(leader, 'groups', G1, 'homework', 'hw1')))
  })

  it('расписание и посещаемость пишет только админ группы', async () => {
    const student = verified('student1', 'student1@example.com').firestore()
    const admin = verified('admin1', 'admin1@example.com').firestore()
    await assertFails(setDoc(doc(student, 'groups', G1, 'schedule', 'template'), { group: 'x' }, { merge: true }))
    await assertSucceeds(setDoc(doc(admin, 'groups', G1, 'schedule', 'template'), { group: '118' }, { merge: true }))
    await assertFails(setDoc(doc(student, 'groups', G1, 'attendance', '2026-09-01'), { date: '2026-09-01', records: [] }))
    await assertSucceeds(setDoc(doc(admin, 'groups', G1, 'attendance', '2026-09-01'), { date: '2026-09-01', records: [] }))
  })

  it('конспект: storagePath чужой группы запрещён', async () => {
    const student = verified('student1', 'student1@example.com').firestore()
    await assertSucceeds(setDoc(doc(student, 'groups', G1, 'notes', 'n1'), noteDoc(`groups/${G1}/notes/a.pdf`)))
    await assertFails(setDoc(doc(student, 'groups', G1, 'notes', 'n2'), noteDoc('groups/other/notes/a.pdf')))
    await assertFails(setDoc(doc(student, 'groups', G1, 'notes', 'n3'), noteDoc('notes/evil.pdf')))
  })

  it('участники: список виден членам, инвайт — только админу', async () => {
    const student = verified('student1', 'student1@example.com').firestore()
    const admin = verified('admin1', 'admin1@example.com').firestore()
    const outsider = verified('outsider1', 'outsider1@example.com').firestore()
    await assertSucceeds(getDocs(collection(student, 'groups', G1, 'members')))
    await assertFails(getDocs(collection(outsider, 'groups', G1, 'members')))
    await assertFails(getDoc(doc(student, 'invites', G1)))
    await assertSucceeds(getDoc(doc(admin, 'invites', G1)))
  })

  it('вступление по инвайту: неверный токен нельзя, верный — student, сам себе admin нельзя', async () => {
    const newUser = verified('new1', 'new1@example.com').firestore()
    const base = { displayName: 'Новый', email: 'new1@example.com', joinedAt: serverTimestamp(), notifPrefs: {} }
    await assertFails(setDoc(doc(newUser, 'groups', G1, 'members', 'new1'), { ...base, role: 'student', inviteToken: 'wrong' }))
    await assertFails(setDoc(doc(newUser, 'groups', G1, 'members', 'new1'), { ...base, role: 'admin', inviteToken: 'secret-token' }))
    await assertSucceeds(setDoc(doc(newUser, 'groups', G1, 'members', 'new1'), { ...base, role: 'student', inviteToken: 'secret-token' }))
    // Зачистка токена самим участником разрешена, смена роли — нет
    await assertSucceeds(updateDoc(doc(newUser, 'groups', G1, 'members', 'new1'), { inviteToken: null }))
    await assertFails(updateDoc(doc(newUser, 'groups', G1, 'members', 'new1'), { role: 'admin' }))
  })

  it('админ меняет роль участника, студент — нет', async () => {
    const admin = verified('admin1', 'admin1@example.com').firestore()
    const student = verified('student1', 'student1@example.com').firestore()
    await assertSucceeds(updateDoc(doc(admin, 'groups', G1, 'members', 'student1'), { role: 'leader' }))
    await assertFails(updateDoc(doc(student, 'groups', G1, 'members', 'leader1'), { role: 'admin' }))
  })

  it('уведомления: член пишет члену, чужой не может; читает и отмечает только владелец', async () => {
    const student = verified('student1', 'student1@example.com').firestore()
    const leader = verified('leader1', 'leader1@example.com').firestore()
    const outsider = verified('outsider1', 'outsider1@example.com').firestore()
    const payload = {
      groupId: G1, type: 'homework', title: 'Новое ДЗ', body: 'Текст',
      link: `/g/${G1}`, actorUid: 'student1', createdAt: serverTimestamp(), readAt: null,
    }
    await assertSucceeds(setDoc(doc(student, 'users', 'leader1', 'notifications', 'nt1'), payload))
    await assertFails(setDoc(doc(outsider, 'users', 'leader1', 'notifications', 'nt2'), { ...payload, actorUid: 'outsider1' }))
    await assertFails(setDoc(doc(student, 'users', 'ghost', 'notifications', 'nt3'), payload))
    await assertSucceeds(getDocs(collection(leader, 'users', 'leader1', 'notifications')))
    await assertFails(getDocs(collection(student, 'users', 'leader1', 'notifications')))
    await assertSucceeds(updateDoc(doc(leader, 'users', 'leader1', 'notifications', 'nt1'), { readAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(leader, 'users', 'leader1', 'notifications', 'nt1'), { title: 'Подмена' }))
  })

  it('профиль: создание только своего, с обязательными ФИО', async () => {
    const newUser = verified('new2', 'new2@example.com').firestore()
    await assertSucceeds(setDoc(doc(newUser, 'users', 'new2'), {
      firstName: 'Иван', lastName: 'Иванов', displayName: 'Иван Иванов', email: 'new2@example.com', createdAt: serverTimestamp(),
    }))
    await assertFails(setDoc(doc(newUser, 'users', 'someoneElse'), {
      firstName: 'Иван', lastName: 'Иванов', displayName: 'Иван Иванов', email: 'new2@example.com', createdAt: serverTimestamp(),
    }))
  })

  it('legacy старой группы 118: публичное чтение, пишет только legacy-админ', async () => {
    const anon = testEnv.unauthenticatedContext().firestore()
    const legacyAdmin = verified('legacyAdmin', 'legacy@example.com').firestore()
    const student = verified('student1', 'student1@example.com').firestore()
    await assertSucceeds(getDoc(doc(anon, 'schedule', 'template')))
    await assertSucceeds(setDoc(doc(legacyAdmin, 'schedule', 'template'), { group: '118' }, { merge: true }))
    await assertFails(setDoc(doc(student, 'schedule', 'template'), { group: '118' }, { merge: true }))
  })
})
