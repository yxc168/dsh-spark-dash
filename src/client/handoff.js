/**
 * One-click AI handoff helper (REQ-025).
 * Follows official DSH `ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })`
 * contract (verified against `ui-schedule/src/client/index.ts`), with graceful clipboard fallback
 * when running inside an older host without `uiWorkspace`.
 */

export function buildTodoAiPrompt(todo) {
  const lines = [];
  lines.push(`请帮我处理团队待办 #${todo.id}：${todo.title}`);
  if (todo.project_name) lines.push(`- 所属项目：${todo.project_name}${todo.org_name ? `（${todo.org_name}）` : ''}`);
  lines.push(`- 当前状态：${todo.status} · 优先级：${todo.priority || 'normal'} · 负责人：${todo.assignee}${todo.due_date ? ` · 截止：${todo.due_date}` : ''}`);
  if (todo.description) lines.push(`- 详细说明：\n${todo.description}`);
  if (todo.reply_text) lines.push(`- 已有回执：\n${todo.reply_text}`);
  const comments = Array.isArray(todo.comments) ? todo.comments : [];
  if (comments.length > 0) {
    lines.push('- 最近进度评论：');
    for (const c of comments.slice(-5)) {
      lines.push(`  · ${c.author}：${c.content}`);
    }
  }
  const atts = Array.isArray(todo.attachments) ? todo.attachments : [];
  if (atts.length > 0) {
    lines.push('- 附件清单（如需读取正文或表格，请调用 `team_attachment_read(kind="todo", id=<附件ID>)`）：');
    for (const a of atts) {
      lines.push(`  · #${a.id} ${a.filename} (${a.size ?? 0}B)`);
    }
  }
  lines.push('\n请先梳理执行步骤；完成后可使用 `team_todo_update` 提交回执或追加评论。');
  return lines.join('\n');
}

export function buildProjectItemAiPrompt(item, project) {
  const kindLabel = item.kind === 'bug' ? 'Bug 反馈' : '需求建议';
  const projName = item.project_name || project?.name || `#${item.project_id}`;
  const lines = [];
  lines.push(`请帮我分析并处理项目「${projName}」的${kindLabel} #${item.id}：${item.title}`);
  lines.push(`- 当前状态：${item.status} · 提报人：${item.creator}${item.synced_ref ? ` · 关联编号：${item.synced_ref}` : ''}`);
  if (item.content) lines.push(`- 详细描述：\n${item.content}`);
  if (item.resolution_note) lines.push(`- 处理说明：${item.resolution_note}`);
  const comments = Array.isArray(item.comments) ? item.comments : [];
  if (comments.length > 0) {
    lines.push('- 最近评论：');
    for (const c of comments.slice(-5)) {
      lines.push(`  · ${c.author}：${c.content}`);
    }
  }
  const atts = Array.isArray(item.attachments) ? item.attachments : [];
  if (atts.length > 0) {
    lines.push('- 附件清单（如需读取内容，请调用 `team_attachment_read(kind="project_item", id=<附件ID>)`）：');
    for (const a of atts) {
      lines.push(`  · #${a.id} ${a.filename} (${a.size ?? 0}B)`);
    }
  }
  lines.push('\n请评估方案；处理完可用 `team_project_item_update` 回写状态与结果说明。');
  return lines.join('\n');
}

export async function handOffToAi({ prompt, uiWorkspace, closePanel }) {
  if (typeof uiWorkspace?.startSession === 'function') {
    uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' });
    closePanel?.();
    return { ok: true, mode: 'session' };
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(prompt);
      return { ok: true, mode: 'clipboard' };
    }
  } catch {
    /* ignore clipboard permission error */
  }
  return { ok: false, mode: 'unsupported' };
}
