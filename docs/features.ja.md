[← README に戻る](README.ja.md) · [简体中文](features.zh.md) · [English](features.en.md) · **日本語** · [한국어](features.ko.md)

# 機能の詳細

プラグインの画面は中国語と英語のみです。本ページのボタン名やタブ名は、英語画面の表記です。

## キーと接続

左サイドバーの **ModelGo** ページの上部に、使用中のキー（`mgk_ab…a3f9` のように先頭と末尾の数文字のみ）、接続状態、**Replace key**、**Console** を、どのタブでも常に表示します。キーが未設定のときは **Get started** タブが開きます。

同じ入力欄は **Settings → Models** の [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) の行にもあります。保存済みのキーは一部だけ表示されます。**Replace key** で新しいキーを入力できます。

キーは保存前にサイトで検証されるため、入力ミスがあればその場で分かります。保存先は DSH の資格情報ストアで、設定ファイルに書き込まれることも、再び表示されることもありません。

## 残高と上限

個人アカウントでは残高とキーの利用可能額を表示します。**Quota details** を開くと、キーの名前、上限、予算の使用状況、リセット時刻を確認できます。利用可能額の横の情報アイコンには Guardrails の予算に関する説明があります。チームのキーでは、あと使える金額、キー自身の上限、共有予算の状態だけを表示します。残高不足で呼び出しに失敗すると、会話に **Top up** と **Try again** が表示されます（**Try again** には DSH 0.2.2-rc.2 以降が必要）。ゲートウェイが対応していないとき、この部分は表示されません。ゲートウェイが後で再試行するよう返したときは、直前の数値を更新時刻とともに残します。

## 表示するモデルを選ぶ

**Plugins → ModelGo** の **Models** タブでは、モデルがベンダーごとにまとまっています。1 つずつ、またはグループ単位でオン・オフを切り替えられ、検索、Recommended / Image input / Discounted での絞り込み（非表示のモデルは **More filters** にあります）、割引率順の並べ替え、表示名の変更、おすすめだけを残す操作もできます。変更は **Restore defaults** も含めてすぐに反映・保存されます。サイトに後から追加されたモデルは、自動で表示するか、オンにするまで待つかを選べます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="ModelGo ページの Models タブ。上部に接続状態、伏せ字のキー、Replace key、Console。価格の出典、通貨、価格のあるモデル数、読み取り時刻を示す行。Pick by use には Coding 向けの 3 モデルがあり、それぞれにスコア、タスクあたりの費用、価格、Show in list、New chat。その下に検索欄、フィルター、By discount。開いた Claude グループの各行に、モデル名、Image input、ModelGo 価格、New chat、スイッチ。割引のある行には取り消し線付きの公式価格と割引バッジも表示" src="images/screenshot-models-en-light.png" width="100%">
</picture>

## 用途で選ぶ

**Models** タブの **Pick by use** は、**Coding**、**Everyday questions**、**Long documents**、**High volume, low cost**、**Images and photos** のそれぞれに最大 3 つのモデルを挙げ、選んだ理由をラベルで示します。**Top score**（条件を満たすモデルのうち、modelgo.ai の該当ランキングで最高スコアのもの。価格は問わない）、**Balanced**（最高スコアの 80% 以上で費用が 3 分の 1 以上安いモデルのうち、最もスコアが高く、そのスコアが Budget のモデルを上回るもの）、**Budget**（最高スコアの 70% 以上で費用が 3 分の 1 以上安いモデルのうち、1 ドルあたりのスコアが最も高いもの）です。それぞれにスコア、費用、価格を示し（**Balanced** と **Budget** には最高スコアのモデルよりどれだけ安いかも表示）、**New chat** でそのまま会話を始められます（DSH が対応している場合）。各モデルは最もスコアの高い推論レベルだけで比較し、新しい会話でそのレベルが設定されることはありません。条件を満たす別のモデルのほうが費用（または換算単価）が高くなく、スコアも低くなく、少なくとも一方で優れている場合、そのモデルはまず候補から外れます。そのうえで異なるベンダーを優先し、該当するモデルがないラベルは省きます。Coding はコーディングのランキング、それ以外はチャットのランキングに基づきます。費用はランキングでの 1 タスクあたりの費用で、Everyday questions と High volume, low cost では換算単価（入力 3：出力 1）を使います。Everyday questions で比較するのは、ランキングの計測で 30 秒以内に回答した結果だけです。サイトには長文と画像のランキングがないため、この 2 つはまず条件に合うモデル（コンテキスト長と価格の基準、または画像入力対応とモデルの説明）に絞り、チャットのスコアで選びます。各用途には何に基づくかを明記しています。リストは確認日とともにプラグインに同梱されています。提供終了、キーで利用不可、価格なし、25% を超える値上がりのモデルは除外し、90 日を超えて確認されていないリストは全体を表示しません。Recommended ラベルと **Recommended only** も同じリストに従います。

