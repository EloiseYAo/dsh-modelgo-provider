<div align="center">

[변경 이력](CHANGELOG.ko.md) · [문제 신고](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) · [简体中文](../README.md) · [English](README.en.md) · [日本語](README.ja.md) · **한국어**

<a href="https://modelgo.ai/?utm_source=dsh-market&amp;utm_medium=sponsorship&amp;utm_content=market_first_plugin&amp;campaign_id=dsh-market&amp;ad_group_id=market_first_plugin"><picture>
<source media="(prefers-reduced-motion: reduce)" srcset="images/banner/modelgo-en.webp" />
<img src="images/banner/modelgo-en-motion.webp" width="100%" alt="ModelGo: 최대 70% 절약(공급사 공식 가격 대비) · 키 하나로 100+ 모델 · OpenAI, Anthropic, Gemini 등 다양한 API 지원 · SLA 99.5% · 가격 비교: 세 모델의 공식 가격, ModelGo 가격, 할인율(출력 가격 기준) · modelgo.ai에서 시작하기" />
</picture></a>

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)(DSH)용 모델 플러그인입니다. [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 키 하나만 붙여넣으면 DSH에서 ModelGo 모델을 쓸 수 있습니다.

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![DSH 0.2.1 – 0.4.x](https://img.shields.io/badge/DSH-0.2.1%20%E2%80%93%200.4.x-1f47ff)](https://github.com/deepseek-ai/deepseek-harness)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](../LICENSE)

</div>

## 📦 설치

데스크톱 앱: **Plugins → Add plugin**에서 `@model-go/dsh-modelgo-provider`를 입력합니다.

명령줄:

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.13.0
```

다른 프로필에서는 `--profile tui` 또는 `--profile headless`를 사용하세요.

> [!IMPORTANT]
> 📌 GitHub 주소가 아니라 패키지 이름으로 설치하세요. DSH는 npm에서 설치한 플러그인에만 업데이트를 제공합니다.

DSH 0.2.1-rc.1 이상, 0.5.0 미만이 필요합니다(0.5.0과 그 사전 출시 버전은 제외). DSH 0.2.3부터 명령줄 버전에는 Node.js 24.22.3 이상(24.x) 또는 26.13.1 이상이 필요합니다.

## 🔑 키 설정

1. 왼쪽 사이드바에서 **ModelGo**를 클릭합니다(**Plugins → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)** 에서도 같은 페이지를 열 수 있습니다).
2. API 키를 붙여넣고 **Verify and save**를 클릭합니다. 키는 `mgk_`로 시작하며 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 콘솔에서 만듭니다.
3. 대화로 돌아가 입력창 오른쪽 아래의 모델 이름을 클릭하고 ModelGo 그룹에서 모델을 고릅니다. 다시 시작할 필요는 없습니다.

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-key-en-dark.png">
  <img alt="왼쪽 사이드바 ModelGo 페이지의 Get started 탭. 키는 설정되지 않음(Not set). 배너의 첫 항목은 최대 70% 절약(공급사 공식 가격 대비)이고, 이어서 키 하나로 100+ 모델, OpenAI·Anthropic·Gemini 등의 API, SLA 99.5%. 탭은 Get started, Usage, Models, Images. Connect ModelGo 아래에 세 단계, API key 입력란, Verify and save 버튼" src="images/screenshot-key-en-light.png" width="100%">
</picture>
<br><sub>② 여기에 키를 붙여넣고 Verify and save 클릭(키를 붙여넣기 전 화면)</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-picker-en-dark.png">
  <img alt="열린 상태의 DSH 모델 선택기. ModelGo 그룹 아래에 사용할 수 있는 모델이 나열됨" src="images/screenshot-picker-en-light.png" width="100%">
</picture>
<br><sub>③ 모델 선택기에서 ModelGo 모델 선택(목록은 키에 따라 다름)</sub>
</td>
</tr>
</table>

키는 저장하기 전에 검증하며 DSH 자격 증명 저장소에만 보관됩니다. 플러그인 화면은 중국어와 영어로만 제공되며, 이 문서의 버튼 이름은 영어 화면의 표기를 따릅니다.

헤드리스 환경이나 스크립트에서는 DSH를 시작하는 환경에 키를 설정할 수도 있습니다.

```sh
export MODELGO_API_KEY=mgk_...
```

> [!NOTE]
> 이전 버전에서 0.13.0으로 업데이트한 뒤에는 모델 메뉴의 **추론 수준**을 확인하세요.
> - Default로 표시되는데 사고를 원하지 않으면: Off를 한 번 고르세요.
> - 여전히 Off로 표시되는데 사고를 원하면: Default를 고르세요.

## ✨ 기능

| 하고 싶은 일 | 플러그인의 동작 |
|---|---|
| 🤖 **DSH에서 ModelGo 모델 사용하기** | 모델 선택기에 ModelGo 그룹을 추가하고, 키로 사용할 수 있는 채팅 모델을 보여 줍니다. |
| 🔌 **키가 작동하는지 확인하기** | **ModelGo** 페이지 상단에 사용 중인 키와 연결 상태를 항상 표시합니다. |
| 💰 **잔액과 한도** | 계정 잔액, 이 키로 더 쓸 수 있는 금액, 예산 내역을 확인합니다. |
| 🔎 **토큰과 시간이 어디에 쓰이는지 보기** | **Insight** 탭이 제공업체와 관계없이 이 컴퓨터의 모든 DSH 세션을 집계하고, ModelGo로 바꾸면 얼마나 아낄 수 있는지 추정합니다. 이 컴퓨터에서만 읽고 업로드하지 않습니다. |
| 📋 **선택기를 간결하게 유지하기** | **Models** 탭에서 모델을 켜고 끄고, 검색하고, 이름을 바꿀 수 있으며 바로 적용됩니다. |
| 🎯 **어떤 모델을 쓸지 정하기** | **Pick by use**가 코딩, 일상 질문, 긴 문서 등 용도마다 최대 세 개의 모델을 추천합니다. |
| 🧮 **대략적인 비용 알기** | 답변마다 예상 비용을 표시하고, **Usage** 탭에서 날짜, 모델, 프로젝트별로 집계합니다. |
| ⏰ **피크 시간대 할증 피하기** | 대화 모델이 피크 시간대에 들어가면 알려 주고, 지금 더 저렴한 모델을 보여 줍니다. |
| 🎨 **대화에서 이미지 생성하기** | **Images** 탭에서 켠 뒤 대화에서 그림을 요청하면 됩니다. 기본값은 꺼짐이며, **이미지마다 요금이 부과됩니다**. |
| 🩺 **모델이 작동하지 않는 이유 찾기** | **Usage** 탭 맨 아래의 **Self-check and updates**가 네트워크, 키, 모델을 차례로 점검하고 다음에 할 일을 알려 줍니다. |
| 🔄 **플러그인 업데이트하기** | 새 버전이 나오면 페이지에서 알려 주며 두 번 클릭하면 업데이트됩니다. 자동 업데이트는 기본적으로 꺼져 있습니다. |

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="ModelGo 페이지의 Models 탭. 상단에 연결 상태, 가려진 키, Replace key, Console. 가격 출처, 통화, 가격이 있는 모델 수, 읽은 시각을 알려 주는 줄. Pick by use에는 Coding용 모델 세 개가 있고 각각 점수, 작업당 비용, 가격, Show in list, New chat 표시. 그 아래 검색창, 필터, By discount. 펼쳐진 Claude 그룹의 각 행에 모델 이름, Image input, ModelGo 가격, New chat, 스위치. 할인이 있는 행에는 취소선이 그어진 공식 가격과 할인 배지도 표시" src="images/screenshot-models-en-light.png" width="100%">
</picture>
<br><sub>공급사별로 묶인 모델: 표시할 모델을 고르고 이름도 바꿀 수 있습니다</sub>
</td>
<td width="50%" align="center">
<img alt="ModelGo 페이지의 Usage 탭(최근 7일). 맨 앞의 가장 큰 수치는 공식 가격 대비 절약액. 이어서 예상 비용, 토큰, 호출 수, 캐시 적중, 캐시로 절약한 금액. 그 아래에 사용량 추이, 13주간의 Token Activity 격자, 모델별 비중" src="images/screenshot-usage-en.png" width="100%">
<br><sub>Usage 탭: 얼마를 어디에 썼는지</sub>
</td>
</tr>
</table>

비용은 ModelGo 공개 가격으로 계산한 추정치이며 실제 청구액이 아닙니다. ModelGo로 최대 70%를 절약하세요(공급사 공식 가격 대비). 가격 문의: feedback@modelgo.com

## 🔒 네트워크와 개인정보 보호

- 대화 요청은 ModelGo(기본값 `https://api.modelgo.ai`)로 전송되며 키, 대화 내용, 플러그인과 DSH의 버전을 포함합니다. ModelGo가 이를 업스트림 모델로 전달합니다.
- 공개 가격과 이벤트 목록을 읽거나 플러그인의 새 버전을 확인할 때는 키도 대화 내용도 보내지 않습니다.
- 원격 측정은 없습니다. 사용량 기록은 내 컴퓨터에만 저장되며 대화 내용을 포함하지 않습니다.

전체 설명: [네트워크와 개인정보 보호](privacy.ko.md)

## ❓ 문제 해결

먼저 **ModelGo** 페이지의 **Usage** 탭을 열고 맨 아래의 **Self-check and updates**를 펼치세요. 다음에 할 일을 알려 줍니다.

| 증상 | 해결 방법 |
|---|---|
| 모델 선택기에 ModelGo 그룹이 없음 | 아직 저장된 키가 없습니다. **ModelGo** 페이지에서 설정하세요. |
| 키가 유효하지 않다고 나옴 | 키를 잘못 입력했거나 키가 삭제되었습니다. |
| 있어야 할 모델이 없음 | **Models** 탭의 "Hidden" 또는 "Not in marketplace" 필터로 찾아서 켜세요. |
| 요청해도 이미지를 생성하지 않음 | **Images** 탭에서 이미지 생성을 켜고 이미지 모델을 고르세요. |
| 업데이트 중에 ModelGo가 사라짐 | 보통 1~2분이면 돌아옵니다. 도중에 DSH를 종료했다면 **Add plugin**으로 다시 설치하세요. 키와 설정은 남아 있습니다. |
| 답변이 중간에 멈춤 | 기본 출력 한도에 도달했을 수 있습니다. [설정](configuration.ko.md)에서 `maxTokens`를 높이세요. |

해결되지 않으면 [다른 문제](troubleshooting.ko.md)를 보거나, **Copy diagnostics**로 복사한 내용을 넣어 [issue를 등록](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)해 주세요. 계정, 결제, 키 문제는 공개 issue에 올리지 말고, 같은 페이지의 "Account, billing or key problems"에서 문의해 주세요.

## 📚 문서

- [기능 자세히 보기](features.ko.md): 잔액, 모델 선택, Pick by use, 이미지, 새 모델의 규칙
- [비용 추정과 사용량](costs.ko.md): 비용과 할인의 계산 방법, 사용량 대시보드 보는 법
- [플러그인 업데이트](updates.ko.md): 업데이트와 자동 업데이트의 진행 방식, 실패했을 때의 대처
- [작동 방식과 지원 프로토콜](protocols.ko.md): 요청의 경로와 ModelGo가 지원하는 API
- [설정](configuration.ko.md): 모든 설정 항목과 기본값
- [설계 원칙과 알려진 제한 사항](design.ko.md): 플러그인이 하지 않는 일과 제한 사항
- [개발](development.ko.md): 테스트, 확인한 DSH 버전, 배너 다시 만들기

## 📄 라이선스

MIT. 서드파티 소재는 [CREDITS](CREDITS.md)를 참고하세요.
