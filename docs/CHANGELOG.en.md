[← Back to the README](README.en.md) · [简体中文](../CHANGELOG.md) · **English** · [日本語](CHANGELOG.ja.md) · [한국어](CHANGELOG.ko.md)

# Changelog

🆕 New · ⚡ Changed · 👉 For you to do after updating

## 0.13.0

`2026-12-24`

- ⚡ When you have not chosen a reasoning level, a model runs on its vendor's default and the menu shows Default; until now that was treated as Off.
- ⚡ Models that think by default now do so: Claude Opus 5, Claude Sonnet 5, GPT-5.5, GPT-6 Sol, and most Qwen, GLM and DeepSeek models, for example.
- ⚡ Models that now think usually answer better, but take longer and cost more.
- 👉 The menu says Default and you do not want the model to think: choose Off once. The old menu showed Off to begin with, and clicking it again was not saved.
- 👉 The menu still says Off and you want it to think: choose Default. This happens if you picked the model with the `/model` command, for example: DSH saved Off along with it.
- ⚡ Requests DSH makes on its own (compacting the context, auto-review, titles and the like) are not affected.

## 0.12.1

`2026-12-24`

- 🆕 You can pick how hard `deepseek-flash` thinks: Low, High or Max as the **reasoning level** in the model menu, or Off to turn thinking off.
- ⚡ If you choose nothing, it thinks by DeepSeek's own default, as before.
- ⚡ It works as soon as you update, with no need to save the key again.

## 0.12.0

`2026-12-24`

- 🆕 The ModelGo page shows the key's name, the account balance, what this key can still spend, and its limit and budgets, all approximate.
- 🆕 A balance that is too low, or an amount overdue, is said there, with **Top up**.
- 🆕 When ModelGo refuses a call in a conversation because the balance is too low, the reason appears under that turn, with **Top up** and **Try again** (which sends "Continue" in the conversation).
- 🆕 When the key's limit or a budget is used up there is **Try again** only; when an image fails because the balance is too low, **Top up** only.
- ⚡ The notice shows only under the latest turn that failed, and is gone once a new turn starts or DSH restarts.
- ⚡ A team key sees neither the account balance nor any budget amount, only what this key can still spend, its own limit, and whether the budget the team shares is used up ("Unknown" when that cannot be read).
- ⚡ **Try again** needs DSH 0.2.2-rc.2 or later.
- ⚡ **Top up** follows the gateway address: `api.modelgo.com` opens the console of the mainland China site; an address other than `api.modelgo.ai` and `api.modelgo.com` has no such link.
- ⚡ The balance needs support from the ModelGo gateway: when it cannot be read it is not shown; when the gateway says to try later, the last figures stay, greyed out.

## 0.11.0

`2026-12-24`

- 🆕 **Pick by use** on the **Models** tab recommends by priority, with up to three cards for each use: **Top score**, **Balanced** and **Budget**.
- 🆕 Each card gives the ranking score and a cost; **Balanced** and **Budget** add how much less that is than the top scorer's.
- ⚡ For Coding, Long documents and Images and photos the cost is per task in the ranking; for Everyday questions and High volume, low cost it is a blended price (per million tokens, 3 parts input to 1 part output).
- ⚡ The top score for Coding is claude-fable-5.2; Everyday questions puts Balanced first.
- ⚡ The "Recommended" label, the "Recommended" filter and **Recommended only** follow the new list.
- ⚡ GLM models carry the Z.ai mark; `jev-*` models (where your list has them) get a TypeSafe group of their own.
- 🆕 When you update by hand, a panel at the bottom right shows the step, the time so far and the result.
- ⚡ A version published less than an hour ago is not announced yet; the **Self-check** tab says it was just published.
- ⚡ Automatic updates (off by default) only install a version that has been out for 24 hours.
- ⚡ When the same version keeps failing, the wait before the next try doubles each time, from 24 hours up to 8 days.
- ⚡ These update changes start with 0.11.0 and do not apply to the update to 0.11.0 itself.
- 🆕 The plugin can be installed on DSH 0.4.x, checked on 0.4.0-alpha.1.

For earlier versions, see the [version list on npm](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider?activeTab=versions).
