<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-zh-light.svg">
  <img alt="ModelGo × DeepSeek Harness：在 DSH 的模型选择器里，直接用 ModelGo 的模型。安装插件 → 粘贴 Key → 选模型。" src="docs/images/hero-zh-light.svg" width="100%">
</picture>

**[安装](#安装) · [设置 Key](#设置-key) · [功能](#功能) · [常见问题](#常见问题)**

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](LICENSE)

当前版本 **0.3.3** · 适配 **DSH 0.2.1 – 0.3.x** · 本版新增：支持 DSH 0.3 与 0.2.3，修复在 0.2.3 起无法加载的问题（[#2](https://github.com/modelgo/dsh-modelgo-provider/issues/2)）

**中文** | [English](README.md)

</div>

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 模型提供商插件：把 ModelGo 的模型接入 DSH 的模型选择器。装好、填 Key，就能在对话里选用。

## 安装

桌面版：**插件 → 添加插件**，输入 `@model-go/dsh-modelgo-provider`。

命令行：

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.3.3
```

其他 profile 把 `web` 换成 `tui` 或 `headless`。

> [!IMPORTANT]
> 请按包名安装，不要填 GitHub 地址：DSH 只对从 npm 安装的插件提供更新。

需要 DSH `>=0.2.1-rc.1 <0.4.0`（0.2.x 与 0.3.x）；CI 在 0.2.1-rc.2、0.2.2-rc.1、0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.2 上运行本插件。DSH 0.2.3 起要求 Node.js 24.22.3 以上（24.x）或 26.13.1 以上，桌面版自带运行时，不受影响。

## 设置 Key

安装后只需要这一步：

1. 打开**插件 → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)**。
2. 粘贴 API 密钥，点**验证并保存**。密钥以 `mgk_` 开头，在 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 的控制台创建。
3. 回到对话框，点输入框右下角的模型名称，选择 ModelGo 这一组里的模型。不需要重启。

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshot-key-zh-dark.png">
  <img alt="插件 → ModelGo 设置页：API 密钥输入框还是空的，右边是「验证并保存」按钮" src="docs/images/screenshot-key-zh-light.png" width="100%">
</picture>
<br><sub>② 在这里粘贴 Key，点「验证并保存」（图为粘贴 Key 之前的界面）</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshot-picker-zh-dark.png">
  <img alt="DSH 的模型选择器已打开，ModelGo 分组下列出可用的模型" src="docs/images/screenshot-picker-zh-light.png" width="100%">
</picture>
<br><sub>③ 在模型选择器里选 ModelGo 的模型（列表以你的 Key 为准）</sub>
</td>
</tr>
</table>

同一个输入框也在**设置 → 模型**的 [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 一行里。

密钥在保存前会先向站点验证，填错了会当场提示。它保存在 DSH 凭据库里，不会写进配置文件，也不会再次显示。

无界面或脚本场景，可以改为在启动 DSH 的环境里设置：

```sh
export MODELGO_API_KEY=mgk_...
```

## 功能

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-zh-dark.svg">
  <img alt="一次请求的路径：DeepSeek Harness（Key 在 DSH 凭据库）→ ModelGo 插件（在本机运行，只做路由，不改写、不转换协议）→ api.modelgo.ai（HTTPS）→ 上游模型服务（由 ModelGo 接入）" src="docs/images/flow-zh-light.svg" width="100%">
</picture>

- **模型列表来自站点。** 用你的密钥读取 `GET /v1/models`，看到的就是这把密钥能用的模型。列表缓存 10 分钟，并保存在本地，重启后立刻可用。
- **每个模型走站点为它开放的协议。** Claude 模型走 `/v1/messages`，其他对话模型走 `/v1/chat/completions`，以站点的 `GET /v1/models/{model}/endpoints` 为准。
- **上下文窗口和图片输入**取自站点为每个模型发布的信息。
- **思考档位**按 [`data/model-profiles.json`](data/model-profiles.json) 提供，每个档位都用真实的工具调用验证过。不选档位时按模型厂商的默认行为运行，插件不会自己加思考开关。
- **流式输出、工具调用和思考回放**由 DSH 自带的 pi-ai 适配器处理，行为与内置提供商一致。

向量、图片、视频、音频模型不会列出：当前版本只覆盖对话模型。

## 设计原则

| 原则 | 具体做法 |
|---|---|
| **不改写内容** | 提示词、工具调用和回答原样交给 DSH 自带的 pi-ai 适配器，插件不插入、不删减、不换模型。 |
| **Key 只存在 DSH 凭据库** | 界面里保存的 Key 只写进 DSH 凭据库，不写配置文件、不再显示；报错信息里的 Key 会被替换成 `mgk_<redacted>`。用环境变量 `MODELGO_API_KEY` 时，Key 留在你自己的环境里。 |
| **协议原样转发** | 站点为模型开放什么协议就用什么：Claude 走 Anthropic Messages，其他对话模型走 OpenAI Chat Completions。插件不在两种协议之间互相转换。 |

## 已知边界

- **只有通用协议上的能力。** 只有厂商原生接口才有的参数或功能（例如 OpenAI Responses 独有的功能、Gemini 原生接口独有的功能），通过插件用不到。
- **思考档位可能比厂商文档少。** 只提供 `data/model-profiles.json` 里登记并实测过的档位。ModelGo 新上、还没登记的模型默认不提供档位，可以在配置里用 `reasoningLevels` 自己加。
- **上下文长度有兜底值。** 依次取 ModelGo 公布的值、插件内置数据，都没有时按 128K 处理；可用 `contextWindow` 覆盖。
- **单次输出默认最多 32,768 个 token。** ModelGo 目前没有公布每个模型的输出上限，DSH 也没指定时，插件按 32,768（上下文较小的模型取上下文的一半）处理，可能低于厂商上限；可用 `maxTokens` 调高。
- **图片会先压缩。** 只有 ModelGo 标明支持图片输入的模型能传图。发送前单张压到约 1 MB、约 2048×2048 像素以内，一次请求最多 50 张，超大图片的细节可能有损失。
- **DSH 不显示这些模型的费用估算。** 插件不向 DSH 传价格，实际费用以 ModelGo 控制台为准。

## 网络与隐私

- **只连一个地址。** 所有请求都发往 `sites.modelgo.baseURL`（默认 `https://api.modelgo.ai`），没有统计上报，不连其他服务器：
  - `GET /v1/models`：读取模型列表，也用来在保存前验证 Key；
  - `GET /v1/models/{model}/endpoints`：查询某个模型开放的协议；
  - `POST /v1/messages` 或 `POST /v1/chat/completions`：你的对话请求。
- **请求里带什么。** Key（作为鉴权头）、DSH 自带的 `User-Agent`，以及你在 `sites.modelgo.headers` 里加的头。对话内容会发给 ModelGo，再由 ModelGo 转给上游模型服务。
- **本机存了什么。** 模型列表缓存在 `~/.dsh/plugin-data/dsh-modelgo-provider/models-modelgo.json`（设置了 `DSH_HOME` 时在它下面），文件权限 `600`。文件里只有模型列表和 Key 的单向摘要（用来判断缓存是否属于当前 Key），没有 Key 本身。

## 配置项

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
| `catalogTtlMs` | `600000` | 模型列表的缓存时长 |
| `streamIdleTimeoutMs` | `300000` | 流式响应静默超过该时长则中止 |
| `retryPolicy` | DSH 默认 | 模型请求的重试策略 |

模型条目必填 `id`，可选 `name`、`contextWindow`、`maxTokens`、`input`、`reasoningLevels` 和 `api`（`openai-completions`、`anthropic-messages` 或 `openai-responses`）。

## 常见问题

| 现象 | 原因 |
|---|---|
| 模型选择器里没有 ModelGo | 还没有保存密钥。到**插件 → ModelGo**填写 |
| 提示密钥无效 | 密钥填错了，或者已经被删除 |
| 缺少某个预期的模型 | 密钥的策略不允许使用它，或者它不是对话模型 |
| 插件页没有「可更新」 | 插件是用 GitHub 地址装的。卸载后按包名重新添加 |
| 回答在中途被截断 | 可能碰到了默认的输出上限，见[已知边界](#已知边界)，在配置里用 `maxTokens` 调高 |

还没解决？[提一个 issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)，写上模型 ID、插件和 DSH 版本。账号、计费、密钥问题请不要发在公开 issue 里：在[新建 issue 页](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)点「账号、计费、密钥问题」查看联系方式，或在 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 控制台联系我们。

## 开发

```sh
npm test                 # 单元测试，不联网
npm run smoke:e2e        # 真实 dsh + 本地模拟网关：两种协议
npm run smoke:live       # 用环境变量里的密钥对真实站点做只读检查
node scripts/mock-gateway.mjs   # 单独启动模拟网关，手动试密钥输入框
```

`smoke:e2e` 需要 `PATH` 里有 `dsh`（或设置 `DSH_BIN`）。它把打包产物装进隔离的 `DSH_HOME`，不使用真实密钥。

## 许可证

MIT
