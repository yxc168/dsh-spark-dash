/**
 * Agents: write the running endpoint into the local AI agents (DSH, ZCode,
 * MiMo Desktop, Hermes). One card per recipe, one button per card — and a
 * rollback for when the wrong endpoint was written.
 *
 * The pick (cards + result) is a component of its own because REQ-004 put the
 * same picker on a member's home page.
 */
import { h, kb } from '../core.js';
import { C, Card, CardGrid, S, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

export function AgentPick({ ctx }) {
  const { t, actions, viewer } = ctx;
  const agents = useSlice('agents');
  const models = useSlice('models').rows;
  const status = useSlice('status').row;
  // REQ-006: only the model that is running can be written into an agent, so a
  // stopped recipe is noise here. The owner switches recipes on the Models tab.
  const live = models.filter((model) => model.kind !== 'small' && model.running);
  const baseURL = status?.endpoint?.baseURL ?? agents.form.baseURL;

  const writeModel = (model) =>
    actions.writeAgents('write', {
      modelId: model.servedModelName ?? model.id,
      baseURL,
      context: model.contextLength ?? undefined,
    });

  return h(
    'div',
    null,
    h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, t('agentsPickHint')),
    live.length === 0
      ? h(
          'div',
          null,
          h('div', { style: S.dim }, t('noRunningModel')),
          h(
            'div',
            { style: { marginTop: 8 } },
            h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.loadModels() }, t('refresh'))
          )
        )
      : h(
          CardGrid,
          null,
          live.map((model) => {
            const name = model.servedModelName ?? model.id;
            const usable = Boolean(model.running) && Boolean(baseURL);
            const meta = [
              model.contextLength ? `${t('context')} ${kb(model.contextLength)}` : null,
              model.port ? `${t('portHint')} ${model.port}` : null,
            ].filter(Boolean).join(' · ');
            return h(Card, {
              key: model.id ?? name,
              title: name,
              badge: h(
                'span',
                { style: { ...S.pill(model.running ? C.okc : C.dim), display: 'inline-flex', alignItems: 'center', gap: 4 } },
                h('span', { style: S.dot(Boolean(model.running)) }),
                model.running ? t('runningNow') : t('notRunning')
              ),
              description: meta || (model.running ? t('runningNow') : t('notRunning')),
              accent: usable ? C.brand : null,
              footer: h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn sd-btn-primary',
                  style: S.primary,
                  disabled: !usable || agents.busy != null,
                  title: usable ? t('writeToAgent') : t('switchFirst'),
                  onClick: () => void writeModel(model),
                },
                agents.busy === 'write' ? t('writing') : t('writeToAgent')
              ),
            });
          })
        ),
    agents.result
      ? h(
          'div',
          {
            style: {
              marginTop: 10,
              fontSize: 12,
              color: (agents.result.results ?? []).some((row) => row.status === 'error') ? C.bad : C.okc,
            },
          },
          (agents.result.results ?? [])
            .map((row) => `${row.agent} ${row.status === 'error' ? '✗' : row.status === 'noop' ? '·' : '✓'}`)
            .join('   '),
          (agents.result.results ?? []).some((row) => row.status === 'error')
            ? h('span', { style: { ...S.dim, marginLeft: 8 } }, (agents.result.results ?? []).find((row) => row.status === 'error')?.error ?? '')
            : null
        )
      : null,
    viewer.member ? h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t('agentsAutoNote')) : null
  );
}

function AgentsBody({ ctx }) {
  const { t, actions } = ctx;
  const agents = useSlice('agents');
  return h(
    'div',
    null,
    sectionEl(t('agentsPick'), h(AgentPick, { ctx })),
    h(
      'div',
      { style: { display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' } },
      h(
        'button',
        { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.writeAgents('remove'), disabled: agents.busy != null },
        t('rollback')
      )
    )
  );
}

export const AGENTS = {
  id: 'agents',
  needs: 'tab.agents',
  label: (t) => t('tabAgents'),
  /** Capability badges cost a round trip, so they load with this tab. */
  enter: (ctx) => ctx.actions.loadCapabilities(),
  render: (ctx) => h(AgentsBody, { ctx }),
};
