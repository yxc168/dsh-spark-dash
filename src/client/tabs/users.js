/**
 * Users (REQ-024): admin-only top-level governance tab.
 * Pending registrations, member directory with role/alias note, capability group
 * chips, authorized project chips, enable/disable/reset-password/delete, group
 * definitions, online device sessions, create admin, and feedback inbox.
 * Hidden from regular members and member-preview mode.
 */
import { bigNumber, h, useState } from '../core.js';
import { C, Field, PasswordField, S, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

const noteLine = (note, style) => (note ? h('div', { style: { ...(style ?? {}), color: note.tone === 'ok' ? C.okc : C.bad } }, note.text) : null);

/** Capability ids are the gateway's vocabulary; the label is only the panel's. */
const capLabel = (t, cap) =>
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

const chipStyle = (on) => (on ? { ...S.pill(C.brand), cursor: 'pointer' } : { ...S.pill(C.dim), opacity: 0.6, cursor: 'pointer' });

function SessionsSection({ t, accounts, actions }) {
  return sectionEl(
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
                  h(
                    'button',
                    { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.accountAct('sessions', { action: 'revoke', username: row.account }) },
                    t('kickOff')
                  )
                )
              )
            )
          )
        )
  );
}

/**
 * Groups (REQ-003 / REQ-023): define a permission set once and toggle colleagues
 * into it from the account row.
 */
function GroupsSection({ t, groups, actions }) {
  const form = groups.form ?? { id: '', name: '', caps: [] };
  const rows = groups.rows ?? [];
  return sectionEl(
    t('groups'),
    h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('groupsHint')),
    rows.length === 0
      ? h('div', { style: S.dim }, t('noGroups'))
      : h(
          'table',
          { style: S.table },
          h(
            'thead',
            null,
            h('tr', null, [t('groupName'), t('groupCaps'), t('groupMembers'), ''].map((label) => h('th', { key: label, style: S.th }, label)))
          ),
          h(
            'tbody',
            null,
            rows.map((group) =>
              h(
                'tr',
                { key: group.id },
                h(
                  'td',
                  { style: S.td },
                  h('div', { style: S.mono }, group.name),
                  h('div', { style: { ...S.dim, fontSize: 11 } }, group.id)
                ),
                h(
                  'td',
                  { style: S.td },
                  (group.caps ?? []).length === 0
                    ? h('span', { style: S.dim }, '—')
                    : (group.caps ?? []).map((cap) => h('span', { key: cap, style: { ...S.pill(C.dim), marginRight: 4 } }, capLabel(t, cap)))
                ),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, fontSize: 11 } }, (group.members ?? []).join('、') || '—')),
                h(
                  'td',
                  { style: { ...S.td, whiteSpace: 'nowrap' } },
                  h('button', { type: 'button', className: 'sd-btn', style: { ...S.btn, marginRight: 6 }, onClick: () => actions.editGroup(group) }, t('siteEdit')),
                  h(
                    'button',
                    { type: 'button', className: 'sd-btn', style: S.btn, disabled: group.id === 'member', onClick: () => void actions.deleteGroup(group.id) },
                    t('groupDelete')
                  )
                )
              )
            )
          )
        ),
    h(
      'div',
      { style: { marginTop: 10 } },
      h(Field, { label: t('groupName'), value: form.name, onChange: (value) => actions.setGroupForm({ name: value }) }),
      h('div', { style: { ...S.label, marginBottom: 4 } }, t('groupCaps')),
      h(
        'div',
        { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
        (groups.catalog ?? []).map((cap) =>
          h(
            'button',
            { key: cap, type: 'button', style: chipStyle((form.caps ?? []).includes(cap)), onClick: () => actions.toggleGroupCap(cap) },
            capLabel(t, cap)
          )
        )
      ),
      h(
        'div',
        { style: { display: 'flex', gap: 8 } },
        h('button', { type: 'button', className: 'sd-btn sd-btn-primary', style: S.primary, onClick: () => void actions.saveGroup() }, form.id ? t('groupSave') : t('groupAdd')),
        form.id
          ? h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => actions.setGroupForm({ id: '', name: '', caps: [] }) }, t('cancel'))
          : null
      )
    ),
    noteLine(groups.note, { marginTop: 6 })
  );
}

