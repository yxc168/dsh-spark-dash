/**
 * Team Todos (REQ-015, REQ-017, REQ-019, REQ-022):
 * - AI natural-language one-liner dispatch + manual fallback
 * - Employee actions strictly simplified to "回执" (text + multi-attachments,
 *   "稍后继续" -> in_progress, "完成任务" requiring text or >=1 attachment)
 *   and two-step "转交" (target colleague accepts or returns)
 * - Creator/admin retain edit, delete (two-step confirm), and reopen
 */
import { h, useState } from '../core.js';
import { ConfirmGate } from '../confirm.js';
import { C, Card, Field, S } from '../ui.js';
import { CommentsThread } from '../commentsUi.js';
import { buildTodoAiPrompt, handOffToAi } from '../handoff.js';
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

const formatSize = (bytes) => {
  const n = Number(bytes ?? 0);
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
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

function AttachmentList({ attachments, canDeleteAtt, saving, t, actions }) {
  const list = Array.isArray(attachments) ? attachments : [];
  if (list.length === 0) return null;
  return h(
    'div',
    { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
    list.map((att) =>
      h(
        'span',
        {
          key: att.id,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 8px',
            borderRadius: 6,
            border: `1px solid ${C.line}`,
            background: C.layer1,
            fontSize: 11.5,
            color: C.text,
          },
        },
        h(
          'a',
          {
            href: `/spark-dash/api/todos/attachments/download?id=${encodeURIComponent(att.id)}`,
            download: att.filename,
            style: { color: C.brand, textDecoration: 'none', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
            title: `${att.filename} (${formatSize(att.size)})`,
          },
          `📎 ${att.filename}`
        ),
        h('span', { className: 'sd-num', style: { color: C.tertiary, fontSize: 11 } }, formatSize(att.size)),
        canDeleteAtt(att)
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                disabled: saving,
                onClick: () => void actions.deleteTodoAttachment(att.id),
                style: { ...S.btn, padding: '1px 6px', fontSize: 10.5 },
              },
              t('todoRemoveAttachment')
            )
          : null
      )
    )
  );
}

function IncomingTransfersBanner({ transfers, t, saving, actions }) {
  const list = Array.isArray(transfers) ? transfers : [];
  const [rejectId, setRejectId] = useState(null);
  const [rejectNote, setRejectNote] = useState('');
  if (list.length === 0) return null;

  return h(
    Card,
    {
      title: `${t('todoTransferIncomingTitle')} (${list.length})`,
      style: { marginBottom: 12, borderColor: C.warn },
      children: list.map((item) =>
        h(
          'div',
          {
            key: item.id,
            style: {
              padding: '8px 10px',
              borderRadius: 8,
              border: `1px solid ${C.line}`,
              background: C.layer2,
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            },
          },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flex: '1 1 220px' } },
              h('span', { style: { fontSize: 13, fontWeight: 600, color: C.text } }, item.title),
              item.project_name ? h('span', { style: S.pill(C.brand) }, item.project_name) : null,
              h('span', { style: S.pill(C.warn) }, `${item.transfer_by || item.assignee} → ${item.transfer_to}`)
            ),
            h(
              'div',
              { style: { display: 'flex', gap: 6, flex: 'none' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn sd-btn-primary',
                  style: S.primary,
                  disabled: saving,
                  onClick: () => void actions.acceptTodoTransfer(item.id),
                },
                t('todoTransferAccept')
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn',
                  style: S.btn,
                  disabled: saving,
                  onClick: () => {
                    if (rejectId === item.id) {
                      void actions.rejectTodoTransfer(item.id, rejectNote);
                      setRejectId(null);
                      setRejectNote('');
                    } else {
                      setRejectId(item.id);
                      setRejectNote('');
                    }
                  },
                },
                t('todoTransferReject')
              )
            )
          ),
          item.transfer_note
            ? h('div', { style: { fontSize: 12, color: C.dim } }, `${t('todoTransferNote')}: ${item.transfer_note}`)
            : null,
          (item.attachments ?? []).length > 0
            ? h(AttachmentList, { attachments: item.attachments, canDeleteAtt: () => false, saving, t, actions })
            : null,
          rejectId === item.id
            ? h(
                'div',
                { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                h('input', {
                  type: 'text',
                  className: 'sd-input',
                  placeholder: t('todoTransferRejectNote'),
                  value: rejectNote,
                  onChange: (event) => setRejectNote(event.target.value),
                  style: { ...S.input, flex: '1 1 200px', fontSize: 12 },
                }),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'sd-btn',
                    style: S.danger,
                    disabled: saving,
                    onClick: () => {
                      void actions.rejectTodoTransfer(item.id, rejectNote);
                      setRejectId(null);
                      setRejectNote('');
                    },
                  },
                  t('todoTransferReject')
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'sd-btn',
                    style: S.btn,
                    onClick: () => {
                      setRejectId(null);
                      setRejectNote('');
                    },
                  },
                  t('cancel')
                )
              )
            : null
        )
      ),
    }
  );
}

