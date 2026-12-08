/**
 * The tab registry. One line per tab, and the rail is derived from it — a tab
 * cannot exist without declaring what it needs, and the permission table answers
 * that question in one place.
 */
import { ACCOUNT } from './account.js';
import { AGENTS } from './agents.js';
import { BENCH } from './bench.js';
import { MODELS } from './models.js';
import { OVERVIEW } from './overview.js';
import { PROJECTS } from './projects.js';
import { SERVICES } from './services.js';
import { TODOS } from './todos.js';

/**
 * The rail, in order. `accounts` is reached from the account chip instead.
 * Sites are unified into `PROJECTS` (REQ-023), so there is no separate site tab.
 */
export const TABS = [OVERVIEW, TODOS, PROJECTS, MODELS, SERVICES, AGENTS, BENCH];

/** Every addressable tab, including the one that has no rail entry. */
export const ALL_TABS = Object.fromEntries([...TABS, ACCOUNT].map((entry) => [entry.id, entry]));
