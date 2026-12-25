[← README로 돌아가기](README.ko.md) · [简体中文](configuration.zh.md) · [English](configuration.en.md) · [日本語](configuration.ja.md) · **한국어**

# 설정

모두 선택 사항입니다. 프로필의 `cordis.patch.yml`에서 플러그인 행을 덮어씁니다.

```yaml
- id: modelgo
  config:
    sites:
      modelgo:
        models:                   # 비어 있지 않으면 여기에 적은 모델만 제공
          - id: some-new-model
            contextWindow: 256000
            input: [text, image]
            reasoningLevels: [off, low, high]
```

| 필드 | 기본값 | 의미 |
|---|---|---|
| `sites.modelgo.enabled` | `true` | 모델 선택기에 ModelGo 표시 |
| `sites.modelgo.apiKeyEnv` | `MODELGO_API_KEY` | 키를 보관하는 자격 증명의 참조 이름 |
| `sites.modelgo.baseURL` | `https://api.modelgo.ai` | 사이트 주소 |
| `sites.modelgo.displayName` | `ModelGo` | 선택기의 그룹 제목 |
| `sites.modelgo.headers` | 없음 | 추가 HTTP 헤더 |
| `sites.modelgo.models` | `[]` | 비어 있으면 사이트에 있는 모든 채팅 모델을, 목록이 있으면 그 모델만 제공 |
| `sites.modelgo.picker` | 모두 표시 | 그중 선택기에 표시할 모델과 표시 이름. 플러그인 페이지가 기록합니다 |
| `imageTool.enabled` | `false` | 이미지 도구 제공. 이미지마다 요금이 부과됩니다 |
| `imageTool.model` | 없음 | 이미지 모델. 지정하지 않으면 도구를 제공하지 않습니다 |
| `pricing.enabled` | `true` | ModelGo 공개 가격을 읽어 호출마다 비용을 추정하고 사용량을 기록(끄면 사용량을 기록하지 않고 세션의 ModelGo 탭도 숨김) |
| `peakHint.enabled` | `true` | 메시지 입력창 위에 피크 시간대 안내 표시(`pricing.enabled`가 꺼져 있을 때도 표시하지 않음) |
| `insight.enabled` | `true` | **Insight** 탭. 탭을 열면 이 컴퓨터의 세션 로그를 읽어 집계. 꺼져 있으면 읽지 않음([네트워크와 개인정보 보호](privacy.ko.md#insight가-읽고-저장하는-내용) 참고) |
| `autoUpdate.enabled` | `false` | 유휴 상태일 때 플러그인을 자동으로 업데이트(먼저 알아 둘 두 가지를 포함해 [자동 업데이트](updates.ko.md) 참고). 꺼져 있으면 새 버전을 플러그인 페이지에서 **Update**와 함께 안내합니다 |
| `newModelNotice.enabled` | `true` | Models 탭을 열 때까지 사이드바의 ModelGo 옆에 새 모델 개수 표시. "New" 태그와 필터는 어느 쪽이든 유지됩니다(`pricing.enabled`가 꺼져 있을 때도 표시하지 않음) |
| `pricing.catalogURL` | 사이트별 | 가격 카탈로그 주소. 비어 있으면 사이트 주소에 맞는 것을 고릅니다 |
| `catalogTtlMs` | `600000` | 가져온 모델 목록을 재사용하는 시간 |
| `streamIdleTimeoutMs` | `300000` | 이 시간 동안 응답이 없는 스트림을 중단 |
| `retryPolicy` | DSH 기본값 | 모델 요청의 재시도 정책 |

모델 항목에는 `id`가 필수이며 `name`, `contextWindow`, `maxTokens`, `input`, `reasoningLevels`, `api`(`openai-completions`, `anthropic-messages`, `openai-responses` 중 하나)를 선택적으로 지정할 수 있습니다.
