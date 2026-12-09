import { BUNDLE, api, featureLevel, fill, h, listKey, quitHint, setOpen, traceStep, useIsOpen, useEffect, useRef, useState } from './core.js';
import { pollDashboard } from './poll.js';
import { permits } from './permissions.js';
import { C, Field, PasswordField, S, ensurePanelCss, kvRows } from './ui.js';
import { store, useSlice } from './state.js';
import { actions, setTranslator } from './actions.js';
import { ALL_TABS, TABS, projectBody } from './tabs/index.js';
import { tabEntryFor, canOpenTab, projectMenusFor } from './rail.js';

export function AccountChip({ auth, t, onOpen }) {
  const signedIn = Boolean(auth?.ok);
  const name = signedIn ? String(auth.session.username) : '';
  return h(
    'button',
    {
      type: 'button',
      className: 'sd-btn',
      onClick: onOpen,
      title: signedIn ? `${name}（${auth.session.role ?? ''}）` : t('signInHint'),
      'aria-label': signedIn ? `${t('account')}：${name}` : t('signIn'),
      style: { ...S.btn, display: 'inline-flex', alignItems: 'center', gap: 4, padding: '4px 8px', fontSize: 11, maxWidth: 130 },
    },
    h('span', { 'aria-hidden': true, style: { fontSize: 12 } }, signedIn ? '👤' : '🔑'),
    h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, signedIn ? name.slice(0, 10) : t('signIn'))
  );
}

import {
  detectNewTodos,
  notifyNewTodos,
  detectIncomingTransfers,
  notifyIncomingTransfers,
  detectCreatorCompletedTodos,
  notifyCreatorCompletedTodos,
} from './notifications.js';
export {
  detectNewTodos,
  notifyNewTodos,
  detectIncomingTransfers,
  notifyIncomingTransfers,
  detectCreatorCompletedTodos,
  notifyCreatorCompletedTodos,
};

