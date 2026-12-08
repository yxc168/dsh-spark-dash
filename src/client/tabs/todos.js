/**
 * Team Todos (REQ-015): lightweight single-assignee task board.
 *
 * Scopes: "Assigned to me", "Created by me", and "Team all" (gated by
 * `todos.view_all`, and hidden when the owner previews the member view).
 */
import { h, useState } from '../core.js';
import { C, Card, Field, S } from '../ui.js';
import { permits } from '../permissions.js';
import { useSlice } from '../state.js';

const priorityTone = (priority) => (priority === 'high' ? C.bad : priority === 'low' ? C.tertiary : C.dim);
const priorityText = (priority, t) =>
  priority === 'high' ? t('todoPriorityHigh') : priority === 'low' ? t('todoPriorityLow') : t('todoPriorityNormal');

const statusTone = (status) => (status === 'done' ? C.okc : status === 'in_progress' ? C.brand : C.dim);
const statusText = (status, t) =>
  status === 'done' ? t('todoStatusDone') : status === 'in_progress' ? t('todoStatusInProgress') : t('todoStatusOpen');

const formatStamp = (sec) => {
  if (!sec) return '';
  try {
    return new Date(sec * 1000).toLocaleString();
  } catch {
    return '';
  }
};

function segStyle(active) {
  return {
    ...S.btn,
    padding: '4px 10px',
    fontSize: 12,
    ...(active ? { borderColor: C.brand, color: C.text, background: C.layer2, fontWeight: 600 } : null),
  };
}

function visibleProjects(todos, viewer) {
  const all = todos.projects ?? [];
  if (!viewer?.member) return all;
  const me = todos.summary?.username;
  if (!me) return all;
  // In admin member-preview mode, narrow projects to those where the user is
  // explicitly listed as a project member, mirroring a regular member's view.
  return all.filter((p) => (p.members ?? []).some((m) => m.username === me));
}

function memberOptions(todos, projectId = '') {
  if (projectId) {
    const proj = (todos.projects ?? []).find((p) => String(p.id) === String(projectId));
    if (proj && Array.isArray(proj.members)) {
      return proj.members.map((entry) => ({
        username: entry.username,
        label: entry.note ? `${entry.username}（${entry.note}）` : entry.username,
      }));
    }
  }
  const dir = Array.isArray(todos.directory) && todos.directory.length > 0
    ? todos.directory
    : (todos.members ?? []).map((name) => ({ username: name, note: '' }));
  return dir.map((entry) => ({
    username: entry.username,
    label: entry.note ? `${entry.username}（${entry.note}）` : entry.username,
  }));
}

