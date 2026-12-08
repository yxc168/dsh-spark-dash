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

function memberOptions(todos) {
  const dir = Array.isArray(todos.directory) && todos.directory.length > 0
    ? todos.directory
    : (todos.members ?? []).map((name) => ({ username: name, note: '' }));
  return dir.map((entry) => ({
    username: entry.username,
    label: entry.note ? `${entry.username}（${entry.note}）` : entry.username,
  }));
}

function TodoComposer({ t, todos, actions }) {
  const form = todos.form;
  const members = memberOptions(todos);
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
          )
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
  const done = todo.status === 'done';
  const nextStatus = todo.status === 'open' ? 'in_progress' : todo.status === 'in_progress' ? 'done' : 'open';
  const statusActionLabel =
    todo.status === 'open' ? t('todoStart') : todo.status === 'in_progress' ? t('todoComplete') : t('todoReopen');

  return h(
    'div',
    {
      className: 'sd-card',
      style: {
        border: `1px solid ${todo.overdue ? C.bad : C.line2}`,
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
          h('span', { style: S.pill(statusTone(todo.status)) }, statusText(todo.status, t)),
          h('span', { style: S.pill(priorityTone(todo.priority)) }, priorityText(todo.priority, t)),
          todo.overdue ? h('span', { style: S.pill(C.bad) }, t('todoOverdue')) : null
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
    expanded
      ? h(
          'div',
          {
            style: {
              marginTop: 4,
              paddingTop: 8,
              borderTop: `1px solid ${C.line}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 4,
            },
          },
          todo.description
            ? h('div', { style: { fontSize: 12.5, color: C.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, todo.description)
            : h('div', { style: S.dim }, '—'),
          h(
            'div',
            { style: { fontSize: 11, color: C.tertiary } },
            [
              todo.created_at ? `${formatStamp(todo.created_at)}` : null,
              todo.completed_at ? `${t('todoStatusDone')}: ${formatStamp(todo.completed_at)}` : null,
            ]
              .filter(Boolean)
              .join(' · ')
          )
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
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn sd-btn-primary',
            style: S.primary,
            onClick: () => (todos.composerOpen ? actions.closeTodoComposer() : actions.openTodoComposer(null)),
          },
          t('todoNew')
        )
      )
    ),
    todos.note
      ? h('div', { style: { marginBottom: 8, fontSize: 12, color: todos.note.tone === 'ok' ? C.okc : C.bad } }, todos.note.text)
      : null,
    todos.error ? h('div', { style: { ...S.err, marginBottom: 8 } }, `${t('error')}: ${todos.error}`) : null,
    todos.composerOpen ? h(TodoComposer, { t, todos, actions }) : null,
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
                members: memberOptions(todos),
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
    void ctx.actions.loadTodos(currentScope === 'all' && !canViewAll ? { scope: 'mine' } : {});
  },
  render: (ctx) => h(TodosBody, { ctx }),
};
