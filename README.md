<div align="center">

[更新记录](CHANGELOG.md) · [反馈问题](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose) · **简体中文** · [English](docs/README.en.md) · [日本語](docs/README.ja.md) · [한국어](docs/README.ko.md)

<a href="https://modelgo.ai/?utm_source=dsh-market&amp;utm_medium=sponsorship&amp;utm_content=market_first_plugin&amp;campaign_id=dsh-market&amp;ad_group_id=market_first_plugin"><picture>
<source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/banner/modelgo-zh.webp" />
<img src="docs/images/banner/modelgo-zh-motion.webp" width="100%" alt="ModelGo：最高省 70%（相对厂商官方价）· 一个 Key 用 100+ 模型 · 兼容 OpenAI · Anthropic · Gemini 等协议 · SLA 99.5% · 对比卡：三个模型的厂商官方价、ModelGo 价和省下的比例（按输出价） · 立即开始 modelgo.ai" />
</picture></a>

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的模型插件：填一个 [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) Key，就能在 DSH 里用 ModelGo 的模型。

[![npm](https://img.shields.io/npm/v/@model-go/dsh-modelgo-provider?label=npm&color=1f47ff)](https://www.npmjs.com/package/@model-go/dsh-modelgo-provider)
[![DSH 0.2.1 – 0.4.x](https://img.shields.io/badge/DSH-0.2.1%20%E2%80%93%200.4.x-1f47ff)](https://github.com/deepseek-ai/deepseek-harness)
[![CI](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml/badge.svg)](https://github.com/modelgo/dsh-modelgo-provider/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-0fb36a)](LICENSE)

</div>

## 📦 安装

桌面版：**插件 → 添加插件**，输入 `@model-go/dsh-modelgo-provider`。

命令行：

```sh
dsh plugin --profile web add @model-go/dsh-modelgo-provider@0.14.0
```

其他 profile 把 `web` 换成 `tui` 或 `headless`。

> [!IMPORTANT]
> 📌 请按包名安装，不要填 GitHub 地址：DSH 只对从 npm 安装的插件提供更新。

需要 DSH 0.2.1-rc.1 或更高、低于 0.5.0 的版本，不含 0.5.0 及其预发布版。DSH 0.2.3 起，命令行版要求 Node.js 24.22.3 以上（24.x）或 26.13.1 以上。

## 🔑 设置 Key

1. 点左侧栏的 **ModelGo**（也可以从**插件 → [ModelGo](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin)** 进入，是同一个页面）。
2. 粘贴 API 密钥，点**验证并保存**。密钥以 `mgk_` 开头，在 [modelgo.ai](https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin) 的控制台创建。
3. 回到对话框，点输入框右下角的模型名称，选择 ModelGo 这一组里的模型。不需要重启。

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-key-zh-dark.png">
  <img alt="左侧栏 ModelGo 页面的「开始使用」页签：密钥未设置；横幅第一条是最高省 70%（相对厂商官方价），其后是一个 Key 用 100+ 模型、兼容 OpenAI · Anthropic · Gemini 等协议、SLA 99.5%；页签依次是开始使用、用量统计、洞察、模型管理、图像生成；下面是「连接 ModelGo」的三步说明、API 密钥输入框和「验证并保存」按钮" src="docs/images/screenshot-key-zh-light.png" width="100%">
</picture>
<br><sub>② 在这里粘贴 Key，点「验证并保存」（图为粘贴 Key 之前的界面）</sub>
</td>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-picker-zh-dark.png">
  <img alt="DSH 的模型选择器已打开，ModelGo 分组下列出可用的模型，每个模型前面是厂商 logo" src="docs/images/screenshot-picker-zh-light.png" width="100%">
</picture>
<br><sub>③ 在模型选择器里选 ModelGo 的模型（列表以你的 Key 为准）</sub>
</td>
</tr>
</table>

Key 保存前会先验证，只存在 DSH 凭据库里。插件界面目前提供中文和英文。

无界面或脚本场景，可以改为在启动 DSH 的环境里设置：

```sh
export MODELGO_API_KEY=mgk_...
```

> [!NOTE]
> 从 0.13.0 之前的版本升级后，看一眼模型菜单的**推理等级**：
> - 显示 Default 而你不想让模型思考：选一次 Off。
> - 仍显示 Off 而你想让模型思考：改选 Default。

## ✨ 功能

| 你想做什么 | 插件怎么做 |
|---|---|
| 🤖 **在 DSH 里用 ModelGo 的模型** | 模型选择器里多一组 ModelGo，列出你的 Key 能用的对话模型。 |
| 🔌 **知道 Key 连没连上** | **ModelGo** 页面的顶部一直显示正在用的 Key 和连接状态。 |
| 💰 **余额与额度** | 查看账户余额、密钥可用额度及预算明细。 |
| 🔎 **看清 Token 和时间花在哪** | **洞察**页统计本机所有 DSH 会话，不限服务商，并估算换成 ModelGo 大约能省多少。只在本机读取，不上传。 |
| 📋 **让选择器只显示常用模型** | 在**模型管理**页签里打开、关闭、搜索或改名，改动立即生效。 |
| 🎯 **不知道该选哪个模型** | **场景推荐**给写代码、日常问答、长文档等场景各推荐最多三个模型。 |
| 🧮 **知道大概花了多少钱** | 每轮回答下方显示估算费用，**用量统计**页签按天、模型和项目汇总。 |
| ⏰ **避开高峰加价** | 对话用的模型处在高峰时段时会提示，并列出此刻更便宜的模型。 |
| 🎨 **在对话里生成图片** | 在**图像生成**页签打开后，直接说要画什么；默认关闭，**每张图都会扣费**。 |
| 🩺 **弄清模型为什么用不了** | **用量统计**页最下面的**连接自检与更新**逐项检查网络、Key 和模型，并告诉你下一步怎么做。 |
| 🔄 **更新插件** | 有新版本时页面会提示，点两下就能更新；自动更新默认关闭。 |

<table>
<tr>
<td width="50%" align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/modelgo/dsh-modelgo-provider/HEAD/docs/images/screenshot-models-zh-dark.png">
  <img alt="ModelGo 页面的模型管理页签：顶部是连接状态、打码的密钥、更换密钥和控制台；一行写明价格来源、币种、有价格的模型数和读取时间；「场景推荐」列出编程开发的三个模型，各有评分、单任务成本、价格和「开始会话」；下面是搜索框、筛选和「按折扣排序」；Claude 一组展开，每行是模型名、输入和输出能力的图标、ModelGo 价和开关，有折扣的另有折扣标识" src="docs/images/screenshot-models-zh-light.png" width="100%">
</picture>
<br><sub>按厂商分组，选择要显示的模型，也可以改名</sub>
</td>
<td width="50%" align="center">
<img alt="ModelGo 页面的用量统计页签（近 7 天）：第一格、最大的数字是比官方价省，其后是估算费用、Token、调用次数、缓存命中和缓存省下；下面是近 13 周的 Token 活动方格，再下面是用量趋势和模型分布" src="docs/images/screenshot-usage-zh.png" width="100%">
<br><sub>用量统计页签：花了多少、用在哪</sub>
</td>
</tr>
</table>

费用按 ModelGo 官网价格估算，不是实际账单。用 ModelGo 最高省 70%（相对厂商官方价）；价格有疑问，请写信到 feedback@modelgo.com。

## 🔒 网络与隐私

- 对话请求发往 ModelGo（默认 `https://api.modelgo.ai`），带上你的 Key、对话内容和插件与 DSH 的版本号，再由 ModelGo 转给上游模型。
- 读公开价格和活动列表、检查插件新版本时，不带 Key，也不带对话内容。
- 没有统计上报；用量记录只存在本机，不含对话内容。

完整说明：[网络与隐私](docs/privacy.zh.md)

## ❓ 常见问题

先到 **ModelGo** 页面的**用量统计**页签，展开最下面的**连接自检与更新**，它会告诉你下一步怎么做。

| 现象 | 怎么办 |
|---|---|
| 模型选择器里没有 ModelGo | 还没有保存 Key，到 **ModelGo** 页面填写。 |
| 提示密钥无效 | Key 填错了，或者已经被删除。 |
| 缺少某个模型 | 在**模型管理**页签的**更多筛选**里选「隐藏模型」或「广场未收录」找到它，再打开。 |
| 让模型画图，它没有画 | 在**图像生成**页签打开生图，并选好生图模型。 |
| 更新时 ModelGo 不见了 | 通常等一两分钟就好；如果中途退出过 DSH，用**添加插件**重新安装，Key 和设置还在。 |
| 回答在中途被截断 | 可能碰到了默认的输出上限，在[配置](docs/configuration.zh.md)里调高 `maxTokens`。 |

还没解决？看[更多问题](docs/troubleshooting.zh.md)，或[提一个 issue](https://github.com/modelgo/dsh-modelgo-provider/issues/new/choose)并附上**复制诊断信息**的内容。账号、计费、Key 的问题不要发在公开 issue 里，在同一页点「账号、计费、密钥问题」联系我们。

## 📚 文档

- [功能细节](docs/features.zh.md)：余额、选模型、场景推荐、生图和新模型的规则
- [费用估算与用量](docs/costs.zh.md)：费用怎么估算、折扣怎么算、用量看板怎么看
- [更新插件](docs/updates.zh.md)：更新和自动更新怎么进行、失败后怎么办
- [工作方式与支持的协议](docs/protocols.zh.md)：请求怎么走、ModelGo 支持哪些接口
- [配置项](docs/configuration.zh.md)：全部配置项和默认值
- [设计原则与已知边界](docs/design.zh.md)：插件不做什么、有哪些限制
- [开发](docs/development.zh.md)：测试、验证过的 DSH 版本、重新生成横幅

## 📄 许可证

MIT。第三方素材见 [CREDITS](docs/CREDITS.md)。
