/**
 * AI Agent (0.50.0): the personal bill and the write-to-agents picker in one
 * menu. It replaces the old `agents` tab; the token card moved here from the
 * overview because both are "my account ↔ my agents" work.
 */
import { h } from '../core.js';
import { permits } from '../permissions.js';
import { CardGrid, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';
import { AgentPick } from './agents.js';
import { TokenCard } from './overview.js';

function AiAgentBody({ ctx }) {
  const { t, viewer } = ctx;
  const usage = useSlice('usage').data;
  const section = sectionEl;
  // The bill is personal; writing agents is what menu.aiagent actually grants.
  if (!permits(viewer, 'menu.aiagent')) {
    return h('div', null, section(t('tokensMine'), h(CardGrid, null, h(TokenCard, { t, usage }))));
  }
  return h(
    'div',
    null,
    section(t('tokensMine'), h(CardGrid, null, h(TokenCard, { t, usage }))),
    section(t('agentsPick'), h(AgentPick, { ctx }))
  );
}

export const AIAGENT = {
  id: 'aiagent',
  needs: 'menu.aiagent',
  label: (t) => t('tabAiAgent'),
  enter: (ctx) => {
    void ctx.actions.loadUsage();
    void ctx.actions.loadModels();
  },
  render: (ctx) => h(AiAgentBody, { ctx }),
};
