/**
 * Desktop notification helpers for incoming and newly unlocked team todos
 * (REQ-020, REQ-021). Skips the very first poll (`prevIds === null`) so opening
 * the app never spams notifications for pre-existing tasks.
 */

export function detectNewTodos(prevIds, nextIds, topOpen = []) {
  if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
  const known = new Set(prevIds.map(Number));
  const addedIds = nextIds.map(Number).filter((id) => !known.has(id));
  if (addedIds.length === 0) return [];
  const byId = new Map((topOpen ?? []).map((item) => [Number(item.id), item]));
  return addedIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, creator: '' });
}

export function notifyNewTodos(added, t, onOpenTodos) {
  if (!Array.isArray(added) || added.length === 0) return false;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const first = added[0];
    const title = added.length === 1 ? `${t('sidebarNewTodoTitle')}：${first.title}` : `${t('sidebarNewTodoTitle')}（${added.length}）`;
    const body = [
      first.title,
      first.creator ? `${t('todoCreator')}: ${first.creator}` : null,
      added.length > 1 ? `… +${added.length - 1}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const note = new Notification(title, { body });
    note.onclick = () => {
      try {
        if (typeof window !== 'undefined' && typeof window.focus === 'function') window.focus();
      } catch {
        /* ignore */
      }
      if (typeof onOpenTodos === 'function') onOpenTodos();
    };
    return true;
  } catch {
    return false;
  }
}

export function detectUnlockedTodos(prevUnlockedIds, nextUnlockedIds, topOpen = []) {
  if (!Array.isArray(prevUnlockedIds) || !Array.isArray(nextUnlockedIds)) return [];
  const known = new Set(prevUnlockedIds.map(Number));
  const unlockedIds = nextUnlockedIds.map(Number).filter((id) => !known.has(id));
  if (unlockedIds.length === 0) return [];
  const byId = new Map((topOpen ?? []).map((item) => [Number(item.id), item]));
  return unlockedIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, upstream_title: '', upstream_assignee: '' });
}

export function notifyUnlockedTodos(unlocked, t, onOpenTodos) {
  if (!Array.isArray(unlocked) || unlocked.length === 0) return false;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    const first = unlocked[0];
    const title = unlocked.length === 1
      ? `${t('sidebarUnlockedTodoTitle')}：${first.title}`
      : `${t('sidebarUnlockedTodoTitle')}（${unlocked.length}）`;
    const body = [
      first.upstream_title ? `${t('todoUpstreamDone')}: ${first.upstream_title}` : first.title,
      first.upstream_assignee ? first.upstream_assignee : null,
      unlocked.length > 1 ? `… +${unlocked.length - 1}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const note = new Notification(title, { body });
    note.onclick = () => {
      try {
        if (typeof window !== 'undefined' && typeof window.focus === 'function') window.focus();
      } catch {
        /* ignore */
      }
      if (typeof onOpenTodos === 'function') onOpenTodos();
    };
    return true;
  } catch {
    return false;
  }
}
