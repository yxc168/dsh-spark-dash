/**
 * AI Native team collaboration tools (REQ-016, REQ-017).
 *
 * Five flat, atomic tools registered into DeepSeek Harness so members can
 * discover authorized projects, resolve teammates, assign, inspect, work on,
 * and close team todos directly in chat — sharing the exact same gateway,
 * SQLite store, capability checks, project isolation, and audit log as the
 * panel's Todos tab.
 *
 *   team_projects      authorized projects (org, aliases, members with notes) + CST date/weekday
 *   team_members       visible active members (`username` + role/alias `note`) + CST date/weekday
 *   team_todo_list     query mine / created / all todos (optional project, keyword, assignee)
 *   team_todo_create   create one or many todos (dry-run preview unless `confirmed: true`)
 *   team_todo_update   change status / reassign / edit (incl. project), or delete (`confirmed: true`)
 */
import { gatewayCall as defaultGatewayCall, gatewayConfig as defaultGatewayConfig, sessionInfo as defaultSessionInfo } from "./gateway.js";

const text = (value) => [{ type: "text", text: String(value) }];

const NOT_SIGNED_IN = "尚未登录 Spark 账号，请先点击左侧「⚡ Spark」打开面板并登录账号后再使用团队待办工具。";

const STATUS_ZH = { open: "待处理", in_progress: "进行中", done: "已完成" };
const PRIORITY_ZH = { high: "高", normal: "普通", low: "低" };

function shapeUpstream(up) {
  if (!up || typeof up !== "object") return undefined;
  return {
    id: Number(up.id ?? 0),
    title: String(up.title ?? ""),
    assignee: String(up.assignee ?? ""),
    status: String(up.status ?? "open"),
    ...(up.due_date ? { due_date: String(up.due_date) } : {}),
    overdue: Boolean(up.overdue),
    ...(up.reply_text ? { reply_text: String(up.reply_text) } : {}),
    ...(up.reply_summary ? { reply_summary: String(up.reply_summary) } : {}),
    ...(up.replied_by ? { replied_by: String(up.replied_by) } : {}),
    ...(up.replied_at ? { replied_at: Number(up.replied_at) } : {}),
  };
}

function shapeTodo(item) {
  if (!item || typeof item !== "object") return {};
  const upstream = shapeUpstream(item.upstream);
  return {
    id: Number(item.id ?? 0),
    title: String(item.title ?? ""),
    description: String(item.description ?? ""),
    creator: String(item.creator ?? ""),
    assignee: String(item.assignee ?? ""),
    priority: String(item.priority ?? "normal"),
    status: String(item.status ?? "open"),
    ...(item.due_date ? { due_date: String(item.due_date) } : {}),
    ...(item.project_id != null ? { project_id: Number(item.project_id) } : {}),
    ...(item.project_name ? { project_name: String(item.project_name) } : {}),
    ...(item.org_name ? { org_name: String(item.org_name) } : {}),
    ...(item.depends_on != null ? { depends_on: Number(item.depends_on) } : {}),
    blocked: Boolean(item.blocked),
    upstream_overdue: Boolean(item.upstream_overdue),
    ...(upstream ? { upstream } : {}),
    ...(item.reply_text ? { reply_text: String(item.reply_text) } : {}),
    ...(item.reply_summary ? { reply_summary: String(item.reply_summary) } : {}),
    ...(item.replied_by ? { replied_by: String(item.replied_by) } : {}),
    ...(item.replied_at ? { replied_at: Number(item.replied_at) } : {}),
    ...(item.synced_ref ? { synced_ref: String(item.synced_ref) } : {}),
    overdue: Boolean(item.overdue),
    ...(item.created_at ? { created_at: Number(item.created_at) } : {}),
    ...(item.updated_at ? { updated_at: Number(item.updated_at) } : {}),
    ...(item.completed_at ? { completed_at: Number(item.completed_at) } : {}),
  };
}

