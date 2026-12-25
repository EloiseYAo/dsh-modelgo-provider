[← README로 돌아가기](README.ko.md) · [简体中文](privacy.zh.md) · [English](privacy.en.md) · [日本語](privacy.ja.md) · **한국어**

# 네트워크와 개인정보 보호

- **접속하는 주소.** 요청은 `sites.modelgo.baseURL`(기본값 `https://api.modelgo.ai`)로 보냅니다. 원격 분석(telemetry)은 없습니다. 이 밖에 세 곳이 더 있습니다. 비용 추정을 위해 사이트의 공개 가격 카탈로그(기본값 `https://modelgo-web-api.modelgo.ai/api/v1/catalog/models`, 키 없이. `pricing.enabled: false`로 끌 수 있음)를 읽습니다. 같은 주소를 `coding_tool=claude-code&include_hidden=true` 두 매개변수를 붙여 역시 키 없이 한 번 더 읽습니다. 일부 모델(`deepseek-v4.1-flash`, `deepseek-v4-flash` 등)은 호출할 수 있지만 웹사이트의 공개 목록에는 없기 때문이며, 여기서 얻은 가격은 해당 호출의 비용을 추정하는 데만 쓰고 새 모델로 알리거나 공식 가격과 비교하지 않습니다. 이 읽기는 백그라운드에서 진행되어 다른 모델의 추정을 지연시키지 않습니다. 실패하면 24시간 이내에 마지막으로 성공한 가격을 쓰고 약 1분 뒤 다시 시도하며, 24시간 동안 성공하지 못하면 이 모델들은 **Not priced**로 표시됩니다. 사이트와 통화가 다른 가격은 사용하지 않습니다. 플러그인 페이지나 세션의 ModelGo 탭이 열려 있는 동안 **Updates** 줄은 웹사이트의 공개 프로모션 목록 `https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements`를 읽습니다(웹사이트 상단 바와 같은 문구. 키 없이, 최소 12분 간격, 이 컴퓨터에 보관. `pricing.catalogURL`을 직접 지정했거나 modelgo.ai가 아닌 사이트에서는 읽지 않음). 문구는 일반 텍스트로 표시하고 ModelGo 자체 도메인의 https 링크만 엽니다. 이미지 도구가 이미지 대신 링크를 받으면 키를 보내지 않고 그 링크에서 파일을 내려받습니다. 플러그인의 새 버전 확인은 npm 레지스트리에 묻는 DSH 플러그인 관리자에 맡깁니다. 버전 목록 기능이 없는 DSH 0.2.1에서만 플러그인이 직접 `https://registry.npmjs.org`(실패하면 `https://registry.npmmirror.com`)에서 이 플러그인의 공개 버전 정보를 하루 한 번 읽습니다(읽기에 실패했거나 이전에 있던 버전이 사라졌으면 1시간 뒤, 방금 배포된 버전이 1시간을 넘기면 한 번 더). 키나 사용자에 관한 정보는 보내지 않으며, npm에서 설치하지 않은 경우에는 전혀 읽지 않습니다.
  - `GET /v1/models`: 모델 목록을 읽고, 저장하기 전에 키를 검증합니다.
  - `GET /v1/models/{model}/endpoints`(모델 ID에 `/`가 있으면 `GET /v1/models/endpoints?model=…`): 모델이 어떤 프로토콜로 제공되는지 묻습니다.
  - `GET /v1/key`: 이 키의 이름, 한도, 예산, 계정 잔액을 읽습니다. ModelGo 페이지가 열려 있는 동안에만 최대 약 1분에 한 번 읽습니다(게이트웨이가 나중에 다시 시도하라고 할 때도 같으며, 키, 주소, 헤더가 바뀌면 즉시. 이 API가 없어 404를 돌려주는 게이트웨이에는 그사이 다른 키, 주소, 헤더로 읽었거나 DSH를 다시 시작한 경우가 아니면 1시간 동안 다시 묻지 않음). 응답은 메모리에만 두고 파일에 쓰지 않습니다. 브라우저에는 자리를 미리 잡기 위해 지난번에 수치가 있었는지만 남기며, 금액이나 키는 없습니다.
  - `POST /v1/messages`, `POST /v1/chat/completions` 또는 `POST /v1/responses`: 대화를 전달합니다.
  - `POST /v1beta/models/{model}:generateContent`, `POST /v1/images/generations` 또는 `POST /v1/modelgo/images`: 이미지를 요청합니다. 이미지 도구가 켜져 있고 모델이 호출할 때만 보냅니다.

  자가 점검은 처음 두 가지만 사용합니다.
