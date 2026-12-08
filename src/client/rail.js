/**
 * Rail helpers (0.50.0): resolve a menu id to its entry and decide whether the
 * viewer may open it. Module scope because effects run before the render body
 * has finished -- referencing a component-local helper there throws.
 */
import { ALL_TABS } from './tabs/index.js';
import { projectBody } from './tabs/projects.js';
import { permits } from './permissions.js';

export function tabEntryFor(id, t) {
  if (ALL_TABS[id]) return ALL_TABS[id];
  if (id?.startsWith('project:')) {
    const projectId = Number(id.slice('project:'.length));
    return {
      id,
      needs: id,
      label: () => `${t('tabProjects')} ${projectId}`,
      enter: (ctx) => void ctx.actions.loadProjects(),
      render: (ctx) => projectBody(ctx, projectId),
    };
  }
  return null;
}

/** A menu opens only when the viewer's menus (or a project grant) say so. */
export function canOpenTab(id, viewer, gwMode) {
  const entry = tabEntryFor(id, (key) => key);
  if (!entry) return false;
  if (gwMode === 'unpaired') return entry.id === 'overview';
  return permits(viewer, entry.needs);
}

/**
 * One rail entry per authorized project menu. The entry carries the project id,
 * so the body is a single project page rather than a list of all projects.
 */
export function projectMenusFor(viewer, rows, t) {
  return (viewer?.projects ?? []).map((pid) => {
    const id = Number(pid);
    const row = (rows ?? []).find((item) => Number(item.id) === id);
    return { id: `project:${id}`, projectId: id, needs: `project:${id}`, label: () => row?.name ?? `${t('tabProjects')} ${id}` };
  });
}
