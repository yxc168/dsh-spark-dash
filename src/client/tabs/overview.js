/**
 * Overview: this account's tokens, the machine, the live dashboard, and what the
 * local agents currently point at.
 *
 * A member's home is three things — their own bill, the Write-to-agents picker,
 * and the company sites (REQ-004: three pages became two). The machine details
 * are the owner's business, and a member's token could not read them anyway.
 */
import { bigNumber, h } from '../core.js';
import { C, CardGrid, DashboardPanel, Kpi, S, kvRows, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';
import { AgentPick } from './agents.js';
import { SitesSection } from './sites.js';

function OverviewBody({ ctx }) {
  const { t, viewer } = ctx;
  const status = useSlice('status').row;
  const dashboard = useSlice('dashboard');
  const usage = useSlice('usage').data;
  const section = sectionEl;
  const kv = kvRows;

  const mine = h(Kpi, {
    label: t('tokensMine'),
    value: usage ? bigNumber((usage.account?.usage?.prompt ?? 0) + (usage.account?.usage?.completion ?? 0)) : '—',
    unit: 'tokens',
    sub: usage?.account
      ? `prompt ${bigNumber(usage.account.usage.prompt)} · completion ${bigNumber(usage.account.usage.completion)} · ${usage.account.usage.requests ?? 0} ${t('requests')}`
      : t('tokensNeedLogin'),
  });

  if (viewer.member) {
    return h(
      'div',
      null,
      section(t('tokensMine'), h(CardGrid, null, mine)),
      section(t('agentsPick'), h(AgentPick, { ctx })),
      h(SitesSection, { ctx })
    );
  }

  const agents = (status?.agents ?? []).filter((row) => row.configured);
  const endpoint = status?.endpoint;

  return h(
    'div',
    null,
    section(t('tokensMine'), h(CardGrid, null, mine)),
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
    section(t('metrics'), h(DashboardPanel, { data: dashboard.data, error: dashboard.error, t })),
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
    h(SitesSection, { ctx })
  );
}

export const OVERVIEW = {
  id: 'overview',
  needs: 'tab.overview',
  label: (t) => t('tabOverview'),
  /** The dashboard is live data: re-read it whenever the tab is opened. */
  enter: (ctx) => ctx.actions.loadDashboard(),
  render: (ctx) => h(OverviewBody, { ctx }),
};
