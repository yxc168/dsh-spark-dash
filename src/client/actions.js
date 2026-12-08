/**
 * Everything the panel does: the fetches, the writes, the jobs it polls.
 *
 * These used to be closures inside SparkPage, which is why a handler could only
 * be reached from the tab body that happened to be built in the same scope. They
 * are plain functions over the store now, so a tab calls the action it needs and
 * nothing else has to know about it.
 */
import { api } from './core.js';
import { store } from './state.js';

/**
 * Note text comes from the locale table, and the table is bound by the page when
 * it renders (`t` is a prop, not a module). One setter keeps actions free of a
 * translator argument in twenty signatures.
 */
let translate = (key) => key;
export const setTranslator = (fn) => {
  translate = typeof fn === 'function' ? fn : (key) => key;
};

const post = (path, body) =>
  api(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? null : { body: JSON.stringify(body) }),
  });

const message = (error) => error?.message ?? String(error);

const hostChoice = () => store.get('ui').hostChoice;
/** The host the status view resolved, not the raw choice: the default can be a LAN alias this Mac cannot reach. */
const resolvedHost = () => store.get('status').row?.host?.alias ?? hostChoice() ?? undefined;
const query = (host) => (host ? `?host=${encodeURIComponent(host)}` : '');

export const actions = {
  /** The page's own navigation: tabs are store state, not local state. */
  openTab(id) {
    store.set('ui', { tab: id });
  },

  /**
   * Dev preview: render the page with a member's permissions so the owner can
   * check the colleague's view without logging out. Display only — requests
   * still run with the owner's credentials, so the data stays real.
   */
  setPreview(role) {
    const value = role === 'member' ? 'member' : null;
    const currentTab = store.get('ui').tab;
    const adminOnlyTabs = ['users', 'models', 'services', 'bench'];
    const nextTab = value === 'member' && adminOnlyTabs.includes(currentTab) ? 'overview' : currentTab;
    store.set('ui', { preview: value, tab: nextTab });
    try {
      localStorage.setItem('spark-dash.preview', value ?? '');
    } catch {
      /* a machine without storage just loses the choice on reload */
    }
  },

  setAuthForm(patch) {
    store.set('auth', { form: { ...store.get('auth').form, ...patch } });
  },

  setAuthMode(mode) {
    store.set('auth', { mode, error: null });
  },

  setPwForm(patch) {
    store.set('accounts', { pwForm: { ...store.get('accounts').pwForm, ...patch } });
  },

  setAdminForm(patch) {
    store.set('accounts', { form: { ...store.get('accounts').form, ...patch } });
  },

  async loadStatus() {
    store.set('status', { busy: true, error: null });
    try {
      let next = await api(`/spark-dash/api/status${query(hostChoice())}`);
      // With no explicit choice, fall through the known hosts until one answers:
      // the LAN alias is unreachable whenever this Mac is away from home, and an
      // empty page would look like a broken plugin.
      if (!hostChoice() && !next.ok) {
        for (const choice of (next.hosts ?? []).slice(0, 4)) {
          if (choice.alias === next.host?.alias) continue;
          const candidate = await api(`/spark-dash/api/status?host=${encodeURIComponent(choice.alias)}`).catch(() => null);
          if (candidate?.ok || candidate?.reachable) {
            next = candidate;
            store.set('ui', { hostChoice: choice.alias });
            break;
          }
        }
      }
      store.set('status', { row: next, busy: false });
      // Seed the write form with the endpoint that actually answers — the usual
      // mistake is writing a LAN address that this Mac cannot reach.
      if (next.endpoint) {
        const form = store.get('agents').form;
        store.set('agents', {
          form: {
            ...form,
            baseURL: form.baseURL || next.endpoint.baseURL,
            modelId: form.modelId || next.endpoint.model,
            context: next.endpoint.contextLength || form.context,
          },
        });
      }
    } catch (e) {
      store.set('status', { busy: false, error: message(e) });
    }
  },

  /** Capabilities cost an extra round trip, so they load with the tab that shows them. */
  async loadCapabilities() {
    if (store.get('agents').caps) return;
    try {
      const res = await post('/spark-dash/api/capabilities', { host: resolvedHost() });
      if (res?.ok) store.set('agents', { caps: res });
    } catch {
      /* the badges are a nicety; the tab still works without them */
    }
  },

  async loadDashboard() {
    try {
      const res = await api(`/spark-dash/api/dashboard${query(resolvedHost())}`);
      if (res.ok) store.set('dashboard', { data: res, error: null });
      else store.set('dashboard', { error: res.error ?? 'cannot read the dashboard' });
    } catch (e) {
      store.set('dashboard', { error: message(e) });
    }
  },

  async loadModels() {
    store.set('models', { busy: true, error: null });
    try {
      const url = `/spark-dash/api/models${query(resolvedHost())}`;
      // Keep the raw outcome visible: when this tab is empty, the one thing worth
      // knowing is what the request actually returned.
      const raw = await fetch(url, { headers: { Accept: 'application/json' } });
      const text = await raw.text();
      let rows = 0;
      try {
        rows = (JSON.parse(text)?.models ?? []).length;
      } catch {
        rows = -1;
      }
      store.set('models', { debug: `${url} → HTTP ${raw.status} · rows: ${rows} · ${text.slice(0, 160)}` });
      let res = null;
      try {
        res = JSON.parse(text);
      } catch {
        res = null;
      }
      if (!res) {
        store.set('models', { rows: [], busy: false, error: 'the server did not answer with JSON (see the line below)' });
        return;
      }
      store.set('models', { rows: res.models ?? [], busy: false });
      if (!res.ok && res.error) store.set('models', { error: res.error });
    } catch (e) {
      store.set('models', { busy: false, error: message(e), debug: `fetch failed: ${e?.name ?? 'Error'} · ${e?.message ?? e}` });
    }
  },

  async switchModel(model) {
    store.set('models', { switchAsk: null, switchJob: { state: 'running', stages: [] }, error: null });
    try {
      const res = await post('/spark-dash/api/switch', { host: resolvedHost(), id: model.id, model });
      if (res.job) store.set('models', { switchJob: res.job });
      if (!res.ok && res.error) store.set('models', { error: res.error });
    } catch (e) {
      store.set('models', { error: message(e), switchJob: null });
    }
  },

  async updateModel(model, restart) {
    store.set('models', { updateJob: { state: 'running', stages: [], modelId: model.id } });
    try {
      const res = await post('/spark-dash/api/update', { host: resolvedHost(), model, restart });
      if (res.job) store.set('models', { updateJob: { ...res.job, modelId: model.id } });
      if (!res.ok && res.error) store.set('models', { error: res.error });
    } catch (e) {
      store.set('models', { error: message(e), updateJob: null });
    }
  },

  async askDelete(model) {
    store.set('models', { delAsk: model.id, delPlan: null, delJob: null });
    try {
      const res = await post('/spark-dash/api/delete/plan', { host: resolvedHost(), model });
      store.set('models', { delPlan: res });
      if (!res.ok) store.set('models', { error: res.error ?? 'cannot inspect this model' });
    } catch (e) {
      store.set('models', { error: message(e) });
    }
  },

  async deleteModel(model) {
    store.set('models', { delJob: { state: 'running', stages: [] } });
    try {
      const res = await post('/spark-dash/api/delete', { host: resolvedHost(), model });
      if (res.job) store.set('models', { delJob: res.job });
      if (!res.ok && res.error) store.set('models', { error: res.error });
    } catch (e) {
      store.set('models', { error: message(e), delJob: null });
    }
  },

  /** Follow a switch/update/delete job until it settles, then re-read what it changed. */
  async pollSwitchJob(job) {
    try {
      const res = await api(`/spark-dash/api/job?id=${encodeURIComponent(job.id)}`);
      store.set('models', { switchJob: res.job });
      if (res.job?.state !== 'running') {
        await actions.loadStatus();
        await actions.loadModels();
      }
    } catch {
      /* keep the last known stages */
    }
  },

  async pollUpdateJob(job) {
    try {
      const res = await api(`/spark-dash/api/job?id=${encodeURIComponent(job.id)}`);
      store.set('models', { updateJob: { ...res.job, modelId: job.modelId } });
      if (res.job?.state !== 'running') {
        await actions.loadModels();
        await actions.loadDashboard();
      }
    } catch {
      /* keep the last known stages */
    }
  },

  async loadGateway() {
    try {
      const res = await api('/spark-dash/api/gateway');
      store.set('gateway', { data: res.ok ? res : { ok: false, mode: 'unpaired', error: res.error }, error: null });
    } catch (e) {
      store.set('gateway', { data: { ok: false, mode: 'unpaired', error: message(e) }, error: message(e) });
    }
  },

  async loadUsage() {
    try {
      const res = await api('/spark-dash/api/usage');
      if (res?.ok) store.set('usage', { data: res, error: null });
      else store.set('usage', { error: res?.error ?? 'cannot read usage' });
    } catch (e) {
      store.set('usage', { error: message(e) });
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

  async restartApp(force) {
    store.set('ui', { restartNote: null });
    try {
      const res = await post('/spark-dash/api/restart', { confirm: true, force: Boolean(force) });
      if (res.ok) store.set('ui', { restartOpen: false, restartNote: { tone: 'ok', text: translate('restarting') } });
      else if (res.running) {
        store.set('ui', { restartRunning: res.running, restartNote: { tone: 'bad', text: `${res.running} ${translate('restartRunning')}` } });
      } else store.set('ui', { restartNote: { tone: 'bad', text: res.error ?? 'failed' } });
    } catch (e) {
      store.set('ui', { restartNote: { tone: 'bad', text: message(e) } });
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

  /** Organizations & projects management (REQ-017). */
  async loadAdminProjects() {
    try {
      const res = await post('/spark-dash/api/admin', { op: 'projects', args: { action: 'list' } });
      if (res?.ok) {
        const orgs = res.orgs ?? [];
        const currentForm = store.get('projects').form;
        store.set('projects', {
          orgs,
          rows: res.projects ?? [],
          form: { ...currentForm, org_id: currentForm.org_id || (orgs[0] ? String(orgs[0].id) : '') },
        });
      } else {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      }
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  setOrgForm(patch) {
    store.set('projects', { orgForm: { ...store.get('projects').orgForm, ...patch } });
  },

  async saveOrg() {
    const { orgForm } = store.get('projects');
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'projects',
        args: { action: 'org-save', ...(orgForm.id ? { id: Number(orgForm.id) } : null), name: orgForm.name },
      });
      if (!res?.ok) store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [], orgForm: { id: '', name: '' }, note: null });
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async deleteOrg(id) {
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', { op: 'projects', args: { action: 'org-delete', id } });
      if (!res?.ok) store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [], note: null });
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  setProjectForm(patch) {
    store.set('projects', { form: { ...store.get('projects').form, ...patch } });
  },

  editProject(project) {
    store.set('projects', {
      form: {
        id: String(project.id),
        org_id: String(project.org_id ?? ''),
        name: project.name ?? '',
        aliases: project.aliases ?? '',
        description: project.description ?? '',
        url: project.url ?? '',
        status: project.status ?? 'active',
      },
      note: null,
    });
  },

  async saveProject() {
    const { form, orgs } = store.get('projects');
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'projects',
        args: {
          action: 'project-save',
          ...(form.id ? { id: Number(form.id) } : null),
          org_id: form.org_id ? Number(form.org_id) : (orgs[0]?.id ?? undefined),
          name: form.name,
          aliases: form.aliases,
          description: form.description,
          url: form.url ?? '',
          status: form.status || 'active',
        },
      });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      } else {
        store.set('projects', {
          orgs: res.orgs ?? [],
          rows: res.projects ?? [],
          form: { id: '', org_id: orgs[0] ? String(orgs[0].id) : '', name: '', aliases: '', description: '', url: '', status: 'active' },
          note: null,
        });
        void actions.loadProjects();
      }
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  /** REQ-023: Project inbox (requirements, bugs & linked todos) + multi-file upload. */
  async loadProjectInbox(projectId) {
    const pid = projectId != null ? Number(projectId) : store.get('projects').selectedId;
    if (!pid) return;
    store.set('projects', { selectedId: pid, inboxBusy: true, note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', { action: 'inbox', project_id: pid, ready_only: false });
      if (res?.ok) {
        store.set('projects', {
          selectedId: pid,
          inboxItems: res.items ?? [],
          linkedTodos: res.linkedTodos ?? [],
          inboxBusy: false,
        });
      } else {
        store.set('projects', { inboxBusy: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
      }
    } catch (e) {
      store.set('projects', { inboxBusy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async submitProjectItem({ project_id, kind, title, content, files = [] }) {
    store.set('projects', { submitting: true, note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', {
        action: 'create',
        project_id: Number(project_id),
        kind,
        title: String(title ?? '').trim(),
        content: String(content ?? '').trim(),
      });
      if (!res?.ok || !res.item?.id) {
        store.set('projects', { submitting: false, note: { tone: 'bad', text: res?.error ?? '提交失败' } });
        return false;
      }
      const itemId = res.item.id;
      for (const file of Array.from(files ?? [])) {
        if (!file || file.size > 20 * 1024 * 1024) continue;
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const raw = String(reader.result ?? '');
            const idx = raw.indexOf(',');
            resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
          };
          reader.onerror = () => reject(new Error('读取文件失败'));
          reader.readAsDataURL(file);
        });
        await post('/spark-dash/api/projects/attachments', {
          action: 'upload',
          item_id: itemId,
          filename: file.name || 'attachment.bin',
          mime: file.type || '',
          content_base64: base64,
        });
      }
      store.set('projects', { submitting: false });
      void actions.loadProjects();
      void actions.loadTodoSummary();
      await actions.loadProjectInbox(Number(project_id));
      return true;
    } catch (e) {
      store.set('projects', { submitting: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async updateProjectItem(id, patch) {
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', { action: 'update', id, ...patch });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? '更新失败' } });
        return false;
      }
      void actions.loadProjects();
      void actions.loadTodoSummary();
      const pid = store.get('projects').selectedId;
      if (pid) await actions.loadProjectInbox(pid);
      return true;
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async deleteProjectItem(id) {
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', { action: 'delete', id });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? '删除失败' } });
        return;
      }
      void actions.loadProjects();
      void actions.loadTodoSummary();
      const pid = store.get('projects').selectedId;
      if (pid) await actions.loadProjectInbox(pid);
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async toggleProjectStatus(project) {
    store.set('projects', { note: null });
    try {
      const action = project.status === 'archived' ? 'project-activate' : 'project-archive';
      const res = await post('/spark-dash/api/admin', { op: 'projects', args: { action, id: project.id } });
      if (!res?.ok) store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else {
        store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [], note: null });
        void actions.loadProjects();
      }
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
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
        return;
      }
      store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [] });
      await actions.loadAccounts();
      void actions.loadProjects();
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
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

  async checkPlugin() {
    try {
      const res = await api('/spark-dash/api/plugin');
      store.set('plugin', { info: res });
    } catch (e) {
      store.set('plugin', { info: { ok: false, error: message(e) } });
    }
  },

  async applyPluginUpdate() {
    store.set('plugin', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/plugin/apply');
      if (res.ok) {
        store.set('plugin', {
          busy: false,
          note: { tone: 'ok', text: `${translate('updateDone')} · ${res.from} → ${res.to}` },
        });
        await actions.checkPlugin();
      } else {
        store.set('plugin', { busy: false, note: { tone: 'bad', text: `${translate('error')}: ${res.error}` } });
      }
    } catch (e) {
      store.set('plugin', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async rollbackPlugin() {
    store.set('plugin', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/plugin/rollback');
      store.set('plugin', {
        busy: false,
        note: res.ok ? { tone: 'ok', text: `${translate('rollbackDone')} → v${res.restored}` } : { tone: 'bad', text: res.error ?? '' },
      });
      await actions.checkPlugin();
    } catch (e) {
      store.set('plugin', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  setSiteForm(patch) {
    store.set('sites', { form: { ...store.get('sites').form, ...patch } });
  },

  /** Fill the form from an existing card: saving then updates that key. */
  editSite(site) {
    store.set('sites', { form: { key: site.key, name: site.name, url: site.url }, note: null });
  },

  /** The company sites live on the gateway, so every machine shows the same cards. */
  async loadSites() {
    try {
      const res = await api('/spark-dash/api/sites');
      if (res?.ok) store.set('sites', { rows: res.sites ?? [], error: null });
      else store.set('sites', { error: res?.error ?? 'cannot read the site list' });
    } catch (e) {
      store.set('sites', { error: message(e) });
    }
  },

  async saveSite() {
    const form = store.get('sites').form;
    store.set('sites', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/sites', { action: 'save', key: form.key, name: form.name, url: form.url });
      if (!res.ok) store.set('sites', { busy: false, note: { tone: 'bad', text: res.error ?? 'failed' } });
      else store.set('sites', { busy: false, rows: res.sites ?? [], form: { key: '', name: '', url: '' }, note: null });
    } catch (e) {
      store.set('sites', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async deleteSite(key) {
    store.set('sites', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/sites', { action: 'delete', key });
      if (!res.ok) store.set('sites', { busy: false, note: { tone: 'bad', text: res.error ?? 'failed' } });
      else store.set('sites', { busy: false, rows: res.sites ?? [], note: null });
    } catch (e) {
      store.set('sites', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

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

  async reassignTodo(id, assignee) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'update', id, assignee });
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

  async submitTodoReply(id, replyText, mode = 'complete') {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', {
        action: 'reply',
        id,
        reply_text: String(replyText ?? ''),
        mode,
      });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
        return false;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async uploadTodoAttachment(todoId, file) {
    if (!file) return false;
    if (file.size > 20 * 1024 * 1024) {
      store.set('todos', { note: { tone: 'bad', text: '单个附件不能超过 20MB' } });
      return false;
    }
    store.set('todos', { saving: true, note: null });
    try {
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          const comma = result.indexOf(',');
          resolve(comma >= 0 ? result.slice(comma + 1) : result);
        };
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      const res = await post('/spark-dash/api/todos/attachments', {
        action: 'upload',
        todo_id: todoId,
        filename: file.name || 'attachment.bin',
        mime: file.type || '',
        content_base64: base64,
      });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '上传失败' } });
        return false;
      }
      store.set('todos', { saving: false });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async deleteTodoAttachment(attId) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos/attachments', { action: 'delete', id: attId });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '删除失败' } });
        return false;
      }
      store.set('todos', { saving: false });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async transferTodo(id, to, note = '') {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'transfer', id, to, note });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '转交失败' } });
        return false;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
      return true;
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async cancelTodoTransfer(id) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'cancel_transfer', id });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '撤回失败' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async acceptTodoTransfer(id) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'accept_transfer', id });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '接收失败' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async rejectTodoTransfer(id, note = '') {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'reject_transfer', id, note });
      if (!res?.ok) {
        store.set('todos', { saving: false, note: { tone: 'bad', text: res?.error ?? '退回失败' } });
        return;
      }
      store.set('todos', { saving: false, ...(res.summary ? { summary: res.summary } : null) });
      await actions.loadTodos();
    } catch (e) {
      store.set('todos', { saving: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async deleteTodo(id) {
    store.set('todos', { saving: true, note: null });
    try {
      const res = await post('/spark-dash/api/todos', { action: 'delete', id });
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

  async loadServices() {
    store.set('services', { busy: 'load', error: null });
    try {
      const res = await api(`/spark-dash/api/services${query(resolvedHost())}`);
      store.set('services', { rows: res.services ?? [], busy: null });
      if (!res.ok && res.error) store.set('services', { error: res.error });
    } catch (e) {
      store.set('services', { busy: null, error: message(e) });
    }
  },

  async serviceAct(service, action) {
    store.set('services', { busy: `${service.id}:${action}`, error: null });
    try {
      const res = await post('/spark-dash/api/services/action', { host: resolvedHost(), service, action });
      const note = { action, detail: res.detail ?? null, kept: res.kept ?? null };
      store.set('services', { note, busy: null, error: res.ok ? null : res.error ?? res.detail ?? 'action failed' });
      await actions.loadServices();
    } catch (e) {
      store.set('services', { busy: null, error: message(e) });
    }
  },

  async loadBenchHistory() {
    try {
      const res = await api('/spark-dash/api/bench');
      store.set('bench', { history: res.history ?? [] });
    } catch {
      /* history is a nicety; a failure must not blank the page */
    }
  },

  async runBench() {
    store.set('bench', { busy: true, error: null });
    try {
      const res = await post('/spark-dash/api/bench', { host: resolvedHost(), contextTokens: 131072 });
      if (!res.ok) store.set('bench', { busy: false, error: res.error ?? 'measurement failed' });
      else store.set('bench', { busy: false, run: res.run, ...(res.history ? { history: res.history } : null) });
      if (!res.history) await actions.loadBenchHistory();
    } catch (e) {
      store.set('bench', { busy: false, error: message(e) });
    }
  },

  async checkPlan(kind = 'llm') {
    store.set('deploy', { planKind: kind, planBusy: true, plan: null });
    store.set('status', { error: null });
    try {
      const res = await post('/spark-dash/api/deploy/plan', { host: resolvedHost(), url: store.get('deploy').url, kind });
      store.set('deploy', { plan: res, planBusy: false });
      if (!res.ok && res.error) store.set('status', { error: res.error });
    } catch (e) {
      store.set('deploy', { planBusy: false });
      store.set('status', { error: message(e) });
    }
  },

  async startDeploy(kind = 'llm') {
    store.set('deploy', { planKind: kind, jobBusy: true });
    store.set('status', { error: null });
    try {
      const res = await post('/spark-dash/api/deploy', { host: resolvedHost(), url: store.get('deploy').url, kind });
      if (res.job) store.set('deploy', { job: { ...res.job, stages: res.job.stages ?? [] } });
      if (!res.ok && res.error) store.set('status', { error: res.error });
    } catch (e) {
      store.set('status', { error: message(e) });
    } finally {
      store.set('deploy', { jobBusy: false });
    }
  },

  async pollDeployJob(job) {
    try {
      const res = await api(`/spark-dash/api/deploy/status?id=${encodeURIComponent(job.id)}`);
      store.set('deploy', { job: res.job });
    } catch {
      /* keep the last known stage list */
    }
  },

  /** Write the endpoint into the local agents (member: their own DSH). */
  async writeAgents(action, override = {}) {
    const form = store.get('agents').form;
    const caps = store.get('agents').caps ?? store.get('status').row?.capabilities;
    store.set('agents', { busy: action });
    store.set('status', { error: null });
    try {
      const res = await post('/spark-dash/api/agents', {
        action,
        host: resolvedHost(),
        baseURL: override.baseURL ?? form.baseURL,
        modelId: override.modelId ?? form.modelId,
        context: override.context ?? (Number(form.context) || undefined),
        alias: override.alias ?? (form.alias || undefined),
        modalities: caps?.modalities,
      });
      store.set('agents', { result: res, busy: null });
      if (!res.ok && res.error) store.set('status', { error: res.error });
      await actions.loadStatus();
    } catch (e) {
      store.set('agents', { busy: null });
      store.set('status', { error: message(e) });
    }
  },

  /**
   * Every data source the page shows, so a new tab cannot be added without being
   * loaded when the page opens.
   *
   * The dashboard is not here: it needs a capability (REQ-003), and a member
   * without it must not poll a 403 every two seconds. The overview tab asks for
   * it on entry instead.
   */
  loadAll() {
    void actions.loadStatus();
    void actions.loadBenchHistory();
    void actions.loadModels();
    void actions.loadServices();
  },
};
