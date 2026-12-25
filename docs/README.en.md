<div align="center">

[Changelog](CHANGELOG.en.md) · [Report a problem](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) · [简体中文](../README.md) · **English** · [日本語](README.ja.md) · [한국어](README.ko.md)

<a href="https://modelgo.ai/?utm_source=dsh-market&amp;utm_medium=sponsorship&amp;utm_content=market_first_plugin&amp;campaign_id=dsh-market&amp;ad_group_id=market_first_plugin"><picture>
<source media="(prefers-reduced-motion: reduce)" srcset="images/banner/modelgo-en.webp" />
<img src="images/banner/modelgo-en-motion.webp" width="100%" alt="ModelGo: save up to 70% (vs. vendors' official prices) · 100+ models with one key · OpenAI, Anthropic, Gemini &amp; more APIs · 99.5% SLA · Price card: three models with the official price, the ModelGo price and the saving (output price) · Get started at modelgo.ai" />
</picture></a>

A model plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH): paste one [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) key and use ModelGo's models in DSH.

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![DSH 0.2.1 – 0.4.x](https://img.shields.io/badge/DSH-0.2.1%20%E2%80%93%200.4.x-1f47ff)](https://github.com/deepseek-ai/deepseek-harness)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](../LICENSE)

</div>

## 📦 Install

Desktop app: **Plugins → Add plugin**, enter `@model-go/dsh-modelgo-provider`.

Command line:

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.13.0
```

Use `--profile tui` or `--profile headless` for those profiles.

> [!IMPORTANT]
> 📌 Install by package name, not by GitHub address: DSH offers updates only for plugins installed from npm.

Requires DSH 0.2.1-rc.1 or later and below 0.5.0, but not 0.5.0 or its prereleases. From DSH 0.2.3, the command-line version needs Node.js 24.22.3+ (24.x) or 26.13.1+.

## 🔑 Set your key

1. Click **ModelGo** in the left sidebar (or open **Plugins → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)**: it is the same page).
2. Paste your API key and click **Verify and save**. A key starts with `mgk_` and is created in the [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) console.
3. Back in a conversation, click the model name at the bottom right of the composer and pick a model from the ModelGo group. No restart is needed.

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-key-en-dark.png">
  <img alt="The Get started tab of the ModelGo page in the left sidebar, with the key not set; the banner leads with save up to 70% (vs. vendors' official prices), then 100+ models with one key, OpenAI, Anthropic, Gemini & more APIs and 99.5% SLA; the tabs Get started, Usage, Models and Images; under Connect ModelGo, three steps, the API key field and the Verify and save button" src="images/screenshot-key-en-light.png" width="100%">
</picture>
<br><sub>② Paste the key here, then Verify and save (shown before a key is pasted)</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-picker-en-dark.png">
  <img alt="The DSH model picker, open, with the available models listed under the ModelGo group" src="images/screenshot-picker-en-light.png" width="100%">
</picture>
<br><sub>③ Pick a ModelGo model in the picker (the list depends on your key)</sub>
</td>
</tr>
</table>

The key is checked before it is saved, and kept only in the DSH credential store. The plugin interface is in Chinese and English.

For headless or scripted use, set the key in the environment that starts DSH instead:

```sh
export MODELGO_API_KEY=mgk_...
```

> [!NOTE]
> After updating to 0.13.0 from an earlier version, look at the **reasoning level** in the model menu:
> - It says Default and you do not want the model to think: choose Off once.
> - It still says Off and you want the model to think: choose Default.

## ✨ What it does

| You want to | What the plugin does |
|---|---|
| 🤖 **Use ModelGo models in DSH** | Adds a ModelGo group to the model picker, with the chat models your key may use. |
| 🔌 **See whether the key works** | The top of the **ModelGo** page always shows the key in use and the connection. |
| 💰 **Balance and quota** | See the account balance, what this key can still spend, and its budgets. |
| 🔎 **See where tokens and time go** | The **Insight** tab adds up every DSH session on this computer, whatever the provider, and estimates what ModelGo would save. Read on this computer only, never uploaded. |
| 📋 **Keep the picker short** | Switch models on or off, search and rename them on the **Models** tab; changes apply at once. |
| 🎯 **Decide which model to use** | **Pick by use** recommends up to three models each for coding, everyday questions, long documents and more. |
| 🧮 **Know roughly what you spend** | Each answer shows its estimated cost, and the **Usage** tab adds it up by day, model and project. |
| ⏰ **Avoid peak-hour prices** | Tells you when the conversation's model is in peak hours, and which models cost less right now. |
| 🎨 **Generate images in a conversation** | Turn it on in the **Images** tab, then ask for a picture; off by default, and **every image is charged**. |
| 🩺 **Find out why a model does not work** | **Self-check and updates**, at the foot of the **Usage** tab, goes through the network, key and models, and says what to do next. |
| 🔄 **Update the plugin** | The page says when a new version is out, and two clicks install it; automatic updates are off by default. |

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="The Models tab of the ModelGo page: the connection, the masked key, Replace key and Console at the top; one line names the price source, currency, how many models are priced and when they were read; Pick by use lists three models for Coding, each with its score, cost per task, price, Show in list and New chat; then a search box, the filters and By discount; the Claude group is open, each row showing the model, Image input, the ModelGo price, New chat and a switch, and a discounted one also the official price struck out and the discount badge" src="images/screenshot-models-en-light.png" width="100%">
</picture>
<br><sub>Models grouped by vendor: choose which appear, and rename them</sub>
</td>
<td width="50%" align="center">
<img alt="The Usage tab of the ModelGo page, last 7 days: the saving against official prices first and largest, then estimated cost, tokens, calls, cache hits and what the cache saved; below, the usage trend, 13 weeks of Token Activity squares and the split by model" src="images/screenshot-usage-en.png" width="100%">
<br><sub>The Usage tab: what you spent, and on what</sub>
</td>
</tr>
</table>

Costs are estimated at ModelGo's published prices, not your actual bill. Save up to 70% with ModelGo (vs. vendors' official prices); questions about a price: feedback@modelgo.com.

## 🔒 Network and privacy

- Conversations go to ModelGo (default `https://api.modelgo.ai`) with your key, their content and the plugin and DSH versions; ModelGo forwards them to the upstream model.
- Reading the public prices and offers, and checking for a new plugin version, sends no key and no conversation content.
- There is no telemetry; usage records stay on your computer and hold no conversation content.

In full: [Network and privacy](privacy.en.md)

## ❓ Troubleshooting

Start on the **Usage** tab of the **ModelGo** page: open **Self-check and updates** at its foot, and it says what to do next.

| Symptom | What to do |
|---|---|
| No ModelGo group in the model picker | No key is saved yet: set it on the **ModelGo** page. |
| The key is reported as not valid | It is mistyped or has been deleted. |
| A model is missing | Find it on the **Models** tab with "Hidden" or "Not in marketplace" under **More filters**, then switch it on. |
| The model does not generate images when asked | Turn image generation on in the **Images** tab, and pick an image model. |
| ModelGo is gone during an update | It is usually back in a minute or two; if DSH was quit half-way, install it again with **Add plugin**. The key and settings are kept. |
| An answer stops partway | It may have hit the default output cap: raise `maxTokens` in the [configuration](configuration.en.md). |

Still stuck? See [more problems](troubleshooting.en.md), or [open an issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) with the text from **Copy diagnostics**. Do not post account, billing or key problems in a public issue: pick "Account, billing or key problems" on the same page to reach us.

## 📚 Documentation

- [Features in detail](features.en.md): the rules for balance, choosing models, Pick by use, images and new models
- [Cost estimates and usage](costs.en.md): how costs and discounts are worked out, and how to read the usage dashboard
- [Updating the plugin](updates.en.md): how updates and automatic updates run, and what to do when one fails
- [How it works and supported protocols](protocols.en.md): where requests go, and which APIs ModelGo offers
- [Configuration](configuration.en.md): every setting and its default
- [Design principles and known limits](design.en.md): what the plugin does not do, and its limits
- [Development](development.en.md): tests, DSH versions checked, redrawing the banner

## 📄 License

MIT. Third-party material: [CREDITS](CREDITS.md).
