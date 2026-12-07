# SparkDSH — 一个安装器，同事双击就能用

同事拿到的是一个 `SparkDSH-Setup.exe`：装完打开就有「Spark 管理」插件，不用碰命令行、不用访问 GitHub。

## 这个安装器做什么

1. 静默安装官方 DeepSeek Harness；
2. 运行我们的 `install.ps1`：它会**先启动一次 DSH** 让应用创建 profile，再把插件写进去（从我们自己的服务器下载并校验 sha256）；
3. 启动 DSH。

## 在 Windows 上打包（你做一次）

1. 装 [NSIS](https://nsis.sourceforge.io/Download)（3.x，默认安装即可）；
2. 下载官方安装包，放进本目录，命名为 `dsh-latest-windows-x64.exe`：
   `https://download.deepseek.com/desktop/dsh-latest-windows-x64.exe`
3. 从插件仓库取最新的 `install.ps1`（示例命令，PowerShell）：
   `iwr https://ai.cangjiyuncang.cn/spark-dash-dist/windows/install.ps1 -OutFile install.ps1`
4. 编译（macOS 上也能做，不必用 Windows）：
   ```
   makensis installer.nsi
   ```
   产出 `SparkDSH-Setup.exe`（约 286 MB）。

   brew 装的 NSIS 目录结构和官方不同，若报 `reading stub ... Stubs/zlib-x86-unicode`，
   先做一个兼容目录再编译：
   ```
   D=$(brew --prefix)/opt/makensis/share/nsis
   mkdir -p /tmp/nsis-compat && for d in Stubs Plugins Include Contrib Bin; do ln -s "$D/$d" /tmp/nsis-compat/$d; done
   NSISDIR=/tmp/nsis-compat makensis -V3 installer.nsi
   ```

## 安装包（自包含）

`SparkDSH-Setup.exe` 内含官方 DSH 安装包 + 插件 payload + `bootstrap.ps1`（离线装插件，不下载）：

- **零网络**：插件与 tgz 都在包里，装完即用；
- **首次启动前**就创建 `profiles/desktop` 并注册插件（Electron 期望该目录已存在）；
- 尊重 `DSH_HOME`；旧插件与 `package.json` 先备份；只补缺失的配置文件，不覆盖用户已有；
- 装完写 `install.json` 标记并自检（bundles 含插件、`index.js` 存在）。

⚠️ **它嵌入的是固定版本的插件**（当前 0.21.0），所以每发一版需要重打一次；已经装好的机器用面板「立即升级」或 `upgrade.ps1` 更新，不需要重装。

### 重新打包（macOS 侧也能做）

```bash
cd windows-wrapper
# 1) 插件 payload（就是发布通道里的同一个 tgz）
curl -fsSL -o payload/plugin.tgz \
  https://ai.cangjiyuncang.cn/spark-dash-dist/packages/dsh-spark-dash-<版本>.tgz
# 2) 把 installer.offline.nsi 里的版本号与 OutFile 改成新版本，然后：
NSISDIR=/tmp/nsis-compat makensis -V2 installer.offline.nsi
```

`/tmp/nsis-compat` 是给 Homebrew 版 NSIS 补的目录结构（见上文「编译」一节）。产出约 286 MB，用 7z 可核对包内 `payload/plugin.tgz` 的 sha256 与发布通道一致。

## 安装后自检

安装脚本最后会把自己装出来的结果 POST 到授权网关的反馈接口，并打印
`self-check uploaded: <id>`。每台新机器装完就自动被验证一次，不需要用户描述问题。

## 已发布的安装包

```
https://ai.cangjiyuncang.cn/spark-dash-dist/windows/SparkDSH-Setup.exe            （最新，内置插件 0.21.0）
https://ai.cangjiyuncang.cn/spark-dash-dist/windows/SparkDSH-Setup-0.21.0.exe     （版本化）
```

## 发给同事怎么用

- 双击 `SparkDSH-Setup.exe` → 等进度条走完 → DSH 自动打开；
- 侧边栏出现「Spark 管理」→ 点「向管理员申请访问」→ 你在自己电脑上放行；
- 之后想看模型、跑基准、一键写入 agent，都在面板里。

## 以后升级插件

**不用重新打包**。插件面板里「插件版本」会检查我们的分发通道，有新版本点「立即更新」即可；
更新只替换 `%USERPROFILE%\.dsh\profiles\desktop\node_modules\dsh-spark-dash`，旧版本留作回滚点。

## 注意

- 官方安装器的静默参数是 NSIS 标准的 `/S`；若 DeepSeek 换了打包方式，`ExecWait` 那一行需要相应调整；
- `install.ps1` 里已经处理了「profile 还不存在」的情况（会自己启动一次 DSH 再装）；
- 安装器不解压到 Program Files，也不需要管理员权限。
