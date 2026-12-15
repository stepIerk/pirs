/* Маяк удалённых групп в localStorage.
 *
 * После удаления группы зеркало членства (users/{uid}/memberships/{gid})
 * у участников может остаться — RootGate на «/» снова и снова автопереходит
 * в мёртвую группу, а после ответа «нет доступа/не найдена» — снова на «/».
 * Петля. Маяк запоминает gid на устройстве: RootGate не предлагает
 * мёртвые адреса, пока зеркало не подчищено. Снимается, когда группа
 * снова успешно открыта (slug мог быть переиспользован новой группой).
 */

const KEY = 'pirs:dead-groups'

export function deadGroups() {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) || '[]'))
  } catch {
    return new Set()
  }
}

export function markGroupDead(gid) {
  if (!gid) return
  try {
    const set = deadGroups()
    set.add(gid)
    localStorage.setItem(KEY, JSON.stringify([...set]))
  } catch { /* noop */ }
}

export function clearGroupDead(gid) {
  if (!gid) return
  try {
    const set = deadGroups()
    if (!set.delete(gid)) return
    localStorage.setItem(KEY, JSON.stringify([...set]))
  } catch { /* noop */ }
}

/** Забывает последнюю группу, только если это именно она. */
export function clearLastGroupId(gid) {
  if (!gid) return
  try {
    if (localStorage.getItem('lastGroupId') === gid) localStorage.removeItem('lastGroupId')
  } catch { /* noop */ }
}
