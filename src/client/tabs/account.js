/**
 * Account: for a member, their own identity, password and sign-out; for the
 * owner, the same plus pending approvals, the account list, signed-in devices,
 * the feedback inbox and creating another admin.
 */
import { bigNumber, h, useState } from '../core.js';
import { C, Card, Field, PasswordField, S, sectionEl } from '../ui.js';
import { useSlice } from '../state.js';

const noteLine = (note, style) => (note ? h('div', { style: { ...(style ?? {}), color: note.tone === 'ok' ? C.okc : C.bad } }, note.text) : null);

function SessionsSection({ t, accounts, actions }) {
  return sectionEl(
    t('signedInDevices'),
    accounts.sessions.length === 0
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
                    { type: 'button', style: S.btn, onClick: () => void actions.accountAct('sessions', { action: 'revoke', username: row.account }) },
                    t('kickOff')
                  )
                )
              )
            )
          )
        )
  );
}

/** The two secret inputs and the button: shared by the member card and the admin page. */
function PasswordFields({ t, accounts, actions }) {
  return h(
    'div',
    { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
    h(PasswordField, {
      label: t('currentPassword'),
      value: accounts.pwForm.current,
      onChange: (value) => actions.setPwForm({ current: value }),
      t,
      styles: S,
    }),
    h(PasswordField, {
      label: t('newPassword'),
      value: accounts.pwForm.next,
      onChange: (value) => actions.setPwForm({ next: value }),
      t,
      styles: S,
    }),
    h('button', { type: 'button', style: S.primary, onClick: () => void actions.changeMyPassword() }, t('changePassword'))
  );
}

function PasswordSection({ t, accounts, actions, session }) {
  if (!session?.ok) return null;
  return sectionEl(t('changePassword'), h(PasswordFields, { t, accounts, actions }), noteLine(accounts.pwNote, { marginTop: 6 }));
}

/** Personal remote MCP token & setup accordion (REQ-018), available to both members and admins. */
function McpAccessSection({ t, actions }) {
  const mcp = useSlice('mcp');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState('');
  const url = mcp.url || 'https://ai.cangjiyuncang.cn/spark-dash-gateway/mcp';
  const sample = JSON.stringify(
    {
      mcpServers: {
        'spark-team': {
          url,
          headers: { Authorization: 'Bearer <YOUR_MCP_TOKEN>' },
        },
      },
    },
    null,
    2
  );
  const copyText = (tag, value) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(value);
      }
      setCopied(tag);
    } catch {
      /* ignore */
    }
  };

  return h(
    Card,
    {
      title: t('mcpAccess'),
      badge: h(
        'span',
        { style: S.pill(mcp.active ? C.okc : C.dim) },
        mcp.active ? `${t('mcpTokenActive')}${mcp.prefix ? ` · ${mcp.prefix}` : ''}` : t('mcpTokenNone')
      ),
      description: t('mcpAccessHint'),
      style: { marginTop: 12, marginBottom: 14 },
      children: open
        ? [
            h(
              'div',
              { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
              h('span', { style: S.key }, t('mcpEndpoint')),
              h('code', { style: { ...S.mono, background: C.layer2, padding: '2px 6px', borderRadius: 4 } }, url)
            ),
            h(
              'div',
              { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn sd-btn-primary',
                  style: S.primary,
                  disabled: Boolean(mcp.busy),
                  onClick: () => void actions.rotateMcpToken(),
                },
                mcp.active ? t('mcpTokenRotate') : t('mcpTokenGenerate')
              ),
              mcp.active
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'sd-btn',
                      style: S.danger,
                      disabled: Boolean(mcp.busy),
                      onClick: () => void actions.revokeMcpToken(),
                    },
                    t('mcpTokenRevoke')
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn',
                  style: S.btn,
                  onClick: () => copyText('cfg', sample),
                },
                copied === 'cfg' ? t('mcpCopied') : t('mcpCopyConfig')
              )
            ),
            mcp.revealedToken
              ? h(
                  'div',
                  {
                    style: {
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: `1px solid ${C.warn}`,
                      background: C.layer2,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 6,
                    },
                  },
                  h('div', { style: { fontSize: 11.5, color: C.warn, fontWeight: 600 } }, t('mcpTokenOnceWarn')),
                  h(
                    'div',
                    { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
                    h('code', { style: { ...S.mono, wordBreak: 'break-all', flex: 1 } }, mcp.revealedToken),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'sd-btn',
                        style: S.btn,
                        onClick: () => copyText('tok', mcp.revealedToken),
                      },
                      copied === 'tok' ? t('mcpCopied') : t('mcpCopyToken')
                    )
                  )
                )
              : null,
            noteLine(mcp.note, { fontSize: 12 }),
            h('div', { style: { ...S.label, marginTop: 4 } }, t('mcpConfigSample')),
            h(
              'pre',
              {
                style: {
                  ...S.mono,
                  margin: 0,
                  padding: '8px 10px',
                  borderRadius: 6,
                  background: C.layer2,
                  overflowX: 'auto',
                  fontSize: 11.5,
                  lineHeight: 1.5,
                },
              },
              sample
            ),
          ]
        : null,
      footer: h(
        'button',
        {
          type: 'button',
          className: 'sd-btn',
          style: S.btn,
          onClick: () => setOpen(!open),
        },
        open ? t('mcpCollapse') : t('mcpExpand')
      ),
    }
  );
}

