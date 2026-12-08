/**
 * Users (REQ-024 / REQ-028; simplified 0.49.0): admin-only governance, two sections.
 *   1. People & Access — one table row per account. A row shows the role, the
 *      authorized projects and the account's own capability set; both are edited
 *      with a plain checkbox list ("+ 添加"), and a chip's × revokes one grant.
 *      No groups, no drag-and-drop: the roster is small and each account is granted
 *      its own permissions.
 *   2. Devices & System — active sessions, create admin, feedback inbox.
 * Hidden from regular members and member-preview mode (double-guarded).
 */
import { bigNumber, h, useState } from '../core.js';
import { C, Card, Field, PasswordField, S, sectionEl } from '../ui.js';
import { FeishuWebhookCard } from '../commentsUi.js';
import { useSlice } from '../state.js';

const noteLine = (note, style) => (note ? h('div', { style: { ...(style ?? {}), fontSize: 12, color: note.tone === 'ok' ? C.okc : C.bad } }, note.text) : null);

export const capLabel = (t, cap) =>
  ({
    'tab.overview': t('capTabOverview'),
    'tab.todos': t('capTabTodos'),
    'tab.projects': t('capTabProjects'),
    'tab.agents': t('capTabAgents'),
    'card.sites': t('capCardSites'),
    'action.agents.write': t('capWriteAgents'),
    'view.overview.metrics': t('capMetrics'),
    'todos.view_all': t('capTodosViewAll'),
  })[cap] ?? cap;

/** Fallback vocabulary when the gateway has not answered yet (ids only, labels via capLabel). */
const CAP_CATALOG = [
  'tab.overview',
  'tab.todos',
  'tab.projects',
  'tab.agents',
  'card.sites',
  'action.agents.write',
  'view.overview.metrics',
  'todos.view_all',
];

