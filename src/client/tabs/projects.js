/**
 * Projects Tab (REQ-023): unified project & site cards, direct requirement/bug
 * submission with multi-attachments, per-project review inbox (requirements,
 * bugs, and project-linked todos split into ready vs awaiting-feedback), and
 * admin org/project maintenance.
 */
import { h, useEffect, useState } from '../core.js';
import { C, Card, CardGrid, Field, S, sectionEl } from '../ui.js';
import { CommentsThread, FeishuWebhookCard } from '../commentsUi.js';
import { ConfirmGate } from '../confirm.js';
import { buildProjectItemAiPrompt, handOffToAi } from '../handoff.js';
import { useSlice } from '../state.js';

const formatSize = (bytes) => {
  const n = Number(bytes ?? 0);
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
};

const itemStatusTone = (st) => (st === 'done' ? C.okc : st === 'accepted' ? C.brand : st === 'rejected' ? C.bad : C.warn);
const itemStatusLabel = (st, t) =>
  st === 'done'
    ? t('projectItemStatusDone')
    : st === 'accepted'
      ? t('projectItemStatusAccepted')
      : st === 'rejected'
        ? t('projectItemStatusRejected')
        : t('projectItemStatusPending');

function visibleProjectsForViewer(projectsState, todosState, viewer) {
  const list = (projectsState.visible ?? []).length > 0 ? projectsState.visible : (todosState.projects ?? []);
  if (!viewer?.member) return list;
  const me = todosState.summary?.username;
  if (!me) return list;
  return list.filter((p) => (p.members ?? []).some((m) => m.username === me));
}

function ProjectComposer({ project, kind, t, submitting, onClose, actions }) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [files, setFiles] = useState([]);
  const canSubmit = Boolean(String(title).trim() || String(content).trim()) && !submitting;

  return h(
    Card,
    {
      title: `${project.name} · ${kind === 'bug' ? t('projectSubmitBug') : t('projectSubmitReq')}`,
      style: { marginBottom: 14, borderColor: kind === 'bug' ? C.bad : C.brand },
      children: [
        h('input', {
          type: 'text',
          className: 'sd-input',
          placeholder: t('projectItemTitle'),
          value: title,
          onChange: (event) => setTitle(event.target.value),
          style: { ...S.input, marginBottom: 6, fontWeight: 600 },
        }),
        h('textarea', {
          rows: 4,
          className: 'sd-input',
          placeholder: t('projectItemContent'),
          value: content,
          onChange: (event) => setContent(event.target.value),
          style: { ...S.input, resize: 'vertical', lineHeight: 1.5, marginBottom: 6 },
        }),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h(
            'label',
            { className: 'sd-btn', style: { ...S.btn, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 } },
            `📎 ${t('todoUploadAttachment')}`,
            h('input', {
              type: 'file',
              multiple: true,
              style: { display: 'none' },
              onChange: (event) => {
                const picked = Array.from(event.target.files ?? []);
                event.target.value = '';
                if (picked.length > 0) setFiles((prev) => [...prev, ...picked].slice(0, 10));
              },
            })
          ),
          files.length > 0
            ? h('span', { style: { fontSize: 11.5, color: C.dim } }, files.map((f) => `${f.name} (${formatSize(f.size)})`).join('、'))
            : h('span', { style: { fontSize: 11.5, color: C.tertiary } }, `${t('todoAttachments')} (0/10 · ≤20MB)`)
        ),
      ],
      footer: [
        h(
          'button',
          {
            key: 'go',
            type: 'button',
            className: 'sd-btn sd-btn-primary',
            style: S.primary,
            disabled: !canSubmit,
            onClick: async () => {
              const ok = await actions.submitProjectItem({ project_id: project.id, kind, title, content, files });
              if (ok) onClose();
            },
          },
          submitting ? t('todoUploading') : t('projectItemSubmit')
        ),
        h(
          'button',
          {
            key: 'cancel',
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            onClick: onClose,
          },
          t('cancel')
        ),
      ],
    }
  );
}