function SignInSection({ t, auth, actions }) {
  return sectionEl(
    t('signIn'),
    h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, '这台机器已有管理员令牌，可以直接管理；登录后改用你的账号身份（会话 30 天）。'),
    h(Field, { label: t('username'), value: auth.form.username, onChange: (value) => actions.setAuthForm({ username: value }) }),
    h(PasswordField, {
      label: t('password'),
      value: auth.form.password,
      onChange: (value) => actions.setAuthForm({ password: value }),
      t,
      styles: S,
    }),
    auth.error ? h('div', { style: { ...S.err, marginBottom: 8 } }, auth.error) : null,
    auth.note ? h('div', { style: { marginBottom: 8, color: C.okc, fontSize: 12 } }, auth.note) : null,
    h(
      'div',
      { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
      h('button', { type: 'button', style: S.primary, disabled: auth.busy, onClick: () => void actions.submitAuth() }, auth.mode === 'login' ? t('signIn') : t('signUp')),
      h(
        'button',
        { type: 'button', style: S.btn, onClick: () => actions.setAuthMode(auth.mode === 'login' ? 'register' : 'login') },
        auth.mode === 'login' ? t('signUp') : t('signIn')
      )
    )
  );
}

/** Capability ids are the gateway's vocabulary; the label is only the panel's. */
const capLabel = (t, cap) =>
  ({
    'tab.overview': t('capTabOverview'),
    'tab.todos': t('capTabTodos'),
    'tab.agents': t('capTabAgents'),
    'card.sites': t('capCardSites'),
    'action.agents.write': t('capWriteAgents'),
    'view.overview.metrics': t('capMetrics'),
    'todos.view_all': t('capTodosViewAll'),
  })[cap] ?? cap;

const chipStyle = (on) => (on ? { ...S.pill(C.brand), cursor: 'pointer' } : { ...S.pill(C.dim), opacity: 0.6, cursor: 'pointer' });

/**
 * Groups (REQ-003): the owner defines a permission set once and then toggles a
 * colleague into it from the account row — the assignment lives with the person,
 * the definition lives here.
 */
