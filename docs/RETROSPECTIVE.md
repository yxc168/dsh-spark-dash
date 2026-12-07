# 复盘：一个插件，一晚 58 次提交（2026-12-07）

## 事实

| 指标 | 数值 |
|---|---|
| 当晚提交 | 58 |
| 发布版本 | 0.10.1 → 0.15.7，约 25 个 |
| 正式功能需求 | 3 个（成员权限、Agent 写入、用量统计） |
| 修复性版本占比 | 约 80% |

一句话：**功能没做多少，时间几乎都花在"我以为对"和"环境实际不同"之间的落差上。**

## 缺陷清单（按根因分类）

| 类 | 具体缺陷 | 为什么会漏 |
|---|---|---|
| **名字冲突** | 路由函数 `register(web)` 遮蔽了账号 `register`，注册报 `web.register is not a function` | 单元测试不渲染、不跑真实请求 |
| **暂时性死区** | `usageSection` 用了之后才定义的 `kv` | 同上，只有真实渲染才触发 |
| **漏导入** | `sshExec`、`agentPaths` 用了没导入，被 `try/catch` 吞掉 → 功能静默为空 | 测试没断言"引用的东西存在" |
| **环境假设** | 只认 profile 安装、只写 `~/.dsh`、Windows 无 ruby、`QWEN_API_KEY` 必须有 | 断言写成了"我认为应该这样" |
| **平台差异** | BOM/CRLF、`%APPDATA%` 路径、`providers: {}` 流式写法 | 只在 macOS 文件上测 |
| **上游 schema 误判** | ZCode 写两份文件 → 显示两条；Hermes 写 `providers:` 而非官方 `model:` 块 → 显示三条/报错 | 没读上游文档，靠观察猜结构 |
| **判定过严 / 过松** | zcode 两文件被判失败；`installed` 门控把便携安装判为"不可升级" | 测试固化了自己的假设 |
| **自更新路径** | `PLUGIN_DIR` 多算一层 → `package.json` 读不到 → 升级检查永远失败 | 这条路径**从未在真实安装里点过** |
| **测试污染** | 测试用了真实 `DSH_HOME`，覆盖了本机真实 provider | 测试没有隔离真实环境 |

## 三条真正的教训

### 1. 不是 bug 多，是"验证方式"错

所有致命缺陷都满足同一个特征：**它们在真实环境里从未被执行过**。单元测试覆盖了逻辑，却没有覆盖"真实渲染 / 真实文件 / 真实安装 / 真实平台"。远端用户每轮只能验证一个假设，于是变成"发版—她试—报错—我猜—再发版"的慢循环。

对应的公开实践：
- [测试金字塔与"别再堆 E2E"](https://testing.googleblog.com/2015/04/just-say-no-to-more-end-to-end-tests.html)：少量 E2E 覆盖关键路径，其余用更快的层——但我们**缺了那少量 E2E**。
- [The Joel Test](https://www.joelonsoftware.com/2000/08/09/the-joel-test-12-steps-to-better-code/) 第 7 条：有没有"冒烟测试"？我们的冒烟测试是用户。
- [Testcontainers](https://testcontainers.com/) / "在和生产同构的环境里测"：等价于"至少在一台 Windows 真机/虚拟机上跑一遍安装、升级、写配置"。

### 2. 修改别人的配置文件，必须按对方的 schema，而不是按观察

ZCode 和 Hermes 都是开源/有文档的，官方明确写了：ZCode 用 `provider_config.json` 的 `providerConfigRules`（`api.baseUrl`），Hermes 用 `model:` 块。我靠"看她机器上的文件长什么样"去猜，结果写错形状、写重复。

公开实践：
- **防腐层 / 适配器**（[Anti-Corruption Layer, DDD](https://martinfowler.com/bliki/AntiCorruptionLayer.html)）：外部格式只在一个 adapter 里出现，调度层不碰字符串拼接。
- **契约测试**（[Pact](https://docs.pact.io/)）：对"我要写进去的形状"和"对方读的形状"建立显式契约，Schema 变了测试就红。
- [Hyrum's Law](https://www.hyrumslaw.com/)：只要有用户依赖，任何可观察的行为都会变成契约——配置格式尤其如此。

### 3. 写外部文件要"失败关闭"，不能"看起来成功"

最伤的两次：写出非法 YAML 但报绿色；升级检查失败却显示"没有更新"。都是"失败被当成成功"。

公开实践：
- **原子写 + 备份 + 回滚**：先写临时文件、校验、再 rename（Windows 用 `ReplaceFile`）。
- **幂等**：重复执行结果一致（我们的"只保留一条"就是幂等要求）。
- **失败关闭**（fail-closed）：校验不过就不落盘、不报成功。
- [Google SRE 的无责复盘文化](https://sre.google/sre-book/postmortem-culture/)：只问"系统为什么允许这个错误发生"，不问"谁写的"。

## 采纳的硬规则（写进 AGENTS.md 与本仓库）

1. **凡是"改外部系统"的功能，必须在目标平台跑一次真实端到端**，否则不算完成。
2. **配置格式只以官方文档/源码为准**；观察到的样本只能用来做兼容，不能用来定义。
3. **写外部文件必须**：备份 → 校验形状 → 原子替换 → 校验结果 → 失败回滚，且**永远不允许"假成功"**。
4. **每个 agent 只保留一条**（幂等），重复执行不产生第二条。
5. **测试不得触碰真实用户环境**（`HOME`/`DSH_HOME`/真实配置一律隔离），并用断言防止回归。
6. **路径解析优先用程序自己声明的入口**（`DSH_HOME` 等），探测只作兜底。
7. **定位不到就不盲写**：显示片段 + 复制，把决定权交回用户。

## 已补齐（2026-12-07 晚）

- **用程序自己的校验器验收写入**：`lib/verify.js` 对非 Electron 的 profile 调 `dsh --profile <p> --dump-config`，组合结果里出现我们的 provider 才算 `verified: dsh`；desktop profile 由应用独占，如实标为 `结构校验`。
- **写入结果展示校验来源**：结果表显示 `ok · dsh` 或 `ok · 结构`，坏文件不可能再显示成绿色成功。
- **跨平台 CI**：`.github/workflows/smoke.yml` 在 Ubuntu + Windows 上跑单元测试、配置写入冒烟、真实 YAML 解析、自更新冒烟。**首跑就在 Windows 上抓到 5 个只在那平台出现的问题**（ruby 缺失、`sh` 缺失、`HOME` 无效、POSIX 权限位、路径分隔符），全部修完，现在三个 job 全绿。
- **冒烟脚本**：`scripts/smoke-agents.mjs`（写入/幂等/路径）、`scripts/smoke-update.mjs`（打包→解包→替换）、`scripts/verify-yaml.py`（PyYAML，Windows 无 ruby 时的真实解析）。

## 仍然待办

- adapter 抽成独立模块（locate / render / write / verify），调度层不再出现 agent 专属条件。
- ZCode / Hermes 的官方 schema 校验（目前只有结构与 `dsh` 自身的组合校验）。