function ProjectInboxDetail({ project, projectsState, t, actions, uiWorkspace, closePanel }) {
  const [noteFor, setNoteFor] = useState({});
  const [aiToastFor, setAiToastFor] = useState({});
  const items = projectsState.inboxItems ?? [];
  const linkedTodos = projectsState.linkedTodos ?? [];

  return h(
    Card,
    {
      title: `${project.name} · ${t('projectInboxTitle')}`,
      style: { marginTop: 14 },
      children: projectsState.inboxBusy
        ? h('div', { style: S.dim }, t('loading'))
        : items.length === 0 && linkedTodos.length === 0
          ? h('div', { style: S.dim }, t('projectInboxEmpty'))
          : [
              ...items.map((item) =>
                h(
                  'div',
                  {
                    key: `item-${item.id}`,
                    style: {
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${C.line}`,
                      background: C.layer2,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    },
                  },
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' } },
                    h(
                      'div',
                      { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                      h('span', { style: S.pill(item.kind === 'bug' ? C.bad : C.brand) }, item.kind === 'bug' ? t('projectItemKindBug') : t('projectItemKindReq')),
                      h('span', { style: { fontSize: 13, fontWeight: 600, color: C.text } }, item.title),
                      h('span', { style: S.pill(itemStatusTone(item.status)) }, itemStatusLabel(item.status, t)),
                      item.synced_ref ? h('span', { style: S.pill(C.dim) }, `${t('todoSyncedBadge')} ${item.synced_ref}`) : null
                    ),
                    h(
                      'div',
                      { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                      h('span', { style: { fontSize: 11.5, color: C.tertiary } }, `${t('todoCreator')}: ${item.creator}`),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'sd-btn',
                          style: { ...S.btn, padding: '2px 8px', fontSize: 11 },
                          onClick: async () => {
                            const res = await handOffToAi({ prompt: buildProjectItemAiPrompt(item, project), uiWorkspace, closePanel });
                            if (res?.mode === 'clipboard') setAiToastFor({ ...aiToastFor, [item.id]: t('sendToAiCopied') });
                          },
                        },
                        t('sendToAi')
                      )
                    )
                  ),
                  item.content
                    ? h('div', { style: { fontSize: 12, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, item.content)
                    : null,
                  (item.attachments ?? []).length > 0
                    ? h(
                        'div',
                        { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                        item.attachments.map((att) =>
                          h(
                            'a',
                            {
                              key: att.id,
                              href: `/spark-dash/api/projects/attachments/download?id=${encodeURIComponent(att.id)}`,
                              download: att.filename,
                              style: { fontSize: 11.5, color: C.brand, textDecoration: 'none' },
                            },
                            `📎 ${att.filename} (${formatSize(att.size)})`
                          )
                        )
                      )
                    : null,
                  item.resolution_note
                    ? h('div', { style: { fontSize: 12, color: C.okc } }, `${t('projectItemResolution')}：${item.resolution_note}`)
                    : null,
                  aiToastFor[item.id]
                    ? h('div', { style: { fontSize: 11.5, color: C.okc } }, aiToastFor[item.id])
                    : null,
                  h(CommentsThread, {
                    targetType: 'project_item',
                    targetId: item.id,
                    comments: item.comments ?? [],
                    t,
                    actions,
                  }),
                  item.canManage
                    ? h(
                        'div',
                        { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 2 } },
                        h('input', {
                          type: 'text',
                          className: 'sd-input',
                          placeholder: t('projectItemResolution'),
                          value: noteFor[item.id] ?? item.resolution_note ?? '',
                          onChange: (event) => setNoteFor({ ...noteFor, [item.id]: event.target.value }),
                          style: { ...S.input, flex: '1 1 180px', fontSize: 11.5 },
                        }),
                        ...['accepted', 'done', 'rejected'].map((nextSt) =>
                          h(
                            'button',
                            {
                              key: nextSt,
                              type: 'button',
                              className: 'sd-btn',
                              style: { ...S.btn, padding: '3px 8px', fontSize: 11.5 },
                              onClick: () => void actions.updateProjectItem(item.id, { status: nextSt, resolution_note: noteFor[item.id] ?? item.resolution_note ?? '' }),
                            },
                            itemStatusLabel(nextSt, t)
                          )
                        )
                      )
                    : null
                )
              ),
              ...linkedTodos.map((td) =>
                h(
                  'div',
                  {
                    key: `todo-${td.id}`,
                    style: {
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${C.line}`,
                      background: C.layer2,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    },
                  },
                  h(
                    'div',
                    { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' } },
                    h(
                      'div',
                      { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                      h('span', { style: S.pill(C.dim) }, `${t('tabTodos')} #${td.id}`),
                      h('span', { style: { fontSize: 13, fontWeight: 600, color: C.text } }, td.title),
                      h('span', { style: S.pill(td.ready ? C.okc : C.warn) }, td.ready ? t('projectTodoStageReady') : t('projectTodoStageWaiting')),
                      td.synced_ref ? h('span', { style: S.pill(C.dim) }, `${t('todoSyncedBadge')} ${td.synced_ref}`) : null
                    ),
                    h('span', { style: { fontSize: 11.5, color: C.tertiary } }, `${td.assignee} · ${td.creator}`)
                  ),
                  td.reply_text
                    ? h('div', { style: { fontSize: 12, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, `${t('todoReplyLabel')}：${td.reply_text}`)
                    : null,
                  (td.attachments ?? []).length > 0
                    ? h(
                        'div',
                        { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                        td.attachments.map((att) =>
                          h(
                            'a',
                            {
                              key: att.id,
                              href: `/spark-dash/api/todos/attachments/download?id=${encodeURIComponent(att.id)}`,
                              download: att.filename,
                              style: { fontSize: 11.5, color: C.brand, textDecoration: 'none' },
                            },
                            `📎 ${att.filename} (${formatSize(att.size)})`
                          )
                        )
                      )
                    : null
                )
              ),
            ],
    }
  );
}

function AdminProjectsManage({ projectsState, t, actions }) {
  // 0.53.0: archiving a project (L1) asks here, not inside the action.
  const [archiveAsk, setArchiveAsk] = useState(null);
  const orgs = projectsState.orgs ?? [];
  const rows = projectsState.rows ?? [];
  const orgForm = projectsState.orgForm ?? { id: '', name: '' };
  const form = projectsState.form ?? { id: '', org_id: '', name: '', aliases: '', description: '', url: '', status: 'active' };

  return sectionEl(
    t('orgsAndProjects'),
    h(
      Card,
      {
        children: [
          archiveAsk
            ? h(ConfirmGate, {
                t,
                kind: 'projectArchive',
                detail: `「${archiveAsk.name}」归档后项目会被移出成员项目菜单，关联待办与需求仍在。`,
                resourceName: archiveAsk.name,
                onConfirm: (payload) => {
                  const target = archiveAsk;
                  setArchiveAsk(null);
                  void actions.toggleProjectStatus(target, payload);
                },
                onCancel: () => setArchiveAsk(null),
              })
            : null,
          h(
            'div',
            { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 10 } },
            h(Field, { label: t('orgName'), value: orgForm.name, onChange: (v) => actions.setOrgForm({ name: v }) }),
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: !String(orgForm.name ?? '').trim(),
                onClick: () => void actions.saveOrg(),
              },
              orgForm.id ? t('save') : t('addOrg')
            )
          ),
          h(
            'div',
            { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' } },
            h(
              'label',
              { style: { ...S.field, minWidth: 130, marginBottom: 8 } },
              h('span', { style: S.label }, t('orgName')),
              h(
                'select',
                {
                  className: 'sd-input',
                  style: S.input,
                  value: form.org_id || (orgs[0] ? String(orgs[0].id) : ''),
                  onChange: (event) => actions.setProjectForm({ org_id: event.target.value }),
                },
                orgs.map((o) => h('option', { key: o.id, value: String(o.id) }, o.name))
              )
            ),
            h(Field, { label: t('projectName'), value: form.name, onChange: (v) => actions.setProjectForm({ name: v }) }),
            h(Field, { label: t('projectUrl'), value: form.url ?? '', onChange: (v) => actions.setProjectForm({ url: v }) }),
            h(Field, { label: t('projectAliases'), value: form.aliases ?? '', onChange: (v) => actions.setProjectForm({ aliases: v }) }),
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn sd-btn-primary',
                style: S.primary,
                disabled: !String(form.name ?? '').trim(),
                onClick: () => void actions.saveProject(),
              },
              form.id ? t('save') : t('addProject')
            ),
            form.id
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'sd-btn',
                    style: S.btn,
                    onClick: () => actions.setProjectForm({ id: '', name: '', aliases: '', description: '', url: '', status: 'active' }),
                  },
                  t('cancel')
                )
              : null
          ),
          rows.length > 0
            ? h(
                'div',
                { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 } },
                rows.map((p) =>
                  h(
                    'div',
                    {
                      key: p.id,
                      style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', padding: '6px 8px', borderRadius: 6, background: C.layer2 },
                    },
                    h(
                      'div',
                      { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', fontSize: 12.5 } },
                      h('span', { style: { fontWeight: 600 } }, p.name),
                      h('span', { style: S.pill(C.dim) }, p.org_name),
                      p.url ? h('span', { style: S.mono }, p.url) : null,
                      p.status === 'archived' ? h('span', { style: S.pill(C.warn) }, t('archived')) : null
                    ),
                    h(
                      'div',
                      { style: { display: 'flex', gap: 6 } },
                      h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => actions.editProject(p) }, t('todoEdit')),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'sd-btn',
                          style: p.status === 'archived' ? S.btn : S.danger,
                          onClick: () =>
                            p.status === 'archived'
                              ? void actions.toggleProjectStatus(p)
                              : setArchiveAsk(archiveAsk?.id === p.id ? null : p),
                        },
                        p.status === 'archived' ? t('activate') : t('archive')
                      )
                    )
                  )
                )
              )
            : null,
        ],
      }
    )
  );
}

