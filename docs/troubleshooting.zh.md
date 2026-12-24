[← 返回 README](../README.md) · **简体中文** · [English](troubleshooting.en.md) · [日本語](troubleshooting.ja.md) · [한국어](troubleshooting.ko.md)

# 常见问题

先到**插件 → ModelGo** 的**用量统计**页签，展开最下面的**连接自检与更新**：它会检查密钥、网络、模型和生图工具，并告诉你下一步怎么做。

| 现象 | 原因 |
|---|---|
| 模型选择器里没有 ModelGo | 还没有保存密钥。到**插件 → ModelGo**填写 |
| 提示密钥无效 | 密钥填错了，或者已经被删除 |
| 缺少某个预期的模型 | 在**插件 → ModelGo** 里它是关着的（可以用**更多筛选**里的「隐藏模型」找到它），或者它没在模型广场展示（用**更多筛选**里的「广场未收录」找到它），或者密钥的策略不允许使用它，或者它不是对话模型 |
| 旧对话的模型按钮显示「请选择模型」 | 它用的模型被隐藏了。对话仍能继续，重新打开它后会再显示名字 |
| 让模型画图，它没有画 | 生图工具没打开，或者没选生图模型。对话模型也需要支持工具调用 |
| 生图很久没有结果 | 有的生图模型需要几分钟。可以要求更低的质量或更小的尺寸，或者换一个生图模型 |
| 插件页没有「可更新」 | 先看**用量统计**页最下面**连接自检与更新**里的**插件更新**：新版本发布不满一小时时，那里会写明刚发布，满一小时后再看。不兼容当前 DSH、已被弃用或是预发布版的新版本会跳过：还有别的合格新版本时照常提示；查到的较新版本都不合格时，那里写“已是最新版本”。插件是用 GitHub 地址装的也不提示：卸载后按包名重新添加 |
| 更新时 ModelGo 不见了 | DSH 开着实时重载时，会先卸下旧版本再装新版本，期间它不在页面上。在 ModelGo 插件页手动确认的更新，看右下角的浮层；自动更新没有浮层。如果更新途中退出过 DSH，点**添加插件**重新安装 `@model-go/dsh-modelgo-provider`，密钥和设置还在 |
| 回答在中途被截断 | 可能碰到了默认的输出上限，见[已知边界](design.zh.md#已知边界)，在配置里用 `maxTokens` 调高 |

还没解决？[提一个 issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)，写上模型 ID，并附上**复制诊断信息**得到的内容。账号、计费、密钥问题请不要发在公开 issue 里：在[新建 issue 页](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)点「账号、计费、密钥问题」查看联系方式，或在 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 控制台联系我们。
