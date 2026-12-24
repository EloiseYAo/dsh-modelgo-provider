<div align="center">

[简体中文](../README.md) | **English** | [日本語](README.ja.md) | [한국어](README.ko.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/hero-en-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="images/hero-en-light.svg">
  <img alt="ModelGo × DeepSeek Harness: ModelGo's models, right in the DSH model picker. Install → paste key → pick a model." src="images/hero-en-light.svg" width="100%">
</picture>

**[Install](#-install) · [Set your key](#-set-your-key) · [What it does](#-what-it-does) · [Troubleshooting](#-troubleshooting)**

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](../LICENSE)

Current version **0.13.0** · Works with **DSH 0.2.1 – 0.4.x** · In this release: **when you have not chosen a reasoning level, a model now runs on its vendor's default**, and the menu shows Default. Until now, choosing nothing was treated as Off, so many models that think by default (Claude Opus 5, Claude Sonnet 5, GPT-5.5, GPT-6 Sol, and most Qwen, GLM and DeepSeek models, for example) did not think. They now will: answers are usually better, but take longer and cost more. After updating, look at the reasoning level in the model menu. If it says Default and you do not want the model to think, choose Off once (the old menu showed Off to begin with, and clicking it again was not saved). If it still says Off and you do want it to think, choose Default (this happens if you picked the model with the `/model` command, for example: DSH saved Off along with it). Requests DSH makes on its own (compacting the context, auto-review, titles and the like) are not affected

**What changed in 0.12.1**: you can now pick how hard `deepseek-flash` thinks: choose Low, High or Max as the reasoning level in the model menu, or Off to turn thinking off; if you choose nothing it thinks by DeepSeek's own default, as before; it works as soon as you update, with no need to save the key again

**What changed in 0.12.0**: below the banner, the ModelGo page now shows the key's name, the account balance, what this key can still spend, and its limit and budgets (all approximate); a balance that is too low, or an amount overdue, is said there with **Top up**; a team key sees neither the account balance nor any budget amount: it shows what this key can still spend, its own limit, and whether the budget the team shares is used up ("Unknown" when that cannot be read); when ModelGo refuses a call in a conversation because the balance is too low, the reason appears under that turn with **Top up** and **Try again** (which sends "Continue" in the conversation); when the key's limit or a budget is used up there is **Try again** only; this notice shows only under the latest turn, the one that failed, and is gone once a new turn starts or DSH restarts; an image that fails because the balance is too low offers **Top up** only; **Try again** needs DSH 0.2.2-rc.2 or later; **Top up** follows the gateway address: `api.modelgo.com` opens the console of the mainland China site, and any address other than `api.modelgo.ai` and `api.modelgo.com` has no such link; the balance needs support from the ModelGo gateway: when it cannot be read this part is not shown, except that figures read before stay, greyed out, when the gateway says to try later

**What changed in 0.11.0**: **Pick by use** on the Models tab now recommends by priority (score, balance or cost): up to three cards for each use, labelled **Top score**, **Balanced** or **Budget**; each card gives the ranking score and a cost: for Coding, Long documents and Images and photos the cost per task in the ranking, for Everyday questions and High volume, low cost a blended price (per million tokens, 3 parts input to 1 part output), and the Balanced and Budget cards add how much less that is than the top scorer's; the top score for **Coding** is claude-fable-5.2, and **Everyday questions** puts Balanced first; the **Recommended** label and filter and **Recommended only** follow the new list; GLM models carry the Z.ai mark, and `jev-*` models (where your list has them) get a TypeSafe group of their own; when you update by hand, a panel at the bottom right shows the step and the time so far after you confirm **Update**, and the result at the end; a version published less than an hour ago gets no update line or button yet, and the **Self-check** tab says it was just published; automatic updates (off by default) only install a version that has been out for 24 hours, and when the same version keeps failing, the wait before the next try doubles each time, from 24 hours up to 8 days; these update changes start with 0.11.0 and do not apply to the update to 0.11.0 itself; the plugin can be installed on DSH 0.4.x, checked on 0.4.0-alpha.1

</div>

<div>
<a href="https://modelgo.ai/?utm_source=dsh-market&amp;utm_medium=sponsorship&amp;utm_content=market_first_plugin&amp;campaign_id=dsh-market&amp;ad_group_id=market_first_plugin"><picture>
<source media="(prefers-reduced-motion: reduce)" srcset="images/banner/modelgo-en.webp" />
<img src="images/banner/modelgo-en-motion.webp" width="100%" alt="ModelGo: save up to 70% (vs. vendors' official prices) · 100+ models with one key · OpenAI, Anthropic, Gemini &amp; more APIs · 99.5% SLA · Get started at modelgo.ai" />
</picture></a>
</div>

[ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) model provider for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh): adds ModelGo models to the DSH model picker. Install it, paste a key, and pick a model in any conversation. ModelGo speaks OpenAI, Anthropic, Google Gemini and more protocols; see [Protocols ModelGo supports](#protocols-modelgo-supports).

> [!NOTE]
> 🌐 The plugin interface is currently available in Chinese and English.

## 📦 Install

Desktop app: **Plugins → Add plugin**, enter `@model-go/dsh-modelgo-provider`.

Command line:

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.13.0
```

Use `--profile tui` or `--profile headless` for those profiles.

> [!IMPORTANT]
> 📌 Install by package name, not by GitHub address: DSH offers updates only for plugins installed from npm.

Requires DSH 0.2.1-rc.1 or later and below 0.5.0, but not 0.5.0 or its prereleases. 0.4.x was checked on 0.4.0-alpha.1. CI runs the plugin on 0.2.1-rc.2, 0.2.2-rc.1, 0.2.2-rc.5, 0.2.3-alpha.4, 0.3.0-rc.2 and 0.4.0-alpha.1. DSH 0.2.3 and later need Node.js 24.22.3+ (24.x) or 26.13.1+; the desktop app ships its own.

## 🔑 Set your key

This is the only step after installing:

1. Click **ModelGo** in the left sidebar (or open **Plugins → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)**: it is the same page). Without a key, the page opens on the **Get started** tab.
2. Paste your API key and click **Verify and save**. A key starts with `mgk_` and is created in the [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) console.
3. Back in a conversation, click the model name at the bottom right of the composer and pick a model from the ModelGo group. No restart is needed.

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-key-en-dark.png">
  <img alt="The Get started tab of the ModelGo page in the left sidebar: the top block reads One key for every model family, with Key in use: Not set; a banner below it: 100+ models with one key, OpenAI, Anthropic, Gemini & more APIs, 99.5% SLA, save up to 70% (vs. vendors' official prices); the tabs Get started, Usage, Models, Images and Self-check; three steps to paste a key, the API key field and the Verify and save button" src="images/screenshot-key-en-light.png" width="100%">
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

The same field is in the [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) row of **Settings → Models**.

The key is checked against the site before it is saved, so a mistyped key is refused on the spot. It is kept in the DSH credential store, never written to a config file and never shown again.

For headless or scripted use, set the key in the environment that starts DSH instead:

```sh
export MODELGO_API_KEY=mgk_...
```

## ✨ What it does

| You want to | What the plugin does |
|---|---|
| 🤖 **Use ModelGo models in DSH** | Adds a ModelGo group to the model picker, with the chat models your key may use. |
| 🔌 **See which key is in use, and whether it works** | The top of the **ModelGo** page in the left sidebar always shows the key in use (only its first and last few characters, such as `mgk_ab…a3f9`), the connection, **Replace key** and **Console**, whichever tab is open. |
| 💰 **See how much money is left** | Below the top block, after the banner, the page shows the key's name, the account balance, what this key can still spend, and its limit and budgets. A team key sees neither the account balance nor any budget amount, only what this key can still spend, its own limit, and whether the budget the team shares is used up. When a call fails because the balance is too low, the conversation offers **Top up** and **Try again** (**Try again** needs DSH 0.2.2-rc.2 or later). This needs support from the ModelGo gateway; when it cannot be read, this part is not shown, except that the last figures stay, greyed out, when the gateway says to try later. |
| 📋 **Keep the picker short** | On the **Models** tab of **Plugins → ModelGo**, models are grouped by vendor. Switch them on or off one by one or a whole group at once, search, filter by Recommended, Image input, Discounted or Hidden, sort by discount, rename them, or keep only the recommended ones. Every change takes effect and is stored as soon as you make it, **Restore defaults** included. Models the site adds later appear by themselves, or wait until you switch them on. |
| 🎯 **Decide which model to use** | **Pick by use** on the **Models** tab lists up to three models each for **Coding**, **Everyday questions**, **Long documents**, **High volume, low cost** and **Images and photos**, each labelled for what it is picked for: **Top score** (highest in the matching ranking on modelgo.ai among the models that qualify, whatever it costs), **Balanced** (the highest score among those with at least 80% of that score for at least a third less, and above the budget one) or **Budget** (the most score per dollar among those with at least 70% of that score for at least a third less). Each comes with its score, its cost and the price (**Balanced** and **Budget** also say how much less they cost than the top scorer), and **New chat** to start with one (where DSH supports it). Each model is compared only at its top-scoring reasoning level; a new chat does not set that level. A model is dropped first when another that qualifies costs no more (or has no higher blended price), scores no lower, and is better on at least one of the two; then different vendors come first, and a label nothing qualifies for is left out. Coding goes by the coding ranking, the rest by the chat ranking; cost is the cost per task in the ranking, or the blended price (3 parts input to 1 part output) for Everyday questions and High volume, low cost. Everyday questions compares only results that ranking timed within 30 seconds; the site ranks neither long documents nor images, so those two first keep only models that fit (context and price rules, or image input and the model description) and then go by the chat score. Each use states what it goes by. The list ships with the plugin, with the date it was checked. A model that is withdrawn, not available to your key, without a price or more than 25% dearer is left out, and a list not checked for more than 90 days is not shown at all. The Recommended label and **Recommended only** follow the same list. |
| 🩺 **Find out why a model does not work** | On the **Self-check** tab, **Run self-check** goes through the DSH version, network, key, model list, protocols and image tool, and says what to do next. It calls no model and costs nothing. |
| 🎨 **Generate images in a conversation** | On the **Images** tab, turn image generation on and pick an image model, then just ask for a picture. It appears under the reply and is saved on your machine. Off by default; **every image is charged**. |
| 🧮 **Know roughly what each call costs** | Under each turn answered by ModelGo you see what that turn and the conversation so far cost, estimated; **Details** lists each call's usage and cost. The **Usage** tab of the **ModelGo** page in the left sidebar adds up usage and estimated cost by day, model, vendor, project and session; the **ModelGo** tab at the top of each session shows that session only: its cost, each turn's cost and the models used. On the **Models** tab each model's row shows its prices, its discount against the struck-out price (a checked official price, or the catalog's list price), bands and peak hours, or "no price", with **New chat** to start a conversation with that model. Estimated at ModelGo's published prices, not your actual bill. Your ModelGo bill is what counts. |
| 📨 **Report a problem** | **Copy diagnostics** gives you versions, counts and error codes to paste into an issue, without your key. |

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="The ModelGo page: a row of vendor marks at the top, the masked key mgk_de…w9Rb, the connection working, 77 of 77 models shown in the picker and images on; on the Models tab, one line names the price source, currency, how many models are priced and when they were read, with Read prices again; then a search box, the All, Recommended, Image input, Discounted and Hidden filters and By discount; the Claude group is open, each row showing the model, Image input, the official price struck out over the ModelGo price, the discount badge, context length, New chat and a switch" src="images/screenshot-models-en-light.png" width="100%">
</picture>
<br><sub>Models grouped by vendor: choose which appear, and rename them</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-self-check-en-dark.png">
  <img alt="The Self-check tab: everything works; DSH version, connection to ModelGo, API key, model list, model protocols and image tool, all six passed, with the image tool on" src="images/screenshot-self-check-en-light.png" width="100%">
</picture>
<br><sub>Self-check: every step, with the result</sub>
</td>
</tr>
<tr>
<td colspan="2" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-image-en-dark.png">
  <img alt="A conversation asking for a drawing of an orange cat on a windowsill, with the generated picture, its file name, size and a Download link under it" src="images/screenshot-image-en-light.png" width="100%">
</picture>
<br><sub>The image tool in a conversation (image by doubao-seedream-5.0-flash)</sub>
</td>
</tr>
</table>

### Generate images

1. On the **Images** tab of **Plugins → ModelGo**, turn on **Generate images in a conversation** and pick an **Image model**. The image switch at the top of the page turns it on too.
2. In any conversation, ask for the image you want. It works from your next message.

> [!WARNING]
> 💳 Every image is charged to your account at ModelGo prices. While the tool is on, the model calls it without asking you each time.

An image can take from several seconds to several minutes, depending on the model and quality. Images are kept in `plugin-data/dsh-modelgo-provider/images` inside your DSH directory and are never deleted automatically.

### Cost estimates

> [!NOTE]
> 💡 Estimated at ModelGo's published prices, not your actual bill. Your ModelGo bill is what counts.

<img alt="Two turns answered by claude-opus-5.5. Under each: ModelGo estimate, this turn $0.0494, conversation $0.0494 and then $0.0988; the second turn's Details are open, listing input 6,200, cache read 18,400, output 1,350 and $0.0494, with the note: estimated at ModelGo's published prices, not your actual bill" src="images/screenshot-cost-turn-en.png" width="100%">

<img alt="The Models tab with Discounted and By discount on: kimi-k3.1-pro at 62% off comes first, then glm-5.3 and others; each row has the struck-out price (official or list) over the ModelGo price; under deepseek-flash a small line gives its peak hours, weekdays 09:00–12:00 and 14:00–18:00 at ×2 (Beijing time)" src="images/screenshot-model-prices-en.png" width="100%">

The usage DSH shows by itself counts tokens, not money (DSH's `TokenUsage` has no cost field), so the plugin works out the cost itself:

- **Prices** are read from the site's public model catalog, without your key, cached for 6 hours and kept on disk. If they cannot be read, the last prices are used; a model never priced shows no estimate. Chats are never held up.
- **The formula** is the usage the API returns × ModelGo's published price per million tokens, with input, cache reads, cache writes and output each at their own price. A model priced by context length bills the whole call at the band its prompt (input + cache reads + cache writes) falls in; a model with peak hours is priced by when the call started, in the time zone the catalog gives, at its base prices (input, output, cache reads and cache writes) × the catalog's multiplier. Peak hours apply on the weekdays the catalog names; where it names none, **they apply Monday to Friday**, and public holidays are not treated apart.
- **Not estimated:** models billed per call, and models that are not billed by tokens such as image, video and speech models, the image tool included.
- Estimates appear under each turn in the conversation, on the session's **ModelGo** tab, on the **Usage** tab of the **ModelGo** page in the left sidebar, and on the **Models** tab (one row per model with its input / output price and discount).
- **Discounts:** the badge beside each model on the Models tab is ModelGo's actual price ÷ the struck-out price, on whichever of input and output saves less, at the usual (off-peak) price. Rounding: the ratio is first read to 0.1% (to the nearest, as catalog prices have four decimals), then rounded up to a whole percent: 0.26661 reads as 26.7%, rounds up to 27% and shows as 73% off. The first step moves the ratio by at most 0.05 percentage points; the second only ever makes the discount shown smaller. The struck-out price is the pre-promotion price in the ModelGo catalog, and it goes by one of two names, shown when you hover it:
  - **Official price:** checked against the vendor's published price (models.dev, LiteLLM) with `scripts/official-prices.mjs` before a release, and the same. A vendor's own USD price must equal the catalog's to its four decimals; a price models.dev converted from CNY (GLM, Kimi, MiniMax, StepFun and Qwen, compared with the vendor's mainland-China official price) must be within 2%, with input, output and cache read all at one rate. The data file keeps, per model, **the vendor source's figures** (not the catalog's) and their currency: input and output apart, and the cache-read price only when the vendor lists one and it agreed too. The struck-out price, the discount (Models tab and picker) and "Saved vs. official" all use these checked figures, so the struck-out price may differ a little (within 2%) from the website's; the price notes say "Official prices checked on &lt;date&gt;". The catalog's current struck-out price only tells whether it is still the price checked (same currency, each figure within 2%); once the catalog changes it or its currency, it is a list price again. A field of the wrong type in the data file (a currency that is not text, a price that is a string, an entry in `catalog_overstated` that is not a model id) makes the whole file broken: no discount and no saving at all.
  - **List price:** a pre-promotion price not checked against the vendor's, or one that changed after it was, picture models' included. The discount is shown all the same; it is just not called official.
  - A model whose head price is the cheapest of several service tiers (Gemini 4's flex, say) shows no discount: which tier a call uses is not known.

  A model whose pre-promotion price was checked by hand to be above the vendor's official price (`catalog_overstated` in the data file, today qwen4-max only) shows no discount, and its calls are left out of the saving against official prices; nor does one with no pre-promotion price or not cheaper than it; nothing is guessed. A model with peak hours has them in a small line under its row (for example `Peak hours weekdays 09:00–12:00, 14:00–18:00: ×2`); during them the row also says what a call costs right now, and the discount and struck-out price stay. **Saved vs. official** on the Usage tab is decided when each call is made, and what the call would have cost at the official price is recorded with it, with its currency: the model had an official price in the same currency, the call's estimate was saved, it was billed at the band from zero (the base price) on a known service tier, and every price it used (input, output, cache reads, cache writes) was set on the ModelGo side (a price left out is not zero, except on a free model) and checked on the official side. Peak-hour calls are compared too (the official price is the base one, so they may cost more). A model whose service tier is not known (`price_tiers` giving any billed item more than one price) shows no discount. The totals, the sessions and the session tab use only these recorded figures, so later catalog changes never change calls already recorded; calls recorded by versions before 0.10.0 keep their cost and are not compared ("no usable comparison not counted"). Dearer than official reads **More than official**; what cost more and what was saved are added at one precision (10⁻⁸) and offset each other, so an exact wash reads "Saved $0". The Usage tab and the session tab show amounts in the currency the calls were priced in, and never add two currencies. **Discounted** shows only the models with one, and **By discount** puts the largest first. On the Images tab, a picture model whose catalog entry has a struck-out price shows it and its discount too, per image for a model billed per image (picture models are not estimated). Before a key is saved, or while the model list cannot be read, the Models tab still lists the catalog's prices and discounts, read only. **Read prices again** fetches the catalog afresh instead of using the cached copy; if that fails, the prices last read stay on screen and the failure is said.
- **New chat** on the Models tab opens a new conversation with that model. DSH keeps it as your default model, so **new sessions use it too**; you can switch back in the model picker.

#### The usage dashboard

**ModelGo** in the left sidebar opens on the **Usage** tab once a key is set. It adds up every call this computer made through ModelGo. With nothing recorded yet, the board still shows, every figure 0, with a line on how to start and a **New session** button. Once there are records it looks like this:

<img alt="The Usage tab of the ModelGo page, last 7 days: estimated cost, tokens, sessions, cache hits, what the cache saved and the saving against official prices at the top; a bar chart of usage by day, 13 weeks of activity squares and the Timing section" src="images/screenshot-usage-en.png" width="100%">

- **Range:** today, last 7 days, last 30 days, all, or **Custom** with a start and an end date (both included; a single day shows by the hour). Only the last 90 days can be picked, because older records have been deleted; the page says so under the dates. Every section follows the range.
- **Totals:** estimated cost, tokens (input / output / cache read / cache write), sessions and calls, cache hit rate, and what the cache saved (cache reads billed at the cache price instead of the input price).
- **Where your input goes:** every call sends the whole context again, so input is often most of the bill. This card splits the period's input into classes, each with ≈ tokens, its share and ≈ input cost, largest first, under the total; the totals are the calls' real input tokens and their recorded input costs added up, and shares, tokens and amounts are spread from those totals so they add up to what is shown. Below them is how much of these calls' input was read from the cache (what that saved is on the cache tile above). When the largest class is one you can change, it adds one tip (tool results the largest: have the model read only the parts it needs, and compact or start a new session when a stretch of work is done; tool definitions the largest: turn off tools or MCP servers you do not use). Classes you cannot or should not change, such as the system prompt or your own messages, get no tip, and neither does a tie for the largest.
  - **Classes:** system prompt; tool definitions (names, descriptions and parameters of the tools and MCP servers turned on); your messages (what you sent, retries, answers to the model's questions, images included); loaded skills (skills you invoked, skill bodies the model loaded with the `skill` tool; a `skill` call that failed counts as a tool result); other injected context (workspace instructions such as AGENTS.md, the skill list DSH adds to every session, working directory, time, todo and plan reminders, compaction summaries and the like; sources the plugin does not know land here too); tool results; earlier thinking; earlier replies and tool call arguments; unattributed (messages or blocks the plugin does not recognise). A message is classed by its role, the source DSH marks it with (`source.kind`) and its block types.
  - **How it is counted:** everything marked ≈ is an estimate. After each call the plugin estimates the share of each class from the length of its content (about four ASCII characters a token, about one token per character of Chinese and other scripts, images by their size), then spreads the call's real input tokens (input + cache read + cache write) by those shares; the cost is the input part of each call's estimate, recorded with the call and spread the same way; it is never priced again at today's prices, and only calls estimated in the page's currency are added. When only some calls have one, the card says so first ("3 calls have a breakdown; 1 of them has an input cost in USD") and the amounts are a known subtotal; a model with no cache-write price is estimated at its input price, and a call that read from the cache of a model with no cache-read price has no amount. The count has a budget far above any real request (50,000 messages, 200,000 blocks, 16 million characters, tool schemas 64 levels deep and 200,000 values); a request past it, or one it cannot read in full, is recorded without a breakdown. Attachments are counted by their name and size line, never by their bytes. The classes add up to the real input, but the split between them is an estimate, not a bill. Cache hits are known only as a total, not by class.
  - Calls recorded before the plugin started tracking this breakdown are excluded, as are calls without input; the card says how many calls it rests on and since when. The session's ModelGo tab shows the same card for that session.

  <img alt="Where your input goes: total ≈8.62M tokens and ≈$5.55; tool results lead with ≈5.17M tokens, ≈$3.35 and 60%, then tool definitions 10.5%, earlier thinking 9.8%, other injected context 6.8%, earlier replies and tool calls 5.9%, system prompt 5.6%, loaded skills 1.1% and your messages 0.3%; below, one tip (have the model read only what it needs, compact or start a new session), the cache hit rate, how many calls the card rests on, and how the estimate is made" src="images/screenshot-usage-inputs-en.png" width="100%">
- **Usage in range** as a bar chart (tokens or estimated cost) and 13 weeks of **activity** squares.
- **By vendor** and **by model:** calls, tokens and share of the cost.
- **Long-context and peak prices:** calls billed at a long-context band or in peak hours, and how much more they cost than the base price.
- **By project** and **by session:** sessions show their DSH title and projects the folder the session works in; a session without a title, or one since deleted, shows as “Untitled session” with its time.
- **Timing:** average, P50 and P95 time to first output, average duration, output speed (tokens per second after the first output) and failure rate (a call you stopped is not a failure), **where response time goes**: of the total time of calls that ended normally, how much was waiting for the first output, thinking, writing text, writing tool arguments and the rest (by the kind of each streamed chunk; the time between two chunks goes to the kind of the later one), and the thinking tokens when the model reports them; then each model's first-output time and output speed side by side, fastest first. Timing is end to end, from this computer to ModelGo and back, network included. Tools run in DSH, out of the plugin's sight, so their time is not in these figures. Calls recorded before 0.7.0 have no timing and are left out; calls recorded before the plugin started tracking the response split are excluded from it. The thinking tokens are of the same calls as the split.
- **Latest calls:** time, model, each kind of token, time to first output / duration (and “failed” or “stopped”), estimated cost, and any band or peak hours that applied.
- Every model's prices and rules are on the **Models** tab next to it.

<img alt="A custom range on the ModelGo usage dashboard: Custom is selected, with From and To date fields; under them, only the last 90 days can be chosen because older records are deleted; the totals and the chart cover the chosen days" src="images/screenshot-usage-range-en.png" width="100%">

<img alt="The Timing section: time to first output (average, P50, P95), average duration, output speed and failure rate, then a table comparing each model's first-output P50 and average, output speed, failure rate and calls, fastest first; the note says timing is end to end, network included" src="images/screenshot-usage-timing-en.png" width="100%">

#### The session's ModelGo tab

At the top of each session, next to Chat, a **ModelGo** tab shows that session only: estimated cost, tokens, calls, cache hits, time to first output and duration, where the session's input goes (the usage page's card, over all of the session's kept records), the cost of each turn (as far as DSH has loaded the session, without opening Chat first), and the models used. When calls of the session have a checked official price, **Saved vs. official** comes first, over all of the session's kept records, and each turn says what it saved (or cost more); the usage page's session rows cover the chosen period, so the two agree when that period holds all of the session. Calls with no usable comparison are left out and said to be, and a session with none says **Nothing to compare** rather than $0. Above, one line of the website's current offers (the plugin page's "Offers & new", first item only, standing still). **Settings** at the top right opens the ModelGo page in the left sidebar. It shows while cost estimates are on.

<img alt="The ModelGo tab at the top of a session, next to Chat and Trajectory: the session's estimated cost, tokens, calls, cache hits and average time to first output; the cost of each of its two turns, and the models used" src="images/screenshot-session-en.png" width="100%">

🔒 Records stay on this computer in `plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl` (mode `600`), one line per call with only the time, session ID, model, token counts, estimated cost (with its currency and, for a call comparable with an official price, what it would have cost at that price, from 0.10.0) and, from 0.7.0, its timing: milliseconds to the first output, milliseconds to the end, and whether it failed or was stopped, with the failure's category only (such as `RATE_LIMIT`); later also the milliseconds spent thinking, writing text and writing tool arguments, the thinking tokens when the API reports them, and the estimated token count of each class of input (a few integers) with the input part of the call's estimate. **No conversation text, no error message text and no key:** the input breakdown measures lengths in memory and keeps only the estimated token count of each class; nothing of it is uploaded. If the estimate fails, the call goes on as usual and its line has no breakdown. A call that fails is recorded even when it reported no tokens, so the failure rate counts it. The dashboard shows the last 90 days and at most 50,000 calls. The file is never rewritten: once it is a week old or holds 10,000 calls it is renamed, whole, to an archive (`usage-modelgo.<time>-<process>-<random>.jsonl`), and an archive is deleted, whole, once every call in it is past 90 days or behind the newest 50,000. Several DSH windows or the CLI running at once each append to the end of the file, with no lock, and do not overwrite each other. **Clear records** at the bottom of the dashboard deletes the file and every archive; if one cannot be deleted (a read-only folder, say) it says the records could not be cleared rather than pretending. A call that cannot be written (disk full, no permission) is counted on the dashboard as not yet written, and written once that works again. While `pricing.enabled` is off nothing is recorded: the ModelGo page in the sidebar still shows (key, models, images and self-check are there), the Usage tab says estimates are off, and the session's ModelGo tab does not appear. DSH builds without plugin sidebar entries do not show the page in the sidebar.

#### Peak-hour hint

When the conversation's ModelGo model is in its peak hours, a line above the message box says so: how many times its usual price it costs now and when the peak ends. It also names up to two of the models you show in the picker that cost less right now on both input and output, with how much less, and a **Switch** button for each. Capabilities may differ between models. **Switching also changes the model new sessions start with**, as choosing in DSH's model picker does; you can switch back there. Without a cheaper model the line gives the peak hours and their end only.

<img alt="Above the message box: deepseek-flash is in peak hours now, 2× its usual price until 18:00. Cheaper right now among your models: glm-5.3-flash, input 54% less and output 60% less, and qwen4-35b-a3b, input 60% less and output 40% less, each with a Switch button; compared at ModelGo's published prices, not your actual bill; capabilities may differ; new sessions will use this model too. On the right: Not again this peak period, and a close button" src="images/screenshot-peak-hint-en.png" width="100%">

It is never a dialog and never takes focus. Each session is told once per peak period; **×** closes it for this session and **Not again this peak period** for every session until the period ends. Prices follow the same rules as the estimates (base × the catalog's multiplier, Monday to Friday when the catalog names no days). Turn it off with `peakHint.enabled: false`; it is also off while `pricing.enabled` is off. It needs DSH's row above the message box; on a DSH without the public call for choosing a session's model it informs without a Switch button.

Estimated at ModelGo's published prices, not your actual bill. Your ModelGo bill is what counts. Save up to 70% with ModelGo (compared with the vendors' official prices). Questions about a price: feedback@modelgo.com.

### Newly launched models

When ModelGo launches models, the plugin puts no notice on the page; the top of the page holds the promo strip alone. New models show quietly instead:

- ModelGo in the sidebar shows a count, "N new", or a dot on the collapsed rail (on DSH builds whose sidebar rows take extra content). **Opening the Models tab** counts as having seen them: the batch, image models included, goes into the list kept on this computer and the count goes away.
- On the Models and Images tabs, newly launched models carry a "New" tag, and the Models tab's **New** filter lists the chat models that carry it. Image models with the tag are not in the chat list, so under the filter a line above the list names them, with **Images tab**.

<img alt="Two screenshots side by side. Left: with new models, ModelGo in the sidebar shows 7 new; the top of the page holds the promo strip alone, with no close button and no notice. Right: after opening the Models tab the count is gone; on the New filter a line above the list names 3 new image models with Images tab, then the chat models tagged New" src="images/screenshot-new-models-en.png" width="100%">

What counts as new: only models your key can use and the website's price catalog lists. The "New" tag follows the catalog: a model it flags as new (`is_new`), or one not yet in the list kept on this computer. The sidebar counts only the latter. The first time (a new install, or the first start after upgrading to a version with this feature) there is no list yet. Rather than calling every model new, the plugin goes by the catalog's `is_new` flag, and for a model the catalog gives no flag, by a `released_at` within the last 30 days. Every other model goes straight onto the list. While the model list or the price catalog cannot be read, or the catalog lists none of the models your key can use, nothing is counted and the list is left as it is. A list file that is damaged or in a format the plugin does not know is kept as it is: nothing is counted, and nothing is written over it.

The **New-model count in the sidebar** switch at the bottom of the Models tab, or `newModelNotice.enabled: false`, turns the sidebar count off; the "New" tags and the **New** filter stay. The feature reads the price catalog, so it is also off while `pricing.enabled` is off. Whether a new model appears in the model picker by itself is still up to **Models the site adds later** on the Models tab (shown automatically by default).

### Automatic updates

When a new version of the plugin is out, the plugin page says so, and two clicks update it. DSH's plugin manager does the installing, its checks and the rollback of a failed install (the same as **Update** on the Plugins page). The plugin downloads and replaces no files itself and runs no commands. DSH decides which npm registry to download from.

- **When a new version is out.** A line under the promo strip on the plugin page says "ModelGo plugin vX is available", with **Update**. **Update** shows what will happen; **Update now** hands it to DSH. With DSH's live reload on, ModelGo leaves the page during the update; with it off, the new version is installed beside the old one, which keeps running until DSH restarts. During the update a panel at the bottom right (only when you update by hand, not for an automatic update) shows the step and the time so far, and the result at the end. When the update did not go through, it adds the reason (when DSH gives one). The panel can be put away and comes back with the result. Where DSH has put the old version back, it also gives a command to run in a terminal; not where this profile's folder cannot be told for sure (`DSH_HOME` somewhere other than the default, for one), where the registry address carries a login, or on Windows. With no answer from DSH after 10 minutes it says the result is not known yet and stops counting: DSH may still be installing, so do not quit it, and check the version on the Plugins page later; an answer that comes after all replaces this. Reloading the page during an update does not bring the panel back; while there is no result yet, the line on ModelGo's page says how things stand: still updating, the new version running but not yet confirmed by DSH, or the result not known yet. It usually takes a minute or two, longer on a slow network; do not quit DSH before it is done. Afterwards the line says "Updated to vX" (**×** closes it), or, on a DSH without live reload, "vX is installed and takes effect when DSH restarts".
- **A version just published.** One out for less than 60 minutes is not announced yet and has no **Update** button, because a mirror DSH uses may not have it; the **Self-check** tab says it was just published. Once the hour is up, the page looks again the next time it opens. A version whose publication time is missing, not a real date, or ahead of this computer's clock is announced as usual. The one-hour delay, the 24 hours an automatic update waits and the doubling wait after repeated failures (both below) start with 0.11.0; the update from 0.10.1 to 0.11.0 is handled by 0.10.1, so they do not apply to it.
- **How often it looks.** Once a day it asks DSH for a version newer than the running one. It asks more often in a few cases: an hour after a look that failed (offline, registry down), or that no longer listed a version seen before (also when only an older one is left); when a version just published has been out for an hour; at once after this computer's clock was set back, on **Check now** or when you confirm **Update**; and, with automatic updates on, once more just before one, to confirm the version is still there and still fits. The pick is the Plugins page's own rule: the newest newer than the running version that declares a DSH bundle, accepts the running DSH, and is neither deprecated nor a prerelease.
- **Automatic updates: off unless you switch them on.** <!-- default: DEFAULT_AUTO in lib/updates.js; this sentence and the default in the setting table follow it --> The **Update automatically** switch on the plugin page's **Self-check** tab, or `autoUpdate.enabled: true`. Signed in without the right to manage plugins (a Liveshare guest, for one), the switch is greyed out. Where DSH's live reload is not what the plugin expects, automatic updates cannot run: the switch is greyed out with the reason, and **Update** still works.
- **When an automatic update installs.** Only while idle: no session is running (DSH reports every session idle) and no ModelGo chat or image request for 10 minutes (counted from the first step, reading the key and the model list; after ModelGo loads or reloads, for example when a setting changes, it also waits 10 minutes, as it cannot know what ran before). If DSH cannot say whether its sessions run, nothing is done. A version published less than 24 hours ago, or at a time that is not known for sure, is not installed automatically (mirrors may not have it, and installing one that new makes the next update slower). That does not hold back **Update**. Just before, it asks DSH about the version again and judges idle again after that answer. A DSH without live reload installs the new version beside the running one, to take effect at the next restart, which stops nothing, so there it installs right away. Afterwards the line says "Updated automatically to vX"; without live reload, "vX is installed and takes effect when DSH restarts", and nothing else is installed before that restart.
- **Two things to know before switching it on.** Both come from how DSH updates a plugin, and both apply to **Update** too:
  - DSH stops ModelGo while it installs the new version, usually for a minute or two, longer on a slow network, and before it stops ModelGo it looks the version up once more online. Nothing can hold new requests back meanwhile, so a conversation started just then is cut off and needs sending again. Quitting DSH at that point leaves the update half-done, and ModelGo may be left uninstalled.
  - If the disk or the package manager fails while DSH removes the old version (a file that cannot be written, a broken lock file), DSH does not put it back: ModelGo is left switched off or gone from the Plugins page. When you update by hand, the panel at the bottom right says the update did not finish; during an automatic update nothing says so at that moment. Rare, but with automatic updates it happens while you are not looking. See below for what to do.
- **If the install fails.** The same version is not tried again automatically for 24 hours (each version on its own); each further failure doubles the wait, up to 8 days. Failures are counted until that version or a newer one is installed. What a failure leaves depends on where it stopped, and the plugin says what DSH reported:
  - failed while checking, before anything changed: nothing changed, the running version keeps working;
  - the new version failed to install: DSH tries to put the previous version back. When that works, the previous version runs as before; when it is installed but needs a DSH restart (or a higher-priority configuration decides), the page says so; if putting it back fails too, ModelGo is gone from the Plugins page: use **Add plugin** to install `@model-go/dsh-modelgo-provider` again, then turn it on;
  - failed while removing the old version, after ModelGo was stopped: DSH does not put it back. ModelGo is switched off and its files may already be deleted (on a real DSH 0.3.0 it then no longer showed on the Plugins page). Install it again with **Add plugin** and turn it on; if it is still listed, turning it on is enough.
  - In two of these cases, when the previous version could not be put back either, or when removing the old version failed after ModelGo was stopped, ModelGo is not running, so its page cannot tell you at the time; only the panel of an update made by hand does. In an automatic update, the copy DSH stopped leaves DSH's answer in a small file beside the update record. In an update made by hand, the page first reports the answer to ModelGo, and keeps it in the browser only when the connection is gone or the report fails, to send it the next time ModelGo's page opens. Once ModelGo runs again, the plugin page says what happened.
  - When DSH was closed during the update, ModelGo says so as soon as it runs again: "Updated" if the new version is there, otherwise that DSH was closed half-way. If DSH's own answer turns up later, that is what counts. If ModelGo had already been removed it cannot tell you; install it again with **Add plugin**.
  - When DSH stayed open and no answer came back, the plugin does not guess from version numbers: after half an hour the page says the outcome could not be confirmed, and which version runs now. While the call of an automatic update has still not returned there is no **Update** button, and the page says the last update has not been answered yet, until DSH answers or restarts.
  - After **Update now**, confirming the version takes 90 seconds at most. When that runs out, the page is closed first, or the update record cannot be written to disk, the update does not begin, and it does not count as a failure.
- **When it only tells you.** DSH 0.2.1 has no plugin update call: for a copy installed from npm, the page only says a version is available and to uninstall and reinstall ModelGo on the Plugins page, and only for a version that declares it fits the running DSH. Signed in without the right to manage plugins, it says to update from the Plugins page. A copy installed from a folder, a tarball or a Git address gets no offer.

### How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/flow-en-dark.svg">
  <img alt="How a chat request travels: DeepSeek Harness (key in the DSH credential store) → ModelGo plugin (runs locally, only routes, passes content and protocol through as is) → api.modelgo.ai (HTTPS) → upstream model services (connected by ModelGo)" src="images/flow-en-light.svg" width="100%">
</picture>

- **Models come from the site.** `GET /v1/models`, read with your key, gives every chat model the key may use. By default the picker lists those ModelGo's model marketplace shows; the others are not listed, apart from the ones [Known limits](#-known-limits) names. The list is cached for 10 minutes and kept on disk, so it is available at once after a restart.
- **Each model uses the protocol the site offers for it.** Claude models go to `/v1/messages`; other chat models go to `/v1/chat/completions`, and a model offered on Responses only goes to `/v1/responses`, as the site's `GET /v1/models/{model}/endpoints` says. The image tool uses the image protocol the site offers for the image model you picked.
- **Context window and image input** come from what the site publishes for each model.
- **Reasoning levels** follow [`data/model-profiles.json`](../data/model-profiles.json), each level checked with a real tool call. When you pick no level (the menu shows Default), the model runs on its vendor's default and the request carries no reasoning switch at all: a model that thinks by default thinks, one that does not does not. Thinking takes longer and costs more; choose Off if you do not want it. If the menu says Off and you want the model to think, choose Default. This is about the conversation itself: requests DSH makes on its own, such as compacting the context, auto-review and titles, stay as they were. Switching to another model sets the level back to Default, so choose it again if you need to. A few models cannot have thinking turned off by their vendor's design (claude-opus-5.5 and glm-5.3, for example) and may think even with Off.
- **Streaming, tool calls and reasoning replay** are handled by the pi-ai adapter that DSH itself ships, so behaviour matches the built-in providers.

Embedding, video and audio models are not listed. Image models do not appear in the picker; only the image tool uses them.

### Protocols ModelGo supports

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

## 🧭 Design principles

| Principle | What it means in practice |
|---|---|
| **Content is not rewritten** | Prompts, tool calls and answers go through the pi-ai adapter that DSH ships. The plugin does not edit them and never swaps the model you picked. Only when you turn on the image tool does DSH also offer that tool to the model. |
| **The key lives only in the DSH credential store** | A key saved in the UI goes to the DSH credential store only: never to a config file, never shown again. Error messages show it as `mgk_<redacted>`, and the self-check's diagnostics leave it out. With `MODELGO_API_KEY`, the key stays in your own environment. |
| **Protocols are passed through as is** | Each model is called on the protocol the site offers for it: Anthropic Messages for Claude, OpenAI Chat Completions for other chat models, OpenAI Responses for a model offered on nothing else, an image protocol for image models. The plugin never translates one into the other. |

## 🚧 Known limits

- **Only what the common protocols carry.** Parameters or features that exist only on a vendor's own API, such as features only in OpenAI's Responses API or only in Gemini's native API, are not available through the plugin. Image models offered only on Gemini's native API are not in the image tool's list.
- **Possibly fewer reasoning levels than the vendor documents.** Only the levels listed and tested in `data/model-profiles.json` are offered. A model that is new on ModelGo and not yet listed offers none; add them with `reasoningLevels`.
- **Context length has a fallback.** Taken from what ModelGo publishes, then from the plugin's built-in data, then 128K. Override it with `contextWindow`.
- **Output is capped at 32,768 tokens by default.** ModelGo does not yet publish per-model output limits. When DSH sets none either, the plugin uses 32,768 (half the context window for small models), which can be lower than the vendor's limit. Raise it with `maxTokens`.
- **Images you send are shrunk first.** Only models that ModelGo marks as accepting images take them. Each image is reduced to about 1 MB and about 2048×2048 pixels, with at most 50 per request, so very large images can lose detail.
- **The image tool works from text only.** No reference images and no editing. The conversation model gets the file's location, not the picture, so it cannot describe the result.
- **A lost image request may still be charged.** The plugin waits up to 10 minutes. If the connection drops or times out, the image may have been made and charged anyway; the tool tells the model to ask you before trying again.
- **Some image models add a watermark.** Seedream images carry the site's default "AI-generated" mark (written in Chinese), and the plugin leaves it in place.
- **A hidden model leaves the picker only.** Conversations already using it keep working, but their model button stops showing its name, and subagents can no longer be given that model by name.
- **Models ModelGo's model marketplace does not show are not listed by default.** One you called on this computer in the last 30 days, switched on yourself, wrote in the config file, or use as the default or in an open conversation stays; a choice of models saved with 0.10.0 or earlier stays as it was. The **Not in marketplace** filter on the **Models** tab lists them all, to switch on. The 30 days end now; with price reads turned off (`pricing.enabled: false`) no new calls are recorded, so they end at the last recorded call, and no model leaves the list just because recording stopped.
- **Costs are estimates.** They use ModelGo's published prices, without the bill's rounding; cache writes are priced at the 5-minute rate (DSH does not tell 1-hour writes apart); calls that do not show up as an answer in the conversation, such as context compaction or naming a session, are left out of the estimate under each turn but counted on the usage dashboard. The usage DSH shows by itself still counts tokens only. A model the price catalog does not list shows **Not priced** and is counted in tokens, with no amount estimated. Your ModelGo console shows the actual charges.
- **The usage dashboard sees this computer only.** It counts calls this computer made through the plugin since 0.6.0, not calls from other computers or other tools using the same key. It does not show the current session's context use.
- **Balance and limits are approximate.** They are read about once a minute while the ModelGo page is open, and calls still running are not counted yet. When no amount left is given but there is a limit or a budget, it says "Unknown". When a key, the gateway address or a header is changed elsewhere, this page reads again as soon as DSH says so, and otherwise within about a minute or when you come back to it; while the key and the figures do not match, only the key is shown, without its name or any amount. A team key cannot see the account balance; its calls still fail when that balance is too low. When the gateway says to try later (429 or 503), the last figures stay, greyed out; in every other case (it does not have this call, an error, a timeout, no connection, an answer the plugin does not know) nothing is shown, and it is read again by itself later. While greyed out, a debt, a low balance or a used-up budget is said to be from the last read. The notice in a conversation appears only when ModelGo refused a call this plugin made with a 402 that states the reason; otherwise there is only DSH's own error. The plugin remembers a digest of these failures in memory only, for a day at most, so after DSH restarts earlier failures have no notice. **Try again (sends "Continue")** sends "Continue" in the conversation, once for one failure however often you click, and not while a message is already queued; if you delete that "Continue" from the queue, trying again sends nothing more, and you send a message yourself. On a DSH below 0.2.2-rc.2 (where two windows clicking at the same moment could send two), or one that does not let a plugin send messages, there is no such button, and you send your message again after topping up. An image that failed because the balance is too low offers **Top up** only; ask for the picture again afterwards.

## 🔒 Network and privacy

- **Which addresses.** Requests go to `sites.modelgo.baseURL` (default `https://api.modelgo.ai`). There is no telemetry. Three more: for cost estimates the plugin reads the site's public price catalog (default `https://modelgo-web-api.modelgo.ai/api/v1/catalog/models`, without your key; turn it off with `pricing.enabled: false`). It reads the same address once more with two more parameters, `coding_tool=claude-code&include_hidden=true`, also without your key: some models (such as `deepseek-v4.1-flash` and `deepseek-v4-flash`) can be called but are kept off the website's public list, and the prices this read gives are used only to estimate their calls, never to announce them as new or to compare them with official prices; this read runs in the background and never holds up the other models' estimates; when it fails, the prices from the last good read within 24 hours are used and the read is tried again about a minute later, and after 24 hours without one these models show **Not priced**. A price in another currency than the site's is not used. While the plugin page or a session's ModelGo tab is open, the "Offers & new" line reads the website's public list of offers, `https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements` (the same texts the website's top bar shows; without your key, at most every 12 minutes, kept on this computer; not read with a custom `pricing.catalogURL` or a site other than modelgo.ai), shows its texts as plain text and opens only https links on ModelGo's own domains. And when the image tool gets a link instead of the image itself, the plugin downloads the file from that link, without sending your key. Checking for a new plugin version is left to DSH's plugin manager, which asks the npm registry; only on DSH 0.2.1 (which has no version list) does the plugin read this plugin's public version record from `https://registry.npmjs.org` itself (or `https://registry.npmmirror.com` when that fails), once a day (an hour later after a failed read or when a version seen before is gone, and once more when a version just published has been out for an hour), with no key and nothing about you, and not at all for a copy that was not installed from npm.
  - `GET /v1/models` reads the model list, and checks a key before it is saved;
  - `GET /v1/models/{model}/endpoints` asks which protocol a model is offered on;
  - `GET /v1/key` reads this key's name, limit, budgets and account balance, only while the ModelGo page is open and at most about once a minute (also when the gateway says to try later; at once when the key, the address or the headers change; a gateway without this call, 404, is not asked again for an hour unless another key, address or set of headers was read meanwhile or DSH restarted); the answer stays in memory and is not written to a file. The browser keeps only whether there were figures the last time, to leave room for them, with no amount and no key;
  - `POST /v1/messages` or `POST /v1/chat/completions` carries your conversation;
  - `POST /v1/images/generations` or `POST /v1/modelgo/images` asks for an image, only when the image tool is on and the model calls it.

  The self-check uses the first two only.
- **Which links it opens.** **Console** on the plugin page opens the ModelGo console's overview, `https://console.modelgo.ai/dashboard`; **Get a key** while no key is set (at the top of the plugin page, on the Get started tab, and beside the key field in Settings → Models) opens the API keys page, `https://console.modelgo.ai/api-keys`; **View bill** beside "Not priced" opens the billing page, `https://console.modelgo.ai/billing`; **Top up** beside the balance and in the low-balance notice opens the billing page that belongs to your gateway, `https://console.modelgo.ai/billing` for `api.modelgo.ai` and `https://console.modelgo.com/billing` for `api.modelgo.com`, and is not shown for any other gateway address. These open in your browser with the page language (`lang=zh` or `lang=en`) and campaign tags (`utm_source=dsh-market`, `utm_medium=sponsorship`, and a `utm_content` naming where the link was, such as `plugin_console` or `plugin_get_key`), and nothing about you and no key. When the page cannot ask the plugin (Settings without the site's details, say), the links go straight to those pages with the language only, no campaign tags. When you are not signed in, the console asks you to sign in first and then returns to that page. **See the model rankings** under **Pick by use** opens a rankings page on the site: for Coding the coding ranking, `https://modelgo.ai/models/rankings/text/code-generation`, for the other uses the chat ranking, `https://modelgo.ai/models/rankings/text/chat`; from the Chinese interface the address has `zh/` before `models/`. These two links carry no parameters.
- **What a request carries.** Your key (as the auth header), DSH's own `User-Agent`, an `X-ModelGo-Client` header naming this plugin, and any headers you add in `sites.modelgo.headers`. Conversation content goes to ModelGo, which forwards it to an upstream model service. An image request carries the image description the model wrote and settings such as size, not the conversation. Reading the public price catalog and the offers list sends no key, and drops the profile name DSH appends to the `User-Agent` (`dsh-profile/…`), so a profile you named is not sent with either.
- **The `X-ModelGo-Client` header.** It lets ModelGo tell that a call came from this plugin. It holds the plugin version, the DSH version, and which DSH app sent it (`desktop`, `web`, `headless` and the like), for example `dsh-modelgo-provider/0.13.0 (dsh/0.3.0-rc.4; desktop)`. A part the plugin cannot read is left out, and a profile you named yourself is never sent. It holds nothing about you: no key, account, conversation, file path or device detail. It goes only to a ModelGo address (`*.modelgo.ai`) on the gateway calls listed above. The price catalog, image download links and a `baseURL` pointed elsewhere do not get it.
- **What is kept on disk.** Under `~/.dsh` (or `DSH_HOME` when it is set):
  - `plugin-data/dsh-modelgo-provider/models-modelgo.json`, mode `600`: the model list and a one-way digest of the key, used to tell whether the cache belongs to the current key. It never holds the key itself;
  - `plugin-data/dsh-modelgo-provider/prices-modelgo.json`, mode `600`: a copy of the website's price catalog;
  - `plugin-data/dsh-modelgo-provider/seen-models-modelgo.json`, mode `600`: the ids of the models already seen (the Models tab was opened while they were counted, or they were there on the first run), to tell what is new next time;
  - `plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl` and its archives `usage-modelgo.*.jsonl`, mode `600`: usage records (time, session ID, model, token counts, estimated cost and its currency, the cost at the official price when comparable, timing and failure category, estimated tokens per class of input; no conversation, error text or key); an archive wholly past 90 days or behind the newest 50,000 calls is deleted; cleared from the dashboard;
  - `plugin-data/dsh-modelgo-provider/images/`: images made with the image tool, each file mode `600`, kept until you delete them;
  - `plugin-data/dsh-modelgo-provider/updates-<profile>.json`: the update record, one per profile (`updates-_unknown.json` when the profile cannot be told), with when it last looked, the version on offer, how the last update went and DSH's reason for a failure; nothing about you. Beside it, for a moment, `updates-<profile>.<id>.receipt.json`: DSH's answer to one update, left by the copy DSH stopped and removed once read;
  - your profile's `cordis.patch.yml`: the choices you make on the plugin page (models shown, names, image tool). Never the key.

