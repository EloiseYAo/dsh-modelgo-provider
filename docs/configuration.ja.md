[← README に戻る](README.ja.md) · [简体中文](configuration.zh.md) · [English](configuration.en.md) · **日本語** · [한국어](configuration.ko.md)

# 設定

すべて任意です。プロファイルの `cordis.patch.yml` でプラグインの行を上書きします。

```yaml
- id: modelgo
  config:
    sites:
      modelgo:
        models:                   # 空でない場合：ここに挙げたモデルだけを提供
          - id: some-new-model
            contextWindow: 256000
            input: [text, image]
            reasoningLevels: [off, low, high]
```

| フィールド | 既定値 | 意味 |
|---|---|---|
| `sites.modelgo.enabled` | `true` | モデルピッカーに ModelGo を表示する |
| `sites.modelgo.apiKeyEnv` | `MODELGO_API_KEY` | キーを保持する資格情報の参照名 |
| `sites.modelgo.baseURL` | `https://api.modelgo.ai` | サイトのアドレス |
| `sites.modelgo.displayName` | `ModelGo` | ピッカーでのグループ名 |
| `sites.modelgo.headers` | なし | 追加の HTTP ヘッダー |
| `sites.modelgo.models` | `[]` | 空ならサイトにあるすべてのチャットモデルを、一覧があればそのモデルだけを提供 |
| `sites.modelgo.picker` | すべて表示 | そのうちピッカーに表示するモデルと表示名。プラグインページが書き込みます |
| `imageTool.enabled` | `false` | 画像ツールを提供する。画像 1 枚ごとに課金されます |
| `imageTool.model` | なし | 画像モデル。未指定ならツールを提供しません |
| `pricing.enabled` | `true` | ModelGo の公開価格を読み取り、呼び出しごとの費用を推定して使用量を記録する（オフにすると使用量を記録せず、セッションの ModelGo タブも表示しません） |
| `peakHint.enabled` | `true` | メッセージ入力欄の上にピーク時間帯のヒントを表示する（`pricing.enabled` がオフの間も表示しません） |
| `insight.enabled` | `true` | **Insight** タブ。タブを開くとこのコンピューターのセッションログを読んで集計する。オフのときは読みません（[ネットワークとプライバシー](privacy.ja.md#insight-が読み取る内容と保存する内容)を参照） |
| `autoUpdate.enabled` | `false` | アイドル時にプラグインを自動で更新する（事前に知っておくべき 2 つのことを含め、[自動更新](updates.ja.md)を参照）。オフのときは、新しいバージョンをプラグインページで **Update** とともに案内します |
| `newModelNotice.enabled` | `true` | Models タブを開くまで、サイドバーの ModelGo の横に新しいモデルの件数を表示する。「New」タグとフィルターはどちらの場合も残ります（`pricing.enabled` がオフの間も表示しません） |
| `pricing.catalogURL` | サイトに応じる | 価格カタログのアドレス。空ならサイトのアドレスに合うものを選びます |
| `catalogTtlMs` | `600000` | 取得したモデル一覧を再利用する時間 |
| `streamIdleTimeoutMs` | `300000` | この時間応答がないストリームを中止する |
| `retryPolicy` | DSH の既定 | モデルへのリクエストの再試行ポリシー |

モデルの項目には `id` が必須で、`name`、`contextWindow`、`maxTokens`、`input`、`reasoningLevels`、`api`（`openai-completions`、`anthropic-messages`、`openai-responses` のいずれか）を任意で指定できます。
