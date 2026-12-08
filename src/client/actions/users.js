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
        store.set('menus', { catalog: res.menuCatalog ?? [] });
        store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [] });
        store.set('feedback', { list: res.feedback ?? [] });
        return res;
      }
    } catch {
      /* fall back to individual endpoints */
    }
    await Promise.all([
      actions.loadAccounts(),
      actions.loadMenusCatalog(),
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
   * 0.50.0: a menu is the permission. The gateway decides with the list on each
   * account; the panel only shows and edits the checkboxes.
   */
  async loadMenusCatalog() {
    try {
      const res = await post('/spark-dash/api/admin', { op: 'menus', args: { action: 'list' } });
      if (res.ok) store.set('menus', { catalog: res.catalog ?? [] });
      else store.set('menus', { note: { tone: 'bad', text: res.error ?? 'failed' } });
    } catch (e) {
      store.set('menus', { note: { tone: 'bad', text: message(e) } });
    }
  },

  /** Replace one account's menus (the checkbox list's Save button). */
  async setMemberMenus(username, menus) {
    try {
      const res = await post('/spark-dash/api/admin', { op: 'menus', args: { action: 'assign', username, menus } });
      if (!res?.ok) {
        store.set('menus', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return { ok: false, error: res?.error ?? 'failed' };
      }
      await actions.loadAccounts();
      return { ok: true };
    } catch (e) {
      store.set('menus', { note: { tone: 'bad', text: message(e) } });
      return { ok: false, error: message(e) };
    }
  },

  /** Clicking one menu chip removes or grants it immediately. */
  async toggleMemberMenu(username, menu) {
    const row = (store.get('accounts').rows ?? []).find((entry) => entry.username === username);
    if (row?.role === 'admin') return { ok: true, admin: true };
    const current = Array.isArray(row?.menus) ? row.menus : [];
    const next = current.includes(menu) ? current.filter((entry) => entry !== menu) : [...current, menu];
    return actions.setMemberMenus(username, next);
  },

  /** Replace one account's authorized projects (the checkbox list's Save button). */
  async setMemberProjects(username, projectIds) {
    const next = [...new Set((projectIds ?? []).map(Number).filter((id) => Number.isFinite(id)))];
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
      return { ok: true };
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
      return { ok: false, error: message(e) };
    }
  },

  /** Clicking a project chip's × revokes that one project. */
  async toggleMemberProject(username, projectId) {
    const row = (store.get('accounts').rows ?? []).find((entry) => entry.username === username);
    const current = Array.isArray(row?.projects) ? row.projects.map(Number) : [];
    const pid = Number(projectId);
    const next = current.includes(pid) ? current.filter((id) => id !== pid) : [...current, pid];
    return actions.setMemberProjects(username, next);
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
