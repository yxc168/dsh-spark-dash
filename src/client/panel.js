import { BUNDLE, api, featureLevel, fill, h, kb, quitHint, secs, setOpen, tps, useCallback, useEffect, useIsOpen, useRef, useState } from './core.js';
import { permits } from './permissions.js';
import { C, Card, CardGrid, DashboardPanel, Kpi, ModelRows, PasswordField, S, kvRows, sectionEl } from './ui.js';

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

export function SparkButton(props) {
  const t = props?.t ?? ((key) => key);
  const wide = props?.wide !== false;
  // The sidebar is where the eye lands, so the update notice lives here too:
  // a red dot (and the word "update" when there is room) until the new version
  // is running. It never blocks, it only makes the release impossible to miss.
  const [needsUpdate, setNeedsUpdate] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = async () => {
      try {
        const res = await api('/spark-dash/api/plugin');
        if (!alive) return;
        const wanted = Boolean(res?.ok && (res.newer || res.pendingRestart));
        setNeedsUpdate(wanted ? { to: res.latest ?? res.current, pending: Boolean(res.pendingRestart) } : null);
      } catch {
        /* the dot is a nicety; a failed probe shows nothing */
      }
    };
    void check();
    const timer = window.setInterval(check, 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  const label = needsUpdate
    ? needsUpdate.pending
      ? t('badgeRestart')
      : `${t('badgeUpdate')} ${needsUpdate.to ?? ''}`.trim()
    : null;
  return h(
    'button',
    {
      type: 'button',
      onClick: () => setOpen(true),
      title: needsUpdate
        ? needsUpdate.pending
          ? `${label}：更新已装好，${quitHint(t)}后重新打开即可生效`
          : `${t('title')} — ${label}`
        : t('title'),
      'aria-label': needsUpdate ? `${t('title')} — ${label}` : t('title'),
      style: {
        ...S.btn,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        padding: wide ? '4px 10px' : '4px 6px',
        minWidth: wide ? undefined : 28,
        position: 'relative',
        ...(needsUpdate ? { borderColor: C.bad, color: C.bad } : null),
      },
    },
    h('span', { 'aria-hidden': true, style: { fontSize: 13 } }, '⚡'),
    wide ? h('span', null, t('open')) : null,
    needsUpdate
      ? h('span', {
          title: label,
          style: {
            position: 'absolute',
            top: -4,
            right: -4,
            minWidth: 8,
            height: 8,
            borderRadius: '50%',
            background: C.bad,
            boxShadow: `0 0 0 2px ${C.bg ?? 'transparent'}`,
          },
        })
      : null,
    wide && needsUpdate
      ? h('span', { style: { fontSize: 11, fontWeight: 600, color: C.bad } }, label)
      : null
  );
}

// ── page ────────────────────────────────────────────────────────────────
export function SparkPage(props) {
  const t = props?.t ?? ((key) => key);
  const open = useIsOpen();
  const [tab, setTab] = useState('overview');
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const alive = useRef(true);

  const [agentForm, setAgentForm] = useState({ baseURL: '', modelId: '', context: 262144, alias: '' });
  const [agentResult, setAgentResult] = useState(null);
  const [agentBusy, setAgentBusy] = useState(null);

  const [bench, setBench] = useState(null);
  const [benchHistory, setBenchHistory] = useState([]);
  const [benchBusy, setBenchBusy] = useState(false);
  const [benchError, setBenchError] = useState(null);

  const [models, setModels] = useState([]);
  const [modelsDebug, setModelsDebug] = useState(null);
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsError, setModelsError] = useState(null);
  const [switchAsk, setSwitchAsk] = useState(null);
  const [switchJob, setSwitchJob] = useState(null);

  const [services, setServices] = useState([]);
  const [servicesBusy, setServicesBusy] = useState(null);
  const [servicesError, setServicesError] = useState(null);
  const [servicesNote, setServicesNote] = useState(null);
  const [serviceAsk, setServiceAsk] = useState(null);
  const [gw, setGw] = useState(null);
  // The single place that answers "what is this viewer". Group permissions
  // will be added here, so a card asks this object instead of the raw mode.
  const viewer = {
    member: gw?.mode === 'member',
    admin: gw?.mode !== 'member',
    roles: gw?.mode === 'member' ? ['member'] : ['member', 'admin'],
  };
  const [usage, setUsage] = useState(null);
  const [usageError, setUsageError] = useState(null);
  const [pairName, setPairName] = useState('');
  const [pluginInfo, setPluginInfo] = useState(null);
  const [auth, setAuth] = useState(null);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ username: '', password: '' });
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [registerNote, setRegisterNote] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [feedbackBusy, setFeedbackBusy] = useState(false);
  const [feedbackNote, setFeedbackNote] = useState(null);
  const [feedbackList, setFeedbackList] = useState([]);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [restartOpen, setRestartOpen] = useState(false);
  const [restartRunning, setRestartRunning] = useState(0);
  const [restartNote, setRestartNote] = useState(null);
  const [feedbackText, setFeedbackText] = useState('');
  const [adminForm, setAdminForm] = useState({ username: '', password: '' });
  const [accountNote, setAccountNote] = useState(null);
  const [pwForm, setPwForm] = useState({ current: '', next: '' });
  const [pwNote, setPwNote] = useState(null);
  const [pluginBusy, setPluginBusy] = useState(false);
  const [pluginNote, setPluginNote] = useState(null);
  const [caps, setCaps] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [dashError, setDashError] = useState(null);
  const [updateJob, setUpdateJob] = useState(null);
  const [addKind, setAddKind] = useState('llm');
  const [delAsk, setDelAsk] = useState(null);
  const [delPlan, setDelPlan] = useState(null);
  const [delJob, setDelJob] = useState(null);

  const [deployUrl, setDeployUrl] = useState('');
  const [plan, setPlan] = useState(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [job, setJob] = useState(null);
  const [jobBusy, setJobBusy] = useState(false);

  const [hostChoice, setHostChoice] = useState(null);
  const host = status?.host?.alias ?? hostChoice ?? undefined;

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const q = hostChoice ? `?host=${encodeURIComponent(hostChoice)}` : '';
      let next = await api(`/spark-dash/api/status${q}`);
      // With no explicit choice, fall through the known hosts until one
      // answers: the LAN alias is unreachable whenever this Mac is away
      // from home, and an empty page would look like a broken plugin.
      if (!hostChoice && !next.ok) {
        for (const choice of (next.hosts ?? []).slice(0, 4)) {
          if (choice.alias === next.host?.alias) continue;
          const candidate = await api(`/spark-dash/api/status?host=${encodeURIComponent(choice.alias)}`).catch(() => null);
          if (candidate?.ok || candidate?.reachable) {
            next = candidate;
            setHostChoice(choice.alias);
            break;
          }
        }
      }
      if (!alive.current) return;
      setStatus(next);
      // Seed the write form with the endpoint that actually answers — the
      // usual mistake is writing a LAN address that this Mac cannot reach.
      if (next.endpoint) {
        setAgentForm((form) => ({
          ...form,
          baseURL: form.baseURL || next.endpoint.baseURL,
          modelId: form.modelId || next.endpoint.model,
          context: next.endpoint.contextLength || form.context,
        }));
      }
    } catch (e) {
      if (alive.current) setError(e?.message ?? String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }, [hostChoice]);

  /** Capabilities cost an extra HTTP round trip, so they load with the tab that shows them. */
  const loadCapabilities = useCallback(async () => {
    if (caps) return;
    try {
      const res = await api('/spark-dash/api/capabilities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host }),
      });
      if (alive.current && res?.ok) setCaps(res);
    } catch {
      /* the badges are a nicety; the tab still works without them */
    }
  }, [host, caps]);

  const loadDashboard = useCallback(async () => {
    try {
      const q = host ? `?host=${encodeURIComponent(host)}` : '';
      const res = await api(`/spark-dash/api/dashboard${q}`);
      if (!alive.current) return;
      if (res.ok) setDashboard(res);
      else setDashError(res.error ?? 'cannot read the dashboard');
    } catch (e) {
      if (alive.current) setDashError(e?.message ?? String(e));
    }
  }, [host]);

  const loadModels = useCallback(async () => {
    setModelsBusy(true);
    setModelsError(null);
    try {
      // Use the host the status view resolved, not the raw choice: without an
      // explicit pick the default could be an unreachable LAN address.
      const q = host ? `?host=${encodeURIComponent(host)}` : '';
      const url = `/spark-dash/api/models${q}`;
      // Keep the raw outcome visible: when this tab is empty, the one thing
      // worth knowing is what the request actually returned.
      const raw = await fetch(url, { headers: { Accept: 'application/json' } });
      const text = await raw.text();
      if (alive.current) {
        let rows = 0;
        try {
          rows = (JSON.parse(text)?.models ?? []).length;
        } catch {
          rows = -1;
        }
        setModelsDebug(`${url} → HTTP ${raw.status} · rows: ${rows} · ${text.slice(0, 160)}`);
      }
      let res = null;
      try {
        res = JSON.parse(text);
      } catch {
        res = null;
      }
      if (!alive.current) return;
      if (!res) {
        setModels([]);
        setModelsError('the server did not answer with JSON (see the line below)');
        return;
      }
      setModels(res.models ?? []);
      if (!res.ok && res.error) setModelsError(res.error);
    } catch (e) {
      if (alive.current) {
        setModelsError(e?.message ?? String(e));
        setModelsDebug(`fetch failed: ${e?.name ?? 'Error'} · ${e?.message ?? e}`);
      }
    } finally {
      if (alive.current) setModelsBusy(false);
    }
  }, [host]);

  const doSwitch = async (model) => {
    setSwitchAsk(null);
    setSwitchJob({ state: 'running', stages: [] });
    setModelsError(null);
    try {
      const res = await api('/spark-dash/api/switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, id: model.id, model }),
      });
      if (res.job) setSwitchJob(res.job);
      if (!res.ok && res.error) setModelsError(res.error);
    } catch (e) {
      setModelsError(e?.message ?? String(e));
      setSwitchJob(null);
    }
  };

  const loadGateway = useCallback(async () => {
    try {
      const res = await api('/spark-dash/api/gateway');
      if (!alive.current) return;
      setGw(res.ok ? res : { ok: false, mode: 'unpaired', error: res.error });
      if (res.mode === 'admin') setPairName((current) => current || '');
    } catch (e) {
      if (alive.current) setGw({ ok: false, mode: 'unpaired', error: e?.message ?? String(e) });
    }
  }, []);

  const loadUsage = useCallback(async () => {
    try {
      const res = await api('/spark-dash/api/usage');
      if (!alive.current) return;
      if (res?.ok) setUsage(res);
      else setUsageError(res?.error ?? 'cannot read usage');
    } catch (e) {
      if (alive.current) setUsageError(e?.message ?? String(e));
    }
  }, []);

  const loadAuth = useCallback(async () => {
    try {
      const res = await api('/spark-dash/api/auth');
      if (alive.current) setAuth(res.ok ? res : null);
    } catch {
      if (alive.current) setAuth(null);
    }
  }, []);

  const submitAuth = async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await api('/spark-dash/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: authMode,
          username: authForm.username,
          password: authForm.password,
        }),
      });
      if (!res.ok) {
        setAuthError(res.error ?? t('loginFailed'));
        return;
      }
      if (res.pending) {
        setRegisterNote(t('pendingNote'));
        setAuthMode('login');
        setAuthForm({ username: '', password: '' });
        return;
      }
      setAuthForm({ username: '', password: '' });
      await loadAuth();
      await load();
      await checkPlugin();
    } catch (e) {
      setAuthError(e?.message ?? String(e));
    } finally {
      setAuthBusy(false);
    }
  };

  const signOut = async () => {
    await api('/spark-dash/api/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }).catch(() => null);
    await loadAuth();
  };

  const loadAccounts = useCallback(async () => {
    const call = async (op, args = {}) =>
      api('/spark-dash/api/admin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op, args }) });
    const [acc, ses] = await Promise.all([
      call('accounts', { action: 'list' }),
      call('sessions', { action: 'list' }),
    ]);
    if (!alive.current) return;
    setAccounts(acc.accounts ?? []);
    setSessions(ses.sessions ?? []);
    if (!acc.ok && acc.error) setAccountNote({ tone: 'bad', text: acc.error });
  }, []);

  const accountAct = async (op, args) => {
    setAccountNote(null);
    try {
      const res = await api('/spark-dash/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op, args }),
      });
      if (!res.ok) setAccountNote({ tone: 'bad', text: res.error ?? 'failed' });
      else if (args.action === 'create') setAccountNote({ tone: 'ok', text: `邀请码 ${res.code}（${res.expiresInHours} 小时内有效）` });
      await loadAccounts();
    } catch (e) {
      setAccountNote({ tone: 'bad', text: e?.message ?? String(e) });
    }
  };

  const changeMyPassword = async () => {
    setPwNote(null);
    try {
      const res = await api('/spark-dash/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'password', current: pwForm.current, next: pwForm.next }),
      });
      setPwNote(res.ok ? { tone: 'ok', text: t('passwordChanged') } : { tone: 'bad', text: res.error ?? 'failed' });
      if (res.ok) setPwForm({ current: '', next: '' });
    } catch (e) {
      setPwNote({ tone: 'bad', text: e?.message ?? String(e) });
    }
  };

  const sendFeedback = async (summary) => {
    setFeedbackBusy(true);
    setFeedbackNote(null);
    try {
      const res = await api('/spark-dash/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          summary,
          error: error ?? null,
          agentResult,
          // the upgrade outcome lives in a small note, and that is exactly the
          // text a "the update failed" report needs
          pluginNote: pluginNote?.text ?? null,
          pluginInfo: pluginInfo
            ? { running: pluginInfo.running, latest: pluginInfo.latest, newer: pluginInfo.newer, error: pluginInfo.error ?? null }
            : null,
          userAgent: (typeof navigator !== 'undefined' && navigator.userAgent) || '',
        }),
      });
      setFeedbackNote(res.ok ? { tone: 'ok', text: `${t('feedbackSent')}: ${res.id}` } : { tone: 'bad', text: res.error ?? 'failed' });
    } catch (e) {
      setFeedbackNote({ tone: 'bad', text: e?.message ?? String(e) });
    } finally {
      setFeedbackBusy(false);
    }
  };

  const doRestart = async (force) => {
    setRestartNote(null);
    try {
      const res = await api('/spark-dash/api/restart', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: true, force: Boolean(force) }),
      });
      if (res.ok) {
        setRestartOpen(false);
        setRestartNote({ tone: 'ok', text: t('restarting') });
      } else if (res.running) {
        setRestartRunning(res.running);
        setRestartNote({ tone: 'bad', text: `${res.running} ${t('restartRunning')}` });
      } else {
        setRestartNote({ tone: 'bad', text: res.error ?? 'failed' });
      }
    } catch (e) {
      setRestartNote({ tone: 'bad', text: e?.message ?? String(e) });
    }
  };

  const loadFeedback = useCallback(async () => {
    try {
      const res = await api('/spark-dash/api/feedback/list');
      if (alive.current) setFeedbackList(res.ok ? res.reports ?? [] : []);
    } catch {
      if (alive.current) setFeedbackList([]);
    }
  }, []);

  const checkPlugin = useCallback(async () => {
    try {
      const res = await api('/spark-dash/api/plugin');
      if (alive.current) setPluginInfo(res);
    } catch (e) {
      if (alive.current) setPluginInfo({ ok: false, error: e?.message ?? String(e) });
    }
  }, []);

  const applyPluginUpdate = async () => {
    setPluginBusy(true);
    setPluginNote(null);
    try {
      const res = await api('/spark-dash/api/plugin/apply', { method: 'POST' });
      if (res.ok) {
        setPluginNote({
          tone: 'ok',
          text: `${t('updateDone')} · ${res.from} → ${res.to}`,
          message:
            '插件已更新到 ' + res.to + '。' + quitHint(t) + '，然后重新打开即可生效；重启前请确认没有正在运行的任务。旧版本备份在 ' + (res.backup ?? '未知路径') + '。',
        });
        await checkPlugin();
      } else {
        setPluginNote({ tone: 'bad', text: `${t('error')}: ${res.error}` });
      }
    } catch (e) {
      setPluginNote({ tone: 'bad', text: e?.message ?? String(e) });
    } finally {
      setPluginBusy(false);
    }
  };

  const loadServices = useCallback(async () => {
    setServicesBusy('load');
    setServicesError(null);
    try {
      const q = host ? `?host=${encodeURIComponent(host)}` : '';
      const res = await api(`/spark-dash/api/services${q}`);
      if (!alive.current) return;
      setServices(res.services ?? []);
      if (!res.ok && res.error) setServicesError(res.error);
    } catch (e) {
      if (alive.current) setServicesError(e?.message ?? String(e));
    } finally {
      if (alive.current) setServicesBusy(null);
    }
  }, [host]);

  const serviceAct = async (service, action) => {
    setServicesBusy(`${service.id}:${action}`);
    setServicesError(null);
    try {
      const res = await api('/spark-dash/api/services/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, service, action }),
      });
      setServicesNote(`${action} · ${res.detail ?? ''}${res.error ? ` · ${res.error}` : ''}`.replace(/ · $/, ''));
      if (!res.ok) setServicesError(res.error ?? res.detail ?? 'action failed');
      else setServicesError(null);
      await loadServices();
    } catch (e) {
      setServicesError(e?.message ?? String(e));
    } finally {
      setServicesBusy(null);
    }
  };

  const doUpdate = async (model, restart) => {
    setUpdateJob({ state: 'running', stages: [], modelId: model.id });
    try {
      const res = await api('/spark-dash/api/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, model, restart }),
      });
      if (res.job) setUpdateJob({ ...res.job, modelId: model.id });
      if (!res.ok && res.error) setModelsError(res.error);
    } catch (e) {
      setModelsError(e?.message ?? String(e));
      setUpdateJob(null);
    }
  };

  const askDelete = async (model) => {
    setDelAsk(model.id);
    setDelPlan(null);
    setDelJob(null);
    try {
      const res = await api('/spark-dash/api/delete/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, model }),
      });
      setDelPlan(res);
      if (!res.ok) setModelsError(res.error ?? 'cannot inspect this model');
    } catch (e) {
      setModelsError(e?.message ?? String(e));
    }
  };

  const doDelete = async (model) => {
    setDelJob({ state: 'running', stages: [] });
    try {
      const res = await api('/spark-dash/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, model }),
      });
      if (res.job) setDelJob(res.job);
      if (!res.ok && res.error) setModelsError(res.error);
    } catch (e) {
      setModelsError(e?.message ?? String(e));
      setDelJob(null);
    }
  };

  const loadHistory = useCallback(async () => {
    try {
      const res = await api('/spark-dash/api/bench');
      if (alive.current) setBenchHistory(res.history ?? []);
    } catch {
      /* history is a nicety; a failure must not blank the page */
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Every data source the page shows. One function, so a new tab cannot be
   *  added without it being loaded when the page opens. */
  const loadAll = useCallback(() => {
    void load();
    void loadHistory();
    void loadModels();
    void loadServices();
    void loadDashboard();
  }, [load, loadHistory, loadModels, loadServices, loadDashboard]);

  useEffect(() => {
    if (!open) return;
    loadAll();
    // Every open re-checks the channel: a release published while the panel was
    // closed must lock the panel on the next look, without anyone pressing refresh.
    void checkPlugin();
    void loadAuth();
    // Without this the panel never learns it is the admin machine, and every
    // role-gated tab (devices, account) silently stays out of the list.
    void loadGateway();
    void loadUsage();
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loadAll, checkPlugin, loadAuth, loadGateway, loadUsage]);

  // A release can land while the panel is open; poll the channel so the lock
  // appears on its own instead of waiting for a manual check.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void checkPlugin();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [open, checkPlugin]);

  // The dashboard is live data: keep it fresh while the page stays open.
  // 2s matches sparkDash's own collection interval (Settings → Poll interval,
  // default 2000ms), so the panel never shows a stale window between samples.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) void loadDashboard();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [open, loadDashboard]);

  // Poll a running switch until it settles, then refresh what it changed.
  useEffect(() => {
    if (!switchJob || switchJob.state !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api(`/spark-dash/api/job?id=${encodeURIComponent(switchJob.id)}`);
        if (!alive.current) return;
        setSwitchJob(res.job);
        if (res.job.state !== 'running') {
          await load();
          await loadModels();
        }
      } catch {
        /* keep the last known stages */
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [switchJob, load, loadModels]);

  useEffect(() => {
    if (!updateJob || updateJob.state !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api(`/spark-dash/api/job?id=${encodeURIComponent(updateJob.id)}`);
        if (!alive.current) return;
        setUpdateJob({ ...res.job, modelId: updateJob.modelId });
        if (res.job.state !== 'running') {
          await loadModels();
          await loadDashboard();
        }
      } catch {
        /* keep the last known stages */
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [updateJob, loadModels, loadDashboard]);

  // Poll a running deploy until it settles.
  useEffect(() => {
    if (!job || job.state !== 'running') return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api(`/spark-dash/api/deploy/status?id=${encodeURIComponent(job.id)}`);
        if (alive.current) setJob(res.job);
      } catch {
        /* keep the last known stage list */
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [job]);

  const act = async (action, override = {}) => {
    setAgentBusy(action);
    setError(null);
    try {
      const res = await api('/spark-dash/api/agents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          host,
          baseURL: override.baseURL ?? agentForm.baseURL,
          modelId: override.modelId ?? agentForm.modelId,
          context: override.context ?? (Number(agentForm.context) || undefined),
          alias: override.alias ?? (agentForm.alias || undefined),
          modalities: (caps ?? status?.capabilities)?.modalities,
        }),
      });
      setAgentResult(res);
      if (!res.ok && res.error) setError(res.error);
      await load();
    } catch (e) {
      setError(e?.message ?? String(e));
    } finally {
      setAgentBusy(null);
    }
  };

  const runBench = async () => {
    setBenchBusy(true);
    setBenchError(null);
    try {
      const res = await api('/spark-dash/api/bench', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, contextTokens: 131072 }),
      });
      if (!res.ok) setBenchError(res.error ?? 'measurement failed');
      else setBench(res.run);
      if (res.history) setBenchHistory(res.history);
      if (!res.history) await loadHistory();
    } catch (e) {
      setBenchError(e?.message ?? String(e));
    } finally {
      setBenchBusy(false);
    }
  };

  const checkPlan = async (kind = 'llm') => {
    setAddKind(kind);
    setPlanBusy(true);
    setError(null);
    setPlan(null);
    try {
      const res = await api('/spark-dash/api/deploy/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, url: deployUrl, kind }),
      });
      setPlan(res);
      if (!res.ok && res.error) setError(res.error);
    } catch (e) {
      setError(e?.message ?? String(e));
    } finally {
      setPlanBusy(false);
    }
  };

  const startDeploy = async (kind = 'llm') => {
    setAddKind(kind);
    setJobBusy(true);
    setError(null);
    try {
      const res = await api('/spark-dash/api/deploy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host, url: deployUrl, kind }),
      });
      if (res.job) setJob({ ...res.job, stages: res.job.stages ?? [] });
      if (!res.ok && res.error) setError(res.error);
    } catch (e) {
      setError(e?.message ?? String(e));
    } finally {
      setJobBusy(false);
    }
  };

  if (!open) return null;

  const field = (label, value, onChange, type = 'text') =>
    h(
      'label',
      { style: S.field },
      h('span', { style: S.label }, label),
      h('input', {
        type,
        value: value ?? '',
        onChange: (event) => onChange(event.target.value),
        className: 'sd-input',
        style: S.input,
        spellCheck: false,
      })
    );

  const section = sectionEl;

  const kv = kvRows;

  /** 35067170 → 3507 万, so a token counter stays readable. */
  const bigNumber = (value) => {
    const n = Number(value);
    if (!Number.isFinite(n)) return '—';
    if (n >= 1e8) return `${(n / 1e8).toFixed(1)} 亿`;
    if (n >= 1e4) return `${(n / 1e4).toFixed(0)} 万`;
    return String(Math.round(n));
  };

  // The header button can be clipped in a narrow window, so the same action also
  // lives at the top of the overview with its state written out in words.
  const versionSection = section(
    t('version'),
    pluginInfo?.ok
      ? pluginInfo.newer
        ? h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('span', { style: S.mono }, `v${pluginInfo.running ?? BUNDLE}`),
            h('span', { style: S.dim }, '→'),
            h('span', { style: { ...S.mono, color: C.bad, fontWeight: 600 } }, `v${pluginInfo.latest}`),
            h(
              'button',
              {
                type: 'button',
                style: { ...S.primary, background: C.bad },
                disabled: pluginBusy,
                onClick: () => void applyPluginUpdate(),
              },
              pluginBusy ? t('updating') : `${t('updateNow')} v${pluginInfo.latest}`
            )
          )
        : h('span', { style: S.dim }, `${t('upToDate')} · v${pluginInfo.running ?? BUNDLE}`)
      : h(
          'span',
          { style: { ...S.dim, color: C.bad } },
          `${t('checkFailed')}: ${pluginInfo?.error ?? 'no response'} `,
          h('button', { type: 'button', style: S.btn, onClick: () => void checkPlugin() }, t('checkUpdate'))
        )
  );

  const usageSection = section(
    t('usage'),
    usage?.ok
      ? h(
          'div',
          null,
          kv([
            [t('usagePlatform'), `prompt ${bigNumber(usage.engine?.promptTokens)} · ${t('genTokens')} ${bigNumber(usage.engine?.generationTokens)}`],
            [
              t('cacheHit'),
              usage.engine?.cacheHitRate != null
                ? `${(usage.engine.cacheHitRate * 100).toFixed(1)}%（${bigNumber(usage.engine?.cachedPromptTokens)} / ${bigNumber(usage.engine?.promptTokens)}）`
                : '—',
            ],
            [t('inFlight'), `${usage.engine?.running ?? '—'} · ${t('panelReads')} ${usage.account?.panelReads ?? '—'}`],
            [
              t('usageMine'),
              usage.account
                ? `${usage.account.name} · ${t('logins')} ${usage.account.logins ?? 0} · ${t('panelReads')} ${usage.account.panelReads ?? 0}`
                : '—',
            ],
          ]),
          h('div', { style: { ...S.dim, fontSize: 11, marginTop: 6 } }, `${t('usageHint')} ${t('usageAttribution')}`)
        )
      : h('div', { style: S.dim }, usageError ?? '—')
  );

  const agents = (status?.agents ?? []).filter((row) => row.configured);
  const endpoint = status?.endpoint;

  const memberOverview = h(
    CardGrid,
    null,
    h(Kpi, {
      label: t('tokensMine'),
      value: usage ? bigNumber((usage.account?.usage?.prompt ?? 0) + (usage.account?.usage?.completion ?? 0)) : '—',
      unit: 'tokens',
      sub: `prompt ${bigNumber(usage?.account?.usage?.prompt)} · completion ${bigNumber(usage?.account?.usage?.completion)} · ${usage?.account?.usage?.requests ?? 0} ${t('requests')}`,
    })
  );

  const overview = h(
    'div',
    null,
    section(
      t('tokensMine'),
      h(
        CardGrid,
        null,
        h(Kpi, {
          label: t('tokensMine'),
          value: usage ? bigNumber((usage.account?.usage?.prompt ?? 0) + (usage.account?.usage?.completion ?? 0)) : '—',
          unit: 'tokens',
          sub: usage?.account
            ? `prompt ${bigNumber(usage.account.usage.prompt)} · completion ${bigNumber(usage.account.usage.completion)} · ${usage.account.usage.requests ?? 0} ${t('requests')}`
            : t('tokensNeedLogin'),
        })
      )
    ),
    section(
      t('host'),
      h(
        'div',
        { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
        h('span', { style: S.dot(Boolean(status?.reachable)) }),
        h('span', { style: S.mono }, status?.host ? `${status.host.alias} · ${status.host.host}:${status.host.port}` : '—'),
        h('span', { style: S.dim }, status?.reachable ? t('reachable') : t('unreachable')),
        status?.version ? h('span', { style: { ...S.pill(C.dim), marginLeft: 4 } }, `${t('version')} ${status.version}`) : null
      )
    ),
    section(t('metrics'), h(DashboardPanel, { data: dashboard, error: dashError, t })),
    section(
      t('engines'),
      (status?.engines ?? []).length === 0
        ? h('div', { style: S.dim }, t('enginesEmpty'))
        : h(
            'table',
            { style: S.table },
            h('tbody', null,
              (status.engines ?? []).slice(0, 8).map((engine) =>
                h(
                  'tr',
                  { key: engine.containerName },
                  h('td', { style: S.td }, h('span', { style: S.mono }, engine.containerName)),
                  h('td', { style: S.td }, h('span', { style: S.dim }, engine.image)),
                  h('td', { style: S.td }, h('span', { style: S.dim }, engine.status))
                )
              )
            )
          )
    ),
    section(
      t('endpoint'),
      endpoint
        ? kv([
            ['URL', endpoint.baseURL],
            [t('model'), endpoint.model],
            [t('context'), endpoint.contextLength ? String(endpoint.contextLength) : null],
            [t('via'), endpoint.via],
          ])
        : h('div', { style: S.err }, status?.endpointError ?? t('endpointEmpty'))
    ),
    section(
      t('agentsNow'),
      agents.length === 0
        ? h('div', { style: S.dim }, t('agentEmpty'))
        : h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, h('th', { style: S.th }, 'agent'), h('th', { style: S.th }, 'provider'), h('th', { style: S.th }, 'base URL'))),
            h(
              'tbody',
              null,
              agents.flatMap((row) => {
                const list = (row.localEndpoints ?? []).length > 0 ? row.localEndpoints : [{ provider: t('agentEmpty'), baseURL: '—' }];
                return list.map((endpointRow, index) =>
                  h(
                    'tr',
                    { key: `${row.agent}-${index}` },
                    h('td', { style: S.td }, index === 0 ? h('span', { style: S.mono }, row.agent) : ''),
                    h('td', { style: S.td }, h('span', { style: S.dim }, endpointRow.provider)),
                    h('td', { style: S.td }, h('span', { style: S.mono }, endpointRow.baseURL))
                  )
                );
              })
            )
          )
    )
  );

  const modelsTab = h(
    'div',
    null,
    section(
      t('addRecipe'),
      h('div', { style: { ...S.dim, marginBottom: 8 } }, t('addRecipeHint')),
      field(t('deployURL'), deployUrl, setDeployUrl),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void checkPlan(), disabled: planBusy || !deployUrl.trim() }, planBusy ? t('deployChecking') : t('check')),
        h('button', { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void startDeploy(), disabled: jobBusy || !deployUrl.trim() }, jobBusy ? t('deployRunning') : t('deploy'))
      ),
      plan
        ? h(
            'div',
            { style: { marginTop: 10 } },
            plan.ok
              ? kv([
                  [t('model'), plan.plan?.model],
                  [t('image'), plan.plan?.image],
                  ['served', plan.plan?.servedModelName],
                  [t('portHint'), plan.plan?.port ? String(plan.plan.port) : null],
                ])
              : h('div', { style: S.err }, plan.error ?? t('error'))
          )
        : null,
      job
        ? h(
            'div',
            { style: { marginTop: 10 } },
            h(
              'div',
              { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 } },
              h('span', { style: { ...S.dot(job.state !== 'failed'), background: job.state === 'running' ? C.warn : job.state === 'done' ? C.okc : C.bad } }),
              h('span', { style: S.mono }, `${job.state}${job.error ? ` · ${job.error}` : ''}`)
            ),
            (job.stages ?? []).map((stage, index) =>
              h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 160)))
            )
          )
        : null
    ),
    section(
      t('tabModels'),
      h('div', { style: { ...S.dim, marginBottom: 10 } }, t('modelsHint')),
      modelsError ? h('div', { style: S.err }, `${t('error')}: ${modelsError}`) : null,
      modelsBusy && models.length === 0
        ? h('div', { style: S.dim }, t('loading'))
        : models.length === 0
          ? h(
              'div',
              null,
              h('div', { style: S.dim }, `${t('modelsEmpty')}${status?.host?.alias ? ` (${t('host')}: ${status.host.alias})` : ''}`),
              h(
                'div',
                { style: { marginTop: 8 } },
                h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void loadModels(), disabled: modelsBusy }, t('refresh'))
              )
            )
          : h(ModelRows, {
              models: models.filter((model) => model.kind !== 'small'),
              t,
              switchAsk,
              setSwitchAsk,
              busy: switchJob?.state === 'running' || delJob?.state === 'running',
              onSwitch: doSwitch,
              delAsk,
              onDelete: askDelete,
              onUpdate: doUpdate,
              updateBusy: updateJob?.state === 'running' ? updateJob.modelId : null,
              capsOf: (model) => (status?.capabilities && status?.endpoint?.model === model.servedModelName ? status.capabilities.modalities : null),
            })
    ),
    updateJob
      ? section(
          t('update'),
          h(
            'div',
            { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 } },
            h('span', { style: { ...S.dot(updateJob.state !== 'failed'), background: updateJob.state === 'running' ? C.warn : updateJob.state === 'done' ? C.okc : C.bad } }),
            h('span', { style: S.mono }, updateJob.state === 'running' ? t('updateRunning') : `${updateJob.state}${updateJob.error ? ` · ${updateJob.error}` : ''}`)
          ),
          (updateJob.stages ?? []).map((stage, index) =>
            h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 200)))
          ),
          updateJob.result?.needsRestart && updateJob.state === 'done'
            ? h(
                'div',
                { style: { display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 } },
                h('span', { style: { color: C.warn } }, 'start.sh / compose changed — restart to take effect'),
                h(
                  'button',
                  {
                    type: 'button',
                    style: S.primary,
                    onClick: () => {
                      const model = models.find((m) => m.id === updateJob.modelId);
                      if (model) void doUpdate(model, true);
                    },
                  },
                  t('updateRestart')
                )
              )
            : null
        )
      : null,
    delPlan && delPlan.ok
      ? section(
          t('removePlanTitle'),
          h('div', { style: { ...S.dim, marginBottom: 6 } }, `${delPlan.model?.servedModelName ?? delPlan.model?.id ?? ''} · ${delPlan.model?.dir ?? ''}`),
          h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, ['', 'target', t('result')].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              (delPlan.targets ?? []).map((target) =>
                h(
                  'tr',
                  { key: target.kind },
                  h('td', { style: S.td }, h('span', { style: { ...S.pill(target.removes ? C.bad : C.dim) } }, target.removes ? t('remove') : t('kept'))),
                  h('td', { style: S.td }, h('div', { style: S.mono }, target.label), h('div', { style: { ...S.dim, fontSize: 11 } }, target.kind)),
                  h('td', { style: S.td }, h('span', { style: S.dim }, target.detail))
                )
              )
            )
          ),
          h(
            'div',
            { style: { display: 'flex', gap: 8, marginTop: 10 } },
            h(
              'button',
              { type: 'button', className: 'sd-btn', style: S.danger, disabled: delJob?.state === 'running', onClick: () => void doDelete(models.find((m) => m.id === delAsk) ?? {}) },
              delJob?.state === 'running' ? t('removing') : t('removeConfirm')
            ),
            h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => { setDelPlan(null); setDelAsk(null); setDelJob(null); } }, t('close'))
          ),
          delJob
            ? h(
                'div',
                { style: { marginTop: 8 } },
                h('div', { style: S.mono }, `${delJob.state}${delJob.error ? ` · ${delJob.error}` : ''}`),
                (delJob.stages ?? []).map((stage, index) =>
                  h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 200)))
                )
              )
            : null
        )
      : null,
    modelsDebug
      ? h('div', { style: { ...S.mono, color: C.dim, marginTop: 10, fontSize: 11, overflowWrap: 'anywhere' } }, modelsDebug)
      : null,
    switchJob
      ? section(
          t('result'),
          h(
            'div',
            { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 } },
            h('span', { style: S.dot(switchJob.state !== 'failed') }),
            h('span', { style: S.mono }, switchJob.state === 'running' ? t('switching') : `${switchJob.state}${switchJob.error ? ` · ${switchJob.error}` : ''}`)
          ),
          (switchJob.stages ?? []).map((stage, index) =>
            h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 160)))
          )
        )
      : null
  );

  const llmModels = (models ?? []).filter((model) => model.kind !== 'small');
  const writeModel = (model) =>
    act('write', {
      modelId: model.servedModelName ?? model.id,
      baseURL: status?.endpoint?.baseURL ?? agentForm.baseURL,
      context: model.contextLength ?? undefined,
    });

  const agentsTab = h(
    'div',
    null,
    section(
      t('agentsPick'),
      h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t('agentsPickHint')),
      llmModels.length === 0
        ? h(
            'div',
            null,
            h('div', { style: S.dim }, t('modelsEmpty')),
            h(
              'div',
              { style: { marginTop: 8 } },
              h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void loadModels(), disabled: modelsBusy }, t('refresh'))
            )
          )
        : h(
            CardGrid,
            null,
            llmModels.map((model) => {
              const name = model.servedModelName ?? model.id;
              const usable = Boolean(model.running) && Boolean(status?.endpoint?.baseURL ?? agentForm.baseURL);
              return h(Card, {
                key: model.id ?? name,
                label: name,
                accent: usable ? C.brand : null,
                sub: h('span', { style: { color: model.running ? C.okc : C.dim } }, model.running ? t('runningNow') : t('notRunning')),
                footer: h(
                  'button',
                  {
                    type: 'button',
                    className: 'sd-btn sd-btn-primary',
                    style: S.primary,
                    disabled: !usable || agentBusy != null,
                    title: usable ? t('writeToAgent') : t('switchFirst'),
                    onClick: () => void writeModel(model),
                  },
                  agentBusy === 'write' ? t('writing') : t('writeToAgent')
                ),
              });
            })
          ),
      agentResult
        ? h(
            'div',
            {
              style: {
                marginTop: 10,
                fontSize: 12,
                color: (agentResult.results ?? []).some((row) => row.status === 'error') ? C.bad : C.okc,
              },
            },
            (agentResult.results ?? [])
              .map((row) => `${row.agent} ${row.status === 'error' ? '✗' : row.status === 'noop' ? '·' : '✓'}`)
              .join('   '),
            (agentResult.results ?? []).some((row) => row.status === 'error')
              ? h('span', { style: { ...S.dim, marginLeft: 8 } }, (agentResult.results ?? []).find((row) => row.status === 'error')?.error ?? '')
              : null
          )
        : null,
      viewer.member
        ? h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t('agentsAutoNote'))
        : null
    ),
    h(
      'div',
      { style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } },
      h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void act('remove'), disabled: agentBusy != null }, t('rollback'))
    )
  );

  const benchTab = h(
    'div',
    null,
    section(
      t('tabBench'),
      h(
        'div',
        { style: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' } },
        h('button', { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void runBench(), disabled: benchBusy || !endpoint }, benchBusy ? t('benchRunning') : t('benchRun')),
        h('span', { style: S.dim }, t('benchHint'))
      ),
      benchError ? h('div', { style: S.err }, `${t('error')}: ${benchError}`) : null,
      bench
        ? kv([
            [`${t('prefill')}`, `${tps(bench.prefill?.tokensPerSecond)} tok/s · ${bench.prefill?.promptTokens ?? '?'} ${t('promptTokens')} (${t('requested')} ${bench.targetContextTokens}) · ${t('ttft')} ${secs(bench.prefill?.ttftMs)}`],
            [`${t('decode')}`, `${tps(bench.decode?.tokensPerSecond)} tok/s · concurrency ${bench.decode?.concurrency ?? 1}`],
            [t('model'), `${bench.model} @ ${bench.baseURL}`],
          ])
        : h('div', { style: S.dim }, t('benchEmpty'))
    ),
    benchHistory.length > 0
      ? section(
          t('history'),
          h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, [t('prefill'), t('decode'), t('context'), t('model'), 'time'].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              benchHistory.slice(0, 8).map((run) =>
                h(
                  'tr',
                  { key: String(run.at) },
                  h('td', { style: S.td }, `${tps(run.prefill?.tokensPerSecond)} tok/s`),
                  h('td', { style: S.td }, `${tps(run.decode?.tokensPerSecond)} tok/s`),
                  h('td', { style: S.td }, kb(run.targetContextTokens)),
                  h('td', { style: S.td }, h('span', { style: S.mono }, run.model ?? '—')),
                  h('td', { style: S.td }, h('span', { style: S.dim }, new Date(run.at).toLocaleTimeString()))
                )
              )
            )
          )
        )
      : null
  );

  const servicesTab = h(
    'div',
    null,
    section(
      t('addSmallRecipe'),
      h('div', { style: { ...S.dim, marginBottom: 8 } }, t('addRecipeHint')),
      field(t('deployURL'), deployUrl, setDeployUrl),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
        h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void checkPlan('small'), disabled: planBusy || !deployUrl.trim() }, planBusy ? t('deployChecking') : t('check')),
        h('button', { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void startDeploy('small'), disabled: jobBusy || !deployUrl.trim() }, jobBusy ? t('deployRunning') : t('deploy'))
      ),
      job
        ? h(
            'div',
            { style: { marginTop: 10 } },
            (job.stages ?? []).map((stage, index) =>
              h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 140)))
            )
          )
        : null
    ),
    models.filter((model) => model.kind === 'small').length > 0
      ? section(
          t('models'),
          h(ModelRows, {
            models: models.filter((model) => model.kind === 'small'),
            t,
            switchAsk,
            setSwitchAsk,
            busy: switchJob?.state === 'running' || updateJob?.state === 'running' || delJob?.state === 'running',
            onSwitch: doSwitch,
            delAsk,
            onDelete: askDelete,
            onUpdate: doUpdate,
            updateBusy: updateJob?.state === 'running' ? updateJob.modelId : null,
            capsOf: () => null,
          })
        )
      : null,
    section(
      t('tabServices'),
      h('div', { style: { ...S.dim, marginBottom: 10 } }, t('servicesHint')),
      servicesError ? h('div', { style: S.err }, `${t('error')}: ${servicesError}`) : null,
      servicesNote ? h('div', { style: { ...S.dim, fontSize: 11, marginBottom: 8 } }, servicesNote) : null,
      servicesNote
        ? h(
            'div',
            { style: { ...S.mono, marginBottom: 10, fontSize: 11, color: C.dim } },
            `${servicesNote.action}: ${servicesNote.detail ?? 'done'}`,
            servicesNote.kept?.length ? ` · kept: ${servicesNote.kept.join(' · ')}` : ''
          )
        : null,
      services.length === 0
        ? h('div', { style: S.dim }, t('servicesEmpty'))
        : h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, [t('model'), t('portHint'), 'image', ''].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              services.map((service) =>
                h(
                  'tr',
                  { key: service.id },
                  h(
                    'td',
                    { style: S.td },
                    h('div', { style: S.mono }, service.name),
                    h('div', { style: { ...S.dim, fontSize: 11 } }, service.dir || service.containerName || '')
                  ),
                  h('td', { style: S.td }, h('span', { style: S.mono }, service.ports || '—')),
                  h('td', { style: S.td }, h('span', { style: S.dim }, service.image || '—')),
                  h(
                    'td',
                    { style: { ...S.td, whiteSpace: 'nowrap' } },
                    h('span', { style: { ...S.pill(service.running ? C.okc : C.dim), marginRight: 8 } }, service.running ? t('runningState') : t('stopped')),
                    h(
                      'button',
                      {
                        type: 'button',
                        style: { ...S.btn, marginRight: 6 },
                        disabled: servicesBusy != null,
                        onClick: () => void serviceAct(service, service.running ? 'stop' : 'start'),
                      },
                      service.running ? t('stop') : t('start')
                    ),
                    h(
                      'button',
                      { type: 'button', className: 'sd-btn', style: S.btn, disabled: servicesBusy != null, onClick: () => void serviceAct(service, 'delete') },
                      t('remove')
                    )
                  )
                )
              )
            )
          )
    )
  );

  function h_dot(state) {
    return { ...S.dot(state !== 'failed'), background: state === 'running' ? C.warn : state === 'done' ? C.okc : C.bad };
  }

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
    h('div', { style: { fontSize: 17, fontWeight: 600, marginBottom: 8 } }, authMode === 'login' ? t('signIn') : t('signUp')),
    h('div', { style: { ...S.dim, marginBottom: 12, fontSize: 12 } }, `${t('updateChannel')}：${auth?.config ?? gw?.baseURL ?? 'ai.cangjiyuncang.cn/spark-dash-gateway'}`),
    field(t('username'), authForm.username, (value) => setAuthForm({ ...authForm, username: value })),
    h(PasswordField, { label: t('password'), value: authForm.password, onChange: (value) => setAuthForm({ ...authForm, password: value }), t, styles: S }),
    authError ? h('div', { style: { ...S.err, marginBottom: 8 } }, authError) : null,
    registerNote ? h('div', { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, registerNote) : null,
    h(
      'div',
      { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
      h('button', { type: 'button', style: S.primary, disabled: authBusy, onClick: () => void submitAuth() }, authBusy ? t('loading') : authMode === 'login' ? t('signIn') : t('signUp')),
      h(
        'button',
        {
          type: 'button',
          style: S.btn,
          onClick: () => {
            setAuthMode(authMode === 'login' ? 'register' : 'login');
            setAuthError(null);
          },
        },
        authMode === 'login' ? t('signUp') : t('signIn')
      )
    )
  );

  const sessionsSection = section(
    t('signedInDevices'),
    (sessions ?? []).length === 0
      ? h('div', { style: S.dim }, t('noSessions'))
      : h(
          'table',
          { style: S.table },
          h('thead', null, h('tr', null, [t('account'), t('deviceName'), t('expires'), t('lastSeen'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
          h(
            'tbody',
            null,
            sessions.map((row, index) =>
              h(
                'tr',
                { key: `${row.account ?? 'x'}-${index}` },
                h('td', { style: S.td }, h('span', { style: S.mono }, row.account ?? '—')),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, fontSize: 11 } }, row.deviceId ?? '—')),
                h('td', { style: S.td }, h('span', { style: S.mono }, row.expiresAt ? new Date(row.expiresAt * 1000).toLocaleDateString() : '—')),
                h('td', { style: S.td }, h('span', { style: S.dim }, row.lastSeen ? new Date(row.lastSeen * 1000).toLocaleString() : '—')),
                h(
                  'td',
                  { style: S.td },
                  h(
                    'button',
                    { type: 'button', style: S.btn, onClick: () => void accountAct('sessions', { action: 'revoke', username: row.account }) },
                    t('kickOff')
                  )
                )
              )
            )
          )
        )
  );

  const passwordSection = auth?.ok
    ? section(
        t('changePassword'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
          h(PasswordField, { label: t('currentPassword'), value: pwForm.current, onChange: (value) => setPwForm({ ...pwForm, current: value }), t, styles: S }),
          h(PasswordField, { label: t('newPassword'), value: pwForm.next, onChange: (value) => setPwForm({ ...pwForm, next: value }), t, styles: S }),
          h('button', { type: 'button', style: S.primary, onClick: () => void changeMyPassword() }, t('changePassword'))
        ),
        pwNote ? h('div', { style: { marginTop: 6, color: pwNote.tone === 'ok' ? C.okc : C.bad } }, pwNote.text) : null
      )
    : null;

  // Company sites: the two warehouses' own web apps. They open in the
  // browser, not in a panel iframe — the colleague is going to work there.
  const SITES = [
    { key: 'hf', name: t('siteHefei'), url: 'https://songshu-hf.cangjiyuncang.cn' },
    { key: 'cs', name: t('siteChangsha'), url: 'https://songshu.cangjiyuncang.cn' },
  ];
  const sitesTab = h(
    'div',
    null,
    section(
      t('sites'),
      h(
        'div',
        null,
        h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t('sitesHint')),
        h(
          CardGrid,
          null,
          SITES.map((site) =>
            h(Card, {
              key: site.key,
              label: site.name,
              value: site.url.replace(/^https?:\/\//, ''),
              sub: '↗',
              onClick: () => window.open(site.url, '_blank', 'noopener,noreferrer'),
            })
          )
        )
      )
    )
  );

  // Account administration (admin only): pending approvals and the account list.
  // A member sees only their own identity, password and sign-out; the admin
  // sections would 403 for them and read as breakage.
  const memberAccountTab = h(
    'div',
    null,
    h('button', { type: 'button', style: { ...S.btn, marginBottom: 10 }, onClick: () => setTab('overview') }, t('back')),
    section(
      t('account'),
      h('div', { style: { ...S.dim, marginBottom: 6, fontSize: 12 } },
        `${t('signedInAs')}：${auth?.session?.username ?? '—'}（${auth?.session?.role ?? 'member'}）`),
      h('div', { style: { ...S.mono, marginBottom: 10, fontSize: 12 } },
        `${t('tokensMine')}：prompt ${bigNumber(usage?.account?.usage?.prompt)} · ${t('genTokens')} ${bigNumber(usage?.account?.usage?.completion)} · ${t('requests')} ${usage?.account?.usage?.requests ?? 0}`),
      passwordSection,
      h('button', { type: 'button', style: { ...S.btn, marginTop: 8 }, onClick: () => void submitAuth('logout') }, t('signOut'))
    ),
    h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t('memberAccountHint'))
  );

  const accountsTab = h(
    'div',
    null,
    h('button', { type: 'button', style: { ...S.btn, marginBottom: 10 }, onClick: () => setTab('overview') }, t('back')),
    auth?.ok
      ? h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } },
          `${t('signedInAs')}：${auth.session.username}（${auth.session.role}）`)
      : section(
          t('signIn'),
          h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } },
            '这台机器已有管理员令牌，可以直接管理；登录后改用你的账号身份（会话 30 天）。'),
          field(t('username'), authForm.username, (value) => setAuthForm({ ...authForm, username: value })),
          h(PasswordField, { label: t('password'), value: authForm.password, onChange: (value) => setAuthForm({ ...authForm, password: value }), t, styles: S }),
          authError ? h('div', { style: { ...S.err, marginBottom: 8 } }, authError) : null,
          registerNote ? h('div', { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, registerNote) : null,
          h(
            'div',
            { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
            h('button', { type: 'button', style: S.primary, disabled: authBusy, onClick: () => void submitAuth() }, authMode === 'login' ? t('signIn') : t('signUp')),
            h('button', { type: 'button', style: S.btn, onClick: () => { setAuthMode(authMode === 'login' ? 'register' : 'login'); setAuthError(null); } }, authMode === 'login' ? t('signUp') : t('signIn'))
          )
        ),
    section(
      t('pendingList'),
      (accounts ?? []).filter((row) => row.status === 'pending').length === 0
        ? h('div', { style: S.dim }, t('noPending'))
        : h(
            'div',
            null,
            (accounts ?? [])
              .filter((row) => row.status === 'pending')
              .map((row) =>
                h(
                  'div',
                  { key: row.username, style: { display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0' } },
                  h('span', { style: S.mono }, row.username),
                  h('span', { style: { ...S.dim, fontSize: 11 } }, row.createdAt ? new Date(row.createdAt * 1000).toLocaleString() : ''),
                  h('span', { style: { flex: 1 } }),
                  h('button', { type: 'button', style: { ...S.primary, padding: '2px 10px' }, onClick: () => void accountAct('accounts', { action: 'approve', username: row.username }) }, t('approve')),
                  h('button', { type: 'button', style: { ...S.btn, padding: '2px 10px' }, onClick: () => void accountAct('accounts', { action: 'reject', username: row.username }) }, t('reject'))
                )
              )
          )
    ),
    section(
      t('accounts'),
      h(
        'table',
        { style: S.table },
        h('thead', null, h('tr', null, [t('username'), t('role'), t('status'), t('tokensMine'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
        h(
          'tbody',
          null,
          (accounts ?? []).filter((row) => row.status !== 'pending').map((row) =>
            h(
              'tr',
              { key: row.username },
              h('td', { style: S.td }, h('span', { style: S.mono }, row.username)),
              h('td', { style: S.td }, h('span', { style: S.dim }, row.role)),
              h('td', { style: S.td }, h('span', { style: { ...S.dim, color: row.status === 'active' ? C.okc : C.bad } }, row.status)),
              h('td', { style: S.td }, h('span', { style: S.mono }, `${bigNumber(row.usage?.prompt)} / ${bigNumber(row.usage?.completion)} · ${row.usage?.requests ?? 0}`)),
              h(
                'td',
                { style: { ...S.td, whiteSpace: 'nowrap' } },
                row.role === 'admin'
                  ? h('span', { style: S.dim }, '—')
                  : h(
                      'button',
                      {
                        type: 'button',
                        style: { ...S.btn, marginRight: 6 },
                        onClick: () => void accountAct('accounts', { action: row.status === 'active' ? 'disable' : 'enable', username: row.username }),
                      },
                      row.status === 'active' ? t('disable') : t('enable')
                    ),
                row.role === 'admin'
                  ? null
                  : h(
                      'button',
                      {
                        type: 'button',
                        style: { ...S.btn },
                        onClick: () => void accountAct('accounts', { action: 'delete', username: row.username }),
                      },
                      t('deleteAccount')
                    )
              )
            )
          )
        )
      )
    ),
    sessionsSection,
    section(
      t('feedbackList'),
      (feedbackList ?? []).length === 0
        ? h('div', { style: S.dim }, t('noFeedback'))
        : h(
            'div',
            null,
            feedbackList.map((row) =>
              h(
                'div',
                { key: row.id, style: { marginBottom: 8, padding: '6px 8px', borderRadius: 6, background: 'rgba(0,0,0,0.03)', fontSize: 11 } },
                h('div', { style: S.mono }, `${row.at} · ${row.account ?? '未登录'} · ${row.id}`),
                h('div', { style: S.dim }, `${(row.payload?.summary ?? '').slice(0, 80)}${row.payload?.error ? ` — ${String(row.payload.error).slice(0, 120)}` : ''}`)
              )
            )
          )
    ),
    section(
      t('createAdmin'),
      h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('createAdminHint')),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        field(t('username'), adminForm.username, (value) => setAdminForm({ ...adminForm, username: value })),
        h(PasswordField, { label: t('password'), value: adminForm.password, onChange: (value) => setAdminForm({ ...adminForm, password: value }), t, styles: S }),
        h(
          'button',
          {
            type: 'button',
            style: S.primary,
            onClick: async () => {
              await accountAct('accounts', { action: 'create-admin', username: adminForm.username, password: adminForm.password });
              setAdminForm({ username: '', password: '' });
            },
          },
          t('createAdmin')
        )
      ),
      accountNote ? h('div', { style: { marginTop: 6, color: accountNote.tone === 'ok' ? C.okc : C.bad } }, accountNote.text) : null
    ),
    passwordSection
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
    kv([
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
              disabled: pluginBusy,
              onClick: () => void applyPluginUpdate(),
            },
            pluginBusy ? t('updating') : t('upgradeNow')
          )
        : h('div', { style: { color: C.okc, fontWeight: 600 } }, `${quitHint(t)}，然后重新打开即可解锁`),
      pluginInfo?.backup ? h('button', { type: 'button', style: S.btn, onClick: async () => {
        setPluginBusy(true);
        try {
          const res = await api('/spark-dash/api/plugin/rollback', { method: 'POST' });
          setPluginNote(res.ok ? { tone: 'ok', text: `${t('rollbackDone')} → v${res.restored}` } : { tone: 'bad', text: res.error ?? '' });
          await checkPlugin();
        } finally {
          setPluginBusy(false);
        }
      } }, `${t('rollbackTo')} v${pluginInfo.backup}`) : null
    ),
    pluginNote ? h('div', { style: { marginTop: 10, color: pluginNote.tone === 'ok' ? C.okc : C.bad } }, pluginNote.text) : null
  );

  // Nobody is known here: no account session, no owner token, no device approval.
  // signed out on any non-owner machine: register/sign-in comes first
  const needsAuth = gw?.mode !== 'admin' && !auth?.ok;

  const restartDialog = restartOpen
    ? h(
        'div',
        {
          style: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 11 },
        },
        h(
          'div',
          { style: { ...S.card, width: 420, maxWidth: '90vw', display: 'flex', flexDirection: 'column', gap: 10 } },
          h('div', { style: { fontWeight: 600 } }, t('restartTitle')),
          h('div', { style: { ...S.dim, fontSize: 12, lineHeight: 1.5 } }, restartRunning > 0 ? `${restartRunning} ${t('restartRunning')}` : t('restartWarn')),
          restartNote ? h('div', { style: { fontSize: 11, color: restartNote.tone === 'ok' ? C.okc : C.bad } }, restartNote.text) : null,
          h(
            'div',
            { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
            h('button', { type: 'button', style: S.btn, onClick: () => setRestartOpen(false) }, t('cancel')),
            h('button', { type: 'button', style: { ...S.primary, background: C.bad }, onClick: () => void doRestart(restartRunning > 0) }, restartRunning > 0 ? t('restartConfirm') : t('restartApp'))
          )
        )
      )
    : null;

  const feedbackDialog = feedbackOpen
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
            value: feedbackText,
            onChange: (event) => setFeedbackText(event.target.value),
            placeholder: t('feedbackPlaceholder'),
            rows: 5,
            style: { ...S.input, width: '100%', resize: 'vertical' },
          }),
          h('div', { style: { ...S.dim, fontSize: 11 } }, t('feedbackHint')),
          h(
            'div',
            { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
            h('button', { type: 'button', style: S.btn, onClick: () => setFeedbackOpen(false) }, t('cancel')),
            h(
              'button',
              {
                type: 'button',
                style: S.primary,
                disabled: feedbackBusy,
                onClick: async () => {
                  const text = feedbackText.trim();
                  setFeedbackOpen(false);
                  setFeedbackText('');
                  await sendFeedback(text || 'manual report');
                },
              },
              t('feedbackSubmit')
            )
          )
        )
      )
    : null;

  const TABS = [
    { id: 'overview', label: t('tabOverview'), needs: 'tab.overview' },
    { id: 'models', label: t('tabModels'), needs: 'tab.models' },
    { id: 'services', label: t('tabServices'), needs: 'tab.services' },
    { id: 'agents', label: t('tabAgents'), needs: 'tab.agents' },
    { id: 'bench', label: t('tabBench'), needs: 'tab.bench' },
    { id: 'sites', label: t('sites'), needs: 'tab.sites' },
  ];
  const TAB_BODIES = {
    overview: viewer.member ? memberOverview : overview,
    models: modelsTab,
    services: servicesTab,
    agents: agentsTab,
    bench: benchTab,
    sites: sitesTab,
    accounts: auth?.ok && gw?.mode !== 'admin' ? memberAccountTab : accountsTab,
  };

  const body = locked ? upgradeGate : needsAuth ? authGate : TAB_BODIES[tab] ?? TAB_BODIES.overview;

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
        status?.host?.alias
          ? h(
              'select',
              {
                value: status.host.alias,
                onChange: (event) => {
                  setHostChoice(event.target.value);
                  setStatus(null);
                },
                style: { ...S.btn, paddingRight: 8 },
              },
              (status.hosts ?? []).map((choice) => h('option', { key: choice.alias, value: choice.alias }, `${choice.alias} (${choice.host})`))
            )
          : null,
        h('span', { style: { flex: 1 } }),
        // The account lives in this panel's own status bar, not the DSH shell:
        // it is this panel's session, and it must not clutter the harness UI.
        AccountChip({ auth, t, onOpen: () => setTab('accounts') }),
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
                disabled: pluginBusy,
                onClick: () => void applyPluginUpdate(),
                title: `${t('updateAvailable')} v${pluginInfo.latest}`,
              },
              pluginBusy ? t('updating') : `${t('upgradeNow')} v${pluginInfo.latest}`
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
            disabled: pluginBusy,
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
            disabled: feedbackBusy,
            title: t('feedbackHint'),
            onClick: () => setFeedbackOpen(true),
          },
          t('feedback')
        ),
        h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => { void load(); void loadHistory(); }, disabled: busy }, t('refresh')),
        h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => setOpen(false) }, t('close'))
      ),
      feedbackNote
        ? h('div', { style: { padding: '4px 12px', fontSize: 11, color: feedbackNote.tone === 'ok' ? C.okc : C.bad } }, feedbackNote.text)
        : null,
      locked
        ? null
        : h(
        'div',
        { style: S.tabs },
        (needsAuth
          ? []
          : TABS.filter((entry) => gw?.mode === 'unpaired' ? entry.id === 'overview' : permits(viewer, entry.needs))
        ).map(({ id, label }) =>
          h(
            'button',
            {
              key: id,
              type: 'button',
              style: S.tab(tab === id),
              onClick: () => {
                setTab(id);
                // A tab that shows live machine state re-reads it on entry, so
                // opening it never shows what the last visit saw.
                if (id === 'models') void loadModels();
                if (id === 'services') void loadServices();
                if (id === 'overview') void loadDashboard();
                if (id === 'agents') void loadCapabilities();
                  if (id === 'accounts') void loadAccounts();
                if (id === 'accounts') void loadFeedback();
                if (id === 'overview') void load();
              },
            },
            label
          )
        )
      ),
      h(
        'div',
        { style: S.body },
        status?.version && featureLevel(status.version) !== featureLevel(BUNDLE)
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
              fill(t('hostStale'), { host: status.version, page: BUNDLE })
            )
          : null,
        error ? h('div', { style: { ...S.err, marginBottom: 12 } }, `${t('error')}: ${error}`) : null,
        busy && !status ? h('div', { style: S.dim }, t('loading')) : body
      )
    )
  );
}
