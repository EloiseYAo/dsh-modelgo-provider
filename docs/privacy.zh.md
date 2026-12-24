[← 返回 README](../README.md) · **简体中文** · [English](privacy.en.md) · [日本語](privacy.ja.md) · [한국어](privacy.ko.md)

# 网络与隐私

- **连哪些地址。** 请求都发往 `sites.modelgo.baseURL`（默认 `https://api.modelgo.ai`），没有统计上报。另外三处：估算费用时读取站点的公开价格目录（默认 `https://modelgo-web-api.modelgo.ai/api/v1/catalog/models`，不带 Key，可用 `pricing.enabled: false` 关掉）。同一个地址会再读一次，多带 `coding_tool=claude-code&include_hidden=true` 两个参数，同样不带 Key：有些模型（如 `deepseek-v4.1-flash`、`deepseek-v4-flash`）能调用，但不在官网的公开列表里，这一次读到的价格只用来给它们估算费用，不会当成新模型提示，也不和官方价对比；这一次读取在后台进行，不耽误其余模型估算；读不到时沿用 24 小时内最近一次读到的价格，约一分钟后重试，超过 24 小时都没读到，这些模型显示“未定价”。和站点币种不同的价格不用。打开插件页或会话的 ModelGo 页签时，**最新动态**一行读取官网的公开活动列表 `https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements`（和官网顶部轮播是同一批活动文案，不带 Key，最多每 12 分钟读一次，结果存在本机；改了 `pricing.catalogURL` 或用的不是 modelgo.ai 时不读），文字只当纯文本显示，链接只打开 ModelGo 自己域名下的 https 地址。生图时如果站点返回的是图片链接，插件会从这个链接下载图片，下载时不带 Key。检查插件新版本交给 DSH 的插件管理器去问 npm 源；只有 DSH 0.2.1（没有版本列表接口）时，插件自己读一次 `https://registry.npmjs.org`（读不到再读 `https://registry.npmmirror.com`）上本插件的公开版本信息（每天一次；没读到、之前有的新版本不见了时一小时后再读，版本刚发布时满一小时复查一次），不带 Key 和任何个人信息；不是从 npm 装的不读。
  - `GET /v1/models`：读取模型列表，也用来在保存前验证 Key；
  - `GET /v1/models/{model}/endpoints`（模型 ID 带 `/` 时是 `GET /v1/models/endpoints?model=…`）：查询某个模型开放的协议；
  - `GET /v1/key`：读取这把 Key 的名字、限额、预算和账户余额，只在打开 ModelGo 页面时读，最多约每分钟一次（网关说稍后再试时也一样，换了密钥、地址或请求头时立即读；网关没有这个接口（404）时，一小时内不再问，除非这期间读过另一套密钥、地址或请求头，或重启了 DSH）；结果只放在内存里，不写入文件。浏览器里只记一个“上次有没有余额区”，用来预留位置，不含金额和密钥；
  - `POST /v1/messages`、`POST /v1/chat/completions` 或 `POST /v1/responses`：你的对话请求；
  - `POST /v1beta/models/{model}:generateContent`、`POST /v1/images/generations` 或 `POST /v1/modelgo/images`：生成图片，只在打开生图工具、并且模型调用它时才会发出。

  一键自检只用前两个。
