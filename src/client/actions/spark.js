import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const sparkActions = {
  /** REQ-011: single-roundtrip overview aggregate with fallback. */
  async loadOverview() {
    store.set('status', { busy: true, error: null });
    try {
      const res = await api(`/spark-dash/api/overview${query(hostChoice())}`);
      if (res?.ok) {
        if (res.gateway) store.set('gateway', { data: res.gateway });
        if (res.auth) store.set('auth', { session: res.auth });
        if (res.usage) store.set('usage', { data: res.usage });
        if (res.status) {
          store.set('status', { row: res.status, busy: false });
          if (res.status.endpoint) {
            const form = store.get('agents').form;
            store.set('agents', {
              form: {
                ...form,
                baseURL: form.baseURL || res.status.endpoint.baseURL,
                modelId: form.modelId || res.status.endpoint.model,
                context: res.status.endpoint.contextLength || form.context,
              },
            });
          }
        } else {
          store.set('status', { busy: false });
        }
        if (res.dashboard) {
          store.set('dashboard', res.dashboard.ok ? { data: res.dashboard, error: null } : { error: res.dashboard.error ?? 'unavailable' });
        }
        return res;
      }
    } catch {
      /* fall through to fine-grained endpoints */
    }
    store.set('status', { busy: false });
    return null;
  },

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
    // Single flight: a second call while this one runs is a no-op. The tab's
    // enter() used to be able to fire this on every render, and each call scans
    // recipes over SSH -- cheap to guard, expensive to repeat.
    if (actions.__loadingModels) return;
    actions.__loadingModels = true;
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
    } finally {
      actions.__loadingModels = false;
    }
  },

  // 0.53.0: switch / deploy / delete carry the L2 confirmation from ConfirmGate.
  async switchModel(model, confirm = {}) {
    store.set('models', { switchAsk: null, switchJob: { state: 'running', stages: [] }, error: null });
    try {
      const res = await post('/spark-dash/api/switch', { host: resolvedHost(), id: model.id, model, ...confirm });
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

  async deleteModel(model, confirm = {}) {
    store.set('models', { delJob: { state: 'running', stages: [] } });
    try {
      const res = await post('/spark-dash/api/delete', { host: resolvedHost(), model, ...confirm });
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

  async loadUsage() {
    try {
      const res = await api('/spark-dash/api/usage');
      if (res?.ok) store.set('usage', { data: res, error: null });
      else store.set('usage', { error: res?.error ?? 'cannot read usage' });
    } catch (e) {
      store.set('usage', { error: message(e) });
    }
  },

  async loadServices() {
    if (actions.__loadingServices) return;
    actions.__loadingServices = true;
    store.set('services', { busy: 'load', error: null });
    try {
      const res = await api(`/spark-dash/api/services${query(resolvedHost())}`);
      store.set('services', { rows: res.services ?? [], busy: null });
      if (!res.ok && res.error) store.set('services', { error: res.error });
    } catch (e) {
      store.set('services', { busy: null, error: message(e) });
    } finally {
      actions.__loadingServices = false;
    }
  },

  async serviceAct(service, action, confirm = {}) {
    store.set('services', { busy: `${service.id}:${action}`, error: null });
    try {
      const res = await post('/spark-dash/api/services/action', { host: resolvedHost(), service, action, ...confirm });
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
    const url = store.get('deploy').url;
    store.set('deploy', { planKind: kind, planBusy: true, plan: null });
    store.set('status', { error: null });
    try {
      const res = await post('/spark-dash/api/deploy/plan', { host: resolvedHost(), url, kind });
      // Remember which link this plan describes: the deploy dialog must not reuse
      // a preflight from a different recipe.
      store.set('deploy', { plan: { ...res, url }, planBusy: false });
      if (!res.ok && res.error) store.set('status', { error: res.error });
      return res;
    } catch (e) {
      store.set('deploy', { planBusy: false });
      store.set('status', { error: message(e) });
      return null;
    }
  },

  async startDeploy(kind = 'llm', confirm = {}) {
    store.set('deploy', { planKind: kind, jobBusy: true });
    store.set('status', { error: null });
    try {
      const res = await post('/spark-dash/api/deploy', { host: resolvedHost(), url: store.get('deploy').url, kind, ...confirm });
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
      const next = res.job;
      // A finished deploy just wrote a new recipe under ~/spark-deploy; refresh
      // the catalog so the panel can see and start it without a reload.
      if (next?.state === 'done' && job.state !== 'done') void actions.loadModels();
      store.set('deploy', { job: next });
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
    // 0.50.0: every read follows the viewer's menus. The project list draws the
    // rail, so it always loads; the machine data only when a menu opens it.
    const menus = store.get('auth')?.session?.menus;
    const allowed = (need) => {
      if (!Array.isArray(menus)) return true; // older gateway: behave as before
      if (menus.includes('*')) return true;
      const wanted = Array.isArray(need) ? need : [need];
      return wanted.some((id) => menus.includes(id));
    };
    void actions.loadProjects();
    if (allowed('menu.overview')) {
      void actions.loadStatus();
      void actions.loadBenchHistory();
    }
    if (allowed(['menu.models', 'menu.aiagent'])) {
      void actions.loadModels();
      void actions.loadServices();
    }
  },
};