export function SparkButton(props) {
  const t = props?.t ?? ((key) => key);
  const wide = props?.wide !== false;
  // REQ-020: full-width workbench card in wide sidebar, compact icon + badge in
  // collapsed rail. Update notice and todo badge coexist side by side.
  const [needsUpdate, setNeedsUpdate] = useState(null);
  const todosSlice = useSlice('todos');
  const projectsSlice = useSlice('projects');
  const seenIdsRef = useRef(null);
  const seenTransferIdsRef = useRef(null);
  const seenDoneCreatedIdsRef = useRef(null);
  const lastCheckAtRef = useRef(0);

  const openPanel = (targetTab = null) => {
    if (targetTab) actions.openTab(targetTab);
    // A pure render: asking the OS for a permission here put a native prompt on
    // the click path, and a prompt the window cannot show leaves the app waiting.
    traceStep('panel-open', targetTab ?? null);
    setOpen(true);
  };

  useEffect(() => {
    let alive = true;
    const check = async (force = false) => {
      const now = Date.now();
      if (!force && now - lastCheckAtRef.current < 1500) return;
      lastCheckAtRef.current = now;
      try {
        const res = await api('/spark-dash/api/plugin');
        if (!alive) return;
        const wanted = Boolean(res?.ok && (res.newer || res.pendingRestart));
        setNeedsUpdate(wanted ? { to: res.latest ?? res.current, pending: Boolean(res.pendingRestart) } : null);
      } catch {
        /* the dot is a nicety; a failed probe shows nothing */
      }
      try {
        const sum = await api('/spark-dash/api/todos/summary');
        if (!alive) return;
        if (sum?.ok) {
          const nextIds = Array.isArray(sum.myOpenIds) ? sum.myOpenIds : [];
          const nextTransferIds = Array.isArray(sum.incomingTransferIds) ? sum.incomingTransferIds : [];
          const nextDoneCreatedIds = Array.isArray(sum.myCreatedDoneIds) ? sum.myCreatedDoneIds : [];
          const topOpen = Array.isArray(sum.topOpen) ? sum.topOpen : [];
          const incomingTransfers = Array.isArray(sum.incomingTransfers) ? sum.incomingTransfers : [];
          const doneCreatedTop = Array.isArray(sum.myCreatedDoneTop) ? sum.myCreatedDoneTop : [];
          const added = detectNewTodos(seenIdsRef.current, nextIds, topOpen);
          const newTransfers = detectIncomingTransfers(seenTransferIdsRef.current, nextTransferIds, incomingTransfers);
          const newDone = detectCreatorCompletedTodos(seenDoneCreatedIdsRef.current, nextDoneCreatedIds, doneCreatedTop);
          seenIdsRef.current = nextIds;
          seenTransferIdsRef.current = nextTransferIds;
          seenDoneCreatedIdsRef.current = nextDoneCreatedIds;
          if (newTransfers.length > 0) {
            notifyIncomingTransfers(newTransfers, t, () => openPanel('todos'));
          } else if (added.length > 0) {
            notifyNewTodos(added, t, () => openPanel('todos'));
          } else if (newDone.length > 0) {
            notifyCreatorCompletedTodos(newDone, t, () => openPanel('todos'));
          }
          store.set('todos', {
            summary: {
              myOpenCount: Number(sum.myOpenCount ?? 0),
              myOverdueCount: Number(sum.myOverdueCount ?? 0),
              incomingTransferCount: Number(sum.incomingTransferCount ?? nextTransferIds.length),
              myBadgeCount: Number(sum.myBadgeCount ?? ((sum.myOpenCount ?? 0) + nextTransferIds.length)),
              adminPendingInboxCount: Number(sum.adminPendingInboxCount ?? 0),
              myOpenIds: nextIds,
              incomingTransferIds: nextTransferIds,
              incomingTransfers,
              myCreatedDoneIds: nextDoneCreatedIds,
              myCreatedDoneTop: doneCreatedTop,
              topOpen,
              createdOpenCount: Number(sum.createdOpenCount ?? 0),
              totalOpenCount: sum.totalOpenCount ?? null,
              canViewAll: Boolean(sum.canViewAll),
              username: sum.username ?? null,
            },
          });
        }
      } catch {
        /* todo badge is best-effort */
      }
    };
    void check(true);
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) void check(true);
    }, 20_000);
    const onFocus = () => void check(false);
    const onVis = () => {
      if (typeof document !== 'undefined' && !document.hidden) void check(false);
    };
    if (typeof window.addEventListener === 'function') window.addEventListener('focus', onFocus);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      alive = false;
      window.clearInterval(timer);
      if (typeof window.removeEventListener === 'function') window.removeEventListener('focus', onFocus);
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, []);

  const summary = todosSlice?.summary ?? {};
  const incomingTransferCount = Number(summary.incomingTransferCount ?? 0);
  const adminPendingInbox = Number(summary.adminPendingInboxCount ?? 0);
  const openTodos = Number(summary.myBadgeCount ?? ((summary.myOpenCount ?? 0) + incomingTransferCount));
  const overdueTodos = Number(summary.myOverdueCount ?? 0);
  const topOpen = Array.isArray(summary.topOpen) ? summary.topOpen.slice(0, 2) : [];
  const todoBadgeText = openTodos > 99 ? '99+' : String(openTodos);
  const updateLabel = needsUpdate
    ? needsUpdate.pending
      ? t('badgeRestart')
      : `${t('badgeUpdate')} ${needsUpdate.to ?? ''}`.trim()
    : null;
  const tooltipParts = [t('title')];
  if (openTodos > 0) {
    tooltipParts.push(
      `${openTodos} ${t('todoBadgeHint')}${overdueTodos > 0 ? `（${t('todoOverdue')} ${overdueTodos}）` : ''}`
    );
    if (topOpen[0]?.title) tooltipParts.push(topOpen[0].title);
  }
  if (updateLabel) {
    tooltipParts.push(
      needsUpdate.pending ? `${updateLabel}：更新已装好，${quitHint(t)}后重新打开即可生效` : updateLabel
    );
  }
  const titleText = tooltipParts.join(' — ');

  // Collapsed rail (`wide=false`): compact square icon button with red numeric badge.
  if (!wide) {
    return h(
      'button',
      {
        type: 'button',
        className: 'sd-btn',
        onClick: () => openPanel(openTodos > 0 ? 'todos' : null),
        title: titleText,
        'aria-label': titleText,
        style: {
          ...S.btn,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '4px 6px',
          minWidth: 28,
          height: 28,
          position: 'relative',
          ...(needsUpdate ? { borderColor: C.bad, color: C.bad } : null),
        },
      },
      h('span', { 'aria-hidden': true, style: { fontSize: 13 } }, '⚡'),
      openTodos > 0
        ? h(
            'span',
            {
              className: 'sd-num',
              style: {
                position: 'absolute',
                top: -5,
                right: -5,
                minWidth: 16,
                height: 16,
                padding: '0 4px',
                borderRadius: 99,
                background: C.bad,
                color: C.onPrimary,
                fontSize: 10,
                fontWeight: 700,
                lineHeight: '16px',
                textAlign: 'center',
                boxSizing: 'border-box',
              },
            },
            todoBadgeText
          )
        : null,
      needsUpdate
        ? h('span', {
            title: updateLabel,
            style: {
              position: 'absolute',
              top: -3,
              left: openTodos > 0 ? -3 : undefined,
              right: openTodos > 0 ? undefined : -3,
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: C.warn,
            },
          })
        : null
    );
  }

  // Wide sidebar (`wide=true`): full-width lightweight workbench card.
  return h(
    'div',
    {
      className: 'sd-card',
      style: {
        width: '100%',
        boxSizing: 'border-box',
        border: `1px solid ${needsUpdate ? C.bad : C.line2}`,
        borderRadius: 10,
        background: C.layer1,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      },
    },
    h(
      'button',
      {
        type: 'button',
        className: 'sd-btn',
        onClick: () => openPanel(null),
        title: titleText,
        'aria-label': titleText,
        style: {
          width: '100%',
          boxSizing: 'border-box',
          border: 'none',
          background: 'transparent',
          color: C.text,
          font: 'inherit',
          fontSize: 12.5,
          fontWeight: 600,
          padding: '7px 10px',
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          cursor: 'pointer',
          textAlign: 'left',
        },
      },
      h('span', { 'aria-hidden': true, style: { fontSize: 13, flex: 'none' } }, '⚡'),
      h('span', { style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t('open')),
      needsUpdate
        ? h(
            'span',
            {
              title: updateLabel,
              style: {
                ...S.pill(C.warn),
                fontSize: 10,
                fontWeight: 600,
                padding: '0 5px',
                lineHeight: '16px',
                flex: 'none',
              },
            },
            updateLabel
          )
        : null,
      openTodos > 0
        ? h(
            'span',
            {
              className: 'sd-num',
              title: `${openTodos} ${t('todoBadgeHint')}${overdueTodos > 0 ? ` · ${t('todoOverdue')} ${overdueTodos}` : ''}`,
              style: {
                minWidth: 18,
                height: 18,
                padding: '0 5px',
                borderRadius: 99,
                background: C.bad,
                color: C.onPrimary,
                fontSize: 10.5,
                fontWeight: 700,
                lineHeight: '18px',
                textAlign: 'center',
                flex: 'none',
                boxSizing: 'border-box',
              },
            },
            todoBadgeText
          )
        : null
    ),
    openTodos > 0 && topOpen.length > 0
      ? h(
          'button',
          {
            type: 'button',
            className: 'sd-btn',
            onClick: () => openPanel('todos'),
            title: t('sidebarOpenTodos'),
            'aria-label': t('sidebarOpenTodos'),
            style: {
              width: '100%',
              boxSizing: 'border-box',
              border: 'none',
              borderTop: `1px solid ${C.line}`,
              background: 'transparent',
              color: C.dim,
              font: 'inherit',
              fontSize: 11.5,
              padding: '6px 10px 7px',
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
              cursor: 'pointer',
              textAlign: 'left',
            },
          },
          topOpen.map((item) =>
            h(
              'div',
              {
                key: item.id,
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  width: '100%',
                  minWidth: 0,
                },
              },
              h('span', {
                'aria-hidden': true,
                style: {
                  width: 5,
                  height: 5,
                  borderRadius: '50%',
                  flex: 'none',
                  background: item.overdue || item.priority === 'high' ? C.bad : C.brand,
                },
              }),
              h(
                'span',
                {
                  style: {
                    flex: 1,
                    minWidth: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    color: C.text,
                  },
                },
                item.project_name ? `[${item.project_name}] ${item.title}` : item.title
              ),
              item.due_date
                ? h(
                    'span',
                    {
                      className: 'sd-num',
                      style: {
                        flex: 'none',
                        fontSize: 10,
                        color: item.overdue ? C.bad : C.tertiary,
                        fontWeight: item.overdue ? 600 : 400,
                      },
                    },
                    item.due_date.slice(5)
                  )
                : null
            )
          )
        )
      : null,
    adminPendingInbox > 0
      ? h('button', {
          type: 'button', className: 'sd-btn', onClick: () => openPanel((projectsSlice.rows ?? []).length ? `project:${Number(projectsSlice.rows[0].id)}` : 'todos'),
          style: { width: '100%', boxSizing: 'border-box', border: 'none', borderTop: `1px solid ${C.line}`, background: 'transparent', color: C.dim, font: 'inherit', fontSize: 11, padding: '5px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' },
        }, h('span', null, t('sidebarPendingInbox')), h('span', { className: 'sd-num', style: S.pill(C.warn) }, String(adminPendingInbox)))
      : null
  );
}

