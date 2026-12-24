[← 返回 README](../README.md) · **简体中文** · [English](development.en.md) · [日本語](development.ja.md) · [한국어](development.ko.md)

# 开发

```sh
npm test                 # 单元测试，不联网
npm run smoke:e2e        # 真实 dsh + 本地模拟网关：两种对话协议和生图工具
npm run smoke:live       # 用环境变量里的密钥对真实站点做只读检查
node scripts/mock-gateway.mjs   # 单独启动模拟网关，手动试密钥输入框
node scripts/official-prices.mjs   # 手动核对价格目录的折前价和厂商公开价，只读不写
```

`scripts/official-prices.mjs` 是发版前手动跑的核对工具，不在 CI 里，也没有定时任务。它从 models.dev 和 LiteLLM 读厂商公开价，和 ModelGo 价格目录对比后打印结果；加 `--write` 会更新 `data/official-prices.json`：`catalog_verified` 是核对一致、页面叫“官方价”的模型，`catalog_overstated` 是折前价高于所有厂商公开价、页面不显示折扣的模型。比目录高的补充价还没有逐个和厂商官网核实，`--write` 只把它们写进 `scripts/official-prices-pending.json`（插件不读、不进安装包），核实后再用 `--with-supplements` 写进发布的清单。连不上 IPv6 时先设 `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=500`。

`smoke:e2e` 需要 `PATH` 里有 `dsh`（或设置 `DSH_BIN`）。它把打包产物装进隔离的 `DSH_HOME`，不使用真实密钥。

## 验证过的 DSH 版本

CI 在 0.2.1-rc.2、0.2.2-rc.1、0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.2、0.4.0-alpha.1 上运行本插件；0.4.x 在 0.4.0-alpha.1 上验证过。

## 重新生成横幅

```sh
node scripts/render-banner.mjs           # 读取实时价格，重画中英两版的静图和动图
node scripts/banner-prices.mjs           # 列出可以用作例子的模型和价格
node scripts/banner-prices.mjs --check   # 横幅上的数字和价格目录对不上时报错
```

- 需要 Chrome 和 libwebp（`brew install webp`）。版面和文案在 `docs/images/banner-src/banner.html`。
- 横幅上的价格不手填：脚本从公开价格目录读取，只用 `data/official-prices.json` 里核对过官方价的模型。选哪几个模型由 `scripts/banner-prices-lib.mjs` 里的 `PICKS` 决定。
- `docs/images/sponsors/` 是旧版横幅，不要删：npm 上已发布版本的 README 还在引用。
