[← 返回 README](../README.md) · **简体中文** · [English](configuration.en.md) · [日本語](configuration.ja.md) · [한국어](configuration.ko.md)

# 配置项

全部可选。在 profile 的 `cordis.patch.yml` 里覆盖插件这一行：

```yaml
- id: modelgo
  config:
    sites:
      modelgo:
        models:                   # 非空：只提供这里列出的模型
          - id: some-new-model
            contextWindow: 256000
            input: [text, image]
            reasoningLevels: [off, low, high]
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `sites.modelgo.enabled` | `true` | 是否在模型选择器里显示 |
| `sites.modelgo.apiKeyEnv` | `MODELGO_API_KEY` | 存放密钥的凭据引用 |
| `sites.modelgo.baseURL` | `https://api.modelgo.ai` | 站点地址 |
| `sites.modelgo.displayName` | `ModelGo` | 选择器里的分组标题 |
| `sites.modelgo.headers` | 无 | 额外的 HTTP 头 |
| `sites.modelgo.models` | `[]` | 为空时提供站点列出的全部对话模型；非空时只提供列出的模型 |
| `sites.modelgo.picker` | 显示全部 | 选择器里显示其中哪些模型，以及显示名称；由插件页写入 |
| `imageTool.enabled` | `false` | 是否提供生图工具，每张图都会扣费 |
| `imageTool.model` | 无 | 生图模型；不填则不提供工具 |
| `pricing.enabled` | `true` | 是否读取官网价格、估算每次调用的费用并记录用量（关闭后用量统计页签不记录，会话顶部的 ModelGo 页签不显示） |
| `peakHint.enabled` | `true` | 是否在输入框上方显示高峰省钱提示（`pricing.enabled` 关闭时也不显示） |
| `insight.enabled` | `true` | **会话洞察**页签：打开页签后读取本机的会话日志并统计；关闭后不读取（见[网络与隐私](privacy.zh.md#会话洞察读什么存什么)） |
| `autoUpdate.enabled` | `false` | 是否在空闲时自动更新插件（见[自动更新](updates.zh.md)，包括打开前要知道的两件事）；关掉时有新版本在插件页提示，点**更新**即可 |
| `newModelNotice.enabled` | `true` | 是否在侧栏 ModelGo 旁标出新上线模型的数量，打开模型管理页签后消失；“新”标识和筛选不受影响（`pricing.enabled` 关闭时也不显示） |
| `pricing.catalogURL` | 按站点 | 价格目录地址；不填时按站点地址选择 |
| `catalogTtlMs` | `600000` | 模型列表的缓存时长 |
| `streamIdleTimeoutMs` | `300000` | 流式响应静默超过该时长则中止 |
| `retryPolicy` | DSH 默认 | 模型请求的重试策略 |

模型条目必填 `id`，可选 `name`、`contextWindow`、`maxTokens`、`input`、`reasoningLevels` 和 `api`（`openai-completions`、`anthropic-messages` 或 `openai-responses`）。
