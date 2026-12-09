# 插件架构梳理（2026-12-08）

> 目的：回答「要不要做一次整体架构梳理」，并为「账号分组 → 卡片权限」预留位置。
> 结论先说：**要梳理，但不要一次性重写**。按下面三个阶段做，每一步都能单独发版、单独回退。

## 一、现在的样子

| 层 | 文件 | 规模 | 评价 |
|---|---|---:|---|
| 面板客户端 | `client.js` | 3,066 行 | 单文件：组件、状态、请求、i18n 全在一起；`SparkPage` 一个组件约 1,300 行，持有全部 tab 的状态 |
| 面板服务端 | `lib/panelApi.js` | 1,077 行 | 所有路由写在一个 `registerRoutes` 里；依赖的 `lib/*.js`（agents / catalog / deploy / manage …）本身分层清楚 |
| 授权网关 | `gateway/gateway.py` | 约 1,000 行 | 单文件部署在 Spark 上，合理，不建议拆 |
| 测试 | `test/*.test.js` | 23 个文件 | 服务端有真实单测；**客户端以源码正则断言为主**，UI 语义没有覆盖 |

## 二、已经暴露出来的问题（有证据）

1. **卡片样式曾经三份**：概览 KPI、公司网站、Agent 模型卡各写一套边框/圆角/内边距，视觉上已经出现不一致（本轮已统一为 `Card` / `CardGrid`）。
2. **角色判断散落**：`gw?.mode === 'member'` 原来出现 4 处，分散在渲染、标签栏、空状态里。本轮收成一个 `viewer` 对象；但这只是接缝，**真正的权限表还没建**。
3. **数据加载分散**：`load / loadModels / loadUsage / loadAccounts / loadCapabilities` 各自由 tab 触发，打开面板会打一串请求；`usage` 在概览和账号页各存一份状态。
4. **一个组件管所有 tab**：改 Agent 页可能影响概览，因为状态都在 `SparkPage` 里；也没法按 tab 写渲染测试。
5. **客户端没有构建步骤**：`client.js` 就是发布物，所以「拆模块」必须先引入一次打包（esbuild 即可，几十行脚本）。

## 三、目标结构（三阶段）

### 阶段 1：共享 UI + 权限表（半天）

- `Card` / `CardGrid` 已经是唯一的卡片实现（0.22.0 完成），后续所有页面只准用它。
- 建一张**能力表**，而不是到处写 if：

```js
// 客户端和服务端共用同一份语义；服务端必须再校验一次
const PERMISSIONS = {
  'card.overview.tokens': ['member', 'admin'],
  'card.overview.metrics': ['admin'],
  'card.models.switch': ['admin'],
  'card.agents.write': ['member', 'admin'],
  'card.sites': ['member', 'admin'],
  'admin.accounts': ['admin'],
};
```

- 每个 tab / 卡片声明 `needs: 'card.agents.write'`；渲染前问一次 `can(needs)`。
- 现在的 `viewer = { member, admin }` 就是这套机制的雏形，扩展时只改 `can()`。

### 阶段 2：客户端拆模块 + 打包（1–1.5 天）

```
src/client/
├── index.js        注册 slots、装配
├── ui.js           Card / CardGrid / Kpi / section / 样式 token
├── state.js        status / models / usage / auth 的取数与缓存
├── tabs/
│   ├── overview.js
│   ├── models.js
│   ├── agents.js
│   ├── sites.js
│   └── account.js
└── i18n.js
```

- `scripts/build-client.mjs` 用 esbuild 产出一个 `client.js`；`publish.mjs` 打包前先 build。
- 每个 tab 导出 `{ id, title, needs, render(ctx) }`，标签栏由注册表生成——分组权限天然落在 `needs` 上。
- 收益：改一个 tab 不用在 3,000 行里找锚点；也能按 tab 写渲染测试。

### 阶段 3：服务端路由表（1 天，可选）

