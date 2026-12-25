# DeepSeek Harness 官方 Windows 桌面版接入

**语言 / Language:** [<kbd>简体中文</kbd>](README.md) · [<kbd>English</kbd>](README.en.md)

适配基线为 2026-12-17 从[官网](https://www.deepseek.com/harness/)获得的 Windows x64 `0.3.0-rc.3`。该适配器使用桌面包的 Cordis、`dsh-pwsh-sandbox`、工具守卫和补丁解析器。测试使用标准模式与 PTC 的内层工具调用。桌面接口可能随版本变化。

## 设置与迁移

1. 保留项目完整目录，放在可信位置。确认本机策略允许加载已审查的脚本。要求签名时使用受信任签名构建。
2. 在项目根目录运行下面的命令。默认保护当前用户目录，按需改为其他已存在的本地绝对目录。若配置已经存在，请先审阅已有内容。

```powershell
$settingsPath = Join-Path $PWD.Path 'adapters\dsh\settings.json'
if (Test-Path -LiteralPath $settingsPath) { throw 'Review existing settings first' }
@{
    root = [Environment]::GetFolderPath('UserProfile')
    mode = 'Tree'
} | ConvertTo-Json | Set-Content -LiteralPath $settingsPath -Encoding UTF8
$adapterPath = (Resolve-Path -LiteralPath .\adapters\dsh\DesktopExecutor.mjs).ProviderPath
[uri]::new($adapterPath).AbsoluteUri
```

3. 备份当前桌面 profile 的 `cordis.patch.yml`。通常位于 `$env:USERPROFILE\.dsh\profiles\desktop`，若指定了其他数据目录则以实际 profile 为准。确认基础执行器 ID 是 `pwsh-sandbox`。将下方占位符替换成上一步输出的 URI，再把这两项加入补丁列表。已有防护执行器时仅替换已有条目的 URI，并保留禁用原始执行器的行。

```yaml
- id: pwsh-sandbox
  disabled: true
- insert:
    - id: agent-delete-guard-pwsh
      name: '<adapter-file-uri>'
```

4. 完全退出再打开 DSH，在标准和 PTC 模式下通过实际 `pwsh` 工具执行 `Get-DeleteGuard`。检查 `Enabled=True`、`Mode=Tree` 及 `Root`。若出现退出码 73，检查签名、配置和路径。测试请使用合成数据。
5. 回退时恢复原适配器 URI，或撤销此次新增的两项，再重启。若配置有后续变动，保留其他设置。

## 日常行为

- 一次性 `pwsh` 使用 `-NoProfile` 时，在该子进程内注册保护。数组、管道、相对路径、通配符和递归删除按实际范围检查。普通项目目录允许递归清理，即使项目位于用户目录之内。
- `apply_patch` 使用 DSH 自带解析器，按会话工作目录解析删除和移动源路径。允许多文件操作。删除保护根、祖先或一次带走保护根的全部直接子项时整批拒绝。
- 默认允许空文件创建、正常编辑和重命名。Bash、Git、Python、Node 等工具交给原有宿主控制。直接文件 API、外部进程、常驻终端、远程执行和未接入的插件可能绕开保护。
- 根目录只剩一个子项时删除它也会被拒绝。单独多次删除仍可能先损失前面的文件。链接、无法确认的盘符和无权限目录可能触发保守拒绝。
- 如果需要 0.2 的严格行为，可显式设置 `mode = 'Agent'`。此时默认拒绝受检删除，允许通过 `deleteWithin` 开放一个目录内的单文件删除。仅提供非空 `deleteWithin` 也会自动进入严格策略。日常 `Tree` 配置请移除这个字段。

[集成测试命令](README.en.md) · [适用边界](../../SECURITY.md)