/** Pure filter helper for the account table (also covered by unit tests). */
export function filterUsersList(rows, { filter, search }) {
  const q = String(search || '').trim().toLowerCase();
  return (rows ?? []).filter((row) => {
    if (row.status === 'pending') return false;
    if (filter?.kind === 'active' && row.status !== 'active') return false;
    if (filter?.kind === 'disabled' && row.status !== 'disabled') return false;
    if (filter?.kind === 'project' && !(row.projects ?? []).map(Number).includes(Number(filter.id))) return false;
    if (filter?.kind === 'cap') {
      if (row.role === 'admin' || !(row.capabilities ?? []).includes(filter.id)) return false;
    }
    if (q) {
      const hay = `${row.username ?? ''} ${row.note ?? ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/** Pure drop handler helper so drag-and-drop authorization is deterministically testable. */
export async function applyBucketDrop({ username, bucketKind, bucketId, bucketName, actions, t }) {
  if (!username) return null;
  if (bucketKind === 'project') {
    const res = await actions.grantMemberProject(username, bucketId);
    if (!res?.ok) return { tone: 'bad', text: res?.error || 'failed' };
    return {
      tone: 'ok',
      text: res.already ? `${username} ${t('usersAlreadyInBucket')} ${bucketName}` : `${username} ${t('usersAddedToBucket')} ${bucketName}`,
    };
  }
  if (bucketKind === 'group') {
    const res = await actions.grantMemberGroup(username, bucketId);
    if (!res?.ok) return { tone: 'bad', text: res?.error || 'failed' };
    return {
      tone: 'ok',
      text: res.already ? `${username} ${t('usersAlreadyInBucket')} ${bucketName}` : `${username} ${t('usersAddedToBucket')} ${bucketName}`,
    };
  }
  return null;
}

function PendingBanner({ t, pending, actions }) {
  if (!pending.length) return null;
  return h(
    'div',
    {
      style: {
        marginBottom: 12,
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${C.warn}`,
        background: C.layer2,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
    },
    h('div', { style: { fontSize: 12.5, fontWeight: 600, color: C.warn } }, `${t('pendingList')} (${pending.length})`),
    h(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
      pending.map((row) =>
        h(
          'div',
          {
            key: row.username,
            style: {
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 10px',
              borderRadius: 8,
              border: `1px solid ${C.line}`,
              background: C.bg,
            },
          },
          h('span', { style: { ...S.mono, fontWeight: 600 } }, row.username),
          h(
            'button',
            { type: 'button', className: 'sd-btn sd-btn-primary', style: { ...S.primary, padding: '2px 8px', fontSize: 11.5 }, onClick: () => void actions.accountAct('accounts', { action: 'approve', username: row.username }) },
            t('approve')
          ),
          h(
            'button',
            { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 8px', fontSize: 11.5 }, onClick: () => void actions.accountAct('accounts', { action: 'reject', username: row.username }) },
            t('reject')
          )
        )
      )
    )
  );
}

/** A permission chip: the label plus a × that revokes that one grant immediately. */
const chipEl = (key, label, tone, aria, onRemove) =>
  h(
    'span',
    { key, style: { ...S.pill(tone), display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 } },
    h('span', null, label),
    h(
      'button',
      {
        type: 'button',
        'aria-label': aria,
        onClick: onRemove,
        style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, fontSize: 11, lineHeight: 1 },
      },
      '×'
    )
  );

/**
 * The plain checkbox list behind "+ add": check what this user may access, save once.
 * No drag, no hidden layer — the list is literally the grant table for one user.
 */
function PermissionPicker({ title, options, selected, onToggle, onSave, onCancel, t }) {
  return h(
    'div',
    {
      style: {
        marginTop: 6,
        padding: '8px 10px',
        borderRadius: 8,
        border: `1px solid ${C.brand}`,
        background: C.layer2,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        minWidth: 176,
      },
    },
    h('div', { style: { fontSize: 11.5, fontWeight: 600 } }, title),
    h('div', { style: { ...S.dim, fontSize: 11 } }, t('usersPickerHint')),
    options.length === 0
      ? h('div', { style: { ...S.dim, fontSize: 11.5 } }, t('usersNoMatches'))
      : h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 168, overflowY: 'auto' } },
          options.map((opt) =>
            h(
              'label',
              { key: opt.id, style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' } },
              h('input', { type: 'checkbox', checked: selected.includes(String(opt.id)), onChange: () => onToggle(opt.id) }),
              h('span', null, opt.label),
              opt.sub ? h('span', { style: { ...S.dim, fontSize: 11 } }, opt.sub) : null
            )
          )
        ),
    h(
      'div',
      { style: { display: 'flex', gap: 6, marginTop: 2 } },
      h(
        'button',
        { type: 'button', className: 'sd-btn sd-btn-primary', style: { ...S.primary, padding: '2px 10px', fontSize: 11.5 }, onClick: onSave },
        t('accountNoteSave')
      ),
      h(
        'button',
        { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 10px', fontSize: 11.5 }, onClick: onCancel },
        t('cancel')
      )
    )
  );
}

