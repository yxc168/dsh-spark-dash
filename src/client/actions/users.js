import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const usersActions = {
  /** REQ-011 / REQ-028: single-roundtrip admin aggregate for Users workbench. */
  async loadUsersOverview() {
    try {
      const res = await api('/spark-dash/api/users/overview');
      if (res?.ok) {
        store.set('accounts', { rows: res.accounts ?? [], sessions: res.sessions ?? [] });
        store.set('groups', { rows: res.groups ?? [], catalog: res.capabilities ?? [] });
        store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [] });
        store.set('feedback', { list: res.feedback ?? [] });
        return res;
      }
    } catch {
      /* fall back to individual endpoints */
    }
    await Promise.all([
      actions.loadAccounts(),
      actions.loadGroups(),
      actions.loadAdminProjects(),
      actions.loadFeedback(),
    ]);
    return null;
  },

  setAdminForm(patch) {
    store.set('accounts', { form: { ...store.get('accounts').form, ...patch } });
  },

  async loadAccounts() {
    const call = (op, args = {}) => post('/spark-dash/api/admin', { op, args });
    const [acc, ses] = await Promise.all([call('accounts', { action: 'list' }), call('sessions', { action: 'list' })]);
    store.set('accounts', { rows: acc.accounts ?? [], sessions: ses.sessions ?? [] });
    if (!acc.ok && acc.error) store.set('accounts', { note: { tone: 'bad', text: acc.error } });
  },

  async accountAct(op, args) {
    store.set('accounts', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', { op, args });
      if (!res.ok) store.set('accounts', { note: { tone: 'bad', text: res.error ?? 'failed' } });
      else if (args.action === 'create') {
        store.set('accounts', { note: { tone: 'ok', text: `邀请码 ${res.code}（${res.expiresInHours} 小时内有效）` } });
      }
      await actions.loadAccounts();
    } catch (e) {
      store.set('accounts', { note: { tone: 'bad', text: message(e) } });
    }
  },

  /**
   * Capability groups (REQ-003). The gateway stores them and decides with them;
   * this panel only edits the list and shows who is in what.
   */
  async loadGroups() {
    try {
      const res = await post('/spark-dash/api/admin', { op: 'groups', args: { action: 'list' } });
      if (res.ok) store.set('groups', { rows: res.groups ?? [], catalog: res.catalog ?? [] });
      else store.set('groups', { note: { tone: 'bad', text: res.error ?? 'failed' } });
    } catch (e) {
      store.set('groups', { note: { tone: 'bad', text: message(e) } });
    }
  },

  setGroupForm(patch) {
    store.set('groups', { form: { ...store.get('groups').form, ...patch } });
  },

  toggleGroupCap(cap) {
    const form = store.get('groups').form;
    const caps = form.caps.includes(cap) ? form.caps.filter((entry) => entry !== cap) : [...form.caps, cap];
    store.set('groups', { form: { ...form, caps } });
  },

  editGroup(group) {
    store.set('groups', { form: { id: group.id, name: group.name, caps: [...(group.caps ?? [])] }, note: null });
  },

  async saveGroup() {
    const form = store.get('groups').form;
    store.set('groups', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'groups',
        args: { action: 'save', id: form.id, name: form.name, caps: form.caps },
      });
      if (!res.ok) store.set('groups', { note: { tone: 'bad', text: res.error ?? 'failed' } });
      else store.set('groups', { rows: res.groups ?? [], form: { id: '', name: '', caps: [] } });
    } catch (e) {
      store.set('groups', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async deleteGroup(id) {
    store.set('groups', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', { op: 'groups', args: { action: 'delete', id } });
      if (!res.ok) store.set('groups', { note: { tone: 'bad', text: res.error ?? 'failed' } });
      else store.set('groups', { rows: res.groups ?? [] });
      await actions.loadAccounts();
    } catch (e) {
      store.set('groups', { note: { tone: 'bad', text: message(e) } });
    }
  },

  /** Clicking one chip on an account toggles that group: no dialog, no form. */
  async toggleMemberGroup(username, groupId) {
    const row = (store.get('accounts').rows ?? []).find((entry) => entry.username === username);
    const current = Array.isArray(row?.groups) ? row.groups : [];
    const next = current.includes(groupId) ? current.filter((entry) => entry !== groupId) : [...current, groupId];
    try {
      const res = await post('/spark-dash/api/admin', { op: 'groups', args: { action: 'assign', username, groups: next } });
      if (!res.ok) {
        store.set('groups', { note: { tone: 'bad', text: res.error ?? 'failed' } });
        return;
      }
      store.set('groups', { rows: res.groups ?? [] });
      // The accounts table shows each row's groups, so it has to be re-read.
      await actions.loadAccounts();
    } catch (e) {
      store.set('groups', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async toggleMemberProject(username, projectId) {
    const row = (store.get('accounts').rows ?? []).find((entry) => entry.username === username);
    const current = Array.isArray(row?.projects) ? row.projects.map(Number) : [];
    const pid = Number(projectId);
    const next = current.includes(pid) ? current.filter((id) => id !== pid) : [...current, pid];
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'projects',
        args: { action: 'assign-member', username, project_ids: next },
      });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return { ok: false, error: res?.error ?? 'failed' };
      }
      store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [] });
      await actions.loadAccounts();
      void actions.loadProjects();
      return { ok: true, added: !current.includes(pid) };
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
      return { ok: false, error: message(e) };
    }
  },

  /** REQ-028: idempotent grant (for drag-drop onto project bucket & batch add). */
  async grantMemberProject(username, projectId) {
    const row = (store.get('accounts').rows ?? []).find((entry) => entry.username === username);
    const current = Array.isArray(row?.projects) ? row.projects.map(Number) : [];
    const pid = Number(projectId);
    if (current.includes(pid)) return { ok: true, already: true };
    return actions.toggleMemberProject(username, pid);
  },

  /** REQ-028: idempotent grant (for drag-drop onto group bucket & batch add). */
  async grantMemberGroup(username, groupId) {
    const row = (store.get('accounts').rows ?? []).find((entry) => entry.username === username);
    if (row?.role === 'admin') return { ok: true, already: true, admin: true };
    const current = Array.isArray(row?.groups) ? row.groups : [];
    if (current.includes(groupId)) return { ok: true, already: true };
    await actions.toggleMemberGroup(username, groupId);
    return { ok: true, already: false };
  },

  /** REQ-028: batch point-and-click add multiple members to a project or group. */
  async batchGrantBucket(kind, targetId, usernames = []) {
    for (const username of usernames) {
      if (kind === 'project') await actions.grantMemberProject(username, targetId);
      else if (kind === 'group') await actions.grantMemberGroup(username, targetId);
    }
  },

  /** REQ-028: toggle a capability directly on an existing group card and save immediately. */
  async toggleExistingGroupCap(group, cap) {
    const current = Array.isArray(group?.caps) ? group.caps : [];
    const caps = current.includes(cap) ? current.filter((c) => c !== cap) : [...current, cap];
    store.set('groups', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'groups',
        args: { action: 'save', id: group.id, name: group.name, caps },
      });
      if (!res?.ok) store.set('groups', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else store.set('groups', { rows: res.groups ?? [] });
    } catch (e) {
      store.set('groups', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async loadFeedback() {
    try {
      const res = await api('/spark-dash/api/feedback/list');
      store.set('feedback', { list: res.ok ? res.reports ?? [] : [] });
    } catch {
      store.set('feedback', { list: [] });
    }
  },

  /** REQ-025: Feishu group webhook config (admin only, masked URLs only). */
  async loadNotifyConfig() {
    try {
      const res = await api('/spark-dash/api/admin/notify');
      if (res?.ok && res.notify) store.set('notify', { data: res.notify });
    } catch {
      /* ignore */
    }
  },

  async saveNotifyConfig(payload) {
    store.set('notify', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/admin/notify', { action: 'save', ...payload });
      if (!res?.ok) {
        store.set('notify', { busy: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return { ok: false };
      }
      store.set('notify', { busy: false, data: res.notify, note: { tone: 'ok', text: translate('feishuSaved') } });
      return { ok: true };
    } catch (e) {
      store.set('notify', { busy: false, note: { tone: 'bad', text: message(e) } });
      return { ok: false };
    }
  },

  async deleteNotifyConfig(projectId = null) {
    store.set('notify', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/admin/notify', { action: 'delete', ...(projectId ? { project_id: projectId } : {}) });
      if (res?.ok && res.notify) store.set('notify', { busy: false, data: res.notify, note: { tone: 'ok', text: translate('feishuSaved') } });
      else store.set('notify', { busy: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
    } catch (e) {
      store.set('notify', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async testNotifyWebhook(projectId = null, projectName = '') {
    store.set('notify', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/admin/notify', {
        action: 'test',
        ...(projectId ? { project_id: projectId, project_name: projectName } : {}),
      });
      store.set('notify', {
        busy: false,
        note: res?.ok
          ? { tone: 'ok', text: translate('feishuTestOk') }
          : { tone: 'bad', text: res?.detail || res?.error || 'failed' },
      });
      return res;
    } catch (e) {
      store.set('notify', { busy: false, note: { tone: 'bad', text: message(e) } });
      return { ok: false };
    }
  },
};
