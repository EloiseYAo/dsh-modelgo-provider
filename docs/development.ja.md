[← README に戻る](README.ja.md) · [简体中文](development.zh.md) · [English](development.en.md) · **日本語** · [한국어](development.ko.md)

# 開発

```sh
npm test                 # ユニットテスト（ネットワーク不要）
npm run smoke:e2e        # 実際の dsh + ローカルのモックゲートウェイ：2 つのチャットプロトコルと画像ツール
npm run smoke:live       # 環境変数のキーを使い、実際のサイトを読み取り専用で確認
node scripts/mock-gateway.mjs   # モックだけを起動し、キー入力欄を手動で試す
node scripts/official-prices.mjs   # カタログの割引前価格をベンダーの公開価格と手動で照合（書き込みなし）
```

`scripts/official-prices.mjs` は、リリース前に手動で実行する確認ツールです。CI には含まれず、定期実行もしません。models.dev と LiteLLM からベンダーの公開価格を読み取り、ModelGo の価格カタログと比較して結果を表示します。`--write` を付けると `data/official-prices.json` を更新します。`catalog_verified` は確認済みでページに「Official price」と表示するモデル、`catalog_overstated` は割引前価格が見つかったすべてのベンダー価格より高く、割引を表示しないモデルです。カタログ価格を上回る補足価格は、ベンダーのページでまだ 1 件ずつ確認していないため、`--write` では `scripts/official-prices-pending.json` に置きます（プラグインは読み取らず、パッケージにも含まれません）。確認後に `--with-supplements` で同梱のリストに書き込みます。IPv6 で応答が止まる場合は、先に `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=500` を設定してください。

`smoke:e2e` には `PATH` 上の `dsh`（または `DSH_BIN`）が必要です。パッケージ化した tarball を隔離した `DSH_HOME` にインストールし、実際のキーは使いません。

## 確認済みの DSH バージョン

CI では 0.2.1-rc.2、0.2.2-rc.1、0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.2、0.4.0-alpha.1 で本プラグインを実行しています。0.4.x は 0.4.0-alpha.1 で確認しています。

## バナーの再作成

```sh
node scripts/render-banner.mjs           # 最新の価格を読み取り、2 言語の静止画と動画を描き直す
node scripts/banner-prices.mjs           # 例に使えるモデルと価格を一覧表示
node scripts/banner-prices.mjs --check   # バナーの数字が価格カタログと合わなければエラー
```

- Chrome と libwebp（`brew install webp`）が必要です。レイアウトと文言は `docs/images/banner-src/banner.html` にあります。
- バナーの価格は手入力しません。スクリプトが公開価格カタログを読み取り、`data/official-prices.json` で公式価格を確認済みのモデルだけを使います。どのモデルを載せるかは `scripts/banner-prices-lib.mjs` の `PICKS` で決めます。
- `docs/images/sponsors/` は以前のバナーです。npm に公開済みのバージョンの README が今も表示しているため、削除しないでください。
