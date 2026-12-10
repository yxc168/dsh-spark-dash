/**
 * Unified client action aggregator (REQ-011).
 * Domain implementations live under `src/client/actions/`.
 */
export { setTranslator } from './actions/shared.js';
import { aiDeployActions } from './actions/aiDeploy.js';
import { authActions } from './actions/auth.js';
import { pluginActions } from './actions/plugin.js';
import { projectsActions } from './actions/projects.js';
import { sparkActions } from './actions/spark.js';
import { todoFlowActions } from './actions/todoFlow.js';
import { todosActions } from './actions/todos.js';
import { usersActions } from './actions/users.js';

export const actions = {
  ...sparkActions,
  ...aiDeployActions,
  ...pluginActions,
  ...authActions,
  ...usersActions,
  ...projectsActions,
  ...todosActions,
  ...todoFlowActions,
};
