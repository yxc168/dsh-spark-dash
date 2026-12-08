/**
 * The tab (menu) registry, 0.50.0: one menu is one permission.
 *
 * `needs` is a menu id (`menu.overview` / `menu.aiagent` / `menu.models`), a
 * project menu (`project:<id>`, materialised per session), `menu.users` for the
 * admin governance page, or `null` for a global function. 待办 is global and
 * always first: everyone has it, and its DATA is narrowed by the menus the
 * account holds (see gateway/domains.py).
 *
 * Modules that used to be tabs but are now sections -- agents, services, bench,
 * the project list -- keep their code as building blocks and are composed into
 * the menus above instead of getting a rail entry.
 */
import { ACCOUNT } from './account.js';
import { AIAGENT } from './aiagent.js';
import { MODELS } from './models.js';
import { OVERVIEW } from './overview.js';
import { TODOS } from './todos.js';
import { USERS } from './users.js';
import { projectBody } from './projects.js';

/** The rail, in order. Project menus are appended per session by the panel. */
export const TABS = [TODOS, OVERVIEW, AIAGENT, MODELS, USERS];

/** Every addressable static tab, including the one that has no rail entry. */
export const ALL_TABS = Object.fromEntries([...TABS, ACCOUNT].map((entry) => [entry.id, entry]));

export { projectBody };