function shapePreview(item) {
  if (!item || typeof item !== "object") return {};
  return {
    title: String(item.title ?? ""),
    assignee: String(item.assignee ?? ""),
    priority: String(item.priority ?? "normal"),
    description: String(item.description ?? ""),
    ...(item.due_date ? { due_date: String(item.due_date) } : {}),
    ...(item.project_id != null ? { project_id: Number(item.project_id) } : {}),
    ...(item.project_name ? { project_name: String(item.project_name) } : {}),
    ...(item.org_name ? { org_name: String(item.org_name) } : {}),
    ...(item.depends_on != null ? { depends_on: Number(item.depends_on) } : {}),
    ...(item.depends_on_index != null ? { depends_on_index: Number(item.depends_on_index) } : {}),
    ...(item.depends_on_title ? { depends_on_title: String(item.depends_on_title) } : {}),
  };
}

function formatTodoLine(item) {
  const st = STATUS_ZH[item.status] ?? item.status;
  const pri = PRIORITY_ZH[item.priority] ?? item.priority;
  const proj = item.project_name ? `【${item.project_name}】` : "";
  const due = item.due_date ? ` · 截止 ${item.due_date}${item.overdue ? " [已逾期]" : ""}` : "";
  const sync = item.synced_ref ? ` · 已同步 ${item.synced_ref}` : "";
  const wait = item.blocked && item.upstream
    ? `\n    等待前置：#${item.upstream.id} ${item.upstream.title}（${item.upstream.assignee}）${item.upstream_overdue ? " [前置已逾期]" : ""}`
    : item.upstream && item.upstream.status === "done"
      ? `\n    前置已完成：#${item.upstream.id} ${item.upstream.title}（${item.upstream.assignee}）`
      : "";
  const upReply = item.upstream && (item.upstream.reply_summary || item.upstream.reply_text)
    ? `\n    前置回执：${item.upstream.reply_summary ? `${item.upstream.reply_summary} | ` : ""}${String(item.upstream.reply_text || "").slice(0, 400)}`
    : "";
  const ownReply = item.reply_summary || item.reply_text
    ? `\n    回执：${item.reply_summary ? `${item.reply_summary} | ` : ""}${String(item.reply_text || "").slice(0, 400)}`
    : "";
  const desc = item.description ? `\n    说明：${item.description.slice(0, 200)}` : "";
  return `  #${item.id} ${proj}[${st}/${pri}] ${item.title} · 负责人 ${item.assignee} · 创建人 ${item.creator}${due}${sync}${wait}${upReply}${ownReply}${desc}`;
}

/**
 * Call the gateway with the current machine's signed-in session.
 * Session always takes precedence over admin token; when neither exists,
 * return an explicit sign-in prompt instead of failing silently.
 */
function makeCaller(deps = {}) {
  const gatewayCall = deps.gatewayCall ?? defaultGatewayCall;
  const sessionInfo = deps.sessionInfo ?? defaultSessionInfo;
  const gatewayConfig = deps.gatewayConfig ?? defaultGatewayConfig;

  return async function callGateway(route, payload = {}) {
    const session = sessionInfo();
    if (session?.token) return gatewayCall(route, payload, {});
    if (gatewayConfig()?.admin) return gatewayCall(route, payload, { admin: true });
    return { ok: false, status: 401, notSignedIn: true, error: NOT_SIGNED_IN };
  };
}

function normalizeDrafts(args) {
  const topProject = args?.project == null ? "" : String(args.project).trim();
  if (Array.isArray(args?.items) && args.items.length > 0) {
    return args.items.map((entry) => ({
      title: String(entry?.title ?? "").trim(),
      assignee: String(entry?.assignee ?? "").trim(),
      description: String(entry?.description ?? "").trim(),
      priority: String(entry?.priority ?? "normal").trim() || "normal",
      due_date: entry?.due_date == null ? "" : String(entry.due_date).trim(),
      project: entry?.project == null ? topProject : String(entry.project).trim(),
      depends_on: entry?.depends_on ?? null,
      depends_on_index: entry?.depends_on_index ?? null,
    }));
  }
  if (args?.title != null || args?.assignee != null) {
    return [
      {
        title: String(args?.title ?? "").trim(),
        assignee: String(args?.assignee ?? "").trim(),
        description: String(args?.description ?? "").trim(),
        priority: String(args?.priority ?? "normal").trim() || "normal",
        due_date: args?.due_date == null ? "" : String(args.due_date).trim(),
        project: topProject,
        depends_on: args?.depends_on ?? null,
        depends_on_index: null,
      },
    ];
  }
  return [];
}

