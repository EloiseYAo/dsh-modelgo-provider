[← Back to the README](README.en.md) · [简体中文](troubleshooting.zh.md) · **English** · [日本語](troubleshooting.ja.md) · [한국어](troubleshooting.ko.md)

# Troubleshooting

Start with **Plugins → ModelGo → Usage** and open **Self-check and updates** at its foot: it checks the key, network, models and image tool, and says what to do next.

| Symptom | Cause |
|---|---|
| No ModelGo group in the model picker | No key is saved yet. Set it under **Plugins → ModelGo** |
| The key is reported as not valid | The key is mistyped or has been deleted |
| A model you expect is missing | It is switched off under **Plugins → ModelGo** (Hidden under **More filters** finds it), the model marketplace does not show it (Not in marketplace under **More filters** finds it), your key's policy does not allow it, or it is not a chat model |
| The model button says "Select model" in an old conversation | The model it uses is hidden. The conversation still works; switch the model on to see its name again |
| The model does not generate images when asked | The image tool is off, or no image model is picked. It also needs a conversation model that can call tools |
| An image takes very long | Some image models need several minutes. Ask for a lower quality or a smaller size, or pick another image model |
| The plugin page never shows "update available" | Look first at **Plugin updates** in **Self-check and updates**, at the foot of the **Usage** tab: a version out for less than an hour is named there as just published; look again once the hour is up. A new version that does not fit the running DSH, is deprecated or is a prerelease is skipped: another new version that qualifies is still announced, and when none of the newer versions found qualifies, it says "Up to date". No version is announced for a plugin installed from a GitHub address: remove it and add it again by package name |
| ModelGo is gone during an update | With DSH's live reload on, DSH removes the old version before it installs the new one, and ModelGo is off the page meanwhile. For an update you confirmed on ModelGo's plugin page, see the panel at the bottom right; an automatic update has no panel. If DSH was quit half-way, install `@model-go/dsh-modelgo-provider` again with **Add plugin**; the key and settings are kept |
| An answer stops partway | It may have hit the default output cap; see [Known limits](design.en.md#known-limits) and raise `maxTokens` |

Still stuck? [Open an issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) with the model id and the text from **Copy diagnostics**. For account, billing or key problems, do not post in a public issue: pick "Account, billing or key problems" on the [new issue page](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) for our contact address, or reach us from the [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) console.
