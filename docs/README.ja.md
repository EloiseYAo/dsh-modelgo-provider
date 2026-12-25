<div align="center">

[変更履歴](CHANGELOG.ja.md) · [問題を報告](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) · [简体中文](../README.md) · [English](README.en.md) · **日本語** · [한국어](README.ko.md)

<a href="https://modelgo.ai/?utm_source=dsh-market&amp;utm_medium=sponsorship&amp;utm_content=market_first_plugin&amp;campaign_id=dsh-market&amp;ad_group_id=market_first_plugin"><picture>
<source media="(prefers-reduced-motion: reduce)" srcset="images/banner/modelgo-en.webp" />
<img src="images/banner/modelgo-en-motion.webp" width="100%" alt="ModelGo：最大 70% 節約（ベンダー公式価格比）· 1 つのキーで 100+ モデル · OpenAI、Anthropic、Gemini などの API に対応 · SLA 99.5% · 価格比較：3 つのモデルの公式価格、ModelGo 価格、割引率（出力価格） · modelgo.ai で始める" />
</picture></a>

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）用のモデルプラグインです。[ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) のキーを 1 つ貼り付けるだけで、DSH で ModelGo のモデルを使えます。

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![DSH 0.2.1 – 0.4.x](https://img.shields.io/badge/DSH-0.2.1%20%E2%80%93%200.4.x-1f47ff)](https://github.com/deepseek-ai/deepseek-harness)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](../LICENSE)

</div>

## 📦 インストール

デスクトップアプリ：**Plugins → Add plugin** を開き、`@model-go/dsh-modelgo-provider` を入力します。

コマンドライン：

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.13.0
```

ほかのプロファイルでは `--profile tui` または `--profile headless` を指定します。

> [!IMPORTANT]
> 📌 GitHub のアドレスではなく、パッケージ名でインストールしてください。DSH が更新を提供するのは、npm からインストールしたプラグインだけです。

DSH 0.2.1-rc.1 以降、0.5.0 未満が必要です（0.5.0 とそのプレリリースは対象外）。DSH 0.2.3 以降のコマンドライン版には、Node.js 24.22.3 以上（24.x）または 26.13.1 以上が必要です。

## 🔑 キーの設定

1. 左サイドバーの **ModelGo** をクリックします（**Plugins → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)** からも同じページを開けます）。
2. API キーを貼り付け、**Verify and save** をクリックします。キーは `mgk_` で始まり、[modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) のコンソールで作成します。
3. 会話に戻り、入力欄の右下にあるモデル名をクリックして、ModelGo グループからモデルを選びます。再起動は不要です。

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-key-en-dark.png">
  <img alt="左サイドバーの ModelGo ページの Get started タブ。キーは未設定（Not set）。バナーの先頭は最大 70% 節約（ベンダー公式価格比）、続いて 1 つのキーで 100+ モデル、OpenAI・Anthropic・Gemini などの API、SLA 99.5%。タブは Get started、Usage、Models、Images。Connect ModelGo の下に 3 つの手順、API key 入力欄、Verify and save ボタン" src="images/screenshot-key-en-light.png" width="100%">
</picture>
<br><sub>② ここにキーを貼り付け、Verify and save をクリック（キーを貼り付ける前の画面）</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-picker-en-dark.png">
  <img alt="開いた状態の DSH モデルピッカー。ModelGo グループに利用できるモデルが並ぶ" src="images/screenshot-picker-en-light.png" width="100%">
</picture>
<br><sub>③ モデルピッカーで ModelGo のモデルを選択（一覧はキーによって異なります）</sub>
</td>
</tr>
</table>

キーは保存前に検証され、DSH の資格情報ストアにだけ保存されます。プラグインの画面は中国語と英語のみで、本ページのボタン名は英語画面の表記です。

ヘッドレス環境やスクリプトで使う場合は、DSH を起動する環境に設定することもできます。

```sh
export MODELGO_API_KEY=mgk_...
```

> [!NOTE]
> 以前のバージョンから 0.13.0 に更新したら、モデルメニューの**推論レベル**を確認してください。
> - Default と表示されていて、思考させたくない場合：Off を一度選びます。
> - Off のままで、思考させたい場合：Default を選びます。

## ✨ 機能

| やりたいこと | プラグインの動作 |
|---|---|
| 🤖 **DSH で ModelGo のモデルを使う** | モデルピッカーに ModelGo グループを追加し、お使いのキーで利用できるチャットモデルを表示します。 |
| 🔌 **キーが使えるか確認する** | **ModelGo** ページの上部に、使用中のキーと接続状態を常に表示します。 |
| 💰 **残高と利用枠** | アカウント残高、このキーであと使える金額、予算の内訳を確認できます。 |
| 🔎 **トークンと時間の使い道を知る** | **Insight** タブがこのコンピューターのすべての DSH セッションをプロバイダーを問わず集計し、ModelGo ならどのくらい節約できるかを推定します。読み取りはこのコンピューター上だけで、アップロードしません。 |
| 📋 **ピッカーをすっきりさせる** | **Models** タブでオン・オフの切り替え、検索、名前の変更ができ、すぐに反映されます。 |
| 🎯 **どのモデルを使うか決める** | **Pick by use** が、コーディング、日常の質問、長文などの用途ごとに最大 3 つのモデルをすすめます。 |
| 🧮 **おおよその費用を知る** | 回答ごとに推定費用を表示し、**Usage** タブで日、モデル、プロジェクト別に集計します。 |
| ⏰ **ピーク時の割増を避ける** | 会話のモデルがピーク時間帯に入ると知らせ、その時点でより安いモデルを示します。 |
| 🎨 **会話の中で画像を生成する** | **Images** タブでオンにして、会話で頼むだけです。既定はオフで、**画像 1 枚ごとに課金されます**。 |
| 🩺 **モデルが使えない原因を調べる** | **Usage** タブの一番下にある **Self-check and updates** がネットワーク、キー、モデルを順に確認し、次にすべきことを案内します。 |
| 🔄 **プラグインを更新する** | 新しいバージョンが出るとページで知らせ、2 回のクリックで更新できます。自動更新は既定でオフです。 |

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="ModelGo ページの Models タブ。上部に接続状態、伏せ字のキー、Replace key、Console。価格の出典、通貨、価格のあるモデル数、読み取り時刻を示す行。Pick by use には Coding 向けの 3 モデルがあり、それぞれにスコア、タスクあたりの費用、価格、Show in list、New chat。その下に検索欄、フィルター、By discount。開いた Claude グループの各行に、モデル名、Image input、ModelGo 価格、New chat、スイッチ。割引のある行には取り消し線付きの公式価格と割引バッジも表示" src="images/screenshot-models-en-light.png" width="100%">
</picture>
<br><sub>ベンダーごとにまとまったモデル。表示するモデルを選び、名前も変更できます</sub>
</td>
<td width="50%" align="center">
<img alt="ModelGo ページの Usage タブ（過去 7 日間）。先頭の最も大きな数値は公式価格に対する節約額。続いて推定費用、トークン、呼び出し回数、キャッシュヒット、キャッシュによる節約額。その下に使用量の推移、13 週間の Token Activity のマス目、モデル別の内訳" src="images/screenshot-usage-en.png" width="100%">
<br><sub>Usage タブ：いくら、何に使ったか</sub>
</td>
</tr>
</table>

費用は ModelGo の公開価格に基づく推定で、実際の請求額ではありません。ModelGo なら最大 70% 節約できます（ベンダー公式価格比）。価格に関するお問い合わせ：feedback@modelgo.com

## 🔒 ネットワークとプライバシー

- 会話のリクエストは ModelGo（既定は `https://api.modelgo.ai`）に送られ、キー、会話の内容、プラグインと DSH のバージョンを含みます。ModelGo がそれを上流のモデルに転送します。
- 公開価格とキャンペーン一覧の読み取り、プラグインの新しいバージョンの確認では、キーも会話の内容も送りません。
- テレメトリはありません。使用量の記録はお使いのマシンにだけ保存され、会話の内容は含みません。

詳しい説明：[ネットワークとプライバシー](privacy.ja.md)

## ❓ トラブルシューティング

まず **ModelGo** ページの **Usage** タブを開き、一番下の **Self-check and updates** を展開してください。次にすべきことを案内します。

| 症状 | 対処 |
|---|---|
| モデルピッカーに ModelGo グループがない | キーがまだ保存されていません。**ModelGo** ページで設定してください。 |
| キーが無効と表示される | キーの入力ミスか、キーが削除されています。 |
| あるはずのモデルがない | **Models** タブの「Hidden」または「Not in marketplace」フィルターで探し、オンにしてください。 |
| 頼んでも画像が生成されない | **Images** タブで画像生成をオンにし、画像モデルを選んでください。 |
| 更新中に ModelGo が消えた | 通常は 1〜2 分で戻ります。途中で DSH を終了した場合は、**Add plugin** で再度インストールしてください。キーと設定は残っています。 |
| 回答が途中で止まる | 既定の出力上限に達した可能性があります。[設定](configuration.ja.md)で `maxTokens` を引き上げてください。 |

解決しない場合は、[その他の問題](troubleshooting.ja.md)を見るか、**Copy diagnostics** の内容を添えて [issue を作成](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)してください。アカウント、請求、キーの問題は公開の issue に書かず、同じページの「Account, billing or key problems」からご連絡ください。

## 📚 ドキュメント

- [機能の詳細](features.ja.md)：残高、モデルの選択、Pick by use、画像、新しいモデルのルール
- [費用の推定と使用量](costs.ja.md)：費用と割引の計算方法、使用量ダッシュボードの見方
- [プラグインの更新](updates.ja.md)：更新と自動更新の流れ、失敗したときの対処
- [仕組みと対応プロトコル](protocols.ja.md)：リクエストの経路と、ModelGo が対応する API
- [設定](configuration.ja.md)：すべての設定項目と既定値
- [設計方針と既知の制限](design.ja.md)：プラグインがしないことと、その制限
- [開発](development.ja.md)：テスト、確認済みの DSH バージョン、バナーの再作成

## 📄 ライセンス

MIT。第三者の素材については [CREDITS](CREDITS.md) をご覧ください。