- **여는 링크.** 플러그인 페이지의 **Console**은 ModelGo 콘솔의 개요 페이지 `https://console.modelgo.ai/dashboard`를 엽니다. 키가 없을 때의 **Get a key**(플러그인 페이지 상단, Get started 탭, Settings → Models의 키 입력란 옆)는 API 키 페이지 `https://console.modelgo.ai/api-keys`를, Insight 탭의 **Try ModelGo**도 같은 API 키 페이지를, "Not priced" 옆의 **View bill**은 결제 페이지 `https://console.modelgo.ai/billing`을 엽니다. 잔액 옆과 잔액 부족 알림의 **Top up**은 게이트웨이에 맞는 결제 페이지를 엽니다. `api.modelgo.ai`는 `https://console.modelgo.ai/billing`, `api.modelgo.com`은 `https://console.modelgo.com/billing`이며, 그 밖의 게이트웨이 주소에서는 표시하지 않습니다. 이 링크들은 브라우저에서 열리며 페이지 언어(`lang=zh` 또는 `lang=en`)와 캠페인 태그(`utm_source=dsh-market`, `utm_medium=sponsorship`, 그리고 `plugin_console`이나 `plugin_get_key`처럼 링크 위치를 나타내는 `utm_content`)가 붙습니다. 사용자에 관한 정보나 키는 없습니다. 페이지가 플러그인에 물어볼 수 없을 때(예: Settings에서 사이트 정보를 얻지 못할 때)는 캠페인 태그 없이 언어만 붙여 해당 페이지로 바로 연결합니다. 로그인하지 않았으면 콘솔이 먼저 로그인을 요청한 뒤 그 페이지로 돌아갑니다. **Pick by use** 아래의 **View ModelGo model rankings**는 사이트의 순위 페이지를 엽니다. Coding은 코딩 순위 `https://modelgo.ai/models/rankings/text/code-generation`, 다른 용도는 채팅 순위 `https://modelgo.ai/models/rankings/text/chat`입니다. 중국어 화면에서 열면 주소의 `models/` 앞에 `zh/`가 붙습니다. 이 두 링크에는 매개변수가 없습니다.
- **요청에 담기는 내용.** 키(인증 헤더), DSH 자체의 `User-Agent`, 이 플러그인을 나타내는 `X-ModelGo-Client` 헤더, `sites.modelgo.headers`에 추가한 헤더입니다. 대화 내용은 ModelGo로 전송되고, ModelGo가 업스트림 모델 서비스로 전달합니다. 이미지 요청에는 대화가 아니라 모델이 쓴 이미지 설명과 크기 등의 설정만 담깁니다. 공개 가격 카탈로그와 프로모션 목록을 읽을 때는 키를 보내지 않고, DSH가 `User-Agent`에 덧붙이는 프로필 이름(`dsh-profile/…`)도 제거하므로 직접 지은 프로필 이름은 전송되지 않습니다.
- **`X-ModelGo-Client` 헤더.** 호출이 이 플러그인에서 왔음을 ModelGo가 알 수 있게 합니다. 플러그인 버전, DSH 버전, 보낸 DSH 앱(`desktop`, `web`, `headless` 등)을 담으며, 예를 들면 `dsh-modelgo-provider/0.13.0 (dsh/0.3.0-rc.4; desktop)`입니다. 읽을 수 없는 부분은 생략하고, 직접 이름을 지은 프로필은 보내지 않습니다. 키, 계정, 대화, 파일 경로, 기기 정보 등 사용자에 관한 정보는 전혀 없습니다. 위에 나열한 게이트웨이 호출 중 ModelGo 주소(`*.modelgo.ai`)로 가는 것에만 보냅니다. 가격 카탈로그, 이미지 다운로드 링크, 다른 곳을 가리키는 `baseURL`에는 보내지 않습니다.
- **디스크에 보관하는 내용.** `~/.dsh`(`DSH_HOME`을 설정했으면 그 위치) 아래에 있습니다.
  - `plugin-data/dsh-modelgo-provider/models-modelgo.json`, 모드 `600`: 모델 목록과, 캐시가 현재 키의 것인지 판단하는 데 쓰는 키의 단방향 다이제스트. 키 자체는 들어 있지 않습니다.
  - `plugin-data/dsh-modelgo-provider/prices-modelgo.json`, 모드 `600`: 웹사이트 가격 카탈로그의 사본.
  - `plugin-data/dsh-modelgo-provider/seen-models-modelgo.json`, 모드 `600`: 이미 확인한 모델의 ID(개수가 표시되는 동안 Models 탭을 열었거나 첫 실행 때 이미 있던 모델). 다음에 무엇이 새 모델인지 판단하는 데 씁니다.
  - `plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl`과 보관 파일 `usage-modelgo.*.jsonl`, 모드 `600`: 사용량 기록(시각, 세션 ID, 모델, 토큰 수, 예상 비용과 통화, 비교할 수 있으면 공식 가격 기준 비용, 소요 시간과 실패 분류, 입력 분류별 추정 토큰 수. 대화, 오류 원문, 키는 없음). 전체가 90일을 넘기거나 최신 50,000건에서 벗어난 보관 파일은 삭제하며, 대시보드에서 지울 수 있습니다.
  - `plugin-data/dsh-modelgo-provider/images/`: 이미지 도구로 만든 이미지. 각 파일의 모드는 `600`이며 직접 삭제할 때까지 보관합니다.
  - `plugin-data/dsh-modelgo-provider/updates-<profile>.json`: 프로필마다 하나씩 있는 업데이트 기록(프로필을 알 수 없으면 `updates-_unknown.json`). 마지막 확인 시각, 업데이트할 수 있는 버전, 지난 업데이트의 결과, 실패 시 DSH가 알려 준 이유를 담으며 사용자에 관한 정보는 없습니다. 그 옆에 잠시 `updates-<profile>.<id>.receipt.json`이 생길 수 있습니다. DSH가 중지한 이전 버전의 ModelGo가 남긴, 업데이트 한 건에 대한 DSH의 응답이며 읽고 나면 삭제합니다.
  - 프로필의 `cordis.patch.yml`: 플러그인 페이지에서 고른 내용(표시할 모델, 이름, 이미지 도구, 피크 요금 알림). 키는 들어가지 않습니다.

