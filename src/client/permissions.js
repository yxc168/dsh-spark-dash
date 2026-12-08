/**
 * Who may see or do what. Admin implies member: everything a colleague can
 * see, the owner can see too. Account groups will add more roles here; the
 * call sites ask `permits()` and never the raw mode.
 */

export const PERMISSIONS = {
  'tab.overview': ['member', 'admin'],
  'tab.todos': ['member', 'admin'],
  'tab.projects': ['member', 'admin'],
  'tab.users': ['admin'],
  'tab.models': ['admin'],
  'tab.services': ['admin'],
  'tab.agents': ['member', 'admin'],
  'tab.bench': ['admin'],
  'card.sites': ['member', 'admin'],
  'action.agents.write': ['member', 'admin'],
  'action.site.open': ['member', 'admin'],
  'view.overview.metrics': ['admin'],
  'todos.view_all': ['admin'],
};

/**
 * A viewer carries either the gateway's capability list (`caps`, REQ-003) or a
 * role. The list wins when present: the owner can put an account in a group that
 * has a tab the role default would not give it, and the client must agree with
 * the gateway that decides.
 *
 * `PERMISSIONS` stays as the fallback — an unpaired machine, or a gateway that
 * predates groups, still has to render something sensible.
 */
export const permits = (viewer, need) => {
  const caps = viewer?.caps;
  if (Array.isArray(caps)) return caps.includes('*') || caps.includes(need);
  return (PERMISSIONS[need] ?? []).some((role) => (viewer?.roles ?? []).includes(role));
};
/** Interpolation for the stale-module notice, replacing i18next's `{{x}}`. */
