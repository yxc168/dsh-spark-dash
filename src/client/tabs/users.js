/**
 * Users (REQ-024 / REQ-028): admin-only visual point-and-click + drag-and-drop workbench.
 * 3 top-level sections:
 *   1. People & Access — left project/group drop buckets + right draggable member cards
 *      with inline note editing, tag removal, + chip picker, and batch point-and-click add.
 *   2. Permission Groups — capability switch card matrix + new group creator.
 *   3. Devices & System — active sessions, create admin, feedback inbox.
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

const chipStyle = (on) => (on ? { ...S.pill(C.brand), cursor: 'pointer' } : { ...S.pill(C.dim), opacity: 0.65, cursor: 'pointer' });

/** Pure filter helper for member cards (also covered by unit tests). */
export function filterUsersList(rows, { filter, search }) {
  const q = String(search || '').trim().toLowerCase();
  return (rows ?? []).filter((row) => {
    if (row.status === 'pending') return false;
    if (filter?.kind === 'disabled' && row.status !== 'disabled') return false;
    if (filter?.kind === 'project' && !(row.projects ?? []).map(Number).includes(Number(filter.id))) return false;
    if (filter?.kind === 'group') {
      if (row.role === 'admin' || !(row.groups ?? []).includes(filter.id)) return false;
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

function BucketItem({ active, over, label, sub, count, dropLabel, onClick, onDragOver, onDragLeave, onDrop }) {
  return h(
    'button',
    {
      type: 'button',
      className: 'sd-btn',
      onClick,
      onDragOver,
      onDragLeave,
      onDrop,
      style: {
        width: '100%',
        textAlign: 'left',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '7px 10px',
        borderRadius: 8,
        border: `1px ${over ? 'dashed' : 'solid'} ${over || active ? C.brand : C.line}`,
        background: over ? C.hover : active ? C.layer2 : 'transparent',
        color: C.text,
        cursor: 'pointer',
      },
    },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, width: '100%' } },
      h('span', { style: { fontSize: 12.5, fontWeight: active || over ? 600 : 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, label),
      h('span', { className: 'sd-num', style: { ...S.pill(active || over ? C.brand : C.dim), fontSize: 10.5 } }, String(count))
    ),
    over && dropLabel
      ? h('div', { style: { fontSize: 11, color: C.brand, fontWeight: 500 } }, `${dropLabel} ${label}`)
      : sub
        ? h('div', { style: { fontSize: 11, color: C.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, sub)
        : null
  );
}

function MemberCard({ row, t, activeProjects, groupRows, actions, onDragStartUser, onDragEndUser }) {
  const [editingNote, setEditingNote] = useState(false);
  const [noteVal, setNoteVal] = useState(row.note ?? '');
  const [addingChip, setAddingChip] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwVal, setPwVal] = useState('');
  const [confirmDel, setConfirmDel] = useState(false);

  const userProjIds = (row.projects ?? []).map(Number);
  const userProjects = activeProjects.filter((p) => userProjIds.includes(Number(p.id)));
  const unassignedProjects = activeProjects.filter((p) => !userProjIds.includes(Number(p.id)));
  const userGroupIds = row.groups ?? [];
  const userGroups = groupRows.filter((g) => userGroupIds.includes(g.id));
  const unassignedGroups = groupRows.filter((g) => !userGroupIds.includes(g.id));
  const totalTok = (row.usage?.prompt ?? 0) + (row.usage?.completion ?? 0);
  const initial = String(row.username || '?').slice(0, 1).toUpperCase();

  const commitNote = async () => {
    setEditingNote(false);
    if (String(noteVal ?? '').trim() !== String(row.note ?? '').trim()) {
      await actions.accountAct('accounts', { action: 'set-note', username: row.username, note: noteVal });
    }
  };

  return h(
    'div',
    {
      className: 'sd-card',
      draggable: true,
      onDragStart: (event) => {
        try {
          event.dataTransfer?.setData('text/plain', row.username);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
        } catch {
          /* ignore synthetic events */
        }
        onDragStartUser(row.username);
      },
      onDragEnd: () => onDragEndUser(),
      style: {
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '10px 12px',
        borderRadius: 10,
        border: `1px solid ${C.line}`,
        background: C.bg,
        cursor: 'grab',
      },
    },
    // Header
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 8 } },
      h('span', { title: t('usersDragHint'), style: { color: C.tertiary, fontSize: 12, userSelect: 'none' } }, '⋮⋮'),
      h(
        'span',
        {
          style: {
            width: 24,
            height: 24,
            borderRadius: '50%',
            background: row.role === 'admin' ? C.brand : C.layer2,
            color: row.role === 'admin' ? '#fff' : C.text,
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
      h('span', { style: { ...S.mono, fontWeight: 600, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.username),
      h('span', { style: S.pill(row.role === 'admin' ? C.brand : C.dim) }, row.role),
      h('span', {
        title: row.status,
        style: {
          marginLeft: 'auto',
          width: 7,
          height: 7,
          borderRadius: '50%',
          background: row.status === 'active' ? C.okc : C.dim,
          flexShrink: 0,
        },
      })
    ),
    // Sub-row: inline click-to-edit role/alias note + compact token figure
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 11.5 } },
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
            style: { ...S.input, padding: '2px 6px', fontSize: 11.5, flex: 1, minWidth: 0 },
          })
        : h(
            'button',
            {
              type: 'button',
              onClick: () => {
                setNoteVal(row.note ?? '');
                setEditingNote(true);
              },
              title: t('accountNote'),
              style: {
                border: 'none',
                background: 'transparent',
                padding: 0,
                color: row.note ? C.text : C.dim,
                fontSize: 11.5,
                cursor: 'pointer',
                textAlign: 'left',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            row.note || `+ ${t('accountNote')}`
          ),
      h('span', { className: 'sd-num', style: { ...S.dim, fontSize: 11, flexShrink: 0 } }, `${bigNumber(totalTok)} tok`)
    ),
    // Tag area: authorized projects & groups with direct × removal + inline + picker
    h(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' } },
      userProjects.map((project) =>
        h(
          'span',
          {
            key: `p-${project.id}`,
            style: { ...S.pill(C.brand), display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 },
          },
          h('span', null, project.name),
          h(
            'button',
            {
              type: 'button',
              'aria-label': `remove-${project.name}`,
              onClick: () => void actions.toggleMemberProject(row.username, project.id),
              style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, fontSize: 11, lineHeight: 1 },
            },
            '×'
          )
        )
      ),
      row.role !== 'admin'
        ? userGroups.map((group) =>
            h(
              'span',
              {
                key: `g-${group.id}`,
                style: { ...S.pill(C.dim), display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 },
              },
              h('span', null, group.name),
              h(
                'button',
                {
                  type: 'button',
                  'aria-label': `remove-${group.name}`,
                  onClick: () => void actions.toggleMemberGroup(row.username, group.id),
                  style: { border: 'none', background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, fontSize: 11, lineHeight: 1 },
                },
                '×'
              )
            )
          )
        : null,
      unassignedProjects.length > 0 || (row.role !== 'admin' && unassignedGroups.length > 0)
        ? h(
            'button',
            {
              type: 'button',
              className: 'sd-btn',
              onClick: () => setAddingChip(!addingChip),
              style: { ...S.btn, padding: '1px 6px', fontSize: 11, borderRadius: 999 },
            },
            t('usersAddChip')
          )
        : null
    ),
    // Inline + point-and-click chip picker
    addingChip
      ? h(
          'div',
          { style: { padding: '6px 8px', borderRadius: 8, background: C.layer2, display: 'flex', flexWrap: 'wrap', gap: 4 } },
          unassignedProjects.map((project) =>
            h(
              'button',
              {
                key: `add-p-${project.id}`,
                type: 'button',
                style: { ...S.pill(C.brand), opacity: 0.85, cursor: 'pointer', fontSize: 11 },
                onClick: async () => {
                  await actions.grantMemberProject(row.username, project.id);
                  setAddingChip(false);
                },
              },
              `+ ${project.name}`
            )
          ),
          row.role !== 'admin'
            ? unassignedGroups.map((group) =>
                h(
                  'button',
                  {
                    key: `add-g-${group.id}`,
                    type: 'button',
                    style: { ...S.pill(C.dim), cursor: 'pointer', fontSize: 11 },
                    onClick: async () => {
                      await actions.grantMemberGroup(row.username, group.id);
                      setAddingChip(false);
                    },
                  },
                  `+ ${group.name}`
                )
              )
            : null
        )
      : null,
    // Footer: low-frequency / destructive actions tucked under "More"
    row.role !== 'admin'
      ? h(
          'div',
          { style: { marginTop: 'auto', paddingTop: 4, borderTop: `1px solid ${C.line}`, display: 'flex', flexDirection: 'column', gap: 6 } },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
            h('span', { style: { ...S.dim, fontSize: 11 } }, row.status),
            h(
              'button',
              { type: 'button', className: 'sd-btn', style: { ...S.btn, padding: '1px 8px', fontSize: 11 }, onClick: () => { setMoreOpen(!moreOpen); setConfirmDel(false); setPwOpen(false); } },
              moreOpen ? t('cancel') : `${t('usersMoreActions')} ▾`
            )
          ),
          moreOpen
            ? h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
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
                { style: { display: 'flex', gap: 4, alignItems: 'center' } },
                h('input', {
                  type: 'text',
                  className: 'sd-input',
                  value: pwVal,
                  placeholder: t('resetPasswordPlaceholder'),
                  onChange: (e) => setPwVal(e.target.value),
                  style: { ...S.input, padding: '2px 6px', fontSize: 11, flex: 1, minWidth: 0 },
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
      : null
  );
}

function PeopleWorkbench({ t, accounts, groups, projects, actions }) {
  const [filter, setFilter] = useState({ kind: 'all', id: null });
  const [search, setSearch] = useState('');
  const [draggingUser, setDraggingUser] = useState('');
  const [overKey, setOverKey] = useState('');
  const [dropToast, setDropToast] = useState(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchSelected, setBatchSelected] = useState([]);

  const rows = accounts.rows ?? [];
  const pending = rows.filter((r) => r.status === 'pending');
  const nonPending = rows.filter((r) => r.status !== 'pending');
  const disabledCount = nonPending.filter((r) => r.status === 'disabled').length;
  const activeProjects = (projects.rows ?? []).filter((p) => p.status !== 'archived');
  const groupRows = groups.rows ?? [];

  const visibleMembers = filterUsersList(rows, { filter, search });

  const currentProject = filter.kind === 'project' ? activeProjects.find((p) => Number(p.id) === Number(filter.id)) : null;
  const currentGroup = filter.kind === 'group' ? groupRows.find((g) => g.id === filter.id) : null;
  const batchCandidates = currentProject
    ? nonPending.filter((r) => !(r.projects ?? []).map(Number).includes(Number(currentProject.id)))
    : currentGroup
      ? nonPending.filter((r) => r.role !== 'admin' && !(r.groups ?? []).includes(currentGroup.id))
      : [];

  const handleDropOn = (bucketKind, bucketId, bucketName) => async (event) => {
    event.preventDefault?.();
    setOverKey('');
    const fromTransfer = event.dataTransfer?.getData?.('text/plain') || '';
    const username = fromTransfer || draggingUser;
    setDraggingUser('');
    const toast = await applyBucketDrop({ username, bucketKind, bucketId, bucketName, actions, t });
    if (toast) setDropToast(toast);
  };

  return h(
    'div',
    null,
    h(PendingBanner, { t, pending, actions }),
    h(
      'div',
      { style: { display: 'flex', gap: 14, alignItems: 'flex-start' } },
      // Left rail: quick filters + project drop buckets + group drop buckets
      h(
        'div',
        { style: { width: 224, flexShrink: 0, display: 'flex', flexDirection: 'column', gap: 12 } },
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          h(BucketItem, {
            active: filter.kind === 'all',
            label: t('usersAllMembers'),
            count: nonPending.length,
            onClick: () => { setFilter({ kind: 'all', id: null }); setBatchOpen(false); },
          }),
          h(BucketItem, {
            active: filter.kind === 'disabled',
            label: t('usersDisabledMembers'),
            count: disabledCount,
            onClick: () => { setFilter({ kind: 'disabled', id: null }); setBatchOpen(false); },
          })
        ),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.dim, paddingLeft: 2 } }, t('usersProjectBuckets')),
          activeProjects.length === 0
            ? h('div', { style: { ...S.dim, fontSize: 11.5, paddingLeft: 2 } }, t('noProjects'))
            : activeProjects.map((project) => {
                const key = `p:${project.id}`;
                const count = nonPending.filter((r) => (r.projects ?? []).map(Number).includes(Number(project.id))).length;
                return h(BucketItem, {
                  key,
                  active: filter.kind === 'project' && Number(filter.id) === Number(project.id),
                  over: overKey === key,
                  label: project.name,
                  sub: project.org_name || '',
                  count,
                  dropLabel: t('usersDropToAdd'),
                  onClick: () => { setFilter({ kind: 'project', id: project.id }); setBatchOpen(false); setBatchSelected([]); },
                  onDragOver: (e) => { e.preventDefault?.(); if (overKey !== key) setOverKey(key); },
                  onDragLeave: () => { if (overKey === key) setOverKey(''); },
                  onDrop: handleDropOn('project', project.id, project.name),
                });
              })
        ),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.dim, paddingLeft: 2 } }, t('usersGroupBuckets')),
          groupRows.map((group) => {
            const key = `g:${group.id}`;
            const count = nonPending.filter((r) => r.role !== 'admin' && (r.groups ?? []).includes(group.id)).length;
            return h(BucketItem, {
              key,
              active: filter.kind === 'group' && filter.id === group.id,
              over: overKey === key,
              label: group.name,
              count,
              dropLabel: t('usersDropToAdd'),
              onClick: () => { setFilter({ kind: 'group', id: group.id }); setBatchOpen(false); setBatchSelected([]); },
              onDragOver: (e) => { e.preventDefault?.(); if (overKey !== key) setOverKey(key); },
              onDragLeave: () => { if (overKey === key) setOverKey(''); },
              onDrop: handleDropOn('group', group.id, group.name),
            });
          })
        )
      ),
      // Right main area: search + batch point-and-click add + draggable member card grid
      h(
        'div',
        { style: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 } },
        h(
          'div',
          { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' } },
          h('input', {
            type: 'text',
            className: 'sd-input',
            value: search,
            placeholder: t('usersSearchPlaceholder'),
            onChange: (e) => setSearch(e.target.value),
            style: { ...S.input, flex: 1, minWidth: 160, padding: '5px 10px', fontSize: 12.5 },
          }),
          currentProject || currentGroup
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn sd-btn-primary',
                  style: S.primary,
                  onClick: () => { setBatchOpen(!batchOpen); setBatchSelected([]); },
                },
                t('usersBatchAdd')
              )
            : null
        ),
        batchOpen && (currentProject || currentGroup)
          ? h(
              'div',
              { style: { padding: '10px 12px', borderRadius: 10, border: `1px solid ${C.brand}`, background: C.layer2, display: 'flex', flexDirection: 'column', gap: 8 } },
              h('div', { style: { fontSize: 12, fontWeight: 600 } }, `${t('usersBatchAdd')} → ${currentProject ? currentProject.name : currentGroup.name}`),
              batchCandidates.length === 0
                ? h('div', { style: S.dim }, t('usersNoMatches'))
                : h(
                    'div',
                    { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                    batchCandidates.map((cand) => {
                      const picked = batchSelected.includes(cand.username);
                      return h(
                        'button',
                        {
                          key: cand.username,
                          type: 'button',
                          style: chipStyle(picked),
                          onClick: () =>
                            setBatchSelected(picked ? batchSelected.filter((u) => u !== cand.username) : [...batchSelected, cand.username]),
                        },
                        `${picked ? '✓ ' : ''}${cand.username}${cand.note ? ` (${cand.note})` : ''}`
                      );
                    })
                  ),
              h(
                'div',
                { style: { display: 'flex', gap: 8 } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'sd-btn sd-btn-primary',
                    style: S.primary,
                    disabled: batchSelected.length === 0,
                    onClick: async () => {
                      await actions.batchGrantBucket(currentProject ? 'project' : 'group', currentProject ? currentProject.id : currentGroup.id, batchSelected);
                      setBatchSelected([]);
                      setBatchOpen(false);
                    },
                  },
                  `${t('usersBatchConfirm')} (${batchSelected.length})`
                ),
                h('button', { type: 'button', className: 'sd-btn', style: S.btn, onClick: () => setBatchOpen(false) }, t('cancel'))
              )
            )
          : null,
        h('div', { style: { ...S.dim, fontSize: 11.5 } }, t('usersDragHint')),
        noteLine(dropToast),
        noteLine(accounts.note),
        visibleMembers.length === 0
          ? h('div', { style: { ...S.dim, padding: '20px 0' } }, t('usersNoMatches'))
          : h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 10 } },
              visibleMembers.map((row) =>
                h(MemberCard, {
                  key: row.username,
                  row,
                  t,
                  activeProjects,
                  groupRows,
                  actions,
                  onDragStartUser: setDraggingUser,
                  onDragEndUser: () => { setDraggingUser(''); setOverKey(''); },
                })
              )
            )
      )
    )
  );
}

