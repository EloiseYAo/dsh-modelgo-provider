[← README로 돌아가기](README.ko.md) · [简体中文](development.zh.md) · [English](development.en.md) · [日本語](development.ja.md) · **한국어**

# 개발

```sh
npm test                 # 단위 테스트, 네트워크 불필요
npm run smoke:e2e        # 실제 dsh + 로컬 모의 게이트웨이: 두 가지 채팅 프로토콜과 이미지 도구
npm run smoke:live       # 환경 변수의 키로 실제 사이트를 읽기 전용 점검
node scripts/mock-gateway.mjs   # 모의 게이트웨이만 실행해 키 입력란을 직접 시험
node scripts/official-prices.mjs   # 카탈로그의 할인 전 가격을 공급사 공개 가격과 직접 대조, 쓰기 없음
```

`scripts/official-prices.mjs`는 배포 전에 직접 실행하는 점검 도구입니다. CI에 포함되지 않으며 정기 실행도 하지 않습니다. models.dev와 LiteLLM에서 공급사 공개 가격을 읽어 ModelGo 가격 카탈로그와 비교하고 결과를 출력합니다. `--write`를 붙이면 `data/official-prices.json`을 갱신합니다. `catalog_verified`는 확인을 마쳐 페이지에서 "official price"로 부르는 모델이고, `catalog_overstated`는 할인 전 가격이 찾은 모든 공급사 가격보다 높아 할인을 표시하지 않는 모델입니다. 카탈로그 가격보다 높은 보충 가격은 아직 공급사 페이지에서 하나씩 확인하지 않았으므로 `--write`는 이를 `scripts/official-prices-pending.json`에 둡니다(플러그인이 읽지 않고 패키지에도 없음). 확인한 뒤 `--with-supplements`로 배포 목록에 기록합니다. IPv6에서 멈추면 먼저 `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=500`을 설정하세요.

`smoke:e2e`를 실행하려면 `PATH`에 `dsh`가 있어야 합니다(또는 `DSH_BIN` 설정). 패키징한 tarball을 격리된 `DSH_HOME`에 설치하며 실제 키는 사용하지 않습니다.

## 확인한 DSH 버전

CI에서는 0.2.1-rc.2, 0.2.2-rc.1, 0.2.2-rc.5, 0.2.3-alpha.4, 0.3.0-rc.2, 0.4.0-alpha.1에서 플러그인을 실행합니다. 0.4.x는 0.4.0-alpha.1에서 확인했습니다.

## 배너 다시 만들기

```sh
node scripts/render-banner.mjs           # 최신 가격을 읽어 두 언어의 정지 이미지와 애니메이션을 다시 그림
node scripts/banner-prices.mjs           # 예시로 쓸 수 있는 모델과 가격 나열
node scripts/banner-prices.mjs --check   # 배너의 숫자가 가격 카탈로그와 다르면 오류
```

- Chrome과 libwebp(`brew install webp`)가 필요합니다. 레이아웃과 문구는 `docs/images/banner-src/banner.html`에 있습니다.
- 배너의 가격은 직접 입력하지 않습니다. 스크립트가 공개 가격 카탈로그를 읽고, `data/official-prices.json`에서 공식 가격을 확인한 모델만 사용합니다. 어떤 모델을 넣을지는 `scripts/banner-prices-lib.mjs`의 `PICKS`로 정합니다.
- `docs/images/sponsors/`는 이전 배너입니다. npm에 이미 배포된 버전의 README가 지금도 표시하므로 삭제하지 마세요.