## Insight가 읽고 저장하는 내용

- **읽는 내용.** **Insight** 탭이나 세션의 **Context insight**를 연 뒤에만 DSH가 직접 보관하는 세션 로그(기본값 `~/.dsh/sessions/`)를 읽습니다. 다른 제공업체의 세션도 포함합니다. 로그는 변경하지 않습니다. 로그 하나를 한 번에 몇 초까지만 읽고 나머지는 나중에 이어서 읽습니다. DSH가 로그 위치를 알려 주지 않으면(0.2.1 등) 24 MB를 넘는 로그는 읽지 않고, 제외한 개수를 페이지에 표시합니다.
- **업로드하지 않습니다.** 읽기와 계산은 이 컴퓨터에서만 하며 로그, 집계 결과, 추정 금액을 어디로도 보내지 않습니다. DSH에 설정된 제공업체 주소는 호출이 ModelGo를 거쳤는지, 이 컴퓨터나 사설 네트워크에서 실행됐는지 판단하는 데 이 컴퓨터에서만 참고하고 저장하지 않습니다.
- **비교용 가격을 읽는 때.** 플러그인이 다른 기능 때문에 공개 가격 카탈로그를 읽을 때(모델 페이지를 열거나 ModelGo 호출 비용을 추정할 때 등) 비교용 가격도 함께 기록하며, 요청은 늘지 않습니다. **Insight** 탭이나 세션의 **Context insight**를 한 번 열면 그 뒤로는 DSH가 실행되는 동안 카탈로그를 주기적으로 다시 읽습니다(약 6시간마다, 키 없이). 한 번도 열지 않았다면 이 주기적인 요청은 없습니다. Insight를 끄면 두 기록 모두 멈춥니다.
- **저장하는 내용.** `plugin-data/dsh-modelgo-provider/` 아래에 파일 권한 `600`으로 저장합니다:
  - `insight/`: 세션마다 파일 하나. 세션 ID, 시각, 토큰 수, 횟수, 소요 시간, 제공업체·모델·도구·스킬·명령 프로그램의 이름, 추가 컨텍스트의 종류, 프로젝트 폴더와 세션 로그의 경로를 저장합니다. 대화 내용, 전체 명령, 도구 결과, 키는 저장하지 않습니다. 명령의 어느 단어가 프로그램 이름인지 확실하지 않으면 `other`로만 기록합니다;
  - `insight-state.json`: Insight를 연 적이 있다는 표시입니다. 임의의 번호만 들어 있으며, 지우면 번호가 바뀌어 읽고 있던 다른 DSH 창을 멈추게 합니다;
  - `insight-prices.json`: 공식 가격을 확인한 모델의 시기별 공식 가격과 ModelGo 가격. 90일 동안 보관하며 개인정보는 없습니다.
- **보여 주기만 하고 저장하지 않는 내용.** 세션을 열면 읽고 쓴 파일의 경로, 각 호출, 각 명령의 프로그램 이름을 보여 줍니다. 그때 로그에서 읽은 것이며 화면을 떠나면 남지 않습니다.
- **지우는 방법.** **Insight** 탭 맨 아래의 **Clear Insight figures**가 `insight/`를 삭제합니다. 세션 로그와 비교용 가격은 그대로 두며, 다음에 열면 다시 집계합니다. **Turn Insight off**(또는 DSH 실행 중에 설정의 `insight.enabled`를 `false`로 변경)는 읽기를 바로 멈추고 `insight/`, `insight-state.json`, `insight-prices.json`을 삭제합니다.
- **여러 프로필.** 같은 DSH 폴더의 프로필은 이 파일들을 함께 씁니다. 한 프로필에서 끄면 다른 프로필의 집계와 비교용 가격도 함께 삭제됩니다. 다른 프로필은 다음에 Insight를 열 때 다시 집계하고, 비교용 가격은 그때부터 새로 기록합니다. 시작할 때 이미 꺼져 있는 프로필은 읽거나 기록하지 않을 뿐, 파일을 삭제하지 않습니다.
