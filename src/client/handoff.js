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

export function buildDeployAiPrompt({ url, plan = {}, preflight = null }) {
  const lines = [];
  lines.push(`请把 Spark 配方部署上线：${url}`);
  lines.push('');
  lines.push('按以下预设定稿执行，不要临场改口径：');
  lines.push('- 归口目录 ~/spark-deploy/<repo>；专属覆盖写 recipe/专属配置-NOT覆盖.txt，不改配方文件；');
  lines.push('- 镜像/权重只走国内源（hf-mirror、daocloud / ModelScope）；');
  lines.push('- 不压精度：int4 / GGUF 等有损量化拒绝，fp8 / int8 / bf16 允许；');
  lines.push('- 单机 TP=1；部署前先跑 preflight（内存 / 端口 / 精度），有 blocker 就停并说明原因；');
  lines.push('- 就绪必须同时满足：容器存在 + /v1/models 返回配方 served name + smoke 用该 model 并校验 model 字段；');
  lines.push('- 成功后把 dsh / zcode / hermes / mimo 的 provider 指向新 endpoint（旧配置留备份）；失败回滚，不要假成功。');
  lines.push('');
  if (plan?.model) {
    lines.push(`配方摘要：model=${plan.model} · served=${plan.servedModelName ?? '?'} · port=${plan.port ?? '?'} · image=${plan.image ?? '?'} · 最低内存=${plan.minAvailGiB ? `${plan.minAvailGiB} GiB` : '见配方'} · 量化=${plan.kvDtype || plan.kv || plan.quantization || '未声明'}`);
  }
  if (preflight) {
    const bits = [preflight.ok ? '可部署' : '不可部署'];
    if (preflight.blockers?.length) bits.push(`阻塞：${preflight.blockers.join('；')}`);
    if (preflight.warnings?.length) bits.push(`注意：${preflight.warnings.join('；')}`);
    lines.push(`preflight 结论：${bits.join(' · ')}`);
  }
  lines.push('');
  lines.push('完成后输出：改动清单、部署阶段与结果、验收证据（容器 / model id / smoke）、回滚方式。');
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