function UsersBody({ ctx }) {
  const { t, actions, viewer } = ctx;
  const accounts = useSlice('accounts');
  const feedback = useSlice('feedback');
  const groups = useSlice('groups');
  const projects = useSlice('projects');
  const [noteEdit, setNoteEdit] = useState(null);
  const [pwReset, setPwReset] = useState(null);

  // Double guard: regular members and member-preview mode never see admin governance.
  if (!viewer?.admin || viewer?.member) return null;

  const activeProjects = (projects.rows ?? []).filter((p) => p.status !== 'archived');
  const pending = (accounts.rows ?? []).filter((row) => row.status === 'pending');

  return h(
    'div',
    null,
    sectionEl(
      t('pendingList'),
      pending.length === 0
        ? h('div', { style: S.dim }, t('noPending'))
        : h(
            'div',
            null,
            pending.map((row) =>
              h(
                'div',
                { key: row.username, style: { display: 'flex', gap: 10, alignItems: 'center', padding: '6px 0' } },
                h('span', { style: S.mono }, row.username),
                h('span', { style: { ...S.dim, fontSize: 11 } }, row.createdAt ? new Date(row.createdAt * 1000).toLocaleString() : ''),
                h('span', { style: { flex: 1 } }),
                h(
                  'button',
                  { type: 'button', className: 'sd-btn sd-btn-primary', style: { ...S.primary, padding: '2px 10px' }, onClick: () => void actions.accountAct('accounts', { action: 'approve', username: row.username }) },
                  t('approve')
                ),
                h(
                  'button',
                  { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 10px' }, onClick: () => void actions.accountAct('accounts', { action: 'reject', username: row.username }) },
                  t('reject')
                )
              )
            )
          )
    ),
    sectionEl(
      t('accounts'),
      h(
        'table',
        { style: S.table },
        h(
          'thead',
          null,
          h('tr', null, [t('username'), t('accountNote'), t('role'), t('groups'), t('authorizedProjects'), t('status'), t('tokensMine'), ''].map((label) => h('th', { key: label, style: S.th }, label)))
        ),
        h(
          'tbody',
          null,
          (accounts.rows ?? [])
            .filter((row) => row.status !== 'pending')
            .map((row) => {
              const editingThis = noteEdit && noteEdit.username === row.username;
              const resettingThis = pwReset && pwReset.username === row.username;
              return h(
                'tr',
                { key: row.username },
                h('td', { style: S.td }, h('span', { style: S.mono }, row.username)),
                h(
                  'td',
                  { style: S.td },
                  editingThis
                    ? h(
                        'div',
                        { style: { display: 'flex', gap: 4, alignItems: 'center' } },
                        h('input', {
                          type: 'text',
                          className: 'sd-input',
                          value: noteEdit.value,
                          placeholder: t('accountNotePlaceholder'),
                          onChange: (event) => setNoteEdit({ username: row.username, value: event.target.value }),
                          style: { ...S.input, padding: '2px 6px', fontSize: 11.5, minWidth: 110, width: 140 },
                        }),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'sd-btn sd-btn-primary',
                            style: { ...S.primary, padding: '2px 8px', fontSize: 11 },
                            onClick: async () => {
                              const nextNote = noteEdit.value;
                              setNoteEdit(null);
                              await actions.accountAct('accounts', { action: 'set-note', username: row.username, note: nextNote });
                            },
                          },
                          t('accountNoteSave')
                        ),
                        h(
                          'button',
                          { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 6px', fontSize: 11 }, onClick: () => setNoteEdit(null) },
                          t('cancel')
                        )
                      )
                    : h(
                        'div',
                        { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                        h('span', { style: row.note ? { fontSize: 12, color: C.text } : S.dim }, row.note || '—'),
                        h(
                          'button',
                          { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '1px 6px', fontSize: 11 }, onClick: () => setNoteEdit({ username: row.username, value: row.note ?? '' }) },
                          t('siteEdit')
                        )
                      )
                ),
                h('td', { style: S.td }, h('span', { style: S.dim }, row.role)),
                h(
                  'td',
                  { style: S.td },
                  row.role === 'admin'
                    ? h('span', { style: S.dim }, '全部')
                    : h(
                        'div',
                        { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
                        (groups.rows ?? []).map((group) => {
                          const on = (row.groups ?? []).includes(group.id);
                          return h(
                            'button',
                            { key: group.id, type: 'button', style: chipStyle(on), onClick: () => void actions.toggleMemberGroup(row.username, group.id) },
                            group.name
                          );
                        })
                      )
                ),
                h(
                  'td',
                  { style: S.td },
                  activeProjects.length === 0
                    ? h('span', { style: S.dim }, '—')
                    : h(
                        'div',
                        { style: { display: 'flex', gap: 4, flexWrap: 'wrap' } },
                        activeProjects.map((project) => {
                          const on = (row.projects ?? []).map(Number).includes(Number(project.id));
                          return h(
                            'button',
                            {
                              key: project.id,
                              type: 'button',
                              style: chipStyle(on),
                              title: project.org_name ? `${project.org_name} · ${project.name}` : project.name,
                              onClick: () => void actions.toggleMemberProject(row.username, project.id),
                            },
                            project.name
                          );
                        })
                      )
                ),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, color: row.status === 'active' ? C.okc : C.bad } }, row.status)),
                h('td', { style: S.td }, h('span', { style: S.mono }, `${bigNumber(row.usage?.prompt)} / ${bigNumber(row.usage?.completion)} · ${row.usage?.requests ?? 0}`)),
                h(
                  'td',
                  { style: { ...S.td, whiteSpace: 'nowrap' } },
                  row.role === 'admin'
                    ? h('span', { style: S.dim }, '—')
                    : resettingThis
                      ? h(
                          'div',
                          { style: { display: 'flex', gap: 4, alignItems: 'center' } },
                          h('input', {
                            type: 'text',
                            className: 'sd-input',
                            value: pwReset.password,
                            placeholder: t('resetPasswordPlaceholder'),
                            onChange: (event) => setPwReset({ username: row.username, password: event.target.value }),
                            style: { ...S.input, padding: '2px 6px', fontSize: 11.5, width: 130 },
                          }),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'sd-btn sd-btn-primary',
                              style: { ...S.primary, padding: '2px 8px', fontSize: 11 },
                              disabled: (pwReset.password ?? '').length < 8,
                              onClick: async () => {
                                const password = pwReset.password;
                                setPwReset(null);
                                await actions.accountAct('accounts', { action: 'reset-password', username: row.username, password });
                              },
                            },
                            t('resetPasswordSave')
                          ),
                          h('button', { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '2px 6px', fontSize: 11 }, onClick: () => setPwReset(null) }, t('cancel'))
                        )
                      : h(
                          'div',
                          { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'sd-btn',
                              style: S.btn,
                              onClick: () => void actions.accountAct('accounts', { action: row.status === 'active' ? 'disable' : 'enable', username: row.username }),
                            },
                            row.status === 'active' ? t('disable') : t('enable')
                          ),
                          h(
                            'button',
                            { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => setPwReset({ username: row.username, password: '' }) },
                            t('resetPassword')
                          ),
                          h(
                            'button',
                            { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.accountAct('accounts', { action: 'delete', username: row.username }) },
                            t('deleteAccount')
                          )
                        )
                )
              );
            })
        )
      ),
      noteLine(accounts.note, { marginTop: 6 })
    ),
    h(GroupsSection, { t, groups, actions }),
    h(SessionsSection, { t, accounts, actions }),
    sectionEl(
      t('createAdmin'),
      h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('createAdminHint')),
      h(
        'div',
        { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
        h(Field, { label: t('username'), value: accounts.form.username, onChange: (value) => actions.setAdminForm({ username: value }) }),
        h(PasswordField, {
          label: t('password'),
          value: accounts.form.password,
          onChange: (value) => actions.setAdminForm({ password: value }),
          t,
          styles: S,
        }),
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
                { key: row.id, style: { marginBottom: 8, padding: '6px 8px', borderRadius: 6, background: 'rgba(0,0,0,0.03)', fontSize: 11 } },
                h('div', { style: S.mono }, `${row.at} · ${row.account ?? '未登录'} · ${row.id}`),
                h('div', { style: S.dim }, `${(row.payload?.summary ?? '').slice(0, 80)}${row.payload?.error ? ` — ${String(row.payload.error).slice(0, 120)}` : ''}`)
              )
            )
          )
    )
  );
}

export const USERS = {
  id: 'users',
  needs: 'tab.users',
  label: (t) => t('tabUsers'),
  enter: (ctx) => {
    if (!ctx.viewer?.admin || ctx.viewer?.member) return;
    void ctx.actions.loadAccounts();
    void ctx.actions.loadFeedback();
    void ctx.actions.loadGroups();
    void ctx.actions.loadAdminProjects();
  },
  render: (ctx) => h(UsersBody, { ctx }),
};