- **会打开哪些链接。** 插件页上的**控制台**打开 ModelGo 控制台的总览页 `https://console.modelgo.ai/dashboard`；还没有密钥时的**获取密钥**（插件页顶部、开始使用页签、设置 → 模型里的密钥输入框旁）打开 API 密钥页 `https://console.modelgo.ai/api-keys`；“未定价”旁的**查看账单**，打开账单页 `https://console.modelgo.ai/billing`；余额旁和余额不足提示里的**去充值**打开当前网关对应的账单页：`api.modelgo.ai` 对应 `https://console.modelgo.ai/billing`，`api.modelgo.com` 对应 `https://console.modelgo.com/billing`，其他网关地址不显示**去充值**。这几个都在浏览器里打开，带界面语言（`lang=zh` 或 `lang=en`）和推广参数（`utm_source=dsh-market`、`utm_medium=sponsorship`，`utm_content` 标明是哪个位置的链接，如 `plugin_console`、`plugin_get_key`），不带 Key 和任何个人信息。页面一时问不到插件（例如设置页取不到站点信息）时，链接直接指向这几个页面，只带界面语言、不带推广参数。没有登录时，控制台会先让你登录，再回到这一页。**场景推荐**里的**查看ModelGo模型排行**打开官网的排行页：写代码打开编程排行 `https://modelgo.ai/zh/models/rankings/text/code-generation`，其余场景打开对话排行 `https://modelgo.ai/zh/models/rankings/text/chat`；英文界面打开的地址里没有 `zh/`。这两个链接不带任何参数。
- **请求里带什么。** Key（作为鉴权头）、DSH 自带的 `User-Agent`、标明本插件的 `X-ModelGo-Client` 头，以及你在 `sites.modelgo.headers` 里加的头。对话内容会发给 ModelGo，再由 ModelGo 转给上游模型服务。生图请求只带模型写的图片描述和尺寸等参数，不带对话内容。读公开价格目录和活动列表时不带 Key，`User-Agent` 末尾 DSH 附加的 profile 名称（`dsh-profile/…`）会去掉，你自己起的 profile 名不会随这两类请求发出。
- **`X-ModelGo-Client` 头。** 用来让 ModelGo 认出这次调用来自本插件。内容是插件版本、DSH 版本，以及是哪个 DSH 应用发出的（`desktop`、`web`、`headless` 等），例如 `dsh-modelgo-provider/0.13.0 (dsh/0.3.0-rc.4; desktop)`。读不到的部分直接省略；你自己起名的 profile 不会发出去。里面没有任何个人信息：不含 Key、账户、对话、文件路径或设备信息。只在发往 ModelGo 地址（`*.modelgo.ai`）的上述网关请求里带；价格目录、生图结果的下载链接，以及 `baseURL` 改到别处时都不带。
- **本机存了什么。** 都在 `~/.dsh` 下（设置了 `DSH_HOME` 时在它下面）：
  - `plugin-data/dsh-modelgo-provider/models-modelgo.json`，文件权限 `600`：模型列表和 Key 的单向摘要（用来判断缓存是否属于当前 Key），没有 Key 本身；
  - `plugin-data/dsh-modelgo-provider/prices-modelgo.json`，文件权限 `600`：官网价格目录的副本；
  - `plugin-data/dsh-modelgo-provider/seen-models-modelgo.json`，文件权限 `600`：已经看过的模型 ID（计数时打开过模型管理页签，或第一次运行时已经在的），用来判断下次哪些算新上线；
  - `plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl` 和它的归档 `usage-modelgo.*.jsonl`，文件权限 `600`：用量记录（时间、会话 ID、模型、token 数、估算费用及币种、可以对照时按官方价的金额、耗时和出错类别、各类输入的估算 token 数；不含对话、报错原文和密钥），超出 90 天或最新 5 万条之外的整份归档会删除，可在看板里清空；
  - `plugin-data/dsh-modelgo-provider/images/`：生图工具生成的图片，文件权限 `600`，由你自己删除；
  - `plugin-data/dsh-modelgo-provider/updates-<profile>.json`：插件更新记录，每个 profile 一份（认不出 profile 时是 `updates-_unknown.json`），内容是上次检查时间、可更新的版本、上次更新的结果和 DSH 给出的失败原因，没有个人信息。旁边会短暂出现 `updates-<profile>.<id>.receipt.json`：被 DSH 停下的那一份留下的某次更新的回答，读过就删；
  - profile 的 `cordis.patch.yml`：你在插件页做的选择（显示哪些模型、显示名称、生图工具、高峰计费提醒），没有 Key。
