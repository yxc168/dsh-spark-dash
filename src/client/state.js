/**
 * The panel's single store.
 *
 * SparkPage used to hold ~40 `useState` cells, so every tab body was built inside
 * the page's own scope and any keystroke re-rendered all of them. The data now
 * lives in named slices: a tab subscribes to the slices it renders, and a slice
 * that did not change does not re-render the tabs that do not read it.
 *
 * A slice is a plain object and is replaced (never mutated) on every write, so
 * `useSyncExternalStore` sees a new reference exactly when that slice changed.
 */
import { useSyncExternalStore } from './core.js';

/** Everything the page starts from: unknown, empty, nothing asked yet. */
export const initialState = {
  /** `/api/gateway` answer: this machine is the owner's, a member's, or unpaired. */
  gateway: { data: null, error: null },
  /** The machine: `/api/status`, whose host answered, and the write form seed. */
  status: { row: null, busy: false, error: null },
  /** Live dashboard (/api/dashboard), polled at sparkDash's collection cadence. */
  dashboard: { data: null, error: null },
  /** Recipes and the jobs that switch, update or remove them. */
  models: {
    rows: [],
    busy: false,
    error: null,
    debug: null,
    switchAsk: null,
    switchJob: null,
    updateJob: null,
    delAsk: null,
    delPlan: null,
    delJob: null,
  },
  /** Company site cards: one list on the gateway, editable by the owner (REQ-005). */
  sites: { rows: [], busy: false, error: null, form: { key: '', name: '', url: '' }, note: null },
  /** Team todos (REQ-015, REQ-017): single-assignee tasks backed by gateway SQLite. */
  todos: {
    rows: [],
    incomingTransfers: [],
    members: [],
    directory: [],
    projects: [],
    summary: {
      myOpenCount: 0,
      myOverdueCount: 0,
      incomingTransferCount: 0,
      myBadgeCount: 0,
      adminPendingInboxCount: 0,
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
    scope: 'mine',
    status: 'open',
    projectFilter: '',
    busy: false,
    saving: false,
    error: null,
    note: null,
    composerOpen: false,
    form: { id: null, title: '', description: '', assignee: '', project_id: '', priority: 'normal', due_date: '' },
    // REQ-019: in-panel natural-language one-liner dispatch
    nlText: '',
    nlBusy: false,
    nlError: null,
    drafts: [],
    publishingDrafts: false,
  },
  /** Small services (OCR, gateways) and the notes their actions return. */
  services: { rows: [], busy: null, error: null, note: null },
  /** Writing the endpoint into the local agents. */
  agents: { form: { baseURL: '', modelId: '', context: 262144, alias: '' }, result: null, busy: null, caps: null },
  /** Deploying a new recipe from a GitHub link. */
  deploy: { url: '', plan: null, planBusy: false, planKind: 'llm', job: null, jobBusy: false },
  /** Silent AI task state (deploy/update/health/service, REQ-041). */
  ai: { job: null },
  /** Runtime log tail (REQ-043). */
  logs: { lines: [] },
  /** The 128K benchmark and its history. */
  bench: { run: null, history: [], busy: false, error: null },
  /** Gateway usage: engine totals and this account's own numbers. */
  usage: { data: null, error: null },
  /** Admin: Feishu group webhook notification config (REQ-025, masked only). */
  notify: { data: { global: { enabled: false, configured: false, maskedUrl: '', hasSecret: false }, projects: {} }, busy: false, note: null },
  /** Account: session, login/register form, and the notes both produce. */
  auth: { session: null, mode: 'login', form: { username: '', password: '' }, busy: false, error: null, note: null },
  /** Admin: pending approvals, the account list and signed-in devices. */
  accounts: {
    rows: [],
    sessions: [],
    form: { username: '', password: '' },
    note: null,
    pwForm: { current: '', next: '' },
    pwNote: null,
  },
  /** Menu vocabulary for the per-account permission picker (0.50.0: one menu = one permission). */
  menus: { catalog: [], note: null },
  /** Organizations, projects, inbox items & admin management (REQ-017, REQ-023). */
  projects: {
    orgs: [],
    rows: [],
    visible: [],
    selectedId: null,
    inboxItems: [],
    linkedTodos: [],
    inboxBusy: false,
    submitting: false,
    orgForm: { id: '', name: '' },
    form: { id: '', org_id: '', name: '', aliases: '', description: '', url: '', status: 'active' },
    note: null,
  },
  /** Personal MCP token status & one-time reveal (REQ-018). */
  mcp: { active: false, prefix: '', createdAt: null, lastUsedAt: null, url: 'https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp', revealedToken: null, busy: false, note: null },
  /** Feedback reports. */
  feedback: { list: [], open: false, text: '', busy: false, note: null },
  /** Plugin version and the update/rollback actions. */
  plugin: { info: null, busy: false, note: null },
  /** Shell state: which tab, which host, which dialog is open. */
  /** Page chrome: active tab, host choice, dialogs. `preview` is a dev-only role override. */
  ui: { tab: 'overview', hostChoice: null, preview: null, restartOpen: false, restartRunning: 0, restartNote: null },
};

const clone = (value) => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)));

/**
 * A store of named slices.
 *
 * `set(name, patch)` shallow-merges one level: `set('models', { rows })` keeps
 * every other models field. Nested objects (a form) are replaced wholesale, which
 * is what a form edit wants anyway.
 */
function createStore(initial) {
  let slices = clone(initial);
  const listeners = new Map();
  const channels = new Map();

  const emit = (name) => {
    for (const fn of listeners.get(name) ?? []) fn();
  };

  const subscribe = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, new Set());
    listeners.get(name).add(fn);
    return () => listeners.get(name)?.delete(fn);
  };

  return {
    get: (name) => slices[name],
    /** Stable identity per slice, which `useSyncExternalStore` requires. */
    channel(name) {
      if (!channels.has(name)) channels.set(name, (fn) => subscribe(name, fn));
      return channels.get(name);
    },
    set(name, patch) {
      const current = slices[name] ?? {};
      slices[name] = typeof patch === 'function' ? patch(current) : { ...current, ...patch };
      emit(name);
    },
    replace(name, value) {
      slices[name] = value;
      emit(name);
    },
    /** Back to the initial state: one page, one store, and tests start clean. */
    reset() {
      slices = clone(initial);
      for (const name of listeners.keys()) emit(name);
    },
  };
}

/** A dev preview survives a reload; without storage (tests, SSR) it simply does not. */
function savedPreview() {
  try {
    return localStorage.getItem('spark-dash.preview') === 'member' ? 'member' : null;
  } catch {
    return null;
  }
}

export const store = createStore({ ...initialState, ui: { ...initialState.ui, preview: savedPreview() } });

/** Subscribe a component to one slice. Extra fields of the same slice are cheap. */
export const useSlice = (name) => useSyncExternalStore(store.channel(name), () => store.get(name), () => store.get(name));