/** One user = one table row; every grant is visible and checkable in place. */
function UserRow({ row, t, activeProjects, capCatalog, actions }) {
  const [editingNote, setEditingNote] = useState(false);
  const [noteVal, setNoteVal] = useState(row.note ?? '');
  const [pickerKind, setPickerKind] = useState('');
  const [draft, setDraft] = useState([]);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwVal, setPwVal] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);

  const isAdmin = row.role === 'admin';
  const userProjIds = (row.projects ?? []).map(Number);
  const myProjects = activeProjects.filter((p) => userProjIds.includes(Number(p.id)));
  const myCaps = Array.isArray(row.capabilities) ? row.capabilities.filter((cap) => cap !== '*') : [];
  const missingCaps = capCatalog.filter((cap) => !myCaps.includes(cap));
  const totalTok = (row.usage?.prompt ?? 0) + (row.usage?.completion ?? 0);
  const initial = String(row.username || '?').slice(0, 1).toUpperCase();

  const commitNote = async () => {
    setEditingNote(false);
    if (String(noteVal ?? '').trim() !== String(row.note ?? '').trim()) {
      await actions.accountAct('accounts', { action: 'set-note', username: row.username, note: noteVal });
    }
  };

  const openPicker = (kind) => {
    const currentIds = kind === 'project' ? userProjIds : kind === 'caps' ? myCaps : [];
    setDraft(currentIds.map(String));
    setPickerKind(kind);
    setMoreOpen(false);
  };

  const toggleDraft = (id) => {
    const next = String(id);
    setDraft((prev) => (prev.includes(next) ? prev.filter((entry) => entry !== next) : [...prev, next]));
  };

  const savePicker = async () => {
    const kind = pickerKind;
    setPickerKind('');
    if (kind === 'project') await actions.setMemberProjects(row.username, draft.map(Number));
    else if (kind === 'caps') await actions.setMemberCaps(row.username, draft);
  };

  const addButton = (kind, label) =>
    h(
      'button',
      {
        type: 'button',
        className: 'sd-btn',
        'aria-label': `pick-${kind}-${row.username}`,
        onClick: () => (pickerKind === kind ? setPickerKind('') : openPicker(kind)),
        style: { ...S.btn, padding: '1px 6px', fontSize: 11, borderRadius: 999 },
      },
      label
    );

  return h(
    'tr',
    { style: { background: row.status === 'disabled' ? C.layer2 : undefined } },
    // Who
    h(
      'td',
      { style: { ...S.td, minWidth: 170 } },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h(
          'span',
          {
            style: {
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: isAdmin ? C.brand : C.layer2,
              color: isAdmin ? '#fff' : C.text,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 11.5,
              fontWeight: 600,
              flexShrink: 0,
            },
          },
          initial
        ),
        h('span', { style: { ...S.mono, fontWeight: 600, fontSize: 13 } }, row.username),
        row.status !== 'active' ? h('span', { style: S.pill(C.dim) }, row.status) : null
      ),
      h(
        'div',
        { style: { marginTop: 3, fontSize: 11.5 } },
        editingNote
          ? h('input', {
              type: 'text',
              className: 'sd-input',
              value: noteVal,
              placeholder: t('accountNotePlaceholder'),
              autoFocus: true,
              onChange: (e) => setNoteVal(e.target.value),
              onBlur: () => void commitNote(),
              onKeyDown: (e) => {
                if (e.key === 'Enter') void commitNote();
                if (e.key === 'Escape') {
                  setNoteVal(row.note ?? '');
                  setEditingNote(false);
                }
              },
              style: { ...S.input, padding: '2px 6px', fontSize: 11.5, width: '100%' },
            })
          : h(
              'button',
              {
                type: 'button',
                title: t('accountNote'),
                onClick: () => {
                  setNoteVal(row.note ?? '');
                  setEditingNote(true);
                },
                style: {
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  color: row.note ? C.text : C.dim,
                  fontSize: 11.5,
                  cursor: 'pointer',
                  textAlign: 'left',
                },
              },
              row.note || `+ ${t('accountNote')}`
            )
      )
    ),
    // Role
    h('td', { style: S.td }, h('span', { style: S.pill(isAdmin ? C.brand : C.dim) }, row.role)),
    // Project access: chips + checkbox picker
    h(
      'td',
      { style: { ...S.td, minWidth: 200 } },
      isAdmin
        ? h('span', { style: { ...S.dim, fontSize: 11.5 } }, t('usersAdminAll'))
        : h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
              myProjects.length === 0 ? h('span', { style: { ...S.dim, fontSize: 11.5 } }, '—') : null,
              myProjects.map((project) =>
                chipEl(`p-${project.id}`, project.name, C.brand, `remove-${project.name}`, () => void actions.toggleMemberProject(row.username, project.id))
              ),
              addButton('project', t('usersAddChip'))
            ),
            pickerKind === 'project'
              ? h(PermissionPicker, {
                  title: t('usersPickerProjects'),
                  options: activeProjects.map((project) => ({ id: project.id, label: project.name, sub: project.org_name || '' })),
                  selected: draft,
                  onToggle: toggleDraft,
                  onSave: () => void savePicker(),
                  onCancel: () => setPickerKind(''),
                  t,
                })
              : null
          )
    ),
    // Function permissions: this account's own capability set, no groups involved
    h(
      'td',
      { style: { ...S.td, minWidth: 200 } },
      isAdmin
        ? h('span', { style: { ...S.dim, fontSize: 11.5 } }, t('usersAdminAll'))
        : h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
              myCaps.length === 0 ? h('span', { style: { ...S.dim, fontSize: 11.5 } }, '—') : null,
              myCaps.map((cap) =>
                chipEl(`c-${cap}`, capLabel(t, cap), C.dim, `remove-${cap}`, () => void actions.toggleMemberCap(row.username, cap))
              ),
              addButton('caps', t('usersAddChip'))
            ),
            pickerKind === 'caps'
              ? h(PermissionPicker, {
                  title: t('usersPickerCaps'),
                  options: capCatalog.map((cap) => ({ id: cap, label: capLabel(t, cap), sub: '' })),
                  selected: draft,
                  onToggle: toggleDraft,
                  onSave: () => void savePicker(),
                  onCancel: () => setPickerKind(''),
                  t,
                })
              : null
          )
    ),
    // Usage
    h('td', { style: S.td }, h('span', { className: 'sd-num', style: { ...S.dim, fontSize: 11 } }, `${bigNumber(totalTok)} tok`)),
    // Low-frequency / destructive actions
    h(
      'td',
      { style: S.td },
      isAdmin
        ? h('span', { style: { ...S.dim, fontSize: 11 } }, '—')
        : h(
            'div',
            { style: { display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' } },
            h(
              'button',
              {
                type: 'button',
                className: 'sd-btn',
                style: { ...S.btn, padding: '1px 8px', fontSize: 11 },
                onClick: () => {
                  setMoreOpen(!moreOpen);
                  setConfirmDel(false);
                  setPwOpen(false);
                },
              },
              moreOpen ? t('cancel') : `${t('usersMoreActions')} ▾`
            ),
            moreOpen
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 5, alignItems: 'flex-start' } },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'sd-btn',
                      style: { ...S.btn, padding: '2px 8px', fontSize: 11 },
                      onClick: () => void actions.accountAct('accounts', { action: row.status === 'active' ? 'disable' : 'enable', username: row.username }),
                    },
                    row.status === 'active' ? t('disable') : t('enable')
                  ),
                  h(
                    'button',
                    { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 8px', fontSize: 11 }, onClick: () => setPwOpen(!pwOpen) },
                    t('resetPassword')
                  ),
                  confirmDel
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'sd-btn',
                          style: { ...S.danger, padding: '2px 8px', fontSize: 11 },
                          onClick: () => {
                            setConfirmDel(false);
                            void actions.accountAct('accounts', { action: 'delete', username: row.username });
                          },
                        },
                        t('usersDeleteConfirm')
                      )
                    : h(
                        'button',
                        { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 8px', fontSize: 11 }, onClick: () => setConfirmDel(true) },
                        t('deleteAccount')
                      )
                )
              : null,
            pwOpen
              ? h(
                  'div',
                  { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                  h('input', {
                    type: 'text',
                    className: 'sd-input',
                    value: pwVal,
                    placeholder: t('resetPasswordPlaceholder'),
                    onChange: (e) => setPwVal(e.target.value),
                    style: { ...S.input, padding: '2px 6px', fontSize: 11, width: 140 },
                  }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'sd-btn sd-btn-primary',
                      style: { ...S.primary, padding: '2px 8px', fontSize: 11 },
                      disabled: pwVal.length < 8,
                      onClick: async () => {
                        const nextPw = pwVal;
                        setPwVal('');
                        setPwOpen(false);
                        await actions.accountAct('accounts', { action: 'reset-password', username: row.username, password: nextPw });
                      },
                    },
                    t('resetPasswordSave')
                  )
                )
              : null
          )
    )
  );
}

