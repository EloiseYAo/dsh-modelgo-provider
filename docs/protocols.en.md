[← Back to the README](README.en.md) · [简体中文](protocols.zh.md) · **English** · [日本語](protocols.ja.md) · [한국어](protocols.ko.md)

# How it works and supported protocols

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/flow-en-dark.svg">
  <img alt="How a chat request travels: DeepSeek Harness (key in the DSH credential store) → ModelGo plugin (runs locally, only routes, passes content and protocol through as is) → api.modelgo.ai (HTTPS) → upstream model services (connected by ModelGo)" src="images/flow-en-light.svg" width="100%">
</picture>

- **Models come from the site.** `GET /v1/models`, read with your key, gives every chat model the key may use. By default the picker lists those ModelGo's model marketplace shows; the others are not listed, apart from the ones [Known limits](design.en.md#known-limits) names. The list is cached for 10 minutes and kept on disk, so it is available at once after a restart.
- **Each model uses the protocol the site offers for it.** Claude models go to `/v1/messages`; other chat models go to `/v1/chat/completions`, and a model offered on Responses only goes to `/v1/responses`, as the site's `GET /v1/models/{model}/endpoints` says. The image tool uses the image protocol the site offers for the image model you picked.
- **Context window and image input** come from what the site publishes for each model.
- **Reasoning levels** follow [`data/model-profiles.json`](../data/model-profiles.json), each level checked with a real tool call. When you pick no level (the menu shows Default), the model runs on its vendor's default and the request carries no reasoning switch at all: a model that thinks by default thinks, one that does not does not. Thinking takes longer and costs more; choose Off if you do not want it. If the menu says Off and you want the model to think, choose Default. This is about the conversation itself: requests DSH makes on its own, such as compacting the context, auto-review and titles, stay as they were. Switching to another model sets the level back to Default, so choose it again if you need to. A few models cannot have thinking turned off by their vendor's design (claude-opus-5.5 and glm-5.3, for example) and may think even with Off.
- **Streaming, tool calls and reasoning replay** are handled by the pi-ai adapter that DSH itself ships, so behaviour matches the built-in providers.

Embedding, video and audio models are not listed. Image models do not appear in the picker; only the image tool uses them.

## Protocols ModelGo supports

The ModelGo gateway speaks several protocols, all with the same key. The table lists what the international site `https://api.modelgo.ai` offers today; which of them a model is offered on is given by `GET /v1/models/{model}/endpoints` or the model's page on the website.

| Protocol | Endpoint | Models |
|---|---|---|
| **OpenAI Chat Completions** | `POST /v1/chat/completions` | Chat models |
| **OpenAI Responses** | `POST /v1/responses` | Chat models |
| **Anthropic Messages** | `POST /v1/messages`; token counting: `POST /v1/messages/count_tokens` | Chat models |
| **Google Gemini API** (generateContent / streamGenerateContent) | `POST /v1beta/models/{model}:generateContent`, `POST /v1beta/models/{model}:streamGenerateContent`; `POST /v1beta/interactions` | Gemini family |
| OpenAI Embeddings | `POST /v1/embeddings` | Embedding models |
| OpenAI Images (generation and edits) | `POST /v1/images/generations`, `POST /v1/images/edits` | Image models |
| OpenAI speech | `POST /v1/audio/speech` | Speech models |
| Rerank | `POST /v1/rerank` | Rerank models |
| OpenAI-style video tasks | create `POST /v1/video/generations`, query `GET /v1/videos/{task_id}` | Video models |
| Model list | `GET /v1/models` | — |

Vendors' own APIs:

| Protocol | Endpoint | Models |
|---|---|---|
| Volcengine Ark video generation tasks | `POST /v1/content_generation/tasks` (Ark's own `POST /api/v3/contents/generations/tasks` works too) | Seedance and other video models |
| Volcengine Ark Seedream image generation | `POST /api/v3/images/generations` | Seedream image models |
| Alibaba Cloud Model Studio (DashScope) Wan video generation | `POST /api/v1/services/aigc/video-generation/video-synthesis` | Wan video models |
| Model Studio Qwen-Omni-Realtime (WebSocket) | `/api-ws/v1/realtime` | Realtime speech models |
| MiniMax speech synthesis T2A v2 | `POST /minimax/v1/t2a_v2` | MiniMax speech models |
| TypeSafe System One | `POST /v1/systemone` | Specific models |

The key goes in `Authorization: Bearer`, `x-api-key` or `x-goog-api-key`. The Gemini API offers the endpoints in the table only.

In DSH conversations the plugin uses the first three chat protocols, and the image tool the OpenAI Images generation endpoint; the others are there for your own SDK or code.