- `panelApi.js` 拆成 `routes/{status,models,agents,usage,admin}.js`，注册表一行一个。
- 可选：加一个 `/spark-dash/api/overview` 聚合接口，把面板打开时的 5 个请求压成 1 个。
- 网关保持单文件不动。

## 四、能力权限（REQ-003 0.30.0 起；0.49.0 改为按账号，分组已删除）

> ⚠️ 0.49.0 起**没有能力分组**：能力直接存在账号行（`users.json` 的 `caps`），面板「用户管理 → 人员与授权」一行一人勾选。下面这节保留为历史设计记录，`groups.json` 已被一次性折叠成每账号 `caps` 并归档为 `groups.json.migrated-<时间戳>`。

数据模型（网关 `groups.json`，首次读取用 `member` 组播种，升级后同事的界面不变）：

```json
{
  "groups": {
    "member": { "name": "成员", "caps": ["tab.overview", "tab.agents", "card.sites", "action.agents.write"] },
    "ops": { "name": "运维", "caps": ["tab.overview", "view.overview.metrics"] }
  },
  "accounts": { "茹艳红": ["ops"] }
}
```

- 能力词汇固定五个（`CAPABILITIES`）：`tab.overview` / `tab.agents` / `card.sites` / `action.agents.write` / `view.overview.metrics`。组里出现词表外的 id 会被丢掉——写错不会放大权限。
- 账号可属多组，能力取并集；`role=admin` 直接 `["*"]`；没有显式归属的账号落在 `member` 组（基础组不可删，否则所有人被一次剥光）。
- 登录与 `/v1/auth/me` 都返回 `capabilities` + `groups`；面板打开时向 `me` 取一次最新值，老板改完组同事刷新即生效，不必重新登录。
- 客户端 `permits(viewer, need)`：有 `caps` 就以它为准，没有才回落到 `PERMISSIONS` 角色表（未配对机器 / 老网关 / 还没登录）。
- **服务端同样校验**：`OP_CAPS` 把 `metrics` / `dashboard` 绑到 `view.overview.metrics`、`sites` 绑到 `card.sites`，缺能力直接 403 并写审计；写操作（站点增删改、账号管理、分组管理）仍走管理员校验。
- 面板：管理员账号页多了「分组」区（新建 / 改能力 / 删组，基础组禁用删除），账号行里的组名是开关，点一下加入或移出。
- 概览按卡片授权：没有 `action.agents.write` 不显示写入卡片，没有 `card.sites` 不显示网站卡片，没有 `view.overview.metrics` 不显示机器指标。

## 四·零、菜单即权限（0.50.0，取代按账号能力）

- 权限单位是一个**菜单 id**：`menu.overview` / `menu.aiagent` / `menu.models`；项目菜单 `project:<id>` 由 `project_members` 派生（一个项目一个真身）。
- 账号行只存非项目菜单（`users.json` 的 `menus`）；admin 恒为 `["*"]`。**新账号默认没有任何菜单**，只拥有「待办」和「账号」。
- **待办是全局功能**，永不授权；它能读到的数据由 `domains.py` 裁剪：待办行有 `domain` 列（`overview` / `aiagent` / `models` / `project:<id>` / `org`），可见集 = 账号菜单覆盖的域 ∪ 与自己相关的行（创建/指派/转交）。**同域互看，域即权限**；`org`（通用）域没有对应菜单，只有创建人/被指派人/管理员可见可管。
- 迁移链：`groups.json` → 账号 `caps`（0.49.0）→ 账号 `menus`（0.50.0），旧文件归档为 `groups.json.migrated-*`，审计记 `groups-migrated-to-caps` / `caps-migrated-to-menus`。
- 接口：`POST /v1/admin/menus`（list/assign）；登录与 `me` 返回 `menus` + `projects`，不再有 `groups`/`capabilities`。读操作按 `MENU_OPS` 校验（`metrics`/`dashboard` → `menu.overview`，`models` → `menu.models`）。
- 三层门控：① 客户端菜单渲染与 tab 守卫（无菜单不渲染、手改 id 回落到待办）；② 本机 Host 路由 `needs` 中间件（`lib/panelApi.js` 的 `menuGuard`，403 且回传缺失菜单）；③ 网关 `MENU_OPS` + 项目隔离。
- 菜单重排：待办第一；Spark 概览合并主机/资源/容器/引擎/接入点 + 128K 基准；AI Agent = token 用量 + 写入 Agent（原 agents 菜单删除）；模型管理 = 大模型 + 小模型（原 models + services）；取消「项目」总菜单，一个项目一个菜单。
- 测试：`menus.test.js`（菜单词汇/授权/admin 不可收窄/旧组迁移）、`todos` 数据域、`panelRoutes` 的菜单门控 403、客户端菜单表与 rail 断言。

