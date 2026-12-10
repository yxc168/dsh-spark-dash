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

export function buildDeployAiPrompt({ url, plan = {}, preflight = null, kind = 'llm', stopFirst = false, stopper = null }) {
  const lines = [];
  lines.push(`请把 Spark 配方部署上线：${url}`);
  lines.push('');
  lines.push('按以下预设定稿执行，不要临场改口径：');
  lines.push('- 归口目录 ~/spark-deploy/<repo>；专属覆盖写 recipe/专属配置-NOT覆盖.txt，不改配方文件；');
  lines.push('- 镜像/权重只走国内源（hf-mirror、daocloud / ModelScope）；');
  lines.push('- 单机 TP=1；部署前先跑 preflight（内存 / 端口），有 blocker 就停并说明原因；');
  if (kind === 'small') lines.push('- 就绪：容器存在且 healthy，端口/健康端点按配方说明可用；');
  else lines.push('- 就绪必须同时满足：容器存在 + /v1/models 返回配方 served name + smoke 用该 model 并校验 model 字段；');
  lines.push(kind === 'small'
    ? '- 这是小服务配方（OCR / ASR / embedding 等，非大模型）：按配方 compose / start.sh 起容器，验收标准是容器 healthy、健康检查或端口可用，不是 /v1/models；'
    : '- 成功后把 dsh / zcode / hermes / mimo 的 provider 指向新 endpoint（旧配置留备份）；');
  lines.push('失败回滚，不要假成功。');
  if (stopFirst && stopper?.container) {
    lines.push(`- 用户已在面板确认：先停掉旧引擎「${stopper.model || stopper.container}」（容器 ${stopper.container}）再部署；直接执行，不要提问。`);
  } else {
    lines.push('- 不要使用 ask_user_question 等需要人工回答的工具：内存 / 端口不足时按预设处理；若必须停掉旧引擎而面板未授权，就停下并在报告里说明原因。');
  lines.push('- 镜像构建、权重下载等长步骤用 nohup 串成后台脚本并写状态文件（如 /tmp/deploy-<repo>.status）；会话即使被中断，脚本也要能继续到启动完成。');
  }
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

export function buildUpdateAiPrompt(model, { restart = false, kind = null } = {}) {
  const name = model?.servedModelName || model?.containerName || model?.id || '未知模型';
  const lines = [];
  lines.push(`请更新 Spark 上已部署的模型「${name}」${restart ? '并重启' : ''}。`);
  lines.push('');
  lines.push(`- 配方目录：${model?.dir ?? '未知'}`);
  lines.push(`- 容器：${model?.containerName ?? '未知'} · 端口：${model?.port ?? '未知'} · 当前状态：${model?.running ? '运行中' : '未运行'}`);
  lines.push(`- 镜像：${model?.image ?? '未知'}`);
  lines.push('');
  lines.push('按以下要求执行：');
  lines.push('- 先在配方目录里更新（git pull 或按配方说明同步），保留 .env / weights / 专属覆盖，不改配方文件；');
  lines.push('- 若配方变更需要重启引擎，先停旧容器再启动；内存 / 端口不足时按预设先停旧再起新；');
  const serviceKind = kind ?? model?.kind ?? 'llm';
  lines.push(serviceKind === 'small'
    ? '- 就绪：容器存在且 healthy，服务健康检查/端口按配方说明可用；'
    : '- 就绪必须满足：容器存在 + /v1/models 返回原 served name + smoke 用该 model 并校验响应 model 字段；');
  lines.push('- 完成后刷新模型列表，确认面板能扫到该模型；');
  lines.push('- 失败回滚到更新前的版本 / 配置，不要留下半截状态。');
  lines.push('');
  lines.push('完成后输出：更新内容、执行阶段、验收证据（容器 / model id / smoke）、回滚方式。');
  return lines.join('\n');
}

export function buildHealthCheckAiPrompt() {
  const lines = [];
  lines.push('请对 DGX Spark 做一次只读体检，不要停任何服务、不要改任何配置。');
  lines.push('');
  lines.push('检查项：');
  lines.push('- 调 spark_status 看容器、端点、agent 配置；');
  lines.push('- 通过 ssh 检查：docker ps 是否有异常/重启中的容器、ss -ltln 端口占用（8888 等）、MemAvailable、nvidia-smi 温度与显存、磁盘余量；');
  lines.push('- 检查 spark-dash-gateway 本地与公网 healthz，以及 dsh / zcode / hermes / mimo 的 provider 是否都指向当前运行模型。');
  lines.push('');
  lines.push('输出三部分：');
  lines.push('1) 总体结论（正常 / 有风险 / 异常）；');
  lines.push('2) 异常清单（现象、证据、影响）；');
  lines.push('3) 建议处置（按优先级，能自动修复的给出步骤，但不要执行）。');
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
