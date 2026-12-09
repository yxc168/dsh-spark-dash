import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const todosActions = {
  /** Team todos (REQ-015): badges, directory, list and mutations. */
  async loadTodoSummary() {
    try {
      const res = await api('/spark-dash/api/todos/summary');
      if (res?.ok) {
        store.set('todos', {
          summary: {
            myOpenCount: Number(res.myOpenCount ?? 0),
            myOverdueCount: Number(res.myOverdueCount ?? 0),
            incomingTransferCount: Number(res.incomingTransferCount ?? 0),
            myBadgeCount: Number(res.myBadgeCount ?? ((res.myOpenCount ?? 0) + (res.incomingTransferCount ?? 0))),
            adminPendingInboxCount: Number(res.adminPendingInboxCount ?? 0),
            myOpenIds: Array.isArray(res.myOpenIds) ? res.myOpenIds : [],
            incomingTransferIds: Array.isArray(res.incomingTransferIds) ? res.incomingTransferIds : [],
            incomingTransfers: Array.isArray(res.incomingTransfers) ? res.incomingTransfers : [],
            myCreatedDoneIds: Array.isArray(res.myCreatedDoneIds) ? res.myCreatedDoneIds : [],
            myCreatedDoneTop: Array.isArray(res.myCreatedDoneTop) ? res.myCreatedDoneTop : [],
            topOpen: Array.isArray(res.topOpen) ? res.topOpen : [],
            createdOpenCount: Number(res.createdOpenCount ?? 0),
            totalOpenCount: res.totalOpenCount ?? null,
            canViewAll: Boolean(res.canViewAll),
            username: res.username ?? null,
          },
        });
      }
    } catch {
      /* badge refresh is best-effort */
    }
  },

  async loadMembers() {
    try {
      const res = await api('/spark-dash/api/members');
      if (res?.ok) {
        const directory = Array.isArray(res.directory)
          ? res.directory
          : (res.members ?? []).map((name) => ({ username: name, note: '' }));
        store.set('todos', { members: res.members ?? directory.map((d) => d.username), directory });
      }
    } catch {
      /* directory falls back to existing list */
    }
  },

  async loadProjects() {
    try {
      const res = await api('/spark-dash/api/projects');
      if (res?.ok) {
        const list = res.projects ?? [];
        store.set('todos', { projects: list });
        store.set('projects', { visible: list });
      }
    } catch {
      /* keep last project list */
    }
  },

  async loadTodos(override = {}) {
    const current = store.get('todos');
    const scope = override.scope ?? current.scope ?? 'mine';
    const status = override.status ?? current.status ?? 'open';
    const projectFilter = override.projectFilter !== undefined ? override.projectFilter : (current.projectFilter ?? '');
    store.set('todos', { scope, status, projectFilter, busy: true, error: null });
    try {
      const res = await post('/spark-dash/api/todos', {
        action: 'list',
        scope,
        status,
        ...(projectFilter ? { project_id: projectFilter } : null),
      });
      if (res?.ok) {
        store.set('todos', {
          rows: res.todos ?? [],
          incomingTransfers: Array.isArray(res.incomingTransfers) ? res.incomingTransfers : [],
          ...(res.summary ? { summary: res.summary } : null),
          busy: false,
          error: null,
        });
      } else {
        store.set('todos', { busy: false, error: res?.error ?? 'cannot load todos' });
      }
    } catch (e) {
      store.set('todos', { busy: false, error: message(e) });
    }
  },

  setTodoFilter(patch) {
    void actions.loadTodos(patch);
  },

  openTodoComposer(todo = null) {
    const current = store.get('todos');
    const me = current.summary?.username || store.get('auth').session?.session?.username || '';
    const defaultPid = todo
      ? (todo.project_id != null ? String(todo.project_id) : '')
      : (current.projectFilter && current.projectFilter !== 'none' ? String(current.projectFilter) : '');
    const selectedProj = defaultPid ? (current.projects ?? []).find((p) => String(p.id) === defaultPid) : null;
    const pool = selectedProj ? (selectedProj.members ?? []).map((m) => m.username) : (current.members ?? []);
    const defaultAssignee = me && pool.includes(me) ? me : (pool[0] ?? me);
    if (todo) {
      store.set('todos', {
        composerOpen: true,
        note: null,
        form: {
          id: todo.id,
          title: todo.title ?? '',
          description: todo.description ?? '',
          assignee: todo.assignee ?? defaultAssignee,
          project_id: todo.project_id != null ? String(todo.project_id) : '',
          priority: todo.priority ?? 'normal',
          due_date: todo.due_date ?? '',
        },
      });
    } else {
      store.set('todos', {
        composerOpen: true,
        note: null,
        form: { id: null, title: '', description: '', assignee: defaultAssignee, project_id: defaultPid, priority: 'normal', due_date: '' },
      });
    }
  },

  closeTodoComposer() {
    store.set('todos', { composerOpen: false, note: null });
  },

  /** REQ-019: in-panel natural-language one-liner parsing + preview editing + batch publish. */
  setTodoNlText(nlText) {
    store.set('todos', { nlText });
  },

  async parseTodoNl() {
    const current = store.get('todos');
    const text = String(current.nlText ?? '').trim();
    if (!text) return;
    store.set('todos', { nlBusy: true, nlError: null, note: null });
    try {
      const defaultProj = current.projectFilter && current.projectFilter !== 'none' ? current.projectFilter : undefined;
      const res = await post('/spark-dash/api/todos/parse', {
        text,
        ...(defaultProj ? { default_project_id: Number(defaultProj) } : null),
      });
      if (!res?.ok) {
        store.set('todos', { nlBusy: false, nlError: res?.error ?? 'AI parse failed' });
        return;
      }
      const drafts = (res.items ?? []).map((item, idx) => ({
        _key: `${Date.now()}-${idx}`,
        title: item.title ?? '',
        description: item.description ?? '',
        assignee: item.assignee ?? '',
        project_id: item.project_id != null ? String(item.project_id) : '',
        priority: item.priority ?? 'normal',
        due_date: item.due_date ?? '',
        issues: Array.isArray(item.issues) ? item.issues : [],
        error: null,
      }));
      store.set('todos', { nlBusy: false, nlError: null, drafts });
    } catch (e) {
      store.set('todos', { nlBusy: false, nlError: message(e) });
    }
  },

  updateTodoDraft(index, patch) {
    const current = store.get('todos');
    const next = (current.drafts ?? []).map((draft, idx) => {
      if (idx !== index) return draft;
      const merged = { ...draft, ...patch, error: null };
      if (Object.prototype.hasOwnProperty.call(patch, 'project_id') && merged.project_id) {
        const proj = (current.projects ?? []).find((p) => String(p.id) === String(merged.project_id));
        const allowed = (proj?.members ?? []).map((m) => m.username);
        if (allowed.length > 0 && !allowed.includes(merged.assignee)) {
          merged.assignee = allowed[0];
        }
      }
      // Clear stale issue notices once user edits the field
      merged.issues = [];
      return merged;
    });
    store.set('todos', { drafts: next });
  },

  removeTodoDraft(index) {
    const current = store.get('todos');
    store.set('todos', { drafts: (current.drafts ?? []).filter((_, idx) => idx !== index) });
  },

  clearTodoDrafts() {
    store.set('todos', { drafts: [], nlError: null });
  },

  async publishTodoDrafts() {
    const { drafts } = store.get('todos');
    if (!drafts || drafts.length === 0) return;
    store.set('todos', { publishingDrafts: true, note: null });
    const remaining = [];
    let publishedCount = 0;
    let lastSummary = null;
    try {
      for (const draft of drafts) {
        const linkedPid = draft.project_id && draft.project_id !== 'none' ? Number(draft.project_id) : null;
        const res = await post('/spark-dash/api/todos', {
          action: 'create',
          title: String(draft.title ?? '').trim(),
          description: String(draft.description ?? '').trim(),
          assignee: String(draft.assignee ?? '').trim(),
          priority: draft.priority || 'normal',
          due_date: draft.due_date || '',
          ...(linkedPid ? { project_id: linkedPid } : null),
        });
        if (!res?.ok) {
          remaining.push({ ...draft, error: res?.error ?? 'failed' });
        } else {
          publishedCount += 1;
          if (res.summary) lastSummary = res.summary;
        }
      }
      store.set('todos', {
        publishingDrafts: false,
        drafts: remaining,
        ...(remaining.length === 0 ? { nlText: '' } : null),
        ...(lastSummary ? { summary: lastSummary } : null),
        note:
          remaining.length === 0
            ? { tone: 'ok', text: `${translate('todoDraftsPublished')} (${publishedCount})` }
            : { tone: 'bad', text: `${publishedCount} / ${drafts.length}` },
      });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { publishingDrafts: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  setTodoForm(patch) {
    const current = store.get('todos');
    const next = { ...current.form, ...patch };
    // Selecting a project narrows eligible assignees to that project's members.
    if (Object.prototype.hasOwnProperty.call(patch, 'project_id') && next.project_id) {
      const proj = (current.projects ?? []).find((p) => String(p.id) === String(next.project_id));
      const allowed = (proj?.members ?? []).map((m) => m.username);
      if (allowed.length > 0 && !allowed.includes(next.assignee)) {
        next.assignee = allowed[0];
      }
    }
    store.set('todos', { form: next });
  },

  async saveTodo() {
    const { form } = store.get('todos');
    store.set('todos', { saving: true, note: null });
    try {
      const projectField = form.project_id ? Number(form.project_id) : null;
      const payload = form.id
        ? {
            action: 'update',
            id: form.id,
            title: form.title,
            description: form.description,
            assignee: form.assignee,
            project_id: projectField,
            priority: form.priority,
            due_date: form.due_date,
            // The editor is an explicit submit; a reassignment made here has
            // already been asked for. The quick reassign path uses ConfirmGate.
            confirm: true,
          }
        : {
            action: 'create',
            title: form.title,
            description: form.description,
            assignee: form.assignee,
            ...(projectField ? { project_id: projectField } : null),
            priority: form.priority,
            due_date: form.due_date,
          };
      const res = await post('/spark-dash/api/todos', payload);
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return;
      }
      store.set('todos', {
        saving: false,
        composerOpen: false,
        note: null,
        ...(res.summary ? { summary: res.summary } : null),
      });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async updateTodoStatus(id, status) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'update', id, status });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async reassignTodo(id, assignee, confirm = {}) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'update', id, assignee, ...confirm });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  // 0.53.0: deletion is an L1 destructive action -- the caller passes the
  // confirmation payload it got from ConfirmGate; the gateway refuses a bare call.
  async deleteTodo(id, confirm = {}) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'delete', id, ...confirm });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },
};