function GroupsSection({ t, groups, actions }) {
  const form = groups.form;
  return sectionEl(
    t('groups'),
    h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('groupsHint')),
    groups.rows.length === 0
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
            groups.rows.map((group) =>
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
                  h('button', { type: 'button', style: { ...S.btn, marginRight: 6 }, onClick: () => actions.editGroup(group) }, t('siteEdit')),
                  h(
                    'button',
                    // the base group is what an account falls back to; deleting it
                    // would silently strip every colleague
                    { type: 'button', style: S.btn, disabled: group.id === 'member', onClick: () => void actions.deleteGroup(group.id) },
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
            { key: cap, type: 'button', style: chipStyle(form.caps.includes(cap)), onClick: () => actions.toggleGroupCap(cap) },
            capLabel(t, cap)
          )
        )
      ),
      h(
        'div',
        { style: { display: 'flex', gap: 8 } },
        h('button', { type: 'button', style: S.primary, onClick: () => void actions.saveGroup() }, form.id ? t('groupSave') : t('groupAdd')),
        form.id
          ? h('button', { type: 'button', style: S.btn, onClick: () => actions.setGroupForm({ id: '', name: '', caps: [] }) }, t('cancel'))
          : null
      )
    ),
    noteLine(groups.note, { marginTop: 6 })
  );
}

/** Organizations & projects management (REQ-017): admin maintains orgs, projects, aliases and member access. */
function ProjectsSection({ t, projects, actions }) {
  const orgForm = projects.orgForm ?? { id: '', name: '' };
  const form = projects.form ?? { id: '', org_id: '', name: '', aliases: '', description: '', status: 'active' };
  const orgs = projects.orgs ?? [];
  const rows = projects.rows ?? [];

  return sectionEl(
    t('orgsAndProjects'),
    h('div', { style: { ...S.dim, marginBottom: 8, fontSize: 12 } }, t('orgsAndProjectsHint')),
    h(
      'div',
      { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 } },
      orgs.map((org) =>
        h(
          'span',
          { key: org.id, style: { ...S.pill(C.dim), display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 8px' } },
          h('span', null, org.name),
          orgs.length > 1
            ? h(
                'button',
                {
                  type: 'button',
                  style: { border: 'none', background: 'transparent', color: C.dim, cursor: 'pointer', padding: 0, fontSize: 11 },
                  title: t('orgDelete'),
                  onClick: () => void actions.deleteOrg(org.id),
                },
                '×'
              )
            : null
        )
      ),
      h('input', {
        type: 'text',
        className: 'sd-input',
        placeholder: t('orgName'),
        value: orgForm.name ?? '',
        onChange: (event) => actions.setOrgForm({ name: event.target.value }),
        style: { ...S.input, width: 160, padding: '3px 8px', fontSize: 12 },
      }),
      h(
        'button',
        {
          type: 'button',
          className: 'sd-btn',
          style: S.btn,
          disabled: !String(orgForm.name ?? '').trim(),
          onClick: () => void actions.saveOrg(),
        },
        orgForm.id ? t('orgSave') : t('orgAdd')
      )
    ),
    rows.length === 0
      ? h('div', { style: S.dim }, t('noProjects'))
      : h(
          'table',
          { style: S.table },
          h(
            'thead',
            null,
            h('tr', null, [t('projectOrg'), t('projectName'), t('projectAliases'), t('groupMembers'), t('status'), ''].map((label) => h('th', { key: label, style: S.th }, label)))
          ),
          h(
            'tbody',
            null,
            rows.map((project) =>
              h(
                'tr',
                { key: project.id },
                h('td', { style: S.td }, h('span', { style: S.dim }, project.org_name ?? '—')),
                h(
                  'td',
                  { style: S.td },
                  h('div', { style: S.mono }, project.name),
                  project.description ? h('div', { style: { ...S.dim, fontSize: 11 } }, project.description) : null
                ),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, fontSize: 11 } }, project.aliases || '—')),
                h('td', { style: S.td }, h('span', { style: { ...S.dim, fontSize: 11 } }, (project.members ?? []).map((m) => m.username).join('、') || '—')),
                h(
                  'td',
                  { style: S.td },
                  h('span', { style: S.pill(project.status === 'archived' ? C.dim : C.okc) }, project.status === 'archived' ? t('projectArchived') : t('projectActive'))
                ),
                h(
                  'td',
                  { style: { ...S.td, whiteSpace: 'nowrap' } },
                  h('button', { type: 'button', className: 'sd-btn', style: { ...S.btn, marginRight: 6 }, onClick: () => actions.editProject(project) }, t('siteEdit')),
                  h(
                    'button',
                    { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.toggleProjectStatus(project) },
                    project.status === 'archived' ? t('projectActivate') : t('projectArchive')
                  )
                )
              )
            )
          )
        ),
    h(
      'div',
      { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 10 } },
      h(
        'label',
        { style: { ...S.field, minWidth: 130, marginBottom: 8 } },
        h('span', { style: S.label }, t('projectOrg')),
        h(
          'select',
          {
            className: 'sd-input',
            style: S.input,
            value: form.org_id || (orgs[0] ? String(orgs[0].id) : ''),
            onChange: (event) => actions.setProjectForm({ org_id: event.target.value }),
          },
          orgs.map((org) => h('option', { key: org.id, value: String(org.id) }, org.name))
        )
      ),
      h(Field, { label: t('projectName'), value: form.name, onChange: (value) => actions.setProjectForm({ name: value }) }),
      h(Field, { label: t('projectAliases'), value: form.aliases, onChange: (value) => actions.setProjectForm({ aliases: value }) }),
      h(Field, { label: t('projectDesc'), value: form.description, onChange: (value) => actions.setProjectForm({ description: value }) }),
      h(
        'button',
        {
          type: 'button',
          className: 'sd-btn sd-btn-primary',
          style: { ...S.primary, marginBottom: 10 },
          disabled: !String(form.name ?? '').trim(),
          onClick: () => void actions.saveProject(),
        },
        form.id ? t('projectSave') : t('projectAdd')
      ),
      form.id
        ? h(
            'button',
            {
              type: 'button',
              className: 'sd-btn',
              style: { ...S.btn, marginBottom: 10 },
              onClick: () => actions.setProjectForm({ id: '', name: '', aliases: '', description: '', status: 'active' }),
            },
            t('cancel')
          )
        : null
    ),
    noteLine(projects.note, { marginTop: 6 })
  );
}