## 四·负一、0.51.0 加固（菜单词表单一来源 / fail-closed / 通用域规则）

- **唯一词表**：`shared/menus.json` 是菜单词汇的唯一定义（id、labelKey、domain、ops、role fallback、项目前缀、通用域）。网关 `config.py` 运行时读它（部署时把 `menus.json` 复制到 `~/.spark-dash-gateway/`），客户端构建时把同一文件内联进 bundle。加一个菜单只需改这一个文件。
  - 部署命令要带上词表：`scp gateway/*.py shared/menus.json spark:~/.spark-dash-gateway/`。
  - 读不到词表时网关**启动即失败**（fail fast），不会带着空权限跑。
- **fail-closed**：本机 Host 路由的 `menuGuard` 与客户端 `permits()` 都不再"菜单列表缺失就放行"。只有两种情况例外：① 老板本机（无 session + 网关 admin 模式）；② admin 会话。未配对桌面（根本没网关）由 `roleFallback` 标志单独兜底，只用于渲染。
- **通用域（org）规则固化**：`shared/menus.json` 的 `generalDomain.visibility` 必须是 `personal`；`domains.py` 启动时断言，`storage.py` 的列默认值与回填也读同一个常量。通用待办只对创建人/被指派人/被转交人（及管理员）可见可管——这是「域即权限」唯一写死的例外。
- 测试：新增"词表只有一份"（客户端 id + 网关 domains/ops 对齐 shared）、"无菜单列表一律拒绝"（客户端 + Host 路由各一条）。

## 四·补：按账号能力（0.49.0，取代分组）

- `users.json` 的账号行多一个 `caps: [能力 id]`；没有该字段（老数据/新建账号）时回落 `DEFAULT_ACCOUNT_CAPS`（原基础组成员的那 6 个能力），升级不改任何人的界面。
- `role=admin` 仍是 `["*"]`；`set_account_caps()` 只接受词表内的 id，写审计 `account-caps`。
- 迁移：`load_users()` 发现 `groups.json` 存在就把每个账号所属组的能力并集写进该账号的 `caps`，然后把文件重命名为 `groups.json.migrated-<时间戳>`（不删，可回滚），审计记 `groups-migrated-to-caps`。
- 管理接口：`POST /v1/admin/caps`（`{action:"list"}` 返每账号能力 + 词表；`{action:"assign", username, caps}` 落库）；登录/`me` 只返回 `capabilities`，不再有 `groups`。
- 面板：`用户管理 → 人员与授权` 是一张表（成员 / 角色 / 项目权限 / 功能权限 / 用量 / 操作），项目与功能权限都用「+ 添加」的勾选清单，标签 `×` 即时收回；`权限分组` 分区与拖拽篮子全部删除。

## 五、更合理的交互（建议）

1. **成员首页只留两块**：「我的 token」＋「写入 Agent」。公司网站每天点一次，放首页卡片比单独 tab 更顺手，tab 数从 3 降到 2。
2. **网站卡片由管理员在面板里维护**（名称 + URL），不写死在代码里；新增一个仓就多一张卡。
3. **模型卡片只显示「运行中」+「最近用过」两张**，成员不需要看到一堆未运行的配方。
4. **账号页并成一张「我的」卡**：token 用量、改密、退出；管理员页独立。
5. **token 卡点开看 7 天**：`usage.json` 已经有 `days` 字段，画一条小折线就够，不用新表。

