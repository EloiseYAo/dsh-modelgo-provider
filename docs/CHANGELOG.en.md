[← Back to the README](README.en.md) · [简体中文](../CHANGELOG.md) · **English** · [日本語](CHANGELOG.ja.md) · [한국어](CHANGELOG.ko.md)

# Changelog

🆕 New · ⚡ Changed · 🐞 Fixed · 👉 For you to do after updating

## 0.14.0

`2026-12-25`

- ⚡ The ModelGo page and the session usage are now white cards with thin lines, without gradients. The balance, what the key can still spend and the top-up link share one line that opens for details.
- ⚡ **Self-check** is no longer a tab of its own: it is now **Self-check and updates**, at the foot of the **Usage** tab, and checks when you open it.
- ⚡ The estimated cost of each turn moved next to **Usage** in the toolbar under the reply; open it for the details of the turn and the session total.
- ⚡ The **Models** tab is more compact: a renamed model has its original ID right after the name, icons show whether it can read images (hover over them for the words), and prices line up in a column in wide windows.
- ⚡ The model list, the picks and the image model list show only ModelGo's price, without a struck-out one. The price it is compared with, and where that comes from, are in the tip of the discount badge: hover over it or tap it.
- ⚡ In wide windows the rename pencil and **New chat** appear when you point at a row; in narrow windows and on touch screens they are always there.
- ⚡ In the **Usage** tab, the usage trend and the model mix are side by side, and the latest calls start with 15 rows and open to 30.
- 🆕 An icon next to what the key can still spend explains which budgets affect it.
- 🆕 In the model picker, every ModelGo model has its vendor's logo in front, and ModelGo in the sidebar now has its own logo.
- 🆕 New **Insight** tab for every DSH session on this computer, whatever the provider: tokens, estimated cost, cache hits and active time, with rankings of projects, skills, tools and commands.
- 🆕 Open a session in **Insight** to see what each call was sent, how it differs from the one before, the context events, the files touched and the commands run. Sessions that used subagents also have a **Fleet** page.
- 🆕 At the top, **Insight** estimates what calls to other providers would save on ModelGo. It compares only models whose official price has been checked, at the prices of the time of the call.
- 🆕 The text of messages, prompts and commands in **Insight** is read from the logs on this computer when you look at it; it is never uploaded or written to a file. At the foot of the page you can choose **Clear Insight figures** or **Turn Insight off**.
- 🆕 Image generation works with Gemini image models. The **Images** tab lets you search models, start from example prompts and see the images kept on this computer.
- 🆕 You can choose a **reasoning level** for gpt-6.3-astra, claude-opus-5.6, claude-sonnet-5.6, step-5, minimax-m4, glm-5.4 and qwen4-35b-a3b.
- 🆕 You can choose a **reasoning level** for the newly listed kimi-k3.2-flash: low, medium, high, xhigh or max. Until you choose one, it runs at its vendor's default.
- 🐞 In peak hours a model's price is no longer covered by the notice under it, and in narrower windows names and prices no longer run into each other.
- 🐞 Models without a discount also show their regular price in peak hours; the price right now is in the notice under it.
- 🐞 The peak-hour hint appears as soon as you switch to a model in peak hours, before you send a message, and for each such model you try.
- 🐞 Closing the peak-hour hint with × covers the current period only: with the page left open, it appears again in the next one.
- 🐞 The peak-hour hint no longer suggests models with an output price of 0, and has no switch button when you may not switch models.
- 🐞 If you renamed the credential with `apiKeyEnv`, saving and removing the key on the page now use that name; until now a key saved there was not used.
- 🐞 The first two calls after a new install now get an estimated cost too.
- 🐞 After you save a key, the page no longer moves down and jumps back a few seconds later.
- 🐞 The **Usage** tab says that the comparison with official prices has been recorded since 0.10.0; it does not start again with every update.
- 👉 After updating, reload DSH pages that are already open; the logos in the model picker appear only then.
- 👉 To see what you would save, open **Insight** once. Prices to compare with are noted only from the first time the site's prices are read after the update; earlier calls get no amount.
- 👉 **Insight** shows commands and their output as they are, including any key in them. Mind that before you take a screenshot or share your screen.
- 👉 The first time you open **Insight** after updating, it reads the session logs once; with many logs this takes a while, and the page shows how far it is. If you tried a preview build, they are read again.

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
