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
import { doc, collection, getDoc, getDocs, setDoc, deleteDoc, updateDoc, increment, query, where, serverTimestamp } from 'firebase/firestore'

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
    // Профили пользователей (получатели уведомлений / клейм факультета)
    await setDoc(doc(db, 'users', 'leader1'), {
      firstName: 'Лидер', lastName: 'Л', displayName: 'Лидер Л', email: 'leader1@example.com', createdAt: serverTimestamp(),
    })
    await setDoc(doc(db, 'users', 'student1'), {
      firstName: 'Студент', lastName: 'С', displayName: 'Студент С', email: 'student1@example.com', createdAt: serverTimestamp(),
    })
    // Legacy старой группы 118
    await setDoc(doc(db, 'schedule', 'template'), { group: '118', days: {} })
    await setDoc(doc(db, 'admins', 'legacyAdmin'), { email: 'legacy@example.com' })
    await setDoc(doc(db, 'leaders', 'legacyLeader'), { email: 'legacy-leader@example.com' })
    // Библиотека: факультетский опубликованный/pending и групповой материалы
    const libBase = {
      title: 'Материал', type: 'prep', kind: 'md',
      subjectId: 'mat-analiz', subjectName: 'Математический анализ',
      universityName: 'МГУ', faculty: 'ВМК',
      teacher: null, teacherId: null, studyYear: null, semester: null,
      visibility: 'faculty', groupId: null, groupName: null,
      tags: [], url: 'https://storage.example/x.md', storagePath: 'public/materials/student1/x.md',
      cardsPath: null, testPath: null, cardsUrl: null, testUrl: null,
      cardsCount: null, testCount: null,
      authorId: 'student1', authorName: 'Студент', anonymous: false,
      sourceGroupId: null, favCount: 0, status: 'published',
      searchText: 'материал', downloads: 0,
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    }
    await setDoc(doc(db, 'publicMaterials', 'facPub'), { ...libBase })
    await setDoc(doc(db, 'publicMaterials', 'facPending'), { ...libBase, status: 'pending', title: 'Черновик' })
    await setDoc(doc(db, 'publicMaterials', 'grpPub'), {
      ...libBase, visibility: 'group', groupId: G1, groupName: '118',
      url: null, storagePath: 'groups/g1/notes/x.md', title: 'Групповой',
    })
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
  /* --- Библиотека «Очевидно»: видимость, счётчики, переходы, жалобы --- */
  const asGuest = () => testEnv.unauthenticatedContext().firestore()
  const asStudent = () => verified('student1', 'student1@example.com').firestore()
  const asAdmin1 = () => verified('admin1', 'admin1@example.com').firestore()
  const asOutsider = () => verified('outsider1', 'outsider1@example.com').firestore()
  const asLegacyAdmin = () => verified('legacyAdmin', 'legacy@example.com').firestore()

  const libDoc = (over = {}) => ({
    title: 'Новый материал', type: 'prep', kind: 'md',
    subjectId: 'mat-analiz', subjectName: 'Математический анализ',
    universityName: 'МГУ', faculty: 'ВМК',
    teacher: null, teacherId: null, studyYear: null, semester: null,
    visibility: 'faculty', groupId: null, groupName: null,
    tags: [], url: 'https://storage.example/y.md', storagePath: 'public/materials/student1/y.md',
    cardsPath: null, testPath: null, cardsUrl: null, testUrl: null,
    cardsCount: null, testCount: null,
    authorId: 'student1', authorName: 'Студент', anonymous: false,
    sourceGroupId: null, favCount: 0, status: 'pending',
    searchText: 'новый', downloads: 0,
    createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    ...over,
  })

  it('библиотека: чтение faculty/group по ролям', async () => {
    await assertSucceeds(getDoc(doc(asGuest(), 'publicMaterials', 'facPub')))
    await assertSucceeds(getDoc(doc(asOutsider(), 'publicMaterials', 'facPub')))
    await assertFails(getDoc(doc(asGuest(), 'publicMaterials', 'facPending')))
    await assertFails(getDoc(doc(asOutsider(), 'publicMaterials', 'facPending')))
    await assertSucceeds(getDoc(doc(asStudent(), 'publicMaterials', 'facPending')))
    await assertSucceeds(getDoc(doc(asLegacyAdmin(), 'publicMaterials', 'facPending')))
    await assertSucceeds(getDoc(doc(asStudent(), 'publicMaterials', 'grpPub')))
    await assertSucceeds(getDoc(doc(asAdmin1(), 'publicMaterials', 'grpPub')))
    await assertFails(getDoc(doc(asOutsider(), 'publicMaterials', 'grpPub')))
    await assertFails(getDoc(doc(asGuest(), 'publicMaterials', 'grpPub')))
  })

  it('библиотека: scoped-списки факультета проходят, чужой групповой — нет', async () => {
    const facQuery = (db) => query(
      collection(db, 'publicMaterials'),
      where('visibility', '==', 'faculty'),
      where('status', '==', 'published'),
      where('universityName', '==', 'МГУ'),
      where('faculty', '==', 'ВМК'),
    )
    await assertSucceeds(getDocs(facQuery(asGuest())))
    await assertSucceeds(getDocs(facQuery(asOutsider())))
    const groupQuery = (db) => query(
      collection(db, 'publicMaterials'),
      where('groupId', '==', G1),
      where('visibility', '==', 'group'),
    )
    await assertSucceeds(getDocs(groupQuery(asStudent())))
    await assertFails(getDocs(groupQuery(asOutsider())))
    await assertFails(getDocs(groupQuery(asGuest())))
    const groupFacQuery = (db) => query(
      collection(db, 'publicMaterials'),
      where('groupId', '==', G1),
      where('visibility', '==', 'faculty'),
      where('status', '==', 'published'),
    )
    await assertSucceeds(getDocs(groupFacQuery(asGuest())))
    const pendingQuery = (db) => query(
      collection(db, 'publicMaterials'),
      where('visibility', '==', 'faculty'),
      where('status', '==', 'pending'),
    )
    await assertSucceeds(getDocs(pendingQuery(asLegacyAdmin())))
    await assertFails(getDocs(pendingQuery(asStudent())))
  })

  it('библиотека: создание pending студенту можно, published — только админу; групповой — члену и без прямых URL', async () => {
    await assertSucceeds(setDoc(doc(asStudent(), 'publicMaterials', 'newPending'), libDoc()))
    await assertFails(setDoc(doc(asStudent(), 'publicMaterials', 'newPub'), libDoc({ status: 'published' })))
    await assertSucceeds(setDoc(doc(asLegacyAdmin(), 'publicMaterials', 'adminPub'), libDoc({
      authorId: 'legacyAdmin', status: 'published', storagePath: 'public/materials/legacyAdmin/y.md',
    })))
    const groupDoc = libDoc({
      visibility: 'group', groupId: G1, groupName: '118', status: 'published',
      url: null, storagePath: 'groups/g1/notes/y.md',
    })
    await assertSucceeds(setDoc(doc(asStudent(), 'publicMaterials', 'newGroup'), groupDoc))
    await assertFails(setDoc(doc(asOutsider(), 'publicMaterials', 'outsiderGroup'), {
      ...groupDoc, authorId: 'outsider1', storagePath: 'groups/g1/notes/z.md',
    }))
    await assertFails(setDoc(doc(asStudent(), 'publicMaterials', 'groupWithUrl'), {
      ...groupDoc, url: 'https://storage.example/direct.md',
    }))
  })

  it('библиотека: счётчики downloads и favCount двигаются только на ±1', async () => {
    const outsiderDb = asOutsider()
    await assertSucceeds(updateDoc(doc(outsiderDb, 'publicMaterials', 'facPub'), { downloads: increment(1) }))
    await assertFails(updateDoc(doc(outsiderDb, 'publicMaterials', 'facPub'), { downloads: increment(5) }))
    await assertSucceeds(updateDoc(doc(outsiderDb, 'publicMaterials', 'facPub'), { favCount: increment(1) }))
    await assertFails(updateDoc(doc(outsiderDb, 'publicMaterials', 'facPub'), { favCount: increment(3) }))
    await assertSucceeds(updateDoc(doc(outsiderDb, 'publicMaterials', 'facPub'), { favCount: increment(-1) }))
    await assertFails(updateDoc(doc(outsiderDb, 'publicMaterials', 'facPub'), { favCount: increment(-1) }))
  })

  it('библиотека: переходы видимости group→faculty только в pending, faculty→group только члену', async () => {
    const studentDb = asStudent()
    await assertSucceeds(updateDoc(doc(studentDb, 'publicMaterials', 'grpPub'), {
      visibility: 'faculty', status: 'pending',
      url: 'https://storage.example/y.md', storagePath: 'public/materials/student1/y.md',
    }))
    await assertFails(updateDoc(doc(studentDb, 'publicMaterials', 'grpPub'), {
      visibility: 'faculty', status: 'published',
    }))
    await assertSucceeds(updateDoc(doc(studentDb, 'publicMaterials', 'facPub'), {
      visibility: 'group', groupId: G1, groupName: '118', status: 'published',
      url: null, storagePath: 'groups/g1/notes/y.md',
    }))
  })

  it('библиотека: жалобы создаёт подтверждённый, читает и ведёт только главный админ', async () => {
    const studentDb = asStudent()
    const payload = {
      materialId: 'facPub', reason: 'Чужие решения целиком', status: 'open',
      reporterId: 'student1', createdAt: serverTimestamp(),
    }
    await assertSucceeds(setDoc(doc(studentDb, 'reports', 'rep1'), payload))
    await assertFails(setDoc(doc(studentDb, 'reports', 'rep2'), { ...payload, reporterId: 'someoneElse' }))
    await assertFails(getDocs(collection(studentDb, 'reports')))
    await assertFails(getDoc(doc(asGuest(), 'reports', 'rep1')))
    const adminDb = asLegacyAdmin()
    await assertSucceeds(getDocs(collection(adminDb, 'reports')))
    await assertSucceeds(updateDoc(doc(adminDb, 'reports', 'rep1'), { status: 'done' }))
    await assertFails(updateDoc(doc(studentDb, 'reports', 'rep1'), { status: 'done' }))
  })

  it('библиотека: модерационные уведомления пишет главный админ; обычный в «library» — нет', async () => {
    const payload = {
      groupId: 'library', type: 'moderation', title: 'Материал удалён модерацией',
      body: 'Причина', link: '/library/moderation', actorUid: 'legacyAdmin',
      createdAt: serverTimestamp(), readAt: null,
    }
    await assertSucceeds(setDoc(doc(asLegacyAdmin(), 'users', 'student1', 'notifications', 'mod1'), payload))
    await assertFails(setDoc(doc(asStudent(), 'users', 'leader1', 'notifications', 'mod2'), {
      ...payload, actorUid: 'student1', type: 'moderation',
    }))
  })

  it('библиотека: клейм факультета правит владелец профиля, чужой — нет', async () => {
    const studentDb = asStudent()
    await assertSucceeds(updateDoc(doc(studentDb, 'users', 'student1'), {
      universityName: 'МГУ', faculty: 'ВМК', universityId: 'msu',
    }))
    await assertFails(updateDoc(doc(studentDb, 'users', 'leader1'), {
      universityName: 'МГУ', faculty: 'ВМК',
    }))
  })

})