## 六、是否现在重构

- **不建议**一次性重写：同事正在用，重写等于把「能用」换成「要重测」。
- **建议**按阶段 1 → 2 → 3 走，每阶段单独发一版；阶段 1 半天，阶段 2 约 1–1.5 天，阶段 3 可选。
- 触发器：当一次需求要改 5 个以上锚点、或同一处 bug 修第二遍时，就是阶段 2 该动手的信号。

## 七、进度

**0.22.0**

- 统一 `Card` / `CardGrid`，概览、公司网站、Agent 三处共用。
- 管理员概览新增「我的 token」卡片（与成员同一张卡；未登录时提示先登录）。
- 角色判断收口成 `viewer`。

**0.23.0（阶段 1 完成）**

- `PERMISSIONS` 能力表 + `permits(viewer, need)`：admin 自带 member 角色，「成员能看的、管理员都能看」由数据结构保证，不靠散落的 if。
- 标签栏改为注册表 `TABS`（id / label / needs），按能力过滤；正文由 `TAB_BODIES` 映射，删掉了嵌套三元。
- 测试从「源码切片」改成「能力表断言」，为下一步拆模块让路。

**0.24.0（阶段 2 第一步：有了构建）**

- `src/client/` 拆成 `core`（React 注入 + 共享 store）、`permissions`、`i18n`、`ui`（卡片/仪表盘/模型表）、`panel`（SparkPage 与按钮）、`index`（模块加载入口）。
- `scripts/build-client.mjs` 用 esbuild 打成单文件 `client.js`；`publish.mjs` 打包前强制先构建。
- 测试分两类：结构断言读 `src/`，运行断言仍加载构建产物；新增「client.js 与 src 构建一致」的守卫测试。
- 未变：`panel.js` 仍是 1,956 行，SparkPage 仍持有全部 tab 状态——这是下一步。

**0.25.0（阶段 2 第二步：tab 各自成文件 + 单一 store）**

- `panel.js` 1,954 → 519 行，只剩页壳：顶栏、标签栏、登录门、升级锁、两个对话框。
- 七个 tab 各自一个文件（`tabs/overview|models|services|agents|bench|sites|account.js`），导出 `{ id, needs, label, enter, render }`；面板只按 `tabs/index.js` 的注册表装配，`needs` 直接交给能力表，标签栏不再有 if。
- 数据收进 `state.js` 的单一 store，十四个切片（gateway / status / dashboard / models / services / agents / deploy / bench / usage / auth / accounts / feedback / plugin / ui）；`useSlice(name)` 只订阅自己那一片，写操作与轮询搬到 `actions.js`。
- 顺手修掉两处状态边界 bug：成员「退出登录」原来提交的是空账号密码的**登录**请求（`submitAuth('logout')`，而 `submitAuth` 没有参数）；Small 服务动作的提示原来是字符串却按对象渲染，页面显示 `undefined: done`。
- 验收：单测 138/138，新增「每个 tab 带真实数据渲染」「store 只通知变化的切片」「tab 各自成文件」三条；四门禁全绿。

**0.28.0（REQ-004／006／008／005：面板简化 + 网站列表上收网关）**

- REQ-004：公司网站从独立 tab 变成首页卡片；成员的「概览 / 写 Agent / 网站」三页并成两页（概览里含 token、写入 Agent、网站卡片）。
- REQ-006：Agent 页（含首页选择器）只列**运行中**的模型；停着的配方去「模型」页切换。
- REQ-008：成员的账号页合并成一张「我的」卡（用量 / 改密 / 退出），管理员账号区保持独立。
- REQ-005：网站列表从客户端代码搬到网关——`sites.json`，首次读取用两个仓播种（升级后界面不变）；`POST /v1/op/sites` 读（需登录）、`POST /v1/admin/sites` 增删改（管理员 + 审计）；URL 必须 http(s)，key 由名称生成；面板 `/spark-dash/api/sites` 读走会话、写要求管理员。
- 网关已部署到 Spark（`gateway.py.bak-*` 备份，healthz 200，admin list 返回两仓）；生产 UI 验收待重启 DSH。