function MemberAccountBody({ ctx }) {
  const { t, actions } = ctx;
  const auth = useSlice('auth');
  const accounts = useSlice('accounts');
  const usage = useSlice('usage').data;

  // REQ-008 & REQ-014: one card holds everything a member came here for —
  // identity in the header, bill + password in the body, sign-out in the footer.
  const username = auth.session?.session?.username ?? '—';
  const role = auth.session?.session?.role ?? 'member';
  return h(
    'div',
    null,
    h('button', { type: 'button', className: 'sd-btn', style: { ...S.btn, marginBottom: 10 }, onClick: () => actions.openTab('overview') }, t('back')),
    h(Card, {
      title: username !== '—' ? username : t('account'),
      badge: h('span', { style: S.pill(C.dim) }, role),
      description: `${t('signedInAs')}：${username}（${role}）`,
      children: [
        h(
          'div',
          { style: { ...S.mono, fontSize: 12 } },
          `${t('tokensMine')}：prompt ${bigNumber(usage?.account?.usage?.prompt)} · ${t('genTokens')} ${bigNumber(usage?.account?.usage?.completion)} · ${t('requests')} ${usage?.account?.usage?.requests ?? 0}`
        ),
        h('div', { style: { ...S.h, margin: '8px 0 4px' } }, t('changePassword')),
        h(PasswordFields, { t, accounts, actions }),
        noteLine(accounts.pwNote, { marginTop: 4 }),
      ],
      // This button used to post a *login* with empty credentials: it passed a
      // "logout" argument to an action that took none. Signing out is its own
      // action now.
      footer: h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => void actions.signOut() }, t('signOut')),
    }),
    h(McpAccessSection, { t, actions }),
    h('div', { style: { ...S.dim, fontSize: 11, marginTop: 8 } }, t('memberAccountHint'))
  );
}

