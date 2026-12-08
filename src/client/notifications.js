/**
 * Desktop notification helpers for incoming todos, pending transfer requests,
 * and assignee completions (REQ-020, REQ-022). Skips the very first poll
 * (`prevIds === null`) so opening the app never spams notifications.
 */

export function detectNewTodos(prevIds, nextIds, topOpen = []) {
  if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
  const known = new Set(prevIds.map(Number));
  const addedIds = nextIds.map(Number).filter((id) => !known.has(id));
  if (addedIds.length === 0) return [];
  const byId = new Map((topOpen ?? []).map((item) => [Number(item.id), item]));
  return addedIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, creator: '' });
}

export function detectIncomingTransfers(prevIds, nextIds, incomingTransfers = []) {
  if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
  const known = new Set(prevIds.map(Number));
  const addedIds = nextIds.map(Number).filter((id) => !known.has(id));
  if (addedIds.length === 0) return [];
  const byId = new Map((incomingTransfers ?? []).map((item) => [Number(item.id), item]));
  return addedIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, transfer_by: '' });
}

export function detectCreatorCompletedTodos(prevIds, nextIds, doneTop = []) {
  if (!Array.isArray(prevIds) || !Array.isArray(nextIds)) return [];
  const known = new Set(prevIds.map(Number));
  const doneIds = nextIds.map(Number).filter((id) => !known.has(id));
  if (doneIds.length === 0) return [];
  const byId = new Map((doneTop ?? []).map((item) => [Number(item.id), item]));
  return doneIds.map((id) => byId.get(id) ?? { id, title: `#${id}`, assignee: '' });
}

function fireDesktopNote(title, body, onOpenTodos) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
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

export function notifyNewTodos(added, t, onOpenTodos) {
  if (!Array.isArray(added) || added.length === 0) return false;
  const first = added[0];
  const title = added.length === 1 ? `${t('sidebarNewTodoTitle')}：${first.title}` : `${t('sidebarNewTodoTitle')}（${added.length}）`;
  const body = [
    first.title,
    first.creator ? `${t('todoCreator')}: ${first.creator}` : null,
    added.length > 1 ? `… +${added.length - 1}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return fireDesktopNote(title, body, onOpenTodos);
}

export function notifyIncomingTransfers(transfers, t, onOpenTodos) {
  if (!Array.isArray(transfers) || transfers.length === 0) return false;
  const first = transfers[0];
  const title = transfers.length === 1
    ? `${t('sidebarTransferTodoTitle')}：${first.title}`
    : `${t('sidebarTransferTodoTitle')}（${transfers.length}）`;
  const body = [
    first.transfer_by ? `${first.transfer_by}` : null,
    first.transfer_note || first.title,
    transfers.length > 1 ? `… +${transfers.length - 1}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return fireDesktopNote(title, body, onOpenTodos);
}

export function notifyCreatorCompletedTodos(completed, t, onOpenTodos) {
  if (!Array.isArray(completed) || completed.length === 0) return false;
  const first = completed[0];
  const title = completed.length === 1
    ? `${t('sidebarCompletedTodoTitle')}：${first.title}`
    : `${t('sidebarCompletedTodoTitle')}（${completed.length}）`;
  const body = [
    first.assignee ? `${first.assignee}` : null,
    first.reply_summary || first.reply_text_preview || first.title,
    completed.length > 1 ? `… +${completed.length - 1}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return fireDesktopNote(title, body, onOpenTodos);
}
