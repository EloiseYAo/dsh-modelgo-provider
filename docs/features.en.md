[← Back to the README](README.en.md) · [简体中文](features.zh.md) · **English** · [日本語](features.ja.md) · [한국어](features.ko.md)

# Features in detail

The plugin interface is in Chinese and English.

## Key and connection

The top of the **ModelGo** page in the left sidebar always shows the key in use (only its first and last few characters, such as `mgk_ab…a3f9`), the connection, **Replace key** and **Console**, whichever tab is open. Without a key, the page opens on the **Get started** tab.

The same field is in the [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) row of **Settings → Models**. Saved keys are masked. Select **Replace key** to enter a new key.

The key is checked against the site before it is saved, so a mistyped key is refused on the spot. It is kept in the DSH credential store, never written to a config file and never shown again.

## Balance and limits

For personal accounts, the dashboard shows the account balance and available key quota. Hover over or focus the info icon next to the quota to see how Guardrails budgets affect it. Open **Quota details** for the key name, limits, budget usage and reset times. Team keys show only the available quota, key limits and shared budget status. If a call fails due to insufficient funds, the conversation offers **Top up** and **Try again** (requires DSH 0.2.2-rc.2 or later). The panel stays hidden on unsupported gateways. If the gateway requests a retry, the panel shows the last available data and its timestamp.

## Choose which models to show

On the **Models** tab of **Plugins → ModelGo**, models are grouped by vendor. Switch them on or off one by one or a whole group at once, search, filter by Recommended, Image input or Discounted (hidden models are under **More filters**), sort by discount, rename them, or keep only the recommended ones. Every change takes effect and is stored as soon as you make it, **Restore defaults** included. Models the site adds later appear by themselves, or wait until you switch them on.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="The Models tab of the ModelGo page: the connection, the masked key, Replace key and Console at the top; one line names the price source, currency, how many models are priced and when they were read; Pick by use lists three models for Coding, each with its score, cost per task, price, Show in list and New chat; then a search box, the filters and By discount; the Claude group is open, each row showing the model, Image input, the ModelGo price, New chat and a switch, and a discounted one also the official price struck out and the discount badge" src="images/screenshot-models-en-light.png" width="100%">
</picture>

## Pick by use

**Pick by use** on the **Models** tab lists up to three models each for **Coding**, **Everyday questions**, **Long documents**, **High volume, low cost** and **Images and photos**, each labelled for what it is picked for: **Top score** (highest in the matching ranking on modelgo.ai among the models that qualify, whatever it costs), **Balanced** (the highest score among those with at least 80% of that score for at least a third less, and above the budget one) or **Budget** (the most score per dollar among those with at least 70% of that score for at least a third less). Each comes with its score, its cost and the price (**Balanced** and **Budget** also say how much less they cost than the top scorer), and **New chat** to start with one (where DSH supports it). Each model is compared only at its top-scoring reasoning level; a new chat does not set that level. A model is dropped first when another that qualifies costs no more (or has no higher blended price), scores no lower, and is better on at least one of the two; then different vendors come first, and a label nothing qualifies for is left out. Coding goes by the coding ranking, the rest by the chat ranking; cost is the cost per task in the ranking, or the blended price (3 parts input to 1 part output) for Everyday questions and High volume, low cost. Everyday questions compares only results that ranking timed within 30 seconds; the site ranks neither long documents nor images, so those two first keep only models that fit (context and price rules, or image input and the model description) and then go by the chat score. Each use states what it goes by. The list ships with the plugin, with the date it was checked. A model that is withdrawn, not available to your key, without a price or more than 25% dearer is left out, and a list not checked for more than 90 days is not shown at all. The Recommended label and **Recommended only** follow the same list.

## Self-check

On the **Usage** tab, open **Self-check and updates** at its foot. It checks by itself the first time you open it, and **Run again** repeats it: it goes through the DSH version, network, key, model list, protocols and image tool, and says what to do next. It calls no model and costs nothing.

**Plugin updates** is in the same place: the version you have, a check for a newer one, and the **Update automatically** switch, off by default. **Copy diagnostics** gives you versions, counts and error codes to paste into an issue, without your key.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-self-check-en-dark.png">
  <img alt="Self-check and updates, open at the foot of the Usage tab: everything works; DSH version, connection to ModelGo, API key, model list, model protocols and image tool, all six passed; below, Plugin updates with the version, Check now, and the Update automatically switch, off" src="images/screenshot-self-check-en-light.png" width="100%">
</picture>

## Generate images

1. Enable **Images in chat** under **ModelGo → Images**. Search by model or vendor and select a model.
2. Describe an image in a chat with tools, or select an example and choose **New chat** to edit and send the prompt. Preview or download local images in **History**.

> [!WARNING]
> 💳 Every image is charged to your account at ModelGo prices. While the tool is on, the model calls it without asking you each time.

An image can take from several seconds to several minutes, depending on the model and quality. Images are kept in `plugin-data/dsh-modelgo-provider/images` inside your DSH directory and are never deleted automatically.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-image-en-dark.png">
  <img alt="A conversation asking for a drawing of an orange cat on a windowsill, with the generated picture, its file name, size and a Download link under it" src="images/screenshot-image-en-light.png" width="100%">
</picture>

## Newly launched models

When ModelGo launches models, the plugin puts no notice on the page; the top of the page holds the promo strip alone. New models show quietly instead:

- ModelGo in the sidebar shows a count, "N new", or a dot on the collapsed rail (on DSH builds whose sidebar rows take extra content). **Opening the Models tab** counts as having seen them: the batch, image models included, goes into the list kept on this computer and the count goes away.
- On the Models and Images tabs, newly launched models carry a "New" tag, and the Models tab's **New** filter lists the chat models that carry it. Image models with the tag are not in the chat list, so under the filter a line above the list names them, with **Images tab**.

<img alt="Two screenshots side by side. Left: with new models, ModelGo in the sidebar shows 12 new; the top of the page holds the banner alone, with no notice. Right: after opening the Models tab the count is gone, and the New filter lists the chat models tagged New" src="images/screenshot-new-models-en.png" width="100%">

What counts as new: only models your key can use and the website's price catalog lists. The "New" tag follows the catalog: a model it flags as new (`is_new`), or one not yet in the list kept on this computer. The sidebar counts only the latter. The first time (a new install, or the first start after upgrading to a version with this feature) there is no list yet. Rather than calling every model new, the plugin goes by the catalog's `is_new` flag, and for a model the catalog gives no flag, by a `released_at` within the last 30 days. Every other model goes straight onto the list. While the model list or the price catalog cannot be read, or the catalog lists none of the models your key can use, nothing is counted and the list is left as it is. A list file that is damaged or in a format the plugin does not know is kept as it is: nothing is counted, and nothing is written over it.

The **New model notifications** switch at the bottom of the Models tab, or `newModelNotice.enabled: false`, turns the sidebar count off; the "New" tags and the **New** filter stay. The feature reads the price catalog, so it is also off while `pricing.enabled` is off. Whether a new model appears in the model picker by itself is still up to **Default visibility for new models** on the Models tab (shown automatically by default).
