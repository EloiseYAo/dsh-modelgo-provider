[← README로 돌아가기](README.ko.md) · [简体中文](features.zh.md) · [English](features.en.md) · [日本語](features.ja.md) · **한국어**

# 기능 자세히 보기

플러그인 화면은 중국어와 영어로만 제공됩니다. 이 문서의 버튼과 탭 이름은 영어 화면의 표기를 따릅니다.

## 키와 연결

왼쪽 사이드바 **ModelGo** 페이지 상단에는 어느 탭에서든 사용 중인 키(`mgk_ab…a3f9`처럼 앞뒤 몇 글자만), 연결 상태, **Replace key**, **Console**이 항상 표시됩니다. 키가 없으면 **Get started** 탭이 열립니다.

같은 입력란이 **Settings → Models**의 [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 행에도 있습니다. 저장한 키는 일부만 표시됩니다. **Replace key**를 선택하면 새 키를 입력할 수 있습니다.

키는 저장하기 전에 사이트에서 검증하므로 잘못 입력하면 바로 알 수 있습니다. 키는 DSH 자격 증명 저장소에 보관되며, 설정 파일에 기록되거나 다시 표시되지 않습니다.

## 잔액과 한도

개인 계정에는 계정 잔액과 키의 사용 가능 금액이 표시됩니다. **Quota details**를 열면 키 이름, 한도, 예산 사용 현황, 초기화 시각을 확인할 수 있습니다. 사용 가능 금액 옆의 정보 아이콘에서 Guardrails 예산에 대한 설명을 확인할 수 있습니다. 팀 키로는 더 쓸 수 있는 금액, 키 자체의 한도, 공유 예산의 상태만 표시합니다. 잔액 부족으로 호출이 실패하면 대화에 **Top up**과 **Try again**이 나타납니다(**Try again**에는 DSH 0.2.2-rc.2 이상 필요). 게이트웨이가 지원하지 않으면 이 부분은 표시되지 않습니다. 게이트웨이가 나중에 다시 시도하라고 응답하면 마지막 수치를 갱신 시각과 함께 남겨 둡니다.

## 표시할 모델 고르기

**Plugins → ModelGo**의 **Models** 탭에서는 모델이 공급사별로 묶여 있습니다. 하나씩 또는 그룹 단위로 켜고 끄고, 검색하고, Recommended / Image input / Discounted로 필터링하고(숨긴 모델은 **More filters**에 있음), 할인율순으로 정렬하고, 표시 이름을 바꾸거나, 추천 모델만 남길 수 있습니다. **Restore defaults**를 포함한 모든 변경은 즉시 적용되고 저장됩니다. 사이트에 나중에 추가된 모델은 자동으로 표시하거나, 직접 켤 때까지 숨겨 둘 수 있습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-models-en-dark.png">
  <img alt="ModelGo 페이지의 Models 탭. 상단에 연결 상태, 가려진 키, Replace key, Console. 가격 출처, 통화, 가격이 있는 모델 수, 읽은 시각을 알려 주는 줄. Pick by use에는 Coding용 모델 세 개가 있고 각각 점수, 작업당 비용, 가격, Show in list, New chat 표시. 그 아래 검색창, 필터, By discount. 펼쳐진 Claude 그룹의 각 행에 모델 이름, Image input, ModelGo 가격, New chat, 스위치. 할인이 있는 행에는 취소선이 그어진 공식 가격과 할인 배지도 표시" src="images/screenshot-models-en-light.png" width="100%">
</picture>

## 용도별로 고르기

**Models** 탭의 **Pick by use**는 **Coding**, **Everyday questions**, **Long documents**, **High volume, low cost**, **Images and photos** 각각에 최대 세 개의 모델을 제시하고, 고른 이유를 라벨로 표시합니다. **Top score**(조건을 충족하는 모델 중 modelgo.ai의 해당 순위에서 점수가 가장 높은 모델, 가격은 무관), **Balanced**(최고 점수의 80% 이상이면서 비용이 3분의 1 이상 저렴한 모델 중 점수가 가장 높고 Budget 모델보다 점수가 높은 모델), **Budget**(최고 점수의 70% 이상이면서 비용이 3분의 1 이상 저렴한 모델 중 달러당 점수가 가장 높은 모델)입니다. 각각 점수, 비용, 가격을 보여 주고(**Balanced**와 **Budget**에는 최고 점수 모델보다 얼마나 저렴한지도 표시), **New chat**으로 바로 대화를 시작할 수 있습니다(DSH가 지원하는 경우). 각 모델은 점수가 가장 높은 추론 수준으로만 비교하며, 새 대화에서 그 수준을 설정해 주지는 않습니다. 조건을 충족하는 다른 모델이 비용(또는 환산 단가)이 더 높지 않고 점수도 더 낮지 않으면서 둘 중 하나 이상에서 더 나으면, 해당 모델은 먼저 제외됩니다. 그다음 서로 다른 공급사를 우선하며, 해당하는 모델이 없는 라벨은 생략합니다. Coding은 코딩 순위를, 나머지는 채팅 순위를 따릅니다. 비용은 순위의 작업당 비용이며, Everyday questions와 High volume, low cost에는 환산 단가(입력 3 : 출력 1)를 씁니다. Everyday questions는 순위 측정에서 30초 안에 답한 결과만 비교합니다. 사이트에는 긴 문서와 이미지 순위가 없으므로, 이 두 용도는 먼저 조건에 맞는 모델(컨텍스트와 가격 기준, 또는 이미지 입력 지원과 모델 설명)만 남긴 뒤 채팅 점수를 따릅니다. 용도마다 무엇을 근거로 하는지 표시합니다. 목록은 확인 날짜와 함께 플러그인에 포함되어 배포됩니다. 제공이 중단되었거나, 키로 사용할 수 없거나, 가격이 없거나, 25% 넘게 오른 모델은 제외하며, 90일 넘게 확인하지 않은 목록은 전체를 표시하지 않습니다. Recommended 라벨과 **Recommended only**도 같은 목록을 따릅니다.

## Insight 탭

**Insight** 탭은 제공업체와 관계없이 이 컴퓨터에 있는 모든 DSH 세션의 사용량을 집계합니다. 처음 열면 백그라운드에서 세션 로그를 읽으면서 읽은 만큼 먼저 보여 주고, 그다음부터는 늘어난 부분만 읽습니다. 탭을 열기 전에는 아무것도 읽지 않습니다.

- **개요:** 토큰, 모델 호출, 캐시 적중, 세션, 턴, 도구 호출, 작업 시간, 첫 출력 대기 시간. 사용량이 보고되지 않은 호출과 실패한 시도는 횟수를 따로 표시합니다. 기간은 오늘, 최근 7일, 최근 30일, 전체, 직접 지정 중에서 고릅니다. 활동 차트에서 하루를 고를 수도 있습니다.
- **On ModelGo you would save about(ModelGo로 바꾸면 아낄 수 있는 대략적인 금액):** 다른 제공업체 호출의 토큰 수를 호출 당시의 공급사 공식 가격과 ModelGo 가격으로 각각 계산해 차액을 보여 줍니다. ModelGo가 더 비싸면 그렇게 표시합니다. 공식 가격을 확인한 모델만 비교하고 통화별로 따로 표시합니다. 나머지 호출은 횟수와 이유만 보여 주고 금액은 표시하지 않습니다. ModelGo 게이트웨이를 거친 호출은 ModelGo 자체 호출로 세고, 이 컴퓨터나 사설 네트워크에서 실행하는 모델(Ollama, LM Studio 등)은 금액을 표시하지 않습니다. 둘 다 제공업체 이름과 DSH에 현재 설정된 주소로 판단합니다. 비교용 가격은 플러그인이 사이트 가격을 읽을 때 기록하고, Insight를 연 뒤에는 주기적으로도 읽습니다. 호출 당시 가격이 없는 호출은 제외됩니다. 다른 제공업체에 실제로 낸 금액과 다를 수 있습니다.
- **토큰과 시간의 쓰임:** 입력과 출력의 종류별 비율, 그리고 첫 출력 대기, 모델 출력, 도구 실행, 사용자 응답 대기에 걸린 시간.
- **순위와 분포:** 도구, 스킬, 명령 프로그램, 그리고 제공업체, 모델, 프로젝트. 도구, 스킬, 프로그램, 모델, 프로젝트 이름을 고르면 그것을 쓴 세션만 표시합니다.
- **세션:** 검색, 정렬, 프로젝트별 묶기를 지원합니다. 세션을 열면 현재 컨텍스트, 호출별 컨텍스트 변화, 컨텍스트 이벤트, 읽고 쓴 파일, 명령 프로그램, 가장 큰 항목, 도구 정의, 하위 에이전트를 볼 수 있습니다. 세션의 **ModelGo** 탭에 있는 **Context insight**에서도 같은 내용을 볼 수 있습니다.

종류별 비율은 내용의 크기로 추정한 값이고, 합계는 제공업체가 보고한 토큰 수입니다. 읽고 저장하는 내용은 [네트워크와 개인정보 보호](privacy.ko.md#insight가-읽고-저장하는-내용)를 참고하세요.

## 자체 점검

**Usage** 탭 맨 아래의 **Self-check and updates**를 펼칩니다. 처음 펼칠 때 자동으로 점검하고, **Run again**으로 다시 점검할 수 있습니다. DSH 버전, 네트워크, 키, 모델 목록, 프로토콜, 이미지 도구를 차례로 점검하고 다음에 할 일을 알려 줍니다. 모델을 호출하지 않으며 비용도 들지 않습니다.

같은 곳에 **Plugin updates**도 있습니다. 현재 버전, 업데이트 확인, 기본값이 꺼짐인 **Update automatically** 스위치입니다. **Copy diagnostics**로 issue에 붙여넣을 버전, 개수, 오류 코드를 복사할 수 있습니다. 키는 포함되지 않습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-self-check-en-dark.png">
  <img alt="Usage 탭 맨 아래에 펼쳐진 Self-check and updates. 모두 정상이며 DSH 버전, ModelGo 연결, API 키, 모델 목록, 모델 프로토콜, 이미지 도구 6개 항목을 모두 통과. 그 아래 Plugin updates에 현재 버전, Check now, 꺼져 있는 Update automatically 스위치" src="images/screenshot-self-check-en-light.png" width="100%">
</picture>

## 이미지 생성

1. **ModelGo → Images**에서 **Images in chat**을 켜고 모델명이나 공급사로 검색해 모델을 선택합니다.
2. 도구를 지원하는 대화에서 이미지를 설명하거나 예시를 고른 뒤 **New chat**에서 편집해 전송합니다. **History**에서 로컬 이미지를 확인하고 다운로드할 수 있습니다.

> [!WARNING]
> 💳 이미지마다 ModelGo 가격으로 계정에 요금이 부과됩니다. 도구가 켜져 있는 동안 모델은 매번 묻지 않고 도구를 호출합니다.

모델과 품질에 따라 이미지 한 장에 몇 초에서 몇 분이 걸립니다. 이미지는 DSH 디렉터리의 `plugin-data/dsh-modelgo-provider/images`에 보관되며 자동으로 삭제되지 않습니다.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/screenshot-image-en-dark.png">
  <img alt="창가에 있는 주황색 고양이 그림을 요청하는 대화. 생성된 이미지 아래에 파일 이름, 크기, Download 링크" src="images/screenshot-image-en-light.png" width="100%">
</picture>

## 새로 출시된 모델

ModelGo가 새 모델을 출시해도 플러그인은 페이지에 알림을 띄우지 않으며, 페이지 상단에는 배너만 있습니다. 새 모델은 다음과 같이 조용히 표시합니다.

- 사이드바의 ModelGo에 "N new"로 개수를 표시하고, 사이드바를 접으면 점으로 표시합니다(사이드바 행에 추가 내용을 표시할 수 있는 DSH에서만). **Models 탭을 열면** 확인한 것으로 보고, 이미지 모델을 포함한 이번 새 모델을 이 컴퓨터의 목록에 기록하며 개수는 사라집니다.
- Models 탭과 Images 탭에서는 새로 출시된 모델에 "New" 태그가 붙고, Models 탭의 **New** 필터는 태그가 붙은 채팅 모델을 보여 줍니다. 태그가 붙은 이미지 모델은 채팅 목록에 없으므로, 필터를 켜면 목록 위에 한 줄로 이름을 표시하고 **Images tab**을 붙입니다.

<img alt="나란히 놓인 스크린샷 두 장. 왼쪽: 새 모델이 있을 때 사이드바의 ModelGo에 12 new 표시. 페이지 상단에는 배너만 있고 알림은 없음. 오른쪽: Models 탭을 연 뒤에는 개수가 사라지고, New 필터가 New 태그가 붙은 채팅 모델을 보여 줌" src="images/screenshot-new-models-en.png" width="100%">

"새 모델"로 보는 기준: 키로 사용할 수 있고 웹사이트의 가격 카탈로그에 있는 모델만 해당합니다. "New" 태그는 카탈로그를 따르며, 카탈로그가 새 모델로 표시했거나(`is_new`) 이 컴퓨터의 목록에 아직 없는 모델에 붙습니다. 사이드바는 후자만 셉니다. 처음 실행할 때(새로 설치했거나 이 기능이 있는 버전으로 업데이트한 뒤 처음 시작할 때)는 아직 목록이 없습니다. 이때 모든 모델을 새 모델로 보지 않고 카탈로그의 `is_new` 표시를 따르며, 표시가 없는 모델은 `released_at`이 최근 30일 이내인지로 판단합니다. 나머지 모델은 바로 목록에 넣습니다. 모델 목록이나 가격 카탈로그를 읽을 수 없거나, 키로 사용할 수 있는 모델이 카탈로그에 하나도 없으면 아무것도 세지 않고 목록도 그대로 둡니다. 목록 파일이 손상되었거나 플러그인이 모르는 형식이면 그대로 두고, 세지도 덮어쓰지도 않습니다.

Models 탭 아래의 **New model notifications** 스위치 또는 `newModelNotice.enabled: false`로 사이드바의 개수 표시를 끌 수 있습니다. "New" 태그와 **New** 필터는 그대로 남습니다. 이 기능은 가격 카탈로그를 읽으므로 `pricing.enabled`가 꺼져 있을 때도 표시되지 않습니다. 새 모델이 모델 선택기에 자동으로 나타나는지는 여전히 Models 탭의 **Default visibility for new models**에서 정합니다(기본값은 자동 표시).
