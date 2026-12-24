<div align="center">

**简体中文** | [English](docs/README.en.md) | [日本語](docs/README.ja.md) | [한국어](docs/README.ko.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/hero-zh-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/hero-zh-light.svg">
  <img alt="ModelGo × DeepSeek Harness：在 DSH 的模型选择器里，直接用 ModelGo 的模型。安装插件 → 粘贴 Key → 选模型。" src="docs/images/hero-zh-light.svg" width="100%">
</picture>

**[安装](#-安装) · [设置 Key](#-设置-key) · [功能](#-功能) · [常见问题](#-常见问题)**

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](LICENSE)

当前版本 **0.13.0** · 适配 **DSH 0.2.1 – 0.4.x** · 本版：**没选过思考档位时，模型按厂商的默认方式运行**，菜单显示 Default。以前没选也会被当成 Off，所以很多默认会思考的模型（例如 Claude Opus 5、Claude Sonnet 5、GPT-5.5、GPT-6 Sol，以及多数 Qwen、GLM、DeepSeek 模型）其实没有思考；现在它们会开始思考，回答通常更好，但等待时间和费用会增加。升级后请看一眼模型菜单的**推理等级**：显示 Default 而你不想让它思考的，选一次 Off（旧界面默认就显示 Off，当时再点一次并不会保存）；仍显示 Off 而你想让它思考的，改选 Default（例如用 `/model` 命令选过模型的，DSH 当时把 Off 一起存下了）。DSH 自己发起的请求（压缩上下文、自动审查、生成标题等）不受影响

**0.12.1 的变化**：`deepseek-flash` 现在可以选思考强度：在模型菜单的**推理等级**里选 Low、High 或 Max，也可以选 Off 关闭思考；不选时和以前一样，按 DeepSeek 的默认方式思考；更新后直接生效，不用重新保存密钥

**0.12.0 的变化**：ModelGo 页面的推广条下面新增余额区，写着密钥的名字、账户余额、这把密钥还能花多少，以及它的限额和预算（都是大约数）；余额不足或有欠费时写明，并给出**去充值**；团队的密钥看不到账户余额，也看不到预算金额，只显示这把密钥还能花多少、它自己的限额，以及团队共用的预算是否已用完（读不到时写“未知”）；对话里的调用因余额不足被 ModelGo 拒绝时，那一轮下面写明原因，给出**去充值**和**重试**（在对话里发一条“继续”）；因密钥限额或预算用完被拒绝时只有**重试**；这条提示只在最近失败的那一轮下面显示，之后又有新的一轮，或重启 DSH 后，就不再显示；生图因余额不足失败时只有**去充值**；**重试**要 DSH 0.2.2-rc.2 或更高版本；**去充值**跟着网关地址走，`api.modelgo.com` 打开国内站控制台，`api.modelgo.ai` 和 `api.modelgo.com` 以外的地址不显示；余额区需要 ModelGo 网关支持，读不到时整块不显示，只有网关说稍后再试、之前又读到过时，保留上次的数字并变灰

**0.11.0 的变化**：**模型**页签的**按场景选**改成按定位推荐，每个场景最多三张卡，标着**效果最好**、**均衡**或**省钱**；卡片上写排行得分和花费：写代码、长文档、看图是排行里单个任务的花费，日常问答和低成本跑量是折算单价（每百万 token，3 份输入、1 份输出），均衡和省钱两张卡另写比最高分那款低多少；写代码里“效果最好”的是 claude-fable-5.2，日常问答把“均衡”放在最前；“推荐”标记、“推荐”筛选和**只留推荐**跟着换成新名单；GLM 模型换成 Z.ai 的标志，`jev-*` 模型（你的列表里有时）单独归到 TypeSafe 一组；手动点**更新**并确认后，页面右下角有浮层，写着进行到哪一步、已用多久，结束时写明结果；发布不满一小时的新版本先不显示更新提示和按钮，**自检**页签会写明有刚发布的版本；自动更新（默认关闭）只装发布满 24 小时的版本，同一版本反复装不上时，重试前的等待从 24 小时起逐次加倍，最长 8 天；更新方面的这几项从 0.11.0 起生效，更新到 0.11.0 的这一次还不适用；可以装在 DSH 0.4.x 上，在 0.4.0-alpha.1 上验证过

</div>

<div>
<a href="https://modelgo.ai/?utm_source=dsh-market&amp;utm_medium=sponsorship&amp;utm_content=market_first_plugin&amp;campaign_id=dsh-market&amp;ad_group_id=market_first_plugin"><picture>
<source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/banner/modelgo-zh.webp" />
<img src="docs/images/banner/modelgo-zh-motion.webp" width="100%" alt="ModelGo：最高省 70%（相对厂商官方价）· 一个 Key 用 100+ 模型 · 兼容 OpenAI · Anthropic · Gemini 等协议 · SLA 99.5% · 立即开始 modelgo.ai" />
</picture></a>
</div>

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（dsh）的 [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 模型提供商插件：把 ModelGo 的模型接入 DSH 的模型选择器。装好、填 Key，就能在对话里选用。ModelGo 兼容 OpenAI、Anthropic、Google Gemini 等多种协议，见[支持的协议](#modelgo-支持的协议)。

> [!NOTE]
> 🌐 插件界面目前提供中文和英文。

## 📦 安装

桌面版：**插件 → 添加插件**，输入 `@model-go/dsh-modelgo-provider`。

命令行：

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.13.0
```

其他 profile 把 `web` 换成 `tui` 或 `headless`。

> [!IMPORTANT]
> 📌 请按包名安装，不要填 GitHub 地址：DSH 只对从 npm 安装的插件提供更新。

需要 DSH 0.2.1-rc.1 或更高、低于 0.5.0 的版本，不含 0.5.0 及其预发布版。0.4.x 在 0.4.0-alpha.1 上验证过。CI 在 0.2.1-rc.2、0.2.2-rc.1、0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.2、0.4.0-alpha.1 上运行本插件。DSH 0.2.3 起要求 Node.js 24.22.3 以上（24.x）或 26.13.1 以上，桌面版自带运行时，不受影响。

## 🔑 设置 Key

安装后只需要这一步：

1. 点左侧栏的 **ModelGo**（也可以从**插件 → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)** 进入，是同一个页面）。还没有密钥时，页面打开在**开始使用**页签。
2. 粘贴 API 密钥，点**验证并保存**。密钥以 `mgk_` 开头，在 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 的控制台创建。
3. 回到对话框，点输入框右下角的模型名称，选择 ModelGo 这一组里的模型。不需要重启。

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-key-zh-dark.png">
  <img alt="左侧栏 ModelGo 页面的「开始使用」页签：顶部写着“一个密钥，用上各家模型”，正在用的密钥未设置；下面一行横幅：一个 Key 用 100+ 模型、兼容 OpenAI · Anthropic · Gemini 等协议、SLA 99.5%、最高省 70%（相对厂商官方价）；页签依次是开始使用、用量、模型、生图、自检；「粘贴密钥，开始使用」的三步说明、API 密钥输入框和「验证并保存」按钮" src="docs/images/screenshot-key-zh-light.png" width="100%">
</picture>
<br><sub>② 在这里粘贴 Key，点「验证并保存」（图为粘贴 Key 之前的界面）</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-picker-zh-dark.png">
  <img alt="DSH 的模型选择器已打开，ModelGo 分组下列出可用的模型" src="docs/images/screenshot-picker-zh-light.png" width="100%">
</picture>
<br><sub>③ 在模型选择器里选 ModelGo 的模型（列表以你的 Key 为准）</sub>
</td>
</tr>
</table>

同一个输入框也在**设置 → 模型**的 [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 一行里。

密钥在保存前会先向站点验证，填错了会当场提示。它保存在 DSH 凭据库里，不会写进配置文件，也不会再次显示。

无界面或脚本场景，可以改为在启动 DSH 的环境里设置：

```sh
export MODELGO_API_KEY=mgk_...
```

## ✨ 功能

| 你想做什么 | 插件怎么做 |
|---|---|
| 🤖 **在 DSH 里用 ModelGo 的模型** | 在模型选择器里加一组 ModelGo，列出你的密钥能用的对话模型。 |
| 🔌 **知道正在用哪个 Key、连没连上** | 左侧栏 **ModelGo** 页面的顶部常驻显示正在用的密钥（只露开头和末尾几位，如 `mgk_ab…a3f9`）、连接状态，以及**更换密钥**和**控制台**。切到哪个页签都在。 |
| 💰 **知道还剩多少钱** | 顶部下面、推广条之后显示密钥的名字、账户余额、这把密钥还能花多少，以及它的限额和预算。团队的密钥看不到账户余额和预算金额，只显示这把密钥还能花多少、它自己的限额，以及团队共用的预算是否已用完。调用因余额不足失败时，对话里会出现**去充值**和**重试**（**重试**要 DSH 0.2.2-rc.2 或更高版本）。需要 ModelGo 网关支持；读不到时这部分不显示，只有网关说稍后再试时会保留上次的数字并变灰。 |
| 📋 **让选择器只显示常用模型** | 在**插件 → ModelGo** 的**模型**页签里，模型按厂商分组，可以逐个或整组打开、关闭，可以搜索、按推荐 / 可看图 / 有折扣 / 已隐藏筛选、按折扣排序，也可以改显示名称或一键只留推荐。每次改动立即生效并保存，**恢复默认**也一样。站点新上的模型可以自动显示，也可以等你打开。 |
| 🎯 **不知道该选哪个模型** | **模型**页签的**按场景选**给写代码、日常问答、长文档、低成本跑量、看图 / 拍照各列最多三个模型，分别标着**效果最好**（合格模型里官网对应排行得分最高，不看价格）、**均衡**（得分不低于最高分的八成、花费至少低三分之一里得分最高的，且得分高于省钱那个）和**省钱**（得分不低于最高分的七成、花费至少低三分之一里每美元得分最高的），写明得分、花费和价格，**均衡**和**省钱**还写比最高分那款低多少，可以直接**用它开会话**（DSH 支持时）。每个模型只按得分最高的一档推理档位来比，开会话时不会替你设档位。另一款合格模型的花费（或折算单价）不更高、得分不更低，且至少有一项更好时，这一款先去掉，再优先选不同厂商；某一档没有合格的就空着。写代码看官网编程排行，其余看对话排行；花费是排行里单个任务的花费，日常问答和低成本跑量改用折算单价（3 份输入、1 份输出）。日常问答只比官网排行实测 30 秒内答完的成绩；官网没有长文档和看图的排行，这两项先按上下文和价格规则、或图片支持和官方说明筛过，再比对话排行得分，每个场景下面都写着依据。名单随插件发布，注明核对日期；下架、你的密钥用不了、没有价格或涨价超过 25% 的不显示，名单超过 90 天没核对就整块不显示。“推荐”标记和**只留推荐**用的也是这份名单。 |
| 🩺 **弄清模型为什么用不了** | 在**自检**页签点**开始自检**，依次检查 DSH 版本、网络、密钥、模型列表、协议和生图工具，并告诉你下一步怎么做。自检不调用模型，不产生费用。 |
| 🎨 **在对话里生成图片** | 在**生图**页签打开生图、选好生图模型，直接在对话里说要画什么。图片显示在回复下方，并保存在本机。默认关闭，**每张图都会扣费**。 |
| 🧮 **知道每次调用大概花多少钱** | ModelGo 回答的每一轮下方显示本轮和会话累计的估算费用，点**明细**看每次调用的用量和费用。左侧栏 **ModelGo** 页面的**用量**页签按天、模型、厂商、项目和会话汇总用量与估算费用；每个会话顶部的 **ModelGo** 页签只看这个会话：花了多少、每轮多少、用了哪些模型。**模型**页签每个模型一行写明单价、相对划线价（核对过的官方价，或目录的标价）的折扣、分档与高峰时段，没有价格的模型标“无价格”，每个模型可以一键**用它开会话**。金额按 ModelGo 官网价格估算，不是实际账单；实际以 ModelGo 账单为准。 |
| 📨 **反馈问题** | 点**复制诊断信息**，得到版本、数量和错误代码，可以直接贴进 issue，其中不含密钥。 |

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-models-zh-dark.png">
  <img alt="ModelGo 页面：顶部一排厂商标志，显示打码的密钥 mgk_de…w9Rb、连接正常、选择器里显示 77 / 77 个模型、生图已开启；模型页签顶部一行写明价格来源、币种、有价格的模型数和读取时间，旁边是「重新读取价格」；下面是搜索框，全部、推荐、可看图、有折扣、已隐藏筛选和「按折扣排序」；Claude 一组展开，每行是模型名、可看图、划线的官方价和 ModelGo 价、折扣标识、上下文长度、「用它开会话」和开关" src="docs/images/screenshot-models-zh-light.png" width="100%">
</picture>
<br><sub>按厂商分组，选择要显示的模型，也可以改名</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-self-check-zh-dark.png">
  <img alt="自检页签：一切正常，DSH 版本、连接 ModelGo、API 密钥、模型列表、模型协议、生图工具六项都通过，生图工具已开启" src="docs/images/screenshot-self-check-zh-light.png" width="100%">
</picture>
<br><sub>一键自检：每一步都有结果</sub>
</td>
</tr>
<tr>
<td colspan="2" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-image-zh-dark.png">
  <img alt="对话里要求画一只趴在窗台上的橘猫，下方是生成的图片，以及文件名、尺寸和「下载」链接" src="docs/images/screenshot-image-zh-light.png" width="100%">
</picture>
<br><sub>在对话里生图（图片由 doubao-seedream-5.0-flash 生成）</sub>
</td>
</tr>
</table>

### 生成图片

1. 打开**插件 → ModelGo** 的**生图**页签，打开**在对话里生成图片**，选好**生图模型**。页面顶部的生图开关也可以打开它。
2. 在任意对话里说出想要的图片。从下一条消息开始生效。

> [!WARNING]
> 💳 每生成一张图，都按 ModelGo 的价格从你的账户扣费。工具打开后，模型会直接调用，不会每次先问你。

生成一张图需要几秒到几分钟，取决于模型和质量。图片保存在 DSH 目录的 `plugin-data/dsh-modelgo-provider/images` 里，不会自动删除。

### 估算费用

> [!NOTE]
> 💡 金额按 ModelGo 官网价格估算，不是实际账单；实际以 ModelGo 账单为准。

<img alt="claude-opus-5.5 回答的两轮对话。每轮下方显示 ModelGo 估算：本轮 $0.0494，会话累计先是 $0.0494、再是 $0.0988；第二轮展开了明细：输入 6,200、缓存读 18,400、输出 1,350、$0.0494，下面注明金额按 ModelGo 官网价格估算，不是实际账单" src="docs/images/screenshot-cost-turn-zh.png" width="100%">

<img alt="模型页签选中「有折扣」并按折扣排序：kimi-k3.1-pro「3.8 折 省 62%」排在最前，其后是 glm-5.3 等；每行列出划线价（官方价或标价）和 ModelGo 价；deepseek-flash 下面一行小字写明工作日 09:00–12:00、14:00–18:00 高峰 ×2（北京时间）" src="docs/images/screenshot-model-prices-zh.png" width="100%">

DSH 自带的用量统计只记 token 数，不算钱（DSH 的 `TokenUsage` 没有费用字段），所以费用由插件自己算：

- **价格**从站点的公开模型目录读取，不带 Key，缓存 6 小时并保存在本地；读不到时沿用上次的价格，从没读到过的模型不显示估算，不影响对话。
- **算法**是接口返回的用量 × ModelGo 官网价格（每百万 token），输入、缓存读、缓存写、输出分别计价。按上下文长度分档的模型，整次调用按提示词（输入 + 缓存读 + 缓存写）所在的档计价；有高峰时段的模型，按调用开始的时刻、以目录给出的时区判断，高峰价是基础价（输入、输出、缓存读、缓存写）× 目录给出的倍率。目录标明星期时按它；没有标明时，**高峰时段只在周一到周五生效**，法定节假日不单独处理。
- **不估算**按次计费的模型和图片、视频、语音等不按 token 计费的模型，包括生图工具。
- 估算显示在对话里每轮的下方、会话顶部的 **ModelGo** 页签、左侧栏 **ModelGo** 页面的**用量**页签，以及**模型**页签（每个模型一行，写明输入 / 输出单价和折扣）。
- **折扣**：模型页签里每个模型旁的折扣标识 = ModelGo 实际价 ÷ 划线的对照价，按输入和输出里省得少的一边算，按平时价算。取整方式：先把这个比值读到 0.1%（四舍五入，目录价格只有四位小数），再向上取到 0.1 折，例如 0.26661 读作 26.7%，显示 2.7 折。第一步四舍五入最多让比值偏 0.05 个百分点；第二步向上取，只会把折扣显示得更小。对照价是 ModelGo 价格目录里划掉的折前价，分两种叫法，鼠标停在划线价上会写明：
  - **官方价**：发版前用 `scripts/official-prices.mjs` 和厂商公开价（models.dev、LiteLLM）核对过、一致的。厂商自己的美元价要和目录一模一样（到目录的四位小数）；models.dev 从人民币折算的价格（GLM、Kimi、MiniMax、阶跃星辰、通义千问，对照的是厂商中国区官方价）要在 2% 以内，并且输入、输出、缓存读按同一个汇率对得上。数据文件按模型存下**厂商来源的价格**和币种（不是目录的数），输入、输出分开存，厂商列出缓存读价且也对得上时才存缓存读价。页面上的划线价、折扣（模型页签和选择器）和“比官方价省”都用这组核对过的数，所以划线价可能和官网目录差一点（2% 以内）；价格说明里写明“官方价核对于 &lt;日期&gt;”。目录现在的划线价只用来判断它还是不是核对过的那个价（币种相同、各项相差不超过 2%）；目录改了价或换了币种，就退回“标价”。数据文件里某个字段类型不对（例如币种不是文字、价格是字符串、`catalog_overstated` 里有不是模型名的东西），整个文件按损坏处理，不显示任何折扣和节省。
  - **标价**：还没有和厂商公开价核对过的折前价，或者核对之后又变了的，图片模型也是这样。折扣照常显示，只是不叫官方价。
  - 服务档位不确定的模型（目录首价是几档里最便宜的一档，例如 Gemini 4 的 flex）不显示折扣。

  折前价经人工核对高于厂商官方价的模型（数据文件里的 `catalog_overstated`，目前只有 qwen4-max）不显示折扣，“比官方价省”也不计入它的调用；没有折前价、或不比它便宜的模型也不显示折扣，不做推测。有高峰时段的模型在这一行下面用一行小字写明高峰时段和倍率（例如“工作日 09:00–12:00、14:00–18:00 高峰 ×2”）；正在高峰时另外写出此刻的价格，折扣和划线价照常显示。服务档位不确定的模型（目录的 `price_tiers` 里任何一项计费有多个不同价格）不显示折扣。用量页的**比官方价省**在每次调用当时判定，并把“按官方价是多少钱”和币种一起记进这次调用：模型当时有官方价且币种一致、存下了估价、按从 0 开始的那一档（基础价）计费、服务档位确定，用到的每一项（输入、输出、缓存读、缓存写）ModelGo 侧有明确价格（没写不等于 0，免费模型除外）、官方侧有核对过的价格。高峰时段照常对照（官方价是基础价，可能多花）。汇总、按会话和会话页签只用这些记下的数，之后目录怎么变都不改已记下的调用；0.10.0 之前的版本记下的调用保留费用，不参加对照，写“暂无可用对照，未计入”。比官方价贵时写“比官方价多花”，多花的和省下的按同一精度（10⁻⁸）相加后相互抵消，正好抵平时写“省 $0”。用量页和会话页签的金额用调用时的币种，不同币种的调用不相加。可以用「有折扣」只看有折扣的模型，用「按折扣排序」把折扣最大的排在前面。生图页签里，目录给出折前价的图片模型同样显示划线价和折扣，按张计价的按每张的价格比（图片模型不参与估算）。还没保存密钥、或读不到模型列表时，模型页签照样按价格目录列出各模型的价格和折扣，只能看不能操作。点**重新读取价格**会重新读取价格目录，不用缓存；读取失败时继续按上次读到的价格显示，并提示读取失败。
- 在模型页签点**用它开会话**，会新开一个会话并切到这个模型。DSH 会把它记成默认模型，**之后的新会话也会用它**，可以在模型选择器里换回。

#### 用量看板

点左侧栏的 **ModelGo**，已经填好密钥时默认打开**用量**页签，是本机经 ModelGo 发出的全部调用的汇总。还没有记录时，看板照样显示、数字都是 0，顶部有一行说明和**新建会话**按钮。有记录后是这样：

<img alt="ModelGo 页面的用量页签（近 7 天）：顶部是估算费用、Token、会话、缓存命中、缓存省下和比官方价省；下面是按天的用量柱状图、近 13 周的活跃度方格，以及耗时区块" src="docs/images/screenshot-usage-zh.png" width="100%">

- **范围**：今天、近 7 天、近 30 天、全部，或**自选**起止日期（两头都算；只选一天时按小时显示）。只能选近 90 天，因为更早的记录已经删除，日期下方会写明。所有区块都按所选范围算。
- **总览**：估算费用、Token（输入 / 输出 / 缓存读 / 缓存写）、会话数和调用次数、缓存命中率，以及缓存省下的钱（缓存读按缓存价而不是输入价计费的差额）。
- **输入都花在哪**：每次调用都会把整段上下文重新发一遍，输入往往是花钱的大头。这张卡把所选时段的输入分成几类，列出每类 ≈ 多少 token、占比和 ≈ 对应的输入费用，从大到小排，上面写合计；合计是这些调用实际的输入 token 和调用当时记下的输入费用直接相加，各项从合计按比例分出，加起来等于显示的合计。下面写这些调用的输入有多少读自缓存（省下多少看上面的缓存格子）。占比最大的一类是你能改的时，给一句省钱提示（例如工具结果占得最多时，让模型只读需要的部分、一段任务做完就压缩或开新会话；工具定义占得最多时，关掉用不到的工具或 MCP）。系统提示词、用户消息这类改不了或不该改的，不给提示；最大的两类并列时也不给。
  - **分类**：系统提示词；工具定义（已启用工具和 MCP 的名称、说明、参数格式）；用户消息（你发的消息、重试、对提问的回答，含图片）；加载的技能（你调用的技能、模型用 `skill` 工具加载的技能正文；`skill` 调用失败时算工具结果）；其他注入内容（工作区说明如 AGENTS.md、DSH 每个会话都会加的技能目录、工作目录、时间、待办和计划提醒、上下文压缩摘要等，插件不认识的来源也归这里）；工具结果；历史里的模型思考；历史回复和工具调用参数；未归属（插件认不出的消息或内容块）。归类看消息的角色、DSH 标的来源（`source.kind`）和内容块类型。
  - **口径**：带 ≈ 的都是估算。插件在每次调用结束后按内容长度估出各类的比例（ASCII 约 4 个字符一个 token，中文等其他字符约一个字一个 token，图片按尺寸估），再用这次调用实际的输入 token（输入 + 缓存读 + 缓存写）按比例摊开；费用是每次调用当时记下的输入部分估算费用，按同样比例分摊，不按现在的价格重算，也只加和页面币种相同的调用。只有一部分调用有金额时，卡片开头写明（例如“3 次调用有构成，其中 1 次有 USD 输入费用”），金额是已知小计；没有缓存写入价的模型按输入价估，没有缓存读取价的模型读过缓存时不记金额。计数有上限，远高于正常请求（5 万条消息、20 万个内容块、1600 万字符、工具定义 64 层、20 万个值）；超过上限或读不全的请求，这次调用就不带构成。附件只按文件名那一行计，不读内容。所以各类加起来等于实际输入，但各类之间的划分是估的，不是账单。缓存命中只有总数，分不到各类。
  - 插件开始记录输入构成之前的调用、没有输入的调用都不参加；卡片会写明其中几次调用有构成数据、从哪天起。会话顶部的 ModelGo 页签显示本会话的同一张卡。

  <img alt="输入都花在哪：合计 ≈8.62M token、≈$5.55；工具结果 ≈5.17M token、≈$3.35、占 60% 排在最前，其后是工具定义 10.5%、历史里的模型思考 9.8%、其他注入内容 6.8%、历史回复和工具调用 5.9%、系统提示词 5.6%、加载的技能 1.1%、用户消息 0.3%；下面一句省钱提示（让模型只读需要的部分，一段任务做完就压缩或开新会话），缓存命中比例，写明 74 次调用有构成数据、其余 36 次没有构成数据未计入，以及估算口径" src="docs/images/screenshot-usage-inputs-zh.png" width="100%">
- **范围用量**柱状图（可切换 Token / 估算费用）和近 13 周的**活跃度**方格。
- **按厂商**、**按模型**：调用次数、Token 和费用占比。
- **分档与高峰价**：按长上下文档或在高峰时段计价的调用，以及比基础价多出多少。
- **按项目**、**按会话**：会话显示 DSH 里的标题，项目取会话所在的文件夹；没有标题或已删除的会话显示为“未命名会话”和时间。
- **耗时**：首字延迟的平均值、P50 和 P95，平均总耗时，输出速度（首字之后每秒输出的 token），失败率（自己中断的不算失败）；**回应时间花在哪**：正常结束的调用的总耗时里，等首字、模型思考、写正文、写工具参数和其余各占多少（按流式输出的分片类型分，每两个分片之间的时间记到后一个分片的类型上）；模型回报了思考 token 时也写出来，和这段时间拆分是同一批调用。再按模型并排列出首字延迟和输出速度，最快的在前。耗时是本机到 ModelGo 的端到端时间，包含网络。工具执行在 DSH 里进行，插件看不到，不在这些数字里。0.7.0 之前的记录没有耗时，不计入；记录回应时间构成之前的调用不参加构成的占比。
- **最近调用**：时间、模型、各类 token、首字延迟 / 总耗时（以及“出错”或“中断”）、估算费用，以及命中的分档或高峰时段。
- 每个模型的单价和规则在旁边的**模型**页签。

<img alt="ModelGo 用量看板的自选范围：选中“自选”，有开始日期和结束日期两个输入框，下方说明只能选近 90 天、更早的记录已经删除；汇总和柱状图按所选日期计算" src="docs/images/screenshot-usage-range-zh.png" width="100%">

<img alt="耗时区块：首字延迟（平均、P50、P95）、平均总耗时、输出速度和失败率；下面按模型比较首字 P50、平均首字、输出速度、失败率和调用次数，最快的在前；右上角说明耗时是端到端时间、包含网络" src="docs/images/screenshot-usage-timing-zh.png" width="100%">

#### 会话顶部的 ModelGo 页签

每个会话顶部、“对话”旁边有一个 **ModelGo** 页签，只看这个会话：估算费用、Token、调用次数、缓存命中、首字延迟和总耗时，这个会话的输入都花在哪（和用量页同一张卡，按本会话全部留存记录），每一轮的费用（按 DSH 已加载的轮次，不用先打开“对话”页签），以及用到的模型。会话里有调用的模型核对过官方价时，第一格是**比官方价省**，按本会话全部留存记录算，每一轮也写省了多少（比官方价贵时写“比官方价多花”）；用量页签“按会话”里的金额按所选时段算，所选时段包含这个会话的全部记录时两处一样。没有可用对照的调用不计入并写明，一次都对不上时写**暂无对照**，不写 $0。顶上一行是官网当前的活动（和插件页“活动 / 新上线”同源，只显示第一条，不轮播）。右上角的**设置**打开左侧栏的 ModelGo 页面。只在费用估算打开时出现。

<img alt="会话顶部「对话」「轨迹」旁边的 ModelGo 页签：本会话估算花费、Token、调用、缓存命中和平均首字；下面是每轮花费和用到的模型" src="docs/images/screenshot-session-zh.png" width="100%">

🔒 记录只保存在本机的 `plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl`（文件权限 `600`），每次调用一行，只有时间、会话 ID、模型、各类 token 数、估算费用（从 0.10.0 起连同币种，可以和官方价对照的调用还有按官方价是多少钱），以及 0.7.0 起的耗时：到首个输出的毫秒数、到结束的毫秒数、是否出错或中断，出错只记类别（如 `RATE_LIMIT`）；后来又加了思考、正文、工具参数三段各多少毫秒，接口回报时的思考 token 数，以及各类输入内容的估算 token 数（只是几个整数）和这次调用估算费用里的输入部分。**不记对话内容、不记报错原文，也不记密钥**：输入构成是在内存里量完长度就丢掉内容，只保存各类内容的估算 token 数，也不会上传。估算出错时这次调用照常进行，只是这一行没有构成。出错的调用即使没有返回 token 数也会记一条，失败率才算得准。看板显示最近 90 天、最多 5 万条。文件不改写：当前文件满一周或 1 万条时整体改名为归档（`usage-modelgo.<时间>-<进程>-<随机>.jsonl`），某个归档里的记录全部超出 90 天或不在最新 5 万条之内时，整份删除。几个 DSH 窗口或命令行同时运行时各自往文件末尾追加，不加锁，也不会互相覆盖。看板底部的**清空记录**会删除当前文件和全部归档；有文件删不掉（例如目录只读）时会说没能清空，不会假装已清空。某次调用写不进文件（磁盘满、没有权限）时，看板会写明有几次还没写入，能写入后补上。`pricing.enabled` 关闭时不记录：左侧栏的 ModelGo 页面照常显示（密钥、模型、生图、自检都在），用量页签会说明估算已关闭，会话顶部的 ModelGo 页签不出现；不支持插件侧栏入口的 DSH 版本上不会出现。

#### 高峰省钱提示

对话正在用的 ModelGo 模型处在高峰时段时，输入框上方会出现一行提示：现在价格是平时的几倍、几点结束。同时从你在模型选择器里显示的模型中，列出最多两个此刻输入和输出单价都更低的模型，写明各低多少，每个带一个**切换**按钮。不同模型的能力可能不同。**点“切换”后，之后的新会话也会用这个模型**，和在 DSH 模型选择器里选的效果一样；可以在模型选择器里换回。没有更便宜的模型时，只提示时段和结束时间。

<img alt="输入框上方：deepseek-flash 现在是高峰时段，价格是平时的 2 倍，18:00 结束。此刻更便宜的可选模型：glm-5.3-flash 输入低 54%、输出低 60%，qwen4-35b-a3b 输入低 60%、输出低 40%，各带一个切换按钮；按 ModelGo 官网价格比较，不是实际账单；能力可能不同；点切换后之后的新会话也会用这个模型。右侧是“本时段不再提示”和关闭按钮" src="docs/images/screenshot-peak-hint-zh.png" width="100%">

提示不弹窗，也不抢输入焦点。同一会话同一高峰时段只提示一次；**×** 只关当前会话，**本时段不再提示**对所有会话生效，直到这段高峰结束。价格规则和估算一致（基础价 × 目录倍率，目录没写星期的只算周一到周五）。用 `peakHint.enabled: false` 关闭；`pricing.enabled` 关闭时也不显示。需要 DSH 提供输入框上方的位置；DSH 没有公开的“选择会话模型”接口时，只提示、不显示切换按钮。

金额按 ModelGo 官网价格估算，不是实际账单；实际以 ModelGo 账单为准。用 ModelGo 最高省 70%（相对厂商官方价）。价格有疑问，请写信到 feedback@modelgo.com。

### 新上线的模型

ModelGo 上线了新模型时，插件不在页面上弹提示条，页面顶部只有宣传横幅。新模型这样露出：

- 侧栏 ModelGo 旁边标出数量“新 N”，侧栏收起时是一个小圆点（需要 DSH 支持侧栏条目的附加内容）。**打开模型页签**就算看过：这一批（包括生图模型）记入本机记录，数量随即消失。
- 模型页签和生图页签里，新上线的模型挂一个“新”标识；模型页签的**新上线**筛选列出带“新”标识的对话模型。带“新”标识的生图模型不在对话列表里，筛选时在列表上方单独一行写出，带**去生图页**。

<img alt="两张并排的截图。左：有新模型时，侧栏 ModelGo 旁标着“新 7”，页面顶部只有宣传横幅，没有关闭按钮，也没有新模型提示条。右：打开模型页签后，侧栏数量消失；「新上线」筛选上方一行写着另有 3 个新上线的生图模型，带「去生图页」，下面列出带“新”标识的对话模型" src="docs/images/screenshot-new-models-zh.png" width="100%">

怎么算“新”：只看你的 Key 能用、并且官网价格目录里列出的模型。“新”标识跟着目录走：目录标为新品（`is_new`），或者本机记录里还没有的模型。侧栏数量只数本机记录里还没有的。第一次运行（新装，或刚升级到带这项功能的版本）时还没有记录，插件不会把所有模型都当成新的，而是看目录的 `is_new` 标记；目录没给这个标记的模型，`released_at` 在最近 30 天内的才算。其余模型直接记为已看过。读不到模型列表或价格目录、或目录里没有列出你的 Key 能用的任何模型时，不计数，也不改动这份记录。这份记录文件损坏或格式认不出时，原文件保留不动：不计数，也不覆盖。

用模型页签底部的**侧栏新模型数量**开关，或配置项 `newModelNotice.enabled: false`，可以关掉侧栏数量；“新”标识和**新上线**筛选保留。这项功能要读价格目录，所以 `pricing.enabled` 关闭时也不出现。新模型在模型选择器里是否直接出现，仍由模型页签的**站点新上的模型**决定，默认自动显示。

### 自动更新

插件有新版本时，插件页会提示，点两下就能更新。安装、校验和失败时的回退都由 DSH 的插件管理器完成（和「插件」页的“更新”是同一套），插件不自己下载或替换文件，也不执行命令。从哪个 npm 源下载由 DSH 决定。

- **有新版本时。** 插件页宣传横幅下面出一行“ModelGo 插件有新版本 vX”和**更新**按钮。点**更新**先说明会发生什么，再点**确认更新**交给 DSH。DSH 开着实时重载时，更新期间 ModelGo 会从页面上消失；没开时，新版本装在旁边，旧版照常运行，重启 DSH 后才换成新版本。更新时页面右下角有一块浮层（只有手动更新才有，自动更新没有）显示进行到哪一步、已用多久，结束时写明结果，没更新成时附上原因（DSH 给出时）。浮层可以收起，有结果时会再出现。DSH 已装回旧版本时，还会给出可以在终端里运行的命令；认不准这个 profile 的目录（例如 `DSH_HOME` 不在默认位置）、源地址带登录信息，或者在 Windows 上时不给。10 分钟还没等到 DSH 的回答，就写“结果待确认”并停止计时：DSH 可能仍在安装，请不要退出，晚些到「插件」页看版本；回答到了会换成实际结果。更新途中刷新页面，浮层不会恢复；还没有结果时，ModelGo 页面上的这一行会写当时的状态：正在更新、新版本已经在运行但还在等 DSH 确认，或者结果待确认。通常一两分钟，网络慢时更久，完成前请不要退出 DSH。装好后这一行写“已更新到 vX”（点 **×** 关掉）；没开实时重载的 DSH 上写“已安装 vX，重启 DSH 后生效”。
- **刚发布的版本。** 发布不满 60 分钟的版本先不提示，也没有**更新**按钮，因为 DSH 用的镜像可能还没同步；**自检**页签会写明它刚发布。满一小时后，下一次打开页面就会重新查。拿不到发布时间、时间写得不合法、或者时间比本机时钟还晚时，照常提示。这一条，以及下面自动更新要等发布满 24 小时、反复失败时等待加倍，都从 0.11.0 起生效；从 0.10.1 更新到 0.11.0 的这一次由 0.10.1 处理，不适用。
- **多久查一次。** 每天一次，问 DSH 有没有比当前更新的版本。几种例外会多问：上次没问到（断网、源出错），或者之前有的新版本这次没列出来（包括只剩更旧的版本）时，一小时后再问；版本刚发布时，满一小时再问；本机时钟被往回拨过时马上重新问；点**立即检查**或点**更新**确认时马上问；打开自动更新时，每次自动更新动手前再问一次，确认这个版本还在、还兼容。挑选规则和「插件」页相同：在声明了 DSH 组合包、兼容当前 DSH、没有被弃用、也不是预发布的版本里，取比当前版本新的最新一个。
- **自动更新：默认关，需要时自己打开。** <!-- 默认值：lib/updates.js 的 DEFAULT_AUTO；这一句和配置表里的默认值跟着它变 --> 插件页**自检**页签里的**自动更新**开关，或者配置项 `autoUpdate.enabled: true`。没有管理插件权限的身份（例如 Liveshare 访客）下开关是灰的。DSH 的实时重载和插件预期的不一致时，自动更新无法运行：开关置灰并说明原因，“更新”按钮照常可用。
- **打开后什么时候装。** 只在空闲时：没有会话在运行（DSH 报告所有会话都处于空闲），并且 10 分钟内没有 ModelGo 对话或生图请求（从读密钥、读模型列表这一步就开始算；ModelGo 刚加载或重新加载后，例如改了设置，也先等 10 分钟，因为它不知道加载前有没有请求）。DSH 说不清会话状态时不动。发布不满 24 小时、或拿不到可信发布时间的版本不自动装（镜像可能还没同步，装太新的版本还会让下一次更新变慢）；这一条不影响手动点**更新**。动手前再向 DSH 确认一次版本，拿到回答后再判断一次是否空闲。没开实时重载的 DSH 会把新版本装在旁边、重启后才生效，不停任何东西，所以有新版本就直接装。装好后这一行写“已自动更新到 vX”；没开实时重载时写“已安装 vX，重启 DSH 后生效”，重启前不再装别的版本。
- **打开前要知道的两件事。** 都来自 DSH 更新插件的方式，手动点**更新**时也一样：
  - DSH 更新时会先停下 ModelGo 再装新版本，通常一两分钟，网络慢时更久；它在停下之前还要联网核对一次版本，期间没有办法挡住新开始的请求，所以刚好在这段时间里开始的对话会被中断，需要重发。这时退出 DSH，更新会停在半路，ModelGo 可能处于被卸载的状态。
  - DSH 卸下旧版本时如果磁盘或包管理器出错（文件写不进去、锁文件损坏等），它不会自动装回：ModelGo 会停用，甚至从「插件」页消失。手动更新时，右下角的浮层会写明没能完成；自动更新时，当时没有任何提示。很少见，但自动更新时你可能正好不在。处理办法见下面。
- **装失败了。** 同一个版本 24 小时内不再自动重试（每个版本分开算）；再失败一次，等待时间翻一倍，最长 8 天。失败次数一直累计，直到装上这个版本或更新的版本。失败后的状态要看停在哪一步，插件按 DSH 的回答如实写：
  - 核对版本、或者还没动手就失败：什么都没改，当前版本照常用；
  - 装新版本失败：DSH 会尝试把原版本装回来。装回并生效时照常使用；装回了但要重启 DSH（或由更高优先级的配置决定）时，页面会如实说明；装回也失败时，ModelGo 会从「插件」页消失，需要点**添加插件**重新安装 `@model-go/dsh-modelgo-provider`，装好后打开开关；
  - 停下 ModelGo 之后、卸下旧版本时失败：DSH 不会自动装回，ModelGo 处于停用状态，文件也可能已被删掉（在真实的 DSH 0.3.0 上，这时「插件」页已经不列出它）。请点**添加插件**重新安装并打开开关；如果列表里还有它，打开开关即可。
  - 原版本也没能装回，或者停下 ModelGo 之后卸载失败，这两种情况下 ModelGo 已经没在运行，当时没法在它的页面上提示，只有手动更新时的浮层会写明。自动更新时，被 DSH 停下的那一份会把 DSH 的回答写进更新记录旁边的一个小文件；手动更新时，页面会先把回答报给 ModelGo，连接已经失效或没报成时才存在浏览器里，下次打开 ModelGo 页面时再报。等 ModelGo 重新运行后，插件页会说明发生了什么。
  - 更新途中 DSH 被关闭时，下次 ModelGo 运行起来就会说明：装上了写“已更新”，没装上写“更新途中 DSH 被关闭了”。之后如果收到了 DSH 当时的回答，以那个回答为准。如果 ModelGo 已经被卸下，它没法自己提示，请点**添加插件**重新安装。
  - DSH 一直开着却没有拿到回答时，插件不按版本号去猜：半小时后页面只说“没能确认结果”和现在运行的是哪个版本。自动更新那次调用如果还没有返回，就不给**更新**按钮，并写明“上一次更新还没有回话”，直到 DSH 答复或重启。
  - 点**确认更新**后，核对版本最多等 90 秒；等不到、页面关掉了、或者更新记录写不进磁盘，都不会开始更新，也不算一次失败。
- **哪些情况只提示、不更新。** DSH 0.2.1 没有插件更新接口：对从 npm 安装的插件，只提示有新版本、请到「插件」页卸载后重新安装，而且只推荐明确声明兼容当前 DSH 的版本。在 Liveshare 等不能管理插件的身份下，只提示到「插件」页更新。从文件夹、压缩包或 Git 地址装的插件不提示。

### 工作方式

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/flow-zh-dark.svg">
  <img alt="一次对话请求的路径：DeepSeek Harness（Key 在 DSH 凭据库）→ ModelGo 插件（在本机运行，只做路由，不改写、不转换协议）→ api.modelgo.ai（HTTPS）→ 上游模型服务（由 ModelGo 接入）" src="docs/images/flow-zh-light.svg" width="100%">
</picture>

- **模型列表来自站点。** 用你的密钥读取 `GET /v1/models`，得到这把密钥能用的全部对话模型。选择器默认列出其中在 ModelGo 模型广场展示的；没展示的默认不列出，哪些会保留见[已知边界](#-已知边界)。列表缓存 10 分钟，并保存在本地，重启后立刻可用。
- **每个模型走站点为它开放的协议。** Claude 模型走 `/v1/messages`，其他对话模型走 `/v1/chat/completions`，只开放 Responses 的模型走 `/v1/responses`，以站点的 `GET /v1/models/{model}/endpoints` 为准。生图工具使用站点为所选生图模型开放的图片协议。
- **上下文窗口和图片输入**取自站点为每个模型发布的信息。
- **思考档位**按 [`data/model-profiles.json`](data/model-profiles.json) 提供，每个档位都用真实的工具调用验证过。不选档位时（菜单显示 Default）按模型厂商的默认行为运行，请求里不带任何思考开关：厂商默认会思考的就思考，默认不思考的就不思考。思考会增加等待时间和费用，不想要就选 Off。菜单显示 Off 而你想让它思考，就改选 Default。这只管对话本身：DSH 自己发起的压缩上下文、自动审查、生成标题等请求不跟着变，和以前一样。换到另一个模型后，档位会回到 Default，需要的话再选一次。少数模型厂商不支持关闭思考（例如 claude-opus-5.5、glm-5.3），选了 Off 也可能照样思考。
- **流式输出、工具调用和思考回放**由 DSH 自带的 pi-ai 适配器处理，行为与内置提供商一致。

向量、视频、音频模型不会列出。图片模型不出现在选择器里，只供生图工具使用。

### ModelGo 支持的协议

ModelGo 网关兼容多种协议，同一个 Key 都能用。下表是国际站 `https://api.modelgo.ai` 目前开放的接口，每个模型开放哪几种，以 `GET /v1/models/{model}/endpoints` 或官网模型页为准。

| 协议 | 接口路径 | 适用模型 |
|---|---|---|
| **OpenAI Chat Completions** | `POST /v1/chat/completions` | 对话模型 |
| **OpenAI Responses** | `POST /v1/responses` | 对话模型 |
| **Anthropic Messages** | `POST /v1/messages`；计 token：`POST /v1/messages/count_tokens` | 对话模型 |
| **Google Gemini API**（generateContent / streamGenerateContent） | `POST /v1beta/models/{model}:generateContent`、`POST /v1beta/models/{model}:streamGenerateContent`；`POST /v1beta/interactions` | Gemini 系列 |
| OpenAI Embeddings | `POST /v1/embeddings` | 向量模型 |
| OpenAI Images（生成、编辑） | `POST /v1/images/generations`、`POST /v1/images/edits` | 生图模型 |
| OpenAI 语音合成 | `POST /v1/audio/speech` | 语音模型 |
| Rerank | `POST /v1/rerank` | 重排模型 |
| OpenAI 风格视频任务接口 | 创建 `POST /v1/video/generations`，查询 `GET /v1/videos/{task_id}` | 视频模型 |
| 模型列表 | `GET /v1/models` | — |

厂商原生接口：

| 协议 | 接口路径 | 适用模型 |
|---|---|---|
| 火山方舟视频生成任务接口 | `POST /v1/content_generation/tasks`（方舟写法 `POST /api/v3/contents/generations/tasks` 也可以） | Seedance 等视频模型 |
| 火山方舟 Seedream 图片生成 | `POST /api/v3/images/generations` | Seedream 图片模型 |
| 阿里云百炼（DashScope）万相视频生成 | `POST /api/v1/services/aigc/video-generation/video-synthesis` | 万相视频模型 |
| 百炼 Qwen-Omni-Realtime（WebSocket） | `/api-ws/v1/realtime` | 实时语音模型 |
| MiniMax 语音合成 T2A v2 | `POST /minimax/v1/t2a_v2` | MiniMax 语音模型 |
| TypeSafe System One | `POST /v1/systemone` | 特定模型 |

鉴权头 `Authorization: Bearer`、`x-api-key`、`x-goog-api-key` 都可以。Gemini API 只提供表里列出的接口。

插件在 DSH 对话里用前三种对话协议，生图工具用 OpenAI Images 生成接口；其余接口可以用你自己的 SDK 或代码直接调用。

## 🧭 设计原则

| 原则 | 具体做法 |
|---|---|
| **不改写内容** | 提示词、工具调用和回答原样交给 DSH 自带的 pi-ai 适配器，插件不修改它们，也不会换掉你选的模型。只有打开生图工具后，DSH 才会把这个工具一并提供给模型。 |
| **Key 只存在 DSH 凭据库** | 界面里保存的 Key 只写进 DSH 凭据库，不写配置文件、不再显示；报错信息里的 Key 会被替换成 `mgk_<redacted>`，自检的诊断信息里也没有 Key。用环境变量 `MODELGO_API_KEY` 时，Key 留在你自己的环境里。 |
| **协议原样转发** | 站点为模型开放什么协议就用什么：Claude 走 Anthropic Messages，其他对话模型走 OpenAI Chat Completions，只开放 Responses 的走 OpenAI Responses，生图模型走图片协议。插件不在协议之间互相转换。 |

## 🚧 已知边界

- **只有通用协议上的能力。** 只有厂商原生接口才有的参数或功能（例如 OpenAI Responses 独有的功能、Gemini 原生接口独有的功能），通过插件用不到。只开放 Gemini 原生接口的生图模型，不会出现在生图工具的列表里。
- **思考档位可能比厂商文档少。** 只提供 `data/model-profiles.json` 里登记并实测过的档位。ModelGo 新上、还没登记的模型默认不提供档位，可以在配置里用 `reasoningLevels` 自己加。
- **上下文长度有兜底值。** 依次取 ModelGo 公布的值、插件内置数据，都没有时按 128K 处理；可用 `contextWindow` 覆盖。
- **单次输出默认最多 32,768 个 token。** ModelGo 目前没有公布每个模型的输出上限，DSH 也没指定时，插件按 32,768（上下文较小的模型取上下文的一半）处理，可能低于厂商上限；可用 `maxTokens` 调高。
- **你发送的图片会先压缩。** 只有 ModelGo 标明支持图片输入的模型能传图。发送前单张压到约 1 MB、约 2048×2048 像素以内，一次请求最多 50 张，超大图片的细节可能有损失。
- **生图工具只支持用文字生成。** 不支持参考图，也不能改图。对话模型只知道文件位置，看不到图片，所以无法描述画面。
- **生图请求中断后仍可能扣费。** 插件最多等 10 分钟。断线或超时的时候，图片可能已经生成并扣费；工具会让模型先问你，再决定要不要重试。
- **有的生图模型会加水印。** Seedream 的图片带有站点默认的“AI生成”标记，插件保留不改。
- **隐藏模型只影响选择器。** 已经在用它的对话仍能继续，但模型按钮不再显示它的名字，子智能体也不能再按名字指定它。
- **没在 ModelGo 模型广场展示的模型，默认不列出。** 本机最近 30 天调用过的、你自己打开过的、写在配置文件里的、是默认模型或正被打开的对话使用的，会保留；用 0.10.0 或更早版本存过的模型选择保持原样。**模型**页签的「未在广场展示」筛选列出全部这类模型，可以手动打开。30 天从现在往前算；关掉价格读取（`pricing.enabled: false`）后不再记录新的调用，就从最后一条记录往前算，所以不会因为停止记录而不再列出。
- **费用只是估算。** 按 ModelGo 官网价格算，不含账单的取整规则；缓存写一律按 5 分钟价计（DSH 不区分 1 小时缓存）；上下文压缩、生成会话标题等不在对话里显示为回答的调用不计入每轮下方的估算，但会计入用量看板。DSH 自带的用量统计仍只显示 token 数。价格目录里没有给出价格的模型显示“未定价”，只统计 token，不估算金额。实际费用以 ModelGo 控制台为准。
- **用量看板只看本机。** 只统计装上 0.6.0 之后、这台电脑经插件发出的调用，不含其他电脑或其他工具用同一把 Key 的调用；也不显示当前会话的上下文占用。
- **余额和额度是大约数。** 打开 ModelGo 页面时约每分钟读一次，进行中的调用还没有算进去。没有给出“还能花多少”、又设了限额或预算时，写“未知”。在别处换了密钥、网关地址或请求头，DSH 通知后这一页就重新读；没有通知时，最多约一分钟后、或重新切回这一页时换成新的。密钥和数字对不上的那一会儿，只显示密钥，不显示名字和金额。团队的密钥看不到账户余额，余额不足时调用仍会失败。网关说稍后再试（429 / 503）时，上次的数字会变灰保留；其他读不到的情况（没有这个接口、出错、超时、断网、返回的内容插件不认识）整块不显示，之后会自动再读。变灰时，欠费、余额不足、预算用完这些提示会写明是上次读到的。对话里的提示只在插件自己发出的调用被 ModelGo 以 402 拒绝、并且返回里写明了原因时出现；原因不明确时只有 DSH 自己的报错。插件只在内存里记这些失败的摘要，最多一天，重启 DSH 后旧的失败不再有提示。点**重试（发一条“继续”）**会在对话里发一条“继续”，同一次失败点多少次都只算一条；已有排队的消息时不发。如果把排队中的这条“继续”删掉，再点也不会再发，要自己在输入框里发一条。DSH 低于 0.2.2-rc.2（两个窗口同时点可能发出两条）、或不支持由插件发消息时，没有这个按钮，充值后自己再发一次。生图因余额不足失败时只有**去充值**，充值后再说一次要画什么。

## 🔒 网络与隐私

- **连哪些地址。** 请求都发往 `sites.modelgo.baseURL`（默认 `https://api.modelgo.ai`），没有统计上报。另外三处：估算费用时读取站点的公开价格目录（默认 `https://modelgo-web-api.modelgo.ai/api/v1/catalog/models`，不带 Key，可用 `pricing.enabled: false` 关掉）。同一个地址会再读一次，多带 `coding_tool=claude-code&include_hidden=true` 两个参数，同样不带 Key：有些模型（如 `deepseek-v4.1-flash`、`deepseek-v4-flash`）能调用，但不在官网的公开列表里，这一次读到的价格只用来给它们估算费用，不会当成新模型提示，也不和官方价对比；这一次读取在后台进行，不耽误其余模型估算；读不到时沿用 24 小时内最近一次读到的价格，约一分钟后重试，超过 24 小时都没读到，这些模型显示“未定价”。和站点币种不同的价格不用。打开插件页或会话的 ModelGo 页签时，“活动 / 新上线”一行读取官网的公开活动列表 `https://modelgo-web-api.modelgo.ai/api/v1/catalog/site-announcements`（和官网顶部轮播是同一批活动文案，不带 Key，最多每 12 分钟读一次，结果存在本机；改了 `pricing.catalogURL` 或用的不是 modelgo.ai 时不读），文字只当纯文本显示，链接只打开 ModelGo 自己域名下的 https 地址。生图时如果站点返回的是图片链接，插件会从这个链接下载图片，下载时不带 Key。检查插件新版本交给 DSH 的插件管理器去问 npm 源；只有 DSH 0.2.1（没有版本列表接口）时，插件自己读一次 `https://registry.npmjs.org`（读不到再读 `https://registry.npmmirror.com`）上本插件的公开版本信息（每天一次；没读到、之前有的新版本不见了时一小时后再读，版本刚发布时满一小时复查一次），不带 Key 和任何个人信息；不是从 npm 装的不读。
  - `GET /v1/models`：读取模型列表，也用来在保存前验证 Key；
  - `GET /v1/models/{model}/endpoints`：查询某个模型开放的协议；
  - `GET /v1/key`：读取这把 Key 的名字、限额、预算和账户余额，只在打开 ModelGo 页面时读，最多约每分钟一次（网关说稍后再试时也一样，换了密钥、地址或请求头时立即读；网关没有这个接口（404）时，一小时内不再问，除非这期间读过另一套密钥、地址或请求头，或重启了 DSH）；结果只放在内存里，不写入文件。浏览器里只记一个“上次有没有余额区”，用来预留位置，不含金额和密钥；
  - `POST /v1/messages` 或 `POST /v1/chat/completions`：你的对话请求；
  - `POST /v1/images/generations` 或 `POST /v1/modelgo/images`：生成图片，只在打开生图工具、并且模型调用它时才会发出。

  一键自检只用前两个。
- **会打开哪些链接。** 插件页上的**控制台**打开 ModelGo 控制台的总览页 `https://console.modelgo.ai/dashboard`；还没有密钥时的**获取密钥**（插件页顶部、开始使用页签、设置 → 模型里的密钥输入框旁）打开 API 密钥页 `https://console.modelgo.ai/api-keys`；“未定价”旁的**查看账单**，打开账单页 `https://console.modelgo.ai/billing`；余额旁和余额不足提示里的**去充值**打开当前网关对应的账单页：`api.modelgo.ai` 对应 `https://console.modelgo.ai/billing`，`api.modelgo.com` 对应 `https://console.modelgo.com/billing`，其他网关地址不显示**去充值**。这几个都在浏览器里打开，带界面语言（`lang=zh` 或 `lang=en`）和推广参数（`utm_source=dsh-market`、`utm_medium=sponsorship`，`utm_content` 标明是哪个位置的链接，如 `plugin_console`、`plugin_get_key`），不带 Key 和任何个人信息。页面一时问不到插件（例如设置页取不到站点信息）时，链接直接指向这几个页面，只带界面语言、不带推广参数。没有登录时，控制台会先让你登录，再回到这一页。**按场景选**下面的**看官网模型排行**打开官网的排行页：写代码打开编程排行 `https://modelgo.ai/zh/models/rankings/text/code-generation`，其余场景打开对话排行 `https://modelgo.ai/zh/models/rankings/text/chat`；英文界面打开的地址里没有 `zh/`。这两个链接不带任何参数。
- **请求里带什么。** Key（作为鉴权头）、DSH 自带的 `User-Agent`、标明本插件的 `X-ModelGo-Client` 头，以及你在 `sites.modelgo.headers` 里加的头。对话内容会发给 ModelGo，再由 ModelGo 转给上游模型服务。生图请求只带模型写的图片描述和尺寸等参数，不带对话内容。读公开价格目录和活动列表时不带 Key，`User-Agent` 末尾 DSH 附加的 profile 名称（`dsh-profile/…`）会去掉，你自己起的 profile 名不会随这两类请求发出。
- **`X-ModelGo-Client` 头。** 用来让 ModelGo 认出这次调用来自本插件。内容是插件版本、DSH 版本，以及是哪个 DSH 应用发出的（`desktop`、`web`、`headless` 等），例如 `dsh-modelgo-provider/0.13.0 (dsh/0.3.0-rc.4; desktop)`。读不到的部分直接省略；你自己起名的 profile 不会发出去。里面没有任何个人信息：不含 Key、账户、对话、文件路径或设备信息。只在发往 ModelGo 地址（`*.modelgo.ai`）的上述网关请求里带；价格目录、生图结果的下载链接，以及 `baseURL` 改到别处时都不带。
- **本机存了什么。** 都在 `~/.dsh` 下（设置了 `DSH_HOME` 时在它下面）：
  - `plugin-data/dsh-modelgo-provider/models-modelgo.json`，文件权限 `600`：模型列表和 Key 的单向摘要（用来判断缓存是否属于当前 Key），没有 Key 本身；
  - `plugin-data/dsh-modelgo-provider/prices-modelgo.json`，文件权限 `600`：官网价格目录的副本；
  - `plugin-data/dsh-modelgo-provider/seen-models-modelgo.json`，文件权限 `600`：已经看过的模型 ID（计数时打开过模型页签，或第一次运行时已经在的），用来判断下次哪些算新上线；
  - `plugin-data/dsh-modelgo-provider/usage-modelgo.jsonl` 和它的归档 `usage-modelgo.*.jsonl`，文件权限 `600`：用量记录（时间、会话 ID、模型、token 数、估算费用及币种、可以对照时按官方价的金额、耗时和出错类别、各类输入的估算 token 数；不含对话、报错原文和密钥），超出 90 天或最新 5 万条之外的整份归档会删除，可在看板里清空；
  - `plugin-data/dsh-modelgo-provider/images/`：生图工具生成的图片，文件权限 `600`，由你自己删除；
  - `plugin-data/dsh-modelgo-provider/updates-<profile>.json`：插件更新记录，每个 profile 一份（认不出 profile 时是 `updates-_unknown.json`），内容是上次检查时间、可更新的版本、上次更新的结果和 DSH 给出的失败原因，没有个人信息。旁边会短暂出现 `updates-<profile>.<id>.receipt.json`：被 DSH 停下的那一份留下的某次更新的回答，读过就删；
  - profile 的 `cordis.patch.yml`：你在插件页做的选择（显示哪些模型、显示名称、生图工具），没有 Key。

## 🔧 配置项

全部可选。在 profile 的 `cordis.patch.yml` 里覆盖插件这一行：

```yaml
- id: modelgo
  config:
    sites:
      modelgo:
        models:                   # 非空：只提供这里列出的模型
          - id: some-new-model
            contextWindow: 256000
            input: [text, image]
            reasoningLevels: [off, low, high]
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `sites.modelgo.enabled` | `true` | 是否在模型选择器里显示 |
| `sites.modelgo.apiKeyEnv` | `MODELGO_API_KEY` | 存放密钥的凭据引用 |
| `sites.modelgo.baseURL` | `https://api.modelgo.ai` | 站点地址 |
| `sites.modelgo.displayName` | `ModelGo` | 选择器里的分组标题 |
| `sites.modelgo.headers` | 无 | 额外的 HTTP 头 |
| `sites.modelgo.models` | `[]` | 为空时提供站点列出的全部对话模型；非空时只提供列出的模型 |
| `sites.modelgo.picker` | 显示全部 | 选择器里显示其中哪些模型，以及显示名称；由插件页写入 |
| `imageTool.enabled` | `false` | 是否提供生图工具，每张图都会扣费 |
| `imageTool.model` | 无 | 生图模型；不填则不提供工具 |
| `pricing.enabled` | `true` | 是否读取官网价格、估算每次调用的费用并记录用量（关闭后用量页签不记录，会话顶部的 ModelGo 页签不显示） |
| `peakHint.enabled` | `true` | 是否在输入框上方显示高峰省钱提示（`pricing.enabled` 关闭时也不显示） |
| `autoUpdate.enabled` | `false` | 是否在空闲时自动更新插件（见[自动更新](#自动更新)，包括打开前要知道的两件事）；关掉时有新版本在插件页提示，点**更新**即可 |
| `newModelNotice.enabled` | `true` | 是否在侧栏 ModelGo 旁标出新上线模型的数量，打开模型页签后消失；“新”标识和筛选不受影响（`pricing.enabled` 关闭时也不显示） |
| `pricing.catalogURL` | 按站点 | 价格目录地址；不填时按站点地址选择 |
| `catalogTtlMs` | `600000` | 模型列表的缓存时长 |
| `streamIdleTimeoutMs` | `300000` | 流式响应静默超过该时长则中止 |
| `retryPolicy` | DSH 默认 | 模型请求的重试策略 |

模型条目必填 `id`，可选 `name`、`contextWindow`、`maxTokens`、`input`、`reasoningLevels` 和 `api`（`openai-completions`、`anthropic-messages` 或 `openai-responses`）。

## ❓ 常见问题

先到**插件 → ModelGo** 的**自检**页签点**开始自检**：它会检查密钥、网络、模型和生图工具，并告诉你下一步怎么做。

| 现象 | 原因 |
|---|---|
| 模型选择器里没有 ModelGo | 还没有保存密钥。到**插件 → ModelGo**填写 |
| 提示密钥无效 | 密钥填错了，或者已经被删除 |
| 缺少某个预期的模型 | 在**插件 → ModelGo** 里它是关着的（可以用「已隐藏」筛选找到它），或者它没在模型广场展示（用「未在广场展示」筛选找到它），或者密钥的策略不允许使用它，或者它不是对话模型 |
| 旧对话的模型按钮显示「请选择模型」 | 它用的模型被隐藏了。对话仍能继续，重新打开它后会再显示名字 |
| 让模型画图，它没有画 | 生图工具没打开，或者没选生图模型。对话模型也需要支持工具调用 |
| 生图很久没有结果 | 有的生图模型需要几分钟。可以要求更低的质量或更小的尺寸，或者换一个生图模型 |
| 插件页没有「可更新」 | 先看**自检**页签的**插件更新**：新版本发布不满一小时时，那里会写明刚发布，满一小时后再看。不兼容当前 DSH、已被弃用或是预发布版的新版本会跳过：还有别的合格新版本时照常提示；查到的较新版本都不合格时，那里写“已是最新版本”。插件是用 GitHub 地址装的也不提示：卸载后按包名重新添加 |
| 更新时 ModelGo 不见了 | DSH 开着实时重载时，会先卸下旧版本再装新版本，期间它不在页面上。在 ModelGo 插件页手动确认的更新，看右下角的浮层；自动更新没有浮层。如果更新途中退出过 DSH，点**添加插件**重新安装 `@model-go/dsh-modelgo-provider`，密钥和设置还在 |
| 回答在中途被截断 | 可能碰到了默认的输出上限，见[已知边界](#-已知边界)，在配置里用 `maxTokens` 调高 |

还没解决？[提一个 issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)，写上模型 ID，并附上**复制诊断信息**得到的内容。账号、计费、密钥问题请不要发在公开 issue 里：在[新建 issue 页](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)点「账号、计费、密钥问题」查看联系方式，或在 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 控制台联系我们。

## 💻 开发

```sh
npm test                 # 单元测试，不联网
npm run smoke:e2e        # 真实 dsh + 本地模拟网关：两种对话协议和生图工具
npm run smoke:live       # 用环境变量里的密钥对真实站点做只读检查
node scripts/mock-gateway.mjs   # 单独启动模拟网关，手动试密钥输入框
node scripts/official-prices.mjs   # 手动核对价格目录的折前价和厂商公开价，只读不写
```

`scripts/official-prices.mjs` 是发版前手动跑的核对工具，不在 CI 里，也没有定时任务。它从 models.dev 和 LiteLLM 读厂商公开价，和 ModelGo 价格目录对比后打印结果；加 `--write` 会更新 `data/official-prices.json`：`catalog_verified` 是核对一致、页面叫“官方价”的模型，`catalog_overstated` 是折前价高于所有厂商公开价、页面不显示折扣的模型。比目录高的补充价还没有逐个和厂商官网核实，`--write` 只把它们写进 `scripts/official-prices-pending.json`（插件不读、不进安装包），核实后再用 `--with-supplements` 写进发布的清单。连不上 IPv6 时先设 `NODE_OPTIONS=--network-family-autoselection-attempt-timeout=500`。

`smoke:e2e` 需要 `PATH` 里有 `dsh`（或设置 `DSH_BIN`）。它把打包产物装进隔离的 `DSH_HOME`，不使用真实密钥。

## 📄 许可证

MIT

顶部横幅由 `docs/images/banner-src/banner.html` 生成（重新出图：`node scripts/render-banner.mjs`）；图中的模型厂商标志来自 lobe-icons（MIT，见 `LICENSE-lobe-icons`）。

`docs/images/sponsors/` 下的四张图是旧版的顶部横幅，npm 上已发布版本的 README 还在引用。它们来自 [d-dev0101/open-sea-skin](https://github.com/d-dev0101/open-sea-skin) 的 `docs/sponsors/`（MIT），原样使用。