## セルフチェック

**Usage** タブの一番下にある **Self-check and updates** を展開します。初めて展開したときは自動で確認し、**Run again** でやり直せます。DSH のバージョン、ネットワーク、キー、モデル一覧、プロトコル、画像ツールを順に確認し、次にすべきことを案内します。モデルは呼び出さず、費用もかかりません。

同じ場所に **Plugin updates** もあります。現在のバージョン、更新の確認、既定でオフの **Update automatically** スイッチです。**Copy diagnostics** で、issue に貼り付けられるバージョン、件数、エラーコードを取得できます。キーは含まれません。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-self-check-en-dark.png">
  <img alt="Usage タブの一番下で展開した Self-check and updates。すべて正常で、DSH のバージョン、ModelGo への接続、API キー、モデル一覧、モデルのプロトコル、画像ツールの 6 項目すべてに合格。その下の Plugin updates に、現在のバージョン、Check now、オフの Update automatically スイッチ" src="images/screenshot-self-check-en-light.png" width="100%">
</picture>

## 画像を生成する

1. **ModelGo → Images** で **Images in chat** をオンにし、モデル名やベンダー名で検索してモデルを選びます。
2. ツールを使える会話で画像を説明します。例を選び **New chat** で編集してから送信することもできます。保存した画像は **History** で確認、ダウンロードできます。

> [!WARNING]
> 💳 画像は 1 枚ごとに、ModelGo の価格でアカウントに課金されます。ツールがオンの間、モデルは毎回確認を求めずに呼び出します。

モデルと品質によって、1 枚に数秒から数分かかります。画像は DSH ディレクトリ内の `plugin-data/dsh-modelgo-provider/images` に保存され、自動で削除されることはありません。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-image-en-dark.png">
  <img alt="窓辺のオレンジ色の猫の絵を頼む会話。生成された画像の下に、ファイル名、サイズ、Download リンク" src="images/screenshot-image-en-light.png" width="100%">
</picture>

## 新しく公開されたモデル

ModelGo が新しいモデルを公開しても、プラグインはページに通知を出しません。ページ上部にあるのはバナーだけです。新しいモデルは次のように控えめに示します。

- サイドバーの ModelGo に「N new」と件数を表示します。サイドバーを折りたたんでいるときは点で示します（サイドバーの行に追加表示ができる DSH のみ）。**Models タブを開く**と確認済みとみなし、画像モデルも含めてその回の新モデルをこのコンピューターの一覧に記録し、件数は消えます。
- Models タブと Images タブでは、新しいモデルに「New」タグが付きます。Models タブの **New** フィルターは、タグの付いたチャットモデルを一覧にします。タグの付いた画像モデルはチャットの一覧にはないため、フィルター使用時は一覧の上に 1 行で示し、**Images tab** を付けます。

<img alt="並べた 2 枚のスクリーンショット。左：新しいモデルがあるとき、サイドバーの ModelGo に「12 new」。ページ上部はバナーだけで、通知はない。右：Models タブを開いた後は件数が消え、New フィルターで New タグの付いたチャットモデルを一覧" src="images/screenshot-new-models-en.png" width="100%">

「新しい」とみなすのは、お使いのキーで利用でき、ウェブサイトの価格カタログに載っているモデルだけです。「New」タグはカタログに従い、カタログで新しいとされたモデル（`is_new`）か、このコンピューターの一覧にまだないモデルに付きます。サイドバーの件数は後者だけを数えます。初回（新規インストール、またはこの機能を含むバージョンへの更新後の最初の起動）は、まだ一覧がありません。すべてのモデルを新しいとみなすのではなく、カタログの `is_new` に従い、その指定がないモデルは `released_at` が過去 30 日以内かどうかで判断します。それ以外のモデルはそのまま一覧に加えます。モデル一覧や価格カタログを読み取れない間、またはお使いのキーで使えるモデルがカタログに 1 つもない場合は、何も数えず、一覧も変更しません。一覧のファイルが壊れているか、プラグインの知らない形式の場合は、そのまま残し、数えることも上書きすることもしません。

Models タブ下部の **New model notifications** スイッチ、または `newModelNotice.enabled: false` で、サイドバーの件数をオフにできます。「New」タグと **New** フィルターは残ります。この機能は価格カタログを読むため、`pricing.enabled` がオフの間も表示されません。新しいモデルがモデルピッカーに自動で表示されるかどうかは、これまでどおり Models タブの **Default visibility for new models** で決まります（既定は自動表示）。