/**
 * People & Access (REQ-028 rewrite): one row per user, one column per permission
 * dimension. Every grant is a visible chip or a checkbox in a plain list; nothing
 * is hidden behind a drag gesture or a second navigation level.
 */
function PeopleWorkbench({ t, accounts, projects, caps, actions }) {
  const [search, setSearch] = useState('');
  const [showDisabled, setShowDisabled] = useState(true);

  const rows = accounts.rows ?? [];
  const pending = rows.filter((r) => r.status === 'pending');
  const activeProjects = (projects.rows ?? []).filter((p) => p.status !== 'archived');
  const capCatalog = (caps.catalog ?? []).length > 0 ? caps.catalog : CAP_CATALOG;
  const disabledCount = rows.filter((r) => r.status === 'disabled').length;
  const visibleMembers = filterUsersList(rows, { filter: showDisabled ? { kind: 'all' } : { kind: 'active' }, search });

  const headers = [t('usersColUser'), t('usersColRole'), t('usersColProjects'), t('usersColCaps'), t('usersColUsage'), t('usersColActions')];

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
    h(PendingBanner, { t, pending, actions }),
    h(
      'div',
      { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
      h('input', {
        type: 'text',
        className: 'sd-input',
        value: search,
        placeholder: t('usersSearchPlaceholder'),
        onChange: (e) => setSearch(e.target.value),
        style: { ...S.input, flex: 1, minWidth: 180, padding: '5px 10px', fontSize: 12.5 },
      }),
      h(
        'label',
        { style: { display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: C.dim, cursor: 'pointer' } },
        h('input', { type: 'checkbox', checked: showDisabled, onChange: () => setShowDisabled(!showDisabled) }),
        `${t('usersShowDisabled')} (${disabledCount})`
      )
    ),
    noteLine(accounts.note),
    visibleMembers.length === 0
      ? h('div', { style: { ...S.dim, padding: '20px 0' } }, t('usersNoMatches'))
      : h(
          'table',
          { style: S.table },
          h('thead', null, h('tr', null, headers.map((label) => h('th', { key: label, style: S.th }, label)))),
          h(
            'tbody',
            null,
            visibleMembers.map((row) => h(UserRow, { key: row.username, row, t, activeProjects, capCatalog, actions }))
          )
        )
  );
}

