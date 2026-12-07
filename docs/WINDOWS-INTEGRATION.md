# 在 Windows 上把 spark-dash 做成"开箱即用"

目标：同事拿到一个安装包，双击 → 装好 DSH → 打开就有「Spark 管理」插件，不用命令行、不用访问 GitHub。

有两种做法。**推荐 A**：不动 DeepSeek Harness 的源码，官方升级时只需换一个安装包重新打包。

## A. 外壳安装器（推荐，30 分钟）

`windows-wrapper/` 里已经给了 NSIS 脚本：

```
windows-wrapper/
├── installer.nsi     # 外壳安装器：静默装官方包 → 跑 install.ps1 → 启动
└── README.md         # 打包步骤
```

流程是：官方安装器（`/S` 静默）→ `install.ps1`（先从我们服务器下载插件并校验 sha256，
必要时先启动一次 DSH 让应用创建 profile）→ 启动 DSH。

**优势**：不 fork、不改官方代码、不需要 Windows 源码构建工具链（VC++/SDK/.NET），只装 NSIS 即可。

## B. 从源码构建并集成（需要完整 Windows 工具链）

官方 Windows 安装包是从源码打的，构建要求（见 `apps/desktop/packaging/README.md`）：

- Windows x64、PowerShell 7、Visual C++ Build Tools、Windows SDK、.NET SDK
- `pnpm install --frozen-lockfile`
- `pnpm run package:desktop:win:x64:unsigned`（需要 `.env.windows` + packaging preset）

集成插件的方式：把插件目录放进 `apps/desktop/scripts/electron-builder-config.mjs` 的
`extraResources`，并在应用首次启动时把 `resources/spark-dash-plugin/` 复制进
`%USERPROFILE%\.dsh\profiles\<profile>\node_modules\dsh-spark-dash`。

**代价**：每次官方升级都要重新改、重新构建；还要维护自己的一份 fork。

## 插件自升级（装好之后）

两条路都**不需要重新打包**来升级插件：

- 面板「插件版本」会读分发通道 `https://ai.cangjiyuncang.cn/spark-dash-dist/latest.json`；
- 有新版本点「立即更新」：下载 → 校验 sha256 → 备份旧目录 → 替换；
- 更新只会在 `…/profiles/<profile>/node_modules/dsh-spark-dash` 里进行（源码目录会拒绝更新）；
- Windows 文件占用时自动重试，仍失败会明确提示「完全退出 DSH 后重试」；
- 更新后提示重启 DSH（不自动重启），旧版本保留为 `.dsh-spark-dash.bak-<版本>`，面板可一键回滚。

## 发布新版本（你的 Mac 上）

```
node scripts/publish.mjs "更新说明"
```

一条命令完成：打包一次 → 计算 sha256 → 上传 tgz / Windows ZIP / 安装脚本 → 写入两份清单
→ 从公网逐项回读校验。这就是同事的安装包和自更新读到的同一份数据。