function TodoDraftsPreview({ t, todos, projects, actions }) {
  const drafts = todos.drafts ?? [];
  if (drafts.length === 0) return null;
  const activeProjects = (projects ?? []).filter((p) => p.status !== 'archived');
  const needsProjectDecision = activeProjects.length > 0;
  const isDraftProjectDecided = (d) => !needsProjectDecision || Boolean(String(d.project_id ?? '').trim());
  const allReady = drafts.every(
    (d) => String(d.title ?? '').trim() && String(d.assignee ?? '').trim() && isDraftProjectDecided(d)
  );

  return h(
    Card,
    {
      title: `${t('todoDraftsTitle')} (${drafts.length})`,
      style: { marginBottom: 12 },
      children: drafts.map((draft, idx) => {
        const members = memberOptions(todos, draft.project_id && draft.project_id !== 'none' ? draft.project_id : '');
        const projectUndecided = !isDraftProjectDecided(draft);
        const hasIssue =
          projectUndecided ||
          (draft.issues ?? []).length > 0 ||
          Boolean(draft.error) ||
          !String(draft.title ?? '').trim() ||
          !String(draft.assignee ?? '').trim();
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
                    style: { ...S.input, width: 'auto', minWidth: 160, ...(projectUndecided ? { borderColor: C.warn } : null) },
                  },
                  h('option', { value: '' }, t('todoDraftSelectProject')),
                  h('option', { value: 'none' }, t('todoProjectUnlinkedOffice')),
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
            })
          ),
          h('input', {
            type: 'text',
            className: 'sd-input',
            placeholder: t('todoDescription'),
            value: draft.description ?? '',
            onChange: (event) => actions.updateTodoDraft(idx, { description: event.target.value }),
            style: { ...S.input, fontSize: 12 },
          }),
          projectUndecided ? h('div', { style: { fontSize: 11.5, color: C.warn } }, `⚠ ${t('todoDraftProjectRequired')}`) : null,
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

function TodoRow({ todo, me, t, members, saving, expanded, onToggleExpand, askDelete, onAskDelete, onConfirmDelete, actions, uiWorkspace, closePanel }) {
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyDraft, setReplyDraft] = useState(todo.reply_text ?? '');
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferTo, setTransferTo] = useState('');
  const [transferNote, setTransferNote] = useState('');
  const [aiToast, setAiToast] = useState('');

  const done = todo.status === 'done';
  const attachments = Array.isArray(todo.attachments) ? todo.attachments : [];
  const hasOwnReply = Boolean(todo.reply_text || todo.reply_summary || attachments.length > 0);
  const canCompleteNow = Boolean(String(replyDraft ?? '').trim()) || attachments.length > 0;
  const canDeleteAtt = (att) => (!done && (att.uploaded_by === me || todo.canEdit)) || Boolean(todo.canEdit);

  // Transfer candidates: narrow to project members, exclude self, and for non-creator/non-manager exclude creator.
  const transferCandidates = (members ?? []).filter(
    (m) => m.username !== todo.assignee && (todo.canEdit || m.username !== todo.creator)
  );

  const openReplyBox = () => {
    setReplyDraft(todo.reply_text ?? '');
    setTransferOpen(false);
    setReplyOpen((v) => !v);
  };
  const openTransferBox = () => {
    setReplyOpen(false);
    setTransferTo(transferCandidates[0]?.username ?? '');
    setTransferNote('');
    setTransferOpen((v) => !v);
  };
  const submitReply = async (mode) => {
    if (mode === 'complete' && !canCompleteNow) return;
    const ok = await actions.submitTodoReply(todo.id, replyDraft, mode);
    if (ok) setReplyOpen(false);
  };
  const submitTransfer = async () => {
    if (!transferTo) return;
    const ok = await actions.transferTodo(todo.id, transferTo, transferNote);
    if (ok) setTransferOpen(false);
  };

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
          todo.project_name
            ? h('span', { style: S.pill(C.brand), title: todo.org_name ? `${todo.org_name} · ${todo.project_name}` : todo.project_name }, todo.project_name)
            : null,
          h('span', { style: S.pill(statusTone(todo.status)) }, statusText(todo.status, t)),
          h('span', { style: S.pill(priorityTone(todo.priority)) }, priorityText(todo.priority, t)),
          todo.overdue ? h('span', { style: S.pill(C.bad) }, t('todoOverdue')) : null,
          todo.transfer_to
            ? h('span', { style: S.pill(C.warn) }, `${t('todoTransferPending')} ${todo.transfer_to}`)
            : null,
          !todo.transfer_to && todo.transfer_rejected_by
            ? h(
                'span',
                { style: S.pill(C.dim) },
                `${todo.transfer_rejected_by} ${t('todoTransferRejectedBy')}${todo.transfer_reject_note ? `：${todo.transfer_reject_note}` : ''}`
              )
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
          todo.project_name
            ? h('span', null, `${t('todoProject')}: ${todo.project_name}`)
            : null,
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
        todo.canReply
          ? h(
              'button',
              {
                type: 'button',
                className: !done ? 'sd-btn sd-btn-primary' : 'sd-btn',
                style: !done ? S.primary : S.btn,
                disabled: saving,
                onClick: openReplyBox,
              },
              done || hasOwnReply ? t('todoReplyEdit') : t('todoReplyAction')
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn',
            style: S.btn,
            onClick: async () => {
              const res = await handOffToAi({ prompt: buildTodoAiPrompt(todo), uiWorkspace, closePanel });
              if (res?.mode === 'clipboard') setAiToast(t('sendToAiCopied'));
            },
          },
          t('sendToAi')
        ),
        todo.canTransfer && transferCandidates.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: openTransferBox,
              },
              t('todoTransferAction')
            )
          : null,
        todo.canCancelTransfer
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: () => void actions.cancelTodoTransfer(todo.id),
              },
              t('todoTransferCancel')
            )
          : null,
        todo.canReopen
          ? h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: S.btn,
                disabled: saving,
                onClick: () => void actions.updateTodoStatus(todo.id, 'open'),
              },
              t('todoReopen')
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
    askDelete
      ? h(ConfirmGate, {
          t,
          kind: 'todoDelete',
          detail: `「${todo.title}」${todo.project_name ? ` · ${todo.project_name}` : ''}${todo.attachments?.length ? ` · ${todo.attachments.length} 个附件` : ''}`,
          resourceName: todo.title,
          onConfirm: (payload) => onConfirmDelete?.(payload),
          onCancel: () => onAskDelete?.(),
          busy: saving,
        })
      : null,
    transferOpen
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
              gap: 6,
              flexWrap: 'wrap',
              alignItems: 'center',
            },
          },
          h(
            'select',
            {
              className: 'sd-input',
              'aria-label': t('todoTransferTarget'),
              value: transferTo,
              onChange: (event) => setTransferTo(event.target.value),
              style: { ...S.input, width: 'auto', minWidth: 140 },
            },
            transferCandidates.map((m) => h('option', { key: m.username, value: m.username }, m.label))
          ),
          h('input', {
            type: 'text',
            className: 'sd-input',
            placeholder: t('todoTransferNote'),
            value: transferNote,
            onChange: (event) => setTransferNote(event.target.value),
            style: { ...S.input, flex: '1 1 180px', fontSize: 12 },
          }),
          h(
            'button',
            {
              type: 'button',
              className: 'sd-btn sd-btn-primary',
              style: S.primary,
              disabled: saving || !transferTo,
              onClick: () => void submitTransfer(),
            },
            t('todoTransferSend')
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'sd-btn',
              style: S.btn,
              onClick: () => setTransferOpen(false),
            },
            t('cancel')
          )
        )
      : null,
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
              gap: 8,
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
            { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h(
              'label',
              {
                className: 'sd-btn',
                style: { ...S.btn, cursor: saving ? 'not-allowed' : 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 },
              },
              saving ? t('todoUploading') : `📎 ${t('todoUploadAttachment')}`,
              h('input', {
                type: 'file',
                multiple: true,
                disabled: saving,
                style: { display: 'none' },
                onChange: async (event) => {
                  const files = Array.from(event.target.files ?? []);
                  event.target.value = '';
                  for (const file of files) {
                    await actions.uploadTodoAttachment(todo.id, file);
                  }
                },
              })
            ),
            h('span', { style: { fontSize: 11.5, color: C.tertiary } }, `${t('todoAttachments')} (${attachments.length}/10 · ≤20MB)`)
          ),
          h(AttachmentList, { attachments, canDeleteAtt, saving, t, actions }),
          !done && !canCompleteNow
            ? h('div', { style: { fontSize: 11.5, color: C.warn } }, t('todoReplyRequireHint'))
            : null,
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
                    disabled: saving || !canCompleteNow,
                    onClick: () => void submitReply('complete'),
                  },
                  t('todoReplyComplete')
                )
              : null,
            h(
              'button',
              {
                type: 'button',
                className: done ? 'sd-btn sd-btn-primary' : 'sd-btn',
                style: done ? S.primary : S.btn,
                disabled: saving,
                onClick: () => void submitReply('continue'),
              },
              done ? t('todoSave') : t('todoReplyContinue')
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
    aiToast ? h('div', { style: { fontSize: 11.5, color: C.okc, marginTop: 2 } }, aiToast) : null,
    h(CommentsThread, {
      targetType: 'todo',
      targetId: todo.id,
      comments: todo.comments ?? [],
      t,
      actions,
    }),
    expanded || hasOwnReply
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
                  : null,
                !replyOpen && attachments.length > 0
                  ? h(AttachmentList, { attachments, canDeleteAtt, saving, t, actions })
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

  // 0.50.0: 待办 is global and the gateway filters rows by data domain, so the
  // team-wide list is safe for everyone -- it only ever shows their own domains.
  const canViewAll = true;
  const activeScope = todos.scope === 'all' && !canViewAll ? 'mine' : todos.scope;
  const projList = visibleProjects(todos, viewer);
  const me = todos.summary?.username || '';
  const myOpen = Number(todos.summary?.myOpenCount ?? 0);
  const incomingCount = Number(todos.summary?.incomingTransferCount ?? (todos.incomingTransfers ?? []).length);
  const myMineBadge = myOpen + incomingCount;
  const createdOpen = Number(todos.summary?.createdOpenCount ?? 0);
  const totalOpen = todos.summary?.totalOpenCount;

  const scopes = [
    { id: 'mine', label: myMineBadge > 0 ? `${t('todoScopeMine')} (${myMineBadge})` : t('todoScopeMine') },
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
    activeScope === 'mine' && todos.status !== 'done'
      ? h(IncomingTransfersBanner, { transfers: todos.incomingTransfers, t, saving: Boolean(todos.saving), actions })
      : null,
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
                me,
                t,
                members: memberOptions(todos, todo.project_id != null ? String(todo.project_id) : ''),
                saving: Boolean(todos.saving),
                expanded: expandedId === todo.id,
                onToggleExpand: () => setExpandedId(expandedId === todo.id ? null : todo.id),
                askDelete: askDeleteId === todo.id,
                onAskDelete: () => setAskDeleteId(askDeleteId === todo.id ? null : todo.id),
                onConfirmDelete: (payload) => {
                  setAskDeleteId(null);
                  void actions.deleteTodo(todo.id, payload);
                },
                actions,
                uiWorkspace: ctx.uiWorkspace,
                closePanel: ctx.closePanel,
              })
            )
          )
  );
}

export const TODOS = {
  id: 'todos',
  needs: null, // 0.50.0: 待办 is a global function every signed-in account has
  label: (t) => t('tabTodos'),
  enter: (ctx) => {
    const canViewAll = true;
    const currentScope = ctx.store.get('todos').scope;
    void ctx.actions.loadMembers();
    void ctx.actions.loadProjects();
    void ctx.actions.loadTodos(currentScope === 'all' && !canViewAll ? { scope: 'mine' } : {});
  },
  render: (ctx) => h(TodosBody, { ctx }),
};
