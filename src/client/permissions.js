/**
 * Who may see or do what (0.50.0: one menu = one permission).
 *
 * The menu vocabulary comes from `shared/menus.json` -- the same file the gateway
 * reads -- and is inlined into the bundle at build time. Adding a menu means
 * editing that one file; no list is re-typed here.
 *
 * A viewer carries the menu ids the gateway granted (`menus`). A menu opens
 * everything inside it -- cards, actions and the ops behind it -- and nothing
 * outside it. 待办 needs no grant (it is a global function) and the personal
 * 账号 page needs none either.
 *
 * FAIL CLOSED: if the viewer has no menu list and is not an unpaired machine, the
 * answer is "no". The old build fell back to the role table whenever the list was
 * missing, which meant a session whose menus went missing quietly got the whole
 * panel back. The single exception is an unpaired desktop (`roleFallback`), where
 * no gateway exists and something still has to render.
 */
import MENU_MODEL from '../../shared/menus.json';

const PROJECT_PREFIX = MENU_MODEL.projectMenuPrefix || 'project:';

export const MENUS = MENU_MODEL.menus;
export const MENU_IDS = MENUS.map((entry) => entry.id);

/** Offline fallback only: the roles a menu maps to when no gateway answered. */
export const PERMISSIONS = {
  ...Object.fromEntries(MENUS.map((entry) => [entry.id, entry.roles ?? []])),
  'menu.users': ['admin'],
};

/** The menu's own label key (i18n), so a label is never re-typed next to its id. */
export const menuLabelKey = (menu) => MENUS.find((entry) => entry.id === menu)?.labelKey ?? null;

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
    if (need.startsWith(PROJECT_PREFIX) && Array.isArray(viewer?.projects)) {
      return viewer.projects.map(Number).includes(Number(need.slice(PROJECT_PREFIX.length)));
    }
    return false;
  }
  if (!viewer?.roleFallback) return false;
  return (PERMISSIONS[need] ?? []).some((role) => (viewer?.roles ?? []).includes(role));
};
