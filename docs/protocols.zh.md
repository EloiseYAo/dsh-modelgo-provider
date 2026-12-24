[← 返回 README](../README.md) · **简体中文** · [English](protocols.en.md) · [日本語](protocols.ja.md) · [한국어](protocols.ko.md)

# 工作方式与支持的协议

## 工作方式

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/flow-zh-dark.svg">
  <img alt="一次对话请求的路径：DeepSeek Harness（Key 在 DSH 凭据库）→ ModelGo 插件（在本机运行，只做路由，不改写、不转换协议）→ api.modelgo.ai（HTTPS）→ 上游模型服务（由 ModelGo 接入）" src="images/flow-zh-light.svg" width="100%">
</picture>

- **模型列表来自站点。** 用你的密钥读取 `GET /v1/models`，得到这把密钥能用的全部对话模型。选择器默认列出其中在 ModelGo 模型广场展示的；没展示的默认不列出，哪些会保留见[已知边界](design.zh.md#已知边界)。列表缓存 10 分钟，并保存在本地，重启后立刻可用。
- **每个模型走站点为它开放的协议。** Claude 模型走 `/v1/messages`，其他对话模型走 `/v1/chat/completions`，只开放 Responses 的模型走 `/v1/responses`，以站点的 `GET /v1/models/{model}/endpoints` 为准。生图工具使用站点为所选生图模型开放的图片协议。
- **上下文窗口和图片输入**取自站点为每个模型发布的信息。
- **思考档位**按 [`data/model-profiles.json`](../data/model-profiles.json) 提供，每个档位都用真实的工具调用验证过。不选档位时（菜单显示 Default）按模型厂商的默认行为运行，请求里不带任何思考开关：厂商默认会思考的就思考，默认不思考的就不思考。思考会增加等待时间和费用，不想要就选 Off。菜单显示 Off 而你想让它思考，就改选 Default。这只管对话本身：DSH 自己发起的压缩上下文、自动审查、生成标题等请求不跟着变，和以前一样。换到另一个模型后，档位会回到 Default，需要的话再选一次。少数模型厂商不支持关闭思考（例如 claude-opus-5.5、glm-5.3），选了 Off 也可能照样思考。
- **流式输出、工具调用和思考回放**由 DSH 自带的 pi-ai 适配器处理，行为与内置提供商一致。

向量、视频、音频模型不会列出。图片模型不出现在选择器里，只供生图工具使用。

## ModelGo 支持的协议

ModelGo 网关兼容多种协议，同一个 Key 都能用。下表是国际站 `https://api.modelgo.ai` 目前开放的接口，每个模型开放哪几种，以 `GET /v1/models/{model}/endpoints` 或官网模型页为准。

| 协议 | 接口路径 | 适用模型 |
|---|---|---|
| **OpenAI Chat Completions** | `POST /v1/chat/completions` | 对话模型 |
| **OpenAI Responses** | `POST /v1/responses` | 对话模型 |
| **Anthropic Messages** | `POST /v1/messages`；计 token：`POST /v1/messages/count_tokens` | 对话模型 |
| **Google Gemini API**（generateContent / streamGenerateContent） | `POST /v1beta/models/{model}:generateContent`、`POST /v1beta/models/{model}:streamGenerateContent`；`POST /v1beta/interactions` | Gemini 系列 |
| OpenAI Embeddings | `POST /v1/embeddings` | 向量模型 |
| OpenAI Images（生成、编辑） | `POST /v1/images/generations`、`POST /v1/images/edits` | 生图模型 |
| OpenAI 语音合成 | `POST /v1/audio/speech` | 语音模型 |
| Rerank | `POST /v1/rerank` | 重排模型 |
| OpenAI 风格视频任务接口 | 创建 `POST /v1/video/generations`，查询 `GET /v1/videos/{task_id}` | 视频模型 |
| 模型列表 | `GET /v1/models` | — |

厂商原生接口：

| 协议 | 接口路径 | 适用模型 |
|---|---|---|
| 火山方舟视频生成任务接口 | `POST /v1/content_generation/tasks`（方舟写法 `POST /api/v3/contents/generations/tasks` 也可以） | Seedance 等视频模型 |
| 火山方舟 Seedream 图片生成 | `POST /api/v3/images/generations` | Seedream 图片模型 |
| 阿里云百炼（DashScope）万相视频生成 | `POST /api/v1/services/aigc/video-generation/video-synthesis` | 万相视频模型 |
| 百炼 Qwen-Omni-Realtime（WebSocket） | `/api-ws/v1/realtime` | 实时语音模型 |
| MiniMax 语音合成 T2A v2 | `POST /minimax/v1/t2a_v2` | MiniMax 语音模型 |
| TypeSafe System One | `POST /v1/systemone` | 特定模型 |

鉴权头 `Authorization: Bearer`、`x-api-key`、`x-goog-api-key` 都可以。Gemini API 只提供表里列出的接口。

DSH 对话使用前三种协议。生图工具支持 OpenAI Images、ModelGo Images 和 Gemini generateContent。