function TodoDraftsPreview({ t, todos, projects, actions }) {
  const drafts = todos.drafts ?? [];
  if (drafts.length === 0) return null;
  const activeProjects = (projects ?? []).filter((p) => p.status !== 'archived');
  const allReady = drafts.every((d) => String(d.title ?? '').trim() && String(d.assignee ?? '').trim());

  return h(
    Card,
    {
      title: `${t('todoDraftsTitle')} (${drafts.length})`,
      style: { marginBottom: 12 },
      children: drafts.map((draft, idx) => {
        const members = memberOptions(todos, draft.project_id);
        const hasIssue = (draft.issues ?? []).length > 0 || Boolean(draft.error) || !String(draft.title ?? '').trim() || !String(draft.assignee ?? '').trim();
        return h(
          'div',
          {
            key: draft._key ?? idx,
            style: {
              padding: '8px 10px',
              borderRadius: 8,
              border: `1px solid ${hasIssue ? C.warn : C.line}`,
              background: C.layer2,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            },
          },
          h(
            'div',
            { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
            h('span', { className: 'sd-num', style: { fontSize: 11.5, fontWeight: 600, color: C.dim, flex: 'none' } }, `#${idx + 1}`),
            h('input', {
              type: 'text',
              className: 'sd-input',
              placeholder: t('todoTitle'),
              value: draft.title ?? '',
              onChange: (event) => actions.updateTodoDraft(idx, { title: event.target.value }),
              style: { ...S.input, flex: '1 1 220px', minWidth: 160, fontWeight: 600 },
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: Boolean(todos.publishingDrafts),
                onClick: () => actions.removeTodoDraft(idx),
              },
              t('todoDraftRemove')
            )
          ),
          h(
            'div',
            { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
            activeProjects.length > 0
              ? h(
                  'select',
                  {
                    className: 'sd-input',
                    'aria-label': t('todoProject'),
                    value: draft.project_id ?? '',
                    onChange: (event) => actions.updateTodoDraft(idx, { project_id: event.target.value }),
                    style: { ...S.input, width: 'auto', minWidth: 120 },
                  },
                  h('option', { value: '' }, t('todoProjectNone')),
                  activeProjects.map((p) => h('option', { key: p.id, value: String(p.id) }, p.name))
                )
              : null,
            h(
              'select',
              {
                className: 'sd-input',
                'aria-label': t('todoAssignee'),
                value: draft.assignee ?? '',
                onChange: (event) => actions.updateTodoDraft(idx, { assignee: event.target.value }),
                style: { ...S.input, width: 'auto', minWidth: 130, ...(!draft.assignee ? { borderColor: C.bad } : null) },
              },
              h('option', { value: '' }, t('todoDraftSelectAssignee')),
              members.map((m) => h('option', { key: m.username, value: m.username }, m.label))
            ),
            h(
              'select',
              {
                className: 'sd-input',
                'aria-label': t('todoPriority'),
                value: draft.priority ?? 'normal',
                onChange: (event) => actions.updateTodoDraft(idx, { priority: event.target.value }),
                style: { ...S.input, width: 'auto', minWidth: 90 },
              },
              h('option', { value: 'high' }, t('todoPriorityHigh')),
              h('option', { value: 'normal' }, t('todoPriorityNormal')),
              h('option', { value: 'low' }, t('todoPriorityLow'))
            ),
            h('input', {
              type: 'date',
              className: 'sd-input',
              'aria-label': t('todoDueDate'),
              value: draft.due_date ?? '',
              onChange: (event) => actions.updateTodoDraft(idx, { due_date: event.target.value }),
              style: { ...S.input, width: 'auto', minWidth: 135 },
            }),
            drafts.length > 1
              ? h(
                  'select',
                  {
                    className: 'sd-input',
                    'aria-label': t('todoDependsOn'),
                    value: Number.isInteger(draft.depends_on_index) ? String(draft.depends_on_index) : '',
                    onChange: (event) => {
                      const v = event.target.value;
                      actions.updateTodoDraft(idx, { depends_on_index: v === '' ? null : Number(v) });
                    },
                    style: { ...S.input, width: 'auto', minWidth: 130 },
                  },
                  h('option', { value: '' }, t('todoDraftDepNone')),
                  drafts.map((other, otherIdx) =>
                    otherIdx === idx
                      ? null
                      : h(
                          'option',
                          { key: other._key ?? otherIdx, value: String(otherIdx) },
                          `${t('todoDraftDepItem')}${otherIdx + 1}: ${(other.title || '').slice(0, 18)}`
                        )
                  )
                )
              : null
          ),
          h('input', {
            type: 'text',
            className: 'sd-input',
            placeholder: t('todoDescription'),
            value: draft.description ?? '',
            onChange: (event) => actions.updateTodoDraft(idx, { description: event.target.value }),
            style: { ...S.input, fontSize: 12 },
          }),
          (draft.issues ?? []).map((msg, i) => h('div', { key: i, style: { fontSize: 11.5, color: C.warn } }, `⚠ ${msg}`)),
          draft.error ? h('div', { style: S.err }, draft.error) : null
        );
      }),
      footer: [
        h(
          'button',
          {
            key: 'pub',
            type: 'button',
            className: 'sd-btn sd-btn-primary',
            style: S.primary,
            disabled: !allReady || Boolean(todos.publishingDrafts),
            onClick: () => void actions.publishTodoDrafts(),
          },
          todos.publishingDrafts ? t('todoDraftPublishing') : `${t('todoDraftPublish')} (${drafts.length})`
        ),
        h(
          'button',
          {
            key: 'clr',
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            disabled: Boolean(todos.publishingDrafts),
            onClick: () => actions.clearTodoDrafts(),
          },
          t('todoDraftClear')
        ),
      ],
    }
  );
}

function TodoNlBar({ t, todos, actions }) {
  const canParse = Boolean(String(todos.nlText ?? '').trim()) && !todos.nlBusy;
  return h(
    Card,
    {
      style: { marginBottom: 12 },
      children: [
        h(
          'div',
          { style: { display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' } },
          h('textarea', {
            rows: 2,
            className: 'sd-input',
            placeholder: t('todoNlPlaceholder'),
            value: todos.nlText ?? '',
            onChange: (event) => actions.setTodoNlText(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || !event.shiftKey)) {
                event.preventDefault();
                if (canParse) void actions.parseTodoNl();
              }
            },
            style: { ...S.input, flex: '1 1 320px', minWidth: 220, resize: 'vertical', lineHeight: 1.5 },
          }),
          h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6, flex: 'none' } },
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn sd-btn-primary',
                style: S.primary,
                disabled: !canParse,
                onClick: () => void actions.parseTodoNl(),
              },
              todos.nlBusy ? t('todoNlParsing') : t('todoNlParse')
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                onClick: () => (todos.composerOpen ? actions.closeTodoComposer() : actions.openTodoComposer(null)),
              },
              t('todoManualToggle')
            )
          )
        ),
        todos.nlError
          ? h(
              'div',
              { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              h('span', { style: S.err }, todos.nlError),
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn',
                  style: { ...S.btn, padding: '2px 8px', fontSize: 11.5 },
                  onClick: () => actions.openTodoComposer(null),
                },
                t('todoSwitchManual')
              )
            )
          : null,
      ],
    }
  );
}

