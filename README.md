<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-en-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-en-light.svg">
  <img alt="ModelGo × DeepSeek Harness: ModelGo's models, right in the DSH model picker. Install → paste key → pick a model." src="docs/images/hero-en-light.svg" width="100%">
</picture>

**[Install](#install) · [Set your key](#set-your-key) · [What it does](#what-it-does) · [Troubleshooting](#troubleshooting)**

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](LICENSE)

Current version **0.3.3** · Works with **DSH 0.2.1 – 0.3.x** · New in this release: DSH 0.3 and 0.2.3 support, fixing the plugin failing to load on 0.2.3 and later ([#2](https://github.com/modelgo/dsh-modelgo-provider/issues/2))

[中文](README.zh.md) | **English**

</div>

[ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) model provider for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh): adds ModelGo models to the DSH model picker. Install it, paste a key, and pick a model in any conversation.

## Install

Desktop app: **Plugins → Add plugin**, enter `@model-go/dsh-modelgo-provider`.

Command line:

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.3.3
```

Use `--profile tui` or `--profile headless` for those profiles.

> [!IMPORTANT]
> Install by package name, not by GitHub address: DSH offers updates only for plugins installed from npm.

Requires DSH `>=0.2.1-rc.1 <0.4.0` (0.2.x and 0.3.x); CI runs the plugin on 0.2.1-rc.2, 0.2.2-rc.1, 0.2.2-rc.5, 0.2.3-alpha.4 and 0.3.0-rc.2. DSH 0.2.3 and later need Node.js 24.22.3+ (24.x) or 26.13.1+; the desktop app ships its own.

## Set your key

This is the only step after installing:

1. Open **Plugins → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)**.
2. Paste your API key and click **Verify and save**. A key starts with `mgk_` and is created in the [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) console.
3. Back in a conversation, click the model name at the bottom right of the composer and pick a model from the ModelGo group. No restart is needed.

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshot-key-en-dark.png">
  <img alt="The Plugins → ModelGo page: an empty API key field with the Verify and save button beside it" src="docs/images/screenshot-key-en-light.png" width="100%">
</picture>
<br><sub>② Paste the key here, then Verify and save (shown before a key is pasted)</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screenshot-picker-en-dark.png">
  <img alt="The DSH model picker, open, with the available models listed under the ModelGo group" src="docs/images/screenshot-picker-en-light.png" width="100%">
</picture>
<br><sub>③ Pick a ModelGo model in the picker (the list depends on your key)</sub>
</td>
</tr>
</table>

The same field is in the ModelGo row of **Settings → Models**.

The key is checked against the site before it is saved, so a mistyped key is refused on the spot. It is kept in the DSH credential store, never written to a config file and never shown again.

For headless or scripted use, set the key in the environment that starts DSH instead:

```sh
export MODELGO_API_KEY=mgk_...
```

## What it does

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flow-en-dark.svg">
  <img alt="How a request travels: DeepSeek Harness (key in the DSH credential store) → ModelGo plugin (runs locally, only routes, passes content and protocol through as is) → api.modelgo.ai (HTTPS) → upstream model services (connected by ModelGo)" src="docs/images/flow-en-light.svg" width="100%">
</picture>

- **Models come from the site.** The list is read from `GET /v1/models` with your key, so you see exactly the models your key may use. It is cached for 10 minutes and kept on disk, so it is available at once after a restart.
- **Each model uses the protocol the site offers for it.** Claude models go to `/v1/messages`; other chat models go to `/v1/chat/completions`, as the site's `GET /v1/models/{model}/endpoints` says.
- **Context window and image input** come from what the site publishes for each model.
- **Reasoning levels** follow [`data/model-profiles.json`](data/model-profiles.json), each level checked with a real tool call. When you pick no level, the model runs on its vendor's default: the plugin sends no reasoning switch of its own.
- **Streaming, tool calls and reasoning replay** are handled by the pi-ai adapter that DSH itself ships, so behaviour matches the built-in providers.

Embedding, image, video and audio models are not listed: this version covers chat models only.

## Design principles

| Principle | What it means in practice |
|---|---|
| **Content is not rewritten** | Prompts, tool calls and answers go through the pi-ai adapter that DSH ships. The plugin adds nothing, removes nothing and never swaps the model. |
| **The key lives only in the DSH credential store** | A key saved in the UI goes to the DSH credential store only: never to a config file, never shown again. Error messages show it as `mgk_<redacted>`. With `MODELGO_API_KEY`, the key stays in your own environment. |
| **Protocols are passed through as is** | Each model is called on the protocol the site offers for it: Anthropic Messages for Claude, OpenAI Chat Completions for other chat models. The plugin never translates one into the other. |

## Known limits

- **Only what the common protocols carry.** Parameters or features that exist only on a vendor's own API, such as features only in OpenAI's Responses API or only in Gemini's native API, are not available through the plugin.
- **Possibly fewer reasoning levels than the vendor documents.** Only the levels listed and tested in `data/model-profiles.json` are offered. A model that is new on ModelGo and not yet listed offers none; add them with `reasoningLevels`.
- **Context length has a fallback.** Taken from what ModelGo publishes, then from the plugin's built-in data, then 128K. Override it with `contextWindow`.
- **Output is capped at 32,768 tokens by default.** ModelGo does not yet publish per-model output limits. When DSH sets none either, the plugin uses 32,768 (half the context window for small models), which can be lower than the vendor's limit. Raise it with `maxTokens`.
- **Images are shrunk first.** Only models that ModelGo marks as accepting images take them. Each image is reduced to about 1 MB and about 2048×2048 pixels, with at most 50 per request, so very large images can lose detail.
- **DSH shows no cost estimate for these models.** The plugin does not pass prices to DSH; your ModelGo console shows the actual charges.

## Network and privacy

- **One address only.** Every request goes to `sites.modelgo.baseURL` (default `https://api.modelgo.ai`). There is no telemetry and no other server:
  - `GET /v1/models` reads the model list, and checks a key before it is saved;
  - `GET /v1/models/{model}/endpoints` asks which protocol a model is offered on;
  - `POST /v1/messages` or `POST /v1/chat/completions` carries your conversation.
- **What a request carries.** Your key (as the auth header), DSH's own `User-Agent`, and any headers you add in `sites.modelgo.headers`. Conversation content goes to ModelGo, which forwards it to an upstream model service.
- **What is kept on disk.** The model list is cached in `~/.dsh/plugin-data/dsh-modelgo-provider/models-modelgo.json` (under `DSH_HOME` when it is set), mode `600`. The file holds the model list and a one-way digest of the key, used to tell whether the cache belongs to the current key. It never holds the key itself.

## Configuration

Everything is optional. Override the plugin row in your profile's `cordis.patch.yml`:

```yaml
- id: modelgo
  config:
    sites:
      modelgo:
        models:                   # non-empty: serve exactly these models
          - id: some-new-model
            contextWindow: 256000
            input: [text, image]
            reasoningLevels: [off, low, high]
```

| Field | Default | Meaning |
|---|---|---|
| `sites.modelgo.enabled` | `true` | Show ModelGo in the model picker |
| `sites.modelgo.apiKeyEnv` | `MODELGO_API_KEY` | Credential reference holding the key |
| `sites.modelgo.baseURL` | `https://api.modelgo.ai` | Site address |
| `sites.modelgo.displayName` | `ModelGo` | Group heading in the picker |
| `sites.modelgo.headers` | none | Extra HTTP headers |
| `sites.modelgo.models` | `[]` | Empty serves every chat model the site lists; a list serves exactly those |
| `catalogTtlMs` | `600000` | How long a fetched model list is reused |
| `streamIdleTimeoutMs` | `300000` | Abort a stream that stays silent this long |
| `retryPolicy` | DSH default | Retry policy for model requests |

A model entry takes `id`, and optionally `name`, `contextWindow`, `maxTokens`, `input`, `reasoningLevels` and `api` (`openai-completions`, `anthropic-messages` or `openai-responses`).

## Troubleshooting

| Symptom | Cause |
|---|---|
| No ModelGo group in the model picker | No key is saved yet. Set it under **Plugins → ModelGo** |
| The key is reported as not valid | The key is mistyped or has been deleted |
| A model you expect is missing | Your key's policy does not allow it, or it is not a chat model |
| The plugin page never shows "update available" | The plugin was installed from a GitHub address. Remove it and add it again by package name |
| An answer stops partway | It may have hit the default output cap; see [Known limits](#known-limits) and raise `maxTokens` |

Still stuck? [Open an issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) with the model id and the plugin and DSH versions. For account, billing or key problems, do not post in a public issue: pick "Account, billing or key problems" on the [new issue page](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) for our contact address, or reach us from the [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) console.

## Development

```sh
npm test                 # unit tests, no network
npm run smoke:e2e        # real dsh + local mock gateway: both protocols
npm run smoke:live       # read-only check against the real site, using the key from the environment
node scripts/mock-gateway.mjs   # the mock on its own, to try the key field by hand
```

`smoke:e2e` needs `dsh` on `PATH` (or `DSH_BIN`). It installs the packed tarball into an isolated `DSH_HOME` and uses no real key.

## License

MIT
