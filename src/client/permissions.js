/**
 * Who may see or do what (0.50.0: one menu = one permission).
 *
 * The viewer carries the menu ids the gateway granted (`menus`). A menu opens
 * everything inside it -- cards, actions and the ops behind them -- and nothing
 * outside it. Two things need no grant: 待办 is a global function every signed-in
 * account has, and the personal 账号 page.
 *
 * `PERMISSIONS` stays as the last-resort table for a machine with no session
 * (unpaired desktop), so the panel still renders something sensible.
 */

export const MENU_IDS = ['menu.overview', 'menu.aiagent', 'menu.models'];

export const PERMISSIONS = {
  'menu.overview': ['member', 'admin'],
  'menu.aiagent': ['member', 'admin'],
  'menu.models': ['admin'],
  'menu.users': ['admin'],
};

/**
 * `need` is a menu id (`menu.models`), a project menu (`project:12`), or one of
 * the global pseudo-needs (`tab.todos`, `menu.users`).
 */
export const permits = (viewer, need) => {
  if (!need) return true;
  if (need === 'tab.todos') return true;
  if (need === 'menu.users') return Boolean(viewer?.admin) && !viewer?.member;
  const menus = viewer?.menus;
  if (Array.isArray(menus)) {
    if (menus.includes('*') || menus.includes(need)) return true;
    // Project menus come from project membership, which the session carries too.
    if (need.startsWith('project:') && Array.isArray(viewer?.projects)) {
      return viewer.projects.map(Number).includes(Number(need.slice('project:'.length)));
    }
    return false;
  }
  return (PERMISSIONS[need] ?? []).some((role) => (viewer?.roles ?? []).includes(role));
};