function topoOrderDrafts(drafts) {
  const order = [];
  const state = new Map();
  const visit = (i) => {
    if (state.get(i) === 1) return null;
    if (state.get(i) === 0) return "批量条目中存在循环依赖";
    state.set(i, 0);
    const depIdx = drafts[i]?.depends_on_index;
    if (depIdx != null) {
      if (!Number.isInteger(depIdx) || depIdx < 0 || depIdx >= drafts.length || depIdx === i) {
        return `第 ${i + 1} 条的 depends_on_index 无效`;
      }
      const err = visit(depIdx);
      if (err) return err;
    }
    state.set(i, 1);
    order.push(i);
    return null;
  };
  for (let i = 0; i < drafts.length; i += 1) {
    const err = visit(i);
    if (err) return { order: null, error: err };
  }
  return { order, error: null };
}

/**
 * Build the five DSH tool definitions (kept separate from registration so tests
 * can inspect schemas and invoke execute/render directly).
 */
export function buildTeamTools(deps = {}) {
  const callGateway = makeCaller(deps);

  const teamProjectsTool = {
    name: "team_projects",
    description:
      "获取当前账号有权限参与的组织与项目列表（含项目 ID、名称、所属组织、简称别名 aliases、状态及项目参与成员 username/note），并附东八区当前日期与星期。按项目派活或查活前先调用本工具确认准确项目与该项目已授权成员。",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          today: { type: "string" },
          weekday: { type: "string" },
          timezone: { type: "string" },
          projects: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "integer" },
                org_id: { type: "integer" },
                org_name: { type: "string" },
                name: { type: "string" },
                aliases: { type: "string" },
                description: { type: "string" },
                status: { type: "string" },
                members: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      username: { type: "string" },
                      note: { type: "string" },
                    },
                  },
                },
              },
            },
          },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.ok) return text(`获取项目列表失败：${value.error || "未知错误"}`);
        const header = `当前日期：${value.today || "—"} ${value.weekday || ""}（${value.timezone || "Asia/Shanghai"}）`;
        const rows = (value.projects ?? []).map((p) => {
          const alias = p.aliases ? ` · 别名：${p.aliases}` : "";
          const st = p.status === "archived" ? " [已归档]" : "";
          const mems = (p.members ?? []).map((m) => (m.note ? `${m.username}(${m.note})` : m.username)).join("、") || "无成员";
          return `  - #${p.id} [${p.org_name}] ${p.name}${st}${alias}\n    成员：${mems}`;
        });
        return text([header, `可见项目（${rows.length} 个）：`, ...(rows.length ? rows : ["  （暂无已授权项目）"])].join("\n"));
      },
    },
    timeoutMs: 20_000,
    async execute() {
      const res = await callGateway("/v1/op/projects", {});
      if (!res?.ok) {
        return { ok: false, today: "", weekday: "", timezone: "", projects: [], error: String(res?.error || "failed to load projects") };
      }
      const projects = (res.projects ?? []).map((p) => ({
        id: Number(p.id ?? 0),
        org_id: Number(p.org_id ?? 0),
        org_name: String(p.org_name ?? ""),
        name: String(p.name ?? ""),
        aliases: String(p.aliases ?? ""),
        description: String(p.description ?? ""),
        status: String(p.status ?? "active"),
        members: (p.members ?? []).map((m) => ({ username: String(m.username ?? ""), note: String(m.note ?? "") })),
      }));
      return {
        ok: true,
        today: String(res.today ?? ""),
        weekday: String(res.weekday ?? ""),
        timezone: String(res.timezone ?? "Asia/Shanghai"),
        projects,
        error: "",
      };
    },
  };

  const teamMembersTool = {
    name: "team_members",
    description:
      "获取当前账号可见的已激活团队成员列表（含账号名 username 与岗位/称呼别名 note；普通成员仅见同项目协作成员）以及东八区（Asia/Shanghai）当前日期与星期。当用户提到昵称、岗位或相对日期（如“明天”“下周五”）时先调用本工具。",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          today: { type: "string" },
          weekday: { type: "string" },
          timezone: { type: "string" },
          members: {
            type: "array",
            items: {
              type: "object",
              properties: {
                username: { type: "string" },
                note: { type: "string" },
              },
            },
          },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.ok) return text(`获取成员列表失败：${value.error || "未知错误"}`);
        const header = `当前日期：${value.today || "—"} ${value.weekday || ""}（${value.timezone || "Asia/Shanghai"}）`;
        const rows = (value.members ?? []).map((m) => `  - ${m.username}${m.note ? `（${m.note}）` : ""}`);
        return text([header, `可见成员（${rows.length} 人）：`, ...(rows.length ? rows : ["  （暂无可见成员）"])].join("\n"));
      },
    },
    timeoutMs: 20_000,
    async execute() {
      const res = await callGateway("/v1/op/members", {});
      if (!res?.ok) {
        return { ok: false, today: "", weekday: "", timezone: "", members: [], error: String(res?.error || "failed to load members") };
      }
      const directory = Array.isArray(res.directory)
        ? res.directory.map((row) => ({ username: String(row.username ?? ""), note: String(row.note ?? "") }))
        : (res.members ?? []).map((name) => ({ username: String(name), note: "" }));
      return {
        ok: true,
        today: String(res.today ?? ""),
        weekday: String(res.weekday ?? ""),
        timezone: String(res.timezone ?? "Asia/Shanghai"),
        members: directory,
        error: "",
      };
    },
  };

  const teamTodoListTool = {
    name: "team_todo_list",
    description:
      "查询团队待办事项。可按视角（mine=指派给我、created=我发起的、all=团队全部[仅管理员或主管在已授权项目内]）、状态（open/done/all）、项目（ID/名称/别名/none=未归类）以及可选关键词或负责人筛选。",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        scope: { type: "string", enum: ["mine", "created", "all"], description: "视角：mine（默认，指派给我）、created（我发起的）、all（团队全部，需权限）。" },
        status: { type: "string", enum: ["open", "done", "all"], description: "状态筛选：open（默认，未完成）、done（已完成）、all（全部）。" },
        project: { type: "string", description: "可选项目筛选：项目 ID、项目名、简称别名，或传 none 表示仅看未归类。" },
        keyword: { type: "string", description: "可选关键词，按标题或说明过滤。" },
        assignee: { type: "string", description: "可选负责人账号名过滤（在当前视角权限范围内生效）。" },
        include_replies: { type: "boolean", description: "是否附带待办及前置待办的回执原文与摘要（默认 true）。" },
        unsynced_only: { type: "boolean", description: "设为 true 仅返回尚未回写 synced_ref 的待办，便于需求池去重同步。" },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          scope: { type: "string" },
          status: { type: "string" },
          count: { type: "integer" },
          myOpenCount: { type: "integer" },
          myOverdueCount: { type: "integer" },
          todos: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "integer" },
                title: { type: "string" },
                description: { type: "string" },
                creator: { type: "string" },
                assignee: { type: "string" },
                priority: { type: "string" },
                status: { type: "string" },
                due_date: { type: "string" },
                project_id: { type: "integer" },
                project_name: { type: "string" },
                org_name: { type: "string" },
                depends_on: { type: "integer" },
                blocked: { type: "boolean" },
                upstream_overdue: { type: "boolean" },
                upstream: { type: "object" },
                reply_text: { type: "string" },
                reply_summary: { type: "string" },
                replied_by: { type: "string" },
                replied_at: { type: "integer" },
                synced_ref: { type: "string" },
                overdue: { type: "boolean" },
                created_at: { type: "integer" },
                updated_at: { type: "integer" },
                completed_at: { type: "integer" },
              },
            },
          },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.ok) return text(`查询待办失败：${value.error || "未知错误"}`);
        const scopeLabel = value.scope === "all" ? "团队全部" : value.scope === "created" ? "我发起的" : "指派给我";
        const statusLabel = value.status === "done" ? "已完成" : value.status === "all" ? "全部" : "未完成";
        const head = `待办列表（${scopeLabel} · ${statusLabel} · 共 ${value.count} 条；我的未完成 ${value.myOpenCount} 条${value.myOverdueCount > 0 ? `，已逾期 ${value.myOverdueCount} 条` : ""}）`;
        if (!value.todos?.length) return text(`${head}\n  （无匹配待办）`);
        return text([head, ...value.todos.map(formatTodoLine)].join("\n"));
      },
    },
    timeoutMs: 20_000,
    async execute(args) {
      const scope = ["mine", "created", "all"].includes(args?.scope) ? args.scope : "mine";
      const status = ["open", "done", "all"].includes(args?.status) ? args.status : "open";
      const payload = {
        action: "list",
        scope,
        status,
        include_replies: args?.include_replies !== false,
        ...(args?.unsynced_only === true ? { unsynced_only: true } : {}),
        ...(args?.project ? { project: String(args.project).trim() } : {}),
        ...(args?.keyword ? { keyword: String(args.keyword).trim() } : {}),
        ...(args?.assignee ? { assignee: String(args.assignee).trim() } : {}),
      };
      const res = await callGateway("/v1/op/todos", payload);
      if (!res?.ok) {
        return {
          ok: false,
          scope,
          status,
          count: 0,
          myOpenCount: 0,
          myOverdueCount: 0,
          todos: [],
          error: String(res?.error || "failed to list todos"),
        };
      }
      const todos = (res.todos ?? []).map(shapeTodo);
      return {
        ok: true,
        scope,
        status,
        count: todos.length,
        myOpenCount: Number(res.summary?.myOpenCount ?? 0),
        myOverdueCount: Number(res.summary?.myOverdueCount ?? 0),
        todos,
        error: "",
      };
    },
  };

  const teamTodoCreateTool = {
    name: "team_todo_create",
    description:
      "创建并指派团队待办（支持单条顶层参数，或通过 items 批量派发多条，可选关联 project）。【强制安全规则】未获得用户明确确认前禁止传 confirmed=true！默认不传 confirmed（或 false）时仅执行干跑校验（检查项目权限、负责人是否在该项目内及日期格式）并返回待确认预览清单，不会写库；你必须先将全部待确认条目展示给用户、获得同意后再以 confirmed=true 调用落库。",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        title: { type: "string", description: "单条任务标题（必填，≤120字）。批量创建时改用 items。" },
        assignee: { type: "string", description: "单条任务负责人账号名（须为项目已授权成员）。" },
        project: { type: "string", description: "可选所属项目（项目 ID、名称或别名）；省略为未归类。" },
        description: { type: "string", description: "可选详细说明（≤2000字）。" },
        priority: { type: "string", enum: ["high", "normal", "low"], description: "优先级：high / normal（默认）/ low。" },
        due_date: { type: "string", description: "可选截止日期，格式 YYYY-MM-DD。" },
        depends_on: { type: "integer", description: "可选前置待办 ID（须同项目；前置未完成时软锁标注等待，不阻断手动提前开始）。" },
        items: {
          type: "array",
          description: "批量派发数组：一句话涉及多人或多条任务时传入，一次性预览并一起确认；支持 depends_on_index 指向同批前置条目序号（0-based）。",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["title", "assignee"],
            properties: {
              title: { type: "string" },
              assignee: { type: "string" },
              project: { type: "string" },
              description: { type: "string" },
              priority: { type: "string", enum: ["high", "normal", "low"] },
              due_date: { type: "string" },
              depends_on: { type: "integer" },
              depends_on_index: { type: "integer" },
            },
          },
        },
        confirmed: {
          type: "boolean",
          description: "是否已获用户明确确认。未确认前必须为 false（或不传），仅返回预览不落库；用户同意后再传 true 正式写入。",
        },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          dryRun: { type: "boolean" },
          needsConfirmation: { type: "boolean" },
          preview: {
            type: "array",
            items: {
              type: "object",
              properties: {
                title: { type: "string" },
                assignee: { type: "string" },
                priority: { type: "string" },
                description: { type: "string" },
                due_date: { type: "string" },
                project_id: { type: "integer" },
                project_name: { type: "string" },
                org_name: { type: "string" },
              },
            },
          },
          created: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "integer" },
                title: { type: "string" },
                description: { type: "string" },
                creator: { type: "string" },
                assignee: { type: "string" },
                priority: { type: "string" },
                status: { type: "string" },
                due_date: { type: "string" },
                project_id: { type: "integer" },
                project_name: { type: "string" },
                org_name: { type: "string" },
                depends_on: { type: "integer" },
                blocked: { type: "boolean" },
                upstream_overdue: { type: "boolean" },
                upstream: { type: "object" },
                reply_text: { type: "string" },
                reply_summary: { type: "string" },
                replied_by: { type: "string" },
                replied_at: { type: "integer" },
                synced_ref: { type: "string" },
                overdue: { type: "boolean" },
              },
            },
          },
          errors: { type: "array", items: { type: "string" } },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.ok) {
          const lines = [`创建待办校验/执行失败：${value.error || "请检查参数"}`];
          for (const err of value.errors ?? []) lines.push(`  - ${err}`);
          return text(lines.join("\n"));
        }
        if (value.dryRun) {
          const lines = [`待确认预览（共 ${value.preview.length} 条，尚未写入数据库）：`];
          value.preview.forEach((item, idx) => {
            const proj = item.project_name ? `【${item.project_name}】` : "【未归类】";
            const pri = PRIORITY_ZH[item.priority] ?? item.priority;
            const due = item.due_date ? ` · 截止 ${item.due_date}` : "";
            const dep = item.depends_on != null
              ? ` · 依赖 #${item.depends_on}${item.depends_on_title ? `(${item.depends_on_title})` : ""}`
              : item.depends_on_index != null
                ? ` · 依赖第 ${item.depends_on_index + 1} 条${item.depends_on_title ? `(${item.depends_on_title})` : ""}`
                : "";
            const desc = item.description ? ` · 说明：${item.description.slice(0, 120)}` : "";
            lines.push(`  ${idx + 1}. ${proj}[${pri}] ${item.title} → 负责人：${item.assignee}${due}${dep}${desc}`);
          });
          lines.push("请先向用户展示以上预览并征得确认，再以 confirmed=true 调用落库。");
          return text(lines.join("\n"));
        }
        const lines = [`已正式创建 ${value.created.length} 条待办：`];
        for (const item of value.created) lines.push(formatTodoLine(item));
        return text(lines.join("\n"));
      },
    },
    timeoutMs: 30_000,
    async execute(args) {
      const drafts = normalizeDrafts(args);
      if (drafts.length === 0) {
        return { ok: false, dryRun: true, needsConfirmation: false, preview: [], created: [], errors: ["缺少待办内容（请提供 title+assignee 或 items）"], error: "缺少待办内容" };
      }

      const { order, error: topoErr } = topoOrderDrafts(drafts);
      if (topoErr) {
        return { ok: false, dryRun: !args?.confirmed, needsConfirmation: false, preview: [], created: [], errors: [topoErr], error: topoErr };
      }

      const confirmed = args?.confirmed === true;
      const preview = [];
      const errors = [];

      // Always dry-run validate every item through the gateway first so both
      // preview mode and confirmed batch mode never leave partial writes.
      for (let i = 0; i < drafts.length; i += 1) {
        const draft = drafts[i];
        const check = await callGateway("/v1/op/todos", {
          action: "create",
          dryRun: true,
          title: draft.title,
          assignee: draft.assignee,
          description: draft.description,
          priority: draft.priority,
          due_date: draft.due_date,
          ...(draft.project ? { project: draft.project } : {}),
          ...(draft.depends_on != null ? { depends_on: draft.depends_on } : {}),
        });
        if (!check?.ok) {
          if (check?.notSignedIn || check?.status === 401 || check?.status === 403) {
            return {
              ok: false,
              dryRun: !confirmed,
              needsConfirmation: false,
              preview: [],
              created: [],
              errors: [String(check.error || "无权限")],
              error: String(check.error || "无权限"),
            };
          }
          errors.push(`第 ${i + 1} 条（${draft.title || "未命名"}）：${check?.error || "校验失败"}`);
        } else {
          const prev = shapePreview({
            ...(check.preview ?? draft),
            ...(draft.depends_on_index != null
              ? { depends_on_index: draft.depends_on_index, depends_on_title: drafts[draft.depends_on_index]?.title }
              : {}),
          });
          preview.push(prev);
        }
      }

      if (errors.length === 0) {
        for (let i = 0; i < drafts.length; i += 1) {
          const depIdx = drafts[i].depends_on_index;
          if (depIdx != null && (preview[i]?.project_id ?? null) !== (preview[depIdx]?.project_id ?? null)) {
            errors.push(`第 ${i + 1} 条的前置依赖须属于同一项目`);
          }
        }
      }

      if (errors.length > 0) {
        return {
          ok: false,
          dryRun: !confirmed,
          needsConfirmation: false,
          preview,
          created: [],
          errors,
          error: errors.join("；"),
        };
      }

      if (!confirmed) {
        return {
          ok: true,
          dryRun: true,
          needsConfirmation: true,
          preview,
          created: [],
          errors: [],
          error: "",
        };
      }

      const createdByIdx = new Map();
      for (const i of order) {
        const draft = drafts[i];
        const resolvedDep = draft.depends_on_index != null ? createdByIdx.get(draft.depends_on_index)?.id : draft.depends_on;
        const res = await callGateway("/v1/op/todos", {
          action: "create",
          title: draft.title,
          assignee: draft.assignee,
          description: draft.description,
          priority: draft.priority,
          due_date: draft.due_date,
          ...(draft.project ? { project: draft.project } : {}),
          ...(resolvedDep != null ? { depends_on: resolvedDep } : {}),
        });
        if (!res?.ok) {
          errors.push(`第 ${i + 1} 条写入失败：${res?.error || "未知错误"}`);
          return {
            ok: false,
            dryRun: false,
            needsConfirmation: false,
            preview: [],
            created: [...createdByIdx.values()],
            errors,
            error: errors.join("；"),
          };
        }
        createdByIdx.set(i, shapeTodo(res.todo));
      }
      const created = drafts.map((_, idx) => createdByIdx.get(idx));

      return {
        ok: true,
        dryRun: false,
        needsConfirmation: false,
        preview: [],
        created,
        errors: [],
        error: "",
      };
    },
  };

  const teamTodoUpdateTool = {
    name: "team_todo_update",
    description:
      "更新或删除已有团队待办：改状态（open/in_progress/done）、转派负责人（assignee）、修改所属项目（project）/标题/说明/优先级/截止日，或删除（delete=true）。【删除安全规则】删除操作必须先征得用户确认，未传 confirmed=true 时不会执行删除。所有写权限与项目隔离由网关强制校验。",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "integer", description: "待办 ID（可先通过 team_todo_list 查出）。" },
        status: { type: "string", enum: ["open", "in_progress", "done"], description: "新状态：open / in_progress / done。" },
        assignee: { type: "string", description: "转派给新的负责人账号名（须已授权该项目）。" },
        project: { type: "string", description: "修改所属项目（项目 ID/名称/别名，或传 none 清空；仅创建人或管理员）。" },
        title: { type: "string", description: "修改标题（仅创建人或管理员）。" },
        description: { type: "string", description: "修改详细说明（仅创建人或管理员）。" },
        priority: { type: "string", enum: ["high", "normal", "low"], description: "修改优先级（仅创建人或管理员）。" },
        due_date: { type: "string", description: "修改截止日（YYYY-MM-DD，空字符串清空；仅创建人或管理员）。" },
        depends_on: { type: ["integer", "null"], description: "设置前置待办 ID，或传 null/0 手动解除依赖（负责人/创建人/管理员均可解除）。" },
        reply_text: { type: "string", description: "提交或追加回执原文（≤8000字，100%原样留档，可配合 status=done 一并完成）。" },
        reply_summary: { type: "string", description: "可选手工回执摘要（≤1000字）。" },
        synced_ref: { type: "string", description: "回写已同步到业务需求池的编号（如 REQ-021），用于防重复拉取。" },
        delete: { type: "boolean", description: "设为 true 表示删除该待办（仅创建人或管理员，须配合 confirmed=true）。" },
        confirmed: { type: "boolean", description: "仅在 delete=true 时必填 true 表示用户已确认删除。" },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          action: { type: "string" },
          id: { type: "integer" },
          dryRun: { type: "boolean" },
          needsConfirmation: { type: "boolean" },
          todo: {
            type: "object",
            properties: {
              id: { type: "integer" },
              title: { type: "string" },
              description: { type: "string" },
              creator: { type: "string" },
              assignee: { type: "string" },
              priority: { type: "string" },
              status: { type: "string" },
              due_date: { type: "string" },
              project_id: { type: "integer" },
              project_name: { type: "string" },
              org_name: { type: "string" },
              overdue: { type: "boolean" },
            },
          },
          message: { type: "string" },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.ok) return text(`操作待办 #${value.id} 失败：${value.error || "未知错误"}`);
        if (value.dryRun) return text(value.message || `待确认删除待办 #${value.id}，请先征得用户同意后再传 delete=true, confirmed=true。`);
        if (value.action === "delete") return text(`已删除待办 #${value.id}。`);
        return text(`已更新待办：\n${formatTodoLine(value.todo)}`);
      },
    },
    timeoutMs: 20_000,
    async execute(args) {
      const id = Number(args?.id);
      if (!Number.isInteger(id) || id <= 0) {
        return { ok: false, action: "update", id: 0, dryRun: false, needsConfirmation: false, todo: {}, message: "", error: "待办 id 必须是正整数" };
      }

      if (args?.delete === true) {
        if (args?.confirmed !== true) {
          return {
            ok: true,
            action: "delete",
            id,
            dryRun: true,
            needsConfirmation: true,
            todo: {},
            message: `即将删除待办 #${id}（尚未执行），请先向用户确认，同意后再以 delete=true 且 confirmed=true 调用。`,
            error: "",
          };
        }
        const res = await callGateway("/v1/op/todos", { action: "delete", id });
        if (!res?.ok) {
          return { ok: false, action: "delete", id, dryRun: false, needsConfirmation: false, todo: {}, message: "", error: String(res?.error || "删除失败") };
        }
        return { ok: true, action: "delete", id, dryRun: false, needsConfirmation: false, todo: {}, message: `已删除待办 #${id}`, error: "" };
      }

      const payload = { action: "update", id };
      for (const field of ["status", "assignee", "project", "title", "description", "priority", "due_date", "reply_text", "reply_summary", "synced_ref"]) {
        if (args && Object.prototype.hasOwnProperty.call(args, field) && args[field] !== undefined) {
          payload[field] = args[field];
        }
      }
      if (args && Object.prototype.hasOwnProperty.call(args, "depends_on") && args.depends_on !== undefined) {
        payload.depends_on = args.depends_on;
      }
      const res = await callGateway("/v1/op/todos", payload);
      if (!res?.ok) {
        return { ok: false, action: "update", id, dryRun: false, needsConfirmation: false, todo: {}, message: "", error: String(res?.error || "更新失败") };
      }
      return {
        ok: true,
        action: "update",
        id,
        dryRun: false,
        needsConfirmation: false,
        todo: shapeTodo(res.todo),
        message: "updated",
        error: "",
      };
    },
  };

  return [teamProjectsTool, teamMembersTool, teamTodoListTool, teamTodoCreateTool, teamTodoUpdateTool];
}

export function registerTeamTools(ctx, deps = {}) {
  for (const tool of buildTeamTools(deps)) {
    ctx.tools.register(tool);
  }
}
