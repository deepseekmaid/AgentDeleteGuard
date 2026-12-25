# AgentDeleteGuard

**语言 / Language:** [<kbd>简体中文</kbd>](README.md) · [<kbd>English</kbd>](README.en.md)

[DeepSeek Harness 安装与迁移](adapters/dsh/README.md) · [通用接口](docs/agents.md) · [设计与验收](docs/design.md)

**0.3.0-alpha1** 优先适配 [DeepSeek Harness 官方 Windows 桌面版](https://www.deepseek.com/harness/)。默认防护聚焦误删整个用户目录及其祖先，允许日常批量清理。组件支持 Windows PowerShell 5.1 和 PowerShell 7 的 FullLanguage 环境。

本项目由社区独立维护。请在仓库的 **Releases** 中选择 `v0.3.0-alpha1` 预发布，下载 `AgentDeleteGuard-0.3.0-alpha1.zip` 和 `SHA256SUMS.txt`，校验后完整解压。[虚拟机验收结果](docs/verification.md) · [更新记录](CHANGELOG.md)

## 默认规则

`Tree` 按实际目标判断，文件数量没有固定上限。放行表示继续执行宿主已有的审批、沙箱和权限检查。

| 请求 | 默认处理 |
| --- | --- |
| 数组、管道批量删除选中文件，通配符清理项目日志 | 允许局部清理 |
| 递归删除构建目录 | 路径检查通过后允许 |
| `apply_patch` 使用相对路径批量删文件、移动文件 | 允许常规操作 |
| 创建空文件、普通编辑、非空覆盖 | 交给宿主处理 |
| 删除保护根或其祖先 | 拒绝 |
| 同一批覆盖保护根全部直接子项，包括最后一个子项 | 整批拒绝 |
| Bash、Git 等外部命令 | 取消按命令名称一律拒绝的规则，这些操作可能绕过保护 |

**边界**　独立调用仍可逐步删除大量数据。检查后发生路径变化、外部程序、直接文件 API、普通编辑和覆盖写入都可能造成数据损失。包含链接或权限不足的路径可能被保守拒绝。[安全说明](SECURITY.md)

## 接入 DeepSeek Harness

按[中文安装与回退指南](adapters/dsh/README.md)设置可信保护根。标准模式和 PTC 内层调用共用派发检查。适配器使用宿主解析器预检补丁，在一次性 `-NoProfile` 子进程中校验 PowerShell 实际绑定的路径。

从 0.2 升级时，只有 `root` 的配置现在默认选用 `Tree`。要保留旧版严格限制，明确指定 `mode = 'Agent'`。省略模式但提供非空 `deleteWithin` 也会选择严格模式。旧版 [Wings 兼容入口](adapters/wings/README.md) 可单独使用。

## 独立测试与使用

在项目根目录使用允许加载已审查本地脚本的环境，选择已安装的引擎运行。测试仅使用合成数据。

```powershell
node --test tests/Agent.test.mjs
powershell.exe -NoProfile -NonInteractive -File .\tests\Run.ps1
pwsh.exe -NoProfile -NonInteractive -File .\tests\Run.ps1
```

在当前 PowerShell 窗口启用时，默认保护系统返回的用户目录。可用 `-Root` 指定其他已存在的本地绝对路径。

```powershell
Import-Module .\PSDeleteGuard\PSDeleteGuard.psd1 -ErrorAction Stop
Enable-DeleteGuard -Mode Tree -ErrorAction Stop
Get-DeleteGuard
```

核对 `Enabled`、`Root` 和 `Mode`。独立模块还可选 `DirectChildren`，它会拒绝每个直接子项的单独删除。切换策略前先运行 `Disable-DeleteGuard`。

## 可选的交互式终端接入与卸载

DeepSeek Harness 通过自己的执行器加载保护。以下配置仅用于手动启动的终端。

在需要启用的每个引擎中查看 `$PROFILE.CurrentUserAllHosts`。把仓库内含清单的 `PSDeleteGuard` 子目录放到该配置文件同级的 `Modules` 文件夹中。确认目录可信且没有同名模块，再将下列内容加到相应配置文件末尾。

```powershell
$modulePath = Join-Path (Split-Path $PROFILE.CurrentUserAllHosts) 'Modules\PSDeleteGuard\PSDeleteGuard.psd1'
Import-Module $modulePath -ErrorAction Stop
Enable-DeleteGuard -Mode Tree -ErrorAction Stop
```

重开窗口后运行 `Get-DeleteGuard`。卸载时移除上述启动代码，在已启用的窗口执行 `Disable-DeleteGuard` 和 `Remove-Module PSDeleteGuard`，再移除自己安装的模块文件夹。若已有其他组件接管回调，请重开会话并核对加载顺序。

`-NoProfile` 自动化任务需要在实际执行任务的子进程内加载模块并检查状态，注册失败时终止任务。[自动化示例与原理](docs/design.md)

## 适用边界

保护依赖命令查找回调。预先缓存的命令对象、外部程序、直接文件 API、其他运行空间都可能绕开检查。检查与删除之间仍有竞态。目录包含重解析点或权限不足时可能误拦。请用模拟数据验证。[安全边界](SECURITY.md) · [贡献指南](CONTRIBUTING.md) · [MIT 许可](LICENSE)