function SystemOpsSection({ t, accounts, feedback, notify, actions }) {
  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 14 } },
    h(FeishuWebhookCard, {
      title: t('feishuNotifyTitle'),
      hint: t('feishuNotifyHint'),
      entry: notify?.data?.global,
      notifyState: notify,
      t,
      actions,
    }),
    sectionEl(
      t('signedInDevices'),
      (accounts.sessions ?? []).length === 0
        ? h('div', { style: S.dim }, t('noSessions'))
        : h(
            'table',
            { style: S.table },
            h('thead', null, h('tr', null, [t('account'), t('deviceName'), t('expires'), t('lastSeen'), ''].map((label) => h('th', { key: label, style: S.th }, label)))),
            h(
              'tbody',
              null,
              accounts.sessions.map((row, index) =>
                h(
                  'tr',
                  { key: `${row.account ?? 'x'}-${index}` },
                  h('td', { style: S.td }, h('span', { style: S.mono }, row.account ?? '—')),
                  h('td', { style: S.td }, h('span', { style: { ...S.dim, fontSize: 11 } }, row.deviceId ?? '—')),
                  h('td', { style: S.td }, h('span', { style: S.mono }, row.expiresAt ? new Date(row.expiresAt * 1000).toLocaleDateString() : '—')),
                  h('td', { style: S.td }, h('span', { style: S.dim }, row.lastSeen ? new Date(row.lastSeen * 1000).toLocaleString() : '—')),
                  h(
                    'td',
                    { style: S.td },
                    h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.accountAct('sessions', { action: 'revoke', username: row.account }) }, t('kickOff'))
                  )
                )
              )
            )
          )
    ),
    sectionEl(
      t('createAdmin'),
      h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('createAdminHint')),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h(Field, { label: t('username'), value: accounts.form.username, onChange: (value) => actions.setAdminForm({ username: value }) }),
        h(PasswordField, { label: t('password'), value: accounts.form.password, onChange: (value) => actions.setAdminForm({ password: value }), t, styles: S }),
        h(
          'button',
          {
            type: 'button',
            className: 'sd-btn sd-btn-primary',
            style: S.primary,
            onClick: async () => {
              await actions.accountAct('accounts', { action: 'create-admin', username: accounts.form.username, password: accounts.form.password });
              actions.setAdminForm({ username: '', password: '' });
            },
          },
          t('createAdmin')
        )
      ),
      noteLine(accounts.note, { marginTop: 6 })
    ),
    sectionEl(
      t('feedbackList'),
      (feedback.list ?? []).length === 0
        ? h('div', { style: S.dim }, t('noFeedback'))
        : h(
            'div',
            null,
            feedback.list.map((row) =>
              h(
                'div',
                { key: row.id, style: { marginBottom: 8, padding: '6px 8px', borderRadius: 6, background: C.layer2, fontSize: 11 } },
                h('div', { style: S.mono }, `${row.at} · ${row.account ?? '未登录'} · ${row.id}`),
                h('div', { style: S.dim }, `${(row.payload?.summary ?? '').slice(0, 80)}${row.payload?.error ? ` — ${String(row.payload.error).slice(0, 120)}` : ''}`)
              )
            )
          )
    )
  );
}