function AdminAccountBody({ ctx }) {
  const { t, actions } = ctx;
  const auth = useSlice('auth');
  const accounts = useSlice('accounts');
  const feedback = useSlice('feedback');
  const groups = useSlice('groups');
  const projects = useSlice('projects');
  const [noteEdit, setNoteEdit] = useState(null);
  const activeProjects = (projects.rows ?? []).filter((p) => p.status !== 'archived');
  const section = sectionEl;
  const pending = (accounts.rows ?? []).filter((row) => row.status === 'pending');

  return h(
    'div',
    null,
    h('button', { type: 'button', style: { ...S.btn, marginBottom: 10 }, onClick: () => actions.openTab('overview') }, t('back')),
    auth.session?.ok
      ? h('div', { style: { ...S.dim, marginBottom: 10, fontSize: 12 } }, `${t('signedInAs')}：${auth.session.session.username}（${auth.session.session.role}）`)
      : h(SignInSection, { t, auth, actions }),
    section(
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
                  { type: 'button', style: { ...S.primary, padding: '2px 10px' }, onClick: () => void actions.accountAct('accounts', { action: 'approve', username: row.username }) },
                  t('approve')
                ),
                h(
                  'button',
                  { type: 'button', style: { ...S.btn, padding: '2px 10px' }, onClick: () => void actions.accountAct('accounts', { action: 'reject', username: row.username }) },
                  t('reject')
                )
              )
            )
          )
    ),
    section(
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
                          {
                            type: 'button',
                            className: 'sd-btn',
                            style: { ...S.btn, padding: '2px 6px', fontSize: 11 },
                            onClick: () => setNoteEdit(null),
                          },
                          t('cancel')
                        )
                      )
                    : h(
                        'div',
                        { style: { display: 'flex', gap: 6, alignItems: 'center' } },
                        h('span', { style: row.note ? { fontSize: 12, color: C.text } : S.dim }, row.note || '—'),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'sd-btn',
                            style: { ...S.btn, padding: '1px 6px', fontSize: 11 },
                            onClick: () => setNoteEdit({ username: row.username, value: row.note ?? '' }),
                          },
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
                            {
                              key: group.id,
                              type: 'button',
                              style: chipStyle(on),
                              onClick: () => void actions.toggleMemberGroup(row.username, group.id),
                            },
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
                    : h(
                        'button',
                        {
                          type: 'button',
                          style: { ...S.btn, marginRight: 6 },
                          onClick: () => void actions.accountAct('accounts', { action: row.status === 'active' ? 'disable' : 'enable', username: row.username }),
                        },
                        row.status === 'active' ? t('disable') : t('enable')
                      ),
                  row.role === 'admin'
                    ? null
                    : h(
                        'button',
                        { type: 'button', style: { ...S.btn }, onClick: () => void actions.accountAct('accounts', { action: 'delete', username: row.username }) },
                        t('deleteAccount')
                      )
                )
              );
            })
        )
      )
    ),
    h(GroupsSection, { t, groups, actions }),
    h(ProjectsSection, { t, projects, actions }),
    h(SessionsSection, { t, accounts, actions }),
    section(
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
    ),
    section(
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
    h(McpAccessSection, { t, actions }),
    h(PasswordSection, { t, accounts, actions, session: auth.session })
  );
}

function AccountBody({ ctx }) {
  // A member sees only their own identity; the admin sections would 403 for them
  // and read as breakage.
  return ctx.viewer.member ? h(MemberAccountBody, { ctx }) : h(AdminAccountBody, { ctx });
}

export const ACCOUNT = {
  id: 'accounts',
  // Reached from the account chip, never from the tab rail.
  needs: null,
  label: (t) => t('account'),
  enter: (ctx) => {
    void ctx.actions.loadMcpToken();
    // A member's page is their own identity; the admin lists would 403 and only
    // clutter the audit log.
    if (!ctx.viewer.admin) return;
    void ctx.actions.loadAccounts();
    void ctx.actions.loadFeedback();
    void ctx.actions.loadGroups();
    void ctx.actions.loadAdminProjects();
  },
  render: (ctx) => h(AccountBody, { ctx }),
};
