/**
 * The management page for dsh-spark-dash (client half).
 *
 * Source lives in this directory; `scripts/build-client.mjs` bundles it into
 * the single `client.js` the harness evaluates.
 */
import { setReact, BUNDLE, fill, h, listKey, optionalService } from './core.js';
import { DICT } from './i18n.js';
import { Card, ModelRows, DashboardPanel, Kpi, PANEL_CSS, ensurePanelCss, sectionEl, S, PanelBoundary } from './ui.js';
import {
  SparkButton,
  SparkPage,
  detectNewTodos,
  notifyNewTodos,
  detectIncomingTransfers,
  notifyIncomingTransfers,
  detectCreatorCompletedTodos,
  notifyCreatorCompletedTodos,
} from './panel.js';
import { ALL_TABS, TABS, projectBody } from './tabs/index.js';
import { UsersBody, filterUsersList } from './tabs/users.js';
import { buildProjectItemAiPrompt, buildTodoAiPrompt, handOffToAi } from './handoff.js';
import { usageSparkline } from './tabs/overview.js';
import { store } from './state.js';
import { actions } from './actions.js';
import { permits, MENU_IDS, PERMISSIONS as MENU_PERMISSIONS, MENUS as MENU_ENTRIES } from './permissions.js';
import { ConfirmGate, LEVELS as CONFIRM_LEVELS, confirmPayload, levelOf as confirmLevelOf, modelDisplayName, nameMatches, repoNameFromUrl } from './confirm.js';

window.__ModuleLoader__.load({
  id: 'dsh-spark-dash',
  factory(require) {
    const React = require('react');
    setReact(React);
    return {
      inject: ['slots', 'locale', 'uiWorkspace'],
      __internals: { Card, ModelRows, DashboardPanel, Kpi, PANEL_CSS, DICT, section: sectionEl, fill, styles: S, tabs: { TABS, ALL_TABS, projectBody }, store, usageSparkline, permits, permissions: { permits, MENU_IDS, PERMISSIONS: MENU_PERMISSIONS, MENUS: MENU_ENTRIES }, UsersBody, filterUsersList, buildTodoAiPrompt, buildProjectItemAiPrompt, handOffToAi, detectNewTodos, notifyNewTodos, detectIncomingTransfers, notifyIncomingTransfers, detectCreatorCompletedTodos, notifyCreatorCompletedTodos, ConfirmGate, listKey, actions, confirm: { LEVELS: CONFIRM_LEVELS, confirmPayload, levelOf: confirmLevelOf, modelDisplayName, nameMatches, repoNameFromUrl } },
      apply(ctx) {
        ensurePanelCss();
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
            h(PanelBoundary, { t }, h(SparkPage, { ...props, t, uiWorkspace: optionalService(ctx, 'uiWorkspace') }))
          )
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