function GroupsMatrix({ t, groups, actions }) {
  const [creating, setCreating] = useState(false);
  const form = groups.form ?? { id: '', name: '', caps: [] };
  const rows = groups.rows ?? [];
  const catalog = groups.catalog ?? [];

  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
      h('div', { style: { ...S.dim, fontSize: 12 } }, t('groupsHint')),
      h(
        'button',
        {
          type: 'button',
          className: 'sd-btn sd-btn-primary',
          style: S.primary,
          onClick: () => {
            setCreating(!creating);
            actions.setGroupForm({ id: '', name: '', caps: [] });
          },
        },
        creating ? t('cancel') : t('usersNewGroup')
      )
    ),
    creating
      ? h(
          Card,
          {
            title: t('groupAdd'),
            children: [
              h(Field, { label: t('groupName'), value: form.name, onChange: (value) => actions.setGroupForm({ name: value }) }),
              h(
                'div',
                { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 } },
                catalog.map((cap) =>
                  h(
                    'button',
                    { key: cap, type: 'button', style: chipStyle((form.caps ?? []).includes(cap)), onClick: () => actions.toggleGroupCap(cap) },
                    capLabel(t, cap)
                  )
                )
              ),
            ],
            footer: h(
              'button',
              {
                type: 'button',
                className: 'sd-btn sd-btn-primary',
                style: S.primary,
                disabled: !String(form.name ?? '').trim(),
                onClick: async () => {
                  await actions.saveGroup();
                  setCreating(false);
                },
              },
              t('groupAdd')
            ),
          }
        )
      : null,
    noteLine(groups.note),
    rows.length === 0
      ? h('div', { style: S.dim }, t('noGroups'))
      : h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 12 } },
          rows.map((group) =>
            h(Card, {
              key: group.id,
              title: `${group.name} (${group.id})`,
              badge: h('span', { style: S.pill(C.dim) }, `${(group.members ?? []).length} ${t('groupMembers')}`),
              description: (group.members ?? []).length > 0 ? (group.members ?? []).join('、') : '—',
              children: [
                h(
                  'div',
                  { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  (catalog.length ? catalog : group.caps ?? []).map((cap) => {
                    const on = (group.caps ?? []).includes(cap);
                    return h(
                      'button',
                      {
                        key: cap,
                        type: 'button',
                        style: chipStyle(on),
                        onClick: () => void actions.toggleExistingGroupCap(group, cap),
                      },
                      `${on ? '✓ ' : ''}${capLabel(t, cap)}`
                    );
                  })
                ),
              ],
              footer: h(
                'button',
                {
                  type: 'button',
                  className: 'sd-btn',
                  style: S.btn,
                  disabled: group.id === 'member',
                  onClick: () => void actions.deleteGroup(group.id),
                },
                group.id === 'member' ? `🔒 ${t('groupDelete')}` : t('groupDelete')
              ),
            })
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
  const groups = useSlice('groups');
  const projects = useSlice('projects');
  const notify = useSlice('notify');
  const [section, setSection] = useState(initialSection);

  // Double guard: regular members and member-preview mode never see admin governance.
  if (!viewer?.admin || viewer?.member) return null;

  const pendingCount = (accounts.rows ?? []).filter((r) => r.status === 'pending').length;
  const nav = [
    { id: 'people', label: t('usersSecPeople'), badge: pendingCount },
    { id: 'groups', label: t('usersSecGroups'), badge: 0 },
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
      ? h(PeopleWorkbench, { t, accounts, groups, projects, actions })
      : section === 'groups'
        ? h(GroupsMatrix, { t, groups, actions })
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
    void ctx.actions.loadNotifyConfig();
  },
  render: (ctx) => h(UsersBody, { ctx }),
};