// ── page ────────────────────────────────────────────────────────────────
export function SparkPage(props) {
  const t = props?.t ?? ((key) => key);
  // Notes are built in the actions, so the page hands its translator over once
  // per render. A locale switch re-renders the page and this follows.
  setTranslator(t);
  const open = useIsOpen();
  const ui = useSlice('ui');
  const gateway = useSlice('gateway').data;
  const status = useSlice('status');
  const auth = useSlice('auth');
  const plugin = useSlice('plugin');
  const models = useSlice('models');
  const deploy = useSlice('deploy');
  const feedback = useSlice('feedback');
  const todos = useSlice('todos');
  const projectsSlice = useSlice('projects');

  // One object answers "what is this viewer"; the permission table consumes it.
  // The gateway's capability list wins when it is there (REQ-003): the client is
  // a hint, the gateway is the decision.
  const gw = gateway;
  // Dev preview: the owner can render the page as a member would, to check the
  // colleague's view without logging out. It changes permissions only — requests
  // still run as the owner, so the numbers stay real.
  const previewMember = gw?.mode !== 'member' && ui.preview === 'member';
  const memberView = gw?.mode === 'member' || previewMember;
  const sessionMenus = auth.session?.menus;
  const viewer = {
    member: memberView,
    admin: gw?.mode !== 'member' && !previewMember,
    roles: memberView ? ['member'] : ['member', 'admin'],
    menus: previewMember ? [] : Array.isArray(sessionMenus) ? sessionMenus : null,
    projects: previewMember ? [] : Array.isArray(auth.session?.projects) ? auth.session.projects : [],
    // Fail closed: the role table is only a rendering aid for an unpaired desktop.
    roleFallback: !previewMember && !auth.session?.ok,
  };
  // The dashboard is the one read a menu can withhold; without it the panel must
  // not poll a 403 every two seconds.
  const canMetrics = permits(viewer, 'menu.overview');
  const tab = ui.tab;
  const setTab = (id) => actions.openTab(id);
  const host = status.row?.host?.alias ?? ui.hostChoice ?? undefined;
  const ctx = { t, store, actions, viewer, host, uiWorkspace: props?.uiWorkspace ?? null, closePanel: () => setOpen(false) };
  const pluginInfo = plugin.info;

  // Local names keep the effects readable and the strings the tests pin intact.
  const load = actions.loadStatus;
  const loadHistory = actions.loadBenchHistory;
  const loadDashboard = actions.loadDashboard;
  const checkPlugin = actions.checkPlugin;
  const loadAuth = actions.loadAuth;
  const loadGateway = actions.loadGateway;
  const loadUsage = actions.loadUsage, loadSites = actions.loadSites;
  const loadTodoSummary = actions.loadTodoSummary;
  const loadAll = actions.loadAll;

  useEffect(() => {
    ensurePanelCss();
  }, []);

  useEffect(() => {
    if (!open) return;
    loadAll();
    if (canMetrics) void loadDashboard();
    // Every open re-checks the channel: a release published while the panel was
    // closed must lock the panel on the next look, without anyone pressing refresh.
    void checkPlugin();
    void loadAuth();
    // Without this the panel never learns it is the admin machine, and every
    // role-gated tab (devices, account) silently stays out of the list.
    void loadGateway();
    void loadUsage();
    // The company sites are one list on the gateway (REQ-005): read it with the
    // rest of the page so the cards are there before anyone clicks a tab.
    void loadSites();
    void loadTodoSummary();
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // A release can land while the panel is open; poll the channel so the lock
  // appears on its own instead of waiting for a manual check.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void checkPlugin();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [open]);

  // Second breadcrumb: a trace that stops at "panel-open" means the block is in
  // the first render, not in a request that never came back.
  useEffect(() => {
    if (open) traceStep('panel-rendered');
  }, [open]);

  // Live samples, one at a time: a slow round trip widens the gap instead of
  // stacking another request (see pollDashboard).
  useEffect(() => {
    if (!open || !canMetrics) return undefined;
    return pollDashboard({ load: loadDashboard });
  }, [open, loadDashboard, canMetrics]);

  // Opening a tab asks it to refresh what it shows, so a tab never opens on the
  // previous visit's data. This is the only place a tab is entered.
  // Value deps: `viewer.projects` is a fresh [] per render when there is none.
  const menusKey = listKey(viewer.menus), projectsKey = listKey(viewer.projects);
  useEffect(() => {
    if (!open) return;
    const id = tab && canOpenTab(tab, viewer, gw?.mode) ? tab : 'todos';
    const entry = tabEntryFor(id, t);
    if (entry?.enter) void entry.enter(ctx);
    if (gw?.mode !== 'unpaired' && (viewer.projects ?? []).length > 0) void actions.loadProjects();
  }, [open, tab, menusKey, projectsKey]);

  // Poll a running switch until it settles, then refresh what it changed.
  useEffect(() => {
    const job = models.switchJob;
    if (!job || job.state !== 'running') return;
    const timer = window.setInterval(() => void actions.pollSwitchJob(job), 2500);
    return () => window.clearInterval(timer);
  }, [models.switchJob]);

  useEffect(() => {
    const job = models.updateJob;
    if (!job || job.state !== 'running') return;
    const timer = window.setInterval(() => void actions.pollUpdateJob(job), 2500);
    return () => window.clearInterval(timer);
  }, [models.updateJob]);

  // Poll a running deploy until it settles.
  useEffect(() => {
    const job = deploy.job;
    if (!job || job.state !== 'running') return;
    const timer = window.setInterval(() => void actions.pollDeployJob(job), 2500);
    return () => window.clearInterval(timer);
  }, [deploy.job]);

  if (!open) return null;

  const noteText = (note) => (note ? (note.key ? t(note.key) : note.text) : null);

  // A new version locks the panel: the tabs stay out of reach until the update
  // is installed and DSH is restarted. Only a version the channel positively
  // reports as newer can lock it -- an unreachable channel never does.
  const upgradeNeeded = Boolean(pluginInfo?.ok && pluginInfo.newer);
  const restartNeeded = Boolean(pluginInfo?.pendingRestart);
  const locked = upgradeNeeded || restartNeeded;

  // Login / register screen: shown when this machine is neither signed in, nor
  // carrying the owner's admin token, nor approved as a device.
  // the gate is the first screen on any machine that is not the owner's, so a
  // colleague can register without hunting for a menu
  const authGate = h(
    'div',
    { style: { maxWidth: 460, padding: '12px 4px' } },
    h('div', { style: { fontSize: 17, fontWeight: 600, marginBottom: 8 } }, auth.mode === 'login' ? t('signIn') : t('signUp')),
    h('div', { style: { ...S.dim, marginBottom: 12, fontSize: 12 } }, `${t('updateChannel')}：${auth.session?.config ?? gw?.baseURL ?? 'ai.cangjiyuncang.cn/spark-dash-gateway'}`),
    h(Field, { label: t('username'), value: auth.form.username, onChange: (value) => actions.setAuthForm({ username: value }) }),
    h(PasswordField, {
      label: t('password'),
      value: auth.form.password,
      onChange: (value) => actions.setAuthForm({ password: value }),
      t,
      styles: S,
    }),
    auth.error ? h('div', { style: { ...S.err, marginBottom: 8 } }, auth.error) : null,
    auth.note ? h('div', { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, auth.note) : null,
    h(
      'div',
      { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
      h('button', { type: 'button', style: S.primary, disabled: auth.busy, onClick: () => void actions.submitAuth() }, auth.busy ? t('loading') : auth.mode === 'login' ? t('signIn') : t('signUp')),
      h(
        'button',
        {
          type: 'button',
          style: S.btn,
          onClick: () => {
            actions.setAuthMode(auth.mode === 'login' ? 'register' : 'login');
            store.set('auth', { error: null });
          },
        },
        auth.mode === 'login' ? t('signUp') : t('signIn')
      )
    )
  );

  const upgradeGate = h(
    'div',
    { style: { padding: '18px 4px', textAlign: 'left' } },
    h(
      'div',
      { style: { fontSize: 18, fontWeight: 600, marginBottom: 8, color: upgradeNeeded ? C.bad : C.warn } },
      upgradeNeeded ? `${t('mustUpgrade')} v${pluginInfo.latest}` : `${t('upgradeInstalled')}`
    ),
    h(
      'div',
      { style: { ...S.dim, marginBottom: 10 } },
      upgradeNeeded
        ? `${t('mustUpgradeHint')}（${quitHint(t)}，然后重新打开；仅关闭窗口不会加载新版本）`
        : `${quitHint(t)}，然后重新打开（仅关闭窗口不会加载新版本）`
    ),
    kvRows([
      [t('pluginVersion'), `v${pluginInfo?.running ?? BUNDLE}${upgradeNeeded ? ` → v${pluginInfo.latest}` : ''}`],
      [t('updateChannel'), 'ai.cangjiyuncang.cn/spark-dash-dist'],
    ]),
    pluginInfo?.notes
      ? h('div', { style: { marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'rgba(0,0,0,0.03)', fontSize: 12 } },
          h('span', { style: S.dim }, '更新说明：'),
          h('span', null, pluginInfo.notes))
      : null,
    h(
      'div',
      { style: { display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap' } },
      upgradeNeeded
        ? h(
            'button',
            {
              type: 'button',
              style: { ...S.primary, background: C.bad, padding: '8px 18px', fontSize: 14 },
              disabled: plugin.busy,
              onClick: () => void actions.applyPluginUpdate(),
            },
            plugin.busy ? t('updating') : t('upgradeNow')
          )
        : h('div', { style: { color: C.okc, fontWeight: 600 } }, `${quitHint(t)}，然后重新打开即可解锁`),
      pluginInfo?.backup
        ? h('button', { type: 'button', style: S.btn, onClick: () => void actions.rollbackPlugin() }, `${t('rollbackTo')} v${pluginInfo.backup}`)
        : null
    ),
    plugin.note ? h('div', { style: { marginTop: 10, color: plugin.note.tone === 'ok' ? C.okc : C.bad } }, noteText(plugin.note)) : null
  );

  // Nobody is known here: no account session, no owner token, no device approval.
  // signed out on any non-owner machine: register/sign-in come first
  const needsAuth = gw?.mode !== 'admin' && !auth.session?.ok;

  const restartDialog = ui.restartOpen
    ? h(
        'div',
        {
          style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 11 },
        },
        h(
          'div',
          { style: { ...S.card, width: 420, maxWidth: '90vw', display: 'flex', flexDirection: 'column', gap: 10 } },
          h('div', { style: { fontWeight: 600 } }, t('restartTitle')),
          h('div', { style: { ...S.dim, fontSize: 12, lineHeight: 1.5 } }, ui.restartRunning > 0 ? `${ui.restartRunning} ${t('restartRunning')}` : t('restartWarn')),
          ui.restartNote ? h('div', { style: { fontSize: 11, color: ui.restartNote.tone === 'ok' ? C.okc : C.bad } }, noteText(ui.restartNote)) : null,
          h(
            'div',
            { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
            h('button', { type: 'button', style: S.btn, onClick: () => store.set('ui', { restartOpen: false }) }, t('cancel')),
            h(
              'button',
              { type: 'button', style: { ...S.primary, background: C.bad }, onClick: () => void actions.restartApp(ui.restartRunning > 0) },
              ui.restartRunning > 0 ? t('restartConfirm') : t('restartApp')
            )
          )
        )
      )
    : null;

  const feedbackDialog = feedback.open
    ? h(
        'div',
        {
          style: {
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 10,
          },
        },
        h(
          'div',
          { style: { ...S.card, width: 420, maxWidth: '90vw', display: 'flex', flexDirection: 'column', gap: 8 } },
          h('div', { style: { fontWeight: 600 } }, t('feedbackTitle')),
          h('textarea', {
            value: feedback.text,
            onChange: (event) => store.set('feedback', { text: event.target.value }),
            placeholder: t('feedbackPlaceholder'),
            rows: 5,
            style: { ...S.input, width: '100%', resize: 'vertical' },
          }),
          h('div', { style: { ...S.dim, fontSize: 11 } }, t('feedbackHint')),
          h(
            'div',
            { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
            h('button', { type: 'button', style: S.btn, onClick: () => store.set('feedback', { open: false }) }, t('cancel')),
            h(
              'button',
              {
                type: 'button',
                style: S.primary,
                disabled: feedback.busy,
                onClick: async () => {
                  const text = feedback.text.trim();
                  store.set('feedback', { open: false, text: '' });
                  await actions.sendFeedback(text || 'manual report');
                },
              },
              t('feedbackSubmit')
            )
          )
        )
      )
    : null;

  const projectMenus = gw?.mode === 'unpaired' ? [] : projectMenusFor(viewer, projectsSlice.visible ?? projectsSlice.rows, t);

  const TAB_BODIES = Object.fromEntries(Object.entries(ALL_TABS).map(([id, entry]) => [id, entry.render]));
  const entryFor = (id) => tabEntryFor(id, t);

  const railTabs = [
    ...TABS.filter((entry) => (gw?.mode === 'unpaired' ? entry.id === 'overview' : permits(viewer, entry.needs))),
    ...projectMenus.filter((entry) => permits(viewer, entry.needs)),
  ];

  // Off-rail menus (账号) must open too; canOpenTab still refuses an admin menu.
  const activeTab = tab && canOpenTab(tab, viewer, gw?.mode) ? tab : 'todos';
  const activeEntry = entryFor(activeTab);
  const body = locked ? upgradeGate : needsAuth ? authGate : (activeEntry?.render ?? TAB_BODIES.todos)(ctx);

  return h(
    'div',
    { style: S.sheet, role: 'presentation', onClick: (event) => { if (event.target === event.currentTarget) setOpen(false); } },
    h(
      'div',
      { style: S.card, role: 'dialog', 'aria-modal': true, 'aria-label': t('title') },
      restartDialog,
      feedbackDialog,
      h(
        'div',
        { style: S.head },
        h('h2', { style: { margin: 0, fontSize: 15, fontWeight: 600 } }, `${t('title')} · ${BUNDLE}`),
        previewMember ? h('span', { style: S.pill(C.warn) }, t('previewBadge')) : null,
        status.row?.host?.alias
          ? h(
              'select',
              {
                value: status.row.host.alias,
                onChange: (event) => {
                  store.set('ui', { hostChoice: event.target.value });
                  store.set('status', { row: null });
                  void load();
                },
                style: { ...S.btn, paddingRight: 8 },
              },
              (status.row.hosts ?? []).map((choice) => h('option', { key: choice.alias, value: choice.alias }, `${choice.alias} (${choice.host})`))
            )
          : null,
        h('span', { style: { flex: 1 } }),
        // The account lives in this panel's own status bar, not the DSH shell:
        // it is this panel's session, and it must not clutter the harness UI.
        AccountChip({ auth: auth.session, t, onOpen: () => setTab('accounts') }),
        // Owner only: flip the page to the member view and back, for checking a
        // colleague's screen (or developing one) without a second account.
        gw?.mode !== 'member'
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: { ...S.btn, ...(previewMember ? { borderColor: C.warn, color: C.warn, fontWeight: 600 } : null) },
                title: t('previewHint'),
                onClick: () => actions.setPreview(previewMember ? null : 'member'),
              },
              previewMember ? t('previewExit') : t('previewEnter')
            )
          : null,
        // The upgrade action sits with refresh: it is a top-level action, not a
        // detail of one tab, and a red button there is the most visible place.
        h('span', { style: { ...S.mono, fontSize: 11, color: C.dim } }, `v${pluginInfo?.running ?? BUNDLE}`),
        pluginInfo?.ok && pluginInfo.newer && pluginInfo.installed !== false
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: { ...S.primary, background: C.bad },
                disabled: plugin.busy,
                onClick: () => void actions.applyPluginUpdate(),
                title: `${t('updateAvailable')} v${pluginInfo.latest}`,
              },
              plugin.busy ? t('updating') : `${t('upgradeNow')} v${pluginInfo.latest}`
            )
          : pluginInfo?.pendingRestart
            ? h('span', { style: { color: C.warn, fontSize: 12 } }, `${quitHint(t)}后重新打开`)
            : null,
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            onClick: () => void checkPlugin(),
            disabled: plugin.busy,
            title: t('checkUpdate'),
          },
          '⟳'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            disabled: feedback.busy,
            title: t('feedbackHint'),
            onClick: () => store.set('feedback', { open: true }),
          },
          t('feedback')
        ),
        h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => { void load(); void loadHistory(); }, disabled: status.busy }, t('refresh')),
        h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => setOpen(false) }, t('close'))
      ),
      feedback.note
        ? h('div', { style: { padding: '4px 12px', fontSize: 11, color: feedback.note.tone === 'ok' ? C.okc : C.bad } }, noteText(feedback.note))
        : null,
      locked
        ? null
        : h(
        'div',
        { style: S.tabs },
        (needsAuth
          ? []
          : railTabs
        ).map(({ id }) => {
          const openTodos = id === 'todos' ? Number(todos.summary?.myBadgeCount ?? ((todos.summary?.myOpenCount ?? 0) + (todos.summary?.incomingTransferCount ?? 0))) : 0;
          const projRow = id.startsWith('project:') ? (projectsSlice.rows ?? []).find((item) => `project:${Number(item.id)}` === id) : null;
          const pendingInbox = projRow ? Number(projRow.pendingRequirements ?? 0) + Number(projRow.pendingBugs ?? 0) : 0;
          const badgeCount = id === 'todos' ? openTodos : pendingInbox;
          const overdueTodos = id === 'todos' ? Number(todos.summary?.myOverdueCount ?? 0) : 0;
          return h(
            'button',
            {
              key: id,
              type: 'button',
              className: 'sd-tab',
              style: { ...S.tab(activeTab === id), display: 'inline-flex', alignItems: 'center', gap: 5 },
              onClick: () => setTab(id),
            },
            (railTabs.find((entry) => entry.id === id)?.label ?? entryFor(id)?.label ?? (() => id))(t),
            badgeCount > 0
              ? h('span', { className: 'sd-num', style: { ...S.pill(overdueTodos > 0 ? C.bad : id.startsWith('project:') ? C.warn : C.brand), fontSize: 10.5, fontWeight: 600, lineHeight: '15px', padding: '0 5px' } }, badgeCount > 99 ? '99+' : String(badgeCount))
              : null
          );
        })
      ),
      h(
        'div',
        { style: S.body },
        status.row?.version && featureLevel(status.row.version) !== featureLevel(BUNDLE)
          ? h(
              'div',
              {
                style: {
                  marginBottom: 12,
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: `1px solid ${C.warn}`,
                  color: C.warn,
                  fontSize: 12,
                },
              },
              fill(t('hostStale'), { host: status.row.version, page: BUNDLE })
            )
          : null,
        status.error ? h('div', { style: { ...S.err, marginBottom: 12 } }, `${t('error')}: ${status.error}`) : null,
        status.busy && !status.row ? h('div', { style: S.dim }, t('loading')) : body
      )
    )
  );
}
