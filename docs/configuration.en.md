[← Back to the README](README.en.md) · [简体中文](configuration.zh.md) · **English** · [日本語](configuration.ja.md) · [한국어](configuration.ko.md)

# Configuration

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
| `insight.enabled` | `true` | The **Insight** tab: read this computer's session logs once the tab is opened; off, none is read (see [Network and privacy](privacy.en.md#what-insight-reads-and-keeps)) |
| `autoUpdate.enabled` | `false` | Update the plugin by itself while idle (see [Automatic updates](updates.en.md), including the two things to know first); off, a new version is announced on the plugin page with **Update** |
| `newModelNotice.enabled` | `true` | Count newly launched models beside ModelGo in the sidebar until the Models tab is opened; the "New" tags and filter stay either way (also off while `pricing.enabled` is off) |
| `pricing.catalogURL` | by site | Price catalog address; empty picks the one matching the site address |
| `catalogTtlMs` | `600000` | How long a fetched model list is reused |
| `streamIdleTimeoutMs` | `300000` | Abort a stream that stays silent this long |
| `retryPolicy` | DSH default | Retry policy for model requests |

A model entry takes `id`, and optionally `name`, `contextWindow`, `maxTokens`, `input`, `reasoningLevels` and `api` (`openai-completions`, `anthropic-messages` or `openai-responses`).