function TodoComposer({ t, todos, projects, actions }) {
  const form = todos.form;
  const activeProjects = (projects ?? []).filter((p) => p.status !== 'archived');
  const members = memberOptions(todos, form.project_id);
  const depCandidates = (todos.rows ?? []).filter(
    (r) => r.id !== form.id && String(r.project_id ?? '') === String(form.project_id ?? '')
  );
  const canSubmit = Boolean(String(form.title ?? '').trim()) && Boolean(String(form.assignee ?? '').trim()) && !todos.saving;

  return h(
    Card,
    {
      title: form.id ? t('todoEdit') : t('todoNew'),
      style: { marginBottom: 12 },
      children: [
        h(Field, {
          label: t('todoTitle'),
          value: form.title,
          onChange: (value) => actions.setTodoForm({ title: value }),
        }),
        h(
          'div',
          { style: { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' } },
          activeProjects.length > 0
            ? h(
                'label',
                { style: { ...S.field, flex: '1 1 160px', minWidth: 140, marginBottom: 8 } },
                h('span', { style: S.label }, t('todoProject')),
                h(
                  'select',
                  {
                    className: 'sd-input',
                    style: S.input,
                    value: form.project_id ?? '',
                    onChange: (event) => actions.setTodoForm({ project_id: event.target.value }),
                  },
                  h('option', { value: '' }, t('todoProjectNone')),
                  activeProjects.map((p) =>
                    h('option', { key: p.id, value: String(p.id) }, p.org_name ? `${p.name}（${p.org_name}）` : p.name)
                  )
                )
              )
            : null,
          h(
            'label',
            { style: { ...S.field, flex: '1 1 150px', minWidth: 140, marginBottom: 8 } },
            h('span', { style: S.label }, t('todoAssignee')),
            members.length === 0
              ? h('div', { style: S.dim }, t('todoNoMembers'))
              : h(
                  'select',
                  {
                    className: 'sd-input',
                    style: S.input,
                    value: form.assignee ?? '',
                    onChange: (event) => actions.setTodoForm({ assignee: event.target.value }),
                  },
                  members.map((m) => h('option', { key: m.username, value: m.username }, m.label))
                )
          ),
          h(
            'label',
            { style: { ...S.field, flex: '0 1 130px', minWidth: 110, marginBottom: 8 } },
            h('span', { style: S.label }, t('todoPriority')),
            h(
              'select',
              {
                className: 'sd-input',
                style: S.input,
                value: form.priority ?? 'normal',
                onChange: (event) => actions.setTodoForm({ priority: event.target.value }),
              },
              h('option', { value: 'high' }, t('todoPriorityHigh')),
              h('option', { value: 'normal' }, t('todoPriorityNormal')),
              h('option', { value: 'low' }, t('todoPriorityLow'))
            )
          ),
          h(
            'label',
            { style: { ...S.field, flex: '0 1 160px', minWidth: 140, marginBottom: 8 } },
            h('span', { style: S.label }, t('todoDueDate')),
            h('input', {
              type: 'date',
              className: 'sd-input',
              style: S.input,
              value: form.due_date ?? '',
              onChange: (event) => actions.setTodoForm({ due_date: event.target.value }),
            })
          ),
          depCandidates.length > 0
            ? h(
                'label',
                { style: { ...S.field, flex: '1 1 180px', minWidth: 150, marginBottom: 8 } },
                h('span', { style: S.label }, t('todoDependsOn')),
                h(
                  'select',
                  {
                    className: 'sd-input',
                    style: S.input,
                    value: form.depends_on ?? '',
                    onChange: (event) => actions.setTodoForm({ depends_on: event.target.value }),
                  },
                  h('option', { value: '' }, t('todoDependsNone')),
                  depCandidates.map((item) =>
                    h('option', { key: item.id, value: String(item.id) }, `#${item.id} ${item.title} (${item.assignee})`)
                  )
                )
              )
            : null
        ),
        h(
          'label',
          { style: { ...S.field, maxWidth: '100%', marginBottom: 6 } },
          h('span', { style: S.label }, t('todoDescription')),
          h('textarea', {
            rows: 3,
            className: 'sd-input',
            style: { ...S.input, resize: 'vertical' },
            value: form.description ?? '',
            onChange: (event) => actions.setTodoForm({ description: event.target.value }),
          })
        ),
      ],
      footer: [
        h(
          'button',
          {
            key: 'save',
            type: 'button',
            className: 'sd-btn sd-btn-primary',
            style: S.primary,
            disabled: !canSubmit,
            onClick: () => void actions.saveTodo(),
          },
          form.id ? t('todoSave') : t('todoCreate')
        ),
        h(
          'button',
          {
            key: 'cancel',
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            onClick: () => actions.closeTodoComposer(),
          },
          t('cancel')
        ),
      ],
    }
  );
}

function TodoRow({ todo, t, members, saving, expanded, onToggleExpand, askDelete, onAskDelete, actions }) {
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState(todo.reply_text ?? '');
  const done = todo.status === 'done';
  const nextStatus = todo.status === 'open' ? 'in_progress' : todo.status === 'in_progress' ? 'done' : 'open';
  const statusActionLabel =
    todo.status === 'open' ? t('todoStart') : todo.status === 'in_progress' ? t('todoComplete') : t('todoReopen');
  const hasOwnReply = Boolean(todo.reply_text || todo.reply_summary);
  const hasUpstreamReply = Boolean(todo.upstream && (todo.upstream.reply_text || todo.upstream.reply_summary));
  const openReplyBox = () => {
    setReplyDraft(todo.reply_text ?? '');
    setReplyOpen((v) => !v);
  };
  const submitReply = async (markDone) => {
    if (!String(replyDraft ?? '').trim()) return;
    const ok = await actions.submitTodoReply(todo.id, replyDraft, markDone);
    if (ok) setReplyOpen(false);
  };

  return h(
    'div',
    {
      className: 'sd-card',
      style: {
        border: `1px solid ${todo.overdue || todo.upstream_overdue ? C.bad : C.line2}`,
        borderRadius: 10,
        padding: '10px 12px',
        background: C.layer1,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      },
    },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' } },
      h(
        'div',
        { style: { flex: '1 1 260px', minWidth: 0 } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
          h(
            'button',
            {
              type: 'button',
              onClick: onToggleExpand,
              style: {
                border: 'none',
                background: 'transparent',
                padding: 0,
                font: 'inherit',
                fontSize: 13,
                fontWeight: 600,
                color: done ? C.dim : C.text,
                textDecoration: done ? 'line-through' : 'none',
                textAlign: 'left',
                cursor: 'pointer',
                overflowWrap: 'anywhere',
              },
            },
            todo.title
          ),
          todo.project_name
            ? h('span', { style: S.pill(C.brand), title: todo.org_name ? `${todo.org_name} · ${todo.project_name}` : todo.project_name }, todo.project_name)
            : null,
          h('span', { style: S.pill(statusTone(todo.status)) }, statusText(todo.status, t)),
          h('span', { style: S.pill(priorityTone(todo.priority)) }, priorityText(todo.priority, t)),
          todo.overdue ? h('span', { style: S.pill(C.bad) }, t('todoOverdue')) : null,
          todo.blocked && todo.upstream
            ? h('span', { style: S.pill(C.warn) }, `${t('todoWaitingUpstream')}：#${todo.upstream.id} ${todo.upstream.title} (${todo.upstream.assignee})`)
            : null,
          todo.upstream_overdue ? h('span', { style: S.pill(C.bad) }, t('todoUpstreamOverdue')) : null,
          !todo.blocked && todo.upstream && todo.upstream.status === 'done'
            ? h('span', { style: S.pill(C.okc) }, `${t('todoUpstreamDone')}：#${todo.upstream.id}`)
            : null,
          todo.synced_ref
            ? h('span', { style: S.pill(C.dim) }, `${t('todoSyncedBadge')} ${todo.synced_ref}`)
            : null
        ),
        h(
          'div',
          { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 4, fontSize: 11.5, color: C.dim } },
          h('span', null, `${t('todoAssignee')}: ${todo.assignee}`),
          h('span', null, `${t('todoCreator')}: ${todo.creator}`),
          todo.due_date
            ? h(
                'span',
                { className: 'sd-num', style: { color: todo.overdue ? C.bad : C.dim, fontWeight: todo.overdue ? 600 : 400 } },
                `${t('todoDueDate').replace(/（.*?）|\(.*?\)/g, '').trim()}: ${todo.due_date}`
              )
            : null
        )
      ),
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: 'none' } },
        todo.canStatus
          ? h(
              'button',
              {
                type: 'button',
                className: todo.status === 'in_progress' ? 'sd-btn sd-btn-primary' : 'sd-btn',
                style: todo.status === 'in_progress' ? S.primary : S.btn,
                disabled: saving,
                onClick: () => void actions.updateTodoStatus(todo.id, nextStatus),
              },
              statusActionLabel
            )
          : null,
        todo.canStatus && todo.status === 'open'
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: () => void actions.updateTodoStatus(todo.id, 'done'),
              },
              t('todoComplete')
            )
          : null,
        todo.canStatus
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: openReplyBox,
              },
              done || hasOwnReply ? t('todoReplyEdit') : t('todoReplyAction')
            )
          : null,
        todo.canStatus && todo.blocked
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: () => void actions.clearTodoDependency(todo.id),
              },
              t('todoUnlockDependency')
            )
          : null,
        todo.canReassign && members.length > 1
          ? h(
              'select',
              {
                className: 'sd-input',
                'aria-label': t('todoReassign'),
                title: t('todoReassign'),
                disabled: saving,
                value: todo.assignee,
                onChange: (event) => {
                  const next = event.target.value;
                  if (next && next !== todo.assignee) void actions.reassignTodo(todo.id, next);
                },
                style: { ...S.btn, width: 'auto', padding: '4px 6px', fontSize: 11.5 },
              },
              members.map((m) => h('option', { key: m.username, value: m.username }, `${t('todoReassign')} → ${m.label}`))
            )
          : null,
        todo.canEdit
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: () => actions.openTodoComposer(todo),
              },
              t('todoEdit')
            )
          : null,
        todo.canDelete
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: askDelete ? S.danger : S.btn,
                disabled: saving,
                onClick: onAskDelete,
              },
              askDelete ? t('todoDeleteConfirm') : t('todoDelete')
            )
          : null
      )
    ),
    replyOpen
      ? h(
          'div',
          {
            style: {
              marginTop: 4,
              padding: 8,
              borderRadius: 8,
              border: `1px solid ${C.line}`,
              background: C.layer2,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            },
          },
          h('textarea', {
            rows: 4,
            className: 'sd-input',
            placeholder: t('todoReplyPlaceholder'),
            value: replyDraft,
            onChange: (event) => setReplyDraft(event.target.value),
            style: { ...S.input, resize: 'vertical', lineHeight: 1.5 },
          }),
          h(
            'div',
            { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            !done
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'sd-btn sd-btn-primary',
                    style: S.primary,
                    disabled: saving || !String(replyDraft ?? '').trim(),
                    onClick: () => void submitReply(true),
                  },
                  t('todoReplySubmitDone')
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: done ? 'sd-btn sd-btn-primary' : 'sd-btn',
                style: done ? S.primary : S.btn,
                disabled: saving || !String(replyDraft ?? '').trim(),
                onClick: () => void submitReply(false),
              },
              t('todoReplySaveOnly')
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                onClick: () => setReplyOpen(false),
              },
              t('cancel')
            )
          )
        )
      : null,
    expanded || hasOwnReply || hasUpstreamReply
      ? h(
          'div',
          {
            style: {
              marginTop: 4,
              paddingTop: 8,
              borderTop: `1px solid ${C.line}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            },
          },
          expanded && todo.description
            ? h('div', { style: { fontSize: 12.5, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, todo.description)
            : null,
          hasUpstreamReply
            ? h(
                'div',
                {
                  style: {
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: `1px solid ${C.line}`,
                    background: C.layer2,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  },
                },
                h(
                  'div',
                  { style: { fontSize: 11.5, fontWeight: 600, color: C.dim } },
                  `${t('todoUpstreamReplyLabel')}（#${todo.upstream.id} ${todo.upstream.title} · ${todo.upstream.replied_by || todo.upstream.assignee}）`
                ),
                todo.upstream.reply_summary
                  ? h('div', { style: { fontSize: 12, color: C.text, fontWeight: 500 } }, `${t('todoSummaryLabel')}：${todo.upstream.reply_summary}`)
                  : null,
                todo.upstream.reply_text
                  ? h('div', { style: { fontSize: 12, color: C.dim, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, todo.upstream.reply_text)
                  : null
              )
            : null,
          hasOwnReply
            ? h(
                'div',
                {
                  style: {
                    padding: '6px 8px',
                    borderRadius: 6,
                    border: `1px solid ${C.line}`,
                    background: C.layer2,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  },
                },
                h(
                  'div',
                  { style: { fontSize: 11.5, fontWeight: 600, color: C.dim } },
                  [
                    t('todoReplyLabel'),
                    todo.replied_by ? todo.replied_by : null,
                    todo.replied_at ? formatStamp(todo.replied_at) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                ),
                todo.reply_summary
                  ? h('div', { style: { fontSize: 12, color: C.text, fontWeight: 500 } }, `${t('todoSummaryLabel')}：${todo.reply_summary}`)
                  : null,
                todo.reply_text
                  ? h('div', { style: { fontSize: 12, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, todo.reply_text)
                  : null
              )
            : null,
          expanded
            ? h(
                'div',
                { style: { fontSize: 11, color: C.tertiary } },
                [
                  todo.created_at ? `${formatStamp(todo.created_at)}` : null,
                  todo.completed_at ? `${t('todoStatusDone')}: ${formatStamp(todo.completed_at)}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')
              )
            : null
        )
      : null
  );
}

function TodosBody({ ctx }) {
  const { t, viewer, actions } = ctx;
  const todos = useSlice('todos');
  const [expandedId, setExpandedId] = useState(null);
  const [askDeleteId, setAskDeleteId] = useState(null);

  // Respect member preview mode: hide team-wide view whenever the viewer lacks
  // `todos.view_all` or is previewing as a member.
  const canViewAll = permits(viewer, 'todos.view_all') && !viewer.member;
  const activeScope = todos.scope === 'all' && !canViewAll ? 'mine' : todos.scope;
  const projList = visibleProjects(todos, viewer);
  const myOpen = Number(todos.summary?.myOpenCount ?? 0);
  const createdOpen = Number(todos.summary?.createdOpenCount ?? 0);
  const totalOpen = todos.summary?.totalOpenCount;

  const scopes = [
    { id: 'mine', label: myOpen > 0 ? `${t('todoScopeMine')} (${myOpen})` : t('todoScopeMine') },
    { id: 'created', label: createdOpen > 0 ? `${t('todoScopeCreated')} (${createdOpen})` : t('todoScopeCreated') },
    ...(canViewAll
      ? [{ id: 'all', label: totalOpen != null && totalOpen > 0 ? `${t('todoScopeAll')} (${totalOpen})` : t('todoScopeAll') }]
      : []),
  ];

  const statuses = [
    { id: 'open', label: t('todoFilterOpen') },
    { id: 'done', label: t('todoFilterDone') },
    { id: 'all', label: t('todoFilterAll') },
  ];

  return h(
    'div',
    null,
    h('div', { style: { ...S.dim, fontSize: 12, marginBottom: 8 } }, t('todoAiHint')),
    h(TodoNlBar, { t, todos, actions }),
    h(TodoDraftsPreview, { t, todos, projects: projList, actions }),
    todos.composerOpen ? h(TodoComposer, { t, todos, projects: projList, actions }) : null,
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
      h(
        'div',
        { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
        scopes.map((item) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: 'sd-btn',
              style: segStyle(activeScope === item.id),
              onClick: () => actions.setTodoFilter({ scope: item.id }),
            },
            item.label
          )
        )
      ),
      h(
        'div',
        { style: { display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' } },
        projList.length > 0
          ? h(
              'select',
              {
                className: 'sd-input',
                'aria-label': t('todoProject'),
                value: todos.projectFilter ?? '',
                onChange: (event) => actions.setTodoFilter({ projectFilter: event.target.value }),
                style: { ...S.btn, width: 'auto', padding: '4px 8px', fontSize: 12 },
              },
              h('option', { value: '' }, t('todoProjectAll')),
              h('option', { value: 'none' }, t('todoProjectNone')),
              projList.map((p) => h('option', { key: p.id, value: String(p.id) }, p.name))
            )
          : null,
        statuses.map((item) =>
          h(
            'button',
            {
              key: item.id,
              type: 'button',
              className: 'sd-btn',
              style: segStyle(todos.status === item.id),
              onClick: () => actions.setTodoFilter({ status: item.id }),
            },
            item.label
          )
        )
      )
    ),
    todos.note
      ? h('div', { style: { marginBottom: 8, fontSize: 12, color: todos.note.tone === 'ok' ? C.okc : C.bad } }, todos.note.text)
      : null,
    todos.error ? h('div', { style: { ...S.err, marginBottom: 8 } }, `${t('error')}: ${todos.error}`) : null,
    todos.busy && todos.rows.length === 0
      ? h('div', { style: S.dim }, t('loading'))
      : todos.rows.length === 0
        ? h('div', { style: { ...S.dim, padding: '18px 4px' } }, t('todoEmpty'))
        : h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
            todos.rows.map((todo) =>
              h(TodoRow, {
                key: todo.id,
                todo,
                t,
                members: memberOptions(todos, todo.project_id != null ? String(todo.project_id) : ''),
                saving: Boolean(todos.saving),
                expanded: expandedId === todo.id,
                onToggleExpand: () => setExpandedId(expandedId === todo.id ? null : todo.id),
                askDelete: askDeleteId === todo.id,
                onAskDelete: () => {
                  if (askDeleteId === todo.id) {
                    setAskDeleteId(null);
                    void actions.deleteTodo(todo.id);
                  } else {
                    setAskDeleteId(todo.id);
                  }
                },
                actions,
              })
            )
          )
  );
}

export const TODOS = {
  id: 'todos',
  needs: 'tab.todos',
  label: (t) => t('tabTodos'),
  enter: (ctx) => {
    const canViewAll = permits(ctx.viewer, 'todos.view_all') && !ctx.viewer.member;
    const currentScope = ctx.store.get('todos').scope;
    void ctx.actions.loadMembers();
    void ctx.actions.loadProjects();
    void ctx.actions.loadTodos(currentScope === 'all' && !canViewAll ? { scope: 'mine' } : {});
  },
  render: (ctx) => h(TodosBody, { ctx }),
};
