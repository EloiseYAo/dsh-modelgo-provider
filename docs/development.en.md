[← Back to the README](README.en.md) · [简体中文](development.zh.md) · **English** · [日本語](development.ja.md) · [한국어](development.ko.md)

# Development

```sh
npm test                 # unit tests, no network
npm run smoke:e2e        # real dsh + local mock gateway: both chat protocols and the image tool
npm run smoke:live       # read-only check against the real site, using the key from the environment
node scripts/mock-gateway.mjs   # the mock on its own, to try the key field by hand
node scripts/official-prices.mjs   # check the catalog's pre-promotion prices against vendors' published prices by hand; writes nothing
```

`scripts/official-prices.mjs` is a manual check to run before a release; it is not in CI and nothing runs it on a schedule. It reads vendors' published prices from models.dev and LiteLLM, compares them with the ModelGo price catalog and prints the result; `--write` updates `data/official-prices.json`: `catalog_verified` names the models checked and called "official price" on the page, `catalog_overstated` those whose pre-promotion price is above every vendor price found, which show no discount. Supplements above the catalog price are not yet confirmed one by one on the vendors' pages, so `--write` keeps them in `scripts/official-prices-pending.json` (never read by the plugin, not in the package); `--with-supplements` writes them into the shipped list once confirmed. If IPv6 hangs, set `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=500` first.

`smoke:e2e` needs `dsh` on `PATH` (or `DSH_BIN`). It installs the packed tarball into an isolated `DSH_HOME` and uses no real key.

## DSH versions checked

CI runs the plugin on 0.2.1-rc.2, 0.2.2-rc.1, 0.2.2-rc.5, 0.2.3-alpha.4, 0.3.0-rc.2 and 0.4.0-alpha.1. 0.4.x was checked on 0.4.0-alpha.1.

## Redrawing the banner

```sh
node scripts/render-banner.mjs           # read live prices, redraw the still and animated images in both languages
node scripts/banner-prices.mjs           # list the models that can be shown, with prices
node scripts/banner-prices.mjs --check   # fail when the banner no longer matches the price catalog
```

- Needs Chrome and libwebp (`brew install webp`). Layout and wording are in `docs/images/banner-src/banner.html`.
- Prices on the banner are never typed in: the script reads the public price catalog and uses only models whose official price is checked in `data/official-prices.json`. `PICKS` in `scripts/banner-prices-lib.mjs` says which models.
- Keep `docs/images/sponsors/`, the banner of earlier versions: the README of versions already on npm still shows it.