**0.29.0（REQ-009：token 卡的 7 天走势）**

- 网关 `op_usage` 的账号段新增 `days`：固定 7 天、从旧到新、静默日补零（`usage_days()`），复用 `usage.json` 已有的 `days` 分桶，不新增表。
- 客户端 token 卡可点开：卡内画一条折线，每个点带 `<title>`（日期 · 当天 tokens · 请求数），悬停即看数字；不足两天不显示入口。
- 测试 +4（网关补零/顺序/今日/无账号；折线每个点一个日期标题）。

**0.30.0（REQ-003：分组权限）**

- 网关 `groups.json` + 五个能力 id；登录/`me` 返回 `capabilities`；`/v1/admin/groups` 增删改组、给账号分配组（写审计）。
- 服务端按 `OP_CAPS` 二次校验，缺能力 403；基础组不可删。
- 面板：`permits()` 认能力表（无表才回落角色）；概览按卡片授权；管理员账号页新增「分组」区与账号行内的组开关。
- 测试 +10（5 条网关能力/组生命周期、permits 回落、概览按能力裁剪、分组区渲染）；网关已部署。

**0.49.0（REQ-029：用户管理简化 + 按账号能力）**

- 面板：删掉「权限分组」分区、项目/分组拖拽篮子与成员卡片流，改为一行一人的表格；项目权限与功能权限都走「+ 添加」勾选清单，标签 `×` 收回；`显示已停用` 复选框替代左栏筛选。
- 网关：删除 `groups.json` 数据模型与 `/v1/admin/groups`，能力改存账号行 `caps`；`load_users()` 一次性把旧组映射折叠进账号并归档旧文件；新增 `/v1/admin/caps`；登录/`me` 不再返回 `groups`。
- 测试：`groups.test.js` → `caps.test.js`（5 条：默认集/admin、缺能力拒绝、词表过滤与 admin 不可收窄、caps_public、旧组迁移一次）；todos/projects/projectInbox/client/backup/panelRoutes 断言同步改写；全量 202/202。
- 已发 `0.49.0`（tgz `eaedc32b`）、网关已部署 Spark 并实测迁移 4 个账号、本机 desktop profile 已替至 `0.49.0`（留 `.bak-0.48.4`），待重启 DSH 验收界面。

**0.31.0（REQ-007：老板自己的用量也计入）**

- `dshAutoConfigured(config, session)` 决定面板能否把本机 DSH 的 provider 指到 `/t/<chatToken>/v1`：同事机用自己的账号；老板机只允许老板账号（同事在老板机上登录不会改指向）。
- 登录成功后 `/api/auth` 自动写入（先 `probeChatEndpoint` 探活，失败不落盘），`makeDefault` 生效需重启 DSH——这就是 REQ-007 的「写入 + 重启一次」。
- 实测：网关 `/t/<token>/v1/chat/completions` 200（usage 37 tokens）、`/v1/models` 200；`usage.json` 袁兴诚 0 → 1 请求 29/8 → 再 1 请求。
- 顺带修按天口径：`day_stamp()` 用 `SPARK_DASH_TZ`（默认 `Asia/Shanghai`）切日，Spark 在 UTC 时 02:00 的请求不再被算到前一天；`usage_days` 同步。

**0.32.0（REQ-010：构建警告清零）**

- `i18n.js` 两组重复 key（`promptTokens` / `ttft`，中英各一对）合并，保留运行时胜出的那份文案，界面不变。
- 新增守卫：构建 stderr 不得出现 `[WARNING]`；`en`/`zh` 必须同 key（281/281）。
- 新增 `panelRoutes.test.js`：面板需要的 30 条路由逐条登记、无重复、可释放——缺一条在界面上就是一张空卡。

**下一步（阶段 3，可选）**

- 服务端 `panelApi` 路由表化 + `/api/overview` 聚合接口（REQ-011）。
