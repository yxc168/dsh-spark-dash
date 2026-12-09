import { api } from '../core.js';
import { store } from '../state.js';
import { hostChoice, message, post, query, resolvedHost, t as translate } from './shared.js';
import { actions } from '../actions.js';

export const projectsActions = {
  /** Organizations & projects management (REQ-017). */
  async loadAdminProjects() {
    try {
      const res = await post('/spark-dash/api/admin', { op: 'projects', args: { action: 'list' } });
      if (res?.ok) {
        const orgs = res.orgs ?? [];
        const currentForm = store.get('projects').form;
        store.set('projects', {
          orgs,
          rows: res.projects ?? [],
          form: { ...currentForm, org_id: currentForm.org_id || (orgs[0] ? String(orgs[0].id) : '') },
        });
      } else {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      }
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  setOrgForm(patch) {
    store.set('projects', { orgForm: { ...store.get('projects').orgForm, ...patch } });
  },

  async saveOrg() {
    const { orgForm } = store.get('projects');
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'projects',
        args: { action: 'org-save', ...(orgForm.id ? { id: Number(orgForm.id) } : null), name: orgForm.name },
      });
      if (!res?.ok) store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [], orgForm: { id: '', name: '' }, note: null });
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async deleteOrg(id) {
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', { op: 'projects', args: { action: 'org-delete', id } });
      if (!res?.ok) store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [], note: null });
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  setProjectForm(patch) {
    store.set('projects', { form: { ...store.get('projects').form, ...patch } });
  },

  editProject(project) {
    store.set('projects', {
      form: {
        id: String(project.id),
        org_id: String(project.org_id ?? ''),
        name: project.name ?? '',
        aliases: project.aliases ?? '',
        description: project.description ?? '',
        url: project.url ?? '',
        status: project.status ?? 'active',
      },
      note: null,
    });
  },

  async saveProject() {
    const { form, orgs } = store.get('projects');
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/admin', {
        op: 'projects',
        args: {
          action: 'project-save',
          ...(form.id ? { id: Number(form.id) } : null),
          org_id: form.org_id ? Number(form.org_id) : (orgs[0]?.id ?? undefined),
          name: form.name,
          aliases: form.aliases,
          description: form.description,
          url: form.url ?? '',
          status: form.status || 'active',
        },
      });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      } else {
        store.set('projects', {
          orgs: res.orgs ?? [],
          rows: res.projects ?? [],
          form: { id: '', org_id: orgs[0] ? String(orgs[0].id) : '', name: '', aliases: '', description: '', url: '', status: 'active' },
          note: null,
        });
        void actions.loadProjects();
      }
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  /** REQ-023: Project inbox (requirements, bugs & linked todos) + multi-file upload. */
  async loadProjectInbox(projectId) {
    const pid = projectId != null ? Number(projectId) : store.get('projects').selectedId;
    if (!pid) return;
    store.set('projects', { selectedId: pid, inboxBusy: true, note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', { action: 'inbox', project_id: pid, ready_only: false });
      if (res?.ok) {
        store.set('projects', {
          selectedId: pid,
          inboxItems: res.items ?? [],
          linkedTodos: res.linkedTodos ?? [],
          inboxBusy: false,
        });
      } else {
        store.set('projects', { inboxBusy: false, note: { tone: 'bad', text: res?.error ?? 'failed' } });
      }
    } catch (e) {
      store.set('projects', { inboxBusy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  /** REQ-034: project feedback becomes a todo on the owner's board (auto-linked). */
  async submitProjectItem({ project_id, kind, title, content, files = [] }) {
    store.set('projects', { submitting: true, note: null });
    const label = kind === 'bug' ? '[Bug] ' : '[需求] ';
    const bodyText = String(content ?? '').trim();
    const me = store.get('todos')?.summary?.username || store.get('auth')?.session?.session?.username || '';
    const heading = `${label}${String(title ?? '').trim()}`.slice(0, 120);
    try {
      const res = await post('/spark-dash/api/todos', {
        action: 'create',
        title: heading,
        description: [bodyText, me ? `提交人：${me}` : ''].filter(Boolean).join('\n\n').slice(0, 2000),
        project_id: Number(project_id),
        feedback: true,
        priority: kind === 'bug' ? 'high' : 'normal',
      });
      if (!res?.ok || !res.todo?.id) {
        store.set('projects', { submitting: false, note: { tone: 'bad', text: res?.error ?? '提交失败' } });
        return false;
      }
      const todoId = res.todo.id;
      for (const file of Array.from(files ?? [])) {
        if (!file || file.size > 20 * 1024 * 1024) continue;
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const raw = String(reader.result ?? '');
            const idx = raw.indexOf(',');
            resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
          };
          reader.onerror = () => reject(new Error('读取文件失败'));
          reader.readAsDataURL(file);
        });
        await post('/spark-dash/api/todos/attachments', {
          action: 'upload',
          todo_id: todoId,
          filename: file.name || 'attachment.bin',
          mime: file.type || '',
          content_base64: base64,
        });
      }
      store.set('projects', { submitting: false });
      void actions.loadProjects();
      void actions.loadTodoSummary();
      await actions.loadProjectInbox(Number(project_id));
      return true;
    } catch (e) {
      store.set('projects', { submitting: false, note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async updateProjectItem(id, patch) {
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', { action: 'update', id, ...patch });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? '更新失败' } });
        return false;
      }
      void actions.loadProjects();
      void actions.loadTodoSummary();
      const pid = store.get('projects').selectedId;
      if (pid) await actions.loadProjectInbox(pid);
      return true;
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
      return false;
    }
  },

  async deleteProjectItem(id) {
    store.set('projects', { note: null });
    try {
      const res = await post('/spark-dash/api/projects/items', { action: 'delete', id });
      if (!res?.ok) {
        store.set('projects', { note: { tone: 'bad', text: res?.error ?? '删除失败' } });
        return;
      }
      void actions.loadProjects();
      void actions.loadTodoSummary();
      const pid = store.get('projects').selectedId;
      if (pid) await actions.loadProjectInbox(pid);
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  async toggleProjectStatus(project, confirm = {}) {
    store.set('projects', { note: null });
    try {
      const action = project.status === 'archived' ? 'project-activate' : 'project-archive';
      // 0.53.0: archive is L1; the gate hands us { confirm: true }.
      const res = await post('/spark-dash/api/admin', { op: 'projects', args: { action, id: project.id, ...confirm } });
      if (!res?.ok) store.set('projects', { note: { tone: 'bad', text: res?.error ?? 'failed' } });
      else {
        store.set('projects', { orgs: res.orgs ?? [], rows: res.projects ?? [], note: null });
        void actions.loadProjects();
      }
    } catch (e) {
      store.set('projects', { note: { tone: 'bad', text: message(e) } });
    }
  },

  setSiteForm(patch) {
    store.set('sites', { form: { ...store.get('sites').form, ...patch } });
  },

  /** Fill the form from an existing card: saving then updates that key. */
  editSite(site) {
    store.set('sites', { form: { key: site.key, name: site.name, url: site.url }, note: null });
  },

  /** The company sites live on the gateway, so every machine shows the same cards. */
  async loadSites() {
    try {
      const res = await api('/spark-dash/api/sites');
      if (res?.ok) store.set('sites', { rows: res.sites ?? [], error: null });
      else store.set('sites', { error: res?.error ?? 'cannot read the site list' });
    } catch (e) {
      store.set('sites', { error: message(e) });
    }
  },

  async saveSite() {
    const form = store.get('sites').form;
    store.set('sites', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/sites', { action: 'save', key: form.key, name: form.name, url: form.url });
      if (!res.ok) store.set('sites', { busy: false, note: { tone: 'bad', text: res.error ?? 'failed' } });
      else store.set('sites', { busy: false, rows: res.sites ?? [], form: { key: '', name: '', url: '' }, note: null });
    } catch (e) {
      store.set('sites', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },

  async deleteSite(key) {
    store.set('sites', { busy: true, note: null });
    try {
      const res = await post('/spark-dash/api/sites', { action: 'delete', key });
      if (!res.ok) store.set('sites', { busy: false, note: { tone: 'bad', text: res.error ?? 'failed' } });
      else store.set('sites', { busy: false, rows: res.sites ?? [], note: null });
    } catch (e) {
      store.set('sites', { busy: false, note: { tone: 'bad', text: message(e) } });
    }
  },
};
