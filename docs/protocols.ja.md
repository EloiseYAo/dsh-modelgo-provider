[← README に戻る](README.ja.md) · [简体中文](protocols.zh.md) · [English](protocols.en.md) · **日本語** · [한국어](protocols.ko.md)

# 仕組みと対応プロトコル

## 仕組み

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/flow-en-dark.svg">
  <img alt="チャットのリクエストの経路：DeepSeek Harness（キーは DSH の資格情報ストアに保存）→ ModelGo プラグイン（ローカルで動作し、転送のみ。内容とプロトコルは変更しない）→ api.modelgo.ai（HTTPS）→ 上流のモデルサービス（ModelGo が接続）" src="images/flow-en-light.svg" width="100%">
</picture>

- **モデルはサイトから取得します。** お使いのキーで `GET /v1/models` を読み取り、そのキーで利用できるすべてのチャットモデルを取得します。ピッカーには既定で、ModelGo のモデルマーケットプレイスに掲載されているものを表示します。それ以外は、[既知の制限](design.ja.md#既知の制限)に挙げたものを除いて表示しません。一覧は 10 分間キャッシュしてディスクにも保存するため、再起動後もすぐに使えます。
- **各モデルは、サイトが提供するプロトコルを使います。** Claude モデルは `/v1/messages`、その他のチャットモデルは `/v1/chat/completions`、Responses だけで提供されるモデルは `/v1/responses` を使います。判断の基準は、サイトの `GET /v1/models/{model}/endpoints` です。画像ツールは、選んだ画像モデルにサイトが提供する画像プロトコルを使います。
- **コンテキストウィンドウと画像入力**は、サイトがモデルごとに公開している情報に従います。
- **推論レベル**は [`data/model-profiles.json`](../data/model-profiles.json) に従い、各レベルを実際のツール呼び出しで確認しています。レベルを選ばなければ（メニューの表示は Default）、モデルはベンダーの既定で動作し、リクエストに思考の指定は一切含まれません。既定で思考するモデルは思考し、既定で思考しないモデルは思考しません。思考すると待ち時間と費用が増えるので、不要なら Off を選んでください。メニューの表示が Off で、思考させたい場合は Default を選びます。これは会話そのものについての説明です。コンテキストの圧縮、自動レビュー、タイトルの生成など、DSH が自ら行うリクエストはこれまでと変わりません。別のモデルに切り替えるとレベルは Default に戻るため、必要ならもう一度選んでください。一部のモデルはベンダーが思考のオフに対応しておらず（たとえば claude-opus-5.5、glm-5.3）、Off を選んでも思考することがあります。
- **ストリーミング、ツール呼び出し、推論内容の再送**は、DSH に同梱の pi-ai アダプターが処理するため、動作は組み込みのプロバイダーと同じです。

埋め込み、動画、音声のモデルは表示しません。画像モデルはピッカーに出ず、画像ツールだけが使います。

## ModelGo の対応プロトコル

ModelGo ゲートウェイは複数のプロトコルに対応し、すべて同じキーで使えます。次の表は、国際サイト `https://api.modelgo.ai` が現在提供しているものです。各モデルがどれに対応するかは、`GET /v1/models/{model}/endpoints` またはウェブサイトのモデルページでご確認ください。

| プロトコル | エンドポイント | 対象モデル |
|---|---|---|
| **OpenAI Chat Completions** | `POST /v1/chat/completions` | チャットモデル |
| **OpenAI Responses** | `POST /v1/responses` | チャットモデル |
| **Anthropic Messages** | `POST /v1/messages`、トークン数の計算は `POST /v1/messages/count_tokens` | チャットモデル |
| **Google Gemini API**（generateContent / streamGenerateContent） | `POST /v1beta/models/{model}:generateContent`、`POST /v1beta/models/{model}:streamGenerateContent`、`POST /v1beta/interactions` | Gemini ファミリー |
| OpenAI Embeddings | `POST /v1/embeddings` | 埋め込みモデル |
| OpenAI Images（生成と編集） | `POST /v1/images/generations`、`POST /v1/images/edits` | 画像モデル |
| OpenAI 音声合成 | `POST /v1/audio/speech` | 音声モデル |
| Rerank | `POST /v1/rerank` | リランクモデル |
| OpenAI 形式の動画タスク | 作成 `POST /v1/video/generations`、照会 `GET /v1/videos/{task_id}` | 動画モデル |
| モデル一覧 | `GET /v1/models` | — |

ベンダー独自の API：

| プロトコル | エンドポイント | 対象モデル |
|---|---|---|
| Volcengine Ark 動画生成タスク | `POST /v1/content_generation/tasks`（Ark 本来の `POST /api/v3/contents/generations/tasks` も利用可） | Seedance などの動画モデル |
| Volcengine Ark Seedream 画像生成 | `POST /api/v3/images/generations` | Seedream 画像モデル |
| Alibaba Cloud Model Studio（DashScope）Wan 動画生成 | `POST /api/v1/services/aigc/video-generation/video-synthesis` | Wan 動画モデル |
| Model Studio Qwen-Omni-Realtime（WebSocket） | `/api-ws/v1/realtime` | リアルタイム音声モデル |
| MiniMax 音声合成 T2A v2 | `POST /minimax/v1/t2a_v2` | MiniMax 音声モデル |
| TypeSafe System One | `POST /v1/systemone` | 特定のモデル |

キーは `Authorization: Bearer`、`x-api-key`、`x-goog-api-key` のいずれかで渡します。Gemini API で提供するのは、表にあるエンドポイントだけです。

プラグインは、DSH の会話では最初の 3 つのチャットプロトコルを、画像ツールでは OpenAI Images の生成エンドポイントを使います。その他はご自身の SDK やコードから直接利用できます。
