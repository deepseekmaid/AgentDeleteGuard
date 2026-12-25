# Wings 兼容入口

**语言 / Language:** [<kbd>简体中文</kbd>](README.md) · [<kbd>English</kbd>](README.en.md)

主适配目标为 [DeepSeek Harness 官方桌面版](../dsh/README.md)。兼容入口读取 `adapters/wings/settings.json`。沿用旧入口时按官方接入文档操作，将适配器目录名 `dsh` 替换为 `wings`。仅提供 `root` 时使用 `Tree`。若需要原严格策略，请明确填写 `mode = 'Agent'`。旧版使用独立的注册接口和测试脚本。