export function UsersBody({ ctx, initialSection = 'people' }) {
  const { t, actions, viewer } = ctx;
  const accounts = useSlice('accounts');
  const feedback = useSlice('feedback');
  const caps = useSlice('caps');
  const projects = useSlice('projects');
  const notify = useSlice('notify');
  const [section, setSection] = useState(initialSection);

  // Double guard: regular members and member-preview mode never see admin governance.
  if (!viewer?.admin || viewer?.member) return null;

  const pendingCount = (accounts.rows ?? []).filter((r) => r.status === 'pending').length;
  const nav = [
    { id: 'people', label: t('usersSecPeople'), badge: pendingCount },
    { id: 'system', label: t('usersSecSystem'), badge: 0 },
  ];

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
    h(
      'div',
      { style: { display: 'flex', gap: 6, flexWrap: 'wrap', borderBottom: `1px solid ${C.line}`, paddingBottom: 8 } },
      nav.map((item) =>
        h(
          'button',
          {
            key: item.id,
            type: 'button',
            className: 'sd-btn',
            onClick: () => setSection(item.id),
            style: {
              ...(section === item.id ? S.primary : S.btn),
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            },
          },
          item.label,
          item.badge > 0 ? h('span', { className: 'sd-num', style: S.pill(C.warn) }, String(item.badge)) : null
        )
      )
    ),
    section === 'people'
      ? h(PeopleWorkbench, { t, accounts, projects, caps, actions })
      : h(SystemOpsSection, { t, accounts, feedback, notify, actions })
  );
}

export const USERS = {
  id: 'users',
  needs: 'tab.users',
  label: (t) => t('tabUsers'),
  enter: (ctx) => {
    if (!ctx.viewer?.admin || ctx.viewer?.member) return;
    void ctx.actions.loadUsersOverview();
    void ctx.actions.loadCapsCatalog();
    void ctx.actions.loadNotifyConfig();
  },
  render: (ctx) => h(UsersBody, { ctx }),
};
