[← README に戻る](README.ja.md) · [简体中文](troubleshooting.zh.md) · [English](troubleshooting.en.md) · **日本語** · [한국어](troubleshooting.ko.md)

# トラブルシューティング

まず **Plugins → ModelGo → Usage** を開き、一番下の **Self-check and updates** を展開してください。キー、ネットワーク、モデル、画像ツールを確認し、次にすべきことを案内します。

| 症状 | 原因 |
|---|---|
| モデルピッカーに ModelGo グループがない | キーがまだ保存されていません。**Plugins → ModelGo** で設定してください |
| キーが無効と表示される | キーの入力ミスか、キーが削除されています |
| あるはずのモデルがない | **Plugins → ModelGo** でオフになっている（**More filters** の Hidden で探せます）、モデルマーケットプレイスに掲載されていない（**More filters** の Not in marketplace で探せます）、キーのポリシーで許可されていない、チャットモデルではない、のいずれかです |
| 以前の会話のモデルボタンに「Select model」と表示される | 使っているモデルが非表示になっています。会話は引き続き使えます。モデルをオンにすると名前が再び表示されます |
| 頼んでも画像が生成されない | 画像ツールがオフか、画像モデルが選ばれていません。会話のモデルがツール呼び出しに対応している必要もあります |
| 画像の生成に時間がかかる | 数分かかる画像モデルもあります。品質やサイズを下げるよう頼むか、別の画像モデルを選んでください |
| プラグインページに更新の案内が出ない | まず **Usage** タブの一番下にある **Self-check and updates** の **Plugin updates** を確認してください。公開から 1 時間未満のバージョンは公開直後としてそこに表示されるので、1 時間を過ぎてからもう一度確認してください。実行中の DSH に対応しない、非推奨、またはプレリリースの新バージョンは飛ばします。条件を満たす別の新バージョンがあれば通常どおり案内し、見つかった新しいバージョンがどれも条件を満たさなければ「Up to date」と表示します。GitHub のアドレスからインストールしたプラグインには案内しません。削除してからパッケージ名で追加し直してください |
| 更新中に ModelGo が消えた | DSH のライブリロードがオンの場合、DSH は旧バージョンを削除してから新しいバージョンをインストールするため、その間 ModelGo はページに表示されません。ModelGo のプラグインページで確認した更新なら、右下のパネルをご覧ください。自動更新にはパネルがありません。途中で DSH を終了した場合は、**Add plugin** で `@model-go/dsh-modelgo-provider` を再度インストールしてください。キーと設定は残っています |
| 回答が途中で止まる | 既定の出力上限に達した可能性があります。[既知の制限](design.ja.md#既知の制限)を参照し、`maxTokens` を引き上げてください |

解決しない場合は、モデル ID と **Copy diagnostics** の内容を添えて [issue を作成](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)してください。アカウント、請求、キーに関する問題は公開の issue に書かず、[issue の作成ページ](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)で「Account, billing or key problems」を選んで連絡先を確認するか、[modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) のコンソールからご連絡ください。
