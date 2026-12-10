/**
 * Spark overview (0.50.0): the machine, the live dashboard, the engines, the
 * endpoint, what the local agents point at, and the 128K benchmark section.
 * The personal token card moved to the AI Agent menu.
 *
 * A member's home is three things — their own bill, the Write-to-agents picker,
 * and the company sites (REQ-004: three pages became two). The machine details
 * are the owner's business, and a member's token could not read them anyway.
 */
import { bigNumber, h, useEffect, useState } from '../core.js';
import { C, Card, CardGrid, DashboardPanel, S, kvRows, sectionEl } from '../ui.js';
import { permits } from '../permissions.js';
import { useSlice } from '../state.js';
import { BENCH } from './bench.js';
import { buildHealthCheckAiPrompt } from '../handoff.js';

const dayTotal = (row) => Number(row?.prompt ?? 0) + Number(row?.completion ?? 0);

/**
 * The token card's 7-day trend (REQ-009). One point per day, and the number is a
 * hover title on the point itself: a legend would be a second place to read the
 * same seven values.
 */
export function usageSparkline(days, t) {
  const points = (days ?? []).map((row) => ({ ...row, total: dayTotal(row) }));
  if (points.length < 2) return null;
  const width = 240;
  const height = 40;
  const pad = 4;
  const max = Math.max(1, ...points.map((point) => point.total));
  const step = (width - pad * 2) / (points.length - 1);
  const xy = points.map((point, index) => [pad + index * step, height - pad - (point.total / max) * (height - pad * 2)]);
  return h(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, width: '100%', height, role: 'img', 'aria-label': t('trendTitle'), style: { display: 'block' } },
    h('polyline', {
      points: xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      fill: 'none',
      stroke: C.brand,
      strokeWidth: 2,
      strokeLinejoin: 'round',
    }),
    xy.map(([x, y], index) =>
      h(
        'circle',
        { key: points[index].day, cx: x, cy: y, r: 3, fill: C.brand },
        h('title', null, `${points[index].day} · ${bigNumber(points[index].total)} tokens · ${points[index].requests ?? 0} ${t('requests')}`)
      )
    )
  );
}

/** The token card: click it and the last seven days open inside the card. */
export function TokenCard({ t, usage }) {
  const [open, setOpen] = useState(false);
  const days = usage?.account?.days ?? [];
  const expandable = days.length >= 2;
  const reqCount = usage?.account?.usage?.requests;
  return h(Card, {
    label: t('tokensMine'),
    badge:
      reqCount != null
        ? h('span', { className: 'sd-num', style: S.pill(C.dim) }, `${reqCount} ${t('requests')}`)
        : null,
    value: usage ? bigNumber((usage.account?.usage?.prompt ?? 0) + (usage.account?.usage?.completion ?? 0)) : '—',
    unit: 'tokens',
    large: true,
    sub: usage?.account
      ? `prompt ${bigNumber(usage.account.usage.prompt)} · completion ${bigNumber(usage.account.usage.completion)}`
      : t('tokensNeedLogin'),
    ...(expandable ? { onClick: () => setOpen(!open) } : null),
    footer: expandable
      ? h('span', { style: { fontSize: 11, color: C.brand } }, open ? t('trendHide') : t('trendShow'))
      : null,
    children: open && expandable ? usageSparkline(days, t) : null,
  });
}

function OverviewBody({ ctx }) {
  const { t, viewer } = ctx;
  const status = useSlice('status').row;
  const dashboard = useSlice('dashboard');
  const usage = useSlice('usage').data;
  const ai = useSlice('ai');
  const logs = useSlice('logs');
  const section = sectionEl;
  const kv = kvRows;

  // 0.50.0: the token card lives on the AI Agent menu; the benchmark moved in
  // here as a section, so one menu carries the whole machine picture.
  const seeMetrics = permits(viewer, 'menu.overview');
  const bench = h('div', { style: { marginTop: 10 } }, BENCH.render(ctx));

  // Silent AI health check (REQ-041): read-only, runs on DeepSeek.
  useEffect(() => {
    const job = ai.job;
    if (!job || job.state !== 'running') return undefined;
    const timer = window.setInterval(() => void ctx.actions.pollAiTask(job), 3000);
    return () => window.clearInterval(timer);
  }, [ai.job]);

  if (viewer.member) {
    return h(
      'div',
      null,
      seeMetrics ? section(t('metrics'), h(DashboardPanel, { data: dashboard.data, error: dashboard.error, t })) : null,
      bench
    );
  }

  const agents = (status?.agents ?? []).filter((row) => row.configured);
  const endpoint = status?.endpoint;

  return h(
    'div',
    null,
    section(
      t('aiHealth'),
      h(
        'div',
        null,
        h('div', { style: { ...S.dim, marginBottom: 8 } }, t('aiHealthHint')),
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn sd-btn-primary',
            style: S.primary,
            onClick: () => void ctx.actions.startAiTask(buildHealthCheckAiPrompt(), 'Spark 体检', 'health'),
          },
          t('aiHealthRun')
        ),
        ai.job
          ? h(
              'div',
              { style: { marginTop: 6, fontSize: 11.5, color: ai.job.state === 'failed' || ai.job.state === 'interrupted' ? C.bad : C.dim } },
              `后台任务：${ai.job.task ?? 'health'} · ${ai.job.state}${ai.job.error ? ` · ${ai.job.error}` : ''} · 会话 ${ai.job.sessionId} · ${ai.job.state === 'interrupted' ? '已中断（宿主重启），重新部署' : '长时间无进展点「查看会话」'}`,
              h(
                'button',
                { type: 'button', className: 'sd-btn', style: { ...S.btn, marginLeft: 8, padding: '2px 8px', fontSize: 11 }, onClick: () => ctx.uiWorkspace?.openSession?.(ai.job.sessionId) },
                '查看会话'
              )
            )
          : null
      )
    ),
    section(
      t('logsTitle'),
      h(
        'div',
        null,
        h('div', { style: { ...S.dim, marginBottom: 8 } }, t('logsHint')),
        h(
          'button',
          { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void ctx.actions.loadLogs(200) },
          t('logsLoad')
        ),
        logs.lines.length > 0
          ? h(
              'pre',
              {
                style: {
                  maxHeight: 240,
                  overflow: 'auto',
                  fontSize: 10.5,
                  lineHeight: 1.5,
                  marginTop: 8,
                  padding: '8px 10px',
                  border: `1px solid ${C.line}`,
                  borderRadius: 8,
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                },
              },
              logs.lines.slice(-80).join('\n')
            )
          : null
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
    seeMetrics ? section(t('metrics'), h(DashboardPanel, { data: dashboard.data, error: dashboard.error, t })) : null,
    section(
      t('engines'),
      (status?.engines ?? []).length === 0
        ? h('div', { style: S.dim }, t('enginesEmpty'))
        : h(
            'table',
            { style: S.table },
            h(
              'tbody',
              null,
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
    ),
    bench
  );
}

export const OVERVIEW = {
  id: 'overview',
  needs: 'menu.overview',
  label: (t) => t('tabOverview'),
  /**
   * The dashboard is live data: re-read it whenever the tab is opened — but only
   * for a viewer whose group includes `view.overview.metrics` (REQ-003). The
   * gateway would refuse it, and a refused read every 2 s is noise in the audit.
   */
  enter: (ctx) => {
    if (permits(ctx.viewer, 'menu.overview')) ctx.actions.loadDashboard();
  },
  render: (ctx) => h(OverviewBody, { ctx }),
};
