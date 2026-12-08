import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const authActions = {
  setAuthForm(patch) {
    store.set('auth', { form: { ...store.get('auth').form, ...patch } });
  },

  setAuthMode(mode) {
    store.set('auth', { mode, error: null });
  },

  setPwForm(patch) {
    store.set('accounts', { pwForm: { ...store.get('accounts').pwForm, ...patch } });
  },

  async loadGateway() {
    try {
      const res = await api('/spark-dash/api/gateway');
      store.set('gateway', { data: res.ok ? res : { ok: false, mode: 'unpaired', error: res.error }, error: null });
    } catch (e) {
      store.set('gateway', { data: { ok: false, mode: 'unpaired', error: message(e) }, error: message(e) });
    }
  },

  async loadAuth() {
    try {
      const res = await api('/spark-dash/api/auth');
      store.set('auth', { session: res.ok ? res : null });
    } catch {
      store.set('auth', { session: null });
    }
  },

  async submitAuth() {
    const { mode, form } = store.get('auth');
    store.set('auth', { busy: true, error: null });
    try {
      const res = await post('/spark-dash/api/auth', { action: mode, username: form.username, password: form.password });
      if (!res.ok) {
        store.set('auth', { busy: false, error: res.error ?? translate('loginFailed') });
        return;
      }
      if (res.pending) {
        store.set('auth', { busy: false, mode: 'login', form: { username: '', password: '' }, note: translate('pendingNote') });
        return;
      }
      store.set('auth', { busy: false, form: { username: '', password: '' }, note: null });
      await actions.loadAuth();
      await actions.loadStatus();
      await actions.checkPlugin();
      void actions.loadTodoSummary();
    } catch (e) {
      store.set('auth', { busy: false, error: message(e) });
    }
  },

  async signOut() {
    await post('/spark-dash/api/auth', { action: 'logout' }).catch(() => null);
    store.set('todos', {
      rows: [],
      incomingTransfers: [],
      members: [],
      directory: [],
      projects: [],
      projectFilter: '',
      nlText: '',
      nlError: null,
      drafts: [],
      summary: {
        myOpenCount: 0,
        myOverdueCount: 0,
        incomingTransferCount: 0,
        myBadgeCount: 0,
        myOpenIds: [],
        incomingTransferIds: [],
        incomingTransfers: [],
        myCreatedDoneIds: [],
        myCreatedDoneTop: [],
        topOpen: [],
        createdOpenCount: 0,
        totalOpenCount: null,
        canViewAll: false,
        username: null,
      },
    });
    store.set('mcp', { active: false, prefix: '', createdAt: null, lastUsedAt: null, revealedToken: null, note: null });
    await actions.loadAuth();
  },

  async changeMyPassword() {
    const { pwForm } = store.get('accounts');
    store.set('accounts', { pwNote: null });
    try {
      const res = await post('/spark-dash/api/auth', { action: 'password', current: pwForm.current, next: pwForm.next });
      store.set('accounts', {
        pwNote: res.ok ? { tone: 'ok', text: translate('passwordChanged') } : { tone: 'bad', text: res.error ?? 'failed' },
      });
      if (res.ok) store.set('accounts', { pwForm: { current: '', next: '' } });
    } catch (e) {
      store.set('accounts', { pwNote: { tone: 'bad', text: message(e) } });
    }
  },

  /** Personal MCP token management (REQ-018): status / rotate / revoke. */
  async loadMcpToken() {
    try {
      const res = await api('/spark-dash/api/mcp/token');
      if (res?.ok) {
        store.set('mcp', {
          active: Boolean(res.active),
          prefix: res.prefix ?? '',
          createdAt: res.createdAt ?? null,
          lastUsedAt: res.lastUsedAt ?? null,
          url: res.url ?? 'https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp',
        });
      }
    } catch {
      /* ignore when signed out */
    }
  },

  async rotateMcpToken() {
    store.set('mcp', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/mcp/token', { action: 'rotate' });
      if (!res?.ok) {
        store.set('mcp', { busy: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return;
      }
      store.set('mcp', {
        busy: false,
        active: true,
        prefix: res.prefix ?? '',
        createdAt: res.createdAt ?? null,
        lastUsedAt: null,
        url: res.url ?? 'https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp',
        revealedToken: res.token ?? null,
        note: { tone: 'ok', text: translate('mcpTokenIssued') },
      });
    } catch (e) {
      store.set('mcp', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async revokeMcpToken() {
    store.set('mcp', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/mcp/token', { action: 'revoke' });
      if (!res?.ok) {
        store.set('mcp', { busy: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return;
      }
      store.set('mcp', {
        busy: false,
        active: false,
        prefix: '',
        createdAt: null,
        lastUsedAt: null,
        revealedToken: null,
        note: { tone: 'ok', text: translate('mcpTokenRevoked') },
      });
    } catch (e) {
      store.set('mcp', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async sendFeedback(summary) {
    const status = store.get('status');
    const agents = store.get('agents');
    const plugin = store.get('plugin');
    store.set('feedback', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/feedback', {
        summary,
        error: status.error ?? null,
        agentResult: agents.result,
        // the upgrade outcome lives in a small note, and that is exactly the text
        // a "the update failed" report needs
        pluginNote: plugin.note?.text ?? null,
        pluginInfo: plugin.info
          ? { running: plugin.info.running, latest: plugin.info.latest, newer: plugin.info.newer, error: plugin.info.error ?? null }
          : null,
        userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || '',
      });
      store.set('feedback', {
        busy: false,
        note: res.ok ? { tone: 'ok', text: `${translate('feedbackSent')}: ${res.id}` } : { tone: 'bad', text: res.error ?? 'failed' },
      });
    } catch (e) {
      store.set('feedback', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },
};
