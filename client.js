/**
 * The management page for dsh-spark-dash.
 *
 * A ⚡ button at the sidebar foot opens a full sheet with four tabs:
 *   概览   what runs on the Spark, which endpoint answers, how it was found
 *   Agent  what each local agent points at, then preview / write / roll back
 *   基准   run the 128K measurement, see the numbers and the history
 *   部署   check a GitHub recipe before touching the running engine, then deploy
 *
 * Everything is server truth: the page only renders what the Host routes return,
 * so the page and the conversation tools can never disagree. A write is previewed
 * (`dryRun`) before it happens, and every write can be rolled back from here.
 */
window.__ModuleLoader__.load({
  id: 'dsh-spark-dash',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React;

    /** Bump when the bundle's behaviour changes: the live page reports it. */
    const BUNDLE = '0.5.8';
    /** Interpolation for the stale-module notice, replacing i18next's `{{x}}`. */
    const fill = (text, vars) => String(text).replace(/\{\{(\w+)\}\}/g, (_, key) => (vars[key] ?? ''));
    const DICT = {
      en: {
        title: 'Spark dash',
        open: 'Spark',
        close: 'Close',
        refresh: 'Refresh',
        loading: 'Loading…',
        error: 'Error',
        tabOverview: 'Overview',
        tabModels: 'Models',
        tabAgents: 'Agents',
        tabBench: '128K bench',
        tabDeploy: 'Deploy',
        host: 'Host',
        unreachable: 'unreachable',
        reachable: 'reachable',
        engines: 'Engines',
        enginesEmpty: 'No engine container running.',
        endpoint: 'Endpoint',
        endpointEmpty: 'No model endpoint answered.',
        via: 'found via',
        context: 'Context',
        port: 'Port',
        version: 'version',
        agentsNow: 'Agents on this Mac',
        agentEmpty: 'none configured',
        target: 'Target',
        targetURL: 'Base URL the agents will call',
        targetModel: 'Served model id',
        targetContext: 'Context window to declare',
        targetAlias: 'Display name (optional)',
        preview: 'Preview',
        write: 'Write',
        rollback: 'Roll back',
        writing: 'Writing…',
        result: 'Result',
        entries: 'entries',
        residue: 'residue',
        syntax: 'syntax',
        ok: 'ok',
        bad: 'invalid',
        skipped: 'skipped',
        benchRun: 'Run 128K',
        benchRunning: 'Measuring… about a minute',
        benchEmpty: 'No measurement yet.',
        benchHint: 'A fresh 128K prompt per pass: prefill counts prompt tokens per second to the first token, decode counts generated tokens per second after it.',
        prefill: 'prefill',
        decode: 'decode',
        ttft: 'TTFT',
        promptTokens: 'prompt tokens',
        requested: 'requested',
        history: 'History',
        deployURL: 'GitHub recipe link',
        deployCheck: 'Check only',
        deployStart: 'Deploy',
        deployChecking: 'Cloning and reading the recipe…',
        deployPlan: 'Recipe plan',
        deployStages: 'Stages',
        deployHint: '“Check only” clones and syncs the recipe, then stops — it never touches the engine that is already running. A real deploy starts this recipe on the Spark and waits for it to answer.',
        deployRunning: 'Deploying…',
        noJob: 'No deploy started from here.',
        model: 'Model',
        image: 'Image',
        portHint: 'port',
        modelsEmpty: 'No model recipe found on this Spark.',
        modelReady: 'ready',
        modelRunning: 'running',
        modelBlocked: 'blocked',
        modelsHint: 'Everything already on the box: weights and image present, so a switch needs no download. Switching stops the engine that holds the port first.',
        switch: 'Switch',
        switchAsk: 'Switch?',
        switching: 'Switching… this stops the current engine',
        weights: 'weights',
        hostStale: 'Host module {{host}} is older than this page ({{page}}) — quit and reopen DeepSeek Harness to load the new logic.',
      },
      zh: {
        title: 'Spark 管理',
        open: 'Spark',
        close: '关闭',
        refresh: '刷新',
        loading: '加载中…',
        error: '错误',
        tabOverview: '概览',
        tabModels: '模型',
        tabAgents: 'Agent',
        tabBench: '128K 基准',
        tabDeploy: '部署',
        host: '主机',
        unreachable: '连不上',
        reachable: '可连',
        engines: '引擎',
        enginesEmpty: '没有引擎容器在跑。',
        endpoint: '接入点',
        endpointEmpty: '没有模型接口在应答。',
        via: '发现途径',
        context: '上下文',
        port: '端口',
        version: '版本',
        agentsNow: '本机 agent 现状',
        agentEmpty: '未配置',
        target: '目标',
        targetURL: 'agent 将调用的 base URL',
        targetModel: '服务端模型 id',
        targetContext: '声明的上下文窗口',
        targetAlias: '显示名（可选）',
        preview: '预演',
        write: '写入',
        rollback: '回滚',
        writing: '写入中…',
        result: '结果',
        entries: '条目',
        residue: '残留',
        syntax: '语法',
        ok: '正常',
        bad: '异常',
        skipped: '跳过',
        benchRun: '跑 128K',
        benchRunning: '测量中… 约一分钟',
        benchEmpty: '还没测过。',
        benchHint: '每次都用全新的 128K 提示：预填数「提示词 tokens / 首字耗时」，解码数「首字之后每秒生成的 tokens」。',
        prefill: '预填',
        decode: '解码',
        ttft: '首字',
        promptTokens: '提示词 tokens',
        requested: '目标',
        history: '历史',
        deployURL: 'GitHub 配方链接',
        deployCheck: '只检查',
        deployStart: '部署',
        deployChecking: '正在克隆并读取配方…',
        deployPlan: '配方计划',
        deployStages: '阶段',
        deployHint: '「只检查」只做克隆+同步，绝不碰正在跑的引擎；「部署」才会在 spark 上真正启动并等待它应答。',
        deployRunning: '部署中…',
        noJob: '还没有从这里发起过部署。',
        model: '模型',
        image: '镜像',
        portHint: '端口',
        modelsEmpty: '这台 spark 上没有可用的模型配方。',
        modelReady: '就绪',
        modelRunning: '运行中',
        modelBlocked: '不可用',
        modelsHint: '权重和镜像都已在机器上，切换不需要下载。切换会先停掉占用端口的那个引擎。',
        switch: '切换',
        switchAsk: '确认切换？',
        switching: '切换中… 会停掉当前引擎',
        weights: '权重',
        hostStale: 'Host 模块是 {{host}}，本页是 {{page}} —— 完全退出（Cmd+Q）再打开 DeepSeek Harness 才会加载新逻辑。',
      },
    };

    // ── shared open state ───────────────────────────────────────────────────
    let isOpen = false;
    const listeners = new Set();
    const notify = () => listeners.forEach((fn) => fn());
    const setOpen = (value) => {
      isOpen = value;
      notify();
    };
    const subscribe = (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };
    const useIsOpen = () => useSyncExternalStore(subscribe, () => isOpen, () => isOpen);

    // ── style tokens ────────────────────────────────────────────────────────
    const C = {
      text: 'var(--dsw-alias-label-primary)',
      dim: 'var(--dsw-alias-label-secondary)',
      line: 'var(--dsw-alias-border-l1)',
      layer1: 'var(--dsw-alias-bg-layer-1)',
      layer2: 'var(--dsw-alias-bg-layer-2)',
      overlay: 'var(--dsw-alias-bg-overlay)',
      brand: 'var(--dsw-alias-brand-primary)',
      okc: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      bad: 'var(--dsw-alias-state-error-primary)',
    };
    const S = {
      sheet: {
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0,0,0,0.34)',
        pointerEvents: 'auto',
      },
      card: {
        background: C.overlay,
        color: C.text,
        border: `1px solid ${C.line}`,
        borderRadius: 16,
        boxShadow: '0 30px 80px rgba(0,0,0,0.34)',
        width: 'min(960px, calc(100vw - 40px))',
        height: 'min(78vh, 760px)',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        font: '13px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      },
      head: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: `1px solid ${C.line}` },
      tabs: { display: 'flex', gap: 4, padding: '10px 14px 0', borderBottom: `1px solid ${C.line}` },
      tab: (active) => ({
        font: 'inherit',
        padding: '6px 12px',
        borderRadius: '8px 8px 0 0',
        border: 'none',
        borderBottom: active ? `2px solid ${C.brand}` : '2px solid transparent',
        background: 'transparent',
        color: active ? C.text : C.dim,
        cursor: 'pointer',
      }),
      body: { padding: '16px 18px 22px', overflow: 'auto', flex: 1 },
      btn: {
        font: 'inherit',
        padding: '4px 12px',
        borderRadius: 8,
        border: `1px solid ${C.line}`,
        background: C.layer2,
        color: C.text,
        cursor: 'pointer',
      },
      primary: {
        font: 'inherit',
        padding: '5px 14px',
        borderRadius: 8,
        border: '1px solid transparent',
        background: C.brand,
        color: '#fff',
        cursor: 'pointer',
      },
      section: { marginBottom: 18 },
      h: { fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.dim, marginBottom: 8 },
      row: { display: 'flex', gap: 10, alignItems: 'baseline', padding: '3px 0', borderBottom: `1px solid transparent` },
      key: { width: 120, flex: 'none', color: C.dim },
      mono: { font: '12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace', overflowWrap: 'anywhere' },
      input: {
        font: 'inherit',
        padding: '5px 9px',
        borderRadius: 8,
        border: `1px solid ${C.line}`,
        background: C.layer1,
        color: C.text,
        width: '100%',
        boxSizing: 'border-box',
      },
      field: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 },
      label: { color: C.dim, fontSize: 12 },
      dot: (ok) => ({ width: 7, height: 7, borderRadius: 99, display: 'inline-block', background: ok ? C.okc : C.bad }),
      pill: (tone) => ({
        display: 'inline-block',
        padding: '0 7px',
        borderRadius: 99,
        fontSize: 11,
        border: `1px solid ${tone}`,
        color: tone,
      }),
      err: { color: C.bad, whiteSpace: 'pre-wrap' },
      dim: { color: C.dim },
      table: { width: '100%', borderCollapse: 'collapse' },
      th: { textAlign: 'left', color: C.dim, fontWeight: 500, fontSize: 12, padding: '4px 6px', borderBottom: `1px solid ${C.line}` },
      td: { padding: '4px 6px', borderBottom: `1px solid ${C.line}`, verticalAlign: 'top' },
    };

    /**
     * A titled block. Rest args on purpose: a caller that passes three children
     * (hint, error, table) must not have the last ones silently dropped — that bug
     * once hid the whole model table while the data was arriving fine.
     */
    const sectionEl = (title, ...children) =>
      h('div', { style: S.section }, h('div', { style: S.h }, title), children);

    const tps = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '—');
    const secs = (ms) => (typeof ms === 'number' && Number.isFinite(ms) ? `${(ms / 1000).toFixed(1)}s` : '—');
    const kb = (n) => (typeof n === 'number' ? `${Math.round(n / 1024)}K` : '—');

    async function api(path, options) {
      const res = await fetch(path, { headers: { Accept: 'application/json' }, ...(options ?? {}) });
      const json = await res.json().catch(() => null);
      if (!json) throw new Error(`unexpected answer from ${path}`);
      return json;
    }


    /** The model table. Its own component so a test can render it with fixtures. */
    function ModelRows({ models, t, switchAsk, setSwitchAsk, busy, onSwitch }) {
      return h(
        'table',
        { style: S.table },
        h('thead', null, h('tr', null, [t('model'), t('portHint'), t('context'), t('weights'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
        h(
          'tbody',
          null,
          models.map((model) => {
            const tone = model.running ? C.okc : model.ready ? C.dim : C.bad;
            const label = model.running ? t('modelRunning') : model.ready ? t('modelReady') : t('modelBlocked');
            return h(
              'tr',
              { key: model.id },
              h(
                'td',
                { style: S.td },
                h('div', { style: S.mono }, model.servedModelName || model.id),
                h(
                  'div',
                  { style: { ...S.dim, fontSize: 11 } },
                  `${model.containerName || '—'} · ${model.image || '—'}${model.blocker ? ` · ${model.blocker}` : ''}`
                )
              ),
              h('td', { style: S.td }, h('span', { style: S.mono }, String(model.port ?? '—'))),
              h('td', { style: S.td }, h('span', { style: S.mono }, model.contextLength ? kb(model.contextLength) : '—')),
              h('td', { style: S.td }, h('span', { style: S.mono }, model.weightsSize || '—')),
              h(
                'td',
                { style: { ...S.td, whiteSpace: 'nowrap' } },
                h('span', { style: { ...S.pill(tone), marginRight: 8 } }, label),
                model.ready && !model.running
                  ? h(
                      'button',
                      {
                        type: 'button',
                        style: S.btn,
                        disabled: busy,
                        onClick: () => (switchAsk === model.id ? void onSwitch(model) : setSwitchAsk(model.id)),
                      },
                      switchAsk === model.id ? t('switchAsk') : t('switch')
                    )
                  : null
              )
            );
          })
        )
      );
    }

    // ── sidebar trigger ─────────────────────────────────────────────────────
    function SparkButton(props) {
      const t = props?.t ?? ((key) => key);
      const wide = props?.wide !== false;
      return h(
        'button',
        {
          type: 'button',
          onClick: () => setOpen(true),
          title: t('title'),
          'aria-label': t('title'),
          style: { ...S.btn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: wide ? '4px 10px' : '4px 6px', minWidth: wide ? undefined : 28 },
        },
        h('span', { 'aria-hidden': true, style: { fontSize: 13 } }, '⚡'),
        wide ? h('span', null, t('open')) : null
      );
    }

    // ── page ────────────────────────────────────────────────────────────────
    function SparkPage(props) {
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

      useEffect(() => {
        if (!open) return;
        void load();
        void loadHistory();
        void loadModels();
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [open, load, loadHistory, loadModels]);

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

      const act = async (action) => {
        setAgentBusy(action);
        setError(null);
        try {
          const res = await api('/spark-dash/api/agents', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action,
              host,
              baseURL: agentForm.baseURL,
              modelId: agentForm.modelId,
              context: Number(agentForm.context) || undefined,
              alias: agentForm.alias || undefined,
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

      const checkPlan = async () => {
        setPlanBusy(true);
        setError(null);
        setPlan(null);
        try {
          const res = await api('/spark-dash/api/deploy/plan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host, url: deployUrl }),
          });
          setPlan(res);
          if (!res.ok && res.error) setError(res.error);
        } catch (e) {
          setError(e?.message ?? String(e));
        } finally {
          setPlanBusy(false);
        }
      };

      const startDeploy = async () => {
        setJobBusy(true);
        setError(null);
        try {
          const res = await api('/spark-dash/api/deploy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ host, url: deployUrl }),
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
            style: S.input,
            spellCheck: false,
          })
        );

      const section = sectionEl;

      const kv = (pairs) =>
        h(
          'div',
          null,
          pairs
            .filter(([, value]) => value !== null && value !== undefined && value !== '')
            .map(([label, value]) => h('div', { key: label, style: S.row }, h('span', { style: S.key }, label), h('span', { style: S.mono }, String(value))))
        );

      const agents = (status?.agents ?? []).filter((row) => row.configured);
      const endpoint = status?.endpoint;

      const overview = h(
        'div',
        null,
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
                    h('button', { type: 'button', style: S.btn, onClick: () => void loadModels(), disabled: modelsBusy }, t('refresh'))
                  )
                )
              : h(ModelRows, { models, t, switchAsk, setSwitchAsk, busy: switchJob?.state === 'running', onSwitch: doSwitch })
        ),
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

      const agentsTab = h(
        'div',
        null,
        section(
          t('target'),
          h(
            'div',
            null,
            field(t('targetURL'), agentForm.baseURL, (value) => setAgentForm((form) => ({ ...form, baseURL: value }))),
            field(t('targetModel'), agentForm.modelId, (value) => setAgentForm((form) => ({ ...form, modelId: value }))),
            field(t('targetContext'), agentForm.context, (value) => setAgentForm((form) => ({ ...form, context: value })), 'number'),
            field(t('targetAlias'), agentForm.alias, (value) => setAgentForm((form) => ({ ...form, alias: value })))
          )
        ),
        h(
          'div',
          { style: { display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap' } },
          h('button', { type: 'button', style: S.btn, onClick: () => void act('dryRun'), disabled: agentBusy != null }, agentBusy === 'dryRun' ? t('writing') : t('preview')),
          h('button', { type: 'button', style: S.primary, onClick: () => void act('write'), disabled: agentBusy != null }, agentBusy === 'write' ? t('writing') : t('write')),
          h('button', { type: 'button', style: S.btn, onClick: () => void act('remove'), disabled: agentBusy != null }, agentBusy === 'remove' ? t('writing') : t('rollback'))
        ),
        agentResult
          ? section(
              t('result'),
              h(
                'table',
                { style: S.table },
                h('thead', null, h('tr', null, ['agent', 'status', t('entries'), t('residue'), t('syntax')].map((label) => h('th', { key: label, style: S.th }, label)))),
                h(
                  'tbody',
                  null,
                  (agentResult.results ?? []).map((row) =>
                    h(
                      'tr',
                      { key: row.agent },
                      h('td', { style: S.td }, h('span', { style: S.mono }, row.agent)),
                      h('td', { style: S.td }, h('span', { style: { ...S.pill(row.status === 'written' || row.status === 'present' || row.status === 'removed' ? C.okc : row.status === 'error' ? C.bad : C.dim) } }, row.status)),
                      h('td', { style: S.td }, String(row.localEntries ?? 0)),
                      h('td', { style: S.td }, String(row.residue ?? 0)),
                      h('td', { style: S.td }, row.syntaxOk === false ? h('span', { style: { color: C.bad } }, t('bad')) : t('ok')),
                      h('td', { style: S.td }, h('span', { style: S.dim }, row.reason ?? row.error ?? ''))
                    )
                  )
                )
              )
            )
          : null
      );

      const benchTab = h(
        'div',
        null,
        section(
          t('tabBench'),
          h(
            'div',
            { style: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' } },
            h('button', { type: 'button', style: S.primary, onClick: () => void runBench(), disabled: benchBusy || !endpoint }, benchBusy ? t('benchRunning') : t('benchRun')),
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

      const deployTab = h(
        'div',
        null,
        section(
          t('tabDeploy'),
          h(
            'div',
            null,
            field(t('deployURL'), deployUrl, setDeployUrl),
            h(
              'div',
              { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
              h('button', { type: 'button', style: S.btn, onClick: () => void checkPlan(), disabled: planBusy || !deployUrl.trim() }, planBusy ? t('deployChecking') : t('deployCheck')),
              h('button', { type: 'button', style: S.primary, onClick: () => void startDeploy(), disabled: jobBusy || !deployUrl.trim() }, jobBusy ? t('deployRunning') : t('deployStart'))
            ),
            h('div', { style: S.dim }, t('deployHint'))
          )
        ),
        plan
          ? section(
              t('deployPlan'),
              plan.ok
                ? kv([
                    [t('model'), plan.plan?.model],
                    [t('image'), plan.plan?.image],
                    ['served', plan.plan?.servedModelName],
                    [t('context'), plan.plan?.contextLength ? String(plan.plan.contextLength) : null],
                    [t('portHint'), plan.plan?.port ? String(plan.plan.port) : null],
                  ])
                : h('div', { style: S.err }, plan.error ?? t('error')),
              (plan.stages ?? []).length > 0
                ? h(
                    'div',
                    { style: { marginTop: 8 } },
                    (plan.stages ?? []).map((stage, index) =>
                      h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 160)))
                    )
                  )
                : null
            )
          : null,
        job
          ? section(
              t('deployStages'),
              h(
                'div',
                { style: { display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 } },
                h('span', { style: h_dot(job.state) }),
                h('span', { style: S.mono }, `${job.state}${job.error ? ` · ${job.error}` : ''}`)
              ),
              (job.stages ?? []).map((stage, index) =>
                h('div', { key: `${stage.name}-${index}`, style: S.row }, h('span', { style: S.mono }, `${stage.ok ? 'ok' : 'FAIL'} ${stage.name}`), h('span', { style: S.dim }, String(stage.detail ?? '').slice(0, 160)))
              )
            )
          : h('div', { style: S.dim }, t('noJob'))
      );

      function h_dot(state) {
        return { ...S.dot(state !== 'failed'), background: state === 'running' ? C.warn : state === 'done' ? C.okc : C.bad };
      }

      const body =
        tab === 'overview' ? overview : tab === 'models' ? modelsTab : tab === 'agents' ? agentsTab : tab === 'bench' ? benchTab : deployTab;

      return h(
        'div',
        { style: S.sheet, role: 'presentation', onClick: (event) => { if (event.target === event.currentTarget) setOpen(false); } },
        h(
          'div',
          { style: S.card, role: 'dialog', 'aria-modal': true, 'aria-label': t('title') },
          h(
            'div',
            { style: S.head },
            h('h2', { style: { margin: 0, fontSize: 15, fontWeight: 600 } }, t('title')),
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
            h('button', { type: 'button', style: S.btn, onClick: () => { void load(); void loadHistory(); }, disabled: busy }, t('refresh')),
            h('button', { type: 'button', style: S.btn, onClick: () => setOpen(false) }, t('close'))
          ),
          h(
            'div',
            { style: S.tabs },
            [
              ['overview', t('tabOverview')],
              ['models', t('tabModels')],
              ['agents', t('tabAgents')],
              ['bench', t('tabBench')],
              ['deploy', t('tabDeploy')],
            ].map(([id, label]) =>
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
            status?.version && status.version !== BUNDLE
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

    return {
      inject: ['slots', 'locale'],
      __internals: { ModelRows, DICT, section: sectionEl, fill },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register('sparkDash', 'en', DICT.en));
        ctx.effect(() => ctx.locale.register('sparkDash', 'zh', DICT.zh));
        const t = ctx.locale.bind('sparkDash');

        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register({ name: 'sidebar.footer.action', id: 'spark-dash-open', order: 30 }, (props) => h(SparkButton, { ...props, t }))
        );
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'spark-dash-panel', order: 40 }, (props) => h(SparkPage, { ...props, t }))
        );
        // Diagnostic occupant: renders nothing, but its id carries the bundle
        // version, so "which page is the browser running" is answerable without a
        // screenshot.
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: `spark-dash-probe-${BUNDLE}`, order: 99 }, () => null)
        );
      },
    };
  },
});
