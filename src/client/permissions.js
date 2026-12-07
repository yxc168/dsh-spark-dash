/**
 * Who may see or do what. Admin implies member: everything a colleague can
 * see, the owner can see too. Account groups will add more roles here; the
 * call sites ask `permits()` and never the raw mode.
 */

export const PERMISSIONS = {
  'tab.overview': ['member', 'admin'],
  'tab.models': ['admin'],
  'tab.services': ['admin'],
  'tab.agents': ['member', 'admin'],
  'tab.bench': ['admin'],
  'tab.sites': ['member', 'admin'],
  'action.agents.write': ['member', 'admin'],
  'action.site.open': ['member', 'admin'],
  'view.overview.metrics': ['admin'],
};

export const permits = (viewer, need) => (PERMISSIONS[need] ?? []).some((role) => (viewer?.roles ?? []).includes(role));
/** Interpolation for the stale-module notice, replacing i18next's `{{x}}`. */