function ProjectsBody({ ctx, projectId = null }) {
  const { t, viewer, actions } = ctx;
  const projectsState = useSlice('projects');
  const todosState = useSlice('todos');
  const notifyState = useSlice('notify');
  const [composer, setComposer] = useState(null); // { project, kind }

  const all = visibleProjectsForViewer(projectsState, todosState, viewer).filter((p) => p.status !== 'archived');
  // A project menu renders exactly one project; the old list view is admin-only
  // governance now (it stays inside the admin management card below).
  const list = projectId == null ? all : all.filter((p) => Number(p.id) === Number(projectId));
  const selected = projectId != null
    ? list[0] ?? null
    : list.find((p) => p.id === projectsState.selectedId) ?? null;
  const isAdmin = !viewer.member && Boolean(viewer.admin);

  // Opening a project menu should show its review queue without another click.
  useEffect(() => {
    if (projectId != null) void actions.loadProjectInbox(Number(projectId));
  }, [projectId]);

  return h(
    'div',
    null,
    projectsState.note
      ? h('div', { style: { marginBottom: 8, fontSize: 12, color: projectsState.note.tone === 'ok' ? C.okc : C.bad } }, projectsState.note.text)
      : null,
    composer
      ? h(ProjectComposer, {
          project: composer.project,
          kind: composer.kind,
          t,
          submitting: Boolean(projectsState.submitting),
          onClose: () => setComposer(null),
          actions,
        })
      : null,
    sectionEl(
      t('projectsTitle'),
      list.length === 0
        ? h('div', { style: S.dim }, t('projectsEmpty'))
        : h(
            CardGrid,
            null,
            list.map((proj) =>
              h(Card, {
                key: proj.id,
                title: proj.name,
                badge: h('span', { style: S.pill(C.dim) }, proj.org_name),
                description: proj.description || proj.url || '—',
                children: h(
                  'div',
                  { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 } },
                  h('span', { style: S.pill((proj.pendingRequirements ?? 0) > 0 ? C.brand : C.dim) }, `${t('projectPendingReqs')} ${proj.pendingRequirements ?? 0}`),
                  h('span', { style: S.pill((proj.pendingBugs ?? 0) > 0 ? C.bad : C.dim) }, `${t('projectPendingBugs')} ${proj.pendingBugs ?? 0}`),
                  h('span', { style: S.pill(C.dim) }, `${t('projectLinkedTodos')} ${proj.linkedTodoCount ?? 0}`)
                ),
                footer: [
                  proj.url
                    ? h(
                        'a',
                        {
                          key: 'open',
                          href: proj.url,
                          target: '_blank',
                          rel: 'noopener noreferrer',
                          className: 'sd-btn',
                          style: { ...S.btn, textDecoration: 'none' },
                        },
                        t('projectOpenSite')
                      )
                    : null,
                  h(
                    'button',
                    {
                      key: 'req',
                      type: 'button',
                      className: 'sd-btn',
                      style: S.btn,
                      onClick: () => setComposer({ project: proj, kind: 'requirement' }),
                    },
                    t('projectSubmitReq')
                  ),
                  h(
                    'button',
                    {
                      key: 'bug',
                      type: 'button',
                      className: 'sd-btn',
                      style: S.btn,
                      onClick: () => setComposer({ project: proj, kind: 'bug' }),
                    },
                    t('projectSubmitBug')
                  ),
                  h(
                    'button',
                    {
                      key: 'inbox',
                      type: 'button',
                      className: selected?.id === proj.id ? 'sd-btn sd-btn-primary' : 'sd-btn',
                      style: selected?.id === proj.id ? S.primary : S.btn,
                      onClick: () => void actions.loadProjectInbox(proj.id),
                    },
                    t('projectViewInbox')
                  ),
                ],
              })
            )
          )
    ),
    selected ? h(ProjectInboxDetail, { project: selected, projectsState, t, actions, uiWorkspace: ctx.uiWorkspace, closePanel: ctx.closePanel }) : null,
    isAdmin && selected
      ? h('div', { style: { marginTop: 12 } }, h(FeishuWebhookCard, {
          title: `${t('feishuProjectOverride')} — ${selected.name}`,
          hint: t('feishuNotifyHint'),
          entry: (notifyState?.data?.projects ?? {})[String(selected.id)],
          projectId: selected.id,
          projectName: selected.name,
          notifyState,
          t,
          actions,
        }))
      : null,
    isAdmin ? h(AdminProjectsManage, { projectsState, t, actions }) : null
  );
}

/** The body behind a per-project rail entry (`project:<id>`). */
export function projectBody(ctx, projectId) {
  return h(ProjectsBody, { ctx, projectId });
}

export const PROJECTS = {
  id: 'projects',
  needs: 'tab.projects',
  label: (t) => t('tabProjects'),
  enter: (ctx) => {
    void ctx.actions.loadProjects();
    if (!ctx.viewer.member && ctx.viewer.admin) {
      void ctx.actions.loadAdminProjects();
      void ctx.actions.loadNotifyConfig();
    }
  },
  render: (ctx) => h(ProjectsBody, { ctx }),
};