## 🔧 Configuration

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
| `sites.modelgo.picker` | show all | Which of those models the picker shows, and their names; written by the plugin page |
| `imageTool.enabled` | `false` | Offer the image tool; every image is charged |
| `imageTool.model` | none | Image model; without one the tool is not offered |
| `pricing.enabled` | `true` | Read ModelGo's published prices, estimate what each call costs and record usage (off records no usage and hides the session's ModelGo tab) |
| `peakHint.enabled` | `true` | Show the peak-hour hint above the message box (also off while `pricing.enabled` is off) |
| `autoUpdate.enabled` | `false` | Update the plugin by itself while idle (see [Automatic updates](#automatic-updates), including the two things to know first); off, a new version is announced on the plugin page with **Update** |
| `newModelNotice.enabled` | `true` | Count newly launched models beside ModelGo in the sidebar until the Models tab is opened; the "New" tags and filter stay either way (also off while `pricing.enabled` is off) |
| `pricing.catalogURL` | by site | Price catalog address; empty picks the one matching the site address |
| `catalogTtlMs` | `600000` | How long a fetched model list is reused |
| `streamIdleTimeoutMs` | `300000` | Abort a stream that stays silent this long |
| `retryPolicy` | DSH default | Retry policy for model requests |

A model entry takes `id`, and optionally `name`, `contextWindow`, `maxTokens`, `input`, `reasoningLevels` and `api` (`openai-completions`, `anthropic-messages` or `openai-responses`).

## ❓ Troubleshooting

Start with **Plugins → ModelGo → Self-check → Run self-check**: it checks the key, network, models and image tool, and says what to do next.

| Symptom | Cause |
|---|---|
| No ModelGo group in the model picker | No key is saved yet. Set it under **Plugins → ModelGo** |
| The key is reported as not valid | The key is mistyped or has been deleted |
| A model you expect is missing | It is switched off under **Plugins → ModelGo** (the Hidden filter finds it), the model marketplace does not show it (the Not in marketplace filter finds it), your key's policy does not allow it, or it is not a chat model |
| The model button says "Select model" in an old conversation | The model it uses is hidden. The conversation still works; switch the model on to see its name again |
| The model does not generate images when asked | The image tool is off, or no image model is picked. It also needs a conversation model that can call tools |
| An image takes very long | Some image models need several minutes. Ask for a lower quality or a smaller size, or pick another image model |
| The plugin page never shows "update available" | Look at **Plugin updates** on the **Self-check** tab first: a version out for less than an hour is named there as just published; look again once the hour is up. A new version that does not fit the running DSH, is deprecated or is a prerelease is skipped: another new version that qualifies is still announced, and when none of the newer versions found qualifies, the tab says "Up to date". No version is announced for a plugin installed from a GitHub address: remove it and add it again by package name |
| ModelGo is gone during an update | With DSH's live reload on, DSH removes the old version before it installs the new one, and ModelGo is off the page meanwhile. For an update you confirmed on ModelGo's plugin page, see the panel at the bottom right; an automatic update has no panel. If DSH was quit half-way, install `@model-go/dsh-modelgo-provider` again with **Add plugin**; the key and settings are kept |
| An answer stops partway | It may have hit the default output cap; see [Known limits](#-known-limits) and raise `maxTokens` |

Still stuck? [Open an issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) with the model id and the text from **Copy diagnostics**. For account, billing or key problems, do not post in a public issue: pick "Account, billing or key problems" on the [new issue page](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) for our contact address, or reach us from the [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) console.

## 💻 Development

```sh
npm test                 # unit tests, no network
npm run smoke:e2e        # real dsh + local mock gateway: both chat protocols and the image tool
npm run smoke:live       # read-only check against the real site, using the key from the environment
node scripts/mock-gateway.mjs   # the mock on its own, to try the key field by hand
node scripts/official-prices.mjs   # check the catalog's pre-promotion prices against vendors' published prices by hand; writes nothing
```

`scripts/official-prices.mjs` is a manual check to run before a release; it is not in CI and nothing runs it on a schedule. It reads vendors' published prices from models.dev and LiteLLM, compares them with the ModelGo price catalog and prints the result; `--write` updates `data/official-prices.json`: `catalog_verified` names the models checked and called "official price" on the page, `catalog_overstated` those whose pre-promotion price is above every vendor price found, which show no discount. Supplements above the catalog price are not yet confirmed one by one on the vendors' pages, so `--write` keeps them in `scripts/official-prices-pending.json` (never read by the plugin, not in the package); `--with-supplements` writes them into the shipped list once confirmed. If IPv6 hangs, set `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=500` first.

`smoke:e2e` needs `dsh` on `PATH` (or `DSH_BIN`). It installs the packed tarball into an isolated `DSH_HOME` and uses no real key.

## 📄 License

MIT

The banner at the top is drawn from `docs/images/banner-src/banner.html` (re-render with `node scripts/render-banner.mjs`); the vendor marks in it are from lobe-icons (MIT, see `LICENSE-lobe-icons`).

The four images in `docs/images/sponsors/` are the banner of earlier versions, still shown by the README of versions already on npm. They are from `docs/sponsors/` in [d-dev0101/open-sea-skin](https://github.com/d-dev0101/open-sea-skin) (MIT), used unchanged.
