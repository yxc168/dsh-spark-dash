/**
 * The panel half of dsh-spark-dash.
 *
 * A sidebar-foot button opens one overlay card: what runs on the Spark, which
 * endpoint answers, what the local agents point at, and a 128K benchmark button.
 * Everything is read from the Host's own routes, which use the same code paths as
 * the tools — the panel never holds a second copy of the logic.
 */
window.__ModuleLoader__.load({
  id: 'dsh-spark-dash',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useState, useSyncExternalStore } = React;

    const DICT = {
      en: {
        title: 'Spark dash',
        open: 'Spark',
        refresh: 'Refresh',
        close: 'Close',
        loading: 'Loading…',
        unreachable: 'unreachable',
        reachable: 'reachable',
        host: 'Host',
        engines: 'Engines',
        enginesEmpty: 'No engine container running.',
        endpoint: 'Endpoint',
        endpointEmpty: 'No model endpoint answered.',
        agents: 'Local agents',
        agentEmpty: 'none configured',
        bench: '128K benchmark',
        benchRun: 'Run 128K',
        benchRunning: 'Running 128K… this takes about a minute',
        benchIdle: 'Not measured yet.',
        benchHint: 'Fresh 128K prompt each pass: prefill to first token, then decode.',
        decode: 'decode',
        prefill: 'prefill',
        tokPerSec: 'tok/s',
        promptTokens: 'prompt tokens',
        ttft: 'TTFT',
        error: 'Error',
        repo: 'Repository',
      },
      zh: {
        title: 'Spark 管理',
        open: 'Spark',
        refresh: '刷新',
        close: '关闭',
        loading: '加载中…',
        unreachable: '连不上',
        reachable: '可连',
        host: '主机',
        engines: '引擎',
        enginesEmpty: '没有引擎容器在跑。',
        endpoint: '接入点',
        endpointEmpty: '没有模型接口在应答。',
        agents: '本机 agent',
        agentEmpty: '未配置',
        bench: '128K 基准',
        benchRun: '跑 128K',
        benchRunning: '正在跑 128K… 大约一分钟',
        benchIdle: '还没测过。',
        benchHint: '每跑一次都用全新的 128K 提示：先测首字预填速度，再测解码速度。',
        decode: '解码',
        prefill: '预填',
        tokPerSec: 'tok/s',
        promptTokens: '提示词 tokens',
        ttft: '首字',
        error: '错误',
        repo: '仓库',
      },
    };

    // One piece of shared state: whether the panel is open.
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

    const S = {
      surface: {
        background: 'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-1))',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 14,
        boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
        color: 'var(--dsw-alias-label-primary)',
        width: 'min(720px, calc(100vw - 48px))',
        maxHeight: 'min(78vh, 760px)',
        overflow: 'auto',
        padding: '18px 20px 20px',
        font: '13px/1.6 ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif',
      },
      backdrop: {
        position: 'fixed',
        inset: 0,
        // shell.overlay is click-through by design; an occupant opts back in.
        pointerEvents: 'auto',
        zIndex: 60,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'rgba(0,0,0,0.32)',
      },
      head: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 },
      title: { fontSize: 15, fontWeight: 600, margin: 0 },
      sub: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
      section: { marginTop: 14 },
      sectionTitle: { fontSize: 11, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-secondary)', marginBottom: 6 },
      row: { display: 'flex', gap: 8, alignItems: 'baseline', padding: '2px 0' },
      key: { width: 92, flex: 'none', color: 'var(--dsw-alias-label-secondary)' },
      mono: { font: '12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace', overflowWrap: 'anywhere' },
      button: {
        font: 'inherit',
        padding: '4px 12px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        cursor: 'pointer',
      },
      primary: {
        font: 'inherit',
        padding: '5px 14px',
        borderRadius: 8,
        border: '1px solid transparent',
        background: 'var(--dsw-alias-brand-primary)',
        color: '#fff',
        cursor: 'pointer',
      },
      dot: (ok) => ({
        width: 7,
        height: 7,
        borderRadius: 99,
        display: 'inline-block',
        background: ok ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)',
      }),
      error: { color: 'var(--dsw-alias-state-error-primary)' },
    };

    /** Sidebar-foot trigger: icon only in the 56px rail, icon + label when wide. */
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
          style: {
            ...S.button,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            padding: wide ? '4px 10px' : '4px 6px',
            minWidth: wide ? undefined : 28,
          },
        },
        h('span', { 'aria-hidden': true, style: { fontSize: 13 } }, '⚡'),
        wide ? h('span', null, t('open')) : null
      );
    }

    /** The panel itself. */
    function SparkPanel(props) {
      const t = props?.t ?? ((key) => key);
      const open = useIsOpen();
      const [data, setData] = useState(null);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState(null);
      const [bench, setBench] = useState(null);
      const [benchBusy, setBenchBusy] = useState(false);
      const [benchError, setBenchError] = useState(null);

      const load = useCallback(async () => {
        setBusy(true);
        setError(null);
        try {
          const res = await fetch('/api/spark-dash/status', { headers: { Accept: 'application/json' } });
          const json = await res.json();
          setData(json);
        } catch (e) {
          setError(e?.message ?? String(e));
        } finally {
          setBusy(false);
        }
      }, []);

      useEffect(() => {
        if (!open) return;
        void load();
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
      }, [open, load]);

      const runBench = useCallback(async () => {
        setBenchBusy(true);
        setBenchError(null);
        try {
          const endpoint = data?.endpoint;
          const res = await fetch('/api/spark-dash/bench', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              baseURL: endpoint?.baseURL,
              model: endpoint?.model,
              contextTokens: 131072,
            }),
          });
          const json = await res.json();
          if (!json.ok) setBenchError(json.error ?? 'benchmark failed');
          else setBench(null);
          setBench(json);
        } catch (e) {
          setBenchError(e?.message ?? String(e));
        } finally {
          setBenchBusy(false);
        }
      }, [data]);

      if (!open) return null;
      const agents = (data?.agents ?? []).filter((row) => row.configured);
      const tps = (value) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(1) : '—');

      const section = (title, children) =>
        h('div', { style: S.section }, h('div', { style: S.sectionTitle }, title), children);

      const rows = (pairs) =>
        h(
          'div',
          null,
          pairs.map(([label, value]) =>
            h('div', { key: label, style: S.row }, h('span', { style: S.key }, label), h('span', { style: S.mono }, value))
          )
        );

      return h(
        'div',
        {
          style: S.backdrop,
          role: 'presentation',
          onClick: (event) => {
            if (event.target === event.currentTarget) setOpen(false);
          },
        },
        h(
          'div',
          { style: S.surface, role: 'dialog', 'aria-modal': true, 'aria-label': t('title') },
          h(
            'div',
            { style: S.head },
            h('h2', { style: S.title }, t('title')),
            data?.host ? h('span', { style: S.sub }, `· ${data.host}`) : null,
            data ? h('span', { style: S.dot(Boolean(data.reachable)) }) : null,
            h('span', { style: { flex: 1 } }),
            h('button', { type: 'button', style: S.button, onClick: () => void load(), disabled: busy }, t('refresh')),
            h('button', { type: 'button', style: S.button, onClick: () => setOpen(false) }, t('close'))
          ),
          busy && !data ? h('div', { style: S.sub }, t('loading')) : null,
          error ? h('div', { style: S.error }, `${t('error')}: ${error}`) : null,
          data && !data.reachable ? h('div', { style: S.error }, `${t('unreachable')}${data.error ? `: ${data.error}` : ''}`) : null,

          data
            ? section(
                t('engines'),
                (data.engines ?? []).length === 0
                  ? h('div', { style: S.sub }, t('enginesEmpty'))
                  : h(
                      'div',
                      null,
                      (data.engines ?? []).slice(0, 6).map((engine) =>
                        h(
                          'div',
                          { key: engine.containerName, style: S.row },
                          h('span', { style: S.mono }, engine.containerName),
                          h('span', { style: S.sub }, `${engine.image} · ${engine.status}`)
                        )
                      )
                    )
              )
            : null,

          data
            ? section(
                t('endpoint'),
                data.endpoint?.baseURL
                  ? rows([
                      ['URL', data.endpoint.baseURL],
                      ['Model', data.endpoint.model ?? '?'],
                      ['Context', data.endpoint.contextLength ? String(data.endpoint.contextLength) : '—'],
                    ])
                  : h('div', { style: S.sub }, t('endpointEmpty'))
              )
            : null,

          data
            ? section(
                t('agents'),
                agents.length === 0
                  ? h('div', { style: S.sub }, t('agentEmpty'))
                  : h(
                      'div',
                      null,
                      agents.map((row) => {
                        const endpoints = row.localEndpoints ?? [];
                        return h(
                          'div',
                          { key: row.agent, style: S.row },
                          h('span', { style: S.key }, row.agent),
                          h(
                            'span',
                            { style: S.mono },
                            endpoints.length === 0
                              ? t('agentEmpty')
                              : endpoints.map((endpoint) => `${endpoint.provider} → ${endpoint.baseURL}`).join('  ·  ')
                          )
                        );
                      })
                    )
              )
            : null,

          data
            ? section(
                t('bench'),
                h(
                  'div',
                  null,
                  h(
                    'div',
                    { style: { display: 'flex', gap: 10, alignItems: 'center', marginBottom: 8 } },
                    h(
                      'button',
                      {
                        type: 'button',
                        style: S.primary,
                        onClick: () => void runBench(),
                        disabled: benchBusy || !data.endpoint?.baseURL,
                      },
                      benchBusy ? t('benchRunning') : t('benchRun')
                    ),
                    h('span', { style: S.sub }, t('benchHint'))
                  ),
                  benchError ? h('div', { style: S.error }, `${t('error')}: ${benchError}`) : null,
                  bench && bench.ok
                    ? rows([
                        [`${t('prefill')}`, `${tps(bench.prefill?.tokensPerSecond)} ${t('tokPerSec')} · ${bench.prefill?.promptTokens ?? '?'} ${t('promptTokens')} · ${t('ttft')} ${tps((bench.prefill?.ttftMs ?? 0) / 1000)}s`],
                        [`${t('decode')}`, `${tps(bench.decode?.tokensPerSecond)} ${t('tokPerSec')}`],
                      ])
                    : benchBusy
                      ? null
                      : h('div', { style: S.sub }, t('benchIdle'))
                )
              )
            : null
        )
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        // Dictionaries ride the Client locale service; both baseline locales.
        ctx.effect(() => ctx.locale.register('sparkDash', 'en', DICT.en));
        ctx.effect(() => ctx.locale.register('sparkDash', 'zh', DICT.zh));
        const t = ctx.locale.bind('sparkDash');

        ctx.slots.inject('sidebar.footer.action', () =>
          ctx.slots.register({ name: 'sidebar.footer.action', id: 'spark-dash-open', order: 30 }, (props) =>
            h(SparkButton, { ...props, t })
          )
        );
        ctx.slots.inject('shell.overlay', () =>
          ctx.slots.register({ name: 'shell.overlay', id: 'spark-dash-panel', order: 40 }, (props) =>
            h(SparkPanel, { ...props, t })
          )
        );
      },
    };
  },
});
