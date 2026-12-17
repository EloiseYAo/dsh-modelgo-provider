/**
 * ModelGo — browser half.
 *
 * Puts the key field wherever a person looks for it after installing:
 *
 *   - the plugin's own page under Plugins, so the page that says "installed"
 *     is also the page that finishes the setup;
 *   - Settings → Models, in the ModelGo row, where every other provider's key
 *     is pasted.
 *
 * The key is checked against the site before it is stored (a wrong key is
 * refused on the spot), then written through the DSH credential service. It is
 * write-only: this page never reads a stored key back, and the key never
 * enters plugin configuration.
 *
 * The plugin's own page also holds the choice of models shown in the picker, the
 * switch for the image tool and a self-check, and the image tool's results are
 * drawn in the conversation. Those go through the plugin's own calls
 * (lib/panel.js); on a DSH that cannot serve them the page is the key field alone.
 *
 * Hand-written in the DSH client-module format — no build step.
 */
window.__ModuleLoader__.load({
  id: '@model-go/dsh-modelgo-provider',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    /** Settings namespace: the profile entry id pinned by cordis.patch.yml. */
    const NS = 'modelgo';
    const PACKAGE = '@model-go/dsh-modelgo-provider';
    /** The provider route and where its key lives. Mirrors lib/sites.js on the Host. */
    const ROUTE = 'modelgo';
    const KEY_REF = 'MODELGO_API_KEY';
    /** The image tool's wire name. Mirrors lib/image-tool.js. */
    const IMAGE_TOOL = 'modelgo_generate_image';
    const TURN_IMAGES = 'modelgo-images';
    // Tagged so visits from the plugin's "Get a key" link can be told apart on the site.
    const CONSOLE_URL = 'https://modelgo.ai/?utm_source=dsh-market&utm_medium=sponsorship&utm_content=market_first_plugin&campaign_id=dsh-market&ad_group_id=market_first_plugin';

    const ZH = {
      ready: (n) => `已配置，可用 ${n} 个模型。`,
      checking: '正在读取模型列表…',
      missing: '粘贴 API 密钥后，模型会出现在模型选择器里。',
      label: 'API 密钥',
      placeholder: '粘贴密钥（mgk_ 开头）',
      placeholderReplace: '粘贴新密钥以替换',
      save: '验证并保存',
      saving: '验证中…',
      remove: '移除',
      removeConfirm: '确认移除',
      cancel: '取消',
      getKey: '获取密钥',
      empty: '请先粘贴密钥。',
      badFormat: '密钥以 mgk_ 开头，且不含空格。请检查是否粘贴完整。',
      auth: '这个密钥无效。请确认它没有被删除。',
      network: '无法连接 ModelGo，请检查网络后重试。密钥没有保存。',
      storedBroken: (m) => `已保存的密钥无法读取模型列表：${m}`,
      saved: (n) => `已保存，可用 ${n} 个模型。`,
      savedEmpty: '已保存，但这个密钥目前没有可用的对话模型。请在 ModelGo 控制台检查它的模型权限。',
      removed: '密钥已移除。',
      refused: 'DSH 拒绝了这次操作。',
      summary: '在这里粘贴 ModelGo 密钥即可使用。',
      loading: '正在读取…',
      retry: '重试',
      needKey: '保存 API 密钥后可用。',
      saveFailed: (m) => `没有保存：${m}`,
      loadFailed: (m) => `读取失败：${m}`,
      readOnly: '当前 DSH 不允许在这里修改配置。',

      modelsTitle: '模型选择器里的模型',
      modelsCount: (a, b) => `显示 ${a} / ${b}`,
      modelsHint: '只影响模型选择器。已经在用某个模型的对话，隐藏它之后仍能继续，只是模型按钮不再显示它的名字。',
      pinned: (n) => `配置文件的 sites.modelgo.models 指定了 ${n} 个模型，这里只能在它们当中选择；站点新上的模型要先加进配置文件。`,
      search: '搜索模型',
      none: '没有匹配的模型。',
      tickAll: '全选',
      tickNone: '全不选',
      tickRecommended: '只选推荐',
      recommended: '推荐',
      recommendedHint: 'ModelGo 为各系列挑的起步选择，只是标记，不影响显示。',
      vision: '可看图',
      context: (n) => `上下文 ${n}`,
      rename: '改显示名称',
      renameFor: (id) => `${id} 的显示名称`,
      newModels: '站点新上的模型',
      newShow: '自动显示',
      newShowHint: '站点上新后，直接出现在选择器里。',
      newHide: '先不显示',
      newHideHint: '留在这个列表里，等你勾选后才出现。',
      allHidden: '没有勾选任何模型，保存后选择器里不会出现 ModelGo。',
      saveModels: '保存',
      savingShort: '保存中…',
      discard: '放弃修改',
      reset: '恢复默认',
      modelsSaved: '已保存，模型选择器已更新。',
      modelsReset: '已恢复默认：显示全部模型，并使用原名。',

      imageTitle: '生图工具',
      imageIntro: '开启后，对话里的模型可以按你的要求生成图片。',
      imageFee: '会产生费用：每生成一张图，都按 ModelGo 的价格从你的账户扣费。默认关闭。',
      imageSwitch: '开启生图工具',
      imageModel: '生图模型',
      imageNone: '这个密钥目前没有可用的生图模型。请在 ModelGo 控制台检查它的模型权限。',
      imageGone: (id) => `${id}（站点已不提供）`,
      imageGoneHint: '选中的生图模型已不可用，请换一个。',
      imageUnread: (n) => `有 ${n} 个模型的信息没读到，列表可能不全。`,
      imageOn: '已开启，从下一条消息起生效。',
      imageOff: '已关闭，模型不再看到这个工具。',
      imageModelSaved: '已切换生图模型。',
      imageDir: (d) => `图片保存在 ${d}`,

      checkTitle: '一键自检',
      checkIntro: '逐项检查密钥、网络、模型和版本。只读取信息，不调用模型，不花钱。',
      checkRun: '开始自检',
      checkAgain: '重新自检',
      checkRunning: '检查中…',
      checkClean: '没有发现问题。',
      checkProblems: (n) => `有 ${n} 项需要处理。`,
      copy: '复制诊断信息',
      copied: '已复制',
      copyFailed: '浏览器不允许复制，请在下面手动选择。',
      showReport: '查看诊断信息（不含密钥）',

      drawing: 'ModelGo 正在生成图片，可能需要几分钟…',
      drew: (n) => `ModelGo 生成了 ${n} 张图片`,
      drawFailed: 'ModelGo 没能生成图片',
      drawStopped: '已停止生成图片',
      openImage: '打开图片',
      download: '下载',
      imageMissing: '图片文件已不在这台电脑上。',
    };
    const EN = {
      ready: (n) => `Configured — ${n} models available.`,
      checking: 'Reading the model list…',
      missing: 'Paste your API key and the models appear in the model picker.',
      label: 'API key',
      placeholder: 'Paste your key (starts with mgk_)',
      placeholderReplace: 'Paste a new key to replace it',
      save: 'Verify and save',
      saving: 'Verifying…',
      remove: 'Remove',
      removeConfirm: 'Confirm removal',
      cancel: 'Cancel',
      getKey: 'Get a key',
      empty: 'Paste a key first.',
      badFormat: 'A key starts with mgk_ and has no spaces. Check that it was pasted completely.',
      auth: 'This key is not valid. Check that it has not been deleted.',
      network: 'Could not reach ModelGo. Check your network and try again. The key was not saved.',
      storedBroken: (m) => `The saved key cannot read the model list: ${m}`,
      saved: (n) => `Saved — ${n} models available.`,
      savedEmpty: 'Saved, but this key has no chat models available yet. Check its model permissions in the ModelGo console.',
      removed: 'Key removed.',
      refused: 'DSH refused this operation.',
      summary: 'Paste your ModelGo key here to start.',
      loading: 'Loading…',
      retry: 'Try again',
      needKey: 'Available once an API key is saved.',
      saveFailed: (m) => `Not saved: ${m}`,
      loadFailed: (m) => `Could not load: ${m}`,
      readOnly: 'This DSH does not allow changing the configuration here.',

      modelsTitle: 'Models in the picker',
      modelsCount: (a, b) => `${a} of ${b} shown`,
      modelsHint: 'Changes the model picker only. A conversation already using a model keeps working after you hide it; its model button just stops showing the name.',
      pinned: (n) => `Your config file lists ${n} models under sites.modelgo.models, so you can choose among those. Add a new model there first.`,
      search: 'Search models',
      none: 'No matching models.',
      tickAll: 'Select all',
      tickNone: 'Clear all',
      tickRecommended: 'Recommended only',
      recommended: 'Recommended',
      recommendedHint: 'A starting point ModelGo picked in each family. A label only; it does not change what is shown.',
      vision: 'Image input',
      context: (n) => `${n} context`,
      rename: 'Rename',
      renameFor: (id) => `Display name for ${id}`,
      newModels: 'Models the site adds later',
      newShow: 'Show automatically',
      newShowHint: 'They appear in the picker right away.',
      newHide: 'Keep hidden',
      newHideHint: 'They wait in this list until you tick them.',
      allHidden: 'Nothing is ticked. After saving, ModelGo will not appear in the picker.',
      saveModels: 'Save',
      savingShort: 'Saving…',
      discard: 'Discard changes',
      reset: 'Restore defaults',
      modelsSaved: 'Saved. The model picker is up to date.',
      modelsReset: 'Defaults restored: every model is shown under its own name.',

      imageTitle: 'Image tool',
      imageIntro: 'When on, the model in a conversation can generate images you ask for.',
      imageFee: 'This costs money: every image is charged to your account at ModelGo prices. Off by default.',
      imageSwitch: 'Turn on the image tool',
      imageModel: 'Image model',
      imageNone: 'This key has no image model available. Check its model permissions in the ModelGo console.',
      imageGone: (id) => `${id} (no longer offered)`,
      imageGoneHint: 'The selected image model is no longer available. Pick another one.',
      imageUnread: (n) => `Details of ${n} models could not be read, so this list may be incomplete.`,
      imageOn: 'On, starting with your next message.',
      imageOff: 'Off. The model no longer sees this tool.',
      imageModelSaved: 'Image model changed.',
      imageDir: (d) => `Images are saved in ${d}`,

      checkTitle: 'Self-check',
      checkIntro: 'Checks your key, network, models and versions. Read-only: no model is called and nothing is charged.',
      checkRun: 'Run self-check',
      checkAgain: 'Run again',
      checkRunning: 'Checking…',
      checkClean: 'No problems found.',
      checkProblems: (n) => (n === 1 ? '1 item needs attention.' : `${n} items need attention.`),
      copy: 'Copy diagnostics',
      copied: 'Copied',
      copyFailed: 'The browser did not allow copying. Select the text below instead.',
      showReport: 'View diagnostics (no key inside)',

      drawing: 'ModelGo is generating an image. This can take a few minutes…',
      drew: (n) => (n === 1 ? 'ModelGo generated an image' : `ModelGo generated ${n} images`),
      drawFailed: 'ModelGo could not generate the image',
      drawStopped: 'Image generation stopped',
      openImage: 'Open image',
      download: 'Download',
      imageMissing: 'The image file is no longer on this computer.',
    };

    /**
     * What each self-check result means and what to do about it: a title, then
     * `[finding, next step]` by result code. Codes come from lib/diagnose.js.
     */
    const CHECKS = {
      zh: {
        dsh: ['DSH 版本', {
          OK: (d) => [`${d.version}，在支持范围内。`],
          UNSUPPORTED: (d) => [`${d.version} 不在支持范围（${d.from} 起，低于 ${d.below}）。`, '请把 DSH 或本插件更新到最新版。'],
          UNKNOWN: (d) => ['读不到 DSH 版本。', `本插件支持 ${d.from} 起、低于 ${d.below} 的版本，请在 DSH 的“关于”里核对。`],
        }],
        site: ['连接 ModelGo', {
          OK: (d) => [`已连上 ${d.origin}，用时 ${d.ms} 毫秒。`],
          TIMEOUT: (d) => [`${d.origin} 没有及时响应。`, '请检查网络或代理后重试。'],
          UNREACHABLE: (d) => [`连不上 ${d.origin}。`, '请检查网络、代理和防火墙；如果改过 sites.modelgo.baseURL，请确认地址正确。'],
          REDIRECT: (d) => [`${d.origin} 把请求转到了别处。`, '请把 sites.modelgo.baseURL 改回 https://api.modelgo.ai。'],
          SERVER: (d) => [`${d.origin} 出错（HTTP ${d.status}）。`, '通常是暂时的，请稍后重试；持续出现时把诊断信息发给我们。'],
          other: (d) => [`${d.origin} 的回答无法识别${d.status ? `（HTTP ${d.status}）` : ''}。`, '请确认 sites.modelgo.baseURL 指向 ModelGo。'],
        }],
        key: ['API 密钥', {
          OK: (d) => [d.source === 'environment' ? '有效（来自启动 DSH 的环境变量）。' : '有效。'],
          MISSING_CREDENTIAL: () => ['还没有填写。', '请在本页上方粘贴密钥并保存。'],
          INVALID_CREDENTIAL: () => ['已保存的密钥含有空格或特殊字符。', '请重新复制完整的密钥，在本页上方替换。'],
          NOT_MODELGO: () => ['已保存的不是 ModelGo 密钥。', 'ModelGo 密钥以 mgk_ 开头，请在本页上方替换。'],
          REJECTED: (d) => [`ModelGo 不接受这个密钥（HTTP ${d.status}）。`, '它可能已被删除或停用。请在 ModelGo 控制台确认，或换一个新的。'],
          UNVERIFIED: () => ['已填写，但没能验证。', '请稍后重新自检；如果上面的连接有问题，先解决它。'],
        }],
        models: ['模型列表', {
          OK: (d) => [`读到 ${d.chat} 个对话模型，选择器里显示 ${d.shown} 个。`],
          NONE: () => ['这个密钥没有可用的对话模型。', '请在 ModelGo 控制台检查它的模型权限。'],
          ALL_HIDDEN: () => ['所有模型都被隐藏了。', '请在“模型选择器里的模型”里至少勾选一个。'],
          PINNED_MISSING: (d) => [`配置文件里有 ${d.missing.length} 个模型站点没有提供：${d.missing.slice(0, 3).join('、')}${d.missing.length > 3 ? '…' : ''}。`, '请从 sites.modelgo.models 里删掉，或检查密钥权限。'],
          UNREADABLE: () => ['模型列表没有读完。', '请稍后重新自检。'],
          NEEDS_KEY: () => ['上面的问题解决后才能检查。'],
        }],
        protocols: ['模型协议', {
          OK: (d) => [`正常。${[[d.chatCompletions, 'Chat Completions'], [d.messages, 'Messages'], [d.responses, 'Responses']].filter(([n]) => n).map(([n, name]) => `${name} ${n} 个`).join('，')}。`],
          SOME_UNREAD: (d) => [`有 ${d.unread.length} 个模型的协议没读到，暂时按常见协议调用。`, '一般会自动恢复；如果这些模型报错，请稍后重新自检。'],
          UNREADABLE: (d) => [`读不到 ${d.probe} 的协议。`, '请稍后重新自检；持续出现时把诊断信息发给我们。'],
          NEEDS_MODELS: () => ['读到模型列表后才能检查。'],
        }],
        image: ['生图工具', {
          OK: (d) => [`已开启，使用 ${d.model}。`],
          OFF: () => ['未开启。'],
          NO_MODEL: () => ['已开启，但没有选择生图模型，所以不会生效。', '请在“生图工具”里选择一个模型。'],
          MODEL_GONE: (d) => [`站点不再提供 ${d.model}。`, '请在“生图工具”里换一个模型。'],
          UNREADABLE: (d) => [`读不到 ${d.model} 的信息。`, '请稍后重新自检。'],
          NEEDS_KEY: () => ['上面的问题解决后才能检查。'],
        }],
      },
      en: {
        dsh: ['DSH version', {
          OK: (d) => [`${d.version} is supported.`],
          UNSUPPORTED: (d) => [`${d.version} is outside the supported range (${d.from} or later, below ${d.below}).`, 'Update DSH or this plugin to the latest version.'],
          UNKNOWN: (d) => ['The DSH version could not be read.', `This plugin supports ${d.from} or later, below ${d.below}. Check the version in DSH's About.`],
        }],
        site: ['Connection to ModelGo', {
          OK: (d) => [`Connected to ${d.origin} in ${d.ms} ms.`],
          TIMEOUT: (d) => [`${d.origin} did not answer in time.`, 'Check your network or proxy and try again.'],
          UNREACHABLE: (d) => [`${d.origin} cannot be reached.`, 'Check your network, proxy and firewall. If you changed sites.modelgo.baseURL, check that address.'],
          REDIRECT: (d) => [`${d.origin} sent the request elsewhere.`, 'Set sites.modelgo.baseURL back to https://api.modelgo.ai.'],
          SERVER: (d) => [`${d.origin} reported an error (HTTP ${d.status}).`, 'This is usually temporary. Try again later, and send us the diagnostics if it keeps happening.'],
          other: (d) => [`${d.origin} gave an unexpected answer${d.status ? ` (HTTP ${d.status})` : ''}.`, 'Check that sites.modelgo.baseURL points to ModelGo.'],
        }],
        key: ['API key', {
          OK: (d) => [d.source === 'environment' ? 'Valid (from the environment DSH was started in).' : 'Valid.'],
          MISSING_CREDENTIAL: () => ['No key is set.', 'Paste a key at the top of this page and save it.'],
          INVALID_CREDENTIAL: () => ['The saved key contains spaces or special characters.', 'Copy the complete key again and replace it at the top of this page.'],
          NOT_MODELGO: () => ['The saved key is not a ModelGo key.', 'A ModelGo key starts with mgk_. Replace it at the top of this page.'],
          REJECTED: (d) => [`ModelGo did not accept this key (HTTP ${d.status}).`, 'It may have been deleted or disabled. Check it in the ModelGo console, or use a new one.'],
          UNVERIFIED: () => ['A key is set but could not be verified.', 'Run the check again later. If the connection above has a problem, fix that first.'],
        }],
        models: ['Model list', {
          OK: (d) => [`${d.chat} chat models found, ${d.shown} shown in the picker.`],
          NONE: () => ['This key has no chat models available.', 'Check its model permissions in the ModelGo console.'],
          ALL_HIDDEN: () => ['Every model is hidden.', 'Tick at least one under “Models in the picker”.'],
          PINNED_MISSING: (d) => [`Your config file lists ${d.missing.length} models the site does not offer: ${d.missing.slice(0, 3).join(', ')}${d.missing.length > 3 ? '…' : ''}.`, 'Remove them from sites.modelgo.models, or check the key\'s permissions.'],
          UNREADABLE: () => ['The model list could not be read completely.', 'Run the check again later.'],
          NEEDS_KEY: () => ['Checked once the problem above is fixed.'],
        }],
        protocols: ['Model protocols', {
          OK: (d) => [`Working. ${[[d.chatCompletions, 'Chat Completions'], [d.messages, 'Messages'], [d.responses, 'Responses']].filter(([n]) => n).map(([n, name]) => `${name}: ${n}`).join(', ')}.`],
          SOME_UNREAD: (d) => [`The protocol of ${d.unread.length} models could not be read; the usual one is used for now.`, 'This normally recovers by itself. If those models fail, run the check again later.'],
          UNREADABLE: (d) => [`The protocol of ${d.probe} could not be read.`, 'Run the check again later, and send us the diagnostics if it keeps happening.'],
          NEEDS_MODELS: () => ['Checked once the model list can be read.'],
        }],
        image: ['Image tool', {
          OK: (d) => [`On, using ${d.model}.`],
          OFF: () => ['Off.'],
          NO_MODEL: () => ['On, but no image model is selected, so it has no effect.', 'Pick a model under “Image tool”.'],
          MODEL_GONE: (d) => [`The site no longer offers ${d.model}.`, 'Pick another model under “Image tool”.'],
          UNREADABLE: (d) => [`Details of ${d.model} could not be read.`, 'Run the check again later.'],
          NEEDS_KEY: () => ['Checked once the problem above is fixed.'],
        }],
      },
    };
    const strings = () => (/^zh/i.test(document.documentElement.lang || navigator.language || '') ? ZH : EN);

    // Styled with the host's own tokens so the card follows light and dark themes.
    const CSS = `
      .mgo-card{display:flex;flex-direction:column;gap:8px;margin-top:8px;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#1f2328)}
      .mgo-status{display:flex;align-items:flex-start;gap:6px}
      .mgo-dot{flex:none;width:7px;height:7px;border-radius:50%;margin-top:6px;background:var(--dsw-alias-label-tertiary,#8b93a1)}
      .mgo-dot.ok{background:var(--dsw-alias-state-success-primary,#16a34a)}
      .mgo-dot.bad{background:var(--dsw-alias-state-error-primary,#dc2626)}
      .mgo-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
      .mgo-label{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
      .mgo-row{display:flex;gap:8px;flex-wrap:wrap}
      .mgo-input{flex:1;min-width:180px;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16));background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px}
      .mgo-input:focus{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:-1px}
      .mgo-btn{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16));background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
      .mgo-btn.primary{border-color:transparent;background:var(--dsw-alias-label-primary,#1f2328);color:var(--dsw-alias-bg-base,#fff)}
      .mgo-btn.danger{color:var(--dsw-alias-state-error-primary,#dc2626)}
      .mgo-btn:disabled{opacity:.5;cursor:default}
      .mgo-msg{font-size:12px}
      .mgo-msg.ok{color:var(--dsw-alias-state-success-primary,#16a34a)}
      .mgo-msg.bad{color:var(--dsw-alias-state-error-primary,#dc2626)}
      .mgo-link{font-size:12px;color:var(--dsw-alias-brand-primary,#4d6bfe);text-decoration:none;white-space:nowrap}
      .mgo-link:hover{text-decoration:underline}
      .mgo-page{display:flex;flex-direction:column;gap:20px}
      .mgo-section{display:flex;flex-direction:column;gap:10px;padding-top:18px;border-top:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,#1f2328)}
      .mgo-title{margin:0;font-size:14px;font-weight:600;line-height:1.5}
      .mgo-note{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
      .mgo-note.warn{color:var(--dsw-alias-state-warn-label,#9a6700)}
      .mgo-count{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);font-variant-numeric:tabular-nums;white-space:nowrap}
      .mgo-text{font-family:inherit;font-size:13px}
      .mgo-btn:hover:not(:disabled):not(.primary){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
      .mgo-btn:focus-visible,.mgo-link:focus-visible,.mgo-image:focus-visible,.mgo-section input:focus-visible,.mgo-section summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:2px}
      .mgo-btn.quiet{height:28px;padding:0 8px;border-color:transparent;color:var(--dsw-alias-label-secondary,#57606a)}
      .mgo-list{max-height:336px;overflow:auto;margin:0;padding:4px;list-style:none;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16));border-radius:10px}
      .mgo-item{display:flex;align-items:center;gap:10px;min-height:44px;padding:4px 6px 4px 8px;border-radius:7px}
      .mgo-item:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.04))}
      .mgo-item label{display:flex;flex:1;align-items:center;gap:10px;min-width:0;cursor:pointer}
      .mgo-item input[type=checkbox],.mgo-choice input{flex:none;width:15px;height:15px;margin:0;accent-color:var(--dsw-alias-brand-primary,#4d6bfe)}
      .mgo-names{display:flex;flex-direction:column;min-width:0}
      .mgo-name{display:flex;align-items:center;gap:6px;min-width:0}
      .mgo-name>span:first-child,.mgo-id{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mgo-id{font-size:12px;color:var(--dsw-alias-label-tertiary,#8b93a1)}
      .mgo-tag{flex:none;padding:0 6px;border-radius:4px;font-size:11px;line-height:18px;color:var(--dsw-alias-brand-primary,#4d6bfe);background:color-mix(in srgb,var(--dsw-alias-brand-primary,#4d6bfe) 12%,transparent)}
      .mgo-item .mgo-input{height:28px;min-width:120px;flex:0 1 220px}
      .mgo-choices{display:flex;flex-wrap:wrap;gap:8px 24px;margin:0;padding:0;border:0}
      .mgo-choices legend{padding:0;margin-bottom:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
      .mgo-choice{display:flex;align-items:flex-start;gap:8px;cursor:pointer}
      .mgo-choice input{margin-top:2px}
      .mgo-choice small{display:block;font-size:12px;color:var(--dsw-alias-label-tertiary,#8b93a1)}
      .mgo-switch-row{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
      .mgo-switch{flex:none;position:relative;width:36px;height:20px;margin:1px 0 0;border-radius:10px;appearance:none;cursor:pointer;background:var(--dsw-alias-border-l4,rgba(120,126,138,.45));transition:background .15s}
      .mgo-switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
      .mgo-switch:checked{background:var(--dsw-alias-brand-primary,#4d6bfe)}
      .mgo-switch:checked::after{transform:translateX(16px);background:var(--dsw-alias-bg-base,#fff)}
      .mgo-switch:disabled{opacity:.5;cursor:default}
      .mgo-select{height:32px;min-width:220px;max-width:100%;padding:0 8px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.16));background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit}
      .mgo-checks{display:flex;flex-direction:column;gap:10px;margin:0;padding:0;list-style:none}
      .mgo-check{display:grid;grid-template-columns:18px 1fr;gap:0 8px}
      .mgo-mark{font-weight:600;text-align:center;color:var(--dsw-alias-label-tertiary,#8b93a1)}
      .mgo-mark.ok{color:var(--dsw-alias-state-success-primary,#16a34a)}
      .mgo-mark.fail{color:var(--dsw-alias-state-error-primary,#dc2626)}
      .mgo-mark.warn{color:var(--dsw-alias-state-warn-primary,#d97706)}
      .mgo-check strong{font-weight:500}
      .mgo-check p{margin:0;color:var(--dsw-alias-label-secondary,#57606a)}
      .mgo-check p.next{color:var(--dsw-alias-label-primary,#1f2328)}
      .mgo-report{margin:8px 0 0;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-radius:8px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;line-height:1.6;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.04));user-select:text}
      .mgo-section summary{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer}
      .mgo-tool{display:flex;flex-direction:column;gap:8px;margin:6px 0;font-size:13px;line-height:1.5;color:var(--dsw-alias-label-secondary,#57606a)}
      .mgo-tool p{margin:0;overflow-wrap:anywhere}
      .mgo-gallery{display:flex;flex-wrap:wrap;gap:12px}
      .mgo-figure{display:flex;flex-direction:column;gap:4px;margin:0;max-width:min(420px,100%)}
      .mgo-image{display:block;padding:0;border:0;background:none;cursor:zoom-in;border-radius:10px}
      .mgo-image img{display:block;max-width:100%;max-height:360px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
      .mgo-figure figcaption{display:flex;align-items:baseline;gap:10px;font-size:12px}
      .mgo-figure figcaption span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#8b93a1)}
      @media (prefers-reduced-motion:reduce){.mgo-switch,.mgo-switch::after{transition:none}}
    `;
    const ensureStyles = () => {
      if (document.getElementById('mgo-card-styles')) return;
      const style = document.createElement('style');
      style.id = 'mgo-card-styles';
      style.textContent = CSS;
      document.head.appendChild(style);
    };

    /** A key ModelGo could have issued: the `mgk_` prefix, then printable ASCII with no spaces. */
    const looksLikeKey = (value) => /^mgk_[\x21-\x7E]{8,}$/.test(value);

    /** Turn a Host refusal into something a person can act on. */
    const explain = (t, message) => {
      const text = String(message ?? '');
      if (/\b(401|403)\b|AUTH|unauthori[sz]ed/i.test(text)) return t.auth;
      if (/timed out|network error|UNREACHABLE|TIMEOUT|ENOTFOUND|ECONN/i.test(text)) return t.network;
      return text || t.refused;
    };

    function ModelGoCard(props) {
      const remote = props.modelgo.remote;
      const t = strings();
      const [key, setKey] = useState('');
      const [busy, setBusy] = useState(false);
      const [confirmingRemove, setConfirmingRemove] = useState(false);
      // What this card itself learned since it opened; the page's own join catches up afterwards.
      const [override, setOverride] = useState(undefined);
      const [result, setResult] = useState(undefined);
      const [count, setCount] = useState(undefined);
      const [storedProblem, setStoredProblem] = useState(undefined);
      // The Models page tells the card whether a key is stored; elsewhere the card finds out by asking.
      const [probed, setProbed] = useState(undefined);
      const configured = override ?? (props.keyConfigured ?? probed) === true;
      const mine = props.provider === undefined || props.provider.provider === ROUTE;

      /** Ask the Host which chat models a key can use; with no key it answers for the stored one. */
      const listModels = async (apiKey) => {
        const response = await remote.llm.discoverModels(NS, { provider: ROUTE, ...(apiKey ? { apiKey } : {}) });
        if (!response.ok) return { ok: false, message: response.error?.message };
        return { ok: true, count: Array.isArray(response.value) ? response.value.length : 0 };
      };

      // An already-configured row reports whether its key still works. Where nobody
      // said whether a key is stored, the same read answers that too.
      useEffect(() => {
        const known = props.keyConfigured !== undefined;
        if (!mine || result?.kind === 'ok' || (known ? !configured : override !== undefined || probed !== undefined)) return undefined;
        let live = true;
        setCount(undefined);
        setStoredProblem(undefined);
        listModels().then((answer) => {
          if (!live) return;
          if (answer.ok) { setProbed(true); setCount(answer.count); return; }
          if (!known && /MISSING_CREDENTIAL|no key set/i.test(String(answer.message))) { setProbed(false); return; }
          setProbed(true);
          setStoredProblem(explain(t, answer.message));
        }, () => {});
        return () => { live = false; };
      }, [configured, props.keyConfigured]);

      if (!mine) return null;

      const save = async () => {
        const value = key.trim();
        if (!value) { setResult({ kind: 'bad', text: t.empty }); return; }
        if (!looksLikeKey(value)) { setResult({ kind: 'bad', text: t.badFormat }); return; }
        setBusy(true);
        setResult(undefined);
        try {
          const answer = await listModels(value);
          if (!answer.ok) { setResult({ kind: 'bad', text: explain(t, answer.message) }); return; }
          const stored = await remote.credentials.set(KEY_REF, value);
          if (!stored.ok) { setResult({ kind: 'bad', text: stored.error?.message ?? t.refused }); return; }
          setKey('');
          setOverride(true);
          setStoredProblem(undefined);
          setCount(answer.count);
          props.onKeyChange?.();
          setResult({ kind: 'ok', text: answer.count > 0 ? t.saved(answer.count) : t.savedEmpty });
        } catch (error) {
          setResult({ kind: 'bad', text: explain(t, error?.message) });
        } finally {
          setBusy(false);
        }
      };

      const remove = async () => {
        setBusy(true);
        setResult(undefined);
        try {
          const removed = await remote.credentials.unset(KEY_REF);
          if (removed && removed.ok === false) { setResult({ kind: 'bad', text: removed.error?.message ?? t.refused }); return; }
          setOverride(false);
          setCount(undefined);
          setStoredProblem(undefined);
          props.onKeyChange?.();
          setResult({ kind: 'ok', text: t.removed });
        } catch (error) {
          setResult({ kind: 'bad', text: explain(t, error?.message) });
        } finally {
          setBusy(false);
          setConfirmingRemove(false);
        }
      };

      // One line of state at a time: the outcome of what was just done, else where things stand.
      const status = result
        ? undefined
        : !configured
          ? { tone: '', text: t.missing }
          : storedProblem
            ? { tone: 'bad', text: t.storedBroken(storedProblem) }
            : count === undefined
              ? { tone: 'ok', text: t.checking }
              : { tone: 'ok', text: t.ready(count) };

      return h('div', { className: 'mgo-card' }, [
        h('div', { key: 'head', className: 'mgo-head' }, [
          h('label', { key: 'label', className: 'mgo-label', htmlFor: 'mgo-key' }, t.label),
          h('a', { key: 'link', className: 'mgo-link', href: CONSOLE_URL, target: '_blank', rel: 'noreferrer' }, `${t.getKey} ↗`),
        ]),
        h('form', {
          key: 'row',
          className: 'mgo-row',
          onSubmit: (event) => { event.preventDefault(); if (!busy) void save(); },
        }, [
          h('input', {
            key: 'input',
            id: 'mgo-key',
            className: 'mgo-input',
            type: 'password',
            autoComplete: 'new-password',
            spellCheck: false,
            value: key,
            disabled: busy,
            placeholder: configured ? t.placeholderReplace : t.placeholder,
            onChange: (event) => { setKey(event.target.value); setResult(undefined); },
          }),
          h('button', { key: 'save', type: 'submit', className: 'mgo-btn primary', disabled: busy || key.trim() === '' }, busy ? t.saving : t.save),
          configured && !confirmingRemove
            ? h('button', { key: 'remove', type: 'button', className: 'mgo-btn', disabled: busy, onClick: () => setConfirmingRemove(true) }, t.remove)
            : null,
          configured && confirmingRemove
            ? h('button', { key: 'confirm', type: 'button', className: 'mgo-btn danger', disabled: busy, onClick: () => void remove() }, t.removeConfirm)
            : null,
          configured && confirmingRemove
            ? h('button', { key: 'cancel', type: 'button', className: 'mgo-btn', disabled: busy, onClick: () => setConfirmingRemove(false) }, t.cancel)
            : null,
        ]),
        status
          ? h('div', { key: 'status', className: 'mgo-status', role: 'status' }, [
            h('span', { key: 'dot', className: `mgo-dot ${status.tone}` }),
            h('span', { key: 'text' }, status.text),
          ])
          : h('div', { key: 'result', className: `mgo-msg ${result.kind}`, role: result.kind === 'bad' ? 'alert' : 'status' }, result.text),
      ]);
    }

    // ------------------------------------------------------- the plugin's own calls

    /** Call one endpoint of lib/panel.js; a refusal is thrown with its code. */
    const caller = (connection) => async (name, payload = {}) => {
      const result = await connection.rpc.call('/api', `modelgo.${name}`, payload);
      if (!result.ok) throw Object.assign(new Error(result.error?.message ?? ''), { code: String(result.error?.code ?? '').replace('modelgo/', '') });
      return result.value;
    };
    const noKey = (error) => error?.code === 'MISSING_CREDENTIAL';
    const describe = (t, error) => (noKey(error) ? t.needKey : error?.code === 'READ_ONLY' ? t.readOnly : explain(t, error?.message));

    /** Read once on mount and again when `version` moves; answers that arrive late are dropped. */
    function useLoad(call, name, version) {
      const [state, setState] = useState({ busy: true });
      const turn = useRef(0);
      const load = () => {
        const mine = turn.current += 1;
        setState((was) => ({ ...was, busy: true, error: undefined }));
        return call(name).then(
          (value) => { if (mine === turn.current) setState({ busy: false, value }); },
          (error) => { if (mine === turn.current) setState({ busy: false, error }); },
        );
      };
      useEffect(() => { void load(); return () => { turn.current += 1; }; }, [version]);
      return { ...state, load };
    }

    /** What stands in for a section's content while there is none. */
    function Pending({ t, state }) {
      if (!state.error) return h('p', { className: 'mgo-note', role: 'status' }, t.loading);
      if (noKey(state.error)) return h('p', { className: 'mgo-note' }, t.needKey);
      return h('div', { className: 'mgo-row' },
        h('span', { className: 'mgo-msg bad', role: 'alert' }, t.loadFailed(describe(t, state.error))),
        h('button', { type: 'button', className: 'mgo-btn quiet', onClick: () => void state.load() }, t.retry));
    }

    const Message = ({ value }) => (value ? h('div', { className: `mgo-msg ${value.kind}`, role: value.kind === 'bad' ? 'alert' : 'status' }, value.text) : null);

    const tokens = (n) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}K`);

    // -------------------------------------------------------- models in the picker
    function ModelsSection({ t, call, version }) {
      const state = useLoad(call, 'models', version);
      const [draft, setDraft] = useState(undefined);
      const [query, setQuery] = useState('');
      const [renaming, setRenaming] = useState(undefined);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState(undefined);
      const data = state.value;
      const fresh = (from) => ({
        shown: new Set(from.models.filter((m) => m.shown).map((m) => m.id)),
        names: Object.fromEntries(from.models.filter((m) => m.name).map((m) => [m.id, m.name])),
        showNew: from.showNew,
      });
      useEffect(() => { if (data) { setDraft(fresh(data)); setRenaming(undefined); } }, [data]);

      const head = h('div', { className: 'mgo-head' },
        h('h3', { className: 'mgo-title' }, t.modelsTitle),
        data && draft ? h('span', { className: 'mgo-count' }, t.modelsCount(draft.shown.size, data.models.length)) : null);
      if (!data || !draft) return h('section', { className: 'mgo-section' }, head, h(Pending, { t, state }));

      const locked = busy || !data.writable;
      const edit = (change) => { setDraft((was) => ({ ...was, ...change })); setMessage(undefined); };
      const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const label = (m) => draft.names[m.id] || m.defaultName;
      const found = data.models.filter((m) => words.every((w) => `${m.id} ${label(m)}`.toLowerCase().includes(w)));
      const tick = (want) => {
        const shown = new Set(draft.shown);
        for (const m of found) { if (want(m)) shown.add(m.id); else shown.delete(m.id); }
        edit({ shown });
      };
      const key = (d) => JSON.stringify([[...d.shown].sort(), Object.entries(d.names).map(([id, n]) => [id, n.trim()]).filter(([, n]) => n).sort(), d.showNew]);
      const dirty = key(draft) !== key(fresh(data));

      const store = async (payload, text) => {
        setBusy(true);
        setMessage(undefined);
        try {
          await call('saveModels', payload);
          await state.load();
          setMessage({ kind: 'ok', text });
        } catch (error) {
          setMessage({ kind: 'bad', text: t.saveFailed(describe(t, error)) });
        } finally {
          setBusy(false);
        }
      };

      const row = (m) => h('li', { key: m.id, className: 'mgo-item' },
        h('label', null,
          h('input', {
            type: 'checkbox', checked: draft.shown.has(m.id), disabled: locked,
            onChange: (event) => { const shown = new Set(draft.shown); if (event.target.checked) shown.add(m.id); else shown.delete(m.id); edit({ shown }); },
          }),
          h('span', { className: 'mgo-names' },
            h('span', { className: 'mgo-name' },
              h('span', null, label(m)),
              m.recommended ? h('span', { className: 'mgo-tag', title: t.recommendedHint }, t.recommended) : null),
            h('span', { className: 'mgo-id' }, [label(m) === m.id ? null : m.id, t.context(tokens(m.contextWindow)), m.image ? t.vision : null].filter(Boolean).join(' · ')))),
        renaming === m.id
          ? h('input', {
            className: 'mgo-input mgo-text', autoFocus: true, maxLength: 80, disabled: locked, 'aria-label': t.renameFor(m.id),
            placeholder: m.defaultName, value: draft.names[m.id] ?? '',
            onChange: (event) => edit({ names: { ...draft.names, [m.id]: event.target.value } }),
            onBlur: () => setRenaming(undefined),
            // Enter that confirms an input-method candidate is not the end of the edit.
            onKeyDown: (event) => { if ((event.key === 'Enter' && !event.nativeEvent.isComposing) || event.key === 'Escape') setRenaming(undefined); },
          })
          : h('button', { type: 'button', className: 'mgo-btn quiet', disabled: locked, 'aria-label': `${t.rename}: ${m.id}`, onClick: () => setRenaming(m.id) }, t.rename));

      const choice = (value, title, hint) => h('label', { className: 'mgo-choice' },
        h('input', { type: 'radio', name: 'mgo-new-models', checked: draft.showNew === value, disabled: locked, onChange: () => edit({ showNew: value }) }),
        h('span', null, title, h('small', null, hint)));

      return h('section', { className: 'mgo-section' },
        head,
        h('p', { className: 'mgo-note' }, t.modelsHint),
        data.pinned ? h('p', { className: 'mgo-note' }, t.pinned(data.pinned)) : null,
        data.writable ? null : h('p', { className: 'mgo-note warn' }, t.readOnly),
        h('div', { className: 'mgo-row' },
          h('input', { className: 'mgo-input mgo-text', type: 'search', value: query, placeholder: t.search, 'aria-label': t.search, onChange: (event) => setQuery(event.target.value) }),
          h('button', { type: 'button', className: 'mgo-btn', disabled: locked || !found.length, onClick: () => tick(() => true) }, t.tickAll),
          h('button', { type: 'button', className: 'mgo-btn', disabled: locked || !found.length, onClick: () => tick(() => false) }, t.tickNone),
          data.models.some((m) => m.recommended)
            ? h('button', { type: 'button', className: 'mgo-btn', disabled: locked || !found.some((m) => m.recommended), title: t.recommendedHint, onClick: () => tick((m) => m.recommended) }, t.tickRecommended)
            : null),
        found.length ? h('ul', { className: 'mgo-list' }, found.map(row)) : h('p', { className: 'mgo-note' }, t.none),
        // With a list in the config file, what the site adds never arrives here by itself.
        data.pinned ? null : h('fieldset', { className: 'mgo-choices' },
          h('legend', null, t.newModels), choice(true, t.newShow, t.newShowHint), choice(false, t.newHide, t.newHideHint)),
        draft.shown.size ? null : h('p', { className: 'mgo-note warn' }, t.allHidden),
        h('div', { className: 'mgo-row' },
          h('button', {
            type: 'button', className: 'mgo-btn primary', disabled: locked || !dirty,
            onClick: () => void store({ shown: [...draft.shown], names: draft.names, showNew: draft.showNew }, t.modelsSaved),
          }, busy ? t.savingShort : t.saveModels),
          dirty ? h('button', { type: 'button', className: 'mgo-btn', disabled: busy, onClick: () => { setDraft(fresh(data)); setMessage(undefined); } }, t.discard) : null,
          data.untouched ? null : h('button', { type: 'button', className: 'mgo-btn', disabled: locked, onClick: () => void store({ reset: true }, t.modelsReset) }, t.reset)),
        h(Message, { value: message }));
    }

    // ------------------------------------------------------------------ image tool
    function ImageSection({ t, call, version }) {
      const state = useLoad(call, 'image', version);
      const [picked, setPicked] = useState(undefined);
      const [busy, setBusy] = useState(false);
      const [message, setMessage] = useState(undefined);
      const data = state.value;
      // This DSH has no tool registry: there is nothing to switch on.
      if (data && !data.available) return null;
      const model = picked ?? (data?.model || data?.models[0] || '');
      const problem = data?.problem;
      const gone = Boolean(data?.model) && !problem && !data.models.includes(data.model);

      const store = async (next, text) => {
        setBusy(true);
        setMessage(undefined);
        try {
          await call('saveImage', next);
          await state.load();
          setPicked(undefined);
          setMessage({ kind: 'ok', text });
        } catch (error) {
          setMessage({ kind: 'bad', text: t.saveFailed(describe(t, error)) });
        } finally {
          setBusy(false);
        }
      };

      return h('section', { className: 'mgo-section' },
        h('div', { className: 'mgo-switch-row' },
          h('div', null,
            h('h3', { className: 'mgo-title' }, t.imageTitle),
            h('p', { className: 'mgo-note' }, t.imageIntro),
            h('p', { className: 'mgo-note warn', id: 'mgo-image-fee' }, t.imageFee)),
          data ? h('input', {
            type: 'checkbox', role: 'switch', className: 'mgo-switch', 'aria-label': t.imageSwitch, 'aria-describedby': 'mgo-image-fee',
            checked: data.enabled, disabled: busy || Boolean(!data.enabled && (problem || !model || (gone && model === data.model))),
            onChange: (event) => void store({ enabled: event.target.checked, model }, event.target.checked ? t.imageOn : t.imageOff),
          }) : null),
        !data ? h(Pending, { t, state })
          : problem ? h(Pending, { t, state: { error: problem, load: state.load } })
          : !data.models.length && !data.model ? h('p', { className: 'mgo-note' }, t.imageNone)
            : h('div', { className: 'mgo-row' },
              h('label', { className: 'mgo-label', htmlFor: 'mgo-image-model', style: { alignSelf: 'center' } }, t.imageModel),
              h('select', {
                id: 'mgo-image-model', className: 'mgo-select', value: model, disabled: busy,
                onChange: (event) => {
                  const next = event.target.value;
                  setPicked(next);
                  setMessage(undefined);
                  if (data.enabled) void store({ enabled: true, model: next }, t.imageModelSaved);
                },
              },
              gone ? h('option', { value: data.model }, t.imageGone(data.model)) : null,
              data.models.map((id) => h('option', { key: id, value: id }, id)))),
        gone && model === data.model ? h('p', { className: 'mgo-note warn' }, t.imageGoneHint) : null,
        data?.unread ? h('p', { className: 'mgo-note' }, t.imageUnread(data.unread)) : null,
        data ? h('p', { className: 'mgo-note' }, t.imageDir(data.dir)) : null,
        h(Message, { value: message }));
    }

    // ------------------------------------------------------------------ self-check
    const MARKS = { ok: '✓', fail: '✕', warn: '!', skip: '–', off: '–' };

    const copyText = async (text) => {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* not a secure page, or refused */ }
      const area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(area);
      area.select();
      let done = false;
      try { done = document.execCommand('copy'); } catch { /* reported by the caller */ }
      area.remove();
      return done;
    };

    function CheckSection({ t, call, version }) {
      const [state, setState] = useState({});
      const [copied, setCopied] = useState(undefined);
      const turn = useRef(0);
      // A result read with another key no longer describes this setup.
      useEffect(() => { setState({}); setCopied(undefined); return () => { turn.current += 1; }; }, [version]);
      const run = () => {
        const mine = turn.current += 1;
        setCopied(undefined);
        setState({ busy: true });
        call('diagnose').then(
          (value) => { if (mine === turn.current) setState({ value }); },
          (error) => { if (mine === turn.current) setState({ error }); },
        );
      };
      const words = t === ZH ? CHECKS.zh : CHECKS.en;
      const problems = (state.value?.checks ?? []).filter((c) => c.status === 'fail' || c.status === 'warn').length;
      return h('section', { className: 'mgo-section' },
        h('div', { className: 'mgo-switch-row' },
          h('div', null, h('h3', { className: 'mgo-title' }, t.checkTitle), h('p', { className: 'mgo-note' }, t.checkIntro)),
          h('button', { type: 'button', className: 'mgo-btn', disabled: state.busy === true, onClick: run }, state.busy ? t.checkRunning : state.value ? t.checkAgain : t.checkRun)),
        state.error ? h(Message, { value: { kind: 'bad', text: describe(t, state.error) } }) : null,
        state.value ? [
          h('div', { key: 'sum', className: `mgo-msg ${problems ? 'bad' : 'ok'}`, role: 'status' }, problems ? t.checkProblems(problems) : t.checkClean),
          h('ul', { key: 'list', className: 'mgo-checks' }, state.value.checks.map((check) => {
            const [title, results] = words[check.id];
            const [finding, next] = (results[check.code] ?? results.other ?? (() => [check.code]))(check.data);
            return h('li', { key: check.id, className: 'mgo-check' },
              h('span', { className: `mgo-mark ${check.status}`, 'aria-hidden': true }, MARKS[check.status]),
              h('div', null, h('strong', null, title), h('p', null, finding), next ? h('p', { className: 'next' }, next) : null));
          })),
          h('div', { key: 'copy', className: 'mgo-row' },
            h('button', { type: 'button', className: 'mgo-btn', onClick: () => void copyText(state.value.text).then(setCopied) }, copied ? t.copied : t.copy),
            copied === false ? h('span', { className: 'mgo-msg bad', role: 'alert', style: { alignSelf: 'center' } }, t.copyFailed) : null),
          h('details', { key: 'text', ...(copied === false ? { open: true } : {}) }, h('summary', null, t.showReport), h('pre', { className: 'mgo-report' }, state.value.text)),
        ] : null);
    }

    /** The plugin's own page under Plugins: the key field first, so setup finishes where install ended. */
    function ModelGoConfigPage(props) {
      const [version, setVersion] = useState(0);
      const t = strings();
      if (props.view === 'summary') return t.summary;
      const connection = props.modelgo.connection();
      const call = connection && caller(connection);
      return h('div', { className: 'mgo-page' },
        h(ModelGoCard, { modelgo: props.modelgo, onKeyChange: () => setVersion((n) => n + 1) }),
        call ? [
          h(ModelsSection, { key: 'models', t, call, version }),
          h(ImageSection, { key: 'image', t, call, version }),
          h(CheckSection, { key: 'check', t, call, version }),
        ] : null);
    }

    // ------------------------------------------------- images in the conversation
    const SAVED_FILE = /^- (.*?(modelgo-\d{8}-\d{6}-[0-9a-f]{6}-\d\.(?:png|jpg|webp|gif))) \((.*)\)$/gm;

    function Picture({ t, image, openFile }) {
      const [missing, setMissing] = useState(false);
      if (missing) return h('p', null, `${t.imageMissing} ${image.path}`);
      const src = new URL(`api/modelgo.file?name=${encodeURIComponent(image.file)}`, document.baseURI).href;
      return h('figure', { className: 'mgo-figure' },
        h('button', { type: 'button', className: 'mgo-image', title: t.openImage, 'aria-label': t.openImage, onClick: () => openFile?.(image.path) },
          h('img', { src, alt: image.file, onError: () => setMissing(true) })),
        h('figcaption', null,
          h('span', { title: image.path }, `${image.file} · ${image.facts}`),
          h('a', { className: 'mgo-link', href: src, download: image.file }, t.download)));
    }

    const textOf = (content) => (Array.isArray(content) ? content : []).map((part) => (part?.type === 'text' ? part.text : '')).join('\n');
    const savedImages = (text) => [...text.matchAll(SAVED_FILE)].map(([, path, file, facts]) => ({ path, file, facts }));

    const Gallery = ({ t, images, openFile }) => h('div', { className: 'mgo-gallery' }, images.map((image) => h(Picture, { key: image.file, t, image, openFile })));

    /**
     * The pictures each turn made. DSH folds a finished turn's tool calls away,
     * so they are collected here and drawn again under the reply.
     */
    const turnImages = {
      kind: TURN_IMAGES,
      match(event) {
        if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' };
        if (event.type === 'tool/call' && event.data.name === IMAGE_TOOL) return { id: String(event.data.turn), role: 'update' };
        if (event.type === 'tool/result' && event.surfaceOp === 'append') return { id: String(event.data.turn), role: 'update' };
        return null;
      },
      start: (_context, { event }) => ({ turn: event.data.turn, calls: [], images: [] }),
      update({ state }, { event }) {
        if (event.type === 'tool/call') return { ...state, calls: [...state.calls, event.data.callId] };
        const message = event.type === 'tool/result' ? event.data.message : undefined;
        if (!message || message.isError || !state.calls.includes(message.source?.callId)) return state;
        return { ...state, images: [...state.images, ...savedImages(textOf(message.content))] };
      },
      buildLocationData({ state }, scope, previous) {
        if (scope !== 'turn' || !state) return null;
        if (previous?.key === TURN_IMAGES && previous.turn === state.turn && previous.value === state.images) return previous;
        return { kind: 'turn', turn: state.turn, key: TURN_IMAGES, value: state.images };
      },
    };

    function TurnImages({ turn, openFile }) {
      const images = turn?.data?.get(TURN_IMAGES);
      return images?.length ? h('div', { className: 'mgo-tool' }, h(Gallery, { t: strings(), images, openFile })) : null;
    }

    /** One call of the image tool. The files are read from the result's text, which every kind of call records. */
    function ImageToolView({ block, openFile }) {
      const t = strings();
      if (!Array.isArray(block?.content)) return h('div', { className: 'mgo-tool', role: 'status' }, h('p', null, t.drawing));
      const text = textOf(block.content);
      const images = savedImages(text);
      if (block.isError || !images.length) {
        const stopped = /abort/i.test(text) && !/ModelGo/.test(text);
        return h('div', { className: 'mgo-tool' }, h('p', null, stopped ? t.drawStopped : t.drawFailed), stopped ? null : h('p', { className: 'mgo-msg bad' }, text.replace(/^Error: /, '')));
      }
      return h('div', { className: 'mgo-tool' },
        h('p', null, t.drew(images.length)),
        h(Gallery, { t, images, openFile }));
    }

    return {
      inject: ['slots', 'remote', 'remote.credentials', 'remote.llm'],
      apply(ctx) {
        ensureStyles();
        ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
          name: 'settings.models.provider-card',
          key: NS,
          inject: () => ({ modelgo: { remote: ctx.remote } }),
        }, ModelGoCard));
        // Not required: without it the page still has the key field.
        let connection;
        ctx.inject(['connection'], (scope) => {
          if (typeof scope.connection?.rpc?.call !== 'function') return;
          connection = scope.connection;
          scope.effect(() => () => { connection = undefined; });
        });
        // Keyed by package name; a host without the Plugins page simply never asks for it.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: PACKAGE,
          inject: () => ({ modelgo: { remote: ctx.remote, connection: () => connection } }),
        }, ModelGoConfigPage));
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview',
          key: IMAGE_TOOL,
        }, ImageToolView));
        ctx.inject(['uiConversation'], (scope) => {
          if (typeof scope.uiConversation?.events?.register !== 'function') return;
          scope.uiConversation.events.register(turnImages);
          scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
            name: 'conversation.chat.turnTail',
            id: PACKAGE,
          }, TurnImages));
        });
      },
    };
  },
});
