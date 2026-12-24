[← README로 돌아가기](README.ko.md) · [简体中文](protocols.zh.md) · [English](protocols.en.md) · [日本語](protocols.ja.md) · **한국어**

# 작동 방식과 지원 프로토콜

## 작동 방식

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/flow-en-dark.svg">
  <img alt="채팅 요청의 경로: DeepSeek Harness(키는 DSH 자격 증명 저장소에 보관) → ModelGo 플러그인(로컬에서 실행되며 라우팅만 담당, 내용과 프로토콜은 그대로 전달) → api.modelgo.ai(HTTPS) → 업스트림 모델 서비스(ModelGo가 연결)" src="images/flow-en-light.svg" width="100%">
</picture>

- **모델은 사이트에서 가져옵니다.** 키로 `GET /v1/models`를 읽어 그 키로 쓸 수 있는 모든 채팅 모델을 가져옵니다. 선택기는 기본적으로 ModelGo 모델 마켓플레이스에 표시되는 모델을 보여 주며, 나머지는 [알려진 제한 사항](design.ko.md#알려진-제한-사항)에 적힌 경우를 제외하고 표시하지 않습니다. 목록은 10분 동안 캐시하고 디스크에도 보관하므로 다시 시작한 뒤에도 바로 쓸 수 있습니다.
- **모델마다 사이트가 제공하는 프로토콜을 사용합니다.** Claude 모델은 `/v1/messages`, 다른 채팅 모델은 `/v1/chat/completions`, Responses로만 제공되는 모델은 `/v1/responses`를 사용하며, 사이트의 `GET /v1/models/{model}/endpoints`를 기준으로 합니다. 이미지 도구는 선택한 이미지 모델에 대해 사이트가 제공하는 이미지 프로토콜을 사용합니다.
- **컨텍스트 윈도와 이미지 입력**은 사이트가 모델별로 공개한 정보를 따릅니다.
- **추론 수준**은 [`data/model-profiles.json`](../data/model-profiles.json)을 따르며, 각 수준은 실제 도구 호출로 확인했습니다. 수준을 고르지 않으면(메뉴에 Default로 표시) 모델은 공급사의 기본값으로 실행되고, 요청에는 사고 설정이 전혀 담기지 않습니다. 기본적으로 사고하는 모델은 사고하고, 그렇지 않은 모델은 사고하지 않습니다. 사고하면 대기 시간과 비용이 늘어나므로 원하지 않으면 Off를 고르세요. 메뉴에 Off로 표시되는데 사고를 원하면 Default를 고르세요. 이 설명은 대화 자체에만 해당합니다. 컨텍스트 압축, 자동 검토, 제목 생성처럼 DSH가 스스로 보내는 요청은 이전과 같습니다. 다른 모델로 바꾸면 수준이 Default로 돌아가므로 필요하면 다시 고르세요. 일부 모델은 공급사가 사고 끄기를 지원하지 않아(예: claude-opus-5.5, glm-5.3) Off를 골라도 사고할 수 있습니다.
- **스트리밍, 도구 호출, 추론 내용 재전달**은 DSH에 포함된 pi-ai 어댑터가 처리하므로 기본 제공자와 똑같이 동작합니다.

임베딩, 동영상, 오디오 모델은 표시하지 않습니다. 이미지 모델은 선택기에 나타나지 않고 이미지 도구에서만 사용합니다.

## ModelGo가 지원하는 프로토콜

ModelGo 게이트웨이는 여러 프로토콜을 지원하며 모두 같은 키로 쓸 수 있습니다. 아래 표는 국제 사이트 `https://api.modelgo.ai`가 현재 제공하는 항목입니다. 모델별로 어떤 프로토콜을 제공하는지는 `GET /v1/models/{model}/endpoints` 또는 웹사이트의 모델 페이지에서 확인하세요.

| 프로토콜 | 엔드포인트 | 대상 모델 |
|---|---|---|
| **OpenAI Chat Completions** | `POST /v1/chat/completions` | 채팅 모델 |
| **OpenAI Responses** | `POST /v1/responses` | 채팅 모델 |
| **Anthropic Messages** | `POST /v1/messages`; 토큰 수 계산: `POST /v1/messages/count_tokens` | 채팅 모델 |
| **Google Gemini API**(generateContent / streamGenerateContent) | `POST /v1beta/models/{model}:generateContent`, `POST /v1beta/models/{model}:streamGenerateContent`; `POST /v1beta/interactions` | Gemini 계열 |
| OpenAI Embeddings | `POST /v1/embeddings` | 임베딩 모델 |
| OpenAI Images(생성 및 편집) | `POST /v1/images/generations`, `POST /v1/images/edits` | 이미지 모델 |
| OpenAI 음성 합성 | `POST /v1/audio/speech` | 음성 모델 |
| Rerank | `POST /v1/rerank` | 리랭크 모델 |
| OpenAI 방식의 동영상 작업 | 생성 `POST /v1/video/generations`, 조회 `GET /v1/videos/{task_id}` | 동영상 모델 |
| 모델 목록 | `GET /v1/models` | — |

공급사 자체 API:

| 프로토콜 | 엔드포인트 | 대상 모델 |
|---|---|---|
| Volcengine Ark 동영상 생성 작업 | `POST /v1/content_generation/tasks`(Ark 고유의 `POST /api/v3/contents/generations/tasks`도 사용 가능) | Seedance 등 동영상 모델 |
| Volcengine Ark Seedream 이미지 생성 | `POST /api/v3/images/generations` | Seedream 이미지 모델 |
| Alibaba Cloud Model Studio(DashScope) Wan 동영상 생성 | `POST /api/v1/services/aigc/video-generation/video-synthesis` | Wan 동영상 모델 |
| Model Studio Qwen-Omni-Realtime(WebSocket) | `/api-ws/v1/realtime` | 실시간 음성 모델 |
| MiniMax 음성 합성 T2A v2 | `POST /minimax/v1/t2a_v2` | MiniMax 음성 모델 |
| TypeSafe System One | `POST /v1/systemone` | 특정 모델 |

키는 `Authorization: Bearer`, `x-api-key`, `x-goog-api-key` 중 하나로 전달합니다. Gemini API는 표에 있는 엔드포인트만 제공합니다.

플러그인은 DSH 대화에서 처음 세 가지 채팅 프로토콜을, 이미지 도구에서 OpenAI Images 생성 엔드포인트를 사용합니다. 나머지는 직접 작성한 코드나 SDK에서 사용할 수 있습니다.
