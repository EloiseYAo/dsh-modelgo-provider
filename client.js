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
 * Controls are drawn here with DSH's colour tokens rather than taken from
 * @deepseek-ai/dsh-client-ui-primitives: its exports differ between the DSH
 * versions this plugin supports and are documented as shrinking.
 *
 * Hand-written in the DSH client-module format — no build step.
 */
window.__ModuleLoader__.load({
  id: '@model-go/dsh-modelgo-provider',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;
    // Only for putting a turn's cost into the reply's toolbar; a host without it gets the line below the reply.
    let createPortal;
    try { createPortal = require('react-dom')?.createPortal; } catch { /* not offered */ }

    /** Settings namespace: the profile entry id pinned by cordis.patch.yml. */
    const NS = 'modelgo';
    const PACKAGE = '@model-go/dsh-modelgo-provider';
    /** The provider route and where its key lives. Mirrors lib/sites.js on the Host. */
    const ROUTE = 'modelgo';
    const KEY_REF = 'MODELGO_API_KEY';
    /** The image tool's wire name. Mirrors lib/image-tool.js. */
    const IMAGE_TOOL = 'modelgo_generate_image';
    // The sidebar entry and the main panel it opens share this id.
    const USAGE_PANEL = 'modelgo-usage';
    // The session's "ModelGo" view, next to Chat.
    const SESSION_VIEW = 'modelgo-session';
    const TURN_IMAGES = 'modelgo-images';
    const TURN_COST = 'modelgo-cost';
    const TURN_BLOCKED = 'modelgo-blocked';
    const INBOX = 'modelgo-inbox';
    // The session tab's own fold of the same calls, one node per turn, read without the Chat view.
    const TURN_ROWS = 'modelgo-turns';
    // Peak-hour days as lib/pricing.js resolves them, and their names.
    const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    const ZH_DAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
    const EN_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    /** Days in words: all seven as `all`, a run of three or more as first–last, else listed. */
    const dayNames = (names, days = WEEKDAYS, all, sep, to) => {
      const at = WEEKDAYS.map((d, i) => (days.includes(d) ? i : -1)).filter((i) => i >= 0);
      if (at.length === 7 || !at.length) return all;
      const run = at.length >= 3 && at.at(-1) - at[0] === at.length - 1;
      return run ? `${names[at[0]]}${to}${names[at.at(-1)]}` : at.map((i) => names[i]).join(sep);
    };
    // Tagged so visits from the plugin's "Get a key" link can be told apart on the site.

    /**
     * Vendor marks, each kept in its owner's own colours. Copied from
     * @lobehub/icons-static-svg 1.107.0 (MIT, Copyright (c) 2023 LobeHub; full text
     * in LICENSE-lobe-icons) with titles and sizes removed. The marks belong to
     * their owners and only name whose model a row is. They are drawn as images, so
     * gradient ids in one never meet those in another.
     */
    const LOGOS = {
      claude: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z" fill="#D97757" fill-rule="nonzero"/></svg>',
      gpt: '<svg fill="#000" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>',
      gemini: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="#3186FF"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#gemini-0-_R_0_)"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#gemini-1-_R_0_)"/><path d="M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z" fill="url(#gemini-2-_R_0_)"/><defs><linearGradient gradientUnits="userSpaceOnUse" id="gemini-0-_R_0_" x1="7" x2="11" y1="15.5" y2="12"><stop stop-color="#08B962"/><stop offset="1" stop-color="#08B962" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="gemini-1-_R_0_" x1="8" x2="11.5" y1="5.5" y2="11"><stop stop-color="#F94543"/><stop offset="1" stop-color="#F94543" stop-opacity="0"/></linearGradient><linearGradient gradientUnits="userSpaceOnUse" id="gemini-2-_R_0_" x1="3.5" x2="17.5" y1="13.5" y2="12"><stop stop-color="#FABC12"/><stop offset=".46" stop-color="#FABC12" stop-opacity="0"/></linearGradient></defs></svg>',
      deepseek: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z" fill="#4D6BFE"/></svg>',
      qwen: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M19.713 2.825h-5.907c0-.251-.066-.503-.196-.728L12.819.728A1.46 1.46 0 0 0 11.559 0h-1.58c-.52 0-1 .275-1.26.728l-2.42 4.19a1.45 1.45 0 0 0 0 1.453l.791 1.37c.26.448.74.727 1.26.727h11.36c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-.79-1.37a1.46 1.46 0 0 0-1.26-.728zM.195 9.905l2.951 5.115a1.46 1.46 0 0 0-.531.531l-.791 1.37a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h4.84c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451L5.086 7.083a1.46 1.46 0 0 0-1.26-.728h-1.58c-.52 0-1 .276-1.26.728l-.79 1.37a1.45 1.45 0 0 0 0 1.452m15.888 13.367 2.951-5.115c.217.125.469.196.728.196h1.582c.52 0 1-.275 1.26-.728l.79-1.37a1.45 1.45 0 0 0 0-1.451l-2.42-4.191a1.46 1.46 0 0 0-1.259-.728h-1.582c-.52 0-1 .276-1.259.728l-5.678 9.838a1.45 1.45 0 0 0 0 1.452l.79 1.37c.26.448.74.727 1.26.727h1.582c.52 0 1-.275 1.26-.728z" fill="#082dff"/></svg>',
      glm: '<svg fill="#000" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12.105 2L9.927 4.953H.653L2.83 2h9.276zM23.254 19.048L21.078 22h-9.242l2.174-2.952h9.244zM24 2L9.264 22H0L14.736 2H24z"/></svg>',
      kimi: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M21.846 0a1.923 1.923 0 110 3.846H20.15a.226.226 0 01-.227-.226V1.923C19.923.861 20.784 0 21.846 0z" fill="#1783FF"/><path d="M11.065 11.199l7.257-7.2c.137-.136.06-.41-.116-.41H14.3a.164.164 0 00-.117.051l-7.82 7.756c-.122.12-.302.013-.302-.179V3.82c0-.127-.083-.23-.185-.23H3.186c-.103 0-.186.103-.186.23V19.77c0 .128.083.23.186.23h2.69c.103 0 .186-.102.186-.23v-3.25c0-.069.025-.135.069-.178l2.424-2.406a.158.158 0 01.205-.023l6.484 4.772a7.677 7.677 0 003.453 1.283c.108.012.2-.095.2-.23v-3.06c0-.117-.07-.212-.164-.227a5.028 5.028 0 01-2.027-.807l-5.613-4.064c-.117-.078-.132-.279-.028-.381z" fill="currentColor"/></svg>',
      grok: '<svg fill="currentColor" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815"/></svg>',
      doubao: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M5.31 15.756c.172-3.75 1.883-5.999 2.549-6.739-3.26 2.058-5.425 5.658-6.358 8.308v1.12C1.501 21.513 4.226 24 7.59 24a6.59 6.59 0 002.2-.375c.353-.12.7-.248 1.039-.378.913-.899 1.65-1.91 2.243-2.992-4.877 2.431-7.974.072-7.763-4.5l.002.001z" fill="#1E37FC"/><path d="M22.57 10.283c-1.212-.901-4.109-2.404-7.397-2.8.295 3.792.093 8.766-2.1 12.773a12.782 12.782 0 01-2.244 2.992c3.764-1.448 6.746-3.457 8.596-5.219 2.82-2.683 3.353-5.178 3.361-6.66a2.737 2.737 0 00-.216-1.084v-.002z" fill="#37E1BE"/><path d="M14.303 1.867C12.955.7 11.248 0 9.39 0 7.532 0 5.883.677 4.545 1.807 2.791 3.29 1.627 5.557 1.5 8.125v9.201c.932-2.65 3.097-6.25 6.357-8.307.5-.318 1.025-.595 1.569-.829 1.883-.801 3.878-.932 5.746-.706-.222-2.83-.718-5.002-.87-5.617h.001z" fill="#A569FF"/><path d="M17.305 4.961a199.47 199.47 0 01-1.08-1.094c-.202-.213-.398-.419-.586-.622l-1.333-1.378c.151.615.648 2.786.869 5.617 3.288.395 6.185 1.898 7.396 2.8-1.306-1.275-3.475-3.487-5.266-5.323z" fill="#1E37FC"/></svg>',
      minimax: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="minimax-_R_0_" x1="0%" x2="100.182%" y1="50.057%" y2="50.057%"><stop offset="0%" stop-color="#E2167E"/><stop offset="100%" stop-color="#FE603C"/></linearGradient></defs><path d="M16.278 2c1.156 0 2.093.927 2.093 2.07v12.501a.74.74 0 00.744.709.74.74 0 00.743-.709V9.099a2.06 2.06 0 012.071-2.049A2.06 2.06 0 0124 9.1v6.561a.649.649 0 01-.652.645.649.649 0 01-.653-.645V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v7.472a2.037 2.037 0 01-2.048 2.026 2.037 2.037 0 01-2.048-2.026v-12.5a.785.785 0 00-.788-.753.785.785 0 00-.789.752l-.001 15.904A2.037 2.037 0 0113.441 22a2.037 2.037 0 01-2.048-2.026V18.04c0-.356.292-.645.652-.645.36 0 .652.289.652.645v1.934c0 .263.142.506.372.638.23.131.514.131.744 0a.734.734 0 00.372-.638V4.07c0-1.143.937-2.07 2.093-2.07zm-5.674 0c1.156 0 2.093.927 2.093 2.07v11.523a.648.648 0 01-.652.645.648.648 0 01-.652-.645V4.07a.785.785 0 00-.789-.78.785.785 0 00-.789.78v14.013a2.06 2.06 0 01-2.07 2.048 2.06 2.06 0 01-2.071-2.048V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v3.8a2.06 2.06 0 01-2.071 2.049A2.06 2.06 0 010 12.9v-1.378c0-.357.292-.646.652-.646.36 0 .653.29.653.646V12.9c0 .418.343.757.766.757s.766-.339.766-.757V9.099a2.06 2.06 0 012.07-2.048 2.06 2.06 0 012.071 2.048v8.984c0 .419.343.758.767.758.423 0 .766-.339.766-.758V4.07c0-1.143.937-2.07 2.093-2.07z" fill="url(#minimax-_R_0_)" fill-rule="nonzero"/></svg>',
      mimo: '<svg fill="#ff6900" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M.958 15.936a.459.459 0 01.459.44v2.729a.46.46 0 01-.918 0v-2.729a.459.459 0 01.459-.44zm4.814-2.035a.46.46 0 01.553.45v4.754a.458.458 0 11-.918 0V15.48L3.74 17.202a.462.462 0 01-.655.016.462.462 0 01-.065-.082L.628 14.67a.459.459 0 01.658-.637l2.124 2.187 2.127-2.188a.46.46 0 01.235-.13zm2.068.004a.46.46 0 01.458.445v4.755a.46.46 0 01-.458.458.459.459 0 01-.458-.458V14.35a.459.459 0 01.458-.445zm1.973 2.014a.46.46 0 01.46.457v2.729a.46.46 0 01-.784.324.46.46 0 01-.134-.324v-2.729a.46.46 0 01.458-.458zm.002-2.045a.458.458 0 01.328.157l2.127 2.19 2.125-2.19a.459.459 0 01.784.318v4.756a.46.46 0 01-.455.458.46.46 0 01-.458-.458V15.48l-1.667 1.723a.46.46 0 01-.65.008l-.005-.005c0-.002-.002-.002-.004-.003l-2.455-2.534a.46.46 0 01-.008-.667.461.461 0 01.338-.128zm6.797 1.206a.46.46 0 01.53.651A1.966 1.966 0 0019.81 18.4a.462.462 0 01.623.18.46.46 0 01-.181.624 2.863 2.863 0 01-1.38.353l-.142-.004a2.88 2.88 0 01-2.393-4.263.461.461 0 01.274-.21zm.864-.931a2.884 2.884 0 013.915 3.914.46.46 0 01-.402.24l-.057-.004a.458.458 0 01-.164-.055.46.46 0 01-.182-.622 1.967 1.967 0 00-2.669-2.67.459.459 0 11-.441-.803zM9.59 6.368c1.481 0 1.696 1.202 1.696 1.654v2.648h-.917v-.432c-.26.346-.792.535-1.36.535-.133 0-1.289-.03-1.384-1.136-.082-.932.675-1.61 2.053-1.61h.691c0-.563-.367-.886-.983-.886-.44.013-.864.174-1.2.458l-.36-.664c.484-.379 1.012-.567 1.764-.567zm4.427.1c1.263 0 2.082.97 2.083 2.15 0 1.181-.824 2.154-2.083 2.154-1.26 0-2.084-.972-2.084-2.152 0-1.18.82-2.153 2.084-2.153zm6.801.015c.68 0 1.202.465 1.197 1.548v2.642H21.1V8.29c0-.312-.002-.98-.63-.98s-.628.667-.628.838v2.524h-.89V8.148c0-.17-.001-.838-.63-.838-.628 0-.628.668-.628.98v2.383h-.917v-4.03h.917V7a1.22 1.22 0 01.947-.516c.398 0 .76.193.982.686a1.321 1.321 0 011.195-.686zm-18.093.872l1.457-1.772H5.32L3.311 8.07l2.14 2.602H4.24L2.725 8.796 1.21 10.672H0L2.138 8.07.13 5.583h1.138l1.458 1.772zm4.149 3.317h-.916V6.644h.916v4.028zm16.99 0h-.916V6.644h.916v4.028zM9.925 8.71c-1.055 0-1.359.412-1.326.742.032.329.324.537.757.537a1.013 1.013 0 001.014-.968l.002-.31h-.447zM14.018 7.3c-.663 0-1.184.487-1.184 1.32 0 .832.52 1.32 1.184 1.32.662 0 1.182-.49 1.182-1.32 0-.832-.52-1.32-1.182-1.32zM6.417 5.001a.568.568 0 01.587.582.588.588 0 01-1.175 0A.57.57 0 016.417 5zm16.991 0a.57.57 0 01.592.582.588.588 0 01-1.174 0 .57.57 0 01.357-.542.572.572 0 01.225-.04z"/></svg>',
      step: '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M22.012 0h1.032v.927H24v.968h-.956V3.78h-1.032V1.896h-1.878v-.97h1.878V0zM2.6 12.371V1.87h.969v10.502h-.97zm10.423.66h10.95v.918h-6.208v9.579h-4.742V13.03zM5.629 3.333v12.356H0v4.51h10.386V8L20.859 8l-.003-4.668-15.227.001z" fill="url(#stepfun-_R_0_)" fill-rule="evenodd"/><defs><linearGradient gradientUnits="userSpaceOnUse" id="stepfun-_R_0_" x1="1.646" x2="18.342" y1="1.916" y2="22.091"><stop stop-color="#01A9FF"/><stop offset="1" stop-color="#0160FF"/></linearGradient></defs></svg>',
      amazon: '<svg fill="currentColor" fill-rule="evenodd" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M6.763 11.212c0 .296.032.535.088.71.064.176.144.368.256.576.04.063.056.127.056.183 0 .08-.048.16-.152.24l-.503.335a.383.383 0 01-.208.072c-.08 0-.16-.04-.239-.112a2.47 2.47 0 01-.287-.375 6.18 6.18 0 01-.248-.471c-.622.734-1.405 1.101-2.347 1.101-.67 0-1.205-.191-1.596-.574-.39-.384-.59-.894-.59-1.533 0-.678.24-1.23.726-1.644.487-.415 1.133-.623 1.955-.623.272 0 .551.024.846.064.296.04.6.104.918.176v-.583c0-.607-.127-1.03-.375-1.277-.255-.248-.686-.367-1.3-.367-.28 0-.568.031-.863.103-.295.072-.583.16-.862.272a2.4 2.4 0 01-.28.104.488.488 0 01-.127.023c-.112 0-.168-.08-.168-.247v-.391c0-.128.016-.224.056-.28a.597.597 0 01.224-.167 4.577 4.577 0 011.005-.36 4.84 4.84 0 011.246-.151c.95 0 1.644.216 2.091.647.44.43.662 1.085.662 1.963v2.586h.016zm-3.24 1.214c.263 0 .534-.048.822-.144a1.78 1.78 0 00.758-.51 1.27 1.27 0 00.272-.512c.047-.191.08-.423.08-.694v-.335a6.66 6.66 0 00-.735-.136 6.02 6.02 0 00-.75-.048c-.535 0-.926.104-1.19.32-.263.215-.39.518-.39.917 0 .375.095.655.295.846.191.2.47.296.838.296zm6.41.862c-.144 0-.24-.024-.304-.08-.064-.048-.12-.16-.168-.311L7.586 6.726a1.398 1.398 0 01-.072-.32c0-.128.064-.2.191-.2h.783c.151 0 .255.025.31.08.065.048.113.16.16.312l1.342 5.284 1.245-5.284c.04-.16.088-.264.151-.312a.549.549 0 01.32-.08h.638c.152 0 .256.025.32.08.063.048.12.16.151.312l1.261 5.348 1.381-5.348c.048-.16.104-.264.16-.312a.52.52 0 01.311-.08h.743c.127 0 .2.065.2.2 0 .04-.009.08-.017.128a1.137 1.137 0 01-.056.2l-1.923 6.17c-.048.16-.104.263-.168.311a.51.51 0 01-.303.08h-.687c-.15 0-.255-.024-.32-.08-.063-.056-.119-.16-.15-.32L12.32 7.747l-1.23 5.14c-.04.16-.087.264-.15.32-.065.056-.177.08-.32.08l-.686.001zm10.256.215c-.415 0-.83-.048-1.229-.143-.399-.096-.71-.2-.918-.32-.128-.071-.215-.151-.247-.223a.563.563 0 01-.048-.224v-.407c0-.167.064-.247.183-.247.048 0 .096.008.144.024.048.016.12.048.2.08.271.12.566.215.878.279.32.064.63.096.95.096.502 0 .894-.088 1.165-.264a.86.86 0 00.415-.758.777.777 0 00-.215-.559c-.144-.151-.416-.287-.807-.415l-1.157-.36c-.583-.183-1.014-.454-1.277-.813a1.902 1.902 0 01-.4-1.158c0-.335.073-.63.216-.886.144-.255.335-.479.575-.654.24-.184.51-.32.83-.415.32-.096.655-.136 1.006-.136.175 0 .36.008.535.032.183.024.35.056.518.088.16.04.312.08.455.127.144.048.256.096.336.144a.69.69 0 01.24.2.43.43 0 01.071.263v.375c0 .168-.064.256-.184.256a.83.83 0 01-.303-.096 3.652 3.652 0 00-1.532-.311c-.455 0-.815.071-1.062.223-.248.152-.375.383-.375.71 0 .224.08.416.24.567.16.152.454.304.877.44l1.134.358c.574.184.99.44 1.237.767.247.327.367.702.367 1.117 0 .343-.072.655-.207.926a2.157 2.157 0 01-.583.703c-.248.2-.543.343-.886.447-.36.111-.734.167-1.142.167z"/><path d="M.378 15.475c3.384 1.963 7.56 3.153 11.877 3.153 2.914 0 6.114-.607 9.06-1.852.44-.2.814.287.383.607-2.626 1.94-6.442 2.969-9.722 2.969-4.598 0-8.74-1.7-11.87-4.526-.247-.223-.024-.527.272-.351zm23.531-.2c.287.36-.08 2.826-1.485 4.007-.215.184-.423.088-.327-.151l.175-.439c.343-.88.802-2.198.52-2.555-.336-.43-2.22-.207-3.074-.103-.255.032-.295-.192-.063-.36 1.5-1.053 3.967-.75 4.254-.399z" fill="#F90"/></svg>',
    };

    /** Model series in the order the page lists them: key, name (Chinese, English), and the ids that belong. */
    const FAMILIES = [
      ['claude', ['Claude'], /^claude/i],
      ['gpt', ['GPT'], /^(gpt|chatgpt|codex|o\d)/i],
      ['gemini', ['Gemini'], /^(gemini|gemma)/i],
      ['deepseek', ['DeepSeek'], /^deepseek/i],
      ['qwen', ['Qwen'], /^(qwen|qwq|qvq)/i],
      ['glm', ['GLM'], /^(chat)?glm/i],
      ['kimi', ['Kimi'], /^(kimi|moonshot)/i],
      ['grok', ['Grok'], /^grok/i],
      ['doubao', ['豆包', 'Doubao'], /^(doubao|seed|dola)/i],
      ['minimax', ['MiniMax'], /^minimax/i],
      ['mimo', ['MiMo'], /^mimo/i],
      ['step', ['阶跃星辰', 'StepFun'], /^step/i],
      ['amazon', ['Amazon'], /^(amazon|nova)/i],
      ['typesafe', ['TypeSafe'], /^jev-/i],
    ].map(([key, names, match]) => ({ key, names, match }));
    const OTHER = { key: 'other', names: ['其他', 'Other'] };
    const familyOf = (id) => FAMILIES.find((family) => family.match.test(id.replace(/^.*\//, ''))) ?? OTHER;

    const billingEmail = 'feedback@modelgo.com';
    const billingLink = h('a', { key: 'billing-email', className: 'mgo-link', href: `mailto:${billingEmail}` }, billingEmail);
    const ZH = {
      connect: '连接 ModelGo',
      connected: '已连接',
      overview: '用量概览',
      sessionCount: (n) => `共 ${n.toLocaleString()} 个会话`,
      choose: '选择模型',
      trend: '用量趋势',
      mix: '模型分布',
      moreStats: '更多统计',
      connectionDetails: '接入信息',
      usageHelp: '调用后，你可以在这里查看 Token 用量和估算费用。',
      welcome: '已连接，开始第一次对话吧',
      startHint: '选择一个 ModelGo 模型并发送消息。',
      byTokens: '按 Token',
      byCost: '按费用',
      byCalls: '按调用次数',

      ready: (n) => `${n} 个可用模型`,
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
      network: '无法连接 ModelGo，请检查网络后重试。',
      notSaved: (m) => `密钥没有保存：${m}`,
      notRemoved: (m) => `密钥没有移除：${m}`,
      storedBroken: (m) => `已保存的密钥无法读取模型列表：${m}`,
      saved: (n) => (n === null ? '已保存。' : `已保存，可用 ${n} 个模型。`),
      savedEmpty: '已保存，但这个密钥目前没有可用的对话模型。请在 ModelGo 控制台检查它的模型权限。',
      removed: '密钥已移除。',
      refused: 'DSH 拒绝了这次操作。',
      summary: '在这里粘贴 ModelGo 密钥即可使用。',
      replaceKey: '更换密钥',
      console: '控制台',
      newTab: '（在新标签页打开）',
      connection: '连接状态',
      connOk: '正常',
      connBad: '异常',
      connWait: '检查中…',
      shownLabel: '选择器里显示',
      shownOf: (n) => `/ ${n} 个模型`,
      available: '可用模型',
      tabs: 'ModelGo 设置',
      tabModels: '模型管理',
      tabImage: '图像生成',
      tabUsage: '用量统计',
      tabInsight: '会话洞察',
      insight: {
        title: '会话概览', intro: '涵盖所有服务商的 DSH 会话，数据仅在本机处理。',
        reading: (done, total) => `正在统计会话（${done} / ${total}），当前显示部分数据。`,
        left: (large, failed, bad) => [large ? `${large} 个会话日志超出大小限制` : null, failed ? `${failed} 个会话日志读取失败` : null, bad ? `${bad} 条记录损坏` : null].filter(Boolean).join('，') + '，相关数据未纳入统计。',
        unsupported: '当前 DSH 版本不支持读取会话日志，请升级后重试。',
        listFailed: '会话列表加载失败，请刷新重试。',
        unavailable: '当前环境无法读取会话数据。',
        offTitle: '会话洞察已关闭', offText: '已停止读取会话日志和记录对照价格。', offDone: '已删除本地统计数据和对照价格。', turnOn: '开启会话洞察', turnOff: '关闭会话洞察', locked: '当前配置为只读。请在配置文件中修改 insight.enabled。',
        none: '所选时段暂无数据。', noSessions: '暂无会话记录。首次调用后将显示用量和耗时。',
        justNow: '刚刚', ago: { minute: (n) => `${n} 分钟前`, hour: (n) => `${n} 小时前`, day: (n) => `${n} 天前` },
        sessionsAll: '会话数', sessionsSub: (n) => `子 Agent ${n} 个`, sessionsN: (n) => `${n} 个会话`,
        tokenUse: 'Token 用量', cost: '估算费用', priced: (a, b) => `已计价 ${a.toLocaleString()}/${b.toLocaleString()} 次`,
        toolTime: (d) => `工具耗时 ${d}`,
        exclusions: '未计入统计的记录', noUsage: (n) => `未返回用量 ${n.toLocaleString()} 次`, interrupted: (n) => `失败或中断 ${n.toLocaleString()} 次`, unmatchedShort: (n) => `未匹配计费记录 ${n.toLocaleString()} 条`,
        unmatched: (n) => `${n.toLocaleString()} 条 ModelGo 计费记录未匹配到会话调用，仅计入「用量统计」。`,
        costRule: 'ModelGo 调用费用取自本地用量记录。其他服务商按调用时已核实的厂商官方价估算。',
        tokensSub: (i, o) => `输入 ${i} · 输出 ${o}`,
        calls: '模型调用次数', callsSub: (own, other) => `ModelGo ${own} 次 · 其他 ${other} 次`,
        hit: '缓存命中率', hitSub: (n) => `缓存读取 ${n} Token`,
        turns: '对话轮数', turnsSub: (steps, asks) => `${steps} 步 · 用户消息 ${asks} 条`,
        toolRuns: '工具调用次数', toolRunsSub: (bad) => `失败 ${bad} 次`,
        active: '累计耗时', activeSub: (stopped, failed) => `中断 ${stopped} 轮 · 失败 ${failed} 轮`,
        first: '平均首字延迟', firstSub: '仅统计有首字记录的调用',
        unmetered: (calls, tries) => `${[calls ? `${calls.toLocaleString()} 次调用未返回用量` : null, tries ? `${tries.toLocaleString()} 次请求失败或中断` : null].filter(Boolean).join('，')}，未计入用量。`,
        save: '改用 ModelGo 预计节省', saveMore: '改用 ModelGo 预计增加的费用', saveNone: 'ModelGo 费用对比',
        saveLine: (a, b) => `厂商官方价 ≈ ${a} · ModelGo ≈ ${b}`, saveCalls: (n) => `${n.toLocaleString()} 次调用`,
        saveAllOwn: '所选时段的调用均来自 ModelGo，暂无其他服务商可供对比。', saveNoCalls: '所选时段暂无其他服务商的调用。', saveNothing: '暂无可对比的调用。',
        saveGo: '管理 API 密钥', saveBasis: '估算说明',
        saveBasisText: '按其他服务商的 Token 用量，分别以调用时的厂商官方价和 ModelGo 价格估算费用。仅对比已核实官方价的模型，按币种分别统计。实际费用以服务商账单为准。服务商及本地调用依据名称和 DSH 当前配置的地址识别，配置变更可能影响归类。',
        saveSince: (time) => `对照价格自 ${time} 起记录，此前的调用不参与对比。`, saveNoPrices: '暂无历史价格。获取价格后将对比后续调用。', savePricingOff: '费用估算已关闭，暂不提供价格对比。',
        noFigure: { model: (n) => `官方价未核实 ${n.toLocaleString()} 次`, time: (n) => `缺少历史价格 ${n.toLocaleString()} 次`, rule: (n) => `计价规则不一致 ${n.toLocaleString()} 次`, empty: (n) => `缺少 Token 用量 ${n.toLocaleString()} 次`, local: (n) => `本地或内网调用 ${n.toLocaleString()} 次` },
        excludedCalls: (n) => `${n.toLocaleString()} 次未参与对比`,
        ownCost: (amount, calls) => `同期 ModelGo · 已计价 ${calls.toLocaleString()} 次 · ${amount}`,
        colModel: '模型', colOfficial: '厂商官方价', colModelgo: 'ModelGo', colDifference: '预估差额', colSaved: '节省', colSavedMore: (x) => `增加 ≈ ${x}`,
        bySide: '按服务商', byFlow: '按输入输出', own: 'ModelGo', other: '其他服务商',
        who: '用量分布', dims: { providers: '服务商', models: '模型', projects: '项目' },
        onModelgo: '费用对比',
        usage: '用量趋势', usageHint: '悬停或按左右方向键查看各时段的用量与费用。', costKey: '费用（仅含已计价调用）', costKeyIn: (currency, high) => `费用 ${currency}${high ? `（最高 ${high}，独立刻度）` : '（右侧刻度）'}`, costKeyNone: '费用：暂无已计价调用',
        activity: '会话活动', daily: '每日 Token', dailySessions: '每日会话数', dayHint: '选择日期可查看当日用量和会话。', clearDay: (day) => `清除日期筛选 ${day}`,
        parts: 'Token 构成', partsNote: '输入 Token 按各类上下文的大小分摊，输出 Token 按推理、正文和工具参数分摊。总量以服务商记录为准，重复输入按次累计。',
        cats: { system: '系统提示词', tools: '工具定义', user: '用户消息', inject: '注入内容', skill: '技能注入', calls: '工具调用', think: '模型思考', reply: '模型回复', other: '未归类', assistant: '助手消息', result: '工具结果' },
        time: '耗时分布', timeNote: '并行工具耗时去重，不含等待用户回复的时间。', waited: (d) => `等待用户回复 ${d}（未计入）`, timeNames: { wait: '模型等待', think: '模型思考', text: '生成回复', args: '工具参数', tools: '工具执行', rest: '其他开销' }, times: (n) => `${n.toLocaleString()}\u00a0次`, blocks: (n) => `${n.toLocaleString()}\u00a0段`, speed: '输出速度',
        projects: '项目分布', noProjects: '暂无项目记录。', projectSum: (n, x) => `全部时间 ${n} 个项目 · ${x}`, noProject: '未关联项目',
        skills: '技能加载', noSkills: '暂无技能加载记录。', skillSum: (n, x) => `全部时间 ${n} 个技能 · ${x} 次`, findSkill: '搜索技能', byCount: '次数', byLast: '最近',
        tools: '工具调用', noTools: '暂无工具调用记录。', toolSum: (n, x) => `全部时间 ${n} 个工具 · ${x} 次`,
        commands: '命令执行', noCommands: '暂无命令执行记录。', programSum: (n, x) => `全部时间 ${n} 个程序 · ${x} 次`, lastUsed: (time) => `最近一次 ${time}`,
        bad: (n) => `${n.toLocaleString()} 次失败`, rankHint: '以下四项涵盖全部时间，选择条目可筛选相关会话。',
        showAll: (n) => `显示全部 ${n} 项`, showLess: '收起', cut: (n) => `还有 ${n.toLocaleString()} 项没有列出`,
        sessionView: '会话视图', listView: '列表视图', cardView: '卡片视图',
        list: '会话明细', filtered: (name) => `筛选条件 · ${name}`, filteredProject: (name) => `项目 · ${name}`, filteredModel: (name) => `模型 · ${name}`, clearFilter: '清除筛选',
        search: '搜索标题、目录或最后消息', sort: '排序', sorts: { last: '最近更新', tokens: 'Token 总用量', context: '当前上下文', saved: '节省金额降序' },
        noMatch: '暂无匹配的会话。', noMatchRow: '暂无匹配的内容。', countOf: (a, b) => `${a} / ${b}`, agents: (n) => `${n} 个子 Agent`, prev: '上一页', next: '下一页', pageOf: (a, b) => `第 ${a} / ${b} 页`,
        turnsSteps: (a, b) => `${a} 轮 ${b} 步`, tokensAll: 'Token 总用量', costAll: '估算总费用', lastSaid: '最后消息',
        back: '返回会话洞察', open: '打开会话', gone: '会话日志已不存在。', openHint: '查看会话详情', noTitle: '未命名会话', tabs: '页面', tabContext: '上下文',
        stats: '用量概览', execution: '执行记录', io: '消息与文件', team: '智能体协作', otherOnes: '其他',
        byStep: '分步明细', agentTotal: '合计（含子 Agent）', sessionScope: '仅统计当前 Agent',
        now: '当前上下文', nowNote: '用量取自最近一次模型输入，占比按内容长度估算。', ofWindow: (w) => `/ ${w} Token`, used: '已用', noItems: '暂无内容。',
        steps: '上下文时间线', stepsCut: (n) => `已省略前 ${n} 步。`, noSteps: '暂无模型请求记录。', view: '显示方式', views: { dna: '占比', fit: '自适应', overview: '总览' }, metric: '指标曲线', metricNone: '隐藏曲线', metrics: { ms: '耗时', speed: '输出速度', hit: '缓存命中率' },
        per: '粒度', perStep: '步骤', perTurn: '轮次', mode: '数值', full: '全量', delta: '增量', stepAt: (turn, step) => `第 ${turn} 轮第 ${step} 步`, stepOf: (turn, step, n) => `第 ${turn} 轮第 ${step} 步（共 ${n} 步）`, turnAt: (turn) => `第 ${turn} 轮`, longest: '耗时最长', growth: '新增上下文最多',
        actual: '实际', output: '输出', cache: '缓存', took: '耗时', firstOut: '首字', input: '输入', reply: '回复', kinds: { user: '用户', text: '正文', reasoning: '思考', call: '调用工具', schema: '参数格式' },
        browser: '上下文浏览器', request: '请求记录', current: '当前', nextRequest: '下一次请求', compare: '对比基准', vsStep: '上一步', vsTurn: '上一轮', map: '面积图', sized: (n) => `合计 ≈ ${n}`, items: (n) => `${n.toLocaleString()} 项`, itemsCut: (n) => `已省略 ${n} 条较早记录。`, others: (n) => `其余 ${n} 项`, noChange: '无变化。', new1: '新增', gone1: '已移除',
        prefix: '前缀', suffix: '后缀', sections: (n) => `共 ${n} 段，按系统提示词占比显示`,
        textNone: '没有文字内容。', textCut: (n) => `后面还有 ${n} 个字没有显示`, textUnread: '日志超出读取上限，未找到对应内容。', textOver: '内容超出读取上限，仅显示部分结果。', lastUnread: '日志超出读取上限', lastFailed: '读取失败', unopened: 'DSH 已重启，请刷新以重新加载内容。',
        events: '上下文事件', noEvents: '暂无事件记录。', eventNames: { inject: '上下文注入', skill: '载入技能', compaction: '压缩上下文', prune: '剪枝', plan: '计划模式', 'goal-create': '创建目标', 'goal-complete': '完成目标', todo: '更新待办', agent: '创建子 Agent', task: '团队任务', message: '团队消息', model: '切换模型', ask: '向你提问' }, eventShort: { inject: '注入', compaction: '压缩', prune: '剪枝', model: '切换模型' },
        compacted: (n) => `摘要替换 ${n} 条消息`, planOn: '进入', planOff: '退出', todoDone: (a, b) => `完成 ${a} / ${b}`, taskNames: { pending: '待处理', in_progress: '进行中', completed: '已完成', deleted: '已删除' },
        files: '文件活动', filesN: (n) => `${n} 个文件`, noFiles: '暂无文件读写记录。', read: '读取', write: '写入', searched: '搜索', image: '图片', findPath: '搜索文件路径', fileSorts: { count: '按次数', lines: '按行数', last: '最近更新', path: '按路径', name: '按文件名' }, agent: 'Agent', allAgents: '全部 Agent',
        summary: '摘要', runsN: '运行记录', ranFor: '合计耗时', notable: '执行概况', slowest: '耗时最长', mostFailed: '失败最多', programs: '程序', newest: '最新', findCommand: '搜索命令', slow: '慢', background: '后台', command: '命令', outputOf: '输出', exit: (n) => `退出码 ${n}`, ok: '成功', failed: '失败', commandNote: '命令及输出按需读取，不另行保存。慢命令耗时 ≥ 10 秒。',
        teamNote: '按时间查看各 Agent 的活跃时段、任务委派与消息记录。', agentsN: 'Agent', agentN: (n) => `子 Agent ${n}`, running: '运行中', work: '工作项', messages: '消息', lead: '主控', mate: '成员', sub: '子 Agent', outside: '其他会话', currentOne: '当前',
        agentsCut: (n) => `另有 ${n} 个 Agent 未显示。`, unread: (n) => `${n} 个 Agent 的日志读取失败，仅显示汇总数据。`, agentsPartial: (n) => `${n} 个 Agent 的日志超出读取上限，仅显示部分内容。`, agentsSkipped: (n) => `已达读取上限，另有 ${n} 个 Agent 仅显示汇总数据。`, agentsAndSteps: (a, b) => `${a} 个 Agent · ${b} 步`,
        teamTime: '协作时间线', teamTimeNote: '按活跃时段统计各 Agent 的上下文增量，旗标标注任务委派与反馈。', worked: (d) => `活跃 ${d}`, mineGrew: '当前 Agent 新增', othersGrew: '其他 Agent 新增', peak: (n) => `峰值 ${n}`, growKeys: '左右方向键选时间段，Esc 取消', startedOne: (name) => `委派 ${name}`, reported: (name) => `${name} 回报`,
        teamTokens: '总 Token 用量', total: '累计', minuteAt: (x) => `${x} 新增`, minuteNote: '所选时段各 Agent 的上下文增量。',
        graph: 'Agent 网络', graphNote: '悬停查看委派关系，点击查看上下文。', stoppedOne: '已停', graphAbove: (n) => `浅色节点表示已停止的上级 Agent（${n} 个）。`, stepsN: (n) => `${n} 步`,
        lanes: '跨 Agent 协作', lanesNote: (a, b) => `${a} 条记录 · ${b} 条泳道`, earliest: '最早', findAgent: '搜索 Agent', noTalks: '各 Agent 之间没有消息。', talks: { delegation: '委派', relay: '消息', mailbox: '邮箱', settled: '回报' }, talkKinds: { message: '消息', settled: '回报', delegation: '委派' },
        tasksTitle: '协作任务', workN: (a, b) => `${a} / ${b} 个工作项`, findTask: '搜索工作项', noTasks: '没有协作任务。', sharedTask: '团队任务', idle: '空闲', waitsFor: (n) => `依赖 ${n} 个未完成任务`,
        inspector: '事件检查', shownOf: (a, b) => `显示 ${a} / ${b}`, showMore: (n, left) => `再显示 ${n} 条（还有 ${left} 条）`, findTalk: '搜索事件', openAgent: '查看上下文', sender: '发送方', receiver: '接收方', inLog: (name, seq) => `记录在 ${name} 的会话日志，序号 ${seq}`, settledNote: '此记录由 DSH 在子 Agent 结束运行时生成。', teamFiles: '团队文件活动',
        sizeNote: '≈ 表示估算值，约 4 个字符折合 1 Token。原文按需读取，不另行保存。', partial: '日志超出读取上限，仅显示部分记录。',
        privacy: '会话日志仅在本机处理。本地保存统计数据、时间、模型与工具名称、技能名、程序名和项目路径。对话、命令及提示词原文仅在查看时读取，不另行保存。',
        clear: '清空洞察统计', clearSure: '确认清空', cancel: '取消', cleared: '统计数据已清空。原始会话日志已保留，再次打开时将重新统计。', clearFailed: (code) => `清空失败（${code}），请稍后重试。`,
        sessionOpen: '上下文洞察', sessionOff: '请在 ModelGo 的「会话洞察」中开启统计。', days: (d, h) => `${d} 天 ${h} 小时`, hours: (h, m) => `${h} 小时 ${m} 分`, minutes: (m, s) => `${m} 分 ${s} 秒`,
      },
      tabSetup: '开始使用',
      keyInUse: '正在用的密钥',
      keyUnset: '未设置',
      keySet: '已设置',
      keyFromEnv: '来自环境变量',
      topup: '去充值',
      balance: '账户余额',
      balanceLow: '账户余额不足，请充值后重试。',
      balanceArrears: '账户已欠费，请充值结清。',
      canSpend: '密钥可用额度',
      quotaHint: '受账户余额和密钥限额影响；如果在「安全护栏」里设了预算，也受剩余预算影响。',
      noLimit: '不限',
      noKeyLimit: '未设限额',
      tinyDebt: (v) => `欠款不足 ${v}`,
      sharedLabel: '共享预算',
      sharedUsed: '已用尽',
      sharedFree: '未用尽',
      sharedUnknown: '未知',
      sharedNotice: '空间或成员预算已用尽，付费调用已暂停。请联系空间管理员。',
      stuck: (names) => `${names}已用尽，充值不会增加可用额度。`,
      stuckUnknown: (v) => `密钥可用额度为 ${v}，请在控制台核查额度限制。`,
      lastSeen: (text) => `上次状态 · ${text}`,
      keyNoBalance: '团队密钥无法查看账户余额。余额不足时，调用仍可能失败。',
      fundsTitle: '账户余额与密钥额度',
      fundsTitleTeam: '密钥额度与共享预算',
      fundsDetails: '额度明细',
      fundsName: '密钥名称',
      fundsUsed: '已用',
      fundsReset: (time) => `${time} 重置`,
      limitKey: '密钥限额',
      budgetNames: { guardrail_total: '空间总预算', per_member: '成员预算', per_api_key: '密钥预算' },
      budgetOther: '预算',
      amountLeft: (v) => `剩余 ${v}`,
      amountOver: (v) => `超出 ${v}`,
      period: (unit, n) => (n === 1 ? { hour: '每小时', day: '每天', week: '每周', month: '每月' }[unit] : `每 ${n} ${{ hour: '小时', day: '天', week: '周', month: '个月' }[unit]}`),
      fundsAsOf: (when) => `更新于 ${when} · 金额为估算值，未计入进行中的调用`,
      fundsStale: (when) => `更新失败，当前显示 ${when} 的数据。`,
      blocked: {
        billing_insufficient: 'ModelGo 账户余额不足，这次调用没有成功。充值后点“重试”；用的是团队的密钥时，请联系管理员充值。',
        api_key_limit_reached: '这把密钥的限额已用完，这次调用没有成功。可以在 ModelGo 控制台调高限额，或等限额重置后重试。',
        key_budget_limit_reached: '这把密钥的预算已用完，这次调用没有成功。请调高预算，或等预算重置后重试。',
        workspace_budget_limit_reached: '所在空间的预算已用完，这次调用没有成功。请联系空间管理员，处理后再重试。',
        member_budget_limit_reached: '你在这个空间的成员预算已用完，这次调用没有成功。请联系空间管理员，处理后再重试。',
      },
      blockedByHand: 'ModelGo 账户余额不足，这次调用没有成功。充值后，在输入框里再发一次消息继续；用的是团队的密钥时，请联系管理员充值。',
      blockedRetry: '重试（发一条“继续”）',
      blockedQueued: '已有排队中的消息，这里不再发送。',
      blockedRetrySays: '继续',
      blockedRetrying: '正在重试…',
      blockedNoTurn: 'DSH 已经收到“继续”，但没有开始新的一轮，可能是那条消息被删掉了。再点重试也不会再发，请在输入框里自己发一条消息继续。',
      blockedInQueue: 'DSH 已经收到“继续”，还在排队。可以在输入框上方处理排队的消息，或在输入框里自己发一条消息。',
      blockedRetryFailed: '没能确认重试是否发出。可以再点一次“重试”，不会重复发送；还是不行，就在输入框里再发一次消息。',
      imageTopup: '充值后，在对话里再说一次要画什么。',
      enterKey: '填写密钥',
      setupConsole: 'ModelGo 控制台',
      setupSteps: (link) => [['在 ', link, ' 创建一个 API 密钥（以 mgk_ 开头）。'], '粘贴到下面，点“验证并保存”。', '回到对话，在模型选择器里选 ModelGo 的模型。'],
      promo: ['最高省 70%（相对厂商官方价）', '一个 Key 用 100+ 模型', '兼容 OpenAI · Anthropic · Gemini 等协议', 'SLA 99.5%'],
      promoLabel: 'ModelGo 的优势',
      loading: '正在读取…',
      retry: '重试',
      needKey: '保存 API 密钥后可用。',
      saveFailed: (m) => `没有保存：${m}`,
      loadFailed: (m) => `读取失败：${m}`,
      readOnly: '当前 DSH 不允许在这里修改配置。',

      modelsCount: (a, b) => `显示 ${a} / ${b}`,
      modelsHint: '模型显示设置仅影响模型选择器，不影响现有会话的正常使用。隐藏模型后，当前会话仍可继续调用该模型。',
      modelsHintLabel: '模型可见性说明',
      pinned: (n) => `配置文件的 sites.modelgo.models 指定了 ${n} 个模型，这里只能在它们当中选择；站点新上的模型要先加进配置文件。`,
      search: '搜索模型',
      filters: '筛选',
      filterAll: '全部',
      moreFilters: '更多筛选',
      filterHidden: '隐藏模型',
      hiddenHint: '已从会话的模型选择器中隐藏',
      filterUnlisted: '广场未收录',
      unlistedHint: '当前密钥可用，但模型广场未列出',
      unlistedTag: '未在模型广场展示',
      unlistedNote: '这些模型未在模型广场展示，默认不列出。需要的话在这里打开，就会出现在选择器里。',
      unlistedFound: (n) => `另有 ${n} 个匹配的模型未在模型广场展示。`,
      unlistedLook: '查看',
      filterDiscount: '折扣',
      sortDiscount: '按折扣排序',
      sortDiscountHint: '折扣从大到小排成一列，不分系列',
      priceAbout: '价格说明',
      pricedOf: (a, b) => `${a} / ${b} 个模型有价格`,
      priceRead: (when) => `读取于 ${when}`,
      priceHiddenRead: (when) => `模型广场未列出模型的价格读取时间 ${when}`,
      peakChip: '高峰',
      peakChipRate: (rate) => `高峰 ×${rate}`,
      priceTieredHint: '按上下文长度分档计价，点开看各档价格',
      groupAll: '本组全开 / 全关',
      groupSwitch: (name) => `显示 ${name} 的全部模型`,
      modelSwitch: (id) => `在选择器里显示 ${id}`,
      none: '没有匹配的模型。',
      noModels: '这个密钥目前没有可用的对话模型。请在 ModelGo 控制台检查它的模型权限。',
      tickAll: '全部显示',
      tickNone: '全部隐藏',
      tickRecommended: '只留推荐',
      recommended: '推荐',
      recommendedHint: '入选「场景推荐」的模型。推荐标记不影响显示设置。',
      byUse: '场景推荐',
      byUseMetric: (use) => use === 'code' ? '编程评分' : '对话评分',
      byUseEstimate: (use) => use === 'chat' || use === 'bulk' ? '折算价 / 百万' : '单任务成本',
      byUseUnit: '输入 / 输出 · 每百万 Token',
      byUseDetails: '推荐说明',
      byUseName: { code: '编程开发', chat: '通用对话', long: '长文分析', vision: '视觉理解', bulk: '经济优选' },
      byUsePosition: { best: '性能优先', balanced: '综合均衡', budget: '成本优先' },
      byUseBasis: {
        code: '依据编程排行评分与单任务成本推荐。',
        chat: '依据对话评分与折算单价推荐，仅纳入 30 秒内完成回答的模型。',
        long: '参考对话评分与单任务成本，仅推荐支持至少 100 万 Token 上下文且长输入不加价的模型。',
        bulk: '参考对话评分，折算单价不超过每百万 Token 0.50 美元。',
        vision: '依据对话评分与单任务成本，推荐支持图片输入且厂商明确标注视觉理解能力的模型。',
      },
      byUseLevels: '「性能优先」侧重评分，「综合均衡」兼顾评分与成本，「成本优先」侧重每美元得分。',
      byUseRules: '筛选规则',
      byUseThresholds: '以最高分模型为基准，其余两类的成本至少降低三分之一。综合均衡要求评分达到最高分的 80%，优先选择高分模型。成本优先要求达到 70%，优先选择每美元得分高的模型。',
      byUseReasoning: '按各模型得分最高的推理档位比较，新会话不自动设置档位。',
      byUseBlend: '折算单价按每百万 Token 计算，输入与输出比例为 3∶1。',
      byUseChecked: (date) => `数据核对日期 ${date}`,
      byUseRanking: '查看ModelGo模型排行',
      // One line a card, from the figures of the list; `use` is the scene, `top` whether this is its best.
      byUseScore: (use, top, score, topScore) => {
        const said = `${use === 'code' ? '编程' : '对话'}排行 ${score} 分`;
        const among = { chat: '30 秒内答完的里面', long: '符合条件的里面', bulk: '低价模型里', vision: '符合条件的里面' }[use] ?? '';
        return top ? `${said}，${among}最高` : `${said}${topScore ? `（${use === 'chat' ? '30 秒内' : use === 'bulk' ? among : ''}最高 ${topScore}）` : ''}`;
      },
      byUseCost: (use, cost) => (use === 'chat' || use === 'bulk' ? `折算价约 $${cost}` : `单个任务约 $${cost}`),
      byUseLess: (n) => `比最高分那款低 ${n}%`,
      byUseHard: '适合留给难题',
      byUseWhy: (parts) => `${parts.join('；')}。`,
      byUseJoin: '，',
      byUseContext: (n) => `上下文 ${n}`,
      byUseFlat: '超长不加价',
      byUseFrom: (n) => `输入 ${n} 起加价`,
      byUseOver: (n) => `输入超过 ${n} 后加价`,
      byUsePeak: (rate) => (rate ? `高峰时段价格 ×${rate}` : '高峰时段加价'),
      vision: '图片输入',
      rename: '改名',
      renameFor: (id) => `${id} 的显示名称`,
      modelIO: (text, image) => `输入：${image ? (text ? '文本、图片' : '图片') : '文本'} · 输出：文本`,
      context: (n) => `上下文 ${n}`,
      newModels: '新模型默认显示设置',
      newShow: '自动显示',
      newShowHint: '新模型上线后，自动添加至模型选择器。',
      newHide: '默认隐藏',
      newHideHint: '新模型上线后，需在模型管理中手动开启显示。',
      freshTag: '新',
      freshTagHint: 'ModelGo 最近上线的模型',
      filterFresh: '新上线',
      freshImage: '去生图页',
      freshImagesLine: (n, ids) => `另有 ${n} 个新上线的生图模型：${ids.join('、')}`,
      freshMark: (n) => `新 ${n}`,
      freshMarkLabel: (n) => `${n} 个新上线的模型`,
      freshSetting: '新模型上线提醒',
      freshSettingHint: '新模型上线时，在侧边栏 ModelGo 入口显示新增数量。访问模型管理页面后，提醒自动清除。关闭此功能不影响「新」标识及「新上线」筛选。',
      allHidden: '所有模型都关掉了，选择器里不会出现 ModelGo。',
      reset: '恢复默认',

      imageTitle: '对话生图',
      imageFee: '按张或按 Token 计费，具体单价见 ModelGo 官网。',
      artHint: '点击卡片查看示例提示词，任意生图模型均可使用。',
      artDefault: '当前生图模型  ',
      artHistory: '生成历史',
      backImages: '返回模型',
      folder: '打开文件夹',
      folderFail: '无法打开文件夹，请使用上方路径查看图片。',
      reloadImages: '刷新',
      noHistory: '还没有图片。在对话中生成的图片会保存在这里。',
      earlierPage: '上一页',
      laterPage: '下一页',
      closeImage: '关闭',
      artScenes: ['创意设计', '写实摄影', '文字海报', '极速生成'],
      artExample: '示例提示词',
      artDraft: '将示例填入新会话，发送前可编辑',
      artEnable: '请先开启对话生图',
      artFail: '请手动复制提示词到新会话。',
      artCopy: '复制提示词',
      artFrom: ' 起',
      artUnit: '按张计费的模型显示单张价格。按 Token 计费的模型依次显示每百万文本输入和图片输出 Token 的价格。',
      artPrompts: [
        '画一张太空旅行插画，紫色星环围绕漂浮的玻璃花园，远处有一艘白色飞船。',
        '生成一张清晨的高山湖泊照片，薄雾贴着水面，暖阳照亮远处的雪峰，胶片质感。',
        '设计一张橙色音乐节海报，标题为「日落现场」，用米白色粗体字搭配黑胶唱片。',
        '画一张极简风格的蓝色闪电图标，圆润的立体造型，浅蓝背景，柔和投影。',
      ],
      imagePerM: '每百万 token，输入 / 输出',
      imagePerImage: ' / 张',
      imageSwitch: '生图工具',
      imageStateOn: '已开启',
      imageStateOff: '未开启',
      imageShort: '生图',
      imageModel: '生图模型',
      artVendor: '厂商',
      artPrice: '价格',
      artDiscount: '折扣',
      artPricing: '计费说明',
      artSearch: '搜索模型或厂商',
      imageNone: '这个密钥目前没有可用的生图模型。请在 ModelGo 控制台检查它的模型权限。',
      imageGone: (id) => `${id}（站点已不提供）`,
      imageGoneHint: '选中的生图模型已不可用，请换一个。',
      imageUnread: (n) => `有 ${n} 个模型的信息没读到，列表可能不全。`,
      imageDir: (d) => `图片保存在 ${d}`,

      checkSection: '连接自检与更新',
      checkSectionSub: '检查密钥、网络和模型，查看插件版本，开关自动更新',
      checkOpen: '连接自检',
      checkTitle: '一键自检',
      checkIntro: '检测 API 密钥、网络连接、模型配置及插件版本。自检过程不调用模型，不产生费用。',
      checkRun: '开始自检',
      checkAgain: '重新自检',
      checkRunning: '检查中…',
      checkClean: '一切正常',
      checkProblems: (n) => `有 ${n} 项需要处理`,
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

      costNote: '费用按 ModelGo 官网定价估算，实际金额以 ModelGo 账单为准。',
      usageEntry: 'ModelGo',
      usageIntro: '本机通过 ModelGo 发起的调用、Token 用量及估算费用。',
      usageNote: '费用按 ModelGo 官网定价估算，实际金额以 ModelGo 账单为准。',
      usageEst: '按 ModelGo 官网定价估算',
      rangeToday: '今天',
      range7d: '近 7 天',
      range30d: '近 30 天',
      rangeAll: '全部',
      rangeCustom: '自选',
      usageFrom: '开始日期',
      usageTo: '结束日期',
      usageCustomNote: (days, min) => `本地保留近 ${days} 天的用量记录，最早可选日期为 ${min}。`,
      usageCustomOut: (min, max) => `请选择 ${min} 至 ${max} 范围内的日期。`,
      usageTiming: '调用性能',
      usageTimingNote: '耗时包含本机与 ModelGo 之间的网络传输时间。延迟、总耗时和输出速度仅统计正常完成的调用。输出速度按首次输出后的生成时长计算。失败率为失败次数占已计时调用的比例，中断不计为失败。',
      usageFirst: '平均首字延迟',
      usageTotal: '平均总耗时',
      usageSpeed: '输出速度',
      usageFail: '失败率',
      usageFailSub: (failed, aborted) => `${failed.toLocaleString()} 次失败${aborted ? ` · ${aborted.toLocaleString()} 次中断` : ''}`,
      usageTimingModels: '模型性能',
      usageColFirstP50: '首字延迟 P50',
      usageColFirstP95: '首字延迟 P95',
      usageColFirstAvg: '平均首字延迟',
      usageFirstRange: '首字延迟',
      usageColCalls: '调用次数',
      usageUntimed: (n) => `${n.toLocaleString()} 次调用缺少耗时记录，未纳入性能统计。`,
      usageTimingNone: '所选时段暂无耗时数据。',
      phasesTitle: '响应耗时构成',
      phaseNames: { wait: '首字等待', reasoning: '模型推理', text: '文本生成', toolArgs: '工具参数生成', other: '其他' },
      phasesNote: (n) => `基于 ${n.toLocaleString()} 次正常完成且有分阶段记录的调用，按累计耗时计算占比，不含工具执行时间。`,
      phasesReasoning: (n, tokens) => `${n.toLocaleString()} 次调用共返回 ${tokens} 个推理 Token。`,
      inputsTitle: '输入 Token 构成',
      inputsSessionCache: (n, rate) => `本会话中，纳入构成统计的 ${n} 次调用的缓存命中率为 ${rate}。`,
      inputsSource: '输入来源',
      inputsShare: '用量占比',
      inputsTokens: '估算 Token 数',
      inputsTotal: '合计',
      usageCovered: (n, total) => `已统计 ${n.toLocaleString()} / ${total.toLocaleString()} 次调用`,
      inputsSince: (since) => `仅统计有输入且具备构成数据的调用，最早记录于 ${since}。`,
      inputsCostPartly: (calls, priced, currency) => `费用仅含 ${priced.toLocaleString()} / ${calls.toLocaleString()} 次调用的 ${currency} 记录。`,
      inputsSubtotal: '费用小计',
      inputsNoCost: '暂无输入费用记录',
      inputsNoCostCurrency: (currency) => `暂无 ${currency} 输入费用记录`,
      inputsMethod: '每次调用按内容长度估算占比，再分摊输入 Token（含缓存读写）和当次记录的输入费用。缓存命中率仅按整体统计。',
      inputsPricing: '缺少缓存写入价时按输入价估算。读取缓存时若无读取价，该次费用不计入。',
      inputsCache: (rate) => `缓存命中率 ${rate}`,
      inputsNone: '所选时段暂无输入构成数据。',
      inputsNoneSession: '本会话暂无输入构成数据。',
      inputNames: { sp: '系统提示词', td: '工具定义', um: '用户消息', sk: '技能内容', ij: '附加上下文', tr: '工具结果', th: '历史推理', ar: '历史回复与调用', un: '未分类' },
      inputHints: {
        sp: 'DSH 系统提示词',
        td: '已启用工具和 MCP 服务的名称、说明及参数格式',
        um: '用户输入、重试和补充回答，含图片',
        sk: '用户或模型加载的技能正文',
        ij: 'DSH 附加的工作区说明、技能目录、环境信息、任务提醒及上下文摘要等',
        tr: '文件读取、命令执行、搜索等工具的返回内容',
        th: '历史对话中的模型推理内容',
        ar: '历史对话中的模型回复和工具调用参数',
        un: '无法识别类型的消息或内容块',
      },
      inputTips: {
        tr: '建议限定文件读取范围，精简工具返回内容。',
        td: '建议停用闲置工具或 MCP 服务，减少随请求发送的工具定义。',
        sk: '技能正文会保留在上下文中，建议在任务结束后新建会话。',
        ar: '建议在切换任务时新建会话，减少历史消息占用。',
      },
      usageColLatency: '耗时',
      usageLatencyTitle: (first, total) => `首字 ${first} · 总耗时 ${total}`,
      usageOutcome: { error: '失败', aborted: '中断' },
      usageRange: '时间范围',
      usageSessionsN: '会话',
      usageCalls: '调用',
      usageCallsN: (n) => `${n.toLocaleString()} 次调用`,
      usageInput: '输入',
      usageOutput: '输出',
      usageCacheRead: '缓存读',
      usageCacheWrite: '缓存写',
      usageTokens: 'Token',
      usageCost: '估算费用',
      usageCostSub: (n) => (n ? `${n} 次调用缺少定价，未计入估算` : '按 ModelGo 官网定价'),
      usageHit: '缓存命中',
      usageHitSub: '缓存读 ÷ 全部输入',
      usageSaved: '缓存省下',
      usageSavedSub: '同等用量按普通输入单价计算的费用减去缓存读取费用。',
      usageUnpriced: (n) => `${n} 次调用缺少定价，未计入估算`,
      usageNoPrice: '未定价',
      usageNoEstimate: '暂时无法估算',
      usageCatalogDown: '价格目录暂不可用，仅统计 Token 用量。实际金额以 ModelGo 账单为准。',
      usageUnpricedDown: (n) => `价格目录暂不可用，${n} 次调用未计入`,
      sessionFromAnswers: '本地暂无用量记录。费用按已加载的会话记录和当前价格估算，暂无耗时数据。',
      sessionExtra: (n, amount) => `另有 ${n} 次调用缺少本地记录，未计入汇总${amount ? `，按当前价格估算约为 ${amount}` : ''}。`,
      sessionTurnNow: '未匹配记录，按当前价格估算',
      sessionUnsure: (n) => `${n} 次调用无法匹配本地记录。汇总以本地记录为准，相关轮次按当前价格估算。`,
      usageNoPriceSub: (models) => `${models} 暂无公开定价，仅统计 Token 用量。实际金额以 ModelGo 账单为准。`,
      usageBill: '查看账单',
      usageSavedNone: '缺少定价数据，无法估算缓存节省金额。',
      usageSavedNoNow: '缺少当前定价，无法估算缓存节省金额。',
      usageSavedSome: (n) => `${n} 次调用缺少当前定价，未计入估算`,
      usageHitFact: (p) => `缓存命中率 ${p}`,
      usageChart: '范围用量',
      usageChartTokens: 'Token',
      usageChartCost: '估算费用',
      chartTotal: '总 Token',
      chartDirect: '非缓存输入',
      usageActivity: 'Token 活动',
      activityModes: (weeks) => ({ daily: '每天', weekly: '每周', cumulative: `${weeks} 周累计` }),
      activityMissing: '无可用记录',
      activityPeriod: (weeks, from, to, sessions) => `近 ${weeks} 周（${from} 至 ${to}），不随上方时间范围变化。浅灰色表示无可用记录，蓝色越明显，${sessions ? '会话' : 'Token'} 越多。`,
      usageDistribution: '用量分布',
      usageVendors: '模型系列',
      usageModels: '模型',
      usageShare: (by) => (by === 'cost' ? '费用占比' : 'Token 占比'),
      usageRules: '长上下文与高峰时段计费',
      usageTierCalls: '长上下文',
      usagePeakCalls: '高峰时段',
      usageExtra: '较基础价增加',
      usageExtraNone: (n) => `${n} 次缺少定价`,
      usageUnpricedShort: (n) => `${n} 次未定价`,
      usageRulesNoPrice: '缺少定价数据，暂无法判断计费档位。',
      usageRulesSome: (n) => `已定价调用均按基础价计费，另有 ${n} 次调用缺少定价。`,
      usagePurpose: { 'session-title': '生成标题', compaction: '压缩上下文' },
      usageRulesNone: '所选时段内均按基础价计费。',
      usageProjects: '项目',
      usageNoProject: '未关联项目',
      usageSessions: '会话明细',
      usageLast: '最近调用',
      usageSessionsOf: (shown, all) => `最近 ${shown} 条，共 ${all} 条`,
      usageNoSession: '非会话调用',
      usageUntitled: '未命名会话',
      usageRecent: '最近调用',
      usageRecentMore: (n) => `展开剩余 ${n} 条`,
      usageRecentLess: '收起',
      usageColTime: '时间',
      usageColModel: '模型',
      usageColCost: '估算',
      usageNewSession: '新建会话',
      sessionTab: 'ModelGo',
      sessionTitle: '本会话用量',
      sessionSettings: '设置',
      sessionSettingsTitle: '打开侧边栏的 ModelGo 页面',
      sessionTurns: '轮次费用',
      sessionTurnCol: '轮次',
      sessionTurn: (n) => `第 ${n} 轮`,
      sessionTurnSaved: (v) => `比官方价省 ${v}`,
      sessionTurnMore: (v) => `比官方价多花 ${v}`,
      sessionHit: '缓存命中率',
      sessionFirst: '平均首字',
      sessionTotal: '平均耗时',
      sessionCompare: '官方价对比',
      sessionSaveScope: (n, left) => `按本会话全部留存记录统计，${n} 次调用可对比${left ? `，${left} 次缺少可比价格，未纳入对比` : ''}。`,
      usageSessionsScope: '按所选时段统计',
      sessionTurnNoCompare: '暂无对照',
      sessionTurnsLoaded: '仅统计已加载的轮次。',
      sessionTurnsWait: '打开“对话”页签后即可查看各轮费用。',
      sessionTurnsReading: '正在加载会话轮次…',
      sessionTurnsOlder: '已加载的轮次中暂无 ModelGo 调用。可在“对话”页签向上滚动，加载更早的轮次。',
      sessionModels: '模型用量',
      sessionEmpty: '本会话暂无 ModelGo 调用记录。使用 ModelGo 模型发送消息后，即可查看用量明细。',
      sessionAux: '包含标题生成、上下文压缩等辅助调用。',
      usageNone: '这段时间没有调用。',
      usageOff: '费用估算已关闭（配置项 pricing.enabled），不记录用量。',
      usageRefresh: '刷新',
      usageClear: '清空记录',
      usageClearSure: '确认清空全部记录',
      usageClearCancel: '取消',
      usageCleared: '记录已清空。',
      usageClearFailed: (code) => `没能清空记录（${code}），稍后再试。`,
      usageUnwritten: (n) => `有 ${n} 次调用还没写入用量文件（磁盘或权限问题）：这里显示了，换个窗口或重启后就看不到；能写入后会补上。`,
      usageKept: (n, days) => `本机已保存 ${n.toLocaleString()} 条记录，保留最近 ${days} 天，最多 5 万条。不存储对话内容或密钥。`,
      usageFields: '记录字段包括调用时间、会话 ID、模型、Token 用量及输入构成估算、费用及币种、可用的官方定价对照、耗时和错误类别。',
      usageFieldsTitle: '记录字段',
      usageFile: '存储路径',
      costSaving: ['相较于模型厂商官方定价，ModelGo 最高可节省 70% 的调用成本。如有计费疑问，请联系 ', billingLink, '。'],
      costOff: '费用估算已关闭（配置项 pricing.enabled）。',
      costSourceOfficial: 'ModelGo 官网价格目录',
      costSourceCustom: '自定义目录',
      costSourceOpen: '在浏览器打开 ModelGo 官网的模型与价格页',
      costRefresh: '重新读取价格',
      costTier: '按上下文分档',
      colon: '：',
      updLabel: 'ModelGo 插件更新',
      updFloatNote: '更新期间 ModelGo 会从页面上暂时消失，装好后自动回来。通常一两分钟，网络慢时更久。请不要退出 DSH：中途退出，ModelGo 会处于被卸载的状态，需要重新安装。',
      updElapsed: (s) => (s < 60 ? `已用 ${s} 秒` : `已用 ${Math.floor(s / 60)} 分 ${s % 60} 秒`),
      updPreparing: '确认新版本',
      updFloatReplacing: '停下当前版本，再安装新版本',
      updWhy: {
        network: '原因：连接 npm 源时网络出错。', timeout: '原因：npm 源太久没有响应。',
        'no-matching-version': '原因：下载用的 npm 源上缺少需要的版本，可能还没同步，过一会儿再试。',
        'not-found': '原因：npm 源上找不到要下载的一个包（ModelGo 或它的依赖）。',
        'disk-full': '原因：磁盘空间不足，清理后再试。', permission: '原因：没有权限写入 DSH 的插件目录。',
        integrity: '原因：下载的文件没有通过校验，过一会儿再试。', 'pnpm-missing': '原因：DSH 找不到它用来安装插件的 pnpm。',
      },
      updHide: '收起',
      updCommand: '也可以先退出 DSH，在终端运行下面的命令，再打开 DSH：',
      updWasInterrupted: (to, auto, now) => `上次${auto ? '自动' : ''}更新到 v${to} 没有完成：更新途中 DSH 被关闭了。现在运行的是 v${now}。`,
      updWaiting: (to) => `更新到 v${to} 的结果待确认：还没有收到 DSH 的回答，它可能仍在安装。请不要退出 DSH，稍后到「插件」页确认 ModelGo 的版本。`,
      updAwaitRuns: (v) => `v${v} 已经在运行，还在等 DSH 确认更新结果。`,
      updAwaitNote: '请不要退出 DSH，稍后在这里查看结果。',
      updAvailable: (v) => `ModelGo 插件有新版本 v${v}`,
      updRetry: '上次没能更新到这个版本。',
      updNow: '更新',
      updNowLabel: (v) => `把 ModelGo 插件更新到 v${v}`,
      updConfirm: (from, to, live) => (live
        ? `将从 v${from} 更新到 v${to}。DSH 会先停下 ModelGo 再装新版本，进行中的 ModelGo 对话可能被打断；装不上时 DSH 会尝试装回 v${from}，但不能保证成功。通常一两分钟，网络慢时更久；完成前请不要退出 DSH。`
        : `将从 v${from} 更新到 v${to}。DSH 会把新版本装在当前版本旁边，重启 DSH 后生效，不会停下正在运行的对话。`),
      updConfirmGo: '确认更新',
      updCancel: '取消',
      updOldHost: (v) => `ModelGo 插件有新版本 v${v}。这个版本的 DSH 不能直接更新插件：请在「插件」页卸载 ModelGo，再重新安装。`,
      updElsewhere: (v) => `ModelGo 插件有新版本 v${v}，请到「插件」页的 ModelGo 详情里更新。`,
      updRunning: (v) => `正在更新到 v${v}`,
      updRunningAuto: (v, live) => (live ? `正在自动更新到 v${v}，期间 ModelGo 会短暂停止。` : `正在自动更新到 v${v}。`),
      updStep: { checking: '检查新版本', removing: '停下当前版本', installing: '安装新版本', restoring: '没有装上，正在装回原版本' },
      updApplied: (v) => `已更新到 v${v}，新版本已经开始运行。`,
      updRestart: (v) => `已安装 v${v}，重启 DSH 后生效。`,
      updOverridden: (v) => `已安装 v${v}。它是否运行由更高优先级的配置决定，请到「插件」页查看。`,
      updRestored: (to, from) => `没能更新到 v${to}，DSH 已装回 v${from}，可以照常使用。`,
      updReinstalled: (to, from) => `没能更新到 v${to}。DSH 重新装了 v${from}，但可能要重启 DSH 或到「插件」页确认后才会运行。`,
      updUnchecked: '现在查不到版本信息，请稍后再试。',
      updRestartFirst: '有一个已装好的版本要重启 DSH 后才生效，请先重启 DSH。',
      updBroken: (to) => `没能更新到 v${to}，原版本也没能装回，ModelGo 可能已从「插件」页消失。请点「插件」页的「添加插件」重新安装 @model-go/dsh-modelgo-provider，装好后打开开关。`,
      updFailed: (to, from) => `没能更新到 v${to}，什么都没有改动，当前的 v${from} 照常使用。`,
      updStopped: (to) => `没能更新到 v${to}：DSH 停下了 ModelGo，但没能完成更新，ModelGo 现在是停用的，文件也可能已被删掉。请到「插件」页：列表里有 ModelGo 就打开它的开关；没有就点「添加插件」重新安装 @model-go/dsh-modelgo-provider，装好后打开开关。`,
      updUnknown: (to) => `没能确认更新到 v${to} 的结果，DSH 可能仍在安装。请不要退出 DSH，稍后到「插件」页确认 ModelGo 的版本和是否启用。`,
      updStale: '可更新的版本有变化，请再看一下再更新。',
      updWasStopped: (to, auto) => `${auto ? '自动更新' : '更新'}到 v${to} 没有完成：DSH 停下了 ModelGo，但没能完成更新，ModelGo 现在是停用的，文件也可能已被删掉。请到「插件」页：列表里有 ModelGo 就打开它的开关；没有就点「添加插件」重新安装 @model-go/dsh-modelgo-provider，装好后打开开关。`,
      updWasBroken: (to, auto) => `${auto ? '自动更新' : '更新'}到 v${to} 没有完成，原版本也没能装回，ModelGo 可能已从「插件」页消失。请点「插件」页的「添加插件」重新安装 @model-go/dsh-modelgo-provider，装好后打开开关。`,
      updWasFailed: (to, auto, now) => `上次${auto ? '自动' : ''}更新到 v${to} 没有成功，现在运行的是 v${now}。`,
      updWasUnknown: (to, auto, now) => `没能确认${auto ? '自动' : ''}更新到 v${to} 的结果，现在运行的是 v${now}。`,
      updWasReinstalled: (to, auto, from) => `${auto ? '自动更新' : '更新'}到 v${to} 没有成功。DSH 重新装了 v${from}，但可能要重启 DSH 或到「插件」页确认后才会运行。`,
      updAutoBroken: '这个 DSH 的实时重载和插件预期的不一致，自动更新暂不可用；有新版本时请点“更新”。',
      updRestartShort: (v) => `v${v} 重启 DSH 后生效`,
      updNeedRight: '只有能管理这台 DSH 插件的人可以改这项设置。',
      updLost: '与 DSH 的连接中断，无法确认更新结果，DSH 可能仍在安装。请不要退出 DSH，稍后到「插件」页确认 ModelGo 的版本和是否启用。',
      updBusy: '上一次更新还没有回话，现在不能再开始一次。请不要退出 DSH，稍后再看。',
      updUnanswered: '上一次更新还没有回话，等 DSH 答复后才能再更新。请不要退出 DSH。',
      updUnsaved: '没能开始更新：更新记录写不进磁盘。什么都没有改动，请检查磁盘空间和权限后再试。',
      updDoneAuto: (v) => `已自动更新到 v${v}。`,
      updDone: (v) => `已更新到 v${v}。`,
      updClose: '关闭',
      updSetting: '自动更新',
      updSettingHint: '开启后，DSH 将在空闲时自动安装发布已满 24 小时的插件版本。关闭后，仅显示更新提示，需手动安装。',
      updRulesLabel: '自动更新说明',
      updRules: [
        '仅在无活跃会话且最近 10 分钟内无 ModelGo 请求时执行更新。',
        '更新期间插件将暂时不可用，通常持续 1–2 分钟，部分请求可能需要重试。',
        '未启用热重载时，需重启 DSH 使更新生效。',
      ],
      updTitle: '插件更新',
      updVersion: (v) => `当前版本 v${v}`,
      updLatest: (v) => `可以更新到 v${v}`,
      updUpToDate: '已是最新版本',
      updSoon: (v) => `v${v} 刚发布，满一小时后可以更新`,
      updChecked: (when) => `上次检查：${when}`,
      updCheckFailed: '上次没能检查新版本，稍后会再试。',
      updCheckNow: '立即检查',
      updChecking: '正在检查…',
      updNoAuto: '这个版本的 DSH 不支持插件自动更新，有新版本时只在这里提示。',
      costPeak: '高峰时段',
      peakNow: (end) => `至 ${end}`,
      peakZone: (zone, end) => `${zone} 时间 ${end} 结束`,
      peakInfo: '高峰计费说明',
      peakOff: (input, output) => `输入 ${input} · 输出 ${output}`,
      peakPrices: (input, output) => `每百万 Token 输入 ${input} · 输出 ${output}`,
      peakSwitch: '切换并设为默认',
      peakSwitchTo: (name) => `切换到 ${name} 并设为新会话默认模型`,
      peakSwitched: (name) => `已切换至 ${name}，下条消息生效。新会话默认使用该模型。`,
      peakCapability: '模型能力可能有所差异。',
      peakSwitchFailed: '切换失败，请在模型选择器中重试。',
      peakBasis: '按 ModelGo 当前输入、输出单价对比，实际费用以账单为准。',
      peakMute: '本时段内所有会话不再提示',
      peakSetting: '高峰计费提醒',
      peakSettingHint: '在输入框上方显示高峰计费倍率、结束时间及价格更低的备选模型。',
      peakNeedsPricing: '启用费用估算后可使用高峰计费提醒。',
      peakMuted: (end) => `已静音至 ${end}`,
      peakResume: '取消静音',
      peakClose: '关闭提示',
      costPeakZone: (z, days) => `（${dayNames(ZH_DAYS, days, '每天', '、', '至')}，${z}）`,
      zoneBeijing: '北京时间',
      zoneNamed: (z) => `${z} 时间`,
      costReadFailed: '读不到官网价格目录，请检查网络后重试。',
      costRefreshFailed: (why) => `重新读取价格失败（${why}），仍按上次读到的价格显示。`,
      costReadFailedCustom: (host) => `读不到价格目录（${host}），请检查网络和 pricing.catalogURL 后重试。`,
      costFailDetail: (code, status, host) => ['详情', code, status ? `HTTP ${status}` : '', host].filter(Boolean).join(' · '),
      costReason: { per_call: '按次计费', non_text: '图片 / 视频 / 语音等，不按 token 计费', no_price: '官网没有给出价格', bad: '价格数据不完整', unlisted: '官网目录里没有这个模型' },
      costKeyless: '还没保存密钥，这里列的是官网目录里的全部模型。',
      costListFailed: '暂时读不到你的模型列表，这里列的是官网目录里的全部模型。',
      costEstimate: '本轮估算费用',
      costTurn: (v) => `本轮 ${v}`,
      costSession: (v) => `会话累计 ${v}`,
      costLoaded: (v) => `已加载部分累计 ${v}`,
      costMissing: (n) => `${n} 次调用无价格`,
      costEarlierMissing: (n) => `（之前 ${n} 次无价格，未计入）`,
      costInput: '未缓存输入',
      costDetail: (n) => `调用明细（${n} 次）`,
      costRow: (i, c, o, w) => `输入 ${i} · 缓存读 ${c}${w ? ` · 缓存写 ${w}` : ''} · 输出 ${o}`,
      costNoPrice: '无价格',
      priceCell: (i, o) => `${i} / ${o}`,
      priceTitle: (i, o, c) => `每百万 token：输入 ${i}，输出 ${o}，缓存读 ${c}`,
      priceTiered: '分档',
    };
    const EN = {
      connect: 'Connect ModelGo',
      connected: 'Connected',
      overview: 'Overview',
      sessionCount: (n) => `${n.toLocaleString()} ${n === 1 ? 'session' : 'sessions'}`,
      choose: 'Choose models',
      trend: 'Usage trend',
      mix: 'Model mix',
      moreStats: 'More statistics',
      connectionDetails: 'Connection details',
      usageHelp: 'Token usage and cost estimates will appear here.',
      welcome: 'Send a message to get started',
      startHint: 'Pick a ModelGo model in a conversation.',
      byTokens: 'By tokens',
      byCost: 'By cost',
      byCalls: 'By calls',

      ready: (n) => `${n} ${n === 1 ? 'model' : 'models'} available`,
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
      network: 'Could not reach ModelGo. Check your network and try again.',
      notSaved: (m) => `The key was not saved: ${m}`,
      notRemoved: (m) => `The key was not removed: ${m}`,
      storedBroken: (m) => `The saved key cannot read the model list: ${m}`,
      saved: (n) => (n === null ? 'Saved.' : `Saved — ${n} models available.`),
      savedEmpty: 'Saved, but this key has no chat models available yet. Check its model permissions in the ModelGo console.',
      removed: 'Key removed.',
      refused: 'DSH refused this operation.',
      summary: 'Paste your ModelGo key here to start.',
      replaceKey: 'Replace key',
      console: 'Console',
      newTab: ' (opens in a new tab)',
      connection: 'Connection',
      connOk: 'Working',
      connBad: 'Problem',
      connWait: 'Checking…',
      shownLabel: 'Shown in the picker',
      shownOf: (n) => `of ${n} models`,
      available: 'Models available',
      tabs: 'ModelGo settings',
      tabModels: 'Models',
      tabImage: 'Images',
      tabUsage: 'Usage',
      tabInsight: 'Insight',
      insight: {
        title: 'Session overview', intro: 'All DSH sessions on this device, across providers. Data is processed locally.',
        reading: (done, total) => `Reading session logs in the background: ${done} of ${total}. What is read so far is shown.`,
        left: (large, failed, bad) => [large ? `${large} ${large === 1 ? 'session log is' : 'session logs are'} too large and not counted` : null, failed ? `${failed} ${failed === 1 ? 'session log' : 'session logs'} could not be read and ${failed === 1 ? 'is' : 'are'} not counted` : null, bad ? `${bad} damaged ${bad === 1 ? 'record was' : 'records were'} skipped` : null].filter(Boolean).join('; ') + '.',
        unsupported: 'This version of DSH does not offer its session logs, so there is nothing to show. Update DSH and open this tab again.',
        listFailed: 'The list of sessions could not be read. Choose Refresh to try again.',
        unavailable: 'There is no session data to read here.',
        offTitle: 'Insight is off', offText: 'While it is off, no session log is read and no prices to compare with are noted.', offDone: 'Turned off. The figures and prices kept have been deleted.', turnOn: 'Turn Insight on', turnOff: 'Turn Insight off', locked: 'The configuration is read-only. Change insight.enabled in it instead.',
        none: 'No sessions in this period.', noSessions: 'No sessions yet. Once you have talked to a model, this page shows the tokens and time each session took.',
        justNow: 'just now', ago: { minute: (n) => `${n} min ago`, hour: (n) => `${n} h ago`, day: (n) => `${n} ${n === 1 ? 'day' : 'days'} ago` },
        sessionsAll: 'All sessions', sessionsSub: (n) => (n ? `and ${n} ${n === 1 ? 'subagent' : 'subagents'}` : 'no subagents'), sessionsN: (n) => `${n} ${n === 1 ? 'session' : 'sessions'}`,
        tokenUse: 'Tokens used', cost: 'Estimated cost', priced: (a, b) => `${a.toLocaleString()} of ${b.toLocaleString()} calls priced`,
        toolTime: (d) => `Tool time ${d}`,
        exclusions: 'Excluded records', noUsage: (n) => `No usage data: ${n.toLocaleString()}`, interrupted: (n) => `Failed or interrupted: ${n.toLocaleString()}`, unmatchedShort: (n) => `Unmatched charges: ${n.toLocaleString()}`,
        unmatched: (n) => `${n.toLocaleString()} more ModelGo usage ${n === 1 ? 'record has a cost but matches' : 'records have a cost but match'} no call in the session logs (a title being made, or a call cut off, for example), and ${n === 1 ? 'is' : 'are'} not in the estimated cost. The Usage tab has ${n === 1 ? 'it' : 'them'}.`,
        costRule: 'Cost covers only models whose official price has been checked, at the vendor\'s official price at the time of the call; ModelGo calls use the estimate in the usage record.',
        tokensSub: (i, o) => `${i} in · ${o} out`,
        calls: 'Model calls', callsSub: (own, other) => `${own} on ModelGo · ${other} elsewhere`,
        hit: 'Cache hits', hitSub: (n) => `${n} read from cache`,
        turns: 'Turns', turnsSub: (steps, asks) => `${steps} ${steps === '1' ? 'step' : 'steps'} · ${asks} ${asks === '1' ? 'message' : 'messages'} from you`,
        toolRuns: 'Tool calls', toolRunsSub: (bad) => (bad ? `${bad} failed` : 'none failed'),
        active: 'Total duration', activeSub: (stopped, failed) => (stopped || failed ? `${stopped} stopped · ${failed} failed` : 'all turns added up'),
        first: 'Avg. first token latency', firstSub: 'Calls with timing data',
        unmetered: (calls, tries) => `Usage not counted: ${[calls ? `${calls.toLocaleString()} ${calls === 1 ? 'call' : 'calls'} that reported no usage` : null, tries ? `${tries.toLocaleString()} failed or interrupted ${tries === 1 ? 'attempt' : 'attempts'}` : null].filter(Boolean).join(', ')}.`,
        save: 'Estimated savings with ModelGo', saveMore: 'Estimated increase with ModelGo', saveNone: 'ModelGo cost comparison',
        saveLine: (a, b) => `Official price ≈ ${a}, ModelGo ≈ ${b}`, saveCalls: (n) => `${n.toLocaleString()} ${n === 1 ? 'call' : 'calls'}`,
        saveAllOwn: 'Every model call in this period went through ModelGo, so there is nothing to compare.', saveNoCalls: 'No calls to other providers in this period.', saveNothing: 'No comparable calls for this period.',
        saveGo: 'Manage API keys', saveBasis: 'Estimation method',
        saveBasisText: 'Calls to other providers are estimated using verified official and ModelGo prices at the time of each call. Currencies are reported separately. Actual charges may vary. Provider names and current DSH endpoints determine which calls are local or use ModelGo. Configuration changes may affect classification.',
        saveSince: (time) => `Prices to compare with are kept from ${time} on. Earlier calls have no price of their time and are left out.`, saveNoPrices: 'No prices to compare with yet. Once the price list has been read, new calls can be compared.', savePricingOff: 'Cost estimates are off, so there are no prices to compare with and no amount is given.',
        noFigure: { model: (n) => `${n.toLocaleString()} on models without a checked official price`, time: (n) => `${n.toLocaleString()} without historical prices`, rule: (n) => `${n.toLocaleString()} priced in a way that cannot be compared`, empty: (n) => `${n.toLocaleString()} that reported no tokens`, local: (n) => `${n.toLocaleString()} run on this computer or a private network` },
        excludedCalls: (n) => `${n.toLocaleString()} ${n === 1 ? 'call' : 'calls'} excluded`,
        ownCost: (amount, calls) => `ModelGo · ${calls.toLocaleString()} priced ${calls === 1 ? 'call' : 'calls'} · ${amount}`,
        colModel: 'Model', colOfficial: 'Official price', colModelgo: 'ModelGo', colDifference: 'Difference', colSaved: 'Saving', colSavedMore: (x) => `≈ ${x} more`,
        bySide: 'By provider', byFlow: 'In and out', own: 'ModelGo', other: 'Other providers',
        who: 'Usage mix', dims: { providers: 'Provider', models: 'Model', projects: 'Project' },
        onModelgo: 'On ModelGo',
        usage: 'Usage over time', usageHint: 'Point at a bar, or use the left and right arrow keys, for its tokens and cost.', costKey: 'Cost (only calls with a checked price)', costKeyIn: (currency, high) => `Cost in ${currency}${high ? ` (highest ${high}, drawn to its own highest)` : ' (right scale)'}`, costKeyNone: 'Cost: no call with a price',
        activity: 'Activity', daily: 'Daily tokens', dailySessions: 'Daily sessions', dayHint: 'Select a day to filter usage and sessions.', clearDay: (day) => `Stop showing only ${day}`,
        parts: 'Token breakdown', partsNote: 'Input is divided by the size of what was in the context at the time, output by thinking, text and tool arguments. The classes add up to the total the provider reported. Every call sends the whole context again, so the same content counts more than once.',
        cats: { system: 'System prompt', tools: 'Tool definitions', user: 'User messages', inject: 'Injected context', skill: 'Skill content', calls: 'Tool calls', think: 'Thinking', reply: 'Replies', other: 'Unclassified', assistant: 'Assistant messages', result: 'Tool results' },
        time: 'Time breakdown', timeNote: 'Overlapping tool calls count once. Excludes time waiting for user input.', waited: (d) => `Another ${d} was spent waiting for you and is not included.`, timeNames: { wait: 'Waiting for the model', think: 'Thinking', text: 'Replying', args: 'Tool arguments', tools: 'Running tools', rest: 'Other' }, times: (n) => `${n.toLocaleString()}×`, blocks: (n) => `${n.toLocaleString()} ${n === 1 ? 'block' : 'blocks'}`, speed: 'Output speed',
        projects: 'Projects', noProjects: 'No projects yet.', projectSum: (n, x) => `All time: ${n} · ${x}`, noProject: 'No project folder',
        skills: 'Skills loaded', noSkills: 'No skills loaded yet.', skillSum: (n, x) => `All time: ${n} · ${x} loads`, findSkill: 'Search skills', byCount: 'Count', byLast: 'Recent',
        tools: 'Tool calls', noTools: 'No tool calls yet.', toolSum: (n, x) => `All time: ${n} · ${x} calls`,
        commands: 'Commands', noCommands: 'No commands run.', programSum: (n, x) => `All time: ${n} · ${x} runs`, lastUsed: (time) => `last ${time}`,
        bad: (n) => `${n.toLocaleString()} failed`, rankHint: 'These four count all time. Choose a name to list only the sessions that used it.',
        showAll: (n) => `Show all ${n}`, showLess: 'Show less', cut: (n) => `${n.toLocaleString()} more not listed`,
        sessionView: 'Session view', listView: 'List view', cardView: 'Card view',
        list: 'Sessions', filtered: (name) => `Only sessions that used "${name}"`, filteredProject: (name) => `Only project "${name}"`, filteredModel: (name) => `Model · ${name}`, clearFilter: 'Show all sessions',
        search: 'Search title, folder or last message', sort: 'Sort', sorts: { last: 'Last updated', tokens: 'Total tokens', context: 'Current context', saved: 'Largest saving' },
        noMatch: 'No session matches.', noMatchRow: 'Nothing matches.', countOf: (a, b) => `${a} of ${b}`, agents: (n) => `${n} ${n === 1 ? 'subagent' : 'subagents'}`, prev: 'Previous page', next: 'Next page', pageOf: (a, b) => `Page ${a} of ${b}`,
        turnsSteps: (a, b) => `${a} ${a === 1 ? 'turn' : 'turns'}, ${b} ${b === 1 ? 'step' : 'steps'}`, tokensAll: 'Total tokens', costAll: 'Estimated cost', lastSaid: 'Last message',
        back: 'Back to Insight', open: 'Open session', gone: 'The log of this session is no longer there.', openHint: 'View session details', noTitle: 'Untitled session', tabs: 'View', tabContext: 'Context',
        stats: 'Usage', execution: 'Activity log', io: 'Messages and files', team: 'Fleet', otherOnes: 'Other',
        byStep: 'Step breakdown', agentTotal: 'Total with subagents', sessionScope: 'Current agent only',
        now: 'Current context', nowNote: 'Shares are estimated from the size of each class. What is used is the last input the provider reported.', ofWindow: (w) => `/ ${w} tokens`, used: 'of context used', noItems: 'No content available.',
        steps: 'Context timeline', stepsCut: (n) => `${n} earlier steps are not drawn.`, noSteps: 'No model requests recorded.', view: 'View', views: { dna: 'Shares', fit: 'Fit', overview: 'Overview' }, metric: 'Curve', metricNone: 'No curve', metrics: { ms: 'Duration', speed: 'Output speed', hit: 'Cache hit rate' },
        per: 'Grouping', perStep: 'Steps', perTurn: 'Turns', mode: 'Amounts', full: 'Full', delta: 'Change', stepAt: (turn, step) => `Turn ${turn}, step ${step}`, stepOf: (turn, step, n) => `Turn ${turn}, step ${step} of ${n}`, turnAt: (turn) => `Turn ${turn}`, longest: 'Longest', growth: 'Most context added',
        actual: 'Actual', output: 'Output', cache: 'Cached', took: 'Took', firstOut: 'First output', input: 'Input', reply: 'Reply', kinds: { user: 'User', text: 'Text', reasoning: 'Thinking', call: 'Tool call', schema: 'Parameters' },
        browser: 'Context browser', request: 'Request', current: 'Current', nextRequest: 'Next request', compare: 'Compare with', vsStep: 'vs step', vsTurn: 'vs turn', map: 'Block map', sized: (n) => `Estimated ≈ ${n}`, items: (n) => `${n.toLocaleString()} ${n === 1 ? 'item' : 'items'}`, itemsCut: (n) => `${n} older items are not listed.`, others: (n) => `${n} others`, noChange: 'No change.', new1: 'new', gone1: 'removed',
        prefix: 'Prefix', suffix: 'Suffix', sections: (n) => `Put together from ${n} ${n === 1 ? 'section' : 'sections'}. The share of the whole system prompt each takes:`,
        textNone: 'No text.', textCut: (n) => `${n} more characters not shown`, textUnread: 'The log is too large: the reading stopped before this was found.', textOver: 'Too much text: only part of it was fetched.', lastUnread: 'log too large, not read to its end', lastFailed: 'could not be read', unopened: 'DSH was restarted, so this has to be read again. Choose "Refresh".',
        events: 'Context events', noEvents: 'No events.', eventNames: { inject: 'Context injected', skill: 'Skill loaded', compaction: 'Context compacted', prune: 'Pruned', plan: 'Plan mode', 'goal-create': 'Goal set', 'goal-complete': 'Goal reached', todo: 'To-dos updated', agent: 'Subagent started', task: 'Team task', message: 'Team message', model: 'Model switched', ask: 'Asked you' }, eventShort: { inject: 'Injected', compaction: 'Compacted', prune: 'Pruned', model: 'Model' },
        compacted: (n) => `a summary replaced ${n} messages`, planOn: 'on', planOff: 'off', todoDone: (a, b) => `${a} of ${b} done`, taskNames: { pending: 'Pending', in_progress: 'In progress', completed: 'Done', deleted: 'Deleted' },
        files: 'File activity', filesN: (n) => `${n} ${n === 1 ? 'file' : 'files'}`, noFiles: 'No files read or written.', read: 'Read', write: 'Written', searched: 'Searched', image: 'Images', findPath: 'Filter by path', fileSorts: { count: 'Count', lines: 'Lines', last: 'Latest', path: 'Path', name: 'Name' }, agent: 'Agent', allAgents: 'All agents',
        summary: 'Summary', runsN: 'Runs', ranFor: 'Total time', notable: 'Worth a look', slowest: 'Slowest', mostFailed: 'Most failed', programs: 'Programs', newest: 'Latest', findCommand: 'Filter commands', slow: 'Slow', background: 'Background', command: 'Command', outputOf: 'Output', exit: (n) => `exit code ${n}`, ok: 'Done', failed: 'Failed', commandNote: 'Commands and their output are read from the session log as you look at them and are not kept. Slow is 10 seconds or more.',
        teamNote: 'What the agents told and gave each other, and when each was at work, on one timeline.', agentsN: 'Agents', agentN: (n) => `Subagent ${n}`, running: 'Running', work: 'Work items', messages: 'Messages', lead: 'Lead', mate: 'Teammate', sub: 'Subagent', outside: 'Another session', currentOne: 'current',
        agentsCut: (n) => `Too many agents: ${n} more are not listed.`, unread: (n) => `The ${n === 1 ? 'log of 1 agent' : `logs of ${n} agents`} could not be read; only totals are shown.`, agentsPartial: (n) => `The ${n === 1 ? 'log of 1 agent is' : `logs of ${n} agents are`} too large and not read to the end, so what is shown of ${n === 1 ? 'it' : 'them'} is incomplete.`, agentsSkipped: (n) => `Too much to read at once: ${n} more ${n === 1 ? 'agent is' : 'agents are'} listed with totals only.`, agentsAndSteps: (a, b) => `${a} ${a === 1 ? 'agent' : 'agents'} · ${b} steps`,
        teamTime: 'Fleet timeline', teamTimeNote: 'How much each agent\'s context grew in each stretch of time. Time when no agent worked is left out. The flags are hand-overs and reports.', worked: (d) => `Active ${d}`, mineGrew: 'This agent grew', othersGrew: 'Other agents grew', peak: (n) => `peak ${n}`, growKeys: 'Left and right arrows choose a stretch of time, Esc none', startedOne: (name) => `Started ${name}`, reported: (name) => `${name} reported`,
        teamTokens: 'Total tokens', total: 'so far', minuteAt: (x) => `added at ${x}`, minuteNote: 'What each agent\'s context grew by in this stretch.',
        graph: 'Agent network', graphNote: 'Point at an agent for its neighbours; choose it to see its context', stoppedOne: 'stopped', graphAbove: (n) => `${n === 1 ? '1 faded agent is' : `${n} faded agents are`} not running, and shown only to tell who started whom.`, stepsN: (n) => `${n} ${n === 1 ? 'step' : 'steps'}`,
        lanes: 'Between agents', lanesNote: (a, b) => `${a} ${a === 1 ? 'record' : 'records'} · ${b} ${b === 1 ? 'lane' : 'lanes'}`, earliest: 'Earliest', findAgent: 'Search agents', noTalks: 'The agents told each other nothing.', talks: { delegation: 'Hand-over', relay: 'Message', mailbox: 'Mailbox', settled: 'Report' }, talkKinds: { message: 'Messages', settled: 'Reports', delegation: 'Hand-overs' },
        tasksTitle: 'Shared tasks', workN: (a, b) => `${a} of ${b} work items`, findTask: 'Search work items', noTasks: 'No shared tasks.', sharedTask: 'Team task', idle: 'Idle', waitsFor: (n) => `Waits for ${n} other ${n === 1 ? 'task' : 'tasks'}`,
        inspector: 'Event inspector', shownOf: (a, b) => `${a} of ${b} shown`, showMore: (n, left) => `Show ${n} more (${left} left)`, findTalk: 'Search events', openAgent: 'See its context', sender: 'From', receiver: 'To', inLog: (name, seq) => `in the log of ${name}, no. ${seq}`, settledNote: 'Written by DSH when the subagent finished, not a message it sent itself.', teamFiles: 'Fleet file activity',
        sizeNote: 'Estimated counts (≈) use about four characters per token. Text is read on demand and not stored.', partial: 'This log is very large and only part of it was read, so the lists below are incomplete.',
        privacy: 'DSH\'s session logs are read on this computer only; nothing is uploaded. What is kept: counts, times, the names of models, tools, skills and command programs, and project folder paths. The text of conversations, commands and prompts is read when you open it, shown, and not kept.',
        clear: 'Clear Insight figures', clearSure: 'Clear them', cancel: 'Cancel', cleared: 'Cleared. The session logs were not touched; opening this tab again works the figures out anew.', clearFailed: (code) => `Could not clear them (${code}). Try again later.`,
        sessionOpen: 'Context insight', sessionOff: 'Insight is off. Turn it on in the Insight tab of the ModelGo page.', days: (d, h) => `${d} d ${h} h`, hours: (h, m) => `${h} h ${m} min`, minutes: (m, s) => `${m} min ${s} s`,
      },
      tabSetup: 'Get started',
      keyInUse: 'Key in use',
      keyUnset: 'Not set',
      keySet: 'Set',
      keyFromEnv: 'from the environment',
      topup: 'Top up',
      balance: 'Account balance',
      balanceLow: 'The account balance is too low. Top up to keep making calls.',
      balanceArrears: 'The account has an amount overdue. Top up to settle it.',
      canSpend: 'Available key quota',
      quotaHint: 'Affected by the account balance and the key limit. If a budget is set in Guardrails, what is left of it also counts.',
      noLimit: 'No limit',
      noKeyLimit: 'No limit set',
      tinyDebt: (v) => `less than ${v} overdue`,
      sharedLabel: 'Shared budget',
      sharedUsed: 'Exhausted',
      sharedFree: 'Not exhausted',
      sharedUnknown: 'Unknown',
      sharedNotice: 'Paid calls are paused because the workspace or member budget is exhausted. Contact the workspace admin.',
      stuck: (names) => `Limit reached for ${names}. Topping up will not increase the available quota.`,
      stuckUnknown: (v) => `Available key quota is ${v}. Check the limits in the console.`,
      lastSeen: (text) => `Last known status · ${text}`,
      keyNoBalance: 'Team keys cannot view the account balance. Calls may fail if the balance is too low.',
      fundsTitle: 'Account balance and key quota',
      fundsTitleTeam: 'Key quota and shared budget',
      fundsDetails: 'Quota details',
      fundsName: 'Key name',
      fundsUsed: 'Used',
      fundsReset: (time) => `Resets ${time}`,
      limitKey: 'Key limit',
      budgetNames: { guardrail_total: 'Workspace total budget', per_member: 'Member budget', per_api_key: 'Key budget' },
      budgetOther: 'Budget',
      amountLeft: (v) => `${v} left`,
      amountOver: (v) => `${v} over`,
      period: (unit, n) => (n === 1 ? { hour: 'hourly', day: 'daily', week: 'weekly', month: 'monthly' }[unit] : `every ${n} ${unit}s`),
      fundsAsOf: (when) => `Updated ${when} · Estimates exclude calls in progress`,
      fundsStale: (when) => `Update failed. Showing data from ${when}.`,
      blocked: {
        billing_insufficient: 'The ModelGo account balance is too low, so this call did not go through. Top up, then choose Try again. With a team\'s key, ask your admin to top up.',
        api_key_limit_reached: 'This key\'s limit is used up, so this call did not go through. Raise the limit in the ModelGo console, or retry after it resets.',
        key_budget_limit_reached: 'This key\'s budget is used up, so this call did not go through. Raise the budget, or retry after it resets.',
        workspace_budget_limit_reached: 'The workspace budget is used up, so this call did not go through. Ask your workspace admin, then retry.',
        member_budget_limit_reached: 'Your member budget in this workspace is used up, so this call did not go through. Ask your workspace admin, then retry.',
      },
      blockedByHand: 'The ModelGo account balance is too low, so this call did not go through. Top up, then send your message again from the message box. With a team\'s key, ask your admin to top up.',
      blockedRetry: 'Try again (sends "Continue")',
      blockedQueued: 'A message is already waiting in the queue, so nothing more is sent here.',
      blockedRetrySays: 'Continue',
      blockedRetrying: 'Retrying…',
      blockedNoTurn: 'DSH has "Continue" but started no new turn; the message may have been deleted. Trying again sends nothing more: send a message yourself from the message box to go on.',
      blockedInQueue: 'DSH has "Continue" and it is still in the queue. Deal with the queued messages above the message box, or send a message yourself.',
      blockedRetryFailed: 'Could not confirm that the retry was sent. Choose Try again once more; it is not sent twice. If that does not work, send your message again from the message box.',
      imageTopup: 'After topping up, ask for the picture again in the conversation.',
      enterKey: 'Enter key',
      setupConsole: 'ModelGo console',
      setupSteps: (link) => [['Create an API key in the ', link, ' (it starts with mgk_).'], 'Paste it below and choose “Verify and save”.', 'Back in a conversation, pick a ModelGo model in the model picker.'],
      promo: ['Save up to 70% (vs. vendors\' official prices)', '100+ models with one key', 'OpenAI, Anthropic, Gemini & more APIs', '99.5% SLA'],
      promoLabel: 'Why ModelGo',
      loading: 'Loading…',
      retry: 'Try again',
      needKey: 'Available once an API key is saved.',
      saveFailed: (m) => `Not saved: ${m}`,
      loadFailed: (m) => `Could not load: ${m}`,
      readOnly: 'This DSH does not allow changing the configuration here.',

      modelsCount: (a, b) => `${a} of ${b} shown`,
      modelsHint: 'Hiding a model removes it from the picker. Existing conversations can still use it.',
      modelsHintLabel: 'Model visibility',
      pinned: (n) => `Your config file lists ${n} models under sites.modelgo.models, so you can choose among those. Add a new model there first.`,
      search: 'Search models',
      filters: 'Filter',
      filterAll: 'All',
      moreFilters: 'More filters',
      filterHidden: 'Hidden',
      hiddenHint: 'Hidden from the chat model picker',
      filterUnlisted: 'Not in marketplace',
      unlistedHint: 'Available to your key but absent from the marketplace',
      unlistedTag: 'Not shown in the model marketplace',
      unlistedNote: 'The model marketplace does not show these models, so they are not listed by default. Turn one on here and it appears in the picker.',
      unlistedFound: (n) => `${n} more matching model${n === 1 ? ' is' : 's are'} not shown in the model marketplace.`,
      unlistedLook: 'View',
      filterDiscount: 'Discounted',
      sortDiscount: 'By discount',
      sortDiscountHint: 'Biggest discount first, in one list across the series',
      priceAbout: 'About prices',
      pricedOf: (a, b) => `${a} of ${b} models priced`,
      priceRead: (when) => `read ${when}`,
      priceHiddenRead: (when) => `Prices for unlisted models retrieved on ${when}`,
      peakChip: 'peak',
      peakChipRate: (rate) => `peak ×${rate}`,
      priceTieredHint: 'Priced by context length; open to see each band',
      groupAll: 'All on / off',
      groupSwitch: (name) => `Show every ${name} model`,
      modelSwitch: (id) => `Show ${id} in the picker`,
      none: 'No matching models.',
      noModels: 'This key has no chat models available. Check its model permissions in the ModelGo console.',
      tickAll: 'Show all',
      tickNone: 'Hide all',
      tickRecommended: 'Recommended only',
      recommended: 'Recommended',
      recommendedHint: 'A model listed under "Pick by use". A label only; it does not change what is shown.',
      byUse: 'Pick by use',
      byUseMetric: (use) => use === 'code' ? 'Coding score' : 'Chat score',
      byUseEstimate: (use) => use === 'chat' || use === 'bulk' ? 'Blended / 1M' : 'Cost per task',
      byUseUnit: 'Input / output · per 1M tokens',
      byUseDetails: 'How we pick',
      byUseName: { code: 'Coding', chat: 'Everyday questions', long: 'Long documents', vision: 'Images and photos', bulk: 'High volume, low cost' },
      byUsePosition: { best: 'Top score', balanced: 'Balanced', budget: 'Budget' },
      byUseBasis: {
        code: 'Picks reflect coding ranking scores and cost per task.',
        chat: 'Picks reflect chat scores and blended prices for responses completed within 30 seconds.',
        long: 'We compare chat scores and cost per task for models with at least 1M tokens of context and no long-input surcharge.',
        bulk: 'We compare chat scores for models with a blended price of $0.50 or less per million tokens.',
        vision: 'We compare chat scores and cost per task for models with image input and documented visual understanding.',
      },
      byUseLevels: 'Top score prioritizes performance, Balanced weighs score against cost, and Budget prioritizes score per dollar.',
      byUseRules: 'Selection criteria',
      byUseThresholds: 'Balanced and Budget cost at least a third less than the top scorer. Balanced favors high scores starting at 80% of the top score. Budget favors score per dollar starting at 70% of the top score.',
      byUseReasoning: 'Comparisons use each model’s highest-scoring reasoning level. New chats do not automatically apply that level.',
      byUseBlend: 'Blended prices assume three input tokens per output token, per million tokens.',
      byUseChecked: (date) => `Data checked ${date}`,
      byUseRanking: 'View ModelGo model rankings',
      byUseScore: (use, top, score, topScore) => {
        const said = `${use === 'code' ? 'Coding' : 'Chat'} score ${score}`;
        const among = { chat: ' within 30 seconds', long: ' that qualifies', bulk: ' among low-priced models', vision: ' that qualifies' }[use] ?? '';
        return top ? `${said}, the highest${among}` : `${said}${topScore ? ` (highest${use === 'chat' ? ' within 30 s' : ''}: ${topScore})` : ''}`;
      },
      byUseCost: (use, cost) => (use === 'chat' || use === 'bulk' ? `blended price about $${cost}` : `about $${cost} per task`),
      byUseLess: (n) => `${n}% below the top scorer`,
      byUseHard: 'for hard problems',
      byUseWhy: (parts) => `${parts.join('; ')}.`,
      byUseJoin: ', ',
      byUseContext: (n) => `${n} context`,
      byUseFlat: 'no long-context surcharge',
      byUseFrom: (n) => `costs more from ${n} input tokens`,
      byUseOver: (n) => `costs more above ${n} input tokens`,
      byUsePeak: (rate) => (rate ? `prices ×${rate} at peak hours` : 'costs more at peak hours'),
      vision: 'Image input',
      rename: 'Rename',
      renameFor: (id) => `Display name for ${id}`,
      modelIO: (text, image) => `Input: ${image ? (text ? 'text and images' : 'images') : 'text'} · Output: text`,
      context: (n) => `${n} context`,
      newModels: 'Default visibility for new models',
      newShow: 'Show automatically',
      newShowHint: 'New models appear in the model picker automatically.',
      newHide: 'Hide by default',
      newHideHint: 'Show new models manually from the Models tab.',
      freshTag: 'New',
      freshTagHint: 'Recently launched on ModelGo',
      filterFresh: 'New',
      freshImage: 'Images tab',
      freshImagesLine: (n, ids) => `Also ${n} new image model${n === 1 ? '' : 's'}: ${ids.join(', ')}`,
      freshMark: (n) => `${n} new`,
      freshMarkLabel: (n) => `${n} newly launched model${n === 1 ? '' : 's'}`,
      freshSetting: 'New model notifications',
      freshSettingHint: 'Show the number of new models next to ModelGo in the sidebar. Opening the Models tab clears the count. Turning this off keeps the “New” tags and filter.',
      allHidden: 'Every model is off, so ModelGo does not appear in the picker.',
      reset: 'Restore defaults',

      imageTitle: 'Images in chat',
      imageFee: 'Pricing varies by model and is per image or per token. See ModelGo for rates.',
      artHint: 'Select a card to preview a prompt. Try it with any image model.',
      artDefault: 'Current image model  ',
      artHistory: 'History',
      backImages: 'Back to models',
      folder: 'Open folder',
      folderFail: 'Could not open the folder. Use the path above to find the images.',
      reloadImages: 'Refresh',
      noHistory: 'Images you generate in chat will appear here.',
      earlierPage: 'Previous',
      laterPage: 'Next',
      closeImage: 'Close',
      artScenes: ['Illustration', 'Photography', 'Posters', 'Fast drafts'],
      artExample: 'Sample prompt',
      artDraft: 'Open an editable draft in a new chat',
      artEnable: 'Turn on images in chat first',
      artFail: 'Copy the prompt manually into a new chat.',
      artCopy: 'Copy prompt',
      artFrom: '+',
      artUnit: 'Prices are per image or per million tokens. Token rates show text input first and image output second.',
      artPrompts: [
        'Illustrate a floating glass garden with purple planetary rings and a distant white spaceship.',
        'Create a film photograph of an alpine lake at dawn with low mist and sunlit snowy peaks.',
        'Design an orange music festival poster with a bold cream title “Sunset Live” and a vinyl record.',
        'Draw a minimalist blue lightning bolt icon with rounded edges, a pale blue background and soft shadows.',
      ],
      imagePerM: 'per million tokens, input / output',
      imagePerImage: ' per image',
      imageSwitch: 'Image tool',
      imageStateOn: 'On',
      imageStateOff: 'Off',
      imageShort: 'Images',
      imageModel: 'Image models',
      artVendor: 'Vendor',
      artPrice: 'Price',
      artDiscount: 'Discount',
      artPricing: 'Pricing',
      artSearch: 'Search models or vendors',
      imageNone: 'This key has no image model available. Check its model permissions in the ModelGo console.',
      imageGone: (id) => `${id} (no longer offered)`,
      imageGoneHint: 'The selected image model is no longer available. Pick another one.',
      imageUnread: (n) => `Details of ${n} models could not be read, so this list may be incomplete.`,
      imageDir: (d) => `Images are saved in ${d}`,

      checkSection: 'Self-check and updates',
      checkSectionSub: 'Check the key, network and models; see the plugin version; switch automatic updates',
      checkOpen: 'Run self-check',
      checkTitle: 'Self-check',
      checkIntro: 'Check your API key, network connection, model settings and plugin version. This check makes no model calls and incurs no charges.',
      checkRun: 'Run self-check',
      checkAgain: 'Run again',
      checkRunning: 'Checking…',
      checkClean: 'Everything works',
      checkProblems: (n) => (n === 1 ? '1 item needs attention' : `${n} items need attention`),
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

      costNote: 'Costs are estimated using ModelGo’s published rates. See your ModelGo bill for final charges.',
      usageEntry: 'ModelGo',
      usageIntro: 'Every call this computer made through ModelGo: the tokens it used, and what it cost at ModelGo\'s published prices.',
      usageNote: 'Costs are estimated using ModelGo’s published rates. See your ModelGo bill for final charges.',
      usageEst: 'Estimated using ModelGo’s published rates',
      rangeToday: 'Today',
      range7d: 'Last 7 days',
      range30d: 'Last 30 days',
      rangeAll: 'All',
      rangeCustom: 'Custom',
      usageFrom: 'From',
      usageTo: 'To',
      usageCustomNote: (days, min) => `Usage records are stored locally for ${days} days. The earliest selectable date is ${min}.`,
      usageCustomOut: (min, max) => `Select a date from ${min} through ${max}.`,
      usageTiming: 'Request performance',
      usageTimingNote: 'Times include network latency to ModelGo. Latency and speed use completed calls. Speed measures tokens per second after first output. Interrupted calls do not count as failures.',
      usageFirst: 'Avg. first output',
      usageTotal: 'Avg. duration',
      usageSpeed: 'Output speed',
      usageFail: 'Failure rate',
      usageFailSub: (failed, aborted) => `${failed.toLocaleString()} failed${aborted ? ` · ${aborted.toLocaleString()} interrupted` : ''}`,
      usageTimingModels: 'Model performance',
      usageColFirstP50: 'First output P50',
      usageColFirstP95: 'First output P95',
      usageColFirstAvg: 'Avg. first output',
      usageFirstRange: 'First output',
      usageColCalls: 'Calls',
      usageUntimed: (n) => `${n.toLocaleString()} ${n === 1 ? 'call was' : 'calls were'} excluded due to missing timing data.`,
      usageTimingNone: 'No timing data for this period.',
      phasesTitle: 'Response time breakdown',
      phaseNames: { wait: 'First output wait', reasoning: 'Reasoning', text: 'Text generation', toolArgs: 'Tool arguments', other: 'Other' },
      phasesNote: (n) => `Shares use the total duration of ${n.toLocaleString()} completed ${n === 1 ? 'call' : 'calls'} with phase data, excluding tool execution.`,
      phasesReasoning: (n, tokens) => `${n.toLocaleString()} ${n === 1 ? 'call' : 'calls'} reported ${tokens} reasoning tokens.`,
      inputsTitle: 'Input token breakdown',
      inputsSessionCache: (n, rate) => `Cache hit rate for the ${n} calls included in this session’s breakdown is ${rate}.`,
      inputsSource: 'Source',
      inputsShare: 'Token share',
      inputsTokens: 'Est. tokens',
      inputsTotal: 'Total',
      usageCovered: (n, total) => `${n.toLocaleString()} of ${total.toLocaleString()} ${total === 1 ? 'call' : 'calls'} included`,
      inputsSince: (since) => `Only calls with input and a breakdown are included. Earliest record: ${since}.`,
      inputsCostPartly: (calls, priced, currency) => `Costs include ${priced.toLocaleString()} of ${calls.toLocaleString()} calls with prices in ${currency}.`,
      inputsSubtotal: 'Cost subtotal',
      inputsNoCost: 'No recorded input costs',
      inputsNoCostCurrency: (currency) => `No recorded input costs in ${currency}`,
      inputsMethod: 'Content length determines each source’s estimated share of input tokens (including cache reads and writes) and recorded input cost per call. Cache hits are measured across sources.',
      inputsPricing: 'Missing cache write rates default to the input rate. Costs are excluded for calls with unpriced cache reads.',
      inputsCache: (rate) => `Cache hit rate ${rate}`,
      inputsNone: 'No input breakdown for this period.',
      inputsNoneSession: 'No input breakdown for this session.',
      inputNames: { sp: 'System prompt', td: 'Tool definitions', um: 'User messages', sk: 'Skill content', ij: 'Added context', tr: 'Tool results', th: 'Past reasoning', ar: 'Past replies & calls', un: 'Unclassified' },
      inputHints: {
        sp: 'DSH system prompt',
        td: 'Names, descriptions and parameters of enabled tools and MCP servers',
        um: 'User messages, retries and answers, including images',
        sk: 'Skill content loaded by the user or the model',
        ij: 'Workspace instructions, skill list, environment details, reminders and context summaries added by DSH',
        tr: 'Files read, command output and search results',
        th: 'Model reasoning from previous turns',
        ar: 'Model replies and tool call arguments from previous turns',
        un: 'Unrecognized messages or content blocks',
      },
      inputTips: {
        tr: 'Limit file reads to relevant lines and keep tool output short.',
        td: 'Disable unused tools or MCP servers to reduce tool definitions sent with each request.',
        sk: 'Loaded skills remain in context. Start a new session after completing the task.',
        ar: 'Start a new session when switching tasks to reduce message history.',
      },
      usageColLatency: 'Time',
      usageLatencyTitle: (first, total) => `first output ${first} · total ${total}`,
      usageOutcome: { error: 'failed', aborted: 'stopped' },
      usageRange: 'Time range',
      usageSessionsN: 'Session',
      usageCalls: 'Calls',
      usageCallsN: (n) => `${n.toLocaleString()} ${n === 1 ? 'call' : 'calls'}`,
      usageInput: 'Input',
      usageOutput: 'Output',
      usageCacheRead: 'Cache read',
      usageCacheWrite: 'Cache write',
      usageTokens: 'Tokens',
      usageCost: 'Estimated cost',
      usageCostSub: (n) => (n ? `${n} ${n === 1 ? 'call has' : 'calls have'} no price, not counted` : 'at ModelGo\'s published prices'),
      usageHit: 'Cache hits',
      usageHitSub: 'cache reads ÷ all input',
      usageSaved: 'Cache savings',
      usageSavedSub: 'cache reads billed at the cache price, not the input price',
      usageUnpriced: (n) => `${n} ${n === 1 ? 'call has' : 'calls have'} no price and ${n === 1 ? 'is' : 'are'} not counted`,
      usageNoPrice: 'Not priced',
      usageNoEstimate: 'No estimate right now',
      usageCatalogDown: 'The price catalog cannot be read right now, so this counts tokens only; refresh later. Your ModelGo bill shows what was charged.',
      usageUnpricedDown: (n) => `The price catalog cannot be read right now; ${n} ${n === 1 ? 'call is' : 'calls are'} not counted`,
      sessionFromAnswers: 'The usage file has no record of this session: the figures above count the calls the conversation records, at current prices, without timing.',
      sessionExtra: (n, amount) => `${n} more ${n === 1 ? 'call' : 'calls'} in the conversation ${n === 1 ? 'is' : 'are'} not in the usage file (most likely not written), and not in the totals above${amount ? `; about ${amount} at current prices` : ''}.`,
      sessionTurnNow: 'at current prices (not matched one by one to the usage file)',
      sessionUnsure: (n) => `${n} ${n === 1 ? 'call' : 'calls'} in the conversation could not be matched one by one to the usage file (same model and tokens, times apart); the totals above are the usage file's, and those turns are listed at current prices.`,
      usageNoPriceSub: (models, n) => `${models} ${n === 1 ? 'has' : 'have'} no list price in the ModelGo price catalog, so this counts tokens only; your ModelGo bill shows what was charged.`,
      usageBill: 'View bill',
      usageSavedNone: 'These calls have no price, so there is no saving to work out',
      usageSavedNoNow: 'These calls\' models have no price now, so there is no saving to work out',
      usageSavedSome: (n) => `${n} without a current price not counted`,
      usageHitFact: (p) => `${p} of the input was read from the cache.`,
      usageChart: 'Usage in range',
      usageChartTokens: 'Tokens',
      usageChartCost: 'Estimated cost',
      chartTotal: 'Total tokens',
      chartDirect: 'Uncached input',
      usageActivity: 'Token Activity',
      activityModes: (weeks) => ({ daily: 'Daily', weekly: 'Weekly', cumulative: `${weeks}-week total` }),
      activityMissing: 'No records available',
      activityPeriod: (weeks, from, to, sessions) => `Last ${weeks} weeks (${from} to ${to}), independent of the range above. Pale gray marks unavailable records. Stronger blues mean more ${sessions ? 'sessions' : 'tokens'}.`,
      usageDistribution: 'Usage breakdown',
      usageVendors: 'Model family',
      usageModels: 'Model',
      usageShare: (by) => (by === 'cost' ? 'Cost share' : 'Token share'),
      usageRules: 'Long-context and peak pricing',
      usageTierCalls: 'Long context',
      usagePeakCalls: 'Peak hours',
      usageExtra: 'Above base rate',
      usageExtraNone: (n) => `${n} unpriced`,
      usageUnpricedShort: (n) => `${n} unpriced`,
      usageRulesNoPrice: 'Pricing data is unavailable for this period.',
      usageRulesSome: (n) => `All priced calls used base rates. ${n} ${n === 1 ? 'call lacks' : 'calls lack'} pricing data.`,
      usagePurpose: { 'session-title': 'session title', compaction: 'compaction' },
      usageRulesNone: 'All calls used base rates.',
      usageProjects: 'Project',
      usageNoProject: 'No linked project',
      usageSessions: 'Session details',
      usageLast: 'Last call',
      usageSessionsOf: (shown, all) => `Latest ${shown} of ${all}`,
      usageNoSession: 'Outside a session',
      usageUntitled: 'Untitled session',
      usageRecent: 'Latest calls',
      usageRecentMore: (n) => `Show ${n} more ${n === 1 ? 'call' : 'calls'}`,
      usageRecentLess: 'Show less',
      usageColTime: 'Time',
      usageColModel: 'Model',
      usageColCost: 'Estimate',
      usageNewSession: 'New session',
      sessionTab: 'ModelGo',
      sessionTitle: 'Session usage',
      sessionSettings: 'Settings',
      sessionSettingsTitle: 'Open the ModelGo page in the sidebar',
      sessionTurns: 'Cost per turn',
      sessionTurnCol: 'Turn',
      sessionTurn: (n) => `Turn ${n}`,
      sessionTurnSaved: (v) => `Saved ${v} vs. official`,
      sessionTurnMore: (v) => `${v} more than official`,
      sessionHit: 'Cache hit rate',
      sessionFirst: 'Avg. first output',
      sessionTotal: 'Avg. total',
      sessionCompare: 'Official pricing',
      sessionSaveScope: (n, left) => `Across all of this session's kept records, ${n} comparable${left ? ` and ${left} excluded for lack of comparable pricing` : ''}.`,
      usageSessionsScope: 'Amounts for the chosen period',
      sessionTurnNoCompare: 'No comparison yet',
      sessionTurnsLoaded: 'Only the turns loaded in the conversation are listed.',
      sessionTurnsWait: 'Once this session has been open in the Chat tab, its cost per turn is listed here.',
      sessionTurnsReading: 'Reading this session\'s turns…',
      sessionTurnsOlder: 'The loaded turns made no ModelGo calls; scroll up in the Chat tab to load older ones.',
      sessionModels: 'Models used',
      sessionEmpty: 'No ModelGo calls in this session yet. Send a message with a ModelGo model to see its cost, the cost of each turn and the models used.',
      sessionAux: 'Includes helper calls such as titles and context compaction.',
      usageNone: 'No calls in this period.',
      usageOff: 'Cost estimates are switched off (setting pricing.enabled), so no usage is recorded.',
      usageRefresh: 'Refresh',
      usageClear: 'Clear records',
      usageClearSure: 'Yes, clear every record',
      usageClearCancel: 'Cancel',
      usageCleared: 'Records cleared.',
      usageClearFailed: (code) => `The records could not be cleared (${code}). Try again later.`,
      usageUnwritten: (n) => `${n} ${n === 1 ? 'call is' : 'calls are'} not in the usage file yet (a disk or permission problem): shown here, but not in another window or after a restart; written once that works again.`,
      usageKept: (n, days) => `${n.toLocaleString()} local records · Up to 50,000 records from the last ${days} days. Messages and API keys are excluded.`,
      usageFields: 'Records include time, session ID, model, token counts, estimated input breakdown, estimated cost and currency, available list price comparisons, duration and error category.',
      usageFieldsTitle: 'Recorded fields',
      usageFile: 'Stored in',
      costSaving: ['Save up to 70% with ModelGo compared with model providers’ official prices. For billing questions, contact ', billingLink, '.'],
      costOff: 'Cost estimates are switched off (setting pricing.enabled).',
      costSourceOfficial: 'ModelGo price catalog',
      costSourceCustom: 'Custom catalog',
      costSourceOpen: 'Open the models and prices page on the ModelGo website',
      costRefresh: 'Read prices again',
      costTier: 'By context length',
      colon: ': ',
      updLabel: 'ModelGo plugin update',
      updFloatNote: 'ModelGo leaves the page during the update and comes back by itself. It usually takes a minute or two, longer on a slow network. Do not quit DSH: quitting half-way leaves ModelGo uninstalled, to be installed again.',
      updElapsed: (s) => (s < 60 ? `${s} s so far` : `${Math.floor(s / 60)} min ${s % 60} s so far`),
      updPreparing: 'Confirming the version',
      updFloatReplacing: 'Stopping the current version, then installing the new one',
      updWhy: {
        network: 'Reason: the network failed while reaching the npm registry.', timeout: 'Reason: the npm registry did not answer for too long.',
        'no-matching-version': 'Reason: the npm registry used lacks a version that is needed, perhaps not synced yet; try again later.',
        'not-found': 'Reason: the npm registry does not have one of the packages to download (ModelGo or something it depends on).',
        'disk-full': 'Reason: the disk is full; free some space and try again.', permission: 'Reason: no permission to write to DSH\'s plugin folder.',
        integrity: 'Reason: a downloaded file did not pass its check; try again later.', 'pnpm-missing': 'Reason: DSH could not find pnpm, which it installs plugins with.',
      },
      updHide: 'Hide',
      updCommand: 'Or quit DSH, run this in a terminal, and open DSH again:',
      updWasInterrupted: (to, auto, now) => `The last ${auto ? 'automatic ' : ''}update to v${to} did not finish: DSH was closed half-way. v${now} is running now.`,
      updWaiting: (to) => `The result of the update to v${to} is not known yet: DSH has not answered and may still be installing. Do not quit DSH; check ModelGo's version on the Plugins page later.`,
      updAwaitRuns: (v) => `v${v} is running; DSH has not confirmed the update yet.`,
      updAwaitNote: 'Do not quit DSH; look here again later for the result.',
      updAvailable: (v) => `ModelGo plugin v${v} is available`,
      updRetry: 'The last try to update to it did not go through.',
      updNow: 'Update',
      updNowLabel: (v) => `Update the ModelGo plugin to v${v}`,
      updConfirm: (from, to, live) => (live
        ? `Update from v${from} to v${to}. DSH stops ModelGo before installing the new version, so a ModelGo conversation in progress may be cut off. If the install fails, DSH tries to put v${from} back; that is not guaranteed. It usually takes a minute or two, longer on a slow network; do not quit DSH before it is done.`
        : `Update from v${from} to v${to}. DSH installs it beside the running version; it takes effect when DSH restarts, and nothing running is stopped.`),
      updConfirmGo: 'Update now',
      updCancel: 'Cancel',
      updOldHost: (v) => `ModelGo plugin v${v} is available. This DSH cannot update plugins in place: uninstall ModelGo on the Plugins page, then install it again.`,
      updElsewhere: (v) => `ModelGo plugin v${v} is available. Update it from ModelGo's page under Plugins.`,
      updRunning: (v) => `Updating to v${v}`,
      updRunningAuto: (v, live) => (live ? `Updating to v${v} automatically; ModelGo stops for a moment.` : `Updating to v${v} automatically.`),
      updStep: { checking: 'Checking the new version', removing: 'Stopping the current version', installing: 'Installing the new version', restoring: 'Install failed; putting the old version back' },
      updApplied: (v) => `Updated to v${v}. The new version is running.`,
      updRestart: (v) => `v${v} is installed and takes effect when DSH restarts.`,
      updOverridden: (v) => `v${v} is installed. Whether it runs is set by a higher-priority configuration; see the Plugins page.`,
      updRestored: (to, from) => `Could not update to v${to}. DSH put v${from} back, and it works as before.`,
      updReinstalled: (to, from) => `Could not update to v${to}. DSH installed v${from} again, but it may need a DSH restart or a look at the Plugins page before it runs.`,
      updUnchecked: 'Version information cannot be read right now; try again later.',
      updRestartFirst: 'An update waits for a DSH restart; restart DSH first.',
      updBroken: (to) => `Could not update to v${to}, and the old version could not be put back; ModelGo may be gone from the Plugins page. Use Add plugin to install @model-go/dsh-modelgo-provider again, then turn it on.`,
      updFailed: (to, from) => `Could not update to v${to}. Nothing was changed; v${from} keeps working.`,
      updStopped: (to) => `Could not update to v${to}: DSH stopped ModelGo but could not finish; ModelGo is now off and its files may be gone. On the Plugins page, turn ModelGo on if it is listed; if not, use Add plugin to install @model-go/dsh-modelgo-provider again, then turn it on.`,
      updUnknown: (to) => `Could not confirm how the update to v${to} ended; DSH may still be installing. Do not quit DSH; later, open ModelGo under Plugins to see its version and whether it is on.`,
      updStale: 'The version on offer has changed; look again before updating.',
      updWasStopped: (to, auto) => `The ${auto ? 'automatic ' : ''}update to v${to} did not finish: DSH stopped ModelGo but could not finish; ModelGo is now off and its files may be gone. On the Plugins page, turn ModelGo on if it is listed; if not, use Add plugin to install @model-go/dsh-modelgo-provider again, then turn it on.`,
      updWasBroken: (to, auto) => `The ${auto ? 'automatic ' : ''}update to v${to} did not finish, and the old version could not be put back; ModelGo may be gone from the Plugins page. Use Add plugin to install @model-go/dsh-modelgo-provider again, then turn it on.`,
      updWasFailed: (to, auto, now) => `The last ${auto ? 'automatic ' : ''}update to v${to} did not go through; v${now} is running now.`,
      updWasUnknown: (to, auto, now) => `Could not confirm how the ${auto ? 'automatic ' : ''}update to v${to} went; v${now} is running now.`,
      updWasReinstalled: (to, auto, from) => `The ${auto ? 'automatic ' : ''}update to v${to} did not go through. DSH installed v${from} again, but it may need a DSH restart or a look at the Plugins page before it runs.`,
      updAutoBroken: 'Automatic updates are not available on this DSH: its live reload is not what the plugin expects. Use Update when a new version is announced.',
      updRestartShort: (v) => `v${v} takes effect when DSH restarts`,
      updNeedRight: 'Only someone who may manage plugins on this DSH can change this.',
      updLost: 'The connection to DSH dropped, so the result is unknown; DSH may still be installing. Do not quit DSH; later, open ModelGo under Plugins to see its version and whether it is on.',
      updBusy: 'The last update has not been answered yet, so another cannot begin. Do not quit DSH; look again later.',
      updUnanswered: 'The last update has not been answered yet; another can begin once DSH has answered it. Do not quit DSH.',
      updUnsaved: 'The update could not be started: its record could not be written to disk. Nothing was changed; check the disk space and permissions, then try again.',
      updDoneAuto: (v) => `Updated automatically to v${v}.`,
      updDone: (v) => `Updated to v${v}.`,
      updClose: 'Close',
      updSetting: 'Update automatically',
      updSettingHint: 'When idle, DSH automatically installs plugin versions released at least 24 hours ago. Turn this off to receive notifications and install updates manually.',
      updRulesLabel: 'Automatic update details',
      updRules: [
        'Updates require no active sessions and no ModelGo requests in the last 10 minutes.',
        'The plugin is temporarily unavailable during updates, usually for 1–2 minutes. You may need to retry some requests.',
        'If live reload is disabled, restart DSH to apply the update.',
      ],
      updTitle: 'Plugin updates',
      updVersion: (v) => `Version v${v}`,
      updLatest: (v) => `v${v} is available`,
      updUpToDate: 'Up to date',
      updSoon: (v) => `v${v} was just published and can be installed an hour after that`,
      updChecked: (when) => `Last checked ${when}`,
      updCheckFailed: 'The last check for a new version failed; it is tried again later.',
      updCheckNow: 'Check now',
      updChecking: 'Checking…',
      updNoAuto: 'This DSH cannot update plugins by itself; a new version is only announced here.',
      costPeak: 'Peak hours',
      peakNow: (end) => `until ${end}`,
      peakZone: (zone, end) => `Ends at ${end} (${zone})`,
      peakInfo: 'Peak pricing',
      peakOff: (input, output) => `In ${input} · Out ${output}`,
      peakPrices: (input, output) => `Per million tokens · In ${input} · Out ${output}`,
      peakSwitch: 'Switch & set default',
      peakSwitchTo: (name) => `Switch to ${name} and set as default for new sessions`,
      peakSwitched: (name) => `${name} selected for the next message and new sessions.`,
      peakCapability: 'Model capabilities may differ.',
      peakSwitchFailed: 'Switch failed. Retry in the model picker.',
      peakBasis: 'Based on current ModelGo rates. See your bill for final charges.',
      peakMute: 'Mute all sessions for this peak period',
      peakSetting: 'Peak pricing alerts',
      peakSettingHint: 'During peak hours, show the rate multiplier, end time and lower-priced alternatives above the message box.',
      peakNeedsPricing: 'Enable cost estimates to use peak pricing alerts.',
      peakMuted: (end) => `Muted until ${end}`,
      peakResume: 'Unmute',
      peakClose: 'Close hint',
      costPeakZone: (z, days) => ` (${dayNames(EN_DAYS, days, 'every day', ', ', '–')}, ${z})`,
      zoneBeijing: 'Beijing time, UTC+8',
      zoneNamed: (z) => `${z} time`,
      costReadFailed: 'The ModelGo price catalog cannot be read. Check your network and try again.',
      costRefreshFailed: (why) => `Reading the prices again failed (${why}); the prices last read are still shown.`,
      costReadFailedCustom: (host) => `The price catalog at ${host} cannot be read. Check your network and pricing.catalogURL, then try again.`,
      costFailDetail: (code, status, host) => ['Details', code, status ? `HTTP ${status}` : '', host].filter(Boolean).join(' · '),
      costReason: { per_call: 'Billed per call', non_text: 'Images, video, speech and the like; not billed by tokens', no_price: 'No price published', bad: 'Incomplete price data', unlisted: 'Not in the website catalog' },
      costKeyless: 'No key saved yet, so this lists every model in the website catalog.',
      costListFailed: 'Your model list cannot be read right now, so this lists every model in the website catalog.',
      costEstimate: 'Estimated turn cost',
      costTurn: (v) => `This turn ${v}`,
      costSession: (v) => `Conversation ${v}`,
      costLoaded: (v) => `Loaded part ${v}`,
      costMissing: (n) => `${n} ${n === 1 ? 'call' : 'calls'} without a price`,
      costEarlierMissing: (n) => ` (${n} earlier ${n === 1 ? 'call' : 'calls'} without a price not counted)`,
      costInput: 'Uncached input',
      costDetail: (n) => `Details (${n} ${n === 1 ? 'call' : 'calls'})`,
      costRow: (i, c, o, w) => `input ${i} · cache read ${c}${w ? ` · cache write ${w}` : ''} · output ${o}`,
      costNoPrice: 'no price',
      priceCell: (i, o) => `${i} / ${o}`,
      priceTitle: (i, o, c) => `Per million tokens: input ${i}, output ${o}, cache read ${c}`,
      priceTiered: 'Banded',
    };

    // Strings for the price list's official prices and discounts, the usage line
    // against official prices, and starting a conversation with a model.
    Object.assign(ZH, {
      modelDiscount: (d, promo, short) => {
        // Match the marketplace's 限时82折 / 限时5折 notation without changing the price calculation.
        const rate = d.tenths >= 1 ? String(d.tenths).replace('.', '') : d.tenths;
        return `${promo && !short ? '限时' : ''}${rate}折`;
      },
      modelDiscountLabel: (badge, d) => `${badge} · ${d.official ? '官方价' : '标价'}`,
      comparisonPrice: (d, price) => `${d.official ? '官方价' : '标价'} ${price}`,
      discText: (d) => `${d.tenths} 折`,
      discSub: (d) => `省 ${d.off}%`,
      discLabel: (d) => `${d.tenths} 折，比${d.official ? '官方价' : '标价'}省 ${d.off}%`,
      priceGuide: [
        ['计价单位', '按「输入 / 输出」列示每百万 Token 的价格。'],
        ['折扣基准', '折扣以厂商官方价或 ModelGo 折前标价为基准。悬停或聚焦标签可查看参考价。'],
        ['费用估算', ZH.costNote],
      ],
      priceRulesTitle: '计费与折扣细则',
      priceRules: [
        ['费用明细', '输入、输出、缓存读取和写入分别计费。点击回复下方的金额，查看本轮费用构成及各次调用明细。'],
        ['分档计费', '按单次请求的输入 Token 总量确定档位，整次请求适用同一档单价。'],
        ['高峰计费', '按请求开始时间确定适用单价或倍率，含缓存读写。未指定日期时，默认适用于周一至周五，法定节假日不另作调整。'],
        ['折扣计算', '按常规时段的输入、输出单价分别计算优惠幅度，取较小值。缺少有效参考价或无优惠时，不显示折扣。'],
        ['地区定价', 'GLM、Kimi、MiniMax、阶跃星辰和通义千问采用厂商中国区官方价。'],
        ['节省金额', '仅统计按基础档计费且各项单价均已核实的调用。后续调价不影响历史记录。'],
      ],
      priceListUpdated: (day) => `厂商官方价核对日期 ${day}`,
      priceOfficial: (i, o) => `官方 ${i} / ${o}`,
      priceFromList: (o) => [`${o.vendor ?? ''} ${o.vendorModel ?? ''}`.trim(), '官方价', o.source ? `来源：${o.source}` : ''].filter(Boolean).join(' · '),
      priceFromCatalog: (o) => (o.official ? `官方价：厂商公开价，${o.checkedOn ? `核对于 ${o.checkedOn}，` : ''}ModelGo 价格目录的折前价与它一致` : '标价：ModelGo 价格目录里的折前价'),
      pricePeakNow: '高峰价',
      priceInPeak: (cell) => `现在是高峰时段：${cell}`,
      pricePeakRule: (days, ranges, how, zone) => `${days} ${ranges} 高峰 ${how}（${zone}）`,
      pricePeakDays: (days) => (days.length === 5 && WEEKDAYS.slice(0, 5).every((d) => days.includes(d)) ? '工作日' : dayNames(ZH_DAYS, days, '每天', '、', '至')),
      listSep: '、',
      startWith: '开始会话',
      startWithLabel: (id) => `开始会话，使用 ${id}`,
      startFailed: (id) => `切换至 ${id} 失败，请在模型选择器中重试。`,
      startDone: (id) => `已切换至 ${id}，并设为新会话默认模型。`,
      usageVsOfficial: '比官方价省',
      usageVsOfficialMore: '比官方价多花',
      usageVsOfficialNone: '这些调用没有 ModelGo 价格，无法和官方价对比',
      // A call is left out for want of a checked price, but also for a higher band, an unchecked cache price or no saved estimate: said as such.
      usageVsOfficialSub: (was, now, calls) => calls ? `官方价 ${was} · ModelGo ${now} · ${calls} 次调用` : '暂无可比调用',
      usageVsOfficialInfo: (calls, left) => `已对比 ${calls} / ${calls + left} 次调用。` + (left ? `${left} 次缺少可比价格，未计入。自 0.10.0 版起记录调用时的对照价。` : '按相同用量下的厂商官方价与 ModelGo 估算费用计算差额。'),
    });
    Object.assign(EN, {
      modelDiscount: (d, promo, short) => short ? `−${d.off}%` : `${d.off}% off`,
      modelDiscountLabel: (_, d) => `${d.off}% below the ${d.official ? 'official' : 'list'} price`,
      comparisonPrice: (d, price) => `${d.official ? 'Official price' : 'List price'} ${price}`,
      discText: (d) => `${d.off}% off`,
      discSub: () => '',
      discLabel: (d) => `${d.off}% below the ${d.official ? 'official' : 'list'} price`,
      priceGuide: [
        ['Unit prices', 'Prices are per million tokens, shown as input / output.'],
        ['Discounts', 'Hover over or focus a discount label to see the provider’s official price or ModelGo’s list price before discounts.'],
        ['Estimates', EN.costNote],
      ],
      priceRulesTitle: 'Billing and discount details',
      priceRules: [
        ['Charges', 'Input, output, cache reads and cache writes are priced separately. Select the amount below a reply for a breakdown by token type and call.'],
        ['Context tiers', 'The total input token count determines the pricing tier for the entire request.'],
        ['Peak rates', 'The request start time determines the rate or multiplier, including cache reads and writes. Unless otherwise specified, peak rates apply Monday through Friday, including public holidays.'],
        ['Discounts', 'The label shows the smaller of the input and output discounts at standard rates. It appears only when both rates are below a valid reference price.'],
        ['Regional rates', 'Comparisons for GLM, Kimi, MiniMax, StepFun and Qwen use official prices for mainland China.'],
        ['Savings', 'Only base-tier calls with verified prices for all usage types count. Each comparison uses prices at the time of the call, regardless of later changes.'],
      ],
      priceListUpdated: (day) => `Official prices checked on ${day}`,
      priceOfficial: (i, o) => `Official ${i} / ${o}`,
      priceFromList: (o) => [`${o.vendor ?? ''} ${o.vendorModel ?? ''}`.trim(), 'official price', o.source ? `source: ${o.source}` : ''].filter(Boolean).join(' · '),
      priceFromCatalog: (o) => (o.official ? `Official price: the vendor's published price${o.checkedOn ? `, checked on ${o.checkedOn}` : ''}; the pre-promotion price in the ModelGo price catalog agrees with it` : 'List price: the pre-promotion price in the ModelGo price catalog'),
      pricePeakNow: 'peak',
      priceInPeak: (cell) => `Peak hours now: ${cell}`,
      pricePeakRule: (days, ranges, how, zone) => `Peak hours ${days} ${ranges}: ${how} (${zone})`,
      pricePeakDays: (days) => (days.length === 5 && WEEKDAYS.slice(0, 5).every((d) => days.includes(d)) ? 'weekdays' : dayNames(EN_DAYS, days, 'every day', ', ', '–')),
      listSep: ', ',
      startWith: 'New chat',
      startWithLabel: (id) => `Start a new conversation with ${id}`,
      startFailed: (id) => `Could not switch to ${id}. Retry in the model picker.`,
      startDone: (id) => `Switched to ${id} for this session and new sessions.`,
      usageVsOfficial: 'Saved vs. official',
      usageVsOfficialMore: 'More than official',
      usageVsOfficialNone: 'These calls have no ModelGo price to compare with the official one',
      usageVsOfficialSub: (was, now, calls) => calls ? `Official ${was} · ModelGo ${now} · ${calls} ${calls === 1 ? 'call' : 'calls'}` : 'No comparable calls',
      usageVsOfficialInfo: (calls, left) => `Compared ${calls} of ${calls + left} calls. ` + (left ? `Excluded ${left} without comparable prices. Version 0.10.0 introduced per-call price records for comparisons.` : 'Compares the official price with the estimated ModelGo cost for the same usage.'),
    });

    // Strings for the website's offers in the banner, the saving in usage, and a price that may be low.
    Object.assign(ZH, {
      newsLabel: '最新动态',
      newsOffer: '限时优惠',
      newsLaunch: '模型上新',
      newsSignup: '注册福利',
      newsPrev: '上一条',
      newsNext: '下一条',
      newsCount: (i, n) => `${i} / ${n}`,
      newsGoModel: (id) => `在“模型”页查看 ${id}`,
      usageVsOfficialLine: (was, now) => `同样的用量按官方价是 ${was}，ModelGo 是 ${now}`,
      priceLowestTier: '按最低档估算，可能偏低',
      priceLowestTierHint: '这个模型按服务档位（default / flex / priority）分价，价格目录里写的是最便宜的一档；一次调用用的是哪一档目前读不到，所以按这个价格估算的费用可能偏低。',
    });
    Object.assign(EN, {
      newsLabel: 'Updates',
      newsOffer: 'Limited offer',
      newsLaunch: 'New model',
      newsSignup: 'Signup bonus',
      newsPrev: 'Previous',
      newsNext: 'Next',
      newsCount: (i, n) => `${i} / ${n}`,
      newsGoModel: (id) => `See ${id} on the Models tab`,
      usageVsOfficialLine: (was, now) => `The same usage at official prices: ${was}; on ModelGo: ${now}`,
      priceLowestTier: 'Estimated at the cheapest tier; may be low',
      priceLowestTierHint: 'This model is priced by service tier (default / flex / priority) and the price catalog lists the cheapest one. Which tier a call used cannot be read yet, so estimates at this price may be low.',
    });

    /**
     * What each self-check result means and what to do about it: a title, then
     * `[finding, next step]` by result code. Codes come from lib/diagnose.js.
     */
    const CHECKS = {
      zh: {
        dsh: ['DSH 版本', {
          OK: (d) => [`${d.version}，在支持范围内。`],
          UNSUPPORTED: (d) => [`${d.version} 不在支持范围（${d.from} 起，不含 ${d.below} 及其预发布版）。`, '请把 DSH 或本插件更新到最新版。'],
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
          INVALID_CREDENTIAL: () => ['已保存的密钥含有空格或特殊字符。', '请重新复制完整的密钥，再点本页上方的“更换密钥”。'],
          NOT_MODELGO: () => ['已保存的不是 ModelGo 密钥。', 'ModelGo 密钥以 mgk_ 开头，请点本页上方的“更换密钥”。'],
          REJECTED: (d) => [`ModelGo 不接受这个密钥（HTTP ${d.status}）。`, '它可能已被删除或停用。请在 ModelGo 控制台确认，或点本页上方的“更换密钥”。'],
          UNVERIFIED: () => ['已填写，但没能验证。', '请稍后重新自检；如果连接有问题，先解决它。'],
        }],
        models: ['模型列表', {
          OK: (d) => [`读到 ${d.chat} 个对话模型，选择器里显示 ${d.shown} 个。`],
          NONE: () => ['这个密钥没有可用的对话模型。', '请在 ModelGo 控制台检查它的模型权限。'],
          ALL_HIDDEN: () => ['所有模型都被隐藏了。', '请在“模型管理”页签里至少打开一个，然后保存。'],
          PINNED_MISSING: (d) => [`配置文件里有 ${d.missing.length} 个模型站点没有提供：${d.missing.slice(0, 3).join('、')}${d.missing.length > 3 ? '…' : ''}。`, '请从 sites.modelgo.models 里删掉，或检查密钥权限。'],
          UNREADABLE: () => ['模型列表没有读完。', '请稍后重新自检。'],
          NEEDS_KEY: () => ['其他问题解决后才能检查。'],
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
          NO_MODEL: () => ['已开启，但没有选择生图模型，所以不会生效。', '请在“图像生成”页签里选择一个模型。'],
          MODEL_GONE: (d) => [`站点不再提供 ${d.model}。`, '请在“图像生成”页签里换一个模型。'],
          UNREADABLE: (d) => [`读不到 ${d.model} 的信息。`, '请稍后重新自检。'],
          NEEDS_KEY: () => ['其他问题解决后才能检查。'],
        }],
      },
      en: {
        dsh: ['DSH version', {
          OK: (d) => [`${d.version} is supported.`],
          UNSUPPORTED: (d) => [`${d.version} is outside the supported range (${d.from} or later, but not ${d.below} or its prereleases).`, 'Update DSH or this plugin to the latest version.'],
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
          INVALID_CREDENTIAL: () => ['The saved key contains spaces or special characters.', 'Copy the complete key again, then use “Replace key” at the top of this page.'],
          NOT_MODELGO: () => ['The saved key is not a ModelGo key.', 'A ModelGo key starts with mgk_. Use “Replace key” at the top of this page.'],
          REJECTED: (d) => [`ModelGo did not accept this key (HTTP ${d.status}).`, 'It may have been deleted or disabled. Check it in the ModelGo console, or use “Replace key” at the top of this page.'],
          UNVERIFIED: () => ['A key is set but could not be verified.', 'Run the check again later. If the connection has a problem, fix that first.'],
        }],
        models: ['Model list', {
          OK: (d) => [`${d.chat} chat models found, ${d.shown} shown in the picker.`],
          NONE: () => ['This key has no chat models available.', 'Check its model permissions in the ModelGo console.'],
          ALL_HIDDEN: () => ['Every model is hidden.', 'Turn on at least one in the “Models” tab, then save.'],
          PINNED_MISSING: (d) => [`Your config file lists ${d.missing.length} models the site does not offer: ${d.missing.slice(0, 3).join(', ')}${d.missing.length > 3 ? '…' : ''}.`, 'Remove them from sites.modelgo.models, or check the key\'s permissions.'],
          UNREADABLE: () => ['The model list could not be read completely.', 'Run the check again later.'],
          NEEDS_KEY: () => ['Checked once the other problem is fixed.'],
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
          NO_MODEL: () => ['On, but no image model is selected, so it has no effect.', 'Pick a model in the “Images” tab.'],
          MODEL_GONE: (d) => [`The site no longer offers ${d.model}.`, 'Pick another model in the “Images” tab.'],
          UNREADABLE: (d) => [`Details of ${d.model} could not be read.`, 'Run the check again later.'],
          NEEDS_KEY: () => ['Checked once the other problem is fixed.'],
        }],
      },
    };
    const strings = () => (/^zh/i.test(document.documentElement.lang || navigator.language || '') ? ZH : EN);

    // Neutral colours are the host's own tokens, so the page follows light and dark
    // themes. The accent is ModelGo blue: the host's brand token is black and white.
    const CSS = `
      body{--mgo-blue:#2f5bff;--mgo-blue-hover:#2449db;--mgo-blue-text:#2b55e6;--mgo-blue-soft:#edf2ff;--mgo-ink:var(--dsw-alias-label-primary,#17191d);--mgo-ink2:var(--dsw-alias-label-secondary,#57606a);--mgo-ink3:var(--dsw-alias-label-tertiary,#7d8591);--mgo-line:var(--dsw-alias-border-l2,rgba(0,0,0,.1));--mgo-hair:var(--dsw-alias-border-l1,rgba(0,0,0,.05));--mgo-card:var(--dsw-alias-bg-layer-1,#fff);--mgo-soft:#f4f5f8;--mgo-hover:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));--mgo-ok:#128a3e;--mgo-ok-fill:#16a34a;--mgo-ok-soft:#e9f7ee;--mgo-bad:#cf2525;--mgo-bad-soft:#fdeeee;--mgo-warn:#a04c05;--mgo-warn-soft:#fff6e6;--mgo-off:#c9ced8;--mgo-glass:rgba(255,255,255,.66);--mgo-glass-line:rgba(255,255,255,.75);
        --mgo-hero:radial-gradient(60% 130% at 8% 0,#3b5bff66,transparent),radial-gradient(55% 130% at 62% 110%,#14b8d455,transparent),radial-gradient(50% 120% at 100% 0,#22d36a55,transparent),#f4f5f8}
      body[data-ds-dark-theme]{--mgo-blue-hover:#4a70ff;--mgo-blue-text:#8fb0ff;--mgo-blue-soft:#1f2a45;--mgo-card:var(--dsw-alias-bg-layer-1,#1b1c20);--mgo-soft:#22242a;--mgo-ok:#4ade80;--mgo-ok-soft:#16291e;--mgo-bad:#ff8080;--mgo-bad-soft:#331c1e;--mgo-warn:#fbbf60;--mgo-warn-soft:#2d2618;--mgo-off:#4a4e58;--mgo-glass:rgba(24,26,32,.62);--mgo-glass-line:rgba(255,255,255,.12);
        --mgo-hero:radial-gradient(60% 130% at 8% 0,#3b5bff80,transparent),radial-gradient(55% 130% at 62% 110%,#14b8d455,transparent),radial-gradient(50% 120% at 100% 0,#22d36a66,transparent),#1b1d24}
      .mgo-card,.mgo-page,.mgo-tool{font-size:13px;line-height:1.5}
      .mgo-card{display:flex;flex-direction:column;gap:8px;margin-top:8px;color:var(--mgo-ink)}
      .mgo-main{height:100%;overflow:auto;box-sizing:border-box;padding:32px clamp(20px,5vw,64px) 48px}
      .mgo-main>*{max-width:1040px;margin:0 auto}
      .mgo-stack{display:flex;flex-direction:column;gap:12px}
      .mgo-back{align-self:flex-start}
      .mgo-usage-head{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px}
      .mgo-usage-head h2{margin:0}
      .mgo-usage-head>.mgo-grow{min-width:240px}
      .mgo-usage-hero{padding:16px}
      .mgo-peak{container:peak / inline-size;width:calc(100% - 24px);max-width:712px;margin:0 auto 6px;color:var(--mgo-ink);font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums}
      .mgo-peak *{box-sizing:border-box}
      .mgo-peak-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;align-items:center;padding:5px 6px 5px 11px;border:1px solid var(--mgo-line);border-radius:10px;background:var(--mgo-card)}
      .mgo-peak-row p{margin:0}
      .mgo-peak-line,.mgo-peak-actions,.mgo-peak-alt{display:flex;align-items:center;gap:6px;min-width:0}
      .mgo-peak-line .mgo-peak-chip{margin:0;white-space:nowrap;font-size:11px;line-height:20px}
      .mgo-peak-line .mgo-saving-info{flex:none;margin-left:-4px}
      .mgo-peak-line time,.mgo-peak-off{white-space:nowrap;color:var(--mgo-ink2)}
      .mgo-peak strong{font-weight:500}
      .mgo-peak-actions{grid-area:1/-2;gap:2px}
      .mgo-peak-actions button{display:grid;place-items:center;padding:0}
      /* Side by side when both fit whole, else one under the other: a model's name is what the line is for. */
      .mgo-peak-alts{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:4px 10px;min-width:0}
      .mgo-peak-alt{flex:1 1 auto;max-width:100%;gap:4px}
      .mgo-peak-alt .mgo-logo{box-shadow:none}
      .mgo-peak-off,.mgo-peak-note{font-size:11.5px}
      .mgo-peak-note{grid-column:1/-1;color:var(--mgo-ink2)}
      .mgo-peak button.mgo-peak-action{cursor:pointer;background:none;color:var(--mgo-ink2);font:inherit;white-space:nowrap;border:0;border-radius:6px;padding:0 5px;height:24px}
      .mgo-peak button.mgo-peak-switch{margin-left:auto;color:var(--mgo-blue-text);font-weight:500}
      .mgo-peak button.mgo-peak-action:hover:not(:disabled){background:var(--mgo-hover)}
      .mgo-peak button.mgo-peak-action:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:1px}
      .mgo-peak button.mgo-peak-action:disabled{opacity:.6;cursor:wait}
      .mgo-peak-row [role=alert]{grid-column:1/-1}
      @container peak (min-width:680px){
        .mgo-peak-row:has(.mgo-peak-alt:only-child){grid-template-columns:minmax(0,1fr) auto auto}
        .mgo-peak-alts:has(>:only-child){grid-area:1/2;border-left:1px solid var(--mgo-line);padding-left:10px}
      }
      @container peak (max-width:420px){
        .mgo-peak-row{column-gap:4px;padding-left:8px}
        .mgo-peak-line .mgo-ellipsis{display:none}
      }
      @container peak (max-width:370px){
        .mgo-peak-alt{display:grid;grid-template-columns:15px minmax(0,1fr) auto;row-gap:0}
        .mgo-peak-off{grid-area:2/2/3/-1}
        .mgo-peak-switch{grid-area:1/3}
      }
      .mgo-custom{display:flex;flex-direction:column;gap:6px}
      .mgo-date-field{display:flex;align-items:center;gap:6px}
      .mgo-date{flex:0 0 auto;min-width:0;width:150px;height:32px;padding:0 10px;font:inherit;font-size:13px;font-variant-numeric:tabular-nums;color-scheme:light}
      body[data-ds-dark-theme] .mgo-date{color-scheme:dark}
      .mgo-box h4{margin:0}
      .mgo-usage-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
      .mgo-tile{display:flex;flex-direction:column;gap:2px;min-width:0}
      .mgo-tile .mgo-note{overflow-wrap:anywhere}
      .mgo-token-part{display:inline-block;max-width:100%}
      /* Label, figure, note: each tile spans three rows of the row it sits in, so a label that wraps
         lowers every figure of that row alike and the figures stay on one line. */
      @supports (grid-template-rows:subgrid){
        .mgo-usage-tiles{grid-auto-rows:auto;row-gap:0}
        .mgo-usage-tiles>.mgo-tile{display:grid;grid-row:span 3;grid-template-rows:subgrid;align-content:start;row-gap:2px;margin-bottom:12px}
        .mgo-usage-tiles.six>.mgo-tile{margin-bottom:10px}
      }
      /* six totals: one row of six, three and three when narrower, never five and one */
      .mgo-usage-tiles.six{grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}
      .mgo-usage-tiles.six .mgo-big{font-size:20px}
      @container mgo (max-width:820px){.mgo-usage-tiles.six{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @container mgo (max-width:420px){.mgo-usage-tiles.six{grid-template-columns:repeat(2,minmax(0,1fr))}}
      .mgo-tile .mgo-big{font-size:24px}
      .mgo-tile.wide .mgo-big{font-size:28px;color:var(--mgo-blue-text)}
      .mgo-tile.wide .mgo-amt{color:inherit}
      .mgo-usage-grid{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:14px}
      .mgo-usage-grid.even{grid-template-columns:repeat(2,minmax(0,1fr))}
      @container mgo (max-width:760px){.mgo-usage-grid,.mgo-usage-grid.even{grid-template-columns:minmax(0,1fr)}}
      .mgo-box{display:flex;flex-direction:column;gap:10px;min-width:0;padding:14px 16px;border:1px solid var(--mgo-line);border-radius:16px;background:var(--mgo-card)}
      .mgo-box-title{font-size:14px;font-weight:600}
      .mgo-box .mgo-rules{border:0;border-radius:0;background:none}
      .mgo-box .mgo-rule{padding:8px 0}
      .mgo-amt{font-variant-numeric:tabular-nums;color:var(--mgo-ink)}
      .mgo-section-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
      .mgo-est{font-size:11px;color:var(--mgo-ink3)}
      .mgo-chart{display:block;width:100%;height:auto;overflow:visible}
      .mgo-chart text{fill:var(--mgo-ink3);font-size:11px;font-variant-numeric:tabular-nums}
      .mgo-chart .grid{stroke:var(--mgo-hair)}
      .mgo-chart .base{stroke:var(--mgo-line)}
      .mgo-chart .hit{fill:transparent}
      .mgo-chart .bar{fill:var(--mgo-blue)}
      .mgo-chart .day:hover .bar{fill:var(--mgo-blue-hover)}
      .mgo-chart .day:hover .hit{fill:var(--mgo-hover)}
      .mgo-activity-modes{display:flex;gap:12px}
      .mgo-page .mgo-activity-modes button{padding:3px 0;font:inherit;font-size:13px;font-weight:500;color:var(--mgo-ink2);border:0;background:none;cursor:pointer}
      .mgo-page .mgo-activity-modes button[aria-pressed=true]{font-weight:650;color:var(--mgo-ink)}
      .mgo-page .mgo-activity-modes button:hover{color:var(--mgo-blue-text)}
      .mgo-activity-modes button:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:2px;border-radius:3px}
      .mgo-activity{--gap:clamp(1px,.36cqw,4px);display:grid;gap:8px;margin-top:4px}
      .mgo-heat,.mgo-months{display:grid;grid-template-columns:repeat(var(--weeks),minmax(0,1fr));gap:var(--gap)}
      .mgo-heat{aspect-ratio:var(--weeks) / 7;width:100%}
      .mgo-heat-week{display:grid;grid-template-rows:repeat(7,minmax(0,1fr));gap:var(--gap);min-width:0}
      .mgo-heat-day{display:block;background:var(--mgo-soft);border-radius:clamp(1px,.42cqw,4px);position:relative}
      .mgo-heat-day:only-child{grid-row:1 / -1}
      .mgo-heat-day.missing{background:color-mix(in srgb,var(--mgo-soft) 75%,var(--mgo-card))}
      .mgo-months{font-size:12px;color:var(--mgo-ink3);white-space:nowrap}
      .mgo-months span:last-child{justify-self:end}
      @container mgo (max-width:600px){.mgo-months span:nth-child(odd){display:none}.mgo-activity-modes{gap:9px}}
      .mgo-heat-day.l0{background:color-mix(in srgb,var(--mgo-ink3) 9%,var(--mgo-soft))}
      .mgo-heat-day.l1{background:#cbe5ff}
      .mgo-heat-day.l2{background:#68b4ff}
      .mgo-heat-day.l3{background:#0987ff}
      .mgo-heat-day.l4{background:#00519b}
      body[data-ds-dark-theme] .mgo-heat-day.l1{background:#184473}
      body[data-ds-dark-theme] .mgo-heat-day.l2{background:#2269aa}
      body[data-ds-dark-theme] .mgo-heat-day.l3{background:#2997ff}
      body[data-ds-dark-theme] .mgo-heat-day.l4{background:#87caff}
      .mgo-heat-day[tabindex]:is(:hover,:focus-visible){outline:1px solid var(--mgo-ink2);outline-offset:1px;z-index:1}
      .mgo-heat-day[tabindex]:is(:hover,:focus-visible)::after{content:attr(aria-label);pointer-events:none;position:absolute;bottom:calc(100% + 6px);right:0;background:var(--mgo-ink);color:var(--mgo-card);font-size:12px;line-height:1.5;width:max-content;max-width:min(65cqw,420px);padding:6px 10px;border-radius:7px}
      .mgo-share{height:6px;margin-top:6px;border-radius:99px;background:var(--mgo-soft);overflow:hidden}
      .mgo-share>span{display:block;height:100%;border-radius:99px;background:var(--mgo-blue)}
      .mgo-input-head{display:flex;align-items:center;flex-wrap:wrap;gap:6px 16px}
      .mgo-input-head>div{display:flex;align-items:center;gap:5px;margin-right:auto}
      .mgo-input-head .mgo-note{font-variant-numeric:tabular-nums}
      .mgo-input-head .mgo-hover-tip{gap:8px}
      .mgo-input-tip{color:var(--mgo-blue-text)}
      .mgo-input-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
      .mgo-input-table :is(th,td){font-weight:400;text-align:right;padding:8px 0 8px 14px}
      .mgo-input-table tr>:first-child{text-align:left;padding-left:0;width:20%}
      .mgo-input-table tr>:nth-child(2){width:43%}
      .mgo-input-table thead th{color:var(--mgo-ink2);font-size:12px}
      .mgo-input-table tbody tr{border-top:1px solid var(--mgo-hair)}
      .mgo-input-table tbody tr:hover{background:var(--mgo-soft)}
      .mgo-input-table tfoot :is(th,td){border-top:1px solid var(--mgo-line);font-weight:600;padding-top:11px;padding-bottom:0}
      .mgo-input-share{display:flex;align-items:center;gap:12px;justify-content:flex-end}
      .mgo-input-share .mgo-share{flex:1;margin:0;height:5px}
      .mgo-input-share>span:last-child{min-width:48px}
      @container mgo (max-width:660px){
        .mgo-input-table tr>:is(:first-child,:nth-child(2)){width:auto}
        .mgo-input-table :is(th,td){padding-left:7px;font-size:12px;overflow-wrap:anywhere}
        .mgo-input-share .mgo-share{display:none}
        .mgo-input-share>span:last-child{min-width:0}
        .mgo-input-head>div{width:100%}
      }
      .mgo-stat-title,.mgo-stat-name{display:flex;align-items:center;gap:5px;min-width:0}
      .mgo-stat-title .mgo-saving-info,.mgo-stat-name>:first-child{flex:none}
      .mgo-stat-name{gap:8px}
      .mgo-box-timing h4{font-size:13px;font-weight:600}
      .mgo-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 0;margin:6px 0;font-variant-numeric:tabular-nums}
      .mgo-metrics>div{display:grid;gap:4px}
      .mgo-metrics>div+div{border-left:1px solid var(--mgo-line);padding-left:clamp(10px,2cqw,24px)}
      .mgo-metrics strong{font-size:clamp(17px,2.5cqw,22px);font-weight:600;letter-spacing:-.4px;line-height:1.3}
      .mgo-phases,.mgo-performance{border-top:1px solid var(--mgo-hair);padding-top:13px;margin-top:4px}
      .mgo-performance h4{margin-bottom:6px}
      .mgo-phase-bar{display:flex;height:8px;margin-top:10px;border-radius:99px;background:var(--mgo-soft);overflow:hidden}
      .mgo-phase-bar>span{display:block;height:100%;min-width:1px}
      .mgo-legend{display:flex;flex-wrap:wrap;gap:6px 20px;margin:10px 0 0;color:var(--mgo-ink2);font-size:12px;font-variant-numeric:tabular-nums}
      .mgo-legend-item{display:inline-flex;align-items:center;gap:6px;white-space:nowrap}
      .mgo-legend-item strong{color:var(--mgo-ink);font-weight:500}
      .mgo-swatch{display:inline-block;flex:none;width:8px;height:8px;border-radius:2px}
      .mgo-ph-wait{background:#5476ff}
      .mgo-ph-reasoning{background:#a588f7}
      .mgo-ph-text{background:#18b6a1}
      .mgo-ph-toolArgs{background:#efa24f}
      .mgo-stats-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
      .mgo-stats-table :is(th,td){text-align:right;vertical-align:middle;padding:8px 0 8px 10px;font-weight:400}
      .mgo-stats-table th:first-child{padding-left:0;text-align:left;width:30%;max-width:0}
      .mgo-stats-table thead th{color:var(--mgo-ink2);font-size:12px}
      .mgo-stats-table tbody tr{border-top:1px solid var(--mgo-hair)}
      .mgo-stats-table tbody tr:hover{background:var(--mgo-soft)}
      .mgo-stats-table strong{font-weight:500}
      .mgo-stats-table tbody tr:last-child>*{padding-bottom:2px}
      @container mgo (width > 720px){:is(.mgo-box-distribution,.mgo-box-models) td:nth-child(2){width:30%}}
      .mgo-box-sessions td:nth-child(2){color:var(--mgo-ink2)}
      .mgo-performance th:first-child{width:24%}
      .mgo-performance td{white-space:nowrap}
      .mgo-box-rules{flex-flow:row wrap;align-items:center;justify-content:space-between}
      .mgo-box-rules>.mgo-rules{width:100%}
      @container mgo (max-width:720px){
        .mgo-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
        .mgo-metrics>div:nth-child(3){border:none;padding:0}
        .mgo-stats-table,.mgo-stats-table tbody{display:block}
        .mgo-stats-table thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
        .mgo-stats-table tbody tr{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;padding:10px 0}
        .mgo-stats-table tbody tr:last-child{padding-bottom:0}
        .mgo-box-timing .mgo-stats-table tbody tr{grid-template-columns:repeat(3,minmax(0,1fr))}
        .mgo-stats-table tbody tr>:is(td,th){width:auto;max-width:none;padding:0;text-align:left;white-space:normal;overflow-wrap:anywhere}
        .mgo-stats-table tbody th:first-child{grid-column:1/-1;min-width:0;width:100%;max-width:100%}
        .mgo-stats-table td::before{content:attr(data-label);display:block;font-size:11px;color:var(--mgo-ink2);margin-bottom:2px}
        :is(.mgo-box-distribution,.mgo-box-models,.mgo-box-turns) .mgo-input-share{justify-content:start}
        :is(.mgo-box-distribution,.mgo-box-models,.mgo-box-turns) .mgo-share{display:none}
        .mgo-box-sessions td:nth-child(2){color:var(--mgo-ink)}
      }
      @container mgo (max-width:510px){
        .mgo-stats-table tbody tr,.mgo-box-timing .mgo-stats-table tbody tr{grid-template-columns:repeat(2,minmax(0,1fr))}
        .mgo-box-distribution .mgo-row{flex-wrap:wrap}
        .mgo-box-distribution .mgo-pill{padding-inline:8px}
      }
      .mgo-ph-other{background:color-mix(in srgb,var(--mgo-off) 50%,var(--mgo-card))}
      .mgo-right{flex:none;min-width:84px;text-align:right;font-variant-numeric:tabular-nums}
      .mgo-ellipsis{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .mgo-path{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere;color:var(--mgo-ink3)}
      .mgo-box-recent .mgo-recent-toggle{align-self:center;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border:0;background:none;color:var(--mgo-ink2);font:inherit;font-size:12px;cursor:pointer}
      .mgo-box-recent .mgo-recent-toggle:hover{color:var(--mgo-ink)}
      .mgo-recent-toggle[aria-expanded=true] svg{transform:rotate(180deg)}
      .mgo-table-wrap{border:1px solid var(--mgo-line);border-radius:12px;overflow:auto}
      .mgo-table{width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums}
      .mgo-table th{padding:8px 12px;border-bottom:1px solid var(--mgo-line);font-weight:500;color:var(--mgo-ink2);text-align:right;white-space:nowrap}
      .mgo-table td{padding:7px 12px;border-top:1px solid var(--mgo-hair);text-align:right;white-space:nowrap}
      .mgo-table tr:first-child td{border-top:0}
      .mgo-table :is(th,td):nth-child(-n+2){text-align:left}
      .mgo-cell-model{display:inline-flex;align-items:center;gap:6px}
      .mgo-page{display:flex;flex-direction:column;gap:18px;color:var(--mgo-ink);container:mgo / inline-size}
      .mgo-page *,.mgo-card *{box-sizing:border-box}
      .mgo-page :where(h3,p,ul,fieldset){margin:0;padding:0;border:0;list-style:none}
      .mgo-row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
      .mgo-grow{flex:1;min-width:0}
      .mgo-dot{flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px;background:var(--mgo-ink3)}
      .mgo-dot.ok{background:var(--mgo-ok-fill)}
      .mgo-dot.bad{background:var(--mgo-bad)}
      .mgo-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
      .mgo-label{font-size:12px;color:var(--mgo-ink2)}
      .mgo-input{flex:1;min-width:180px;height:34px;padding:0 12px;border-radius:10px;border:1px solid var(--mgo-line);background:var(--mgo-card);color:var(--mgo-ink);font:12px ui-monospace,SFMono-Regular,Menlo,monospace}
      .mgo-input::placeholder{color:var(--mgo-ink3)}
      .mgo-input:focus{outline:2px solid var(--mgo-blue);outline-offset:-1px}
      .mgo-text{font-family:inherit;font-size:13px}
      .mgo-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:34px;padding:0 14px;border-radius:10px;border:1px solid var(--mgo-line);background:var(--mgo-card);color:var(--mgo-ink);font:inherit;font-size:13px;text-decoration:none;cursor:pointer;white-space:nowrap}
      .mgo-btn:hover:not(:disabled){background:linear-gradient(var(--mgo-hover),var(--mgo-hover)),var(--mgo-card)}
      .mgo-btn.primary{border-color:transparent;background:var(--mgo-blue);color:#fff}
      .mgo-btn.primary:hover:not(:disabled){background:var(--mgo-blue-hover)}
      .mgo-btn.danger{color:var(--mgo-bad)}
      .mgo-btn.quiet{height:28px;padding:0 8px;border-color:transparent;background:none;font-size:12px;color:var(--mgo-ink2)}
      .mgo-btn.quiet:hover:not(:disabled){background:var(--mgo-hover);color:var(--mgo-ink)}
      .mgo-btn:disabled{opacity:.5;cursor:default}
      .mgo-btn:focus-visible,.mgo-link:focus-visible,.mgo-image:focus-visible,.mgo-page input:not(.mgo-input):focus-visible,.mgo-page summary:focus-visible,.mgo-page [tabindex]:focus-visible,.mgo-tab:focus-visible,.mgo-fold:focus-visible,.mgo-pill:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:2px}
      .mgo-msg{font-size:12px;overflow-wrap:anywhere}
      .mgo-dot,.mgo-badge,.mgo-switch,.mgo-switch::after,.mgo-pill,.mgo-tag{corner-shape:round}
      .mgo-msg.warn{color:var(--mgo-warn)}
      .mgo-msg.ok{color:var(--mgo-ok)}
      .mgo-msg.bad{color:var(--mgo-bad)}
      .mgo-link{font-size:12px;color:var(--mgo-blue-text);text-decoration:none;white-space:nowrap;border-radius:4px}
      .mgo-link:hover{text-decoration:underline}
      .mgo-title{font-size:15px;font-weight:600;line-height:1.5}
      .mgo-note{font-size:12px;color:var(--mgo-ink2);overflow-wrap:anywhere}
      .mgo-dim{color:var(--mgo-ink3)}
      .mgo-notice{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;padding:10px 14px;border-radius:10px;background:var(--mgo-soft);color:var(--mgo-ink2);overflow-wrap:anywhere}
      .mgo-notice.warn{background:var(--mgo-warn-soft);color:var(--mgo-warn)}
      .mgo-notice.bad{background:var(--mgo-bad-soft);color:var(--mgo-bad)}
      .mgo-notice.ok{background:var(--mgo-ok-soft);color:var(--mgo-ok)}
      .mgo-empty{padding:40px 20px;border:1px dashed var(--mgo-line);border-radius:14px;text-align:center;color:var(--mgo-ink2)}
      .mgo-vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}

      .mgo-hero{display:flex;flex-direction:column;gap:18px;padding:22px;border-radius:20px;background:var(--mgo-hero)}
      .mgo-hero-head{display:flex;flex-wrap:wrap;align-items:center;gap:12px}
      .mgo-hero-title{font-size:18px;font-weight:600;line-height:1.4}
      .mgo-marks{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
      /* As tall as the row of marks it stands in for. */
      .mgo-logo.tile{border-radius:9px;background:rgba(255,255,255,.9);box-shadow:inset 0 0 0 1px rgba(255,255,255,.95),0 1px 3px rgba(5,50,255,.12)}
      body[data-ds-dark-theme] .mgo-logo.tile{background:rgba(255,255,255,.86);box-shadow:inset 0 0 0 1px rgba(255,255,255,.4),0 1px 3px rgba(0,0,0,.3)}
      .mgo-keyval.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.02em}
      .mgo-keyval small{font-family:inherit}
      .mgo-setup{display:flex;flex-direction:column;gap:10px;padding:18px 20px;border-color:var(--mgo-line);background:var(--mgo-card)}
      .mgo-page .mgo-steps{display:flex;flex-direction:column;gap:4px;padding-left:20px;list-style:decimal;color:var(--mgo-ink2)}
      .mgo-page .mgo-promo ul{display:flex;flex-wrap:wrap;gap:4px 18px;font-size:12px;line-height:1.5;color:var(--mgo-ink2)}
      .mgo-promo li::before{content:"";flex:none;width:4px;height:4px;border-radius:50%;background:var(--mgo-ink3)}
      .mgo-promo li{display:flex;align-items:center;gap:6px}
      .mgo-page .mgo-fresh-go{height:24px;padding:0 7px;color:var(--mgo-blue-text)}
      .mgo-pick .mgo-tag-new{display:inline-block;margin-left:8px;vertical-align:1px}
      .mgo-fresh-mark{flex:none;display:inline-flex;align-items:center;height:18px;padding:0 6px;border-radius:99px;font-size:11px;font-weight:500;line-height:1;color:#fff;background:var(--mgo-blue,#2f5bff);white-space:nowrap}
      .mgo-fresh-mark.dot{width:7px;height:7px;padding:0;border-radius:50%;box-shadow:0 0 0 2px var(--mgo-card)}
      .mgo-fresh-setting{margin-top:6px}
      .mgo-setting-label{display:flex;align-items:center;gap:4px}
      .mgo-setting-label.mgo-grow{min-width:max-content}
      .mgo-choices .mgo-cards{grid-template-columns:repeat(auto-fit,minmax(min(290px,100%),1fr))}
      .mgo-setting-label #mgo-update-rules{width:min(318px,90cqw);gap:7px}
      #mgo-update-rules>span{display:flex;gap:8px}
      #mgo-update-rules>span::before{content:"";flex:none;width:4px;height:4px;margin-top:.62em;border-radius:50%;background:var(--mgo-ink3)}
      .mgo-update{padding:6px 6px 6px 14px;font-size:13px}
      .mgo-update .mgo-btn{height:28px}
      .mgo-update-close{flex:none;width:24px;height:24px;border:0;border-radius:6px;background:none;color:var(--mgo-ink3);font:inherit;font-size:16px;line-height:1;cursor:pointer}
      .mgo-update-close:hover{background:var(--mgo-hover);color:var(--mgo-ink)}
      .mgo-update-close:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:1px}
      .mgo-check-section{display:flex;flex-direction:column;border:1px solid var(--mgo-line);border-radius:14px;background:var(--mgo-card)}
      .mgo-page .mgo-check-toggle{display:flex;align-items:center;gap:10px;width:100%;padding:13px 16px;border:0;border-radius:14px;background:none;color:var(--mgo-ink);font:inherit;text-align:left;cursor:pointer}
      .mgo-check-toggle:hover{background:var(--mgo-hover)}
      .mgo-check-toggle:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:-2px}
      .mgo-check-toggle>svg{flex:none;color:var(--mgo-ink2)}
      .mgo-check-toggle strong{display:block;font-size:14px;font-weight:600}
      .mgo-check-toggle small{display:block;font-size:12px;color:var(--mgo-ink2);overflow-wrap:anywhere}
      .mgo-hero-check{justify-self:start;align-self:flex-start}
      .mgo-check-body{display:grid;gap:12px;min-width:0;padding:4px 16px 16px}
      .mgo-check-body[hidden]{display:none}
      .mgo-updates{display:grid;gap:10px;margin-top:14px;padding-top:14px;border-top:1px solid var(--mgo-line)}
      .mgo-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
      .mgo-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
      .mgo-glass{padding:12px 16px;border:1px solid var(--mgo-glass-line);border-radius:14px;background:var(--mgo-glass)}
      .mgo-big{display:flex;align-items:center;gap:8px;min-height:34px;font-size:22px;font-weight:600;line-height:1.5;font-variant-numeric:tabular-nums}
      .mgo-big .mgo-dot{margin:0}
      .mgo-big small{font-size:12px;font-weight:500;color:var(--mgo-ink2)}
      .mgo-big .mgo-switch{margin-left:auto}
      .mgo-funds{display:flex;flex-direction:column;gap:8px;font-variant-numeric:tabular-nums}
      .mgo-funds-room{min-height:58px}
      .mgo-funds-box{border:1px solid var(--mgo-line);border-radius:11px;font-size:13px;color:var(--mgo-ink2);overflow-wrap:anywhere}
      .mgo-funds-head{min-height:56px;padding:12px 16px;gap:10px 20px}
      .mgo-funds-value{gap:3px 10px;min-width:0}
      .mgo-funds-value+.mgo-funds-value{padding-left:20px;border-left:1px solid var(--mgo-line)}
      .mgo-funds-value strong{color:var(--mgo-ink);font-weight:600;font-size:18px;line-height:1.3}
      .mgo-funds-value small{color:var(--mgo-ink2);font-size:14px;font-weight:400;margin-right:3px}
      .mgo-funds.stale strong{color:var(--mgo-ink2)}
      .mgo-funds-actions{margin-left:auto;gap:12px}
      .mgo-funds-actions button,.mgo-funds-actions .mgo-link{display:inline-flex;align-items:center;gap:5px;padding:5px 9px;font:inherit;font-size:12px;font-weight:500;line-height:18px;border:0;border-radius:6px;cursor:pointer}
      .mgo-funds-actions button{background:none;color:inherit}
      .mgo-funds-actions button:hover{background:var(--mgo-hover);color:var(--mgo-ink)}
      .mgo-funds-actions button[aria-expanded=true] svg{transform:rotate(180deg)}
      .mgo-funds-actions .mgo-link{background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      .mgo-funds-detail{margin:0 16px;border-top:1px solid var(--mgo-line);font-size:12px}
      .mgo-funds-meta{justify-content:space-between;padding:10px 0;gap:4px 12px}
      .mgo-funds-quota{display:inline-flex;align-items:center;gap:4px}
      .mgo-funds-detail strong{font-weight:500;color:var(--mgo-ink)}
      .mgo-limits li{display:grid;grid-template-columns:1.2fr 1fr 1.45fr 1fr 1fr;align-items:center;gap:5px 16px;padding:10px 0;border-bottom:1px solid var(--mgo-hair)}
      .mgo-limits li>:last-child{text-align:right}
      .mgo-limits .over{color:var(--mgo-bad)}
      .mgo-limit-meter{height:5px;background:var(--mgo-soft);overflow:hidden;border-radius:5px}
      .mgo-limit-meter i{display:block;height:100%;border-radius:inherit;background:var(--mgo-blue)}
      @container mgo (max-width:700px){
        .mgo-funds-head{gap:10px 14px}
        .mgo-funds-value{flex-direction:column;align-items:flex-start}
        .mgo-funds-value+.mgo-funds-value{padding-left:14px}
        .mgo-limits li{grid-template-columns:1fr 1fr}
        .mgo-limit-meter{display:none}
        .mgo-limits li>:first-child{grid-column:1 / -1}
        .mgo-limits li>:nth-child(4){text-align:right}
        .mgo-limits li>:last-child{grid-column:1 / -1;text-align:left}
        .mgo-limits li>:last-child:empty{display:none}
      }
      .mgo-blocked p{margin:0}
      .mgo-blocked .mgo-btn{height:28px;font-size:12px}
      .mgo-key{display:flex;flex-direction:column;gap:8px}
      .mgo-hero .mgo-notice{background:var(--mgo-glass)}

      .mgo-tabs{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:4px;padding:4px;border-radius:12px;background:var(--mgo-soft)}
      .mgo-tab{height:34px;padding:0 8px;border:0;border-radius:9px;background:none;color:var(--mgo-ink2);font:inherit;font-size:14px;cursor:pointer}
      .mgo-tab:hover{color:var(--mgo-ink)}
      .mgo-tab[aria-selected=true]{background:var(--mgo-card);color:var(--mgo-blue-text);font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,.12)}
      body[data-ds-dark-theme] .mgo-tab[aria-selected=true]{background:#343741}
      .mgo-panel{display:flex;flex-direction:column;gap:12px}
      .mgo-panel[hidden]{display:none}

      .mgo-find{position:relative;display:flex;flex:1;min-width:220px}
      .mgo-find svg{position:absolute;left:12px;top:10px;color:var(--mgo-ink3);pointer-events:none}
      .mgo-find .mgo-input{height:36px;padding-left:34px;border-color:transparent;background:var(--mgo-soft)}
      .mgo-pill{height:30px;padding:0 12px;border:0;border-radius:99px;background:var(--mgo-soft);color:var(--mgo-ink2);font:inherit;font-size:13px;white-space:nowrap;cursor:pointer}
      .mgo-pill:hover{color:var(--mgo-ink)}
      .mgo-pill[aria-pressed=true]{background:var(--mgo-blue-soft);color:var(--mgo-blue-text);font-weight:600}
      .mgo-count{font-size:12px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums;white-space:nowrap}

      .mgo-groups{display:flex;flex-direction:column;gap:10px}
      .mgo-group{border:1px solid var(--mgo-line);border-radius:14px;background:var(--mgo-card);overflow:hidden}
      .mgo-group-head{display:flex;align-items:center;gap:12px;padding-right:12px}
      .mgo-group-head:hover{background:var(--mgo-hover)}
      .mgo-fold{display:flex;flex:1;align-items:center;gap:12px;min-width:0;padding:11px 0 11px 14px;border:0;border-radius:13px;background:none;color:inherit;font:inherit;text-align:left;cursor:pointer}
      .mgo-fold:focus-visible{outline-offset:-3px}
      .mgo-fold b{font-size:15px;font-weight:600}
      .mgo-chevron{display:grid;flex:none;place-items:center;align-self:stretch;width:20px;color:var(--mgo-ink3);cursor:pointer}
      .mgo-chevron svg{transition:transform .15s}
      .mgo-chevron.open svg{transform:rotate(180deg)}
      .mgo-group-all{font-size:12px;color:var(--mgo-ink2);cursor:pointer}
      .mgo-item{display:flex;flex-wrap:wrap;align-items:center;gap:0 10px;min-height:44px;padding:4px 44px 4px 19px;border-top:1px solid var(--mgo-hair)}
      .mgo-item:hover,.mgo-item:focus-within{background:var(--mgo-hover)}
      .mgo-name{display:flex;align-items:center;gap:12px;min-width:0;cursor:pointer}
      .mgo-name>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}
      .mgo-item.off .mgo-name{opacity:.55}
      .mgo-id{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:var(--mgo-ink3)}
      .mgo-tag{flex:none;padding:0 8px;border-radius:99px;font-size:11px;line-height:19px;color:var(--mgo-blue-text);background:var(--mgo-blue-soft)}
      .mgo-tag.plain{color:var(--mgo-ink2);background:var(--mgo-soft)}
      .mgo-tag.bad{color:var(--mgo-bad);background:var(--mgo-bad-soft)}
      .mgo-context{text-align:right;font-size:12px;color:var(--mgo-ink3);font-variant-numeric:tabular-nums}
      .mgo-price{flex:none;font-size:12px;color:var(--mgo-blue-text);font-variant-numeric:tabular-nums;white-space:nowrap}
      .mgo-notice.info{background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      .mgo-start{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:14px 16px;border:1px solid rgba(36,75,255,.22);border-radius:14px;background:linear-gradient(100deg,rgba(5,50,255,.09),rgba(46,124,225,.07) 45%,rgba(26,180,159,.08));color:var(--mgo-ink)}
      .mgo-start strong{font-size:14px;font-weight:600}
      .mgo-start .mgo-grow{min-width:220px}
      .mgo-start-mark{display:grid;flex:none;place-items:center;width:32px;height:32px;border-radius:50%;background:linear-gradient(135deg,#0532FF,#2E7CE1 55%,#1AB49F);color:#fff}
      .mgo-start .mgo-btn.primary{background:#244BFF}
      .mgo-start .mgo-btn.primary:hover:not(:disabled){background:#0532FF}
      body[data-ds-dark-theme] .mgo-start{border-color:rgba(46,124,225,.35);background:linear-gradient(100deg,rgba(36,75,255,.2),rgba(37,147,204,.12) 45%,rgba(26,180,159,.14))}
      .mgo-session-view{height:100%;overflow:auto;box-sizing:border-box;padding:20px clamp(16px,3vw,36px) 160px;isolation:isolate;font-variant-numeric:tabular-nums}
      .mgo-session-view>*{max-width:960px;margin:0 auto}

      .mgo-cost-facts .mgo-glass{border-color:var(--mgo-line);background:var(--mgo-card)}
      .mgo-fact{min-height:24px;font-size:15px;font-weight:600;overflow:hidden;text-overflow:ellipsis}
      .mgo-fact .mgo-id{display:block;font-size:12px;font-weight:400}
      .mgo-fact .mgo-link{font-size:inherit;white-space:normal}
      .mgo-cost-section{display:flex;flex-direction:column;gap:8px}
      .mgo-rules{display:flex;flex-direction:column;border:1px solid var(--mgo-line);border-radius:14px;overflow:hidden;background:var(--mgo-card)}
      .mgo-rule{display:flex;align-items:center;gap:10px;padding:8px 14px;border-top:1px solid var(--mgo-hair)}
      .mgo-rule:first-child{border-top:0}
      .mgo-rule strong{font-weight:600}
      /* DSH renders usage and the timestamp together. Keep the timestamp last. */
      [data-turn-tail] span:has(>.mgo-cost)>[class$="_timeEnd"]{order:1}
      .mgo-cost{display:inline-flex;anchor-scope:--mgo-cost;anchor-name:--mgo-cost;flex:none;margin-left:-6px}
      .mgo-cost-trigger{display:inline-flex;align-items:center;gap:4px;height:calc(28px + var(--dsh-content-font-delta,0px));padding:0 8px;border:0;border-radius:var(--dsw-radius-sm,6px);background:transparent;color:var(--mgo-ink3);font:inherit;font-size:calc(var(--dsh-content-font-size-secondary,13px) - 1px);font-variant-numeric:tabular-nums;white-space:nowrap;cursor:pointer}
      .mgo-cost-trigger svg{width:calc(15px + var(--dsh-content-font-delta,0px));height:calc(15px + var(--dsh-content-font-delta,0px));stroke-width:1.15}
      .mgo-cost-trigger:hover,.mgo-cost-trigger[aria-expanded=true]{background:var(--mgo-hover);color:var(--mgo-ink2)}
      .mgo-cost-dialog{--width:min(336px,100vw - 24px);position:fixed;position-anchor:--mgo-cost;inset:auto;bottom:calc(anchor(top) + 8px);left:clamp(12px,anchor(left),100vw - var(--width) - 12px);position-try-fallbacks:flip-block;margin:0;width:var(--width);max-height:min(420px,50dvh - 42px);overflow:auto;overscroll-behavior:contain;box-sizing:border-box;padding:14px 16px;border:1px solid var(--mgo-hair);border-radius:var(--dsw-radius-lg,14px);background:var(--mgo-card);backdrop-filter:var(--dsw-menu-backdrop-filter,none);box-shadow:var(--dsw-elevation-prominent,0 5px 24px #0002);color:var(--mgo-ink2);font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums;white-space:normal;overflow-wrap:anywhere}
      .mgo-cost-pair{display:flex;justify-content:space-between;gap:10px;align-items:baseline;margin-top:6px}
      .mgo-cost-pair>:last-child{text-align:right;color:var(--mgo-ink)}
      .mgo-cost-line{display:flex}
      .mgo-cost-line .mgo-cost{max-width:100%;margin-left:-8px}
      .mgo-cost-line .mgo-cost-trigger{height:auto;min-height:28px;text-align:left;white-space:normal}
      .mgo-cost-so-far{margin-top:10px;padding-top:9px;border-top:1px solid var(--mgo-line)}
      .mgo-cost-head{margin:0 0 9px;padding-bottom:9px;color:var(--mgo-ink);font-weight:600;border-bottom:1px solid var(--mgo-line)}
      .mgo-cost-part{display:grid;grid-template-columns:1fr auto minmax(72px,auto);gap:10px;margin-top:6px;text-align:right}
      .mgo-cost-part>:first-child{text-align:left}
      .mgo-cost-part>:last-child{color:var(--mgo-ink)}
      .mgo-cost-dialog details{margin-top:10px;padding-top:9px;border-top:1px solid var(--mgo-line)}
      .mgo-cost-dialog summary{cursor:pointer;color:var(--mgo-ink)}
      .mgo-cost-dialog ol{list-style:none;padding:0;margin:0}
      .mgo-cost-dialog li{margin-top:9px}
      .mgo-cost-dialog small{display:block;font-size:11px;margin-top:3px}
      .mgo-cost-dialog .mgo-tag{margin:3px 4px 0 0}

      .mgo-logo{display:grid;flex:none;place-items:center;overflow:hidden;border-radius:28%;background:#fff;box-shadow:inset 0 0 0 1px rgba(0,0,0,.1);color:#fff;font-weight:600;line-height:1}
      .mgo-logo img{display:block;width:68%;height:68%}
      .mgo-logo.wide img{width:84%;height:84%}

      .mgo-switch{flex:none;position:relative;width:36px;height:20px;margin:0;border-radius:10px;appearance:none;cursor:pointer;background:var(--mgo-off);transition:background .15s}
      .mgo-switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s}
      .mgo-switch:checked{background:var(--mgo-blue)}
      .mgo-switch:checked::after{transform:translateX(16px)}
      .mgo-switch:indeterminate{background:color-mix(in srgb,var(--mgo-blue) 55%,var(--mgo-off))}
      .mgo-switch:indeterminate::after{transform:translateX(8px)}
      .mgo-switch:disabled{opacity:.5;cursor:default}

      .mgo-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(290px,100%),1fr));gap:12px}
      .mgo-pick{display:flex;align-items:center;gap:12px;padding:13px 16px;border:1px solid var(--mgo-line);border-radius:14px;background:var(--mgo-card);cursor:pointer}
      .mgo-pick:hover{border-color:color-mix(in srgb,var(--mgo-blue) 45%,var(--mgo-line))}
      .mgo-pick:has(input:checked){border-color:var(--mgo-blue);box-shadow:0 0 0 1px var(--mgo-blue);background:var(--mgo-blue-soft)}
      .mgo-pick:has(input:focus-visible){outline:2px solid var(--mgo-blue-text);outline-offset:2px}
      .mgo-pick:has(input:disabled){opacity:.6;cursor:default}
      .mgo-pick .mgo-grow{overflow-wrap:anywhere;font-size:14px;font-weight:500}
      .mgo-pick small{display:block;font-size:12px;font-weight:400;color:var(--mgo-ink2)}
      .mgo-page .mgo-pick input{flex:none;width:16px;height:16px;margin:0;accent-color:var(--mgo-blue)}
      .mgo-page .mgo-pick input:focus-visible{outline:none}
      .mgo-choices legend{padding:0;margin:8px 0 10px;font-size:14px;font-weight:600}

      .mgo-sum{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:16px;border-radius:14px;background:var(--mgo-soft)}
      .mgo-sum.ok{background:var(--mgo-ok-soft)}
      .mgo-sum.bad{background:var(--mgo-bad-soft)}
      .mgo-sum .mgo-grow{min-width:200px}
      .mgo-badge{display:grid;flex:none;place-items:center;width:34px;height:34px;border-radius:50%;background:var(--mgo-blue);color:#fff;font-size:17px;font-weight:600}
      .mgo-sum.ok .mgo-badge{background:var(--mgo-ok-fill)}
      .mgo-sum.bad .mgo-badge{background:#d93636}
      .mgo-checks{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(250px,100%),1fr));gap:12px}
      .mgo-check{display:flex;gap:10px;padding:13px 16px;border:1px solid var(--mgo-line);border-radius:14px;background:var(--mgo-card)}
      .mgo-check.fail,.mgo-check.warn{grid-column:1/-1}
      .mgo-check.fail{border-color:color-mix(in srgb,var(--mgo-bad) 45%,transparent)}
      .mgo-check.warn{border-color:color-mix(in srgb,var(--mgo-warn) 45%,transparent)}
      .mgo-mark{flex:none;width:16px;font-weight:700;text-align:center;color:var(--mgo-ink3)}
      .mgo-mark.ok{color:var(--mgo-ok)}
      .mgo-mark.fail{color:var(--mgo-bad)}
      .mgo-mark.warn{color:var(--mgo-warn)}
      .mgo-check strong{font-size:14px;font-weight:500}
      .mgo-check p{font-size:12px;color:var(--mgo-ink2);overflow-wrap:anywhere}
      .mgo-check p.next{margin-top:2px;font-size:13px;color:var(--mgo-ink)}
      .mgo-report{margin:8px 0 0;padding:12px 14px;border-radius:10px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--mgo-soft);user-select:text}
      .mgo-page summary{width:fit-content;border-radius:4px;font-size:12px;color:var(--mgo-ink2);cursor:pointer}

      .mgo-save-failed{position:sticky;bottom:16px;z-index:2;box-shadow:0 8px 28px rgba(0,0,0,.14)}

      .mgo-tool{display:flex;flex-direction:column;gap:8px;margin:6px 0;color:var(--mgo-ink2)}
      .mgo-tool p{margin:0;overflow-wrap:anywhere}
      .mgo-gallery{display:flex;flex-wrap:wrap;gap:12px}
      .mgo-figure{display:flex;flex-direction:column;gap:4px;margin:0;max-width:min(420px,100%)}
      .mgo-image{display:block;padding:0;border:0;background:none;cursor:zoom-in;border-radius:10px}
      .mgo-image img{display:block;max-width:100%;max-height:360px;border-radius:10px;border:1px solid var(--mgo-hair)}
      .mgo-figure figcaption{display:flex;align-items:baseline;gap:10px;font-size:12px}
      .mgo-figure figcaption span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--mgo-ink3)}

      @container mgo (max-width:560px){
        .mgo-hero{padding:16px;border-radius:16px}
        .mgo-stats{grid-template-columns:1fr 1fr;gap:8px}
        .mgo-stats>:last-child:nth-child(odd){grid-column:1/-1}
        .mgo-big{font-size:18px}
        .mgo-find{flex-basis:100%}
        .mgo-group-all{display:none}
        .mgo-hero-head>.mgo-grow{flex-basis:100%}
      }
      @media (prefers-reduced-motion:reduce){.mgo-switch,.mgo-switch::after,.mgo-chevron svg{transition:none}}
      @media (forced-colors:active){.mgo-switch{border:1px solid ButtonText;forced-color-adjust:none}.mgo-tab[aria-selected=true],.mgo-pill[aria-pressed=true]{outline:1px solid Highlight}}
    `;
    // The banner's offers row, the saving tile, a marked model row and a price that may be low.
    const NEWS_CSS = `
      .mgo-news{display:flex;align-items:center;gap:10px;min-width:0;padding:2px 0 7px;border-bottom:1px dashed rgba(36,75,255,.22)}
      .mgo-news-chip{flex:none;display:inline-flex;align-items:center;gap:4px;padding:0 7px;line-height:21px;border-radius:6px;background:var(--mgo-blue);color:#fff;font-size:11.5px;font-weight:600;white-space:nowrap}
      .mgo-news-stage{flex:1;min-width:0;display:flex}
      .mgo-news-item{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-width:0;color:var(--mgo-ink);font-size:13.5px;font-weight:600;line-height:1.35;text-align:left;overflow-wrap:anywhere}
      .mgo-page .mgo-news-item.go{padding:0;border:0;background:none;color:var(--mgo-blue-text);text-decoration:none;cursor:pointer;font:inherit;font-size:13.5px;font-weight:600}
      .mgo-news-item.go:hover{text-decoration:underline;text-underline-offset:3px}
      .mgo-news-item.go:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:2px;border-radius:4px}
      .mgo-news-arrow{margin-left:5px}
      .mgo-news-nav{flex:none;display:flex;align-items:center;gap:2px;color:var(--mgo-ink2);font-size:11.5px;font-variant-numeric:tabular-nums}
      .mgo-page .mgo-news-step{display:inline-grid;place-items:center;width:22px;height:22px;padding:0;border:1px solid transparent;border-radius:6px;background:none;color:inherit;cursor:pointer}
      .mgo-news-step:hover{border-color:var(--mgo-gl-line);background:rgba(255,255,255,.5)}
      body[data-ds-dark-theme] .mgo-news-step:hover{background:rgba(255,255,255,.08)}
      .mgo-news-step:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:1px}
      .mgo-news-count{min-width:34px;text-align:center}
      body[data-ds-dark-theme] .mgo-news{border-bottom-color:rgba(120,150,255,.3)}
      @container mgo (max-width:520px){.mgo-news{flex-wrap:wrap;row-gap:4px}.mgo-news-stage{flex:1 1 100%;order:3}.mgo-news-nav{margin-left:auto}}
      .mgo-usage-tiles.six{grid-template-columns:minmax(0,1.7fr) repeat(5,minmax(0,1fr))}
      @container mgo (max-width:820px){.mgo-usage-tiles.six{grid-template-columns:repeat(3,minmax(0,1fr))}.mgo-usage-tiles.six>:is(.mgo-save,.mgo-more){grid-column:1 / -1}}
      @container mgo (max-width:420px){.mgo-usage-tiles.six{grid-template-columns:repeat(2,minmax(0,1fr))}}
      .mgo-save-line{display:block;color:var(--mgo-ink)}
      .mgo-item.mgo-focus{outline:2px solid var(--mgo-blue-text);outline-offset:-2px;border-radius:10px;background:rgba(36,75,255,.06)}
      .mgo-low-tier span{color:#a15c00}
      body[data-ds-dark-theme] .mgo-low-tier span{color:#ffb44d}
    `;
    const ensureStyles = () => {
      // After an update without a page reload the previous version's sheet is still there.
      const old = document.getElementById('mgo-card-styles');
      const style = old ?? document.createElement('style');
      style.id = 'mgo-card-styles';
      style.textContent = CSS + GLASS_CSS + NEWS_CSS + PANEL_CSS;
      if (!old) document.head.appendChild(style);
    };

    // ------------------------------------------------------------------ glass
    // The glass look: cards, capsule buttons, switches
    // and the discount badges. Kept in one sheet after CSS so it restyles the page
    // without touching its structure. Colours come from the ModelGo logo band only:
    // #0532FF #244BFF #2E7CE1 #2593CC #1AB49F #19D07A #0FCC6B.
    // The light follows the pointer (--mx/--my, set by trackGlass), buttons swell
    // on hover and squash when pressed; all of it stops under reduced motion.
    const GLASS_CSS = `
      @property --mgo-spot{syntax:'<number>';inherits:false;initial-value:0}
      body{--mgo-blue:#244bff;--mgo-blue-hover:#0532ff;--mgo-blue-text:#2348e8;--mgo-blue-soft:#eaf0ff;
        --mgo-band:linear-gradient(100deg,#0532ff,#244bff 14%,#2e7ce1 30%,#2593cc 44%,#1ab49f 60%,#19d07a 78%,#0fcc6b);
        --mgo-gl-fill:linear-gradient(180deg,rgba(255,255,255,.72),rgba(255,255,255,.46));
        --mgo-gl-line:rgba(255,255,255,.85);
        --mgo-gl-shade:inset 0 1px 0 rgba(255,255,255,.95),inset 0 -1px 0 rgba(255,255,255,.4),inset 0 0 0 1px rgba(5,50,255,.07),0 8px 22px -12px rgba(5,50,255,.28),0 1px 2px rgba(10,20,60,.06);
        --mgo-gl-spot:rgba(255,255,255,.9);
        --mgo-gl-well:rgba(36,75,255,.06);
        --mgo-ambient:radial-gradient(38% 260px at 6% 0,rgba(5,50,255,.11),transparent 70%),radial-gradient(34% 240px at 96% 8%,rgba(26,180,159,.11),transparent 70%),radial-gradient(40% 300px at 60% 100%,rgba(25,208,122,.07),transparent 70%);
        --mgo-hero:radial-gradient(60% 130% at 8% 0,rgba(5,50,255,.32),transparent),radial-gradient(55% 130% at 62% 110%,rgba(37,147,204,.3),transparent),radial-gradient(50% 120% at 100% 0,rgba(25,208,122,.3),transparent),#f4f6fb}
      body[data-ds-dark-theme]{--mgo-blue:#244bff;--mgo-blue-hover:#2e7ce1;--mgo-blue-text:#8fb0ff;--mgo-blue-soft:#1b2648;
        --mgo-gl-fill:linear-gradient(180deg,rgba(255,255,255,.085),rgba(255,255,255,.035));
        --mgo-gl-line:rgba(255,255,255,.13);
        --mgo-gl-shade:inset 0 1px 0 rgba(255,255,255,.22),inset 0 -1px 0 rgba(255,255,255,.06),0 10px 26px -14px rgba(0,0,0,.7);
        --mgo-gl-spot:rgba(255,255,255,.2);
        --mgo-gl-well:rgba(0,0,0,.22);
        --mgo-ambient:radial-gradient(38% 260px at 6% 0,rgba(5,50,255,.22),transparent 70%),radial-gradient(34% 240px at 96% 8%,rgba(26,180,159,.16),transparent 70%),radial-gradient(40% 300px at 60% 100%,rgba(25,208,122,.1),transparent 70%);
        --mgo-hero:radial-gradient(60% 130% at 8% 0,rgba(5,50,255,.45),transparent),radial-gradient(55% 130% at 62% 110%,rgba(37,147,204,.3),transparent),radial-gradient(50% 120% at 100% 0,rgba(25,208,122,.32),transparent),#151821}

      .mgo-page{position:relative;isolation:isolate}
      .mgo-page::before{content:'';position:absolute;inset:-28px -20px;z-index:-1;pointer-events:none;background:var(--mgo-ambient)}

      /* cards */
      :is(.mgo-page,.mgo-card) :is(.mgo-glass,.mgo-box,.mgo-group,.mgo-check,.mgo-pick,.mgo-rules,.mgo-sum,.mgo-table-wrap,.mgo-prow),.mgo-save{
        border:1px solid var(--mgo-gl-line);
        background:radial-gradient(240px 120px at var(--mx,50%) var(--my,-40%),color-mix(in srgb,var(--mgo-gl-spot) calc(var(--mgo-spot) * 100%),transparent),transparent 70%),var(--mgo-gl-fill);
        box-shadow:var(--mgo-gl-shade);
        transition:--mgo-spot .35s}
      /* No backdrop blur on cards: a blurred card becomes the backdrop of everything in it, and the
         refraction of a badge inside would see only the card's half-clear fill. Over the coloured top
         of the page, the tiles hold no refracting glass and are blurred. */
      .mgo-hero .mgo-glass{-webkit-backdrop-filter:blur(18px) saturate(170%);backdrop-filter:blur(18px) saturate(170%)}
      :is(.mgo-page,.mgo-card) :is(.mgo-glass,.mgo-box,.mgo-group,.mgo-check,.mgo-pick,.mgo-rules,.mgo-sum,.mgo-prow):hover{--mgo-spot:1}
      .mgo-page .mgo-box .mgo-rules,.mgo-page .mgo-group .mgo-rules{border:0;background:none;box-shadow:none}
      .mgo-page .mgo-pick:has(input:checked){border-color:color-mix(in srgb,var(--mgo-blue) 55%,transparent);box-shadow:var(--mgo-gl-shade),0 0 0 1px var(--mgo-blue)}
      .mgo-page .mgo-sum.ok{background:var(--mgo-ok-soft)}
      .mgo-page .mgo-sum.bad{background:var(--mgo-bad-soft)}
      .mgo-page .mgo-check.fail{border-color:color-mix(in srgb,var(--mgo-bad) 45%,transparent)}
      .mgo-page .mgo-check.warn{border-color:color-mix(in srgb,var(--mgo-warn) 45%,transparent)}
      .mgo-hero{border:1px solid var(--mgo-gl-line);box-shadow:var(--mgo-gl-shade)}
      .mgo-hero .mgo-glass{background:radial-gradient(240px 120px at var(--mx,50%) var(--my,-40%),color-mix(in srgb,var(--mgo-gl-spot) calc(var(--mgo-spot) * 100%),transparent),transparent 70%),var(--mgo-gl-fill)}

      /* capsule buttons */
      .mgo-btn,.mgo-pill{border-radius:999px;border:1px solid var(--mgo-gl-line);
        background:radial-gradient(60px 26px at var(--mx,50%) var(--my,-80%),color-mix(in srgb,var(--mgo-gl-spot) calc(var(--mgo-spot) * 100%),transparent),transparent 72%),var(--mgo-gl-fill);
        -webkit-backdrop-filter:blur(10px) saturate(170%);backdrop-filter:blur(10px) saturate(170%);
        box-shadow:var(--mgo-gl-shade);
        transition:transform .5s cubic-bezier(.2,1.9,.4,1),--mgo-spot .3s,color .15s}
      .mgo-btn:hover:not(:disabled),.mgo-pill:hover{--mgo-spot:1;transform:scale(1.045)}
      .mgo-btn:active:not(:disabled),.mgo-pill:active{transform:scale(1.03,.9);transition-duration:.12s}
      .mgo-btn.primary{border-color:rgba(255,255,255,.35);color:#fff;
        background:radial-gradient(60px 26px at var(--mx,50%) var(--my,-80%),color-mix(in srgb,#fff calc(var(--mgo-spot) * 55%),transparent),transparent 72%),linear-gradient(100deg,#0532ff,#2e7ce1);
        box-shadow:inset 0 1px 0 rgba(255,255,255,.55),inset 0 -6px 12px -6px rgba(120,170,255,.9),0 8px 20px -10px rgba(5,50,255,.8)}
      .mgo-btn.quiet{border-color:transparent;background:none;box-shadow:none;-webkit-backdrop-filter:none;backdrop-filter:none}
      .mgo-btn.quiet:hover:not(:disabled){background:var(--mgo-hover);transform:none}
      .mgo-pill[aria-pressed=true]{color:var(--mgo-blue-text);border-color:color-mix(in srgb,var(--mgo-blue) 40%,transparent);background:radial-gradient(60px 26px at var(--mx,50%) var(--my,-80%),color-mix(in srgb,var(--mgo-gl-spot) calc(var(--mgo-spot) * 100%),transparent),transparent 72%),linear-gradient(var(--mgo-blue-soft),var(--mgo-blue-soft))}
      .mgo-page .mgo-input{border-radius:999px;border-color:var(--mgo-gl-line);background:var(--mgo-gl-well);box-shadow:inset 0 1px 3px rgba(10,20,60,.1)}
      .mgo-page .mgo-find .mgo-input{background:var(--mgo-gl-well)}

      /* switches */
      .mgo-switch{width:40px;height:22px;border-radius:999px;background:var(--mgo-gl-well);box-shadow:inset 0 1px 3px rgba(10,20,60,.22),inset 0 0 0 1px rgba(5,50,255,.08);transition:background .25s}
      body[data-ds-dark-theme] .mgo-switch{background:rgba(255,255,255,.1);box-shadow:inset 0 1px 3px rgba(0,0,0,.5),inset 0 0 0 1px rgba(255,255,255,.08)}
      .mgo-switch::after{top:2px;left:2px;width:18px;height:18px;
        background:radial-gradient(10px 7px at 40% 25%,#fff,rgba(255,255,255,.75) 60%),linear-gradient(180deg,#fff,#eef2fb);
        box-shadow:0 2px 5px rgba(10,20,60,.28),inset 0 -1px 1px rgba(46,124,225,.25);
        transition:transform .45s cubic-bezier(.3,1.6,.5,1),width .2s,left .2s}
      .mgo-switch:checked,body[data-ds-dark-theme] .mgo-switch:checked{background:linear-gradient(100deg,#0532ff,#2e7ce1);box-shadow:inset 0 1px 3px rgba(0,0,40,.35),inset 0 -4px 8px -4px rgba(120,190,255,.8)}
      .mgo-switch:checked::after{transform:translateX(18px)}
      .mgo-switch:indeterminate::after{transform:translateX(9px)}
      .mgo-switch:active:not(:disabled)::after{width:23px}
      .mgo-switch:checked:active:not(:disabled)::after{left:-3px}

      /* vendor marks on small glass tiles */
      .mgo-glass-tile{display:grid;flex:none;place-items:center;width:34px;height:34px;border-radius:11px;border:1px solid var(--mgo-gl-line);background:var(--mgo-gl-fill);box-shadow:var(--mgo-gl-shade);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}

      /* prices in the model rows: columns line up from row to row */
      .mgo-item-main{display:flex;flex:1 1 0;align-items:center;gap:10px;min-width:0}
      .mgo-facts{display:grid;grid-auto-flow:column;grid-template-columns:68px 180px 82px 40px 40px;align-items:center;justify-items:end;gap:10px;margin-left:auto}
      .mgo-facts>.mgo-vis{justify-self:start;white-space:nowrap}
      .mgo-vis[role=img]{display:inline-flex;align-items:center;justify-content:center;gap:3px;position:relative;color:var(--mgo-ink3);cursor:help;border-radius:4px;min-width:68px;min-height:22px}
      .mgo-vis:is(:hover,:focus-visible){color:var(--mgo-ink2)}
      .mgo-vis-input{display:inline-flex;align-items:center;justify-content:flex-end;width:25px;gap:1px}
      .mgo-vis>svg:first-of-type{opacity:.72}
      .mgo-vis>.mgo-hover-tip{width:max-content;max-width:85cqw;padding:7px 10px;font-size:12px}
      .mgo-facts>.mgo-disc-cell{justify-self:start}
      .mgo-pcell{display:flex;flex-direction:column;align-items:flex-end;min-width:0;line-height:1.3}
      .mgo-was{font-size:11px;color:var(--mgo-ink3);text-decoration:line-through;font-variant-numeric:tabular-nums;white-space:nowrap}
      /* The peak chip goes above the price where the column is too narrow for both, never over the column before it. */
      .mgo-now{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:flex-end;gap:0 5px;font-size:12.5px;font-weight:600;color:var(--mgo-ink);font-variant-numeric:tabular-nums;white-space:nowrap}
      .mgo-peak-chip{padding:0 5px;border-radius:5px;background:var(--mgo-warn-soft);color:var(--mgo-warn);font-size:10.5px;font-weight:600}
      .mgo-peak-now{padding:0 6px;border-radius:5px;background:var(--mgo-warn-soft);color:var(--mgo-warn);font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
      .mgo-disc-cell{display:flex;justify-content:center}
      .mgo-facts .mgo-disc{padding:1px 8px;font-size:11.5px}
      /* Dozens of badges in one scrolling list: no backdrop filter each, the glass is drawn by the gradient and edges alone. */
      .mgo-disc.lite{-webkit-backdrop-filter:none;backdrop-filter:none}
      .mgo-disc.lite.clear{background:linear-gradient(180deg,rgba(255,255,255,.95),rgba(236,243,255,.9))}
      body[data-ds-dark-theme] .mgo-disc.lite.clear{background:linear-gradient(180deg,rgba(255,255,255,.16),rgba(255,255,255,.08))}
      .mgo-disc.lite.band::before{animation:none;display:none}
      .mgo-facts .mgo-disc small{font-size:10px}
      .mgo-item-main .mgo-rename{display:inline-flex;flex:none;align-items:center;justify-content:center;width:24px;height:24px;padding:0;margin:0 -4px;border:0;border-radius:5px;background:none;color:var(--mgo-ink3);cursor:pointer}
      .mgo-rename:is(:hover,:focus-visible){background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      .mgo-rename:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:1px}
      body [data-mgo-panel] .mgo-item-main .mgo-input{min-width:0;height:28px;padding:0 8px}
      body [data-mgo-panel] .mgo-item-main .mgo-go{flex:none;height:26px;min-height:26px;padding:0 9px;font-size:12px}
      /* Only beside the columns, where they keep a place on the name's line. In the stacked layout they may wrap to a line
         of their own, which would be an empty one while they are hidden: there they always show. */
      @media (hover:hover){@container mgo (width > 820px){
        .mgo-item:not(:hover) .mgo-rename:not(:focus-visible),
        .mgo-item:not(:hover) .mgo-go:not(:focus-visible){opacity:0;pointer-events:none}
      }}
      /* Wide enough for a finger, and clear of New chat beside it. */
      @media (hover:none){.mgo-item-main .mgo-rename{width:32px;height:32px;margin:0 2px 0 0}}
      /* A long list holds one row per model: a backdrop blur per row (button, tile) makes Chrome drop
         paint tiles while scrolling, so rows keep the glass gradients without sampling the backdrop. */
      .mgo-item :is(.mgo-btn,.mgo-glass-tile,.mgo-disc,.mgo-tag-btn){-webkit-backdrop-filter:none;backdrop-filter:none}
      .mgo-tag-btn{display:inline-flex;align-items:center;gap:3px;border:0;font:inherit;font-size:11px;cursor:pointer}
      .mgo-tag-btn:hover{color:var(--mgo-ink)}
      .mgo-item-sub{display:flex;flex-basis:100%;flex-wrap:wrap;gap:4px 10px;margin:0 0 6px 36px;font-size:12px;color:var(--mgo-ink3);font-variant-numeric:tabular-nums}
      .mgo-item-sub+.mgo-item-sub{margin-top:-2px}
      .mgo-item-rules{flex-basis:100%;margin:0 0 8px 36px;padding:6px 10px;list-style:none;border-radius:10px;background:var(--mgo-soft);font-size:12px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-pricebar{display:flex;flex-direction:column;gap:2px}
      .mgo-pricebar .mgo-row{flex-wrap:nowrap}
      .mgo-price-help{margin-top:8px;padding:12px 16px;background:var(--mgo-soft);border-radius:8px;font-size:13px;line-height:1.6;color:var(--mgo-ink2)}
      .mgo-price-help dl{display:grid;gap:7px;margin:0}
      .mgo-price-help dl>div{display:grid;grid-template-columns:6em minmax(0,1fr);gap:12px}
      .mgo-price-help dt{font-weight:600;color:var(--mgo-ink)}
      .mgo-price-help dd{margin:0;overflow-wrap:anywhere}
      .mgo-price-help .mgo-about{margin-top:10px;padding-top:9px;border-top:1px solid var(--mgo-line)}
      .mgo-price-help .mgo-about>summary{color:var(--mgo-blue-text)}
      .mgo-price-help .mgo-about dl{margin:10px 0}
      @container mgo (max-width:510px){.mgo-price-help dl>div{grid-template-columns:1fr;gap:1px}.mgo-price-help dl{gap:10px}}
      .mgo-pricebar .mgo-btn.quiet{flex:none;height:26px;font-size:12px;color:var(--mgo-blue-text)}
      .mgo-about summary{width:max-content;font-size:12px;color:var(--mgo-blue-text);cursor:pointer}
      .mgo-about[open]{display:flex;flex-direction:column;gap:6px;padding-bottom:4px}
      .mgo-sort{display:inline-flex;align-items:center;gap:5px}
      .mgo-pick-price{display:block;margin-top:1px;font-size:12px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-pick .mgo-disc{flex:none;padding:1px 8px;font-size:11.5px}
      .mgo-pick .mgo-disc small{display:inline;font-size:10px;font-weight:600;color:inherit}
      /* Around the panel's default width the columns are tighter, for the name's sake. A long peak price can wrap. */
      @container mgo (max-width:980px){
        .mgo-facts{grid-template-columns:68px 142px 78px 38px 40px;gap:7px}
        .mgo-item-main{gap:6px}
        .mgo-item-main .mgo-name{gap:8px}
      }
      /* A touch screen always shows Rename and New chat: just above the stacked layout the context makes room for the name. */
      @media (hover:none){@container mgo (max-width:980px){
        .mgo-facts{grid-template-columns:68px 142px 78px 40px;gap:7px}
        .mgo-facts>.mgo-context{display:none}
        .mgo-item-main{row-gap:8px}
      }}
      /* Leave room for a recommended model with tiered pricing and both actions. */
      @container mgo (820px < width <= 890px){
        .mgo-item{padding-left:14px;column-gap:5px}
        .mgo-item-main .mgo-tag{padding-inline:3px}
        body [data-mgo-panel] .mgo-item-main .mgo-go{padding-inline:5px}
        .mgo-facts{grid-template-columns:68px 118px 78px 34px 40px;gap:5px}
        @media (hover:none){.mgo-facts{grid-template-columns:68px 118px 78px 40px}}
      }
      /* Too narrow for the columns beside a readable name: the name on its own line, the facts under it, no context. */
      @container mgo (max-width:820px){
        .mgo-facts>.mgo-context{display:none}
        .mgo-item{position:relative;gap:4px 8px;padding:8px 60px 8px 19px}
        /* What wraps under the name starts where the price line does. */
        .mgo-item>.mgo-item-main{flex-basis:100%;flex-wrap:wrap;box-sizing:border-box;padding-left:36px}
        .mgo-item-main>:first-child{margin-left:-36px}
        .mgo-item-main .mgo-name{flex:0 1 auto}
        .mgo-facts{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin-left:36px}
        .mgo-facts>.mgo-vis:empty{display:none}
        .mgo-facts .mgo-pcell{flex-direction:row;align-items:baseline;gap:6px}
        .mgo-facts>.mgo-switch{position:absolute;right:16px;top:12px}
      }

      /* discount badges: four tiers from the logo band */
      .mgo-disc{position:relative;isolation:isolate;display:inline-flex;align-items:baseline;gap:4px;padding:3px 11px;border-radius:999px;overflow:hidden;font-size:13px;font-weight:800;line-height:1.4;white-space:nowrap;cursor:default;
        border:1px solid var(--mgo-gl-line);background:var(--mgo-gl-fill);color:var(--mgo-ink);
        box-shadow:inset 0 1px 0 rgba(255,255,255,.9),inset 0 -6px 10px -6px var(--mgo-disc-edge,rgba(46,124,225,.35)),0 5px 14px -8px var(--mgo-disc-glow,rgba(5,50,255,.35));
        -webkit-backdrop-filter:blur(6px) saturate(170%);backdrop-filter:blur(6px) saturate(170%);
        transition:transform .5s cubic-bezier(.2,1.9,.4,1)}
      .mgo-disc small{font-size:10.5px;font-weight:600;opacity:.92}
      .mgo-disc:hover{transform:scale(1.1)}
      .mgo-disc:active{transform:scale(.94,.88);transition-duration:.12s}
      .mgo-disc.blue,.mgo-disc.teal,.mgo-disc.band{color:#fff;text-shadow:0 1px 2px rgba(0,0,30,.4);border-color:rgba(255,255,255,.4)}
      .mgo-disc.blue{background:linear-gradient(100deg,rgba(5,50,255,.86),rgba(46,124,225,.86));--mgo-disc-edge:rgba(140,185,255,.95);--mgo-disc-glow:rgba(36,75,255,.8)}
      .mgo-disc.teal{background:linear-gradient(100deg,rgba(46,124,225,.88),rgba(26,180,159,.9));--mgo-disc-edge:rgba(120,230,215,.95);--mgo-disc-glow:rgba(30,160,190,.8)}
      .mgo-disc.band{background:linear-gradient(100deg,#0532ff,#2593cc 40%,#1ab49f 68%,#19d07a);--mgo-disc-edge:rgba(160,255,205,.95);--mgo-disc-glow:rgba(25,208,122,.85)}
      .mgo-disc.band::before{content:'';position:absolute;z-index:-1;top:-30%;bottom:-30%;left:-45%;width:32%;transform:skewX(-20deg);background:linear-gradient(90deg,transparent,rgba(255,255,255,.65),transparent);animation:mgo-sweep 3.2s ease-in-out infinite}
      @keyframes mgo-sweep{0%{left:-45%}55%,100%{left:125%}}
      body[data-ds-dark-theme] .mgo-disc.clear{color:var(--mgo-ink)}

      @media (prefers-reduced-motion:reduce){
        .mgo-btn,.mgo-pill,.mgo-tab,.mgo-disc,.mgo-lens,.mgo-switch,.mgo-switch::after{transition:none}
        .mgo-btn:hover:not(:disabled),.mgo-btn:active:not(:disabled),.mgo-pill:hover,.mgo-pill:active,.mgo-tab:active,.mgo-disc:hover,.mgo-disc:active{transform:none}
        .mgo-switch:active:not(:disabled)::after{width:18px}
        .mgo-switch:checked:active:not(:disabled)::after{left:2px}
        .mgo-disc.band::before{animation:none;display:none}
      }
      @media (forced-colors:active){.mgo-disc{border:1px solid CanvasText;forced-color-adjust:none}.mgo-lens{outline:1px solid Highlight}}

      /* Light theme depth: on a near-white page the clear glass has nothing to bend, so the
         top of the page sits on the logo band and every card takes a faint band tint, a bright
         edge and a soft blue shadow. Logo-band colours only. */
      body:not([data-ds-dark-theme]){
        --mgo-gl-fill:linear-gradient(165deg,rgba(255,255,255,.88),rgba(240,245,255,.66) 55%,rgba(234,248,244,.6));
        --mgo-gl-line:rgba(255,255,255,.95);
        --mgo-gl-shade:inset 0 1px 0 #fff,inset 0 -1px 0 rgba(36,75,255,.06),inset 0 0 0 1px rgba(36,75,255,.09),0 12px 28px -16px rgba(5,50,255,.32),0 2px 6px -2px rgba(10,30,90,.08);
        --mgo-gl-well:rgba(36,75,255,.07);
        --mgo-ambient:radial-gradient(40% 320px at 4% 0,rgba(5,50,255,.14),transparent 70%),radial-gradient(36% 300px at 98% 6%,rgba(26,180,159,.15),transparent 70%),radial-gradient(44% 340px at 55% 100%,rgba(25,208,122,.1),transparent 70%);
        --mgo-hero:linear-gradient(115deg,rgba(5,50,255,.30),rgba(36,75,255,.22) 18%,rgba(46,124,225,.2) 36%,rgba(37,147,204,.2) 52%,rgba(26,180,159,.22) 70%,rgba(25,208,122,.24) 86%,rgba(15,204,107,.26)),radial-gradient(70% 120% at 10% 0,rgba(5,50,255,.18),transparent 70%),#eef3fb}
      body:not([data-ds-dark-theme]) .mgo-hero{box-shadow:var(--mgo-gl-shade),0 18px 40px -24px rgba(5,50,255,.45)}
      body:not([data-ds-dark-theme]) .mgo-hero .mgo-glass{background:radial-gradient(240px 120px at var(--mx,50%) var(--my,-40%),color-mix(in srgb,#fff calc(var(--mgo-spot) * 100%),transparent),transparent 70%),linear-gradient(170deg,rgba(255,255,255,.78),rgba(255,255,255,.5))}
      body:not([data-ds-dark-theme]) .mgo-tabs{background:linear-gradient(100deg,rgba(5,50,255,.07),rgba(46,124,225,.06) 50%,rgba(26,180,159,.07));box-shadow:inset 0 1px 3px rgba(10,30,90,.12),inset 0 -1px 0 #fff}

      /* The parts the integration added: setup guide, empty-usage strip, session tab. */
      .mgo-start{position:relative;overflow:hidden;border:1px solid var(--mgo-gl-line);box-shadow:var(--mgo-gl-shade);
        background:linear-gradient(100deg,rgba(5,50,255,.1),rgba(46,124,225,.07) 38%,rgba(26,180,159,.08) 70%,rgba(15,204,107,.1)),var(--mgo-gl-fill)}
      .mgo-start::after{content:'';position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--mgo-band);opacity:.55;pointer-events:none}
      body[data-ds-dark-theme] .mgo-start{background:linear-gradient(100deg,rgba(5,50,255,.22),rgba(46,124,225,.12) 38%,rgba(26,180,159,.13) 70%,rgba(15,204,107,.16)),var(--mgo-gl-fill)}
      .mgo-start .mgo-btn.primary,.mgo-start .mgo-btn.primary:hover:not(:disabled){background:radial-gradient(60px 26px at var(--mx,50%) var(--my,-80%),color-mix(in srgb,#fff calc(var(--mgo-spot) * 55%),transparent),transparent 72%),linear-gradient(100deg,#0532ff,#2e7ce1)}
      .mgo-page .mgo-setup{padding:20px 22px;background:linear-gradient(160deg,rgba(5,50,255,.07),transparent 45%),var(--mgo-gl-fill)}
      .mgo-setup .mgo-steps li::marker{color:var(--mgo-blue-text);font-weight:600}
      .mgo-setup .mgo-steps .mgo-link{font-size:inherit;font-weight:500;text-underline-offset:3px}
      .mgo-logo.tile{border:1px solid var(--mgo-gl-line);background:linear-gradient(180deg,rgba(255,255,255,.96),rgba(240,245,255,.86));box-shadow:inset 0 1px 0 #fff,0 3px 8px -4px rgba(5,50,255,.35)}
      body[data-ds-dark-theme] .mgo-logo.tile{border-color:rgba(255,255,255,.3);background:linear-gradient(180deg,rgba(255,255,255,.94),rgba(226,234,250,.84));box-shadow:inset 0 1px 0 #fff,0 4px 10px -4px rgba(0,0,0,.55)}
      /* In the main column and the session tab the glow lies on the whole column, so it has no edge. */
      .mgo-main{background:var(--mgo-ambient)}
      :is(.mgo-main,.mgo-session-view) .mgo-page::before{display:none}
    `;

    // The plugin panel and Settings key form share flat controls. Session views and the model picker keep their own styling.
    const PANEL_CSS = `
      .mgo-main{background:none;padding:32px clamp(20px,4.5vw,66px) 44px}
      .mgo-main>[data-mgo-panel]{max-width:1084px}
      [data-mgo-panel]{gap:17px;font-variant-numeric:tabular-nums;--mgo-gl-shade:none;--mgo-gl-fill:var(--mgo-card);--mgo-gl-line:var(--mgo-line);--mgo-hero:none;--mgo-ambient:none}
      [data-mgo-panel]::before,[data-mgo-panel] .mgo-disc::before{display:none}
      body :is([data-mgo-panel],.mgo-card,.mgo-session-view) :is(.mgo-glass,.mgo-box,.mgo-group,.mgo-check,.mgo-pick,.mgo-prow,.mgo-btn,.mgo-pill,.mgo-input,.mgo-tabs,.mgo-switch,.mgo-disc,.mgo-news-step,.mgo-hero,.mgo-logo.tile){
        background:transparent;border-color:var(--mgo-line);box-shadow:none;backdrop-filter:none;transform:none;transition:background-color .15s,color .15s;animation:none}
      body :is([data-mgo-panel],.mgo-card,.mgo-session-view) :is(.mgo-btn,.mgo-input){border-radius:8px}
      body :is([data-mgo-panel],.mgo-card,.mgo-session-view) :is(.mgo-btn,.mgo-pill,.mgo-pick,.mgo-news-step):hover:not(:disabled){background:var(--mgo-hover);transform:none;box-shadow:none}
      body :is([data-mgo-panel],.mgo-card,.mgo-session-view) .mgo-btn.primary,body :is([data-mgo-panel],.mgo-card,.mgo-session-view) .mgo-switch:checked{background:var(--mgo-blue);border-color:transparent;color:#fff;box-shadow:none}
      body :is([data-mgo-panel],.mgo-card,.mgo-session-view) .mgo-btn.primary:hover:not(:disabled){background:var(--mgo-blue-hover)}
      .mgo-card:has(.mgo-stored){margin-top:0}
      .mgo-card .mgo-stored{justify-content:space-between;padding-top:12px;border-top:1px solid var(--mgo-hair)}
      .mgo-stored-info{gap:12px}
      .mgo-stored-count{border-left:1px solid var(--mgo-line);padding-left:12px;font-size:12px;color:var(--mgo-ink2)}
      .mgo-stored-actions{margin-left:auto;gap:4px}
      body .mgo-stored-actions .mgo-btn{height:28px;padding-inline:10px;font-size:12px;border-radius:7px}
      body .mgo-stored-actions .mgo-replace{color:var(--mgo-blue-text);font-weight:500}
      body .mgo-stored-actions .mgo-btn.mgo-replace:hover:not(:disabled){background:var(--mgo-blue-soft)}
      body .mgo-stored-actions .mgo-remove{color:var(--mgo-ink2)}
      body .mgo-stored-actions .mgo-remove:hover:not(:disabled){color:var(--mgo-bad)}
      .mgo-card .mgo-key-display .mgo-keyval{min-height:28px}
      .mgo-form-actions{display:contents}
      .mgo-card .mgo-key-display .mgo-big{color:var(--mgo-ink);flex-wrap:wrap;gap:4px 8px}
      .mgo-card .mgo-keyval small{color:var(--mgo-ink2)}
      body .mgo-card .mgo-btn.primary:disabled{background:var(--mgo-soft);color:var(--mgo-ink2);opacity:1;cursor:not-allowed}
      body .mgo-card .mgo-btn.danger{border-color:transparent;padding-inline:10px}
      body .mgo-card .mgo-btn.danger:hover:not(:disabled){background:var(--mgo-bad-soft)}
      body [data-mgo-panel] .mgo-switch:not(:checked){background:var(--mgo-off)}
      body [data-mgo-panel] .mgo-disc{color:var(--mgo-blue-text);background:var(--mgo-blue-soft);text-shadow:none}
      body [data-mgo-panel] .mgo-disc.teal{color:var(--mgo-ok);background:var(--mgo-ok-soft)}
      body [data-mgo-panel] .mgo-disc.clear{color:var(--mgo-ink2);background:var(--mgo-soft)}
      body [data-mgo-panel] .mgo-hero{padding:0;gap:12px;border:0;border-radius:0;background:none;box-shadow:none}
      [data-mgo-panel] .mgo-brand,.mgo-key-display,.mgo-connection{display:flex;align-items:center;gap:9px}
      [data-mgo-panel] .mgo-brand{min-width:max-content}
      .mgo-brand h3{font-size:26px;font-weight:650;letter-spacing:-.95px;line-height:36px}
      .mgo-brand img{height:auto}
      .mgo-connection{font:inherit;border:0;cursor:pointer;font-size:12px;font-weight:500;gap:6px;margin-left:4px;padding:3px 9px;border-radius:99px;color:var(--mgo-ink2);background:var(--mgo-soft)}
      [data-mgo-panel] .mgo-hero-said{font-size:12px;line-height:18px;margin:0 0 0 4px;padding:3px 0}
      .mgo-connection.ok{color:var(--mgo-ok);background:var(--mgo-ok-soft)}
      .mgo-connection.bad{color:var(--mgo-bad);background:var(--mgo-bad-soft)}
      .mgo-connection .mgo-dot{width:6px;height:6px;margin:0;background:currentColor}
      .mgo-key-display,.mgo-key-display .mgo-big{font-size:13px;font-weight:400;color:var(--mgo-ink2);min-width:0}
      [data-mgo-panel] .mgo-key-display+.mgo-btn{color:var(--mgo-ink2);border-color:transparent;padding:0 6px}
      [data-mgo-panel] .mgo-extra{order:2;font-size:12px;color:var(--mgo-ink2)}
      [data-mgo-panel] .mgo-extra:not([hidden]){display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px 20px;padding:12px 16px;background:var(--mgo-soft);border-radius:12px;box-shadow:0 4px 8px -6px rgba(25,39,70,.18)}
      [data-mgo-panel] .mgo-extra .mgo-marks{margin:0}
      [data-mgo-panel] .mgo-details>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:7px;width:fit-content}
      [data-mgo-panel] summary::-webkit-details-marker{display:none}
      [data-mgo-panel] .mgo-details>summary::after{content:"";width:5px;height:5px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg);margin:-2px 3px 0 1px}
      [data-mgo-panel] details[open]>summary::after{transform:rotate(225deg);margin-top:2px}
      [data-mgo-panel] summary:hover{color:var(--mgo-blue-text)}
      [data-mgo-panel] .mgo-extra .mgo-stats{display:flex;flex-wrap:wrap;gap:6px 20px}
      [data-mgo-panel] .mgo-extra .mgo-glass{display:flex;align-items:center;gap:10px;border:0;padding:0}
      [data-mgo-panel] .mgo-extra .mgo-big{font-size:13px;color:var(--mgo-ink);display:flex;align-items:center;gap:6px;min-height:28px}
      [data-mgo-panel] .mgo-marks .mgo-logo.tile{background:#fff}
      :is([data-mgo-panel],.mgo-session-view) .mgo-news{padding:8px 10px;gap:6px 10px;border:0;background:color-mix(in srgb,var(--mgo-blue-text) 6%,transparent);border-radius:9px}
      :is([data-mgo-panel],.mgo-session-view) .mgo-news .mgo-news-item{color:color-mix(in srgb,var(--mgo-blue-text) 80%,var(--mgo-ink));font-weight:550;font-size:13px}
      :is([data-mgo-panel],.mgo-session-view) .mgo-news-step{border:0;color:var(--mgo-ink2)}
      body [data-mgo-panel] .mgo-tabs{display:flex;gap:28px;align-items:center;overflow-x:auto;padding:0;border:0;border-radius:0;border-bottom:1px solid var(--mgo-line);background:none}
      [data-mgo-panel] .mgo-tabs .mgo-tab{display:flex;align-items:center;justify-content:center;flex:none;gap:7px;height:43px;padding:0 1px;border:0;border-bottom:2px solid transparent;border-radius:0;background:none;transform:none;color:var(--mgo-ink2);font-weight:500;outline-offset:-3px;box-shadow:none}
      [data-mgo-panel] .mgo-tabs .mgo-tab:hover{color:var(--mgo-blue-text)}
      [data-mgo-panel] .mgo-tabs .mgo-tab[aria-selected=true]{color:var(--mgo-blue-text);background:none;border-bottom-color:var(--mgo-blue);font-weight:600}
      [data-mgo-panel] .mgo-panel{gap:16px;padding-top:6px}
      [data-mgo-panel] .mgo-welcome,[data-mgo-panel] .mgo-setup{align-items:center;display:flex;flex-direction:column;justify-content:center;text-align:center;gap:10px;align-self:center;min-height:clamp(360px,58vh,640px);width:min(100%,500px);border:0;padding:22px 0}
      [data-mgo-panel] .mgo-setup .mgo-row{width:100%}
      [data-mgo-panel] .mgo-setup :is(.mgo-steps,.mgo-label){text-align:left;align-self:stretch}
      [data-mgo-panel] .mgo-welcome h3,[data-mgo-panel] .mgo-setup h3{font-size:22px;letter-spacing:-.4px;margin-top:8px;font-weight:600}
      [data-mgo-panel] .mgo-welcome p{color:var(--mgo-ink2);font-size:14px;line-height:1.8}
      [data-mgo-panel] .mgo-welcome .mgo-row{margin-top:14px;justify-content:center}
      [data-mgo-panel] .mgo-welcome .mgo-btn{font-size:14px;height:39px;padding-inline:17px}
      [data-mgo-panel] .mgo-welcome .quiet{font-size:12px;padding:0 6px;border:0}
      .mgo-scene{width:min(340px,100%);position:relative;aspect-ratio:2;isolation:isolate}
      .mgo-scene::before,.mgo-scene::after{content:"";position:absolute;inset:7% 6%;border:1px solid color-mix(in srgb,var(--mgo-blue-text) 19%,transparent);border-radius:50%;transform:rotate(-14deg);z-index:-1}
      .mgo-scene::after{inset:18% 16%;border-style:dashed;background:radial-gradient(ellipse,color-mix(in srgb,var(--mgo-blue) 8%,transparent),transparent 70%)}
      .mgo-orb{position:absolute;width:14%;aspect-ratio:1;display:grid;place-items:center;border-radius:30%;background:white;border:1px solid #e7e9f0;box-shadow:0 6px 18px #3055ad10,0 2px 4px #30447c09}
      .mgo-orb:nth-child(1){top:20%;left:12%;transform:rotate(-11deg)}
      .mgo-orb:nth-child(2){top:6%;right:12%;transform:rotate(10deg)}
      .mgo-orb:nth-child(3){bottom:0;left:23%;transform:rotate(8deg)}
      .mgo-orb:nth-child(4){bottom:8%;right:17%;transform:rotate(-8deg)}
      .mgo-scene>svg{position:absolute;width:37%;left:31%;top:15%;filter:drop-shadow(0 9px 10px #315ff225)}
      .mgo-scene>img{width:26%;position:absolute;left:37%;top:30%}
      .mgo-use{display:flex;flex-direction:column;gap:12px}
      .mgo-use>.mgo-row{justify-content:space-between}
      .mgo-use [role=group]{gap:3px}
      body [data-mgo-panel] .mgo-use .mgo-pill{border:0;box-shadow:none}
      body [data-mgo-panel] .mgo-use .mgo-pill[aria-pressed=true]{background:var(--mgo-blue-soft);box-shadow:none}
      .mgo-use>.mgo-group{margin:0;padding:0;list-style:none;border:0;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:12px;overflow:visible}
      .mgo-use-item{display:flex;flex-direction:column;gap:12px;padding:15px;border-radius:12px;background:var(--mgo-card);border:1px solid var(--mgo-line)}
      .mgo-use-name{display:flex;align-items:center;gap:8px}
      .mgo-use-name b{font-size:14px;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      body [data-mgo-panel] .mgo-use-name .mgo-logo{box-shadow:none;border-radius:6px}
      .mgo-use-name .mgo-logo img{width:84%;height:84%}
      .mgo-use-pos{margin-left:auto;white-space:nowrap;font-weight:500;font-size:11px;color:var(--mgo-ink2);padding:2px 6px;border-radius:5px;background:var(--mgo-soft)}
      .mgo-use-pos[data-position=best]{color:var(--mgo-blue-text);background:var(--mgo-blue-soft)}
      .mgo-use-metrics{display:grid;grid-template-columns:1fr 1fr;align-items:end;font-size:12px;color:var(--mgo-ink2)}
      .mgo-use-metrics>div+div{padding-left:18px;border-left:1px solid var(--mgo-hair)}
      .mgo-use-metrics strong{display:block;margin-top:4px;font-size:20px;line-height:1.2;color:var(--mgo-ink);font-weight:600;font-variant-numeric:tabular-nums}
      .mgo-use-footer{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:3px 6px;padding-top:9px;border-top:1px solid var(--mgo-hair);margin-top:auto}
      .mgo-use-unit{grid-column:1/-1;display:flex;align-items:center;gap:6px;min-height:20px;font-size:11px;color:var(--mgo-ink2)}
      .mgo-use-price{display:flex;align-items:center;gap:5px;min-width:0}
      .mgo-use-footer .mgo-pcell{align-items:flex-start}
      .mgo-use-footer .mgo-now{justify-content:flex-start;font-size:13px;white-space:normal;overflow-wrap:anywhere}
      body [data-mgo-panel] .mgo-use-footer .mgo-btn{height:30px;min-height:30px;font-size:12px;padding:0 10px;margin-left:auto}
      .mgo-use-basis{margin-top:6px;padding-top:10px;border-top:1px solid var(--mgo-hair)}
      .mgo-use-basis .mgo-saving-info{vertical-align:middle}
      .mgo-use-links{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:4px}
      .mgo-use-text{font-size:12px;overflow-wrap:anywhere}
      .mgo-use-text p{color:var(--mgo-ink2);margin:2px 0 4px}
      .mgo-about>summary{display:flex;align-items:center;gap:7px;list-style:none;color:var(--mgo-ink2)}
      .mgo-about>summary::-webkit-details-marker{display:none}
      .mgo-about>summary::after{content:"";width:5px;height:5px;border:solid currentColor;border-width:0 1.5px 1.5px 0;transform:translateY(-1px) rotate(45deg)}
      .mgo-about[open]>summary::after{transform:translateY(1px) rotate(225deg)}
      .mgo-about>summary:hover{color:var(--mgo-blue-text)}
      .mgo-groups .mgo-group{overflow:visible}
      .mgo-group-head,.mgo-group>ul:only-child>.mgo-item:first-child{border-top-left-radius:11px;border-top-right-radius:11px}
      .mgo-group-head:only-child,.mgo-group>ul>.mgo-item:last-child{border-bottom-left-radius:11px;border-bottom-right-radius:11px}
      .mgo-rate,.mgo-saving-info{display:inline-flex;position:relative;cursor:help;border-radius:5px}
      .mgo-rate:focus-visible,.mgo-saving-info:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:2px}
      body [data-mgo-panel] .mgo-rate .mgo-disc.compact{padding:1px 6px;border:0;border-radius:5px;cursor:inherit;line-height:18px;font-size:11.5px;font-weight:550;background:var(--mgo-ok-soft);color:var(--mgo-ok);font-variant-numeric:tabular-nums}
      .mgo-hover-tip{position:absolute;bottom:calc(100% + 7px);left:calc(50% + var(--tip-shift,0px));transform:translateX(-50%);display:none;flex-direction:column;gap:4px;z-index:10;width:min(234px,85vw);padding:12px;background:var(--mgo-card);box-shadow:0 4px 18px #0002;border:1px solid var(--mgo-line);border-radius:9px;white-space:normal;overflow-wrap:anywhere;font-size:11px;line-height:1.5;text-align:left;color:var(--mgo-ink2)}
      .mgo-rate-tip.compact{width:max-content;max-width:85vw;padding:6px 10px;font-size:12px;color:var(--mgo-ink)}
      .mgo-rate-tip strong,.mgo-rate-tip .mgo-was{font-size:12px;color:var(--mgo-ink);text-decoration:none}
      :is(.mgo-rate,.mgo-vis):is(:hover,:focus):not([data-dismissed])>.mgo-hover-tip,
      .mgo-saving-info:is(:hover,:focus-visible):not([data-dismissed])>.mgo-hover-tip{display:flex}
      .mgo-hover-tip::after{content:"";position:absolute;inset:100% 0 auto;height:9px}
      [data-below]>.mgo-hover-tip{bottom:auto;top:calc(100% + 7px)}
      [data-below]>.mgo-hover-tip::after{inset:auto 0 100%}
      @container mgo (min-width:761px) and (max-width:884px){
        .mgo-use-name{gap:5px}
        .mgo-use-name b{font-size:13px}
        .mgo-use-pos{padding-inline:5px}
        .mgo-use-item{padding-inline:8px}
        .mgo-use-footer,.mgo-use-price{column-gap:4px}
        .mgo-use-footer .mgo-now{font-size:12px;word-spacing:-2px}
        body [data-mgo-panel] .mgo-use-price .mgo-rate .mgo-disc.compact{font-size:11px;padding-inline:4px}
        body [data-mgo-panel] .mgo-use-footer .mgo-btn{padding-inline:6px}
      }
      @container mgo (max-width:760px){
        .mgo-use>.mgo-group{grid-auto-flow:row;gap:8px}
        .mgo-use-item{display:grid;grid-template-columns:1fr 1.2fr;align-items:center;gap:12px}
        .mgo-use-name{grid-column:1/-1}
        .mgo-use-footer{border-top:0;padding-top:0;margin:0}
        .mgo-use-metrics strong{font-size:16px}
      }
      @container mgo (max-width:540px){
        .mgo-use-item{display:flex;align-items:stretch}
        .mgo-use-footer{border-top:1px solid var(--mgo-hair);padding-top:10px}
      }
      [data-mgo-panel] :is(.mgo-usage-head,.mgo-box-chart,.mgo-box-distribution) [role=group]{padding:3px;border-radius:8px;background:var(--mgo-soft);gap:1px}
      [data-mgo-panel] .mgo-pill{padding:0 11px;height:28px;font-size:13px;border-radius:6px}
      [data-mgo-panel] [role=group]>.mgo-pill{border-color:transparent}
      body [data-mgo-panel] .mgo-pill[aria-pressed=true]{color:var(--mgo-blue-text);border-color:var(--mgo-line);background:var(--mgo-card);box-shadow:0 1px 3px #0001;transform:none}
      body [data-mgo-panel] .mgo-usage-head .mgo-pill:not([aria-pressed=true]),body [data-mgo-panel] :is(.mgo-box-chart,.mgo-box-distribution) .mgo-pill:not([aria-pressed=true]){border-color:transparent}
      .mgo-model-tools .mgo-model-filters{gap:2px}
      body [data-mgo-panel] .mgo-model-tools .mgo-pill,
      .mgo-model-tools .mgo-more-filters>summary{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 10px;border:none;border-radius:6px;box-shadow:none;font-size:13px;white-space:nowrap;color:var(--mgo-ink2)}
      .mgo-more-filters{position:relative}
      .mgo-more-filters>summary{list-style:none}
      .mgo-more-filters>summary::-webkit-details-marker{display:none}
      .mgo-more-filters[open]>summary svg{transform:rotate(180deg)}
      body [data-mgo-panel] .mgo-model-tools .mgo-pill:hover,.mgo-more-filters>summary:hover,.mgo-more-filters[open]>summary{background:var(--mgo-soft)}
      body [data-mgo-panel] .mgo-model-tools .mgo-pill[aria-pressed=true],
      .mgo-model-tools .mgo-more-filters>summary[data-active=true]{font-weight:600;background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      .mgo-filter-options{position:absolute;right:0;top:calc(100% + 5px);z-index:15;display:grid;gap:2px;width:min(240px,90cqw);padding:5px;border:1px solid var(--mgo-line);border-radius:10px;background:var(--mgo-card);box-shadow:0 4px 18px #0002}
      .mgo-filter-options button{border:0;border-radius:6px;background:transparent;color:var(--mgo-ink);font:inherit;font-size:13px;font-weight:550;cursor:pointer;text-align:left;padding:8px 10px}
      .mgo-filter-options small{display:block;color:var(--mgo-ink2);font-size:12px;font-weight:400;line-height:1.5;margin-top:2px}
      .mgo-filter-options button:is(:hover,:focus-visible){background:var(--mgo-soft)}
      .mgo-filter-options button[aria-pressed=true]{background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      @container mgo (max-width:760px){
        .mgo-model-tools .mgo-find{flex-basis:100%}
        .mgo-model-tools .mgo-sort{margin-left:auto}
      }
      @container mgo (max-width:535px){
        .mgo-model-tools .mgo-model-filters{position:relative;flex:1 1 0;min-width:0}
        .mgo-model-tools .mgo-sort span{display:none}
        .mgo-model-tools .mgo-more-filters{position:static}
        body [data-mgo-panel] .mgo-model-tools .mgo-pill,.mgo-model-tools .mgo-more-filters>summary{padding:0 7px}
      }
      [data-mgo-panel] .mgo-usage-head{align-items:center}
      [data-mgo-panel] .mgo-usage-head .mgo-overview{font-size:18px;flex:1 1 auto;font-weight:600}
      :is([data-mgo-panel],.mgo-session-view) .mgo-usage-hero .mgo-usage-tiles,:is([data-mgo-panel],.mgo-session-view) .mgo-in-tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--mgo-line);border-radius:14px;padding:18px 0;gap:14px 0}
      :is([data-mgo-panel],.mgo-session-view) :is(.mgo-usage-hero,.mgo-in-tiles) .mgo-tile{display:flex;flex-direction:column;gap:5px;grid-row:auto;margin:0;border:0;border-radius:0;padding:0 18px;border-right:1px solid var(--mgo-line)}
      :is([data-mgo-panel],.mgo-session-view) :is(.mgo-usage-hero,.mgo-in-tiles) .mgo-tile .mgo-big{font-size:clamp(20px,2.9cqw,28px);font-weight:600;letter-spacing:-.5px;color:var(--mgo-ink);overflow-wrap:anywhere}
      :is([data-mgo-panel],.mgo-session-view) :is(.mgo-usage-hero,.mgo-in-tiles) .mgo-tile .mgo-label{font-size:13px;color:var(--mgo-ink2);font-weight:400}
      :is([data-mgo-panel],.mgo-session-view) .mgo-usage-hero .mgo-tile:last-child,.mgo-session-view .mgo-usage-hero .mgo-tile:nth-child(4){border:0}
      /* With the saving: it and the cache's take two columns each, in two rows of four. */
      [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles.six>:is(:first-child,:last-child){grid-column:span 2}
      [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles.six>:nth-child(3){border:0}
      [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles.six>:nth-child(n+4),[data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles:not(.six)>:nth-child(5){border-top:1px solid var(--mgo-line);padding-top:14px}
      [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles:not(.six)>:nth-child(4){border-right:0}
      [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles:not(.six)>:nth-child(5){grid-column:1/-1}
      [data-mgo-panel] .mgo-usage-hero .mgo-tile:is(.mgo-save,.mgo-more) .mgo-big{color:var(--mgo-blue-text)}
      /* Resolve the line height before enlarging the amount to keep the notes aligned. */
      [data-mgo-panel] .mgo-usage-hero .mgo-save .mgo-big{line-height:1.5em}
      [data-mgo-panel] .mgo-usage-hero .mgo-save .mgo-amt[aria-label]{font-size:calc(1em + 2px)}
      [data-mgo-panel] .mgo-usage-hero .mgo-tile:is(.mgo-save,.mgo-more) .mgo-label{display:flex;align-items:center;gap:3px}
      .mgo-session-view .mgo-page{gap:16px}
      .mgo-session-view .mgo-usage-head{align-items:center;justify-content:space-between}
      .mgo-session-view .mgo-usage-hero{display:grid;gap:10px;min-width:0;padding:0}
      .mgo-session-view .mgo-label{display:flex;align-items:center;gap:3px}
      .mgo-session-view .mgo-tile .mgo-big{line-height:1.25}
      .mgo-session-view .mgo-tile .mgo-note{display:flex;align-items:center;flex-wrap:wrap;gap:2px 12px}
      .mgo-session-view .mgo-tile [data-saving]{display:inline-flex;align-items:center;gap:5px}
      .mgo-session-view .mgo-tile [data-saving] strong{white-space:nowrap}
      .mgo-session-view .mgo-tile .mgo-more .mgo-amt{color:var(--mgo-warn)}
      .mgo-session-facts{grid-column:1/-1;display:grid;gap:6px;border-top:1px solid var(--mgo-hair);padding:12px 18px 0;font-size:12px;color:var(--mgo-ink2)}
      .mgo-box-turns .mgo-stats-table td:nth-child(2){overflow-wrap:anywhere}
      @container mgo (width > 720px){
        .mgo-box-turns .mgo-stats-table th:first-child{width:12%}
        .mgo-box-turns .mgo-stats-table tr>:nth-child(2){text-align:left}
        .mgo-box-turns .mgo-stats-table tr>:nth-child(3){width:30%}
        .mgo-box-turns .mgo-stats-table tr>:last-child{width:15%}
      }
      @container mgo (max-width:720px){
        .mgo-box-turns .mgo-stats-table td:nth-child(2){grid-column:span 2}
      }
      @container mgo (max-width:740px){
        .mgo-session-view .mgo-usage-hero .mgo-tile:nth-child(even){border:0}
        .mgo-session-facts{padding-inline:10px}
      }
      [data-mgo-panel] .mgo-usage-hero .mgo-tile.mgo-more .mgo-big{color:var(--mgo-warn)}
      .mgo-saving-info{align-items:center;justify-content:center;width:20px;height:20px;color:var(--mgo-ink2)}
      .mgo-saving-info:is(:hover,:focus-visible){color:var(--mgo-blue-text)}
      .mgo-saving-info>.mgo-hover-tip{width:min(270px,90cqw);padding:10px 12px;font-size:12px;line-height:1.6;cursor:auto}
      [data-mgo-panel] .mgo-spark{width:30%;height:26px;flex:none;margin-inline-start:auto}
      [data-mgo-panel] :is(.mgo-usage-hero,.mgo-in-tiles) .mgo-big{display:flex;align-items:center;flex-wrap:wrap;gap:4px}
      [data-mgo-panel] .mgo-orb .mgo-logo{border:0;box-shadow:none}
      @container mgo (max-width:760px){[data-mgo-panel] .mgo-spark{display:none}}
      [data-mgo-panel] .mgo-panel>.mgo-usage-grid:not(.even){grid-template-columns:minmax(0,1.55fr) minmax(282px,1fr);gap:16px}
      :is([data-mgo-panel],.mgo-session-view) .mgo-box{border-radius:14px;padding:17px 19px}
      [data-mgo-panel] .mgo-box-recent:has(>.mgo-recent-toggle){padding-bottom:6px}
      :is([data-mgo-panel],.mgo-session-view) .mgo-box-title{font-size:15px}
      .mgo-usage-grid .mgo-section-head{min-height:34px}
      .mgo-mix select{border:0;color:var(--mgo-ink2);background:transparent;font:inherit;font-size:12px;cursor:pointer}
      .mgo-mix-bar{display:flex;gap:2px;border-radius:4px;overflow:hidden;height:10px;margin:8px 0}
      .mgo-mix-row{display:flex;align-items:center;gap:8px;min-height:30px;font-size:13px}
      .mgo-mix-row small{color:var(--mgo-ink2);min-width:38px;text-align:right}
      .mgo-mix-row i,.mgo-trend i{display:inline-block;width:8px;height:8px;border-radius:2px;flex:none}
      .mgo-trend{font-size:12px;color:var(--mgo-ink2)}
      .mgo-trend i{margin-right:5px;border-radius:50%}
      .mgo-plot{position:relative;height:166px;margin:17px 16px 24px 48px;font-size:11px}
      .mgo-plot .mgo-chart{height:100%;width:100%;overflow:hidden}
      .mgo-plot .grid{stroke:var(--mgo-line)}
      .mgo-plot .hit{cursor:crosshair}
      .mgo-plot .mgo-chart:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:3px}
      .mgo-trend-guide,.mgo-trend-tip{position:absolute;pointer-events:none}
      .mgo-trend-guide{top:0;bottom:0;border-left:1px dashed var(--mgo-ink3)}
      .mgo-trend-guide i{position:absolute;left:-1px;transform:translate(-50%,-50%);box-shadow:0 0 0 2px var(--mgo-card)}
      .mgo-trend-tip{--w:min(210px,100% + 36px);width:var(--w);top:50%;transform:translateY(-50%);z-index:2;
        left:clamp(-36px,calc(var(--x) + 14px),100% - var(--w));padding:9px 12px;background:var(--mgo-card);border:1px solid var(--mgo-line);
        border-radius:10px;box-shadow:0 3px 14px #0002;font-size:12px;line-height:19px;color:var(--mgo-ink2)}
      .mgo-trend-tip.before{left:clamp(-36px,calc(var(--x) - var(--w) - 14px),100% - var(--w))}
      .mgo-trend-tip>div{display:flex;justify-content:space-between;align-items:center;gap:6px}
      .mgo-trend-tip>div:first-child{border-bottom:1px solid var(--mgo-line);padding-bottom:4px;margin-bottom:4px}
      .mgo-trend-tip strong{color:var(--mgo-ink);font-weight:600}
      .mgo-trend-tip .part{padding-left:13px;font-size:11px;line-height:16px}
      .mgo-trend-tip .part strong{color:inherit;font-weight:400}
      .mgo-y,.mgo-x{position:absolute;white-space:nowrap}
      .mgo-y{right:calc(100% + 7px);transform:translateY(-50%)}
      .mgo-x{top:calc(100% + 8px);transform:translateX(-50%)}
      [data-mgo-panel] .mgo-table{font-size:13px}
      [data-mgo-panel] .mgo-table td{padding:11px 12px}
      :is([data-mgo-panel],.mgo-session-view) .mgo-details summary{padding:8px 0;font-size:15px;font-weight:600}
      @container mgo (max-width:740px){
        [data-mgo-panel] .mgo-panel>.mgo-usage-grid:not(.even){grid-template-columns:1fr}
        :is([data-mgo-panel],.mgo-session-view) .mgo-usage-hero .mgo-usage-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
        [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles.six>:nth-child(n+2){border-top:1px solid var(--mgo-line);padding-top:14px}
        [data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles.six>:is(:first-child,:nth-child(5)),[data-mgo-panel] .mgo-usage-hero .mgo-usage-tiles:not(.six)>:nth-child(2){border-right:0}
        [data-mgo-panel] .mgo-tabs{gap:17px}
      }
      @container mgo (max-width:510px){
        [data-mgo-panel] .mgo-tabs{gap:15px}
        [data-mgo-panel] .mgo-tabs .mgo-tab svg{display:none}
        [data-mgo-panel] .mgo-tabs .mgo-tab{font-size:13px}
        [data-mgo-panel] .mgo-brand{min-width:0;flex-wrap:wrap}
        [data-mgo-panel] .mgo-scene{width:min(245px,100%)}
        [data-mgo-panel] .mgo-key-display{order:3}
        .mgo-x:nth-child(even){display:none}
        :is([data-mgo-panel],.mgo-session-view) :is(.mgo-usage-hero,.mgo-in-tiles) .mgo-tile{padding-inline:10px}
      }
      .mgo-art-head .mgo-title{font-size:18px}
      .mgo-art-head .mgo-btn{margin-left:auto}
      .mgo-art-head b{font-weight:500;color:var(--mgo-ink)}
      .mgo-art-head .mgo-note{border-left:1px solid var(--mgo-line);margin-left:6px;padding-left:14px}
      #mgo-image-fee{margin-top:-11px;font-size:13px}
      .mgo-art,.mgo-history{display:flex;flex-direction:column;gap:12px;min-width:0}
      .mgo-art-scenes{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(165px,100%),1fr))}
      .mgo-art-scenes button{display:flex;align-items:center;position:relative;isolation:isolate;overflow:hidden;border:1px solid transparent;border-radius:12px;text-align:left;padding:17px 10px 17px 14px;cursor:pointer;min-height:86px;font:inherit;color:var(--mgo-ink);background:color-mix(in srgb,var(--tint) 10%,transparent)}
      .mgo-art-scenes [data-scene="0"]{--tint:#9e6bee}
      .mgo-art-scenes [data-scene="1"]{--tint:#20b694}
      .mgo-art-scenes [data-scene="2"]{--tint:#fe9441}
      .mgo-art-scenes [data-scene="3"]{--tint:#408bfb}
      .mgo-art-scenes svg{position:absolute;right:-4px;width:36%;top:50%;transform:translateY(-50%);z-index:-1}
      .mgo-art-scenes strong{max-width:70%;overflow-wrap:anywhere;font-size:15px;font-weight:600}
      .mgo-art-scenes button:hover{border-color:var(--tint)}
      .mgo-art-scenes button[aria-pressed=true]{border-color:var(--mgo-blue);box-shadow:inset 0 0 0 .5px var(--mgo-blue)}
      .mgo-art-scenes button[aria-pressed=true] strong{color:var(--mgo-blue-text)}
      .mgo-art-prompt{display:flex;align-items:center;gap:8px;flex-wrap:wrap;border-radius:12px;border:1px solid var(--mgo-line);padding:12px 15px;font-size:13px;line-height:1.6}
      .mgo-art-prompt .mgo-grow{flex-basis:230px}
      .mgo-art-prompt .mgo-btn:not(.primary){padding:0 7px;border:none;color:var(--mgo-ink2)}
      .mgo-art-tools{margin-top:10px;justify-content:space-between;gap:10px}
      .mgo-art-tools .mgo-title{display:flex;align-items:center;gap:8px;font-size:16px}
      .mgo-art-tools .mgo-note{background:var(--mgo-soft);padding:1px 7px;border-radius:6px;font-size:12px;font-weight:500;white-space:nowrap}
      .mgo-art-tools .mgo-find{flex:0 1 232px;min-width:min(155px,100%)}
      body [data-mgo-panel] .mgo-art-tools .mgo-input{min-width:0;height:32px;background:var(--mgo-soft);border-color:transparent;padding-left:31px}
      body [data-mgo-panel] .mgo-art-tools .mgo-input:focus{background:var(--mgo-card);border-color:var(--mgo-blue)}
      .mgo-art-tools .mgo-find svg{left:10px;top:8px}
      .mgo-art-scenes button:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:2px}
      .mgo-art-list{--art-columns:minmax(0,1fr) 140px 184px 78px 16px;border:1px solid var(--mgo-line);border-radius:11px}
      .mgo-art-columns,body [data-mgo-panel] .mgo-art-list .mgo-pick{display:grid;grid-template-columns:var(--art-columns);align-items:center;column-gap:14px;padding:0 16px}
      .mgo-art-columns{min-height:35px;border-radius:10px 10px 0 0;background:color-mix(in srgb,var(--mgo-soft) 75%,transparent);color:var(--mgo-ink2);font-size:12px;font-weight:500}
      .mgo-art-help-label{display:none}
      .mgo-art-columns .mgo-art-price{display:flex;align-items:center;justify-content:flex-end;gap:2px}
      body [data-mgo-panel] .mgo-art-list .mgo-pick{min-height:46px;padding-block:9px;border:0;border-top:1px solid var(--mgo-hair);border-radius:0;box-shadow:none;font-size:13px}
      body [data-mgo-panel] .mgo-art-list .mgo-pick:last-child{border-radius:0 0 10px 10px}
      body [data-mgo-panel] .mgo-art-list .mgo-pick:has(input:checked){background:color-mix(in srgb,var(--mgo-blue-soft) 58%,transparent)}
      .mgo-art-id{display:flex;align-items:center;gap:9px;font-weight:500;min-width:0;overflow-wrap:anywhere}
      .mgo-art-id .mgo-tag{margin:0;flex:none;white-space:nowrap}
      .mgo-art-id .mgo-logo{box-shadow:none}
      body:not([data-ds-dark-theme]) .mgo-art-id .mgo-logo{background:none}
      .mgo-art-vendor,.mgo-art-price{color:var(--mgo-ink2);font-size:12px}
      .mgo-art-price{text-align:right}
      .mgo-art-price .mgo-pick-price{font-size:13px;font-weight:500;color:var(--mgo-ink);margin:0}
      .mgo-art-price .mgo-pick-price>span{color:var(--mgo-ink2);font-size:12px;font-weight:400;white-space:nowrap}
      .mgo-art-discount{display:flex;justify-content:center;white-space:nowrap}
      /* The label's parts are cells of the row; behind them it covers all of it, so that pressing anywhere but the badge chooses the model. */
      .mgo-art-list .mgo-pick{position:relative}
      .mgo-art-list label{display:contents;cursor:inherit}
      .mgo-art-list label::before{content:"";position:absolute;inset:0}
      .mgo-art-list label>*,.mgo-pick .mgo-art-discount{position:relative}
      .mgo-art-list label>input{order:1}
      /* The badge's cell can be much wider than the badge: only the badge itself is not the label. */
      .mgo-art-list .mgo-pick .mgo-art-discount{pointer-events:none}
      .mgo-art-list .mgo-pick .mgo-rate{pointer-events:auto}
      .mgo-art-discount .mgo-hover-tip{white-space:normal}
      @media (forced-colors:none){
        .mgo-art-list input[type=radio]{appearance:none;display:grid;place-items:center;border:1.5px solid var(--mgo-off);border-radius:50%!important;background:var(--mgo-card);cursor:inherit}
        .mgo-art-list input[type=radio]:checked{border-color:var(--mgo-blue);background:var(--mgo-blue)}
        .mgo-art-list input[type=radio]:checked::after{content:"";width:7px;height:4px;border:solid white;border-width:0 0 1.6px 1.6px;transform:translateY(-1px) rotate(-45deg)}
      }
      .mgo-thumbs{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(180px,100%),1fr));gap:12px}
      .mgo-thumbs button{display:grid;gap:6px;cursor:zoom-in;background:transparent;border:0;padding:0;color:var(--mgo-ink2);font-size:12px}
      .mgo-thumbs img{width:100%;aspect-ratio:4/3;border-radius:10px;object-fit:cover;background:var(--mgo-soft)}
      .mgo-history dialog{border:0;border-radius:14px;background:var(--mgo-card);color:var(--mgo-ink);padding:14px;margin:auto}
      .mgo-history dialog::backdrop{background:#0009}
      .mgo-history dialog img{display:block;max-height:75vh;max-width:85vw;margin:0 auto 10px}
      @container mgo (max-width:775px){
        .mgo-art-list{--art-columns:minmax(0,1fr) 172px 74px 16px}
        .mgo-art-vendor{display:none}
        .mgo-art-columns,body [data-mgo-panel] .mgo-art-list .mgo-pick{padding-inline:12px;column-gap:9px}
      }
      @container mgo (max-width:708px){
        .mgo-art-scenes{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
        .mgo-art-scenes button{padding:12px;min-height:74px}
        .mgo-art-head .mgo-note{order:4;border:0;padding:0;margin:0;width:100%}
      }
      @container mgo (max-width:590px){
        .mgo-art-tools .mgo-find{flex:1;max-width:210px}
        .mgo-art-list{--art-columns:auto minmax(0,1fr) 16px}
        .mgo-art-columns{display:flex;justify-content:space-between}
        .mgo-art-columns .mgo-art-discount,.mgo-art-price-label{display:none}
        .mgo-art-help-label{display:inline}
        .mgo-art-list .mgo-pick{row-gap:3px}
        .mgo-art-id{grid-column:1/3}
        .mgo-art-list input{grid-column:3;grid-row:1/3}
        .mgo-pick .mgo-art-price{grid-row:2;text-align:left;padding-left:33px}
        .mgo-pick .mgo-art-discount{grid-row:2;justify-content:flex-start}
      }
      @container mgo (max-width:550px){
        .mgo-art-prompt .mgo-grow{flex-basis:100%}
        .mgo-art-prompt{justify-content:flex-end}
        .mgo-art-scenes svg{width:31%}
      }
      /* The Insight tab. */
      .mgo-insight,.mgo-in-stack{display:flex;flex-direction:column;gap:14px;min-width:0}
      .mgo-insight :is(ul,h3,h4,p){margin:0}.mgo-insight ul{padding:0;list-style:none}
      .mgo-insight :is(button,select):focus-visible,.mgo-insight [tabindex]:focus-visible{outline:2px solid var(--mgo-blue-text);outline-offset:2px}
      .mgo-insight code,.mgo-insight pre{font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}
      .mgo-page .mgo-in-box{align-self:stretch;gap:10px;padding:12px 14px}
      .mgo-in-head>.mgo-grow{flex:1 1 auto}
      .mgo-in-icon{display:inline-flex;flex:none;color:var(--mgo-ink2)}
      .mgo-in-extra{font-size:12px;font-variant-numeric:tabular-nums}
      .mgo-in-dot{display:inline-block;flex:none;width:8px;height:8px;border-radius:2px}
      .mgo-in-up{color:var(--mgo-ok)}
      .mgo-in-down,.mgo-in-stat b.mgo-in-down{color:var(--mgo-bad)}
      .mgo-in-sum.more,.mgo-in-more{color:var(--mgo-warn)}
      .mgo-in-less{color:var(--mgo-ok)}
      .mgo-in-compare-foot{justify-content:space-between;gap:4px 16px;padding-top:9px;border-top:1px solid var(--mgo-hair);font-variant-numeric:tabular-nums}
      .mgo-in-sums{display:flex;flex-wrap:wrap;gap:14px 40px}
      .mgo-in-sums>div{min-width:0;overflow-wrap:anywhere}
      .mgo-in-sum.saving{font-size:clamp(30px,4.2cqw,40px);font-weight:650;line-height:1.2;letter-spacing:-.8px;color:var(--mgo-blue-text);margin-bottom:4px}
      .mgo-in-sum{font-size:24px;font-weight:600;line-height:1.3;letter-spacing:-.4px;color:var(--mgo-ink);font-variant-numeric:tabular-nums}
      .mgo-in-reading .mgo-share{flex:1 1 120px;margin:0;background:color-mix(in srgb,var(--mgo-blue) 18%,transparent)}
      .mgo-in-longer{display:flex;flex-direction:column;gap:8px;min-width:0}
      .mgo-in-longer>.mgo-btn{align-self:flex-start;margin-left:-8px}
      .mgo-in-seg{display:inline-flex;flex-wrap:wrap;gap:2px;padding:2px;border-radius:9px;background:var(--mgo-soft)}
      .mgo-page .mgo-in-seg button,.mgo-card .mgo-in-seg button{padding:3px 9px;border:0;border-radius:7px;background:none;color:var(--mgo-ink2);font:inherit;font-size:12px;line-height:18px;white-space:nowrap;cursor:pointer}
      .mgo-in-seg button:hover:not(:disabled){color:var(--mgo-ink)}
      .mgo-page .mgo-in-seg button:disabled,.mgo-card .mgo-in-seg button:disabled{color:var(--mgo-ink3);cursor:default}
      .mgo-page .mgo-in-seg button[aria-pressed=true],.mgo-card .mgo-in-seg button[aria-pressed=true]{background:var(--mgo-card);color:var(--mgo-blue-text);box-shadow:0 1px 3px #0001,inset 0 0 0 1px var(--mgo-line);font-weight:600}
      .mgo-in-n{opacity:.75;font-variant-numeric:tabular-nums}
      .mgo-in-controls,.mgo-in-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
      .mgo-page .mgo-in-search,.mgo-card .mgo-in-search{flex:1 1 140px;min-width:110px;height:28px;border-radius:8px;font:inherit;font-size:12px}
      .mgo-in-select{max-width:180px;height:28px;padding:0 6px;border:1px solid var(--mgo-line);border-radius:8px;background:var(--mgo-card);color:var(--mgo-ink);font:inherit;font-size:12px}
      .mgo-in-lines,.mgo-in-lines>span{display:block}
      :is([data-mgo-panel],.mgo-session-view) .mgo-in-tiles>.mgo-tile:nth-child(4n){border-right:0}
      :is([data-mgo-panel],.mgo-session-view) .mgo-in-tiles>.mgo-tile:nth-child(n+5){border-top:1px solid var(--mgo-line);padding-top:14px}
      @container mgo (max-width:740px){
        :is([data-mgo-panel],.mgo-session-view) .mgo-in-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
        :is([data-mgo-panel],.mgo-session-view) .mgo-in-tiles>.mgo-tile:nth-child(even){border-right:0}
        :is([data-mgo-panel],.mgo-session-view) .mgo-in-tiles>.mgo-tile:nth-child(n+3){border-top:1px solid var(--mgo-line);padding-top:12px}
      }
      .mgo-insight .mgo-stat-title{flex-wrap:wrap;row-gap:3px}
      .mgo-insight .mgo-usage-head .mgo-in-seg button{font-size:13px;padding:4px 10px}
      [data-mgo-panel] .mgo-insight .mgo-usage-head .mgo-overview{flex:none}
      .mgo-insight .mgo-usage-head>.mgo-stat-title{gap:4px 12px}
      .mgo-insight .mgo-in-detail{gap:4px 18px;padding:10px 18px 0;grid-column:1/-1;border-top:1px solid var(--mgo-line)}
      .mgo-in-detail .mgo-in-exclusions{gap:4px;flex-wrap:nowrap}
      .mgo-in-exclusions .mgo-saving-info{flex:none}
      .mgo-in-detail strong{color:var(--mgo-ink);font-weight:600}
      .mgo-in-mix{list-style:none;padding:0;margin:0}
      .mgo-in-mix>li{padding-bottom:4px;font-variant-numeric:tabular-nums}
      .mgo-in-mix>li+li{border-top:1px solid var(--mgo-hair);padding-top:1px}
      .mgo-in-mix .mgo-note{padding-left:16px;overflow-wrap:anywhere}
      .mgo-page .mgo-in-mix .mgo-in-pick{display:flex;max-width:100%;color:var(--mgo-ink);font-weight:500}
      .mgo-page .mgo-in-mix .mgo-in-pick:is(:hover,[aria-pressed=true]){color:var(--mgo-blue-text)}
      .mgo-in-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:stretch}
      .mgo-in-pair.wide-left{grid-template-columns:minmax(0,2.6fr) minmax(0,1fr)}
      .mgo-in-stack>.mgo-in-box:last-child{flex:1}
      .mgo-in-four{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
      .mgo-in-axes{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:4px 8px}
      .mgo-in-axis{display:flex;flex-direction:column;justify-content:space-between;position:relative;min-width:30px;margin-block:-7px;font-size:10px;line-height:14px;text-align:right;color:var(--mgo-ink2);font-variant-numeric:tabular-nums;white-space:nowrap}
      .mgo-in-axis.right{text-align:left}
      .mgo-in-plot{display:block;width:100%;height:158px;overflow:visible}
      .mgo-in-plot .grid{stroke:var(--mgo-line);stroke-width:1;stroke-dasharray:3 3;vector-effect:non-scaling-stroke;fill:none}
      .mgo-in-plot .over{fill:transparent}.mgo-in-plot :is(.on .over,.over.at){fill:color-mix(in srgb,var(--mgo-blue) 13%,transparent)}
      .mgo-in-days{grid-column:2;display:flex;justify-content:space-between;font-size:10px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-in-say{min-height:18px;font-variant-numeric:tabular-nums}
      .mgo-in-keys{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:3px 12px;font-size:11px;color:var(--mgo-ink2)}
      .mgo-in-keys.left{justify-content:flex-start}
      .mgo-in-keys>span{display:inline-flex;align-items:center;gap:5px;min-width:0;overflow-wrap:anywhere}
      .mgo-in-keys b{color:var(--mgo-ink)}
      .mgo-insight .mgo-heat button.mgo-heat-day{width:100%;height:100%;padding:0;min-width:0;min-height:0;border:0;cursor:pointer}
      .mgo-insight .mgo-heat-day[aria-pressed=true]{outline:2px solid var(--mgo-blue-text);outline-offset:1px}
      .mgo-in-ring{position:relative}
      .mgo-in-ringed{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:18px;flex:1}
      .mgo-in-donut{position:relative;display:inline-block;flex:none}
      .mgo-in-donut circle{fill:none;stroke-width:4;transition:opacity .15s}
      .mgo-in-donut .track{stroke:var(--mgo-soft)}
      .mgo-in-donut .dim,.mgo-in-shares .dim{opacity:.35}
      .mgo-in-hole{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:10px;line-height:1.35;color:var(--mgo-ink2);pointer-events:none}
      .mgo-in-hole b{font-size:12px;color:var(--mgo-ink);font-variant-numeric:tabular-nums}
      .mgo-in-ringed .mgo-in-hole b{font-size:15px}
      .mgo-in-card .mgo-in-hole b{font-size:11px}
      .mgo-insight .mgo-in-shares{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px 18px}
      .mgo-in-shares li{display:flex;align-items:baseline;gap:7px;min-width:0;font-size:12px;transition:opacity .15s}
      .mgo-in-shares li.none{color:var(--mgo-ink3)}
      .mgo-in-shares .mgo-grow{display:flex;flex-direction:column;min-width:0;font-weight:600}
      .mgo-in-shares small{text-wrap:pretty;font-weight:400;font-size:11px;color:var(--mgo-ink2)}
      .mgo-in-shares strong{font-variant-numeric:tabular-nums;font-weight:600}
      .mgo-in-session-head{display:flex;align-items:center;gap:10px;min-width:0}
      .mgo-page .mgo-in-back{padding:0;width:32px;height:32px;justify-content:center}
      .mgo-in-session-head .mgo-overview{font-size:17px;font-weight:600}
      .mgo-in-session-head .mgo-note{margin-top:2px}
      .mgo-in-session-nav .mgo-in-seg button{font-size:13px;padding:4px 10px}
      .mgo-in-session .mgo-big .mgo-in-lines{font-size:17px;line-height:1.3}
      .mgo-in-session .mgo-in-head>.mgo-in-icon{display:none}
      .mgo-in-logline{display:flex;gap:10px;align-items:baseline;font-size:12px}
      .mgo-in-logline>strong{flex:0 0 8em}
      .mgo-in-logline>.mgo-row{min-width:0;gap:4px 18px;color:var(--mgo-ink2);overflow-wrap:anywhere}
      .mgo-in-logline b{color:var(--mgo-ink);font-weight:600}
      .mgo-in-logline+.mgo-in-logline{border-top:1px solid var(--mgo-hair);padding-top:10px}
      .mgo-in-bars{display:grid;grid-template-columns:max-content minmax(24px,1fr) max-content 48px;column-gap:10px;font-size:13px;font-variant-numeric:tabular-nums}
      .mgo-in-bars li{grid-column:1/-1;display:grid;grid-template-columns:subgrid;align-items:center;min-height:32px}
      .mgo-in-bars .mgo-share{height:5px;margin:0}
      .mgo-in-bars .mgo-share>span{min-width:2px}
      [data-insight=time] .mgo-in-bars .mgo-share>span{background:#12b8a6}
      .mgo-in-bars li>:nth-child(3){text-align:right;color:var(--mgo-ink2)}
      .mgo-in-bars strong{text-align:right;font-weight:500}
      .mgo-insight .mgo-in-head button.mgo-in-expand{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--mgo-ink2);font-weight:400}
      .mgo-insight .mgo-in-head button.mgo-in-expand:hover{color:var(--mgo-ink)}
      .mgo-in-band{margin-top:auto;border-top:1px solid var(--mgo-hair);padding-top:8px}
      .mgo-in-band summary{cursor:pointer;color:var(--mgo-ink2);font-size:12px}
      .mgo-in-band summary:hover{color:var(--mgo-ink)}
      .mgo-in-strip{margin:8px 0}
      .mgo-in-strip svg{display:block;width:100%;height:6px;border-radius:3px}
      @container mgo (max-width:520px){
        .mgo-in-session-head{gap:6px;flex-wrap:wrap}
        .mgo-in-session-head>.mgo-grow{flex:1 1 calc(100% - 44px)}
        .mgo-in-session-head>.mgo-grow+button{margin-left:auto}
        .mgo-in-session-nav .mgo-in-seg button{font-size:12px;padding:4px 6px}
        .mgo-in-logline{flex-direction:column;gap:4px}
        .mgo-in-logline>strong{flex:auto}
        .mgo-in-bars{column-gap:6px;font-size:12px}
      }
      .mgo-in-scale{display:flex;justify-content:space-between;padding:0 6px 2px;font-size:10px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-insight .mgo-in-names{display:flex;flex-direction:column;gap:2px;min-width:0}
      .mgo-in-tally .mgo-in-head{min-height:28px}
      .mgo-in-tally .mgo-in-head>.mgo-stat-title{flex:1 1 0;column-gap:10px}
      .mgo-in-tally .mgo-in-head>.mgo-in-seg{flex:none}
      .mgo-in-tally .mgo-in-names{max-height:264px;overflow-y:auto}
      .mgo-in-names li>*{display:flex;flex-direction:column;gap:4px;width:100%;padding:5px 7px;border:0;border-radius:7px;background:none;color:inherit;font:inherit;font-size:12px;text-align:left}
      .mgo-in-names li+li{border-top:1px solid var(--mgo-hair)}
      .mgo-in-names button:not(:disabled){cursor:pointer}
      .mgo-in-names button:not(:disabled):hover{background:var(--mgo-hover)}
      .mgo-page .mgo-in-names button[aria-pressed=true]{background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      .mgo-in-name{display:flex;align-items:center;gap:7px;width:100%;min-width:0}
      .mgo-in-name b{min-width:0}
      .mgo-in-count{flex:none;font-variant-numeric:tabular-nums}
      .mgo-in-line{display:block;height:2px;border-radius:2px;overflow:hidden}
      .mgo-in-line>span{display:block;height:100%;opacity:.65}
      .mgo-in-empty{margin:auto!important;text-align:center}
      .mgo-in-sessions{display:flex;flex-direction:column;gap:10px;min-width:0}
      .mgo-in-sessions .mgo-in-tools{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto}
      .mgo-in-sessions .mgo-in-tools .mgo-in-search{width:100%;min-width:0}
      .mgo-in-sessions .mgo-in-views{flex-wrap:nowrap;justify-self:end}
      .mgo-page .mgo-in-views button{display:grid;place-items:center;padding:4px 8px}
      .mgo-in-list{background:var(--mgo-card);border:1px solid var(--mgo-line);border-radius:12px;overflow:hidden}
      .mgo-in-list .mgo-stats-table tr{position:relative}
      .mgo-in-list .mgo-stats-table tbody tr:focus-within{outline:2px solid var(--mgo-blue);outline-offset:-2px}
      .mgo-page .mgo-in-open{width:100%;padding:0;background:none;border:0;color:inherit;font:inherit;font-weight:500;text-align:left;cursor:pointer}
      .mgo-in-open::after{content:"";position:absolute;inset:0}
      .mgo-in-list .mgo-stats-table tbody tr:is(:hover,:focus-within) .mgo-in-open{color:var(--mgo-blue-text)}
      .mgo-in-list td:nth-child(2){color:var(--mgo-ink2)}
      .mgo-in-list td:last-child>span{display:block}
      @container mgo (width > 720px){
        .mgo-in-list .mgo-stats-table th:first-child{padding-left:14px;width:36%}
        .mgo-in-list .mgo-stats-table tr>:last-child{padding-right:14px}
        .mgo-in-list .mgo-stats-table tbody tr>:is(th,td){padding-block:10px}
      }
      @container mgo (max-width:820px){
        .mgo-in-sessions .mgo-in-tools{grid-template-columns:auto minmax(0,1fr) auto}
        .mgo-in-sessions .mgo-in-seg:not(.mgo-in-views){grid-area:2/1/3/-1;justify-self:start}
      }
      @container mgo (max-width:720px){
        .mgo-in-list .mgo-stats-table tbody tr{grid-template-columns:1fr 1.2fr 1.5fr;padding:10px 12px;align-items:start}
        .mgo-in-list .mgo-stats-table tbody tr:first-child{border-top:0}
        .mgo-in-list .mgo-stats-table tbody th:first-child{grid-column:1/3}
        .mgo-in-list .mgo-stats-table td:nth-child(2){text-align:right;font-size:12px}
        .mgo-in-list .mgo-stats-table td:nth-child(2)::before{display:none}
      }
      @container mgo (max-width:500px){
        .mgo-in-sessions .mgo-in-tools{grid-template-columns:1fr auto}
        .mgo-in-sessions .mgo-in-search{grid-area:2/1/3/-1}
        .mgo-in-sessions .mgo-in-seg:not(.mgo-in-views){grid-row:3}
        .mgo-in-sessions .mgo-in-seg button{padding-inline:6px}
      }
      .mgo-in-badge{padding:1px 8px;border-radius:99px;background:var(--mgo-soft);color:var(--mgo-ink2);font-size:12px;font-weight:400}
      .mgo-in-chips{display:flex;flex-wrap:wrap;gap:6px}
      .mgo-page .mgo-in-chip{padding:3px 10px;border:1px solid var(--mgo-line);border-radius:9px;background:var(--mgo-card);color:var(--mgo-ink2);font:inherit;font-size:12px;cursor:pointer}
      .mgo-page .mgo-in-chip[aria-pressed=true]{border-color:transparent;background:var(--mgo-blue-soft);color:var(--mgo-blue-text);font-weight:600}
      .mgo-insight .mgo-in-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
      .mgo-in-cards>li{min-width:0}
      .mgo-page .mgo-in-card{display:flex;flex-direction:column;gap:8px;width:100%;height:100%;padding:12px 14px 9px;border:1px solid var(--mgo-line);border-radius:14px;background:var(--mgo-card);color:var(--mgo-ink);font:inherit;font-size:12px;text-align:left;cursor:pointer}
      .mgo-page .mgo-in-card:hover{border-color:var(--mgo-blue)}
      .mgo-in-cardhead{display:flex;justify-content:space-between;gap:10px;min-width:0}
      .mgo-in-cardtitle{display:-webkit-box;min-width:0;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:2;font-size:13px;overflow-wrap:anywhere}
      .mgo-in-when{display:flex;flex:none;flex-direction:column;align-items:flex-end;font-size:11px;line-height:16px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-in-tags{display:flex;gap:6px;min-width:0}
      .mgo-in-tags .mgo-tag:first-child{flex:0 1 auto;min-width:0}
      .mgo-in-cardbody{display:flex;align-items:center;gap:14px}
      .mgo-in-factlist{display:flex;flex:1;flex-direction:column;gap:3px;min-width:0}
      .mgo-in-fact{display:flex;align-items:baseline;justify-content:space-between;gap:8px;font-size:12px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-in-fact>:first-child{flex:none}
      .mgo-in-fact b{min-width:0;font-weight:600;color:var(--mgo-ink);text-align:right;overflow-wrap:anywhere}
      .mgo-in-fact b>span{display:block}.mgo-in-fact .mgo-in-less{color:var(--mgo-ok)}.mgo-in-fact .mgo-in-more{color:var(--mgo-warn)}
      .mgo-in-said{display:flex;gap:8px;margin-top:auto;padding-top:8px;border-top:1px solid var(--mgo-hair);min-width:0}
      .mgo-in-said>:first-child{flex:none;color:var(--mgo-ink2)}
      .mgo-in-pager{display:flex;align-items:center;justify-content:center;gap:12px}
      .mgo-page .mgo-in-pick,.mgo-card .mgo-in-pick{min-width:0;padding:0;border:0;background:none;color:var(--mgo-blue-text);font:inherit;font-weight:600;cursor:pointer}
      .mgo-in-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
      .mgo-in-stats.two{grid-template-columns:repeat(2,minmax(0,1fr))}
      .mgo-in-stat{display:flex;flex-direction:column;justify-content:center;gap:1px;min-width:0;padding:8px 11px;border-radius:10px;background:var(--mgo-soft);font-size:11px;color:var(--mgo-ink2);font-variant-numeric:tabular-nums}
      .mgo-in-stat>b{font-size:18px;line-height:1.3;color:var(--mgo-ink);overflow-wrap:anywhere}
      .mgo-in-used{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px;font-variant-numeric:tabular-nums}
      .mgo-in-used>b{font-size:19px}
      .mgo-in-used.small{align-items:center;font-size:12px}
      .mgo-in-bar{display:flex;height:9px;border-radius:3px;background:var(--mgo-soft);overflow:hidden}
      .mgo-in-bar>span{flex:none;height:100%}
      .mgo-insight .mgo-in-cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:6px 18px}
      .mgo-in-cats li{display:flex;align-items:center;gap:6px;font-size:12px;font-variant-numeric:tabular-nums}
      .mgo-in-cats li>span:last-child{min-width:38px;text-align:right;color:var(--mgo-ink2)}
      .mgo-in-scroll{min-width:0;overflow-x:auto;padding-top:20px}
      .mgo-in-timeline .mgo-in-axis{margin-top:13px;margin-bottom:auto;height:144px}
      .mgo-in-plot.steps{height:130px;outline-offset:3px}
      .mgo-in-plot .hit{fill:transparent;cursor:pointer}
      .mgo-in-plot .hit:hover{fill:var(--mgo-hover)}
      .mgo-in-plot .on .hit{fill:color-mix(in srgb,var(--mgo-blue) 20%,transparent)}
      .mgo-in-plot .mark{stroke:var(--mgo-ink3);stroke-width:1;stroke-dasharray:2 3;vector-effect:non-scaling-stroke;fill:none;pointer-events:none}
      .mgo-in-plot .curve{fill:none;stroke:var(--mgo-ink);stroke-width:1.2;stroke-linejoin:round;opacity:.7;vector-effect:non-scaling-stroke;pointer-events:none}
      .mgo-in-marks{position:relative;height:0}
      .mgo-page .mgo-in-marks button,.mgo-card .mgo-in-marks button{position:absolute;bottom:2px;display:grid;place-items:center;width:17px;height:17px;margin-left:-8.5px;padding:0;border:1px solid currentColor;border-radius:5px;background:var(--mgo-card);cursor:pointer}
      .mgo-in-marks button:hover{z-index:1}
      .mgo-in-turns{display:flex;gap:1px;margin-top:3px}
      .mgo-in-turns span{flex:1 1 0;min-width:0;overflow:hidden;border-radius:2px;background:var(--mgo-soft);font-size:10px;line-height:14px;text-align:center;color:var(--mgo-ink2)}
      .mgo-in-turns .on{background:var(--mgo-blue-soft);color:var(--mgo-blue-text)}
      .mgo-in-step{display:flex;flex-direction:column;gap:9px;padding-top:10px;border-top:1px solid var(--mgo-hair)}
      .mgo-in-step h4,.mgo-in-commands h4{font-size:12px;font-weight:600}
      .mgo-in-pills{display:flex;flex-wrap:wrap;gap:6px}
      .mgo-in-pills>span,.mgo-in-step code{padding:2px 8px;border-radius:7px;background:var(--mgo-soft);font-size:12px;font-variant-numeric:tabular-nums}
      .mgo-in-sayline{display:flex;gap:10px;align-items:flex-start;font-size:12px}
      .mgo-in-sayline code{overflow-wrap:anywhere;white-space:normal}
      .mgo-in-sayline>:first-child{flex:none;min-width:42px;padding:1px 6px;border:1px solid var(--mgo-line);border-radius:6px;text-align:center;color:var(--mgo-ink2)}
      .mgo-in-sayline>.mgo-grow{display:flex;flex-wrap:wrap;gap:5px;min-width:0}
      .mgo-in-called{display:flex;flex-wrap:wrap;gap:5px}
      .mgo-in-clamp{display:-webkit-box;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow-wrap:anywhere;width:100%}
      .mgo-in-groups,.mgo-in-system{display:flex;flex-direction:column;gap:6px;min-width:0}
      .mgo-in-fold{min-width:0;border-radius:8px}
      .mgo-page .mgo-in-fold>:is(button,div:first-child:not(.mgo-in-folded)),.mgo-card .mgo-in-fold>button,.mgo-card .mgo-in-fold.flat>div{display:flex;align-items:center;gap:8px;width:100%;min-width:0;padding:6px 8px;border:0;border-radius:8px;background:none;color:var(--mgo-ink);font:inherit;font-size:12px;text-align:left;font-variant-numeric:tabular-nums}
      .mgo-page .mgo-in-fold>button,.mgo-card .mgo-in-fold>button{cursor:pointer}
      .mgo-in-fold>button:hover{background:var(--mgo-hover)!important}
      .mgo-in-fold>*>:not(.mgo-grow){flex:none}
      .mgo-in-fold.flat>div{padding-left:28px!important}
      .mgo-in-folded{display:flex;flex-direction:column;gap:4px;min-width:0;padding:4px 8px 10px 20px}
      .mgo-in-cat{border:1px solid var(--mgo-line)}
      .mgo-in-cat>button>.mgo-in-up,.mgo-in-cat>button>.mgo-in-down{font-size:11px}
      .mgo-in-cat .mgo-in-folded{max-height:460px;overflow-y:auto}
      .mgo-in-pct{min-width:40px;text-align:right;color:var(--mgo-ink2)}
      .mgo-in-chev{display:inline-flex;color:var(--mgo-ink3);transition:transform .15s}.mgo-in-chev.on{transform:rotate(90deg)}
      .mgo-in-text{display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-width:0}
      .mgo-in-text>div{display:flex;flex-direction:column;align-items:flex-start;gap:4px;width:100%;min-width:0}
      .mgo-insight .mgo-in-text pre{box-sizing:border-box;width:100%;max-height:300px;margin:0;padding:8px 10px;overflow:auto;border-radius:8px;background:var(--mgo-soft);white-space:pre-wrap;overflow-wrap:anywhere}
      .mgo-page .mgo-in-mapgo,.mgo-card .mgo-in-mapgo{display:grid;place-items:center;width:28px;height:28px;border:1px solid var(--mgo-line);border-radius:8px;background:var(--mgo-card);color:var(--mgo-ink2);cursor:pointer}
      .mgo-page .mgo-in-mapgo[aria-pressed=true],.mgo-card .mgo-in-mapgo[aria-pressed=true]{background:var(--mgo-blue);color:#fff}
      .mgo-in-map{position:relative;aspect-ratio:640/340}
      .mgo-in-region{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--c);border-radius:5px;background:color-mix(in srgb,var(--c) 7%,transparent);font-size:10px;line-height:15px}
      .mgo-in-region>span{flex:none;padding:0 5px;background:color-mix(in srgb,var(--c) 18%,transparent)}
      .mgo-in-region>div{position:relative;flex:1}
      .mgo-in-region>div>span{position:absolute;box-sizing:border-box;padding:1px 4px;overflow:hidden;border:1px solid var(--mgo-card);background:color-mix(in srgb,var(--c) 26%,transparent);white-space:nowrap}
      .mgo-in-rows{display:flex;flex-direction:column;gap:1px;max-height:380px;overflow-y:auto;min-width:0}
      .mgo-in-rows.short{max-height:300px}
      .mgo-in-rows>.mgo-in-fold:nth-child(odd){background:var(--mgo-soft)}
      .mgo-insight .mgo-in-ops{display:flex;flex-direction:column;gap:3px}
      .mgo-in-ops li{display:flex;align-items:center;gap:8px;font-size:12px}
      .mgo-in-who{max-width:92px;padding:0 7px;overflow:hidden;border:1px solid var(--c);border-radius:99px;font-size:11px;line-height:18px;white-space:nowrap;text-overflow:ellipsis}
      .mgo-in-commands,.mgo-in-inspect{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:18px}
      .mgo-in-inspect{grid-template-columns:minmax(0,1fr) minmax(0,1.25fr)}
      .mgo-in-side,.mgo-in-main{display:flex;flex-direction:column;gap:9px;min-width:0}
      .mgo-in-side h4{padding-bottom:5px;border-bottom:1px solid var(--mgo-hair)}
      .mgo-insight .mgo-in-notable{display:flex;flex-direction:column;gap:4px}
      .mgo-in-notable li{display:flex;align-items:center;gap:10px;padding:4px 8px;border-radius:7px;background:var(--mgo-soft);font-size:12px}
      .mgo-in-notable li>:not(.mgo-grow){flex:none}
      .mgo-in-team{flex-direction:row;flex-wrap:wrap;align-items:center;gap:14px}
      .mgo-in-team .mgo-in-stat{min-width:70px}
      .mgo-in-team .mgo-in-stat{background:none;flex-direction:column-reverse;padding:0 12px;border-radius:0;border-left:1px solid var(--mgo-line);font-size:12px}
      @container mgo (max-width:620px){
        .mgo-in-team .mgo-in-stat:nth-child(odd){border:0;padding-left:0}
      }
      .mgo-in-grown{display:flex;flex-direction:column;gap:8px;padding-top:20px}
      .mgo-in-grown .mgo-in-marks,.mgo-in-grown>.mgo-in-scale{margin-left:122px}
      .mgo-in-grow{display:grid;grid-template-columns:112px minmax(0,1fr);gap:10px;align-items:center}
      .mgo-in-grow>div{display:flex;flex-direction:column}
      .mgo-in-grow .mgo-in-plot{height:64px;border-bottom:1px solid var(--mgo-line)}
      .mgo-in-grow path{vector-effect:non-scaling-stroke}
      .mgo-insight .mgo-in-spent{display:flex;flex-direction:column;gap:7px;max-height:230px;overflow-y:auto}
      .mgo-in-spent li{display:flex;align-items:center;gap:7px;font-size:12px;font-variant-numeric:tabular-nums}
      .mgo-in-spent .mgo-in-line{flex:0 0 26%;height:4px;background:var(--mgo-soft)}
      .mgo-in-spent b{min-width:48px;text-align:right}
      .mgo-in-stage{overflow:auto;max-height:640px}
      .mgo-in-stage>div{position:relative;margin:0 auto}
      .mgo-in-stage svg,.mgo-in-lanes svg{position:absolute;inset:0}
      .mgo-in-stage path{stroke-width:1.5}.mgo-in-stage path.live{stroke-dasharray:5 4}
      .mgo-in-stage :is(g,button){transition:opacity .15s}.mgo-in-stage .dim{opacity:.3}
      .mgo-page .mgo-in-agent,.mgo-card .mgo-in-agent{position:absolute;box-sizing:border-box;display:flex;flex-direction:column;justify-content:space-between;padding:7px 9px;border:1px solid color-mix(in srgb,var(--c) 45%,var(--mgo-line));border-top:3px solid var(--c);border-radius:9px;background:linear-gradient(color-mix(in srgb,var(--c) 7%,transparent),color-mix(in srgb,var(--c) 7%,transparent)),var(--mgo-card);color:var(--mgo-ink);font:inherit;font-size:11px;text-align:left;cursor:pointer}
      .mgo-page .mgo-in-agent.me,.mgo-card .mgo-in-agent.me{border-color:var(--c);cursor:default}
      .mgo-in-agent .mgo-in-bar{height:5px}
      .mgo-in-agent .mgo-tag{padding:0 5px;font-size:10px;line-height:15px}
      .mgo-in-agent .mgo-note{font-size:11px}
      .mgo-in-face{display:grid;flex:none;place-items:center;width:24px;height:24px;border:1px solid var(--c);border-radius:7px;background:color-mix(in srgb,var(--c) 14%,var(--mgo-card));color:var(--c);font-size:9px;font-weight:700;white-space:nowrap}
      body[data-ds-dark-theme] .mgo-in-face{color:color-mix(in srgb,var(--c) 45%,#fff)}
      .mgo-in-face.small{width:19px;height:19px;border-radius:6px;font-size:8px}
      .mgo-in-lanes{display:flex;max-height:340px;overflow:auto;border-top:1px solid var(--mgo-hair)}
      .mgo-in-lanenames{position:sticky;left:0;z-index:2;flex:none;width:158px;border-right:1px solid var(--mgo-line);background:var(--mgo-card)}
      .mgo-page .mgo-in-lanenames button,.mgo-card .mgo-in-lanenames button{box-sizing:border-box;display:flex;align-items:center;gap:8px;width:100%;padding:0 8px 0 0;border:0;border-bottom:1px solid var(--mgo-hair);background:none;color:var(--mgo-ink);font:inherit;font-size:12px;text-align:left;cursor:pointer}
      .mgo-in-lanenames .mgo-grow{display:flex;flex-direction:column;min-width:0;line-height:15px}
      .mgo-in-lanenames small{font-size:10px;color:var(--mgo-ink2)}
      .mgo-in-lanes .lane{stroke:var(--mgo-line);fill:none}.mgo-in-lanes .dim{opacity:.3}
      .mgo-page .mgo-in-talk,.mgo-card .mgo-in-talk{position:absolute;display:grid;place-items:center;width:18px;height:18px;padding:0;border:2px solid var(--mgo-card);border-radius:5px;background:color-mix(in srgb,var(--c) 80%,#000);box-shadow:0 0 0 1px var(--c);color:#fff;font:700 12px/1 sans-serif;cursor:pointer}
      .mgo-in-talk[aria-pressed=true]{box-shadow:0 0 0 3px var(--c)!important}
      .mgo-insight .mgo-in-talks{display:flex;flex-direction:column;gap:6px;max-height:440px;overflow-y:auto}
      .mgo-page .mgo-in-talks button,.mgo-card .mgo-in-talks button{box-sizing:border-box;display:flex;flex-direction:column;gap:3px;width:100%;padding:7px 9px;border:1px solid var(--mgo-line);border-radius:9px;background:var(--mgo-card);color:var(--mgo-ink);font:inherit;font-size:12px;text-align:left;cursor:pointer}
      .mgo-page .mgo-in-talks button[aria-pressed=true],.mgo-card .mgo-in-talks button[aria-pressed=true]{border-color:var(--mgo-blue);background:var(--mgo-blue-soft)}
      .mgo-in-whole{display:flex;flex-direction:column;gap:10px;min-width:0;padding:10px 12px;border:1px solid var(--mgo-line);border-radius:10px}
      .mgo-in-parties{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:8px}
      .mgo-in-party{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0;padding:8px 10px;border:1px solid var(--mgo-line);border-top:2px solid var(--c);border-radius:9px;font-size:12px}
      .mgo-in-party .mgo-grow{display:flex;flex-direction:column;min-width:0}
      .mgo-in-wait{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
      .mgo-in-wait.session{grid-template-columns:repeat(2,minmax(0,1fr))}.mgo-in-wait.session i:first-of-type{grid-column:1/-1}
      .mgo-in-wait i{height:170px;border:1px solid var(--mgo-line);border-radius:16px;background:linear-gradient(100deg,var(--mgo-card) 30%,var(--mgo-soft) 50%,var(--mgo-card) 70%) 0 0/300% 100%;animation:mgo-in-wait 1.6s linear infinite}
      @keyframes mgo-in-wait{from{background-position:100% 0}to{background-position:0 0}}
      @media (prefers-reduced-motion:reduce){.mgo-in-wait i{animation:none}.mgo-in-chev,.mgo-in-donut circle,.mgo-in-stage :is(g,button){transition:none}}
      @container mgo (max-width:960px){.mgo-insight .mgo-in-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.mgo-insight .mgo-in-pair .mgo-in-shares{gap:6px 10px}.mgo-in-ringed{gap:12px}.mgo-in-pair.wide-left{grid-template-columns:minmax(0,1fr)}}
      @container mgo (max-width:840px){.mgo-in-pair{grid-template-columns:minmax(0,1fr)}}
      @container mgo (max-width:620px){.mgo-in-four,.mgo-insight .mgo-in-cards,.mgo-in-commands,.mgo-in-inspect{grid-template-columns:minmax(0,1fr)}.mgo-in-team .mgo-in-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.mgo-in-ringed{grid-template-columns:minmax(0,1fr);justify-items:center}.mgo-insight .mgo-in-shares{width:100%}.mgo-in-grow{grid-template-columns:minmax(0,1fr)}.mgo-in-grown .mgo-in-marks,.mgo-in-grown>.mgo-in-scale{margin-left:0}.mgo-in-parties{grid-template-columns:minmax(0,1fr)}.mgo-in-parties>[aria-hidden=true]:not(.mgo-in-face){display:none}.mgo-in-fold>*{flex-wrap:wrap}.mgo-in-fold>*>.mgo-grow{flex:1 1 60%}.mgo-in-lanenames{width:128px}}
    `;

    const REDUCED = '(prefers-reduced-motion: reduce)';
    const GLASSY = '.mgo-glass,.mgo-box,.mgo-group,.mgo-check,.mgo-pick,.mgo-prow,.mgo-btn,.mgo-pill';
    /** One listener for the whole document: the light under the pointer, on whatever glass it is over. */
    const trackGlass = () => {
      if (globalThis.__mgoGlassTracked || typeof document.addEventListener !== 'function') return;
      globalThis.__mgoGlassTracked = true;
      let frame = 0;
      let last;
      document.addEventListener('pointermove', (event) => {
        if (frame || globalThis.matchMedia?.(REDUCED).matches) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          const el = event.target?.closest?.('[data-mgo-panel],.mgo-card,.mgo-session-view') ? null : event.target?.closest?.(GLASSY);
          if (last && last !== el) { last.style.removeProperty('--mx'); last.style.removeProperty('--my'); }
          last = el ?? undefined;
          if (!el) return;
          const r = el.getBoundingClientRect();
          el.style.setProperty('--mx', `${((event.clientX - r.left) / r.width) * 100}%`);
          el.style.setProperty('--my', `${((event.clientY - r.top) / r.height) * 100}%`);
        });
      }, { passive: true });
    };

    /** A discount against the official price, in the tier's colours; nothing when there is none. */
    function DiscountBadge({ t, discount, title, lite }) {
      if (!discount) return null;
      return h('span', { className: `mgo-disc${lite ? ' lite' : ''} ${discount.tier}`, title, 'aria-label': t.discLabel(discount) },
        t.discText(discount), t.discSub(discount) ? h('small', null, t.discSub(discount)) : null);
    }

    /** A key ModelGo could have issued: the `mgk_` prefix, then printable ASCII with no spaces. */
    const looksLikeKey = (value) => /^mgk_[\x21-\x7E]{8,}$/.test(value);

    /** Turn a Host refusal into something a person can act on. */
    const explain = (t, message) => {
      const text = String(message ?? '');
      if (/\b(401|403)\b|AUTH|unauthori[sz]ed/i.test(text)) return t.auth;
      if (/timed out|network error|UNREACHABLE|TIMEOUT|ENOTFOUND|ECONN/i.test(text)) return t.network;
      return text || t.refused;
    };

    /** Good news leaves by itself; a problem stays until something is done about it. */
    const useFading = (message, setMessage) => useEffect(() => {
      if (message?.kind !== 'ok') return undefined;
      const timer = setTimeout(() => setMessage(undefined), 6000);
      return () => clearTimeout(timer);
    }, [message]);

    /**
     * The stored key as one place on screen sees it: whether there is one, whether
     * it still works, and replacing or removing it.
     * @param options.call - the plugin's own calls, where the Host has them.
     * @param options.keyConfigured - what the Models page knows; left out elsewhere, where asking the Host answers it.
     */
    function useKey({ remote, call, t, keyConfigured, mine = true, onChange }) {
      const [key, setKey] = useState('');
      const [busy, setBusy] = useState(false);
      // What was learned here since it opened; the Models page's own join catches up afterwards.
      const [override, setOverride] = useState(undefined);
      const [result, setResult] = useState(undefined);
      const [count, setCount] = useState(undefined);
      const [problem, setProblem] = useState(undefined);
      const [probed, setProbed] = useState(undefined);
      const turn = useRef(0);
      useFading(result, setResult);
      /**
       * Where this site's key lives: the configured `apiKeyEnv`, which only the Host knows. Without the plugin's own
       * calls it is the default; a call that fails is a failure, never a key put where nothing reads it.
       */
      const keyRef = async () => (call ? (await call('keyRef')).ref ?? KEY_REF : KEY_REF);
      const told = keyConfigured !== undefined;
      const configured = override ?? (keyConfigured ?? probed) === true;

      /** Ask the Host which chat models a key can use; with no key it answers for the stored one. */
      const listModels = async (apiKey) => {
        const response = await remote.llm.discoverModels(NS, { provider: ROUTE, ...(apiKey ? { apiKey } : {}) });
        if (!response.ok) return { ok: false, message: response.error?.message };
        return { ok: true, count: Array.isArray(response.value) ? response.value.length : 0 };
      };

      /**
       * The list leaves out models the marketplace does not show, so with none in it the stored key may still have
       * some: how many it can use at all, which is what "check its permissions" is about. `null` when that cannot be asked.
       */
      const usable = async (count) => {
        if (count > 0) return count;
        try { const all = (await call?.('usable'))?.count; return Number.isInteger(all) ? all : null; } catch { return null; }
      };

      /**
       * Read with the stored key: says whether it works and, where nobody told us, whether there is one.
       * @param quiet - keep what is on screen until the answer is in.
       * @returns whether the key works; undefined when something newer was asked or saved meanwhile.
       */
      const check = async (quiet = false) => {
        const mineNow = turn.current += 1;
        if (!quiet) { setCount(undefined); setProblem(undefined); }
        let answer;
        try { answer = await listModels(); if (answer.ok) answer.count = await usable(answer.count); } catch (error) { answer = { ok: false, message: error?.message }; }
        if (mineNow !== turn.current) return undefined;
        // What the Host says now is newer than what was saved or removed here before.
        if (answer.ok) { if (!told) setOverride(undefined); setProbed(true); setProblem(undefined); setCount(answer.count); return true; }
        if (!told && /MISSING_CREDENTIAL|no key set/i.test(String(answer.message))) { setOverride(undefined); setProbed(false); setProblem(undefined); return false; }
        setProbed(true);
        setCount(undefined);
        setProblem(explain(t, answer.message));
        return false;
      };

      useEffect(() => {
        if (!mine || (result && result.kind !== 'bad') || (told ? !configured : override !== undefined || probed !== undefined)) return undefined;
        void check();
        return () => { turn.current += 1; };
      }, [configured, keyConfigured]);

      /** `keyRef()`, or undefined once the page says what was not done and why, whatever the error. */
      const refOr = async (failed) => { try { return await keyRef(); } catch (error) { setResult({ kind: 'bad', text: failed(explain(t, error?.message)) }); return undefined; } };

      const save = async () => {
        const value = key.trim();
        if (!value) { setResult({ kind: 'bad', text: t.empty }); return false; }
        if (!looksLikeKey(value)) { setResult({ kind: 'bad', text: t.badFormat }); return false; }
        setBusy(true);
        setResult(undefined);
        const refused = (message) => { const text = explain(t, message); setResult({ kind: 'bad', text: text === t.network ? t.notSaved(text) : text }); return false; };
        try {
          const answer = await listModels(value);
          if (!answer.ok) return refused(answer.message);
          const ref = await refOr(t.notSaved);
          if (!ref) return false;
          const stored = await remote.credentials.set(ref, value);
          if (!stored.ok) { setResult({ kind: 'bad', text: stored.error?.message ?? t.refused }); return false; }
          turn.current += 1;
          setKey('');
          setOverride(true);
          setProblem(undefined);
          const count = await usable(answer.count);
          setCount(count);
          onChange?.();
          setResult(count !== 0 ? { kind: 'ok', text: t.saved(count) } : { kind: 'warn', text: t.savedEmpty });
          return true;
        } catch (error) {
          return refused(error?.message);
        } finally {
          setBusy(false);
        }
      };

      const remove = async () => {
        setBusy(true);
        setResult(undefined);
        try {
          const ref = await refOr(t.notRemoved);
          if (!ref) return false;
          const removed = await remote.credentials.unset(ref);
          if (removed && removed.ok === false) { setResult({ kind: 'bad', text: removed.error?.message ?? t.refused }); return false; }
          turn.current += 1;
          setOverride(false);
          setCount(undefined);
          setProblem(undefined);
          onChange?.();
          setResult({ kind: 'ok', text: t.removed });
          return true;
        } catch (error) {
          setResult({ kind: 'bad', text: explain(t, error?.message) });
          return false;
        } finally {
          setBusy(false);
        }
      };

      return {
        configured, known: told || override !== undefined || probed !== undefined, count, problem, result, busy, check, save, remove,
        value: key, edit: (next) => { setKey(next); setResult(undefined); }, forget: () => { setKey(''); setResult(undefined); },
      };
    }

    /** The key field with its buttons. `onDone` hears about a saved or removed key; `onCancel` adds a way out. */
    function KeyForm({ t, k, id, autoFocus, onDone, onCancel, allowRemove = k.configured }) {
      return h('form', {
        className: 'mgo-row',
        onSubmit: (event) => { event.preventDefault(); if (!k.busy) void k.save().then((ok) => { if (ok) onDone?.(); }); },
      },
      h('input', {
        id, className: 'mgo-input', type: 'password', autoComplete: 'new-password', spellCheck: false, autoFocus,
        value: k.value, readOnly: k.busy, placeholder: k.configured ? t.placeholderReplace : t.placeholder,
        onChange: (event) => k.edit(event.target.value),
      }),
      h('button', { type: 'submit', className: 'mgo-btn primary', disabled: k.busy || k.value.trim() === '' }, k.busy ? t.saving : t.save),
      h(KeyActions, { t, k, onDone, onCancel, allowRemove }));
    }

    function KeyActions({ t, k, onDone, onCancel, onReplace, allowRemove }) {
      const [confirming, setConfirming] = useState(false);
      if (!allowRemove && !onCancel && !onReplace) return null;
      return h('div', { className: onReplace ? 'mgo-row mgo-stored-actions' : 'mgo-form-actions' },
        onReplace && !confirming ? h('button', { type: 'button', className: 'mgo-btn mgo-replace', disabled: k.busy, onClick: onReplace }, t.replaceKey) : null,
        allowRemove && !confirming ? h('button', { type: 'button', className: 'mgo-btn danger mgo-remove', disabled: k.busy, onClick: () => setConfirming(true) }, t.remove) : null,
        allowRemove && confirming ? h('button', {
          type: 'button', className: 'mgo-btn danger', disabled: k.busy, autoFocus: true,
          onClick: () => void k.remove().then((ok) => { setConfirming(false); if (ok) onDone?.(); }),
        }, t.removeConfirm) : null,
        confirming || onCancel ? h('button', { type: 'button', className: 'mgo-btn', disabled: k.busy, onClick: () => (confirming ? setConfirming(false) : onCancel()) }, t.cancel) : null);
    }

    /**
     * A link into the ModelGo console. Where each place goes (the overview, the
     * API keys page, the bill) is the site's to say (lib/sites.js), read once
     * through the connection; until it is known, or when it cannot be read, the
     * link goes to the console's own page (CONSOLE_FALLBACK).
     */
    const ConsoleLink = ({ t, place, className, children }) => {
      const lang = t === ZH ? 'zh' : 'en';
      const href = consoleHref(useLinks()?.[lang]?.[place]) ?? consoleFallback(place, lang);
      return h('a', { className, href, target: '_blank', rel: 'noopener noreferrer', 'aria-disabled': href ? undefined : true },
        children, h('span', { 'aria-hidden': true }, ' ↗'), h('span', { className: 'mgo-vh' }, t.newTab));
    };

    /**
     * "Top up", at the console of the gateway in use, which only the Host can tell (lib/sites.js): without its
     * word there is no link, as another site's bill is another account's.
     */
    const TopupLink = ({ t, href, className }) => {
      const to = consoleHref(href, true);
      return to ? h('a', { className, href: to, target: '_blank', rel: 'noopener noreferrer' }, t.topup, h('span', { 'aria-hidden': true }, ' ↗'), h('span', { className: 'mgo-vh' }, t.newTab)) : null;
    };
    /** The same in a conversation: asked when it is drawn, again when the settings change and once a minute while looked at, so it follows the address. */
    function FailedTopup({ t, className, after }) {
      const [n, setN] = useState(0);
      const again = () => setN((was) => was + 1);
      useEffect(() => onChanged(again), []);
      useEffect(() => {
        const timer = setTimeout(() => { if (document.visibilityState !== 'hidden') again(); }, FUNDS_MS);
        return () => clearTimeout(timer);
      }, [n]);
      const href = useLoad(pageConnection && caller(pageConnection), 'links', n).value?.[t === ZH ? 'zh' : 'en']?.topupFailed;
      return consoleHref(href, true) ? [h(TopupLink, { key: 'topup', t, href, className }), after] : null;
    }

    /** The key field in Settings → Models. */
    function ModelGoCard(props) {
      const t = strings();
      const mine = props.provider === undefined || props.provider.provider === ROUTE;
      const connection = props.modelgo.connection?.();
      const call = connection && caller(connection);
      const [editing, setEditing] = useState(false);
      const [version, setVersion] = useState(0);
      const k = useKey({ remote: props.modelgo.remote, call, t, keyConfigured: props.keyConfigured, mine, onChange: () => {
        setVersion((n) => n + 1);
        setEditing(false);
        props.onKeyChange?.();
      } });
      const account = useLoad(mine && k.configured && call, 'account', version);
      if (!mine) return null;

      if (k.configured && !editing) {
        const message = k.result ?? (k.problem ? { kind: 'bad', text: t.storedBroken(k.problem) } : null);
        return h('div', { className: 'mgo-card' },
          h('div', { className: 'mgo-row mgo-stored' },
            h('div', { className: 'mgo-row mgo-stored-info' },
              h(KeyStat, { t, k, label: t.label, account: account.of === version ? account : undefined }),
              !message && k.count !== null ? h('span', { className: 'mgo-stored-count', role: 'status' },
                k.count === undefined ? t.checking : t.ready(k.count)) : null),
            h(KeyActions, { t, k, allowRemove: true, onReplace: () => { k.forget(); setEditing(true); } })),
          h(Message, { value: message }));
      }
      return h('div', { className: 'mgo-card' },
        h('div', { className: 'mgo-head' },
          h('label', { className: 'mgo-label', htmlFor: 'mgo-key-settings' }, t.label),
          h(ConsoleLink, { t, place: 'settingsKey', className: 'mgo-link' }, t.getKey)),
        h(KeyForm, { t, k, id: 'mgo-key-settings', autoFocus: editing, allowRemove: false,
          onCancel: editing ? () => { k.forget(); setEditing(false); } : undefined }),
        h(Message, { value: k.result }));
    }

    const Message = ({ value }) => (value ? h('div', { className: `mgo-msg ${value.kind}`, role: value.kind === 'bad' ? 'alert' : 'status' }, value.text) : null);

    // ------------------------------------------------------- the plugin's own calls

    /** Call one endpoint of lib/panel.js; a refusal is thrown with its code. */
    const caller = (connection) => async (name, payload = {}, signal) => {
      const result = await connection.rpc.call('/api', `modelgo.${name}`, payload, ...(signal ? [signal] : []));
      if (!result.ok) throw Object.assign(new Error(result.error?.message ?? ''), { code: String(result.error?.code ?? '').replace('modelgo/', '') });
      return result.value;
    };
    const noKey = (error) => error?.code === 'MISSING_CREDENTIAL';
    const describe = (t, error) => (noKey(error) ? t.needKey : error?.code === 'READ_ONLY' ? t.readOnly : explain(t, error?.message));

    /**
     * Read once on mount and again when `version` moves; answers that arrive late
     * are dropped. Without `call` there is nothing to ask.
     */
    /** @param keep - on a failed read, keep the value last read (with the error beside it) instead of dropping it. */
    // `at`: its place among all finished reads; `of`: the version the last finished read was for; `failed`: it failed, still said while the next one runs.
    let reads = 0;
    const stopper = () => (typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : undefined);
    function useLoad(call, name, version, payloadOf, keep = false) {
      const [state, setState] = useState({ busy: true });
      const turn = useRef(0);
      // Reads asked for, and the latest of them that has answered: one asked earlier that answers after it is older news.
      const order = useRef({ asked: 0, answered: 0 }).current;
      // Reading a session's log takes the Host work: it is told when nobody waits for the answer any more.
      const stop = useRef(undefined);
      const load = () => {
        const mine = turn.current += 1;
        const nth = order.asked += 1;
        stop.current?.abort();
        stop.current = /^insight/.test(name) ? stopper() : undefined;
        setState((was) => ({ ...was, busy: true, error: undefined }));
        // `payloadOf`, when given, says what this one read asks for (the price list's "read again").
        return call(name, payloadOf?.() ?? {}, stop.current?.signal).then(
          (value) => {
            if (mine !== turn.current) return;
            if (nth < order.answered) { setState((was) => ({ ...was, busy: false })); return; }
            order.answered = nth;
            setState({ busy: false, value, of: version, at: reads += 1 });
          },
          (error) => { if (mine === turn.current) setState((was) => ({ busy: false, error, failed: true, of: version, at: reads += 1, ...(keep && was.value !== undefined ? { value: was.value } : {}) })); },
        );
      };
      useEffect(() => { if (call) void load(); return () => { turn.current += 1; stop.current?.abort(); }; }, [version, Boolean(call)]);
      /** Reads again behind what is on screen; a failed read, or one `keep` objects to, changes nothing. */
      const refresh = (keep) => {
        const mine = turn.current;
        const nth = order.asked += 1;
        return call(name).then((value) => {
          if (mine !== turn.current || nth < order.answered || keep()) return;
          order.answered = nth;
          setState({ busy: false, value, of: version, at: reads += 1 });
        }, () => {});
      };
      return { ...state, load, refresh };
    }

    /** What stands in for a tab's content while there is none. */
    function Pending({ t, state }) {
      if (!state.error) return h('p', { className: 'mgo-empty', role: 'status' }, t.loading);
      if (noKey(state.error)) return h('p', { className: 'mgo-empty' }, t.needKey);
      return h('div', { className: 'mgo-notice bad' },
        h('span', { className: 'mgo-grow', role: 'alert' }, t.loadFailed(describe(t, state.error))),
        h('button', { type: 'button', className: 'mgo-btn', onClick: () => void state.load() }, t.retry));
    }

    const tokens = (n) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}K`);
    const familyName = (t, family) => (t === ZH ? family.names[0] : family.names.at(-1));

    // ------------------------------------------------------------------ prices
    // The arithmetic of lib/pricing.js (ratesFor, estimateCall), on the table the
    // Host sends: the page prices each call from the conversation's own record.
    // test/client.test.js checks both give the same figures.
    const zoneClock = new Map();
    /** Minutes past midnight and the weekday at `time` on the wall clock of `timeZone`. */
    const wallClock = (time, timeZone) => {
      if (!zoneClock.has(timeZone)) {
        try { zoneClock.set(timeZone, new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })); } catch { zoneClock.set(timeZone, null); }
      }
      const clock = zoneClock.get(timeZone);
      if (!clock) return undefined;
      const parts = clock.formatToParts(new Date(time));
      return {
        at: Number(parts.find((p) => p.type === 'hour')?.value) * 60 + Number(parts.find((p) => p.type === 'minute')?.value),
        day: parts.find((p) => p.type === 'weekday')?.value.slice(0, 3).toLowerCase(),
      };
    };
    // The Host resolves each window's days (lib/pricing.js PEAK_DAYS_DEFAULT when the rule names none).
    const inPeak = (time, { start, end, timeZone, days = WEEKDAYS.slice(0, 5) }) => {
      const clock = wallClock(time, timeZone);
      if (!clock) return false;
      const yesterday = WEEKDAYS[(WEEKDAYS.indexOf(clock.day) + 6) % 7];
      if (start < end) return clock.at >= start && clock.at < end && days.includes(clock.day);
      return (clock.at >= start && days.includes(clock.day)) || (clock.at < end && days.includes(yesterday));
    };
    /**
     * The price to estimate a call with now: the table's, else one for a model
     * this key is not served (`others`). A price read for a model the public
     * catalog keeps hidden is not used past its expiry (`hidden.expiresAt`).
     */
    function priceFor(table, model) {
      const known = table?.prices?.[model] ?? table?.others?.[model];
      if (!known) return undefined;
      const hidden = table.hidden;
      if (hidden?.ids?.includes(model) && !(Date.now() < hidden.expiresAt)) return undefined;
      return known;
    }
    function estimateCall(price, usage, time) {
      const input = usage?.inputTokens ?? 0;
      const cacheRead = usage?.cacheReadTokens ?? 0;
      const cacheWrite = usage?.cacheWriteTokens ?? 0;
      const output = usage?.outputTokens ?? 0;
      const prompt = input + cacheRead + cacheWrite;
      let rates = price;
      let tier;
      for (const band of price.tiers ?? []) if (prompt >= band.min && (band.max === undefined || prompt <= band.max)) { rates = band; tier = band; }
      const peak = Number.isFinite(time) ? (price.peaks ?? []).find((window) => inPeak(time, window)) : undefined;
      if (peak) rates = peak.rate === undefined ? peak : { input: rates.input * peak.rate, output: rates.output * peak.rate, cacheRead: rates.cacheRead * peak.rate, cacheWrite: rates.cacheWrite * peak.rate };
      const cost = (input * rates.input + cacheRead * rates.cacheRead + cacheWrite * rates.cacheWrite + output * rates.output) / 1_000_000;
      return { cost, rates, currency: price.currency, ...(tier && tier !== price.tiers[0] ? { tier } : {}), ...(peak ? { peak } : {}) };
    }
    const SYMBOLS = { USD: '$' };
    /** An amount, with enough digits that a small call is not shown as nothing. */
    const money = (n, currency) => {
      // Signed: a negative amount keeps its sign, never read as a small positive one.
      if (n < 0) return `-${money(-n, currency)}`;
      const sym = SYMBOLS[currency];
      const text = n === 0 ? '0' : n < 0.0001 ? '0.0001' : n < 1 ? n.toFixed(4) : n.toFixed(2);
      const amount = sym ? `${sym}${text}` : `${text} ${currency ?? ''}`.trim();
      return n > 0 && n < 0.0001 ? `<${amount}` : amount;
    };
    /**
     * The difference against official prices (official − ModelGo, signed), in words: "saved" only when it
     * is not negative, else "cost more", with the amount as a positive figure. The usage page, its session
     * rows, the session tab and its turns all say it through this, so the four never disagree.
     */
    const savingLine = (t, saved, currency) => (saved < 0 ? t.sessionTurnMore(money(-saved, currency)) : t.sessionTurnSaved(money(saved, currency)));
    /** A unit price as the catalog writes it, without trailing zeros. */
    const unit = (n, currency) => { const sym = SYMBOLS[currency]; const text = String(+n.toFixed(4)); return sym ? `${sym}${text}` : `${text} ${currency}`; };
    /**
     * A time zone in words: Shanghai time as Beijing time; a zone with one
     * offset all year as that offset (UTC+9); any other by its own name.
     */
    const zoneName = (t, timeZone) => {
      if (timeZone === 'Asia/Shanghai') return t.zoneBeijing;
      const offset = (month) => {
        try { return new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(new Date(Date.UTC(2026, month, 1))).find((p) => p.type === 'timeZoneName')?.value; } catch { return undefined; }
      };
      const jan = offset(0);
      return jan && jan === offset(6) ? t.zoneNamed(/^GMT([+-]0)?$/.test(jan) ? 'UTC' : jan.replace(/^GMT/, 'UTC')) : t.zoneNamed(timeZone);
    };
    const ruleLabel = (t, rule) => (t === ZH ? rule.label : rule.labelEn) || rule.label || '';
    const clockText = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    /**
     * A model's peak hours in one line, as the catalog's rules give them:
     * "工作日 09:00–12:00、14:00–18:00 高峰 ×2（北京时间）". Windows sharing days, zone
     * and multiplier are written together; a window with its own prices shows them.
     */
    const peakRule = (t, price) => {
      const groups = new Map();
      for (const w of price.peaks ?? []) {
        const how = w.rate !== undefined ? `×${+Number(w.rate).toFixed(2)}` : t.priceCell(unit(w.input, price.currency), unit(w.output, price.currency));
        const key = `${(w.days ?? []).join(',')}|${w.timeZone}|${how}`;
        if (!groups.has(key)) groups.set(key, { days: w.days ?? WEEKDAYS.slice(0, 5), timeZone: w.timeZone, how, ranges: [] });
        groups.get(key).ranges.push(`${clockText(w.start)}–${clockText(w.end)}`);
      }
      return [...groups.values()].map((g) => t.pricePeakRule(t.pricePeakDays(g.days), g.ranges.join(t.listSep), g.how, zoneName(t, g.timeZone))).join(t === ZH ? '；' : '; ') || undefined;
    };

    const glyph = (size, d) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d }));

    /** A vendor's mark on a white square; a model nobody here knows gets its initial there, in a colour of its own. */
    function Logo({ family, id = '', size, tile }) {
      const style = { width: size, height: size };
      if (LOGOS[family.key]) {
        // Every mark sits on a white square in its own colour (OpenAI's in black), in light and dark themes alike; a `tile` is the glass version of that square.
        return h('span', { className: `mgo-logo${family.key === 'mimo' ? ' wide' : ''}${tile ? ' tile' : ''}`, style, 'aria-hidden': true },
          h('img', { src: `data:image/svg+xml,${encodeURIComponent(LOGOS[family.key])}`, alt: '', draggable: false }));
      }
      const word = id.replace(/^.*\//, '').match(/[a-z]+/i)?.[0] ?? '';
      const hue = [...word].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 210);
      return h('span', { className: `mgo-logo${tile ? ' tile' : ''}`, style: { ...style, fontSize: Math.round(size * 0.5), color: `hsl(${hue} 55% 42%)` }, 'aria-hidden': true },
        word ? word[0].toUpperCase() : glyph(size * 0.62, 'M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z'));
    }

    // -------------------------------------------------------- models in the picker
    const draftOf = (from) => ({
      shown: new Set(from.models.filter((m) => m.shown).map((m) => m.id)),
      names: Object.fromEntries(from.models.filter((m) => m.name).map((m) => [m.id, m.name])),
      showNew: from.showNew,
      reset: false,
    });
    /** What a save says: only what was changed here since the last one, never the list as drawn (lib/panel.js saveModels). */
    const noChanges = () => ({ reset: false, changes: {}, names: {}, showNew: undefined });
    /** Notes in `changed` how `next` differs from `was`. */
    const noteChanges = (changed, was, next) => {
      for (const id of new Set([...was.shown, ...next.shown])) if (was.shown.has(id) !== next.shown.has(id)) changed.changes[id] = next.shown.has(id);
      for (const id of new Set([...Object.keys(was.names), ...Object.keys(next.names)])) if ((was.names[id] ?? '') !== (next.names[id] ?? '')) changed.names[id] = next.names[id] ?? '';
      if (was.showNew !== next.showNew) changed.showNew = next.showNew;
    };
    const saveOf = ({ reset, changes, names, showNew }) => ({
      ...(reset ? { reset } : {}), ...(Object.keys(changes).length ? { changes } : {}), ...(Object.keys(names).length ? { names } : {}), ...(showNew === undefined ? {} : { showNew }),
    });
    /** Whether a model is left out of the ordinary list: only the marketplace keeps it off, and it was not turned on here. */
    const isAside = (m, shown) => m.heldBack === true && !shown.has(m.id);

    /**
     * The stored choice and what is on screen, which every change stores at once.
     * Held by the page, so it outlives a tab. Writes go one at a time and each
     * carries every change made since the one before, so quick changes in a row all
     * arrive and the last one wins; a failed write puts back what is stored.
     */
    function useModels(t, call, version) {
      const state = useLoad(call, 'models', version);
      const [draft, setDraft] = useState(undefined);
      const [message, setMessage] = useState(undefined);
      const data = state.value;
      // `wanted` counts changes; `done` the ones stored or given up. Refs, because handlers can fire before a render.
      const ref = useRef({ wanted: 0, done: 0, intent: undefined, stored: undefined, changed: noChanges(), queue: Promise.resolve() }).current;
      const held = () => ref.wanted !== ref.done;
      // What the Host reads back replaces the screen only while nothing is on its way.
      useEffect(() => { if (data && !held()) { ref.stored = ref.intent = draftOf(data); setDraft(ref.intent); } }, [data]);

      const store = () => {
        ref.queue = ref.queue.then(async () => {
          if (!held()) return;
          const [mine, body, payload] = [ref.wanted, ref.intent, saveOf(ref.changed)];
          ref.changed = noChanges();
          // A button that changed nothing (all of them were on already).
          if (!Object.keys(payload).length) { ref.done = mine; return; }
          try {
            await call('saveModels', payload);
          } catch (error) {
            ref.done = ref.wanted;
            ref.changed = noChanges();
            ref.intent = ref.stored;
            setDraft(ref.stored);
            setMessage({ kind: 'bad', text: t.saveFailed(describe(t, error)) });
            return;
          }
          ref.stored = { ...body, reset: false };
          ref.done = mine;
          if (!held()) await state.load();
        });
        return ref.queue;
      };
      return {
        state, data, draft, message,
        // The site may list other models by now; a change on its way is never replaced.
        refresh: () => state.refresh(held),
        locked: !data?.writable,
        /** `change` is the fields to change, or makes them from the choice as it stands. `local` waits for `commit`. */
        edit: (change, local = false) => {
          const was = ref.intent;
          ref.intent = { ...was, reset: false, ...(typeof change === 'function' ? change(was) : change) };
          // "Restore defaults" drops what was changed before it; what is changed after it goes on top.
          if (ref.intent.reset) ref.changed = { ...noChanges(), reset: true }; else noteChanges(ref.changed, was, ref.intent);
          setDraft(ref.intent);
          setMessage(undefined);
          ref.wanted += 1;
          if (!local) void store();
        },
        commit: () => (held() ? store() : ref.queue),
      };
    }

    /** Every model of a series at once: on, off, or neither while only some are shown. */
    function GroupSwitch({ id, label, some, all, disabled, onChange }) {
      const box = useRef(null);
      useEffect(() => { if (box.current) box.current.indeterminate = some && !all; });
      return h('input', { ref: box, id, type: 'checkbox', className: 'mgo-switch', 'aria-label': label, checked: all, disabled, onChange: () => onChange(!all) });
    }

    /**
     * What the price list knows of one model, read from the Host's `pricing`
     * answer: the price, the official price and discount (lib/official.js
     * discountFor, at the usual price), the price right now when that is a peak
     * price, and why a model has none.
     */
    const priceFacts = (prices, id, fallback) => {
      const ok = prices && prices.enabled && !prices.problem;
      // A table that was read is the answer, even when it has no price for this model: the model list's price may be older.
      const price = ok ? prices.prices?.[id] : fallback;
      const off = ok ? prices.official?.models?.[id] : undefined;
      return {
        price,
        off,
        discount: off?.discount,
        peakNow: ok ? prices.peakNow?.[id] : undefined,
        unpriced: ok && !price ? (prices.unpriced?.find((u) => u.id === id)?.reason ?? 'unlisted') : undefined,
      };
    };

    /** A model's tier bands and peak windows, one line each, as the old price tab listed them. */
    const ruleLines = (t, price) => [
      ...(price.tiers ?? []).map((r) => `${t.costTier} ${ruleLabel(t, r)}${t.colon}${t.priceCell(unit(r.input, price.currency), unit(r.output, price.currency))}`),
      ...(price.peaks ?? []).map((r) => `${t.costPeak} ${ruleLabel(t, r)}${t.costPeakZone(zoneName(t, r.timeZone), r.days)}${t.colon}${t.priceCell(unit(r.input, price.currency), unit(r.output, price.currency))}`),
    ];

    // Keep the floating note inside the plugin panel, including when the sidebar is open.
    function placeTip({ currentTarget: anchor }) {
      anchor.removeAttribute('data-dismissed');
      const tip = anchor.querySelector('.mgo-hover-tip');
      const panel = anchor.closest('.mgo-page,.mgo-peak').getBoundingClientRect();
      const rect = anchor.getBoundingClientRect();
      const half = tip.offsetWidth / 2;
      const center = rect.left + rect.width / 2;
      const shift = Math.max(panel.left + half - center, Math.min(0, panel.right - half - center));
      tip.style.setProperty('--tip-shift', `${shift}px`);
      anchor.toggleAttribute('data-below', rect.top < tip.offsetHeight + 16 && rect.top < window.innerHeight / 2);
    }
    const tipEvents = {
      onMouseEnter: placeTip, onFocus: placeTip,
      onKeyDown: (event) => { if (event.key === 'Escape') event.currentTarget.setAttribute('data-dismissed', ''); },
    };

    function ModelDiscount({ t, facts: { price, off, discount }, short = false, showSource = false }) {
      if (!discount || !price || !off) return null;
      const comparison = off.perCall !== undefined ? unit(off.perCall, price.currency)
        : t.priceCell(unit(off.input, price.currency), unit(off.output, price.currency));
      const badge = t.modelDiscount(discount, off.from === 'catalog' || Boolean(price.original), short);
      const label = t.modelDiscountLabel(badge, discount);
      const source = showSource && (off.from === 'catalog' ? t.priceFromCatalog(off) : t.priceFromList(off));
      return h('span', {
        className: 'mgo-rate', tabIndex: 0, role: 'img', 'aria-label': [label, comparison, source].filter(Boolean).join(' · '),
        ...tipEvents,
      },
        h('span', { className: `mgo-disc compact ${discount.tier}`, 'aria-label': label }, badge),
        showSource ? h('span', { className: 'mgo-hover-tip mgo-rate-tip', role: 'tooltip' },
          h('strong', null, label),
          h('span', { className: 'mgo-was', title: source }, comparison),
          h('span', null, source))
          : h('span', { className: 'mgo-hover-tip mgo-rate-tip compact', role: 'tooltip' }, t.comparisonPrice(discount, comparison)));
    }

    function PeakChip({ t, facts: { price, peakNow } }) {
      if (!price || !peakNow) return null;
      const cur = price.currency;
      const title = t.priceInPeak(t.priceTitle(unit(peakNow.input, cur), unit(peakNow.output, cur), unit(peakNow.cacheRead ?? price.cacheRead, cur)));
      return h('span', { className: 'mgo-peak-chip', title }, peakNow.rate !== undefined ? t.peakChipRate(+Number(peakNow.rate).toFixed(2)) : t.peakChip);
    }

    /**
     * Keep the usual price in the column. Current peak rates are shown
     * below the row and comparison prices in the discount tooltip.
     */
    function PriceCell({ t, facts, showPeak = true }) {
      const { price, unpriced } = facts;
      if (!price) return unpriced ? h('span', { className: 'mgo-pcell' }, h('span', { className: 'mgo-tag plain mgo-nop', title: t.costReason[unpriced] ?? unpriced }, t.costNoPrice)) : h('span', { className: 'mgo-pcell' });
      const cur = price.currency;
      return h('span', { className: 'mgo-pcell', title: t.priceTitle(unit(price.input, cur), unit(price.output, cur), unit(price.cacheRead, cur)) },
        h('span', { className: 'mgo-now' },
          showPeak ? h(PeakChip, { t, facts }) : null,
          t.priceCell(unit(price.input, cur), unit(price.output, cur))));
    }

    // The DSH chat picker only serves text output. Older hosts report image support alone.
    function ModelIO({ t, model }) {
      const text = model.text !== false;
      const label = t.modelIO(text, model.image);
      const textMark = () => glyph(12, 'M3 3h10M8 3v10');
      return h('span', { className: 'mgo-vis', role: 'img', tabIndex: 0, 'aria-label': label, ...tipEvents },
        h('span', { className: 'mgo-vis-input' },
          text ? textMark() : null,
          model.image ? glyph(12, 'M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1ZM3 12l4-4 2 2 2-2 2.5 2.5M6 5.5a.5.5 0 1 1-1 0 .5.5 0 1 1 1 0') : null),
        glyph(11, 'M2.5 8h11M9 3.5 13.5 8 9 12.5'),
        textMark(),
        h('span', { className: 'mgo-hover-tip', role: 'tooltip' }, label));
    }

    function ModelRow({ t, m, family, models, prices, start, onStart, isNew, focused = false }) {
      const { draft, edit, locked } = models;
      const [renaming, setRenaming] = useState(undefined);
      const [open, setOpen] = useState(false);
      const back = useRef(null);
      const was = useRef(false);
      // Leaving the name field by keyboard puts the focus back where it came from.
      useEffect(() => { if (was.current === 'key' && renaming === undefined) back.current?.focus(); was.current = false; }, [renaming]);
      const shown = draft.shown.has(m.id);
      const label = draft.names[m.id] || m.defaultName;
      const toggle = (event) => { const on = event.target.checked; edit((d) => { const next = new Set(d.shown); if (on) next.add(m.id); else next.delete(m.id); return { shown: next }; }); };
      // Typing stays on screen; leaving the field stores the name.
      const rename = (value) => edit((d) => ({ names: { ...d.names, [m.id]: value } }), true);
      const switchId = `mgo-show-${m.id}`;
      const facts = priceFacts(prices, m.id, m.price);
      const { price, peakNow } = facts;
      const rule = price ? peakRule(t, price) : undefined;
      // Tier bands (and each peak window's own prices) unfold under the row.
      const rules = price?.tiers ? ruleLines(t, price) : [];
      const detailsId = `mgo-rules-${m.id}`;
      return h('li', { id: `mgo-model-${m.id}`, tabIndex: focused ? -1 : undefined, className: `mgo-item${shown ? '' : ' off'}${focused ? ' mgo-focus' : ''}` },
        h('div', { className: 'mgo-item-main' },
          renaming === undefined
            ? [
              h('label', { key: 'name', className: 'mgo-name', htmlFor: switchId, title: label }, h(Logo, { family, id: m.id, size: 24 }), h('span', null, label)),
              label === m.id ? null : h('span', { key: 'id', className: 'mgo-id', title: m.id }, m.id),
              isNew ? h('span', { key: 'new', className: 'mgo-tag mgo-tag-new', title: t.freshTagHint }, t.freshTag) : null,
              m.recommended ? h('span', { key: 'tag', className: 'mgo-tag', title: t.recommendedHint }, t.recommended) : null,
              rules.length ? h('button', { key: 'rules', type: 'button', className: 'mgo-tag plain mgo-tag-btn', 'aria-expanded': open, 'aria-controls': open ? detailsId : undefined, title: t.priceTieredHint, onClick: () => setOpen(!open) },
                t.priceTiered, glyph(10, open ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4')) : null,
              h('button', { key: 'rename', ref: back, type: 'button', className: 'mgo-rename', disabled: locked, title: t.rename, 'aria-label': `${t.rename}: ${m.id}`, onClick: () => setRenaming(draft.names[m.id] ?? '') },
                glyph(14, 'M10.5 3.5l2 2M2.5 13.5l3-.6 8-8a1.4 1.4 0 0 0-2-2l-8 8z')),
              start ? h('button', { key: 'start', type: 'button', className: 'mgo-btn mgo-go', 'aria-label': t.startWithLabel(m.id), onClick: () => onStart(m.id) }, t.startWith) : null,
            ]
            : [
              h(Logo, { key: 'logo', family, id: m.id, size: 24 }),
              h('input', {
                key: 'input', className: 'mgo-input mgo-text', autoFocus: true, maxLength: 80, readOnly: locked, 'aria-label': t.renameFor(m.id),
                placeholder: m.defaultName, value: draft.names[m.id] ?? '',
                onChange: (event) => rename(event.target.value),
                onBlur: () => { void models.commit(); setRenaming(undefined); },
                onKeyDown: (event) => {
                  // Enter that confirms an input-method candidate is not the end of the edit.
                  if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
                  // Otherwise the same key press would land on the button that gets the focus.
                  event.preventDefault();
                  if (event.key === 'Escape') { event.stopPropagation(); rename(renaming); }
                  void models.commit();
                  was.current = 'key';
                  setRenaming(undefined);
                },
              }),
              label === m.id ? null : h('span', { key: 'id', className: 'mgo-id' }, m.id),
            ]),
        h('span', { className: 'mgo-facts' },
          h(ModelIO, { t, model: m }),
          h(PriceCell, { t, facts }),
          h('span', { className: 'mgo-disc-cell' }, h(ModelDiscount, { t, facts })),
          h('span', { className: 'mgo-context', title: t.context(tokens(m.contextWindow)) }, tokens(m.contextWindow)),
          h('input', { id: switchId, type: 'checkbox', role: 'switch', className: 'mgo-switch', 'aria-label': t.modelSwitch(m.id), checked: shown, disabled: locked, onChange: toggle })),
        m.unlisted ? h('p', { className: 'mgo-item-sub mgo-unlisted' }, h('span', null, t.unlistedTag)) : null,
        rule ? h('p', { className: 'mgo-item-sub' },
          h('span', null, rule),
          // During a peak window, what a call costs right now, as the price tab said it.
          peakNow ? h('span', { className: 'mgo-peak-now', role: 'note' }, t.priceInPeak(t.priceCell(unit(peakNow.input, price.currency), unit(peakNow.output, price.currency)))) : null) : null,
        // The catalog's head price is the cheapest service tier: a call on another costs more.
        price?.lowestTier ? h('p', { className: 'mgo-item-sub mgo-low-tier', title: t.priceLowestTierHint }, h('span', { role: 'note' }, t.priceLowestTier)) : null,
        open && rules.length ? h('ul', { id: detailsId, className: 'mgo-item-rules' }, rules.map((line, i) => h('li', { key: i }, line))) : null);
    }

    /**
     * Where the prices come from and how they are used, in one quiet line above
     * the list: currency, how many models are priced, when it was read and from
     * where, a way to read it again, and the explanation folded away.
     */
    function PriceBar({ t, prices }) {
      const data = prices.value;
      if (!data) return prices.error ? h(Pending, { t, state: prices }) : null;
      if (!data.enabled) return h('p', { className: 'mgo-note' }, t.costOff);
      const again = h('button', { type: 'button', className: 'mgo-btn quiet', disabled: prices.busy, onClick: prices.reload }, prices.busy ? t.loading : t.costRefresh);
      // A read that failed after one that worked: the table last read stays in use, and the failure is said.
      const stale = prices.error ? h('p', { className: 'mgo-notice bad', role: 'alert' }, t.costRefreshFailed(describe(t, prices.error))) : null;
      if (data.problem) {
        const { code, status, source } = data.problem;
        const host = source?.kind === 'custom' && source.host ? source.host : undefined;
        return h('div', { className: 'mgo-notice bad' },
          h('span', { className: 'mgo-grow', role: 'alert', title: t.costFailDetail(code, status, source?.host) }, host ? t.costReadFailedCustom(host) : t.costReadFailed),
          h('button', { type: 'button', className: 'mgo-btn', disabled: prices.busy, onClick: prices.reload }, t.retry));
      }
      const priced = Object.keys(data.prices).length;
      const stamp = (time) => new Date(time).toLocaleString(t === ZH ? 'zh-CN' : 'en', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      const when = data.fetchedAt ? stamp(data.fetchedAt) : '—';
      // Unlisted models can have a different fetch time from the public catalog.
      const dates = [
        Number.isFinite(data.hidden?.at) && t.priceHiddenRead(stamp(data.hidden.at)),
        data.official?.updated && t.priceListUpdated(data.official.updated),
      ].filter(Boolean).join(' · ');
      const rows = (entries) => h('dl', null, entries.map(([label, body]) =>
        h('div', { key: label }, h('dt', null, label), h('dd', null, body))));
      return h('div', { className: 'mgo-pricebar' },
        stale,
        h('div', { className: 'mgo-row' },
          h('p', { className: 'mgo-grow mgo-note' },
            h(CatalogSource, { t, source: data.source, url: data.url }),
            ` · ${data.currency ?? 'USD'} · ${t.pricedOf(priced, priced + data.unpriced.length)} · ${t.priceRead(when)}`),
          again),
        data.keyed ? null : h('p', { className: 'mgo-note' }, data.listFailed ? t.costListFailed : t.costKeyless),
        h('details', { className: 'mgo-about' },
          h('summary', null, t.priceAbout),
          h('div', { className: 'mgo-price-help' },
            rows(t.priceGuide),
            h('details', { className: 'mgo-about' },
              h('summary', null, t.priceRulesTitle),
              rows(t.priceRules),
              dates && h('p', { className: 'mgo-note' }, dates),
              h('p', { className: 'mgo-note' }, t.costSaving)))));
    }

    /** One catalog model's price, read only: no switch, no name, no "New chat". */
    function CatalogRow({ t, id, prices }) {
      const facts = priceFacts(prices, id);
      const { price, peakNow } = facts;
      const rule = price ? peakRule(t, price) : undefined;
      return h('li', { className: 'mgo-item' },
        h('div', { className: 'mgo-item-main' }, h('span', { className: 'mgo-name', title: id }, h(Logo, { family: familyOf(id), id, size: 24 }), h('span', null, id))),
        h('span', { className: 'mgo-facts' },
          h('span', { className: 'mgo-vis' }),
          h(PriceCell, { t, facts }),
          h('span', { className: 'mgo-disc-cell' }, h(ModelDiscount, { t, facts })),
          h('span', { className: 'mgo-context' }),
          h('span', { 'aria-hidden': true })),
        rule ? h('p', { className: 'mgo-item-sub' }, h('span', null, rule),
          peakNow ? h('span', { className: 'mgo-peak-now', role: 'note' }, t.priceInPeak(t.priceCell(unit(peakNow.input, price.currency), unit(peakNow.output, price.currency)))) : null) : null);
    }

    function modelSearch(label, query, onChange) {
      return h('div', { className: 'mgo-find' }, glyph(16, 'M7 2.5a4.5 4.5 0 100 9 4.5 4.5 0 000-9zM10.3 10.3l3.2 3.2'),
        h('input', { className: 'mgo-input mgo-text', type: 'search', value: query, placeholder: label, 'aria-label': label, onChange: (event) => onChange(event.target.value) }));
    }

    /** The catalog's prices, by series, for when there are no models of the key's to list. */
    function CatalogPrices({ t, prices }) {
      const [query, setQuery] = useState('');
      if (!prices?.enabled || prices.problem || !prices.prices) return null;
      const ids = Object.keys(prices.prices).sort();
      if (!ids.length) return null;
      const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const found = ids.filter((id) => words.every((w) => `${id} ${familyOf(id).names.join(' ')}`.toLowerCase().includes(w)));
      const groups = [...FAMILIES, OTHER].map((family) => ({ family, ids: found.filter((id) => familyOf(id) === family) })).filter((g) => g.ids.length);
      return [
        h('div', { key: 'find', className: 'mgo-row' }, modelSearch(t.search, query, setQuery)),
        groups.length ? h('div', { key: 'groups', className: 'mgo-groups' }, groups.map(({ family, ids: mine }) => h('div', { key: family.key, className: 'mgo-group' },
          h('div', { className: 'mgo-group-head' }, h('span', { className: 'mgo-fold' }, h(Logo, { family, size: 32 }), h('b', null, familyName(t, family)), h('span', { className: 'mgo-count' }, String(mine.length)))),
          h('ul', null, mine.map((id) => h(CatalogRow, { key: id, t, id, prices }))))))
          : h('p', { key: 'none', className: 'mgo-empty', role: 'status' }, t.none),
      ];
    }

    const rankingsPage = (t, use) => `https://modelgo.ai/${t === ZH ? 'zh/' : ''}models/rankings/text/${use === 'code' ? 'code-generation' : 'chat'}`;

    /** One thing the Host worked out about a model (lib/recommend.js factsOf), in words. */
    const factLine = (t, { context, flat, step, peak }) => {
      // A band from 272,000 starts at 272K; one from 272,001 is above it.
      const count = (n) => (n % 1000 ? n.toLocaleString('en') : `${n / 1000}K`);
      if (context) return t.byUseContext(tokens(context));
      if (flat) return t.byUseFlat;
      if (step) return step % 1000 === 1 && step > 1 ? t.byUseOver(count(step - 1)) : t.byUseFrom(count(step));
      return peak ? t.byUsePeak(peak === true ? undefined : +Number(peak).toFixed(2)) : undefined;
    };

    // How a card rounds what the list records: money to two significant digits ($27, $6.1, $1.0, $0.25), a
    // difference to a whole percent, and never to 0 or 100; undefined when the two cannot be compared.
    const roughly = (usd) => (usd >= 99.5 ? String(Number(usd.toPrecision(2))) : usd.toPrecision(2));
    const lessBy = (cost, than) => (cost > 0 && than > cost ? Math.min(99, Math.max(1, Math.round(+((1 - cost / than) * 100).toFixed(6)))) : undefined);
    /** A card's text: the score, the cost and how much less than the top scorer's, all from the list's figures; then the price rules of the moment. */
    const whyLine = (t, use, position, figures, facts) => {
      const { score, cost, topScore, topCost } = figures ?? {};
      const top = position === 'best';
      const less = top ? undefined : lessBy(cost, topCost);
      const costs = [cost > 0 ? t.byUseCost(use, roughly(cost)) : undefined, less ? t.byUseLess(less) : undefined, top && use === 'code' && cost > 0 ? t.byUseHard : undefined];
      return t.byUseWhy([score > 0 ? t.byUseScore(use, top, score, topScore) : undefined, costs.filter(Boolean).join(t.byUseJoin), facts.map((fact) => factLine(t, fact)).filter(Boolean).join(t.byUseJoin)].filter(Boolean));
    };

    /**
     * Two or three models for each use, with why. The Host sends only those that
     * pass every check now (lib/recommend.js); with none there is no block.
     */
    function ByUse({ t, scenes, checked, models, prices, start }) {
      const [picked, setPicked] = useState(undefined);
      const [failed, setFailed] = useState(undefined);
      const listed = new Map(models.map((m) => [m.id, m]));
      if (!scenes.length) return null;
      const scene = scenes.find((s) => s.id === picked) ?? scenes[0];
      return h('section', { className: 'mgo-use', 'aria-labelledby': 'mgo-use-title' },
        h('div', { className: 'mgo-row' },
          h('h3', { id: 'mgo-use-title', className: 'mgo-title' }, t.byUse),
          h('div', { className: 'mgo-row', role: 'group', 'aria-labelledby': 'mgo-use-title' }, scenes.map((s) => h('button', {
            key: s.id, type: 'button', className: 'mgo-pill', 'aria-pressed': s === scene, onClick: () => { setPicked(s.id); setFailed(undefined); },
          }, t.byUseName[s.id])))),
        h('ul', { className: 'mgo-group', 'aria-label': t.byUseName[scene.id] }, scene.rows.map(({ id, position, figures }) => {
          const facts = priceFacts(prices, id, listed.get(id).price);
          const { score, cost } = figures ?? {};
          return h('li', { key: id, className: 'mgo-use-item' },
            h('div', { className: 'mgo-use-name' },
              h(Logo, { family: familyOf(id), id, size: 26 }),
              h('b', { title: id }, id),
              t.byUsePosition[position] ? h('span', { className: 'mgo-use-pos', 'data-position': position }, t.byUsePosition[position]) : null),
            h('div', { className: 'mgo-use-metrics' },
              h('div', null, t.byUseMetric(scene.id), h('strong', null, score > 0 ? score : '—')),
              h('div', null, t.byUseEstimate(scene.id), h('strong', null, cost > 0 ? `≈ $${roughly(cost)}` : '—'))),
            h('div', { className: 'mgo-use-footer' },
              h('div', { className: 'mgo-use-unit' }, t.byUseUnit, h(PeakChip, { t, facts })),
              h('div', { className: 'mgo-use-price' },
                h(PriceCell, { t, facts, showPeak: false }),
                h(ModelDiscount, { t, facts, short: true })),
              start ? h('button', { type: 'button', className: 'mgo-btn primary', 'aria-label': t.startWithLabel(id), onClick: () => setFailed(start(id) ? undefined : id) }, t.startWith) : null));
        })),
        failed ? h('p', { className: 'mgo-msg bad', role: 'alert' }, t.startFailed(failed)) : null,
        h('details', { className: 'mgo-about' },
          h('summary', null, t.byUseDetails),
          scene.rows.map(({ id, position, figures, facts = [] }) => h('div', { key: id, className: 'mgo-use-text' },
            h('b', null, id), h('p', null, whyLine(t, scene.id, position, figures, facts)))),
          h('div', { className: 'mgo-note mgo-use-basis' },
            t.byUseBasis[scene.id], ' ', t.byUseLevels,
            h(InfoTip, { label: t.byUseRules, id: 'mgo-use-rules' },
              h('span', null, t.byUseThresholds),
              scene.id === 'chat' || scene.id === 'bulk' ? h('span', null, t.byUseBlend) : null,
              h('span', null, t.byUseReasoning)),
            h('div', { className: 'mgo-use-links' },
              h('span', null, t.byUseChecked(checked)),
              h('a', { className: 'mgo-link', href: rankingsPage(t, scene.id), target: '_blank', rel: 'noreferrer' }, t.byUseRanking)))));
    }

    function MoreFilters({ t, filter, choose, anyUnlisted }) {
      const menu = useRef(null);
      useEffect(() => {
        const outside = (event) => {
          if (menu.current?.open && !menu.current.contains(event.target)) menu.current.open = false;
        };
        document.addEventListener('pointerdown', outside);
        return () => document.removeEventListener('pointerdown', outside);
      }, []);
      const close = () => {
        if (!menu.current?.open) return;
        menu.current.open = false;
        menu.current.querySelector('summary').focus();
      };
      const option = (value, label, hint) => h('button', {
        type: 'button', 'aria-pressed': filter === value,
        onClick: () => { choose(value); close(); },
      }, label, h('small', null, hint));
      const active = filter === 'hidden' ? t.filterHidden : filter === 'unlisted' ? t.filterUnlisted : null;
      return h('details', {
        className: 'mgo-more-filters', ref: menu,
        onKeyDown: (e) => { if (e.key === 'Escape' && e.currentTarget.open) { e.stopPropagation(); close(); } },
        onBlur: (e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; },
      },
        h('summary', { 'data-active': Boolean(active) }, active ?? t.moreFilters, glyph(13, 'M4 6l4 4 4-4')),
        h('div', { className: 'mgo-filter-options', role: 'group', 'aria-label': t.moreFilters },
          option('hidden', t.filterHidden, t.hiddenHint),
          anyUnlisted || filter === 'unlisted' ? option('unlisted', t.filterUnlisted, t.unlistedHint) : null));
    }

    function ModelsPanel({ t, models: given, prices, fresh: freshValue, call, onImages, focus }) {
      // One set for the block, the "recommended" mark, its filter and "Recommended only": the scenes of the
      // last price reading, `prices.byUse`. A reading that failed, refused or answered with a problem, or one
      // made from another model list than this, leaves it empty until one works: nothing is recommended on prices or a key that could not be checked.
      // A use this page has no name for (a newer list) and a model it does not list are left out.
      const byUse = prices?.byUse;
      const ids = new Set((given.data?.models ?? []).map((m) => m.id));
      // The tab order follows the labels. Keep the host's ranking within each scene.
      const byScene = new Map((byUse?.scenes ?? []).map((s) => [s.id, s.models]));
      const scenes = Object.keys(t.byUseName).map((id) => ({
        id, rows: (byScene.get(id) ?? []).filter((row) => ids.has(row.id)),
      })).filter((s) => s.rows.length);
      const inUse = new Set(scenes.flatMap((s) => s.rows.map((row) => row.id)));
      const models = given.data ? { ...given, data: { ...given.data, models: given.data.models.map((m) => ({ ...m, recommended: inUse.has(m.id) })) } } : given;
      const { state, data, draft, edit, locked, message } = models;
      const [query, setQuery] = useState('');
      const [filter, setFilter] = useState('all');
      const [noticeMessage, setNoticeMessage] = useState(undefined);
      // Biggest discount first: one list across the series.
      const [byDiscount, setByDiscount] = useState(false);
      const [failed, setFailed] = useState(undefined);
      // Which series are unfolded. While looking for something every match is, except those folded since.
      const [unfolded, setUnfolded] = useState(undefined);
      const [folded, setFolded] = useState({});
      const [hiddenAt, setHiddenAt] = useState(undefined);
      // Sent here by an offer in the banner: the list narrowed to that model, its row marked and brought into view.
      useEffect(() => {
        if (!focus?.id) return undefined;
        setQuery(focus.id); setFilter('all'); setByDiscount(false); setFolded({});
        const timer = setTimeout(() => {
          const row = document.getElementById(`mgo-model-${focus.id}`);
          row?.scrollIntoView?.({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
          row?.focus?.({ preventScroll: true });
        }, 60);
        return () => clearTimeout(timer);
      }, [focus?.n]);
      // Image models tagged new live on the Images tab; under "New" they are named here, since the list cannot show them.
      const freshImages = freshRecent(freshValue).filter((m) => m.image);
      const imagesLine = filter === 'fresh' && freshImages.length ? h('p', { key: 'fresh-images', className: 'mgo-notice mgo-fresh-images', role: 'status' },
        h('span', { className: 'mgo-grow' }, t.freshImagesLine(freshImages.length, freshImages.map((m) => m.id))),
        onImages ? h('button', { type: 'button', className: 'mgo-btn quiet mgo-fresh-go', onClick: onImages }, t.freshImage) : null) : null;
      if (!data || !draft || !data.models.length) {
        // Without a key, a model list, or any model in it, the public catalog's prices still show, read only.
        const why = !data || !draft ? h(Pending, { key: 'why', t, state }) : h('p', { key: 'why', className: 'mgo-empty' }, t.noModels);
        if (!data && !state.error) return [imagesLine, why];
        return [imagesLine, why, prices ? h(PriceBar, { key: 'prices', t, prices }) : null, h(CatalogPrices, { key: 'catalog', t, prices: prices?.value })];
      }

      const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      // Marked while the search still names it.
      const focusId = focus?.id && query === focus.id ? focus.id : undefined;
      const looking = words.length > 0 || filter !== 'all';
      const discountOf = (m) => priceFacts(prices?.value, m.id, m.price).discount;
      const newIds = freshIds(freshValue);
      const anyNew = data.models.some((m) => newIds.has(m.id)) || freshImages.length > 0;
      const anyDiscount = data.models.some(discountOf);
      const start = sessionStarter();
      const onStart = (id) => { setFailed(undefined); if (!start(id)) setFailed(id); };
      const passes = {
        all: () => true,
        recommended: (m) => m.recommended,
        fresh: (m) => newIds.has(m.id),
        vision: (m) => m.image,
        discount: (m) => Boolean(discountOf(m)),
        // A model turned on here stays in sight until the filter is picked again.
        hidden: (m) => hiddenAt?.has(m.id) || !draft.shown.has(m.id),
        unlisted: (m) => m.unlisted,
      }[filter];
      // Models off only because the marketplace does not show them have their own filter; every other view goes without them.
      const usual = data.models.filter((m) => !isAside(m, draft.shown));
      const anyUnlisted = data.models.some((m) => m.unlisted);
      const matches = (m) => words.every((w) => `${m.id} ${draft.names[m.id] || m.defaultName} ${familyOf(m.id).names.join(' ')}`.toLowerCase().includes(w));
      const found = (filter === 'unlisted' ? data.models : usual).filter((m) => passes(m) && matches(m));
      const elsewhere = filter === 'all' && (words.length || !usual.length) ? data.models.filter((m) => isAside(m, draft.shown) && matches(m)).length : 0;
      const groups = [...FAMILIES, OTHER].map((family) => {
        const mine = found.filter((m) => familyOf(m.id) === family);
        return { family, models: [...mine.filter((m) => m.recommended), ...mine.filter((m) => !m.recommended)] };
      }).filter((group) => group.models.length);
      const first = groups[0]?.family.key;
      const isOpen = (key) => (looking ? !folded[key] : (unfolded ?? { [first]: true })[key] === true);
      const fold = (key) => (looking ? setFolded({ ...folded, [key]: !folded[key] }) : setUnfolded({ ...(unfolded ?? { [first]: true }), [key]: !isOpen(key) }));
      const tick = (want, among = found) => edit((was) => {
        const shown = new Set(was.shown);
        for (const m of among) { if (want(m)) shown.add(m.id); else shown.delete(m.id); }
        return { shown };
      });
      const look = (set) => (value) => { set(value); setFolded({}); };
      const choose = (value) => {
        setHiddenAt(value === 'hidden' ? new Set(usual.filter((m) => !draft.shown.has(m.id)).map((m) => m.id)) : undefined);
        look(setFilter)(value);
      };
      const pill = (value, label) => h('button', { type: 'button', className: 'mgo-pill', 'aria-pressed': filter === value, onClick: () => choose(value) }, label);
      const bulk = (label, onClick, more = {}) => h('button', { type: 'button', className: 'mgo-btn quiet', disabled: locked || !found.length, onClick, ...more }, label);

      const group = ({ family, models: mine }) => {
        const on = mine.filter((m) => draft.shown.has(m.id)).length;
        const name = familyName(t, family);
        const open = isOpen(family.key);
        const [list, all] = [`mgo-list-${family.key}`, `mgo-all-${family.key}`];
        return h('div', { key: family.key, className: 'mgo-group' },
          h('div', { className: 'mgo-group-head' },
            h('button', { type: 'button', className: 'mgo-fold', 'aria-expanded': open, 'aria-controls': open ? list : undefined, onClick: () => fold(family.key) },
              h(Logo, { family, size: 32 }), h('b', null, name), h('span', { className: 'mgo-count' }, t.modelsCount(on, mine.length))),
            open ? h('label', { className: 'mgo-group-all', htmlFor: all }, t.groupAll) : null,
            h(GroupSwitch, { id: all, label: t.groupSwitch(name), some: on > 0, all: on === mine.length, disabled: locked, onChange: (next) => tick(() => next, mine) }),
            // The whole heading folds; this is the same action for a pointer aiming at the arrow.
            h('span', { className: `mgo-chevron${open ? ' open' : ''}`, 'aria-hidden': true, onClick: () => fold(family.key) }, glyph(16, 'M4 6l4 4 4-4'))),
          open ? h('ul', { id: list }, mine.map((m) => h(ModelRow, { key: m.id, t, m, family, models, prices: prices?.value, start, onStart, isNew: newIds.has(m.id), focused: focusId === m.id }))) : null);
      };
      // Sorted by discount the series give way to one list, the biggest saving on top.
      const sorted = byDiscount ? found.map((m) => ({ m, d: discountOf(m) })).sort((a, b) => (a.d?.tenths ?? 11) - (b.d?.tenths ?? 11) || a.m.id.localeCompare(b.m.id)).map(({ m }) => m) : [];
      const flat = byDiscount && found.length ? h('div', { key: 'groups', className: 'mgo-groups' }, h('div', { className: 'mgo-group' },
        h('ul', { 'aria-label': t.sortDiscount }, sorted.map((m) => h(ModelRow, { key: m.id, t, m, family: familyOf(m.id), models, prices: prices?.value, start, onStart, isNew: newIds.has(m.id), focused: focusId === m.id }))))) : null;
      const choice = (value, title, hint) => h('label', { className: 'mgo-pick' },
        h('span', { className: 'mgo-grow' }, title, h('small', null, hint)),
        h('input', { type: 'radio', name: 'mgo-new-models', checked: draft.showNew === value, disabled: locked, onChange: () => edit({ showNew: value }) }));

      return [
        data.writable ? null : h('p', { key: 'locked', className: 'mgo-notice warn' }, t.readOnly),
        data.pinned ? h('p', { key: 'pinned', className: 'mgo-notice' }, t.pinned(data.pinned)) : null,
        prices ? h(PriceBar, { key: 'prices', t, prices }) : null,
        h(ByUse, { key: 'use', t, scenes, checked: byUse?.checked, models: data.models, prices: prices?.value, start }),
        h('div', { key: 'find', className: 'mgo-row mgo-model-tools' },
          modelSearch(t.search, query, look(setQuery)),
          h('div', { className: 'mgo-row mgo-model-filters', role: 'group', 'aria-label': t.filters },
            pill('all', t.filterAll),
            data.models.some((m) => m.recommended) || filter === 'recommended' ? pill('recommended', t.recommended) : null,
            anyDiscount ? pill('discount', t.filterDiscount) : null,
            anyNew || filter === 'fresh' ? pill('fresh', t.filterFresh) : null,
            pill('vision', t.vision),
            h(MoreFilters, { t, filter, choose, anyUnlisted })),
          anyDiscount ? h('button', { type: 'button', className: 'mgo-pill mgo-sort', 'aria-label': t.sortDiscount, 'aria-pressed': byDiscount, title: t.sortDiscountHint, onClick: () => setByDiscount(!byDiscount) },
            glyph(14, 'M5 3v10M2.5 10.5 5 13l2.5-2.5M9 4h5M9 7.5h3.5M9 11h2'), h('span', null, t.sortDiscount)) : null),
        h('div', { key: 'bulk', className: 'mgo-row' },
          h('div', { className: 'mgo-setting-label mgo-grow' },
            h('span', { className: 'mgo-count', role: 'status' }, t.modelsCount(draft.shown.size, usual.length)),
            h(InfoTip, { label: t.modelsHintLabel, id: 'mgo-visibility-hint' }, t.modelsHint)),
          bulk(t.tickAll, () => tick(() => true)),
          bulk(t.tickNone, () => tick(() => false)),
          data.models.some((m) => m.recommended) ? bulk(t.tickRecommended, () => tick((m) => m.recommended), { disabled: locked || !found.some((m) => m.recommended), title: t.recommendedHint }) : null,
          data.untouched ? null : bulk(t.reset, () => edit({ shown: new Set(data.models.filter((m) => m.byDefault !== false).map((m) => m.id)), names: {}, showNew: true, reset: !data.untouched }), { disabled: locked })),
        message ? h('p', { key: 'failed', className: 'mgo-notice bad mgo-save-failed', role: 'alert' }, message.text) : null,
        draft.shown.size || !usual.length ? null : h('p', { key: 'none-shown', className: 'mgo-notice warn', role: 'status' }, t.allHidden),
        imagesLine,
        filter === 'unlisted' ? h('p', { key: 'unlisted-note', className: 'mgo-note' }, t.unlistedNote) : null,
        failed ? h('p', { key: 'start-failed', className: 'mgo-msg bad', role: 'alert' }, t.startFailed(failed)) : null,
        flat ?? (groups.length ? h('div', { key: 'groups', className: 'mgo-groups' }, groups.map(group)) : imagesLine ? null : h('p', { key: 'none', className: 'mgo-empty', role: 'status' }, t.none)),
        elsewhere ? h('p', { key: 'unlisted-found', className: 'mgo-row mgo-note', role: 'status' }, h('span', null, t.unlistedFound(elsewhere)),
          h('button', { type: 'button', className: 'mgo-btn quiet', onClick: () => choose('unlisted') }, t.unlistedLook)) : null,
        // With a list in the config file, what the site adds never arrives here by itself.
        data.pinned ? null : h('fieldset', { key: 'new', className: 'mgo-choices' },
          h('legend', null, t.newModels), h('div', { className: 'mgo-cards' }, choice(true, t.newShow, t.newShowHint), choice(false, t.newHide, t.newHideHint))),
        // The new-model notice's switch (`newModelNotice.enabled`), on a Host that has the notice.
        freshValue?.available ? h('div', { key: 'fresh-setting', className: 'mgo-row mgo-fresh-setting' },
          h('div', { className: 'mgo-grow' }, h('h3', { id: 'mgo-fresh-setting', className: 'mgo-title' }, t.freshSetting), h('p', { id: 'mgo-fresh-hint', className: 'mgo-note' }, t.freshSettingHint)),
          h('input', {
            type: 'checkbox', role: 'switch', className: 'mgo-switch', 'aria-label': t.freshSetting, 'aria-describedby': 'mgo-fresh-hint', checked: freshValue.notice === true, disabled: freshValue.writable === false || !call,
            onChange: (event) => {
              const enabled = event.target.checked;
              setNoticeMessage(undefined);
              fresh.value = { ...freshValue, notice: enabled };
              freshChanged();
              call('saveNewNotice', { enabled }).then(() => loadFresh(true), (error) => { setNoticeMessage(t.saveFailed(describe(t, error))); void loadFresh(true); });
            },
          })) : null,
        noticeMessage ? h('p', { key: 'fresh-failed', className: 'mgo-notice bad', role: 'alert' }, noticeMessage) : null,
        h(PeakSetting, { key: 'peak-setting', t, call, enabled: data.peakHint, locked, pricing: prices?.value?.enabled !== false }),
      ];
    }

    // ------------------------------------------------------------------- costs
    // The public models-and-prices page on the website, per page language.
    const PRICES_PAGE = { zh: 'https://modelgo.ai/zh/models', en: 'https://modelgo.ai/models' };

    /**
     * Where the prices come from, in words: the website's catalog links to its
     * price page; any other catalog is named by its host, the full address in the hint.
     */
    function CatalogSource({ t, source, url }) {
      if (source?.kind === 'official') {
        return h('a', { className: 'mgo-link', href: t === ZH ? PRICES_PAGE.zh : PRICES_PAGE.en, target: '_blank', rel: 'noreferrer', title: t.costSourceOpen }, t.costSourceOfficial);
      }
      const host = source?.host;
      return h('span', { title: url }, host ? `${t.costSourceCustom} · ${host}` : t.costSourceCustom);
    }

    // ------------------------------------------------------------------ image tool

    /** The switch and the chosen model, shared by the top of the page and the image tab. */
    function useImage(t, call, version) {
      const state = useLoad(call, 'image', version);
      const [picked, setPicked] = useState(undefined);
      const [wanted, setWanted] = useState(undefined);
      const [message, setMessage] = useState(undefined);
      const queue = useRef(Promise.resolve());
      const turn = useRef(0);
      const data = state.value;
      const model = picked ?? (data?.model || data?.defaultModel || data?.models[0] || '');
      const enabled = wanted ?? data?.enabled === true;
      const problem = data?.problem;
      const gone = Boolean(data?.model) && !problem && !data.models.includes(data.model) && model === data.model;

      // Both stored as soon as they change, quietly. One write at a time, and only the newest:
      // arrow keys can move through several models quickly. A failed write puts back what is stored.
      const now = useRef({});
      now.current = { enabled, model };
      const store = (change) => {
        const next = { ...now.current, ...change };
        now.current = next;
        const mine = turn.current += 1;
        setMessage(undefined);
        queue.current = queue.current.then(async () => {
          if (mine !== turn.current) return;
          let failed;
          try {
            await call('saveImage', next);
          } catch (error) {
            failed = { kind: 'bad', text: t.saveFailed(describe(t, error)) };
          }
          if (mine !== turn.current) return;
          if (!failed) await state.load();
          if (mine !== turn.current) return;
          setPicked(undefined);
          setWanted(undefined);
          setMessage(failed);
        });
      };
      return {
        state, data, model, enabled, problem, gone, message, saving: wanted !== undefined || picked !== undefined,
        blocked: !enabled && Boolean(problem || !model || gone),
        toggle: (on) => { setWanted(on); store({ enabled: on }); },
        pick: (next) => { setPicked(next); store({ model: next }); },
      };
    }

    const ImageSwitch = ({ t, image, feeId, onToggle }) => h('input', {
      type: 'checkbox', role: 'switch', className: 'mgo-switch', 'aria-label': t.imageSwitch, 'aria-describedby': feeId,
      checked: image.enabled, disabled: image.blocked, onChange: (event) => { image.toggle(event.target.checked); onToggle?.(event.target.checked); },
    });

    // Prompt suggestions never restrict the catalog or change the saved model.
    const artRecommendations = ['gemini-nano-banana-3', 'flux-3-1-image', 'gpt-image-2.6-flare', 'doubao-seedream-5.0-flash'];
    const artVendors = { gpt: 'OpenAI', gemini: 'Google', doubao: 'ByteDance', minimax: 'MiniMax' };
    const artVendor = (id) => artVendors[familyOf(id).key] ?? (/^flux-/i.test(id) ? 'Black Forest Labs' : '');
    // Small illustrations, kept local so the page makes no third-party asset requests.
    function SceneMark({ index }) {
      const path = (d, fill) => h('path', { d, fill });
      return h('svg', { viewBox: '0 0 80 80', width: 80, height: 80, 'aria-hidden': true },
        index === 0 ? h('g', { transform: 'rotate(-25 42 43)' },
          h('circle', { cx: 43, cy: 43, r: 22, fill: '#b69bff' }),
          path('M21 43q20 11 44-3A22 22 0 0 1 21 43', '#8c6bef'),
          h('ellipse', { cx: 43, cy: 43, rx: 35, ry: 8, fill: 'none', stroke: '#7957dc', strokeWidth: 3 }),
          path('M22 38a22 22 0 0 1 42 0Q44 46 22 38', '#b69bff'),
          path('M19 10q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8M68 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z', '#7957dc'))
        : index === 1 ? h('g', null,
          h('circle', { cx: 52, cy: 26, r: 11, fill: '#ffbc6b' }),
          path('M0 66 32 25 60 65Z', '#77c6bc'), path('M23 37 32 25 43 41 32 36 29 39Z', '#ecfffb'),
          path('M6 68 33 52 44 55 66 34 91 68Z', '#38a398'), path('M20 68Q43 60 52 61T82 46V68Z', '#297c79'))
        : index === 2 ? h('g', { transform: 'rotate(12 44 40)' },
          path('M13 24 52 6 74 54 35 72Z', '#ffc489'), path('M23 14H66V66H23Z', '#f17e53'),
          path('M30 22H59V32H56L54 26H48V48L53 50V52H36V50L41 48V26H35L33 32H30Z M31 57H58V59H31Z', '#fff5df'))
        : h('g', null, path('M52 6 19 46H40L32 74 68 31H46Z', '#488cff'),
          path('M52 6 19 46H40L53 31H46Z', '#8abaff'), path('M12 23H30L27 26H9ZM9 33H22L19 36H6ZM56 54H74L71 57H53Z', '#72a2fc')));
    }

    function ImageHistory({ t, call, dir }) {
      const [offset, setOffset] = useState(0);
      const [preview, setPreview] = useState('');
      const [failed, setFailed] = useState(false);
      const dialog = useRef(null);
      const state = useLoad(call, 'imageHistory', offset, () => ({ offset }));
      const files = state.value?.files ?? [];
      const open = async () => {
        try {
          const result = await hostNav.files.open({ path: dir });
          setFailed(!result?.ok || !result.value?.opened);
        } catch { setFailed(true); }
      };
      useEffect(() => { if (preview) dialog.current?.showModal(); }, [preview]);
      return h('div', { className: 'mgo-history' },
        h('div', { className: 'mgo-row' },
          h('span', { className: 'mgo-note mgo-grow' }, t.imageDir(dir)),
          hostNav.files && files.length ? h('button', { type: 'button', className: 'mgo-btn', onClick: open }, t.folder) : null,
          h('button', { type: 'button', className: 'mgo-btn', disabled: state.busy, onClick: () => offset ? setOffset(0) : state.load() }, t.reloadImages)),
        failed ? h('p', { role: 'alert', className: 'mgo-note' }, t.folderFail) : null,
        !state.value ? h(Pending, { t, state }) : files.length ? h('div', { className: 'mgo-thumbs' }, files.map((file) =>
          h('button', { key: file, type: 'button', title: file, onClick: () => setPreview(file) },
            h('img', { loading: 'lazy', src: imageURL(file), alt: file }),
            h('span', null, file.replace(/^modelgo-(....)(..)(..)-(..)(..).*$/, '$1-$2-$3  $4:$5'))))) : h('p', { className: 'mgo-empty' }, t.noHistory),
        offset || state.value?.total > 12 ? h('div', { className: 'mgo-row' },
          h('button', { type: 'button', className: 'mgo-btn', disabled: !offset || state.busy, onClick: () => setOffset(offset - 12) }, t.earlierPage),
          h('span', { className: 'mgo-note' }, `${offset / 12 + 1} / ${Math.max(1, Math.ceil((state.value?.total ?? 0) / 12))}`),
          h('button', { type: 'button', className: 'mgo-btn', disabled: offset + 12 >= state.value?.total || state.busy, onClick: () => setOffset(offset + 12) }, t.laterPage)) : null,
        preview ? h('dialog', { ref: dialog, 'aria-label': t.openImage, onClose: () => setPreview(''), onClick: (e) => { if (e.target === dialog.current) dialog.current.close(); } },
          h('img', { src: imageURL(preview), alt: preview }),
          h('div', { className: 'mgo-row' }, h('span', { className: 'mgo-note mgo-grow' }, preview),
            h('a', { className: 'mgo-link', href: imageURL(preview), download: preview }, t.download),
            h('button', { type: 'button', className: 'mgo-btn', onClick: () => dialog.current.close() }, t.closeImage))) : null);
    }

    function ImagePanel({ t, image, prices, fresh: freshValue, call, active }) {
      const { data, state, model, problem, gone } = image;
      const [history, setHistory] = useState(false);
      const [copied, setCopied] = useState(false);
      const [failed, setFailed] = useState(false);
      const newIds = freshIds(freshValue);
      const models = data?.models ?? [];
      const [query, setQuery] = useState('');
      const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const results = words.length ? models.filter((id) => {
        const text = [id, artVendor(id), ...familyOf(id).names].join(' ').toLowerCase();
        return words.every((word) => text.includes(word));
      }) : models;
      const missing = !words.length && data?.model && !models.includes(data.model);
      const [example, setExample] = useState(0);
      const prompt = t.artPrompts[example];
      const canStart = image.enabled && !image.saving && !problem && models.includes(model);
      useEffect(() => {
        setCopied(false);
        setFailed(false);
      }, [prompt]);
      useEffect(() => {
        if (!copied) return undefined;
        const timer = setTimeout(() => setCopied(false), 2200);
        return () => clearTimeout(timer);
      }, [copied]);
      const start = () => {
        try { hostNav.workspace.startSession(undefined, { prompt, whenDraftExists: 'append' }); }
        catch { setFailed(true); }
      };
      const option = (id, missing = false) => {
        const facts = priceFacts(prices, id);
        const price = prices?.shown?.[id];
        const family = familyOf(id);
        const recommended = !missing && id === artRecommendations[example];
        const rate = price?.perCall !== undefined ? unit(price.perCall, price.currency)
          : price && Number.isFinite(price.input) && price.output > 0 ? t.priceCell(unit(price.input, price.currency), unit(price.output, price.currency)) : null;
        // The badge has a note of its own to open, so it is beside the label: pressing it must not choose the model.
        return h('div', { key: id, className: 'mgo-pick' }, h('label', null,
          h('span', { className: 'mgo-art-id' }, h(Logo, { family, id, size: 24 }),
            h('span', null, missing ? t.imageGone(id) : id),
            recommended ? h('span', { className: 'mgo-tag mgo-art-rec' }, t.recommended)
              : newIds.has(id) ? h('span', { className: 'mgo-tag mgo-tag-new', title: t.freshTagHint }, t.freshTag) : null),
          h('span', { className: 'mgo-art-vendor' }, artVendor(id)),
          h('span', { className: 'mgo-art-price' }, rate ? h('span', { className: 'mgo-pick-price' }, rate, price.from ? h('span', null, t.artFrom) : null,
            price.perCall === undefined ? h('span', { title: price.imageOutput ? t.artUnit : t.imagePerM }, ' / 1M') : h('span', null, t.imagePerImage)) : '—'),
          h('input', { type: 'radio', name: 'mgo-image-model', value: id, checked: model === id, disabled: missing, onChange: () => image.pick(id) })),
          h('span', { className: 'mgo-art-discount' }, price && rate ? h(ModelDiscount, { t, facts: { ...facts, price }, showSource: true }) : null));
      };
      return [
        h('div', { key: 'head', className: 'mgo-row mgo-art-head' },
          h('h3', { className: 'mgo-title' }, t.imageTitle),
          data ? h(ImageSwitch, { t, image, feeId: 'mgo-image-fee' }) : null,
          model ? h('span', { className: 'mgo-note' }, t.artDefault, h('b', null, model)) : null,
          data ? h('button', { type: 'button', className: 'mgo-btn', onClick: () => setHistory(!history) },
            glyph(15, history ? 'M14 8H2m5-5L2 8l5 5' : 'M2 7a6 6 0 1 1 1 4M2 3v4h4M8 5v3l2 1'), history ? t.backImages : t.artHistory) : null),
        h('p', { key: 'fee', id: 'mgo-image-fee', className: 'mgo-note' }, t.imageFee),
        image.message ? h('div', { key: 'message', className: `mgo-notice ${image.message.kind}`, role: 'alert' }, image.message.text) : null,
        gone ? h('p', { key: 'gone', className: 'mgo-notice bad' }, t.imageGoneHint) : null,
        history && data ? (active ? h(ImageHistory, { key: 'history', t, call, dir: data.dir }) : null) :
          !data ? h(Pending, { key: 'wait', t, state })
          : problem ? h(Pending, { key: 'problem', t, state: { error: problem, load: state.load } })
          : !models.length && !data.model ? h('p', { key: 'none', className: 'mgo-empty' }, t.imageNone)
          : h('div', { key: 'content', className: 'mgo-art' },
            models.length ? h('p', { className: 'mgo-note mgo-art-hint' }, t.artHint) : null,
            models.length ? h('div', { className: 'mgo-art-scenes', role: 'group', 'aria-label': t.artExample },
              t.artScenes.map((label, i) => h('button', { key: i, type: 'button', 'aria-pressed': example === i,
                onClick: () => setExample(i), 'data-scene': i },
                h(SceneMark, { index: i }), h('strong', null, label)))) : null,
            models.length ? h('div', { className: 'mgo-art-prompt' },
              h('div', { className: 'mgo-grow' }, h('span', { className: 'mgo-note' }, t.artExample), h('p', { 'aria-live': 'polite' }, prompt)),
              h('button', { type: 'button', className: 'mgo-btn', 'aria-label': t.artCopy, title: copied ? t.copied : t.artCopy, onClick: async () => {
                const ok = await copyText(prompt); setCopied(ok); setFailed(!ok);
              } }, glyph(16, copied ? 'M2 8l4 4 8-8' : 'M5 5h9v9H5ZM2 10V2h8')),
              hostNav.workspace ? h('button', { type: 'button', className: 'mgo-btn primary', disabled: !canStart, title: image.enabled ? t.artDraft : t.artEnable, onClick: start }, t.startWith) : null,
              failed ? h('p', { role: 'alert' }, t.artFail) : null) : null,
            h('div', { className: 'mgo-row mgo-art-tools' },
              h('h3', { className: 'mgo-title' }, t.imageModel, h('span', { className: 'mgo-note', 'aria-live': 'polite' },
                words.length ? `  ${results.length} / ${models.length}` : `  ${models.length}`)),
              models.length ? modelSearch(t.artSearch, query, setQuery) : null),
            results.length || missing ? h('div', { className: 'mgo-art-list', role: 'radiogroup', 'aria-label': t.imageModel },
              h('div', { className: 'mgo-art-columns' },
                h('span', null, t.usageColModel),
                h('span', { className: 'mgo-art-vendor' }, t.artVendor),
                h('span', { className: 'mgo-art-price' },
                  h('span', { className: 'mgo-art-price-label' }, t.artPrice), h('span', { className: 'mgo-art-help-label' }, t.artPricing),
                  h(InfoTip, { label: t.artPricing, id: 'mgo-art-unit' }, t.artUnit)),
                h('span', { className: 'mgo-art-discount' }, t.artDiscount)),
              missing ? option(data.model, true) : null, results.map((id) => option(id)))
              : h('p', { className: 'mgo-empty', role: 'status' }, t.none)),
        data?.unread ? h('p', { key: 'unread', className: 'mgo-note' }, t.imageUnread(data.unread)) : null,
      ];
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

    /**
     * The foot of the usage page: the self-check and the plugin's own updates, folded until asked for. It has the
     * page's word on whether it is open, so that a broken key can open it from the top.
     */
    function CheckSection({ t, open, onToggle, children }) {
      return h('section', { className: 'mgo-check-section' },
        h('button', { type: 'button', id: 'mgo-check-toggle', className: 'mgo-check-toggle', 'aria-expanded': open, 'aria-controls': 'mgo-check-body', onClick: () => onToggle(!open) },
          glyph(17, 'M1 8h3l2-6 4 12 2-6h3'),
          h('span', { className: 'mgo-grow' }, h('strong', null, t.checkSection), h('small', null, t.checkSectionSub)),
          glyph(12, open ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5')),
        h('div', { id: 'mgo-check-body', className: 'mgo-check-body', hidden: !open }, children));
    }

    /** `active` is its section being open: the first look checks by itself, since that is what it was opened for. */
    function CheckPanel({ t, call, version, active, onDone }) {
      const [state, setState] = useState({});
      const [copied, setCopied] = useState(undefined);
      const turn = useRef(0);
      // A result read with another key no longer describes this setup.
      useEffect(() => { setState({}); setCopied(undefined); return () => { turn.current += 1; }; }, [version]);
      const run = () => {
        if (state.busy) return;
        const mine = turn.current += 1;
        setCopied(undefined);
        setState({ busy: true });
        call('diagnose').then(
          (value) => { if (mine === turn.current) { setState({ value }); onDone(); } },
          (error) => { if (mine === turn.current) setState({ error }); },
        );
      };
      const looked = useRef(undefined);
      useEffect(() => {
        if (!active || looked.current === version) return;
        looked.current = version;
        run();
      }, [active, version]);
      const words = t === ZH ? CHECKS.zh : CHECKS.en;
      const checks = state.value?.checks ?? [];
      const bad = checks.filter((c) => c.status === 'fail' || c.status === 'warn');
      const [tone, badge, title] = state.busy ? ['', '…', t.checkRunning]
        : !state.value ? ['', '?', t.checkTitle]
          : bad.length ? ['bad', '!', t.checkProblems(bad.length)] : ['ok', '✓', t.checkClean];
      return [
        h('div', { key: 'sum', className: `mgo-sum ${tone}` },
          h('span', { className: 'mgo-badge', 'aria-hidden': true }, badge),
          h('div', { className: 'mgo-grow' }, h('h3', { className: 'mgo-title', role: 'status' }, title), h('p', { className: 'mgo-note' }, t.checkIntro)),
          state.value ? h('button', { type: 'button', className: 'mgo-btn', onClick: () => void copyText(state.value.text).then(setCopied) }, copied ? t.copied : t.copy) : null,
          h('button', { type: 'button', className: 'mgo-btn primary', 'aria-disabled': state.busy === true, onClick: run }, state.busy ? t.checkRunning : state.value ? t.checkAgain : t.checkRun)),
        state.error ? h('p', { key: 'error', className: 'mgo-notice bad', role: 'alert' }, describe(t, state.error)) : null,
        copied === false ? h('p', { key: 'refused', className: 'mgo-notice bad', role: 'alert' }, t.copyFailed) : null,
        state.value ? [
          // What needs doing comes first.
          h('ul', { key: 'list', className: 'mgo-checks' }, [...bad, ...checks.filter((c) => !bad.includes(c))].map((check) => {
            const [name, results] = words[check.id];
            const [finding, next] = (results[check.code] ?? results.other ?? (() => [check.code]))(check.data);
            return h('li', { key: check.id, className: `mgo-check ${check.status}` },
              h('span', { className: `mgo-mark ${check.status}`, 'aria-hidden': true }, MARKS[check.status]),
              h('div', null, h('strong', null, name), h('p', null, finding), next ? h('p', { className: 'next' }, next) : null));
          })),
          h('details', { key: 'text', ...(copied === false ? { open: true } : {}) }, h('summary', null, t.showReport), h('pre', { className: 'mgo-report' }, state.value.text)),
        ] : null,
      ];
    }

    // --------------------------------------------------------------- the whole page

    /**
     * Which key is in use, masked by the Host (`account`): enough to tell two keys
     * apart, never enough to use one.
     */
    function KeyStat({ t, k, account, label = t.keyInUse }) {
      const key = account?.value?.key;
      const set = key ? key.set : k.known ? k.configured : undefined;
      const shown = set === false || (k.known && !k.configured) ? t.keyUnset
        : key?.masked ? key.masked : set ? t.keySet : t.connWait;
      return h('div', { className: 'mgo-key-display' },
        glyph(16, 'M9 9a4 4 0 1 0-2-2l-6 6v2h3v-2h2v-2zM11.5 4.5h.1'),
        h('span', { className: 'mgo-vh' }, label),
        h('div', { className: `mgo-big mgo-keyval${key?.masked ? ' mono' : ''}` }, shown,
          key?.masked && key.source === 'environment' ? h('small', null, ` ${t.keyFromEnv}`) : null));
    }

    // Self-contained because the DSH loader serves this module without a public asset root.
    const brandMark = 'data:image/svg+xml,' + encodeURIComponent('<svg width="53" height="37" viewBox="0 0 53 37" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M10.7927 8.61695C13.5902 4.60534 19.1102 3.62125 23.1218 6.41871C27.1331 9.21619 28.1173 14.7353 25.3201 18.7468L16.1199 31.9412C13.3224 35.9525 7.8023 36.9367 3.79078 34.1394C-0.220836 31.342 -1.20492 25.8219 1.59254 21.8103L10.7927 8.61695ZM22.238 12.4587C20.6573 9.15782 16.0948 8.80762 14.0291 11.8289L4.77906 25.3582C3.624 27.0479 4.04641 29.3534 5.72535 30.5242L6.00464 30.7185C7.68324 31.889 9.99186 31.4893 11.1785 29.822L22.5789 13.8015C22.6902 13.6451 22.7076 13.4405 22.6248 13.2673L22.238 12.4587Z" fill="url(#paint0_linear_315_1681)"/><path d="M40.6717 8.62475C37.8742 4.61318 32.3542 3.62906 28.3426 6.42651C24.3312 9.22404 23.347 14.7441 26.1443 18.7556L36.2254 33.2107C39.0228 37.2222 44.5419 38.2063 48.5535 35.4089C52.565 32.6116 53.5498 27.0924 50.7527 23.0808L40.6717 8.62475ZM29.4656 12.948C31.0463 9.64691 35.6089 9.29679 37.6746 12.3181L46.9246 25.8474C48.0796 27.537 47.6579 29.8416 45.9793 31.0124L45.7 31.2078C44.0214 32.3784 41.7128 31.9777 40.5262 30.3103L29.1248 14.2898C29.0137 14.1334 28.996 13.9287 29.0789 13.7556L29.4656 12.948Z" fill="url(#paint1_linear_315_1681)"/><path d="M36.0445 17.4938C40.0713 14.6642 45.63 15.635 48.4596 19.6617L50.7838 22.9703C53.6131 26.9971 52.6425 32.5549 48.6158 35.3844C44.5891 38.2138 39.0313 37.2431 36.2018 33.2164L33.8766 29.9088C31.0471 25.8821 32.0178 20.3233 36.0445 17.4938ZM44.567 23.6334C43.2026 21.6918 40.5224 21.2234 38.5807 22.5875L36.8658 23.7926C36.5405 24.0212 36.4616 24.4702 36.69 24.7955L40.6021 30.3619C41.7314 31.969 43.9492 32.3564 45.5562 31.2272C47.1633 30.0979 47.5506 27.8801 46.4215 26.2731L44.567 23.6334Z" fill="url(#paint2_linear_315_1681)"/><path d="M26.3091 8.38397C29.1212 4.38259 34.6447 3.41857 38.6461 6.23058C40.5996 7.60355 41.8284 9.62267 42.248 11.7955L33.8996 10.3774L33.8367 10.7463C32.3558 10.6871 30.8415 11.3282 29.8734 12.73L20.54 26.2479C19.4499 27.8269 19.8364 29.9895 21.4062 31.0928C22.9759 32.1959 25.1422 31.8279 26.2588 30.2677L33.3746 20.4674C34.0033 19.3825 34.8684 18.4161 35.9503 17.6515L38.9749 20.2866L39.3116 20.3434L39.2095 20.4915L39.264 20.5386L38.5242 21.4929L30.6669 32.9859C27.8549 36.9872 22.3313 37.9512 18.3299 35.1393C14.3286 32.3273 13.3645 26.8037 16.1765 22.8023L26.3091 8.38397Z" fill="url(#paint3_linear_315_1681)"/><path d="M26.736 19.5942L25.9199 18.4422L28.9681 14.0742L29.7361 15.1542L26.736 19.5942Z" fill="#016084"/><path d="M34.1038 30.1517L33.3838 29.0715L36.5038 24.5117L37.2238 25.4715L34.1038 30.1517Z" fill="#0DAA5C"/><path d="M28.9443 5.94528C32.9198 3.45025 38.1963 4.49324 40.9102 8.38473L50.9902 22.8398C53.7131 26.7444 52.8523 32.0771 49.1055 34.9384L46.3418 30.9648C47.4995 29.7149 47.6832 27.7907 46.6826 26.3271L37.4326 12.7978C36.2298 11.0391 34.181 10.4245 32.3672 10.8681L28.9443 5.94528Z" fill="url(#paint4_linear_315_1681)"/><g filter="url(#filter0_f_315_1681)"><ellipse cx="14.7105" cy="8.81654" rx="6.2113" ry="2.29879" transform="rotate(-34.7901 14.7105 8.81654)" fill="#DBEAFE" fill-opacity="0.2"/></g><g filter="url(#filter1_f_315_1681)"><ellipse cx="14.6912" cy="8.27106" rx="1.55994" ry="0.84666" transform="rotate(-30.9643 14.6912 8.27106)" fill="white" fill-opacity="0.25"/></g><defs><filter id="filter0_f_315_1681" x="4.64238" y="0.000781059" width="20.1361" height="17.6313" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend mode="normal" in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur stdDeviation="2.4" result="effect1_foregroundBlur_315_1681"/></filter><filter id="filter1_f_315_1681" x="10.8842" y="4.78945" width="7.61445" height="6.96406" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feFlood flood-opacity="0" result="BackgroundImageFix"/><feBlend mode="normal" in="SourceGraphic" in2="BackgroundImageFix" result="shape"/><feGaussianBlur stdDeviation="1.2" result="effect1_foregroundBlur_315_1681"/></filter><linearGradient id="paint0_linear_315_1681" x1="21.7998" y1="5.7482" x2="2.47965" y2="34.308" gradientUnits="userSpaceOnUse"><stop stop-color="#385AFF"/><stop offset="0.2" stop-color="#577BFF"/><stop offset="0.6" stop-color="#0410FF"/></linearGradient><linearGradient id="paint1_linear_315_1681" x1="25.5047" y1="13.3531" x2="43.8717" y2="36.9938" gradientUnits="userSpaceOnUse"><stop offset="0.025898" stop-color="#004ACB"/><stop offset="0.331731" stop-color="#21C497"/><stop offset="1" stop-color="#7322A5"/></linearGradient><linearGradient id="paint2_linear_315_1681" x1="39.8159" y1="16.7124" x2="45.936" y2="36.9926" gradientUnits="userSpaceOnUse"><stop stop-color="#24D880"/><stop offset="0.286647" stop-color="#24D681"/><stop offset="0.758498" stop-color="#0EC969"/><stop offset="1" stop-color="#0CC265"/></linearGradient><linearGradient id="paint3_linear_315_1681" x1="38.7833" y1="20.6591" x2="19.9351" y2="36.1293" gradientUnits="userSpaceOnUse"><stop stop-color="#24D97E"/><stop offset="0.757282" stop-color="#188DDA"/><stop offset="1" stop-color="#247DC6"/></linearGradient><linearGradient id="paint4_linear_315_1681" x1="28.1043" y1="6.51327" x2="44.1096" y2="36.7542" gradientUnits="userSpaceOnUse"><stop offset="0.025898" stop-color="#13DA74"/><stop offset="0.163462" stop-color="#13DA74"/><stop offset="0.390141" stop-color="#13DA74"/><stop offset="0.612591" stop-color="#13DA74"/><stop offset="1" stop-color="#0BC264"/></linearGradient></defs></svg>');
    const panelIcons = {
      setup: 'M8 2v12M2 8h12', usage: 'M3 13V8M8 13V2M13 13V6', insight: 'M7 2a5 5 0 1 0 0 10A5 5 0 1 0 7 2M10.6 10.6 14 14M5 8.5V7M7 8.5V5M9 8.5V6.2',
      models: 'M1 5l7-3.6L15 5 8 8.6zM1 8l7 3.6L15 8M1 11l7 3.6 7-3.6',
      image: 'M3 2h10q1 0 1 1v10q0 1-1 1H3q-1 0-1-1V3q0-1 1-1M2 12l4-4 3 3 2-2 3 3M10 5.5h.3',
    };
    function Scene({ setup }) {
      return h('div', { className: 'mgo-scene', 'aria-hidden': true },
        ['claude', 'gpt', 'deepseek', 'gemini'].map((key) => h('span', { key, className: 'mgo-orb' },
          h(Logo, { family: FAMILIES.find((f) => f.key === key), size: 32 }))),
        setup ? h('img', { src: brandMark, alt: '' }) : h('svg', { viewBox: '0 0 140 140' },
          h('path', { d: 'M16 55Q10 52 18 49L121 15Q126 13 124 20L89 121Q87 126 83 121L58 76Z', fill: '#426dfb' }),
          h('path', { d: 'M16 55Q10 52 18 49L121 15 48 71Z', fill: '#77a7ff' }),
          h('path', { d: 'M58 76 120 19 48 71 47 102Z', fill: '#c1daff' }),
          h('path', { d: 'M47 102 58 76 67 92Z', fill: '#2149bf' }),
          h('path', { d: 'M17 115 29 103M34 126 51 109M13 94 36 74', stroke: '#82a5ff', strokeWidth: 3, strokeLinecap: 'round' })));
    }

    /**
     * Runs `listener` when the key, the address or the headers may be others: DSH says a credential or the settings
     * changed, in whichever window, or the page comes back into view. Not while out of view. After DSH's word once
     * more a moment later, as the plugin may take the change in only then.
     * @returns how to stop listening.
     */
    let hostEvents;
    const onChanged = (listener) => {
      const seen = () => { if (document.visibilityState !== 'hidden') listener(); };
      let timer;
      const told = () => { seen(); clearTimeout(timer); timer = setTimeout(seen, 800); };
      const offs = ['credentials/reference-updated', 'settings/document-updated'].map((name) => { try { return hostEvents?.(name, told); } catch { return undefined; } });
      document.addEventListener('visibilitychange', seen);
      return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', seen); for (const off of offs) if (typeof off === 'function') off(); };
    };

    /** The longest the page goes without asking the plugin again; the plugin decides when the gateway is asked (lib/key-info.js). */
    const FUNDS_MS = 60_000;
    /** How often in a row two answers about different keys are asked again before the next look. */
    const FUNDS_REREADS = 3;

    /**
     * The key in use (`account`) and what it may still spend (`balance`, lib/key-info.js). They are read apart,
     * and the key, the address or the headers can change in between, or in another window: each answer says which
     * credential it is about (`rev`), and only two about the same one are shown together. When they differ, both
     * are read again. Read when the page opens, when the key changes here, whenever something may have changed
     * (`onChanged`), and once a minute while the page is looked at. None of that waits for a read under way: its
     * answer is dropped, as it may be about what was in use before.
     * @returns `funds`, undefined when nothing can be said about this key's figures; `refused`, that the gateway did
     *   not accept the key for them; `at`, the place of the last answer about them; `none`, that both answered and there are none.
     */
    function useKeyFacts(call, version) {
      const [tick, setTick] = useState(0);
      const read = `${version}|${tick}`;
      const account = useLoad(call, 'account', read);
      const state = useLoad(call, 'balance', read);
      const rereads = useRef(0);
      const again = () => { rereads.current = 0; setTick((n) => n + 1); };
      useEffect(() => (call ? onChanged(again) : undefined), [Boolean(call)]);
      const busy = account.busy || state.busy;
      const next = state.value?.nextMs;
      useEffect(() => {
        if (!call) return undefined;
        const timer = setTimeout(() => { if (document.visibilityState !== 'hidden') again(); }, !busy && Number.isFinite(next) ? Math.min(next, FUNDS_MS) : FUNDS_MS);
        return () => clearTimeout(timer);
      }, [read, busy]);
      const { value } = state;
      // For the key saved last on this page.
      const ours = (load) => String(load.of).split('|')[0] === String(version);
      const both = Boolean(!busy && account.value && value && ours(account) && ours(state));
      const apart = both && account.value.rev !== value.rev;
      useEffect(() => {
        if (!both) return;
        if (!apart) { rereads.current = 0; return; }
        if (rereads.current >= FUNDS_REREADS) return;
        rereads.current += 1;
        setTick((n) => n + 1);
      }, [both, apart, account.at, state.at]);
      // A read of the mask that failed takes nothing off the screen.
      const held = useRef(undefined);
      if (account.value && ours(account)) held.current = { version, value: account.value };
      const key = account.value ?? (held.current?.version === version ? held.current.value : undefined);
      const same = ours(account) && ours(state) && typeof value?.rev === 'string' && value.rev === account.value?.rev;
      const funds = same && value.info && (value.state === 'ok' || value.state === 'stale') ? { ...value.info, topup: value.topup, stale: value.state === 'stale' } : undefined;
      return { account: { ...account, value: key, of: ours(account) ? version : undefined }, funds, refused: Boolean(same && value.refused), at: state.at, none: both && !apart && !funds };
    }

    /**
     * The balance and what the key may still spend. A null is said as what it is: no balance to see, no limit
     * (only where no limit or budget is listed), or not known. For a key that is not personal neither the amount left nor "no limit" means a call goes
     * through: the shared budget and the unseen balance are said beside it.
     */
    function Funds({ t, funds }) {
      const { name, balance, limit, budgets, canSpend, sharedExhausted: shared, personal, currency, stale } = funds;
      // Less than the smallest amount shown: said as a small debt for the balance, and as nothing left elsewhere.
      const tiny = (n) => n < 0 && n > -0.0001;
      const [expanded, setExpanded] = useState(false);
      const estimate = (n, unit) => [h('small', { key: 'approx' }, '≈'), money(n, unit)];
      const rows = [...(limit ? [{ ...limit, name: t.limitKey }] : []), ...budgets.map((row) => ({ ...row, name: t.budgetNames[row.scope] ?? t.budgetOther }))];
      const metric = (label, value, info) => h('div', { className: 'mgo-row mgo-funds-value' },
        h('span', null, label),
        info ? h('span', { className: 'mgo-funds-quota' }, h('strong', null, value), info) : h('strong', null, value));
      const label = (row) => `${row.name}${t === ZH ? '（' : ' ('}${t.period(row.period, row.every)}${t === ZH ? '）' : ')'}`;
      const line = (row, i) => {
        const over = Math.max(-row.remaining, row.spent - row.amount);
        const rest = over >= 0.0001 ? t.amountOver(money(over, row.currency)) : t.amountLeft(money(tiny(row.remaining) ? 0 : row.remaining, row.currency));
        // Sliding windows release only part of the allowance at a time.
        const reset = row.resetsAt !== undefined && row.every === 1 && row.period !== 'hour';
        return h('li', { key: i },
          h('strong', null, label(row)),
          h('span', { className: 'mgo-limit-meter', 'aria-hidden': true }, row.amount > 0 ? h('i', { style: { width: `${Math.min(100, 100 * row.spent / row.amount)}%` } }) : null),
          h('span', null, `${t.fundsUsed} ${money(row.spent, row.currency)} / ${money(row.amount, row.currency)}`),
          h('strong', { className: over >= 0.0001 ? 'over' : undefined }, rest),
          h('span', null, reset ? t.fundsReset(when(t, row.resetsAt)) : null));
      };
      const short = balance && balance.status !== 'ok';
      const quota = canSpend === null ? (rows.length || short ? t.sharedUnknown : personal ? t.noLimit : t.noKeyLimit) : estimate(canSpend, currency);
      const topup = (className) => h(TopupLink, { t, href: funds.topup?.[t === ZH ? 'zh' : 'en'], className });
      // Nothing left although there is a balance: what is used up is a limit or a budget, and it is named.
      const title = balance ? t.fundsTitle : t.fundsTitleTeam;
      const stuck = balance && !short && balance.available > 0 && canSpend === 0 && shared !== true;
      const used = rows.filter((row) => row.remaining <= 0).map(label).join(t === ZH ? '、' : ', ');
      const asOf = when(t, funds.asOf);
      // Figures that are not from now are no alarm about now.
      const notice = (key, text, ...more) => h('div', { key, className: `mgo-notice${stale ? '' : ' bad'}` }, h('span', { className: 'mgo-grow', role: 'status' }, stale ? t.lastSeen(text) : text), ...more);
      return h('section', { className: `mgo-funds${stale ? ' stale' : ''}`, 'aria-label': title },
        h('div', { className: 'mgo-funds-box' },
          h('div', { className: 'mgo-row mgo-funds-head' },
            balance ? metric(t.balance, tiny(balance.available) ? t.tinyDebt(money(0.0001, balance.currency)) : estimate(balance.available, balance.currency)) : null,
            // “No limit” is not worked out from a limit or a budget, so there is nothing to explain.
            metric(t.canSpend, quota, personal && quota !== t.noLimit ? h(InfoTip, { label: t.canSpend, id: 'mgo-key-quota-note' }, t.quotaHint) : null),
            personal && shared === false ? null : metric(t.sharedLabel, shared === true ? t.sharedUsed : shared === false ? t.sharedFree : t.sharedUnknown),
            h('div', { className: 'mgo-row mgo-funds-actions' },
              h('button', { type: 'button', 'aria-expanded': expanded, onClick: () => setExpanded((open) => !open) }, t.fundsDetails, glyph(13, 'M3 6l5 5 5-5')),
              balance && !short ? topup('mgo-link') : null)),
          h('div', { className: 'mgo-funds-detail', hidden: !expanded },
            rows.length ? h('ul', { className: 'mgo-limits' }, rows.map(line)) : null,
            h('div', { className: 'mgo-row mgo-funds-meta' },
              name ? h('span', null, t.fundsName, ' ', h('strong', null, name)) : null,
              h('span', null, t.fundsAsOf(asOf))))),
        stale ? h('p', { className: 'mgo-note', role: 'status' }, t.fundsStale(asOf)) : null,
        personal ? null : h('p', { className: 'mgo-note' }, t.keyNoBalance),
        short ? notice('short', balance.status === 'arrears' ? t.balanceArrears : t.balanceLow, topup(`mgo-btn${stale ? '' : ' primary'}`)) : null,
        stuck ? notice('stuck', used ? t.stuck(used) : t.stuckUnknown(money(0, currency))) : null,
        shared === true ? notice('used', t.sharedNotice) : null);
    }

    /** The first tab while there is no key: where to get one, and the field. */
    function SetupPanel({ t, k }) {
      const consoleLink = h(ConsoleLink, { key: 'console', t, place: 'setupKey', className: 'mgo-link' }, t.setupConsole);
      return h('div', { className: 'mgo-glass mgo-setup' },
        h(Scene, { setup: true }),
        h('h3', { className: 'mgo-hero-title' }, t.connect),
        h('ol', { className: 'mgo-steps' }, t.setupSteps(consoleLink).map((step, i) => h('li', { key: i }, step))),
        h('label', { className: 'mgo-label', htmlFor: 'mgo-key' }, t.label),
        h(KeyForm, { t, k, id: 'mgo-key' }));
    }

    function Announcements({ t, call, listed, onModel }) {
      // Only the Host decides which offers, links and dates are valid.
      const news = useLoad(call, 'announcements', 0);
      const items = Array.isArray(news.value?.items) ? news.value.items.filter((item) => item && typeof item.id === 'string' && (item.text?.zh || item.text?.en)) : [];
      return items.length ? h(News, { t, items, listed, onModel }) : null;
    }

    // The feed also uses model_discount for launches. Only label explicit offers or launches.
    function NewsChip({ t, item }) {
      const copy = [item.text.zh, item.text.en].join(' ');
      let label = t.newsLabel;
      let icon = 'M2 6h3l8-3v10l-8-3H2zM5 6v4l1 4H4l-1-4';
      if (/注册即赠|注册.{0,12}(?:赠送|免费额度)|(?:free|bonus).{0,32}sign[ -]?up/i.test(copy)) {
        label = t.newsSignup;
        icon = 'M2 6h12v3H2zM3 9v5h10V9M8 6v8M8 6C1 6 3 0 6 2.5Q7 3 8 6C15 6 13 0 10 2.5Q9 3 8 6';
      } else if (/限时.{0,14}(?:折|优惠|减免)|limited[ -]time.{0,24}(?:offer|discount|% off)|% off.{0,18}limited time/i.test(copy)) {
        label = t.newsOffer;
        icon = 'M2 2h6l6.2 6.2-6 6L2 8zM5.5 5.5h.1';
      } else if (item.kind === 'model_discount' && /(?:已|正式|现已)?上线|\bintroducing\b|\bnow available\b/i.test(copy)) {
        label = t.newsLaunch;
        icon = 'M6.5 3Q7 8 12 8.5Q7 9 6.5 14Q6 9 1 8.5Q6 8 6.5 3ZM12.5 1v4M10.5 3h4';
      }
      return h('span', { className: 'mgo-news-chip' }, glyph(13, icon), label);
    }

    /** How long one offer stays before the next, when motion is welcome and nobody is pointing at it. */
    const NEWS_MS = 7000;
    const reducedMotion = () => globalThis.matchMedia?.(REDUCED).matches === true;

    /**
     * The website's offers, one at a time: turned by the arrows, and by itself
     * every few seconds unless the pointer is on it, focus is in it, the page is
     * out of view, or the system asks for less motion. Each of the four is kept
     * apart (and the last two followed as they change): any one of them stops it. An offer for a model this key can use opens the Models
     * tab on it; one with a link opens the link; any other is text. Texts are
     * text nodes, never markup.
     */
    function News({ t, items, listed, onModel }) {
      const [at, setAt] = useState(0);
      const [hover, setHover] = useState(false);
      const [focus, setFocus] = useState(false);
      const [away, setAway] = useState(globalThis.document?.visibilityState === 'hidden');
      const [calm, setCalm] = useState(reducedMotion());
      const count = items.length;
      const i = ((at % count) + count) % count;
      // The page going out of view, and the motion preference changing, as they happen.
      useEffect(() => {
        const doc = globalThis.document;
        const onVisibility = () => setAway(doc?.visibilityState === 'hidden');
        doc?.addEventListener?.('visibilitychange', onVisibility);
        const query = globalThis.matchMedia?.(REDUCED);
        const onMotion = () => setCalm(reducedMotion());
        query?.addEventListener?.('change', onMotion);
        return () => { doc?.removeEventListener?.('visibilitychange', onVisibility); query?.removeEventListener?.('change', onMotion); };
      }, []);
      const held = hover || focus;
      useEffect(() => {
        if (count < 2 || held || away || calm) return undefined;
        const timer = setTimeout(() => setAt((n) => n + 1), NEWS_MS);
        return () => clearTimeout(timer);
      }, [i, count, held, away, calm]);
      const item = items[i];
      const text = t === ZH ? item.text.zh || item.text.en : item.text.en || item.text.zh;
      const model = typeof item.model === 'string' && onModel && (!listed || listed.has(item.model)) ? item.model : undefined;
      const body = model
        ? h('button', { key: item.id, type: 'button', className: 'mgo-news-item go', title: t.newsGoModel(model), onClick: () => onModel(model) }, text, h('span', { className: 'mgo-news-arrow', 'aria-hidden': true }, '→'))
        : typeof item.url === 'string' && /^https:\/\//.test(item.url)
          ? h('a', { key: item.id, className: 'mgo-news-item go', href: item.url, target: '_blank', rel: 'noopener noreferrer' }, text, h('span', { className: 'mgo-news-arrow', 'aria-hidden': true }, '↗'), h('span', { className: 'mgo-vh' }, t.newTab))
          : h('span', { key: item.id, className: 'mgo-news-item' }, text);
      const step = (by, label, glyphPath) => h('button', { type: 'button', className: 'mgo-news-step', 'aria-label': label, title: label, onClick: () => setAt((n) => n + by) }, glyph(12, glyphPath));
      return h('div', {
        className: 'mgo-news', role: 'group', 'aria-label': t.newsLabel,
        onMouseEnter: () => setHover(true), onMouseLeave: () => setHover(false), onFocus: () => setFocus(true), onBlur: () => setFocus(false),
      },
      h(NewsChip, { t, item }),
      // Read out when turned by hand, not every few seconds by itself.
      h('div', { className: 'mgo-news-stage', 'aria-live': held || calm ? 'polite' : 'off' }, body),
      count > 1 ? h('div', { className: 'mgo-news-nav' },
        step(-1, t.newsPrev, 'M10 3.5 5.5 8l4.5 4.5'),
        h('span', { className: 'mgo-news-count' }, t.newsCount(i + 1, count)),
        step(1, t.newsNext, 'M6 3.5 10.5 8 6 12.5')) : null);
    }

    function InfoTip({ label, id, children }) {
      return h('span', {
        className: 'mgo-saving-info', tabIndex: 0, role: 'img', 'aria-label': label, 'aria-describedby': id,
        ...tipEvents,
      },
        glyph(14, 'M8 1a7 7 0 1 0 0 14A7 7 0 1 0 8 1M8 7v4M8 4.5v.2'),
        h('span', { className: 'mgo-hover-tip', role: 'tooltip', id }, children));
    }

    /**
     * The saving against checked official prices, as the Host summed it (lib/usage.js `vsOfficial`): the first
     * total on the usage page; with `scope`, a line in the session tab's cost. Nothing to compare is "—", never $0.
     */
    function saveTile(t, vs, currency, scope) {
      // Dearer than official overall (peak hours, say): said as such, and not drawn as a saving.
      const more = vs.calls > 0 && vs.saved < 0;
      const label = more ? t.usageVsOfficialMore : t.usageVsOfficial;
      const amount = h(Amount, { t, value: vs.calls ? Math.abs(vs.saved) : undefined, currency });
      const was = vs.calls ? money(vs.official, currency) : null;
      const now = vs.calls ? money(vs.cost, currency) : null;
      if (scope) {
        const line = vs.calls ? h('span', { className: 'mgo-save-line' }, t.usageVsOfficialLine(was, now)) : null;
        const title = vs.calls ? label : t.sessionCompare;
        return h('span', { 'data-saving': true, className: more ? 'mgo-more' : undefined },
          title, vs.calls ? h('strong', null, amount) : h('span', null, t.sessionTurnNoCompare),
          h(InfoTip, { label: title, id: 'mgo-session-official-note' }, line, h('span', null, scope)));
      }
      return h('div', { key: 'save', className: `mgo-glass mgo-tile wide ${more ? 'mgo-more' : 'mgo-save'}` },
        h('div', { className: 'mgo-label' }, label,
          h(InfoTip, { label, id: 'mgo-usage-official-note' }, t.usageVsOfficialInfo(vs.calls, vs.uncounted))),
        h('div', { className: 'mgo-big' }, amount),
        h('div', { className: 'mgo-note' }, t.usageVsOfficialSub(was, now, vs.calls)));
    }

    /** Keep connection state and key controls in reach on every tab. */
    function Hero({ t, k, account, models, image, onImageOn, onSetup, onCheck }) {
      const [expanded, setExpanded] = useState(false);
      const [editing, setEditing] = useState(undefined);
      const opener = useRef(null);
      const before = useRef(undefined);
      useEffect(() => { if (before.current && !editing) opener.current?.focus(); before.current = editing; }, [editing]);
      const setup = k.known && !k.configured;
      // A key the site refuses can only be replaced, so the field is already there.
      // Once the key works again that field goes, unless something was typed into it.
      // Without a key the field is the setup tab's, where there is one.
      const open = (setup && !onSetup) || (editing ?? (k.configured && (k.problem === t.auth || k.value !== '')));
      const stat = (label, ...value) => h('div', { className: 'mgo-glass' }, h('div', { className: 'mgo-label' }, label), h('div', { className: 'mgo-big' }, ...value));
      const { data } = models;
      const families = data ? FAMILIES.filter((family) => LOGOS[family.key] && data.models.some((m) => familyOf(m.id) === family)) : [];
      const [tone, word] = k.problem ? ['bad', t.connBad] : k.count === undefined ? ['', t.connWait] : ['ok', t.connOk];
      return h('section', { className: 'mgo-hero', 'aria-label': 'ModelGo' },
        h('div', { className: 'mgo-hero-head' },
          h('div', { className: 'mgo-brand mgo-grow' },
            h('img', { src: brandMark, alt: '', width: 38 }), h('h3', null, 'ModelGo'),
            // Good news leaves by itself, so it takes the place of the state: a block of its own would push the page down and let it back up.
            k.result?.kind === 'ok' ? h('p', { className: 'mgo-msg ok mgo-hero-said', role: 'status' }, k.result.text)
              : !setup ? h('button', { type: 'button', className: `mgo-connection ${tone}`, title: t.connectionDetails, 'aria-expanded': expanded, onClick: () => setExpanded(!expanded) },
              h('span', { className: 'mgo-vh' }, t.connection), h('span', { className: `mgo-dot ${tone}` }), tone === 'ok' ? t.connected : word, glyph(12, expanded ? 'M3 10l5-5 5 5' : 'M3 6l5 5 5-5')) : null),
          h(KeyStat, { t, k, account }),
          k.configured ? h('button', { ref: opener, type: 'button', className: 'mgo-btn', 'aria-expanded': open, onClick: () => { k.forget(); setEditing(!open); } }, t.replaceKey)
            : setup && onSetup ? h('button', { type: 'button', className: 'mgo-btn', onClick: onSetup }, t.enterKey) : null,
          h(ConsoleLink, { t, place: setup ? 'heroKey' : 'console', className: 'mgo-btn' }, setup ? t.getKey : t.console)),
        h('aside', { className: 'mgo-promo', 'aria-label': t.promoLabel },
          h('ul', null, t.promo.map((point, i) => h('li', { key: i }, point)))),
        open ? h('div', { key: 'key', className: 'mgo-glass mgo-key' },
          h('label', { className: 'mgo-label', htmlFor: 'mgo-key' }, t.label),
          h(KeyForm, { t, k, id: 'mgo-key', autoFocus: editing === true, onDone: () => setEditing(false), onCancel: k.configured ? () => { k.forget(); setEditing(false); } : undefined })) : null,
        k.result && k.result.kind !== 'ok' ? h('div', { className: `mgo-notice ${k.result.kind}`, role: k.result.kind === 'bad' ? 'alert' : 'status' }, k.result.text) : null,
        k.configured && k.problem ? h('div', { className: 'mgo-notice bad' },
          h('span', { className: 'mgo-grow', role: 'alert' }, t.storedBroken(k.problem)), h('button', { type: 'button', className: 'mgo-btn', onClick: () => void k.check().then(() => models.retry()) }, t.retry),
          onCheck ? h('button', { type: 'button', className: 'mgo-btn', onClick: onCheck }, t.checkOpen) : null) : null,
        setup ? h('p', { className: 'mgo-vh' }, t.missing) :
          h('div', { className: 'mgo-extra', hidden: !expanded },
          families.length ? h('div', { className: 'mgo-marks' }, families.map((family) => h(Logo, { key: family.key, family, size: 28, tile: true }))) : null,
          h('div', { className: 'mgo-stats' },
          data ? stat(t.shownLabel, String(data.models.filter((m) => m.shown).length), h('small', null, t.shownOf(data.models.filter((m) => !m.heldBack).length)))
            : k.count === undefined || k.count === null ? null : stat(t.available, String(k.count)),
          image.data?.available ? stat(h('span', { id: 'mgo-image-short' }, t.imageShort), image.enabled ? t.imageStateOn : t.imageStateOff,
            h(ImageSwitch, { t, image, feeId: 'mgo-image-short', onToggle: (on) => { if (on) onImageOn(); } })) : null),
          // The self-check is at the foot of a long page: the state of the connection leads there too.
          onCheck && !k.problem ? h('button', { type: 'button', className: 'mgo-btn mgo-hero-check', onClick: onCheck }, t.checkOpen) : null));
    }

    /**
     * Whether to keep room for the figures until the first answer about them is in, so that the tabs do not move when
     * it comes: when there were figures the last time. Only that yes or no is kept in the browser.
     */
    const FUNDS_ROOM = 'modelgo.fundsRoom';
    function useFundsRoom({ funds, none }) {
      const [was] = useState(() => { try { return globalThis.localStorage?.getItem(FUNDS_ROOM) === '1'; } catch { return false; } });
      const answered = useRef(false);
      if (funds || none) answered.current = true;
      const now = funds ? true : none ? false : undefined;
      useEffect(() => {
        try { if (now) globalThis.localStorage?.setItem(FUNDS_ROOM, '1'); else if (now === false) globalThis.localStorage?.removeItem(FUNDS_ROOM); } catch { /* not kept */ }
      }, [now]);
      return was && !answered.current;
    }

    /** The plugin's own page under Plugins: the key first, so setup finishes where install ended. */
    function ModelGoPage({ modelgo, access, sidebar }) {
      const t = strings();
      // The host's own answer to whether this person may update plugins (an owner may; a Liveshare guest may not).
      const updateAllowed = typeof access === 'function' ? access('pluginManager/updateBundle') !== false : true;
      const [version, setVersion] = useState(0);
      // The tab a person picked; until then, and once it is gone, the page's own choice.
      const [picked, setTab] = useState(undefined);
      // A model to show on the Models tab, from an offer in the banner; `n` counts the clicks.
      const [focus, setFocus] = useState(undefined);
      const connection = modelgo.connection();
      const call = connection && caller(connection);
      const k = useKey({ remote: modelgo.remote, call, t, onChange: () => setVersion((n) => n + 1) });
      const models = useModels(t, call, version);
      const image = useImage(t, call, version);
      // The price list, on the Models and Images tabs; "Read prices again" asks the catalog afresh.
      const [priceVersion, setPriceVersion] = useState(0);
      // Only the read the button asks for bypasses the Host's held table.
      const freshPrices = useRef(false);
      const pricesState = useLoad(call, 'pricing', `${version}|${priceVersion}`, () => {
        const ask = freshPrices.current;
        freshPrices.current = false;
        return ask ? { refresh: true } : {};
      }, true);
      // Only from the last finished read, when it worked, was for this credential and was worked out from the
      // very model list on screen (`stamp`); kept while the prices alone are read again.
      const pricesOk = !pricesState.failed && Boolean(pricesState.value?.enabled) && !pricesState.value.problem && String(pricesState.of).split('|')[0] === String(version);
      const [listStamp, priceStamp] = [models.data?.stamp, pricesState.value?.stamp];
      const apart = Boolean(pricesOk && models.data && listStamp !== priceStamp);
      // The list changed under them (a self-check, a save, another key): whichever answered first is asked again,
      // the prices from the Host's held table. Once for each pair, so two answers that never agree do not go round.
      const tried = useRef(undefined);
      const settled = !pricesState.busy && !models.state.busy;
      const pair = `${listStamp} ${priceStamp}`;
      // Which models are off by default can change behind the list on screen: the catalog was read again, or its second list
      // came in later. The list and the prices each say how it was for them (`marks`). Where they differ the list is read
      // again, whichever arrived last: that does not tell which was worked out first. Once for each two that differ and
      // each price answer, so it ends. While the lists themselves differ, after the prices were asked for again (below).
      const marks = pricesState.failed ? undefined : pricesState.value?.marks;
      const listMarks = models.data?.marks;
      const matched = useRef(undefined);
      useEffect(() => {
        if (!settled || !marks || listMarks === undefined || listMarks === marks.version || (apart && tried.current !== pair)) return;
        const two = `${pricesState.at} ${listMarks} ${marks.version}`;
        if (matched.current === two) return;
        matched.current = two;
        void models.refresh();
      }, [settled, apart, pair, listMarks, marks?.version, pricesState.at]);
      useEffect(() => {
        if (!apart) { if (pricesOk && models.data) tried.current = undefined; return; }
        if (!settled || tried.current === pair) return;
        tried.current = pair;
        if (models.state.at > pricesState.at) setPriceVersion((n) => n + 1); else void models.refresh();
      }, [apart, settled, listStamp, priceStamp]);
      // A catalog read still on its way when the prices were answered: told when it ends, they are asked for again from the Host's table.
      useEffect(() => {
        if (!call || pricesState.busy || !marks?.pending) return undefined;
        let left = false;
        call('catalogRest').then(() => { if (!left) setPriceVersion((n) => n + 1); }, () => {});
        return () => { left = true; };
      }, [pricesState.busy, pricesState.at]);
      const prices = { ...pricesState, byUse: pricesOk && !apart ? pricesState.value.byUse : undefined, reload: () => { freshPrices.current = true; setPriceVersion((n) => n + 1); } };
      const facts = useKeyFacts(call, version);
      const { account, funds, refused } = facts;
      // Another credential than the one read before, and it was not saved here: set, replaced or removed elsewhere, or
      // another address or headers. The whole page is read again, and the key checked.
      const inUse = useRef(undefined);
      useEffect(() => {
        if (account.busy || !account.value || account.of !== version) return;
        const rev = account.value.rev ?? '';
        const was = inUse.current;
        inUse.current = { rev, version };
        if (was && was.version === version && was.rev !== rev) { setVersion((n) => n + 1); void k.check(); }
      }, [account.at]);
      // Not accepted for the figures: whether it still works for models is checked, once, and only that check says so.
      useEffect(() => { if (refused) void k.check(true); }, [refused]);
      // While it does not work it is checked again at each look at the figures, so that a passing failure passes here too.
      useEffect(() => {
        if (!k.configured || !k.problem || k.busy) return;
        void k.check(true).then((works) => { if (works) setVersion((n) => n + 1); });
      }, [facts.at]);
      const room = useFundsRoom(facts);
      const setup = k.known && !k.configured;
      // New models: the sidebar count, the "New" tags and filter; no notice on the page itself.
      const freshValue = useFresh();
      useEffect(() => { if (version) void loadFresh(true); }, [version]);
      // Opening the Models tab is seeing the new models: the batch (image models too) is recorded and the sidebar count goes.
      const batch = freshBatch(freshValue);
      const batchKey = batch.map((m) => m.id).join(',');
      useEffect(() => { if (call && picked === 'models' && batch.length) void closeFresh(batch); }, [picked, batchKey]);
      /** Opens the Models tab at one model's row. */
      const showModel = (id) => { setTab('models'); setFocus((was) => ({ id, n: (was?.n ?? 0) + 1 })); };
      // A session offer may open the sidebar before its model list has loaded.
      useEffect(() => {
        if (!sidebar || !models.data) return undefined;
        const follow = () => {
          const id = hostNav.pendingModel;
          hostNav.pendingModel = undefined;
          if (id && models.data.models.some((m) => m.id === id)) showModel(id);
        };
        hostNav.followOffer = follow;
        follow();
        return () => { hostNav.followOffer = undefined; };
      }, [sidebar, models.data]);
      // The self-check at the foot of the usage page, and a way there from the top while the key does not work.
      const [checking, setChecking] = useState(false);
      const [toCheck, setToCheck] = useState(0);
      const openCheck = () => { setTab('usage'); setChecking(true); setToCheck((n) => n + 1); };
      useEffect(() => {
        if (!toCheck) return;
        const toggle = document.getElementById('mgo-check-toggle');
        toggle?.scrollIntoView?.({ block: 'start' });
        toggle?.focus({ preventScroll: true });
      }, [toCheck]);
      const hero = h(Hero, {
        key: 'hero', t, k, account, models: { ...models, retry: () => setVersion((n) => n + 1) }, image, onImageOn: () => setTab('image'), onCheck: call ? openCheck : undefined,
        onSetup: call ? () => { setTab('setup'); document.getElementById('mgo-key')?.focus(); } : undefined,
      });
      if (!call) return h('div', { className: 'mgo-page', 'data-mgo-panel': true }, hero);

      // A DSH without a tool registry has nothing to switch on.
      const tabs = [
        setup ? ['setup', t.tabSetup, () => h(SetupPanel, { t, k })] : null,
        ['usage', t.tabUsage, () => [h(UsageBoard, { key: 'board', t, call, connected: !k.problem && k.configured && k.count !== undefined, onModels: () => setTab('models'), newSession: hostNav.newSession(), onCleared: () => void models.refresh() }),
          h(CheckSection, { key: 'check', t, open: checking, onToggle: setChecking },
            h(CheckPanel, { key: 'check', t, call, version, active: checking && tab === 'usage', onDone: () => { void k.check(); void models.refresh(); } }),
            h(UpdateSettings, { key: 'updates', t, call, allowed: updateAllowed }))]],
        ['insight', t.tabInsight, () => h(InsightPanel, { t, call, active: tab === 'insight' })],
        ['models', t.tabModels, () => h(ModelsPanel, { t, models, prices, fresh: freshValue, call, focus, onImages: () => { setTab('image'); document.getElementById('mgo-tab-image')?.focus(); } })],
        image.data && !image.data.available ? null : ['image', t.tabImage, () => h(ImagePanel, { t, image, call, active: picked === 'image', prices: prices.value, fresh: freshValue })],
      ].filter(Boolean);
      // Without a key the page opens on setting one; with one, on usage.
      const tab = tabs.some(([id]) => id === picked) ? picked : setup ? 'setup' : 'usage';
      const move = (event) => {
        const at = tabs.findIndex(([id]) => id === tab);
        const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        const [id] = tabs[(to + tabs.length) % tabs.length];
        setTab(id);
        document.getElementById(`mgo-tab-${id}`)?.focus();
      };
      return h('div', { className: 'mgo-page', 'data-mgo-panel': true },
        hero,
        h(Announcements, {
          key: 'announcements', t, call,
          listed: new Set(models.data?.models.map((m) => m.id)),
          onModel: showModel,
        }),
        // Under the banner, so that the banner stays where it is whether or not there are figures.
        funds && !setup ? h(Funds, { key: 'funds', t, funds }) : room && !setup ? h('div', { key: 'room', className: 'mgo-funds-room', 'aria-hidden': true }) : null,
        h(UpdateNotice, { key: 'update', t, allowed: updateAllowed }),
        h('div', { className: 'mgo-tabs', role: 'tablist', 'aria-label': t.tabs, onKeyDown: move }, tabs.map(([id, label]) => h('button', {
          key: id, id: `mgo-tab-${id}`, type: 'button', className: 'mgo-tab', role: 'tab', 'aria-selected': tab === id, 'aria-controls': `mgo-panel-${id}`, tabIndex: tab === id ? 0 : -1, onClick: () => setTab(id),
        }, glyph(17, panelIcons[id]), label))),
        // All stay mounted: a search, a result or a half-typed name survives a look at another tab.
        tabs.map(([id, , draw]) => h('div', { key: id, id: `mgo-panel-${id}`, className: 'mgo-panel', role: 'tabpanel', 'aria-labelledby': `mgo-tab-${id}`, hidden: tab !== id }, draw())));
    }

    const ModelGoConfigPage = (props) => (props.view === 'summary' ? strings().summary : h(ModelGoPage, { modelgo: props.modelgo, access: props.useRemoteAccess }));

    // ------------------------------------------------------ the sidebar entry
    // ------------------------------------------------------ the usage page
    /** Token counts as people read them: 980, 12.4K, 3.21M. */
    const shortTokens = (n) => (n >= 1e9 ? `${+(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${+(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${+(n / 1e3).toFixed(1)}K` : Math.round(n).toLocaleString());
    const percent = (x) => (x === undefined || !Number.isFinite(x) ? '—' : `${(x * 100).toFixed(x > 0 && x < 0.1 ? 1 : 0)}%`);
    /** A duration as people read it: 840 ms, 1.24 s, 12.5 s. */
    const duration = (ms) => (ms === undefined || !Number.isFinite(ms) ? '—' : ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`);
    const speedText = (v) => (v === undefined || !Number.isFinite(v) ? '—' : `${v >= 100 ? Math.round(v) : v.toFixed(1)} tok/s`);
    /** Local calendar day, `YYYY-MM-DD`, as lib/usage.js names days. */
    const localDay = (time) => { const d = new Date(time); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const daysBack = (n) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); };
    // Mirrors USAGE_RETENTION_DAYS in lib/usage.js until the page answers with its own bounds.
    const RETENTION_DAYS = 90;
    const when = (t, time) => new Date(time).toLocaleString(t === ZH ? 'zh-CN' : 'en', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    /** A group's estimate, or nothing when none of its calls had a price. */
    const costOf = (sum) => (sum.calls && sum.unpriced === sum.calls ? undefined : sum.cost);
    /** Calls, and not one of them with a price: the figures are tokens, and the bill says what was charged. */
    const noPrice = (sum) => sum.calls > 0 && sum.unpriced === sum.calls;
    /** The models without a price, by name: up to three, then how many more. */
    const unpricedNames = (t, rows) => {
      const names = rows.filter((row) => row.unlisted ?? row.unpriced).map((row) => row.model);
      const shown = names.slice(0, 3).join(t === ZH ? '、' : ', ');
      return names.length > 3 ? (t === ZH ? `${shown} 等 ${names.length} 个模型` : `${shown} and ${names.length - 3} more`) : shown;
    };
    /**
     * Why a cost tile has no amount, with the way to the bill: the models with no
     * list price, and (`down`) a price catalog out of reach, told apart.
     */
    const NoPriceNote = ({ t, rows, down }) => {
      const names = unpricedNames(t, rows);
      return h('span', null,
        names ? `${t.usageNoPriceSub(names, rows.filter((row) => row.unlisted ?? row.unpriced).length)} ` : null,
        down ? `${t.usageCatalogDown} ` : null,
        h(ConsoleLink, { t, place: 'billing', className: 'mgo-link' }, t.usageBill));
    };
    /** Only a fact, never an amount: how much of the input came from the cache. */
    const hitFact = (t, sum) => (sum.cacheRead > 0 ? h('p', { key: 'fact', className: 'mgo-note mgo-hit-fact' }, t.usageHitFact(percent(sum.hitRate))) : null);
    /** Every amount on the page says what it is, on hover and to a screen reader. */
    const Amount = ({ t, value, currency }) => h('span', { className: 'mgo-amt', title: t.usageEst, 'aria-label': value === undefined ? undefined : `${money(value, currency)}, ${t.usageEst}` }, value === undefined ? '—' : money(value, currency));

    // Session titles and folders from the host's public session list, when this DSH has one.
    let sessionsSource;
    function useSessionRows() {
      const [, setTick] = useState(0);
      useEffect(() => {
        const list = sessionsSource?.list;
        if (typeof list?.subscribe !== 'function') return undefined;
        try { return list.subscribe(() => setTick((n) => n + 1)); } catch { return undefined; }
      }, []);
      return (id) => {
        try {
          const row = sessionsSource?.list?.getSnapshot?.()?.byId?.[id];
          return row && typeof row === 'object' ? { title: typeof row.title === 'string' && row.title.trim() ? row.title : undefined, cwd: typeof row.cwd === 'string' && row.cwd ? row.cwd : undefined } : undefined;
        } catch { return undefined; }
      };
    }
    const folderName = (cwd) => cwd.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || cwd;

    // Suppress a sparkline when the selected metric has incomplete data.
    function Spark({ points, field }) {
      const values = points.map((p) => field === 'cost' ? (p.unpriced ? undefined : p.cost) : p[field]);
      if (values.length < 2 || !values.every(Number.isFinite)) return null;
      const max = Math.max(...values);
      if (!max) return null;
      const coords = values.map((n, i) => `${80 * i / (values.length - 1)},${25 - 23 * n / max}`).join(' ');
      const stroke = { cost: 'var(--mgo-blue-text)', tokens: '#9480ef', calls: '#19af99', hitRate: '#e89835' }[field];
      return h('svg', { className: 'mgo-spark', 'aria-hidden': true, viewBox: '0 0 80 26' },
        h('polyline', { points: coords, fill: 'none', stroke, strokeWidth: 1.5, vectorEffect: 'non-scaling-stroke', strokeLinejoin: 'round' }));
    }

    const MIX_COLORS = ['#426ffa', '#24bba4', '#9781ee', '#efa94f', '#a7b5cd'];
    function ModelMix({ t, data, currency }) {
      const [sort, setSort] = useState('tokens');
      const options = [['tokens', t.byTokens], ['calls', t.byCalls]];
      if (!noPrice(data.total)) options.push(['cost', t.byCost]);
      const field = options.some(([key]) => key === sort) ? sort : 'tokens';
      const rows = [...data.byModel].sort((a, b) => b[field] - a[field]);
      const total = data.total[field];
      const list = rows.slice(0, 5);
      if (rows.length > 5) {
        const more = rows.slice(4);
        const sum = (key) => more.reduce((s, r) => s + r[key], 0);
        list[4] = { model: familyName(t, OTHER), other: true, calls: sum('calls'), tokens: sum('tokens'), cost: sum('cost'), unpriced: sum('unpriced') };
      }
      const value = (r) => field === 'cost' ? (costOf(r) === undefined ? '—' : money(r.cost, currency)) : shortTokens(r[field]);
      return h('section', { className: 'mgo-box mgo-mix' },
        h('div', { className: 'mgo-section-head' }, h('h3', { className: 'mgo-box-title mgo-grow' }, t.mix),
          h('select', { value: field, 'aria-label': t.mix, onChange: (e) => setSort(e.target.value) },
            options.map(([key, label]) => h('option', { key, value: key }, label)))),
        total ? h('div', { className: 'mgo-mix-bar', 'aria-hidden': true }, list.map((r, i) => r[field] > 0 ?
          h('span', { key: i, style: { backgroundColor: MIX_COLORS[i], flexGrow: r[field] / total } }) : null)) : null,
        list.length ? list.map((r, i) => h('div', { key: i, className: 'mgo-mix-row' },
          h('i', { style: { backgroundColor: MIX_COLORS[i] } }),
          h(Logo, { family: r.other ? OTHER : familyOf(r.model), id: r.model, size: 23 }),
          h('span', { className: 'mgo-grow mgo-ellipsis', title: r.model }, r.model),
          h('span', null, value(r)), h('small', null, total && !(field === 'cost' && costOf(r) === undefined) ? percent(r[field] / total) : '—')))
          : h('p', { className: 'mgo-note' }, t.usageNone),
        field === 'cost' && data.total.unpriced ? h('p', { className: 'mgo-note' }, t.usageUnpriced(data.total.unpriced)) : null);
    }

    // Each gap in the price history breaks the line. A missing price is not a zero.
    function UsageChart({ t, series, metric, currency }) {
      const points = series.points;
      const [hovered, setHovered] = useState(null);
      const active = points.findIndex((p) => p.start === hovered);
      const colors = ['var(--mgo-blue-text)', '#24bba4'];
      const cost = metric === 'cost';
      // On the Insight tab: ModelGo's tokens against every other provider's.
      const side = metric === 'side';
      const name = (p) => series.unit === 'hour' ? `${String(new Date(p.start).getHours()).padStart(2, '0')}:00` : p.day.slice(5).replace('-', '/');
      const input = (p) => p.input + p.cacheRead + p.cacheWrite;
      const lines = cost ? [[t.usageCost, costOf]] : side ? [[t.insight.own, (p) => p.own], [t.insight.other, (p) => p.tokens - p.own]] : [[t.usageInput, input], [t.usageOutput, (p) => p.output]];
      const text = (p) => side ? `${t.insight.own} ${shortTokens(p.own)} · ${t.insight.other} ${shortTokens(p.tokens - p.own)}` : !cost ? `${t.usageInput} ${shortTokens(input(p))} · ${t.usageOutput} ${shortTokens(p.output)}`
        : costOf(p) === undefined ? t.usageNoPrice : money(p.cost, currency) + (p.unpriced ? ` · ${t.usageUnpricedShort(p.unpriced)}` : '');
      const high = Math.max(0, ...points.map((p) => cost ? p.cost : side ? Math.max(p.own, p.tokens - p.own) : Math.max(input(p), p.output)));
      const unit = 10 ** Math.floor(Math.log10((high || 1) / 4));
      const max = Math.ceil((high || 1) / (2 * unit)) * 2 * unit;
      const x = (i) => points.length > 1 ? i * 500 / (points.length - 1) : 250;
      const y = (v) => 166 - v * 166 / max;
      const ticks = Math.min(7, points.length);
      const tick = (i) => ticks < 2 ? 0 : Math.round(i * (points.length - 1) / (ticks - 1));
      const navigate = (event) => {
        if (event.key === 'Escape') { setHovered(null); return; }
        if (!points.length || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const next = active + (event.key === 'ArrowLeft' ? -1 : 1);
        setHovered(points[Math.max(0, Math.min(points.length - 1, next))].start);
      };
      const tooltip = (p) => {
        const left = x(active) / 5 + '%';
        // `to`: over years, a point stands for a few days.
        const date = series.unit === 'hour' ? `${localDay(p.start)} ${name(p)}` : p.to && p.to !== p.day ? `${p.day} – ${p.to}` : p.day;
        const row = (label, value, color, part = false) => h('div', { className: part ? 'part' : undefined },
          h('span', null, color ? h('i', { style: { backgroundColor: color } }) : null, label),
          h('strong', null, value.toLocaleString()));
        const cached = p.cacheRead || p.cacheWrite;
        return [
          h('div', { key: 'guide', className: 'mgo-trend-guide', style: { left }, 'aria-hidden': true },
            lines.map(([, read], i) => {
              const v = read(p);
              return v === undefined ? null : h('i', { key: i, style: { top: y(v) + 'px', backgroundColor: colors[i] } });
            })),
          h('div', { key: 'tip', className: 'mgo-trend-tip' + (x(active) > 250 ? ' before' : ''), style: { '--x': left }, role: 'tooltip', 'aria-live': 'polite' },
            h('div', null, h('strong', null, date), h('span', null, t.usageCallsN(p.calls))),
            cost ? row(t.usageCost, noPrice(p) ? t.usageNoPrice : money(p.cost, currency), colors[0]) : null,
            cost && p.unpriced && !noPrice(p) ? h('span', null, t.usageUnpricedShort(p.unpriced)) : null,
            row(t.chartTotal, p.tokens),
            side ? lines.map(([label, read], i) => row(label, read(p), colors[i])) : null,
            cost || side ? null : row(t.usageInput, input(p), colors[0]),
            !cost && !side && cached ? row(t.chartDirect, p.input, null, true) : null,
            !cost && !side && cached ? row(t.usageCacheRead, p.cacheRead, null, true) : null,
            !cost && !side && cached ? row(t.usageCacheWrite, p.cacheWrite, null, true) : null,
            cost || side ? null : row(t.usageOutput, p.output, colors[1])),
        ];
      };
      return h('div', { className: 'mgo-trend' },
        h('div', { className: 'mgo-row' }, lines.map(([label], i) => h('span', { key: i }, h('i', { style: { backgroundColor: colors[i] } }), label))),
        h('div', { className: 'mgo-plot' },
          h('svg', { className: 'mgo-chart', viewBox: '0 0 500 166', preserveAspectRatio: 'none', role: 'img',
            tabIndex: 0, onKeyDown: navigate, onFocus: () => setHovered((was) => was ?? points.at(-1)?.start),
            onBlur: () => setHovered(null), onPointerLeave: () => setHovered(null),
            'aria-label': `${t.usageChart}: ${points.filter((p) => p.calls).map((p) => name(p) + ' ' + text(p)).join(', ') || t.usageNone}` },
            [0, 1, 2, 3, 4].map((i) => h('path', { key: i, className: 'grid', d: `M0 ${i * 41.5}H500`, strokeDasharray: i === 4 ? undefined : '4 4' })),
            lines.map(([, read], j) => {
              const color = colors[j];
              return points.map((p, i) => {
                const v = read(p);
                if (v === undefined) return null;
                const last = i ? read(points[i - 1]) : undefined;
                if (last === undefined) return h('circle', { key: i, cx: x(i), cy: y(v), r: 2.5, fill: color });
                const a = x(i - 1), b = x(i), mid = (a + b) / 2;
                const d = `M${a} ${y(last)}C${mid} ${y(last)} ${mid} ${y(v)} ${b} ${y(v)}`;
                return h('g', { key: i }, h('path', { d: d + `V166H${a}Z`, fill: color, opacity: .07 }),
                  h('path', { d, fill: 'none', stroke: color, strokeWidth: 2, strokeLinecap: 'round', vectorEffect: 'non-scaling-stroke' }));
              });
            }),
            points.map((p, i) => h('rect', { key: p.start, className: 'hit', x: x(i) - 250 / Math.max(1, points.length - 1),
              width: 500 / Math.max(1, points.length - 1), height: 166, onPointerEnter: () => setHovered(p.start) }))),
          active >= 0 ? tooltip(points[active]) : null,
          [0, 1, 2, 3, 4].map((i) => h('span', { key: i, className: 'mgo-y', style: { top: i * 25 + '%' } },
            !high ? '—' : cost ? money(max * (4 - i) / 4, currency) : shortTokens(Math.round(max * (4 - i) / 4)))),
          Array.from({ length: ticks }, (_, j) => h('span', { key: j, className: 'mgo-x', style: { left: x(tick(j)) / 5 + '%' } }, name(points[tick(j)])))));
    }


    // Group the Host's retained days into Monday-first weeks before adding calendar placeholders.
    function activityGrid(days, bounds, mode) {
      const weeks = [];
      let [tokens, calls] = [0, 0];
      for (let i = 0; i < days.length; i += 7) {
        if (mode !== 'cumulative') [tokens, calls] = [0, 0];
        const week = days.slice(i, i + 7).map((row) => {
          const blank = row.future || row.day < bounds.min || row.day > bounds.max;
          if (!blank) { tokens += row.tokens; calls += row.calls; }
          return { day: row.day, blank, sessions: row.sessions, ...(mode === 'daily' ? { tokens: row.tokens, calls: row.calls } : { tokens, calls }) };
        });
        const kept = week.filter((d) => !d.blank);
        if (kept.length) weeks.push(mode === 'weekly' ? [{ day: `${kept[0].day} – ${kept.at(-1).day}`, tokens, calls }] : week);
      }
      return weeks;
    }

    // Lay out the last twelve calendar months. UTC arithmetic preserves the Host's local date keys across DST.
    // Only the trailing weeks contain records. Earlier cells are placeholders, never zero usage.
    function activityCalendar(through, t) {
      const end = new Date(through);
      const start = new Date(end);
      start.setUTCMonth(start.getUTCMonth() - 11, 1);
      const offset = (start.getUTCDay() + 6) % 7;
      const column = (date) => 1 + Math.floor(((date - start) / 86400000 + offset) / 7);
      const format = new Intl.DateTimeFormat(t === ZH ? 'zh-CN' : 'en', { month: 'short', timeZone: 'UTC' });
      const months = Array.from({ length: 12 }, (_, i) => {
        const date = new Date(start);
        date.setUTCMonth(date.getUTCMonth() + i);
        return { name: format.format(date), column: column(date) };
      });
      return { months, columns: column(end), offset };
    }

    function Activity({ t, days, bounds, onDay, day }) {
      const [mode, setMode] = useState('daily');
      const sessions = mode === 'sessions';
      const field = sessions ? 'sessions' : 'tokens';
      const weeks = activityGrid(days, bounds, sessions ? 'daily' : mode);
      const pickable = onDay && mode !== 'weekly';
      const cells = weeks.flat().filter((d) => !d.blank);
      const kept = days.filter((d) => !d.future && d.day >= bounds.min && d.day <= bounds.max);
      const max = Math.max(0, ...cells.map((d) => d[field]));
      const level = (n) => n ? Math.min(4, Math.ceil(4 * Math.sqrt(n / max))) : 0;
      const step = (event) => {
        const stride = mode === 'weekly' ? 1 : 7;
        const by = { ArrowRight: stride, ArrowLeft: -stride, ArrowUp: -1, ArrowDown: 1 }[event.key];
        if (!by) return;
        const available = Array.from(event.currentTarget.querySelectorAll('[tabindex]'));
        const next = available[available.indexOf(event.target) + by];
        if (next) { event.preventDefault(); next.focus(); }
      };
      const cell = (d) => {
        if (d.blank) return h('span', { key: d.day, 'aria-hidden': true, className: d.day < bounds.min ? 'mgo-heat-day missing' : undefined });
        const label = [d.day, onDay && mode !== 'weekly' ? t.insight.sessionsN(d.sessions) : null, `${d.tokens.toLocaleString()} ${t.usageTokens}`, t.usageCallsN(d.calls)].filter(Boolean).join(' · ');
        const props = { key: d.day, className: `mgo-heat-day l${level(d[field])}`, 'aria-label': label, tabIndex: d === cells.at(-1) ? 0 : -1 };
        return pickable ? h('button', { ...props, type: 'button', 'aria-pressed': day === d.day, onClick: () => onDay(d.day) }) : h('span', { ...props, role: 'img' });
      };
      const title = onDay ? t.insight.activity : t.usageActivity;
      const modes = t.activityModes(weeks.length);
      if (onDay) { modes.daily = t.insight.daily; modes.sessions = t.insight.dailySessions; }
      const { months, columns, offset } = activityCalendar(bounds.max, t);
      const periodId = onDay ? 'mgo-insight-period' : 'mgo-activity-period';
      const missing = weeks.length ? Array.from({ length: columns - weeks.length }, (_, i) =>
        h('div', { key: i, className: 'mgo-heat-week', 'aria-hidden': true, title: t.activityMissing },
          Array.from({ length: mode === 'weekly' ? 1 : 7 }, (_, day) =>
            h('span', { key: day, className: i === 0 && day < offset && mode !== 'weekly' ? undefined : 'mgo-heat-day missing' })))) : null;
      return h('section', { className: 'mgo-box mgo-box-activity', 'data-insight': onDay ? 'activity' : undefined },
        h('div', { className: 'mgo-section-head' },
          h('div', { className: 'mgo-stat-title mgo-grow' },
            h('h3', { className: 'mgo-box-title' }, title),
            kept.length ? h(InfoTip, { label: title, id: periodId }, t.activityPeriod(weeks.length, kept[0].day, kept.at(-1).day, sessions)) : null,
            pickable ? h('span', { className: 'mgo-note' }, t.insight.dayHint) : null),
          h('div', { className: 'mgo-activity-modes', role: 'group', 'aria-label': title },
            Object.entries(modes).map(([id, name]) => h('button', { type: 'button', key: id, 'aria-pressed': mode === id, onClick: () => setMode(id) }, name)))),
        weeks.length ? h('div', { className: 'mgo-activity', style: { '--weeks': columns } },
          h('div', { className: 'mgo-heat', role: 'group', 'aria-label': modes[mode], 'aria-describedby': periodId, onKeyDown: step },
            missing, weeks.map((week) => h('div', { className: 'mgo-heat-week', key: week[0].day }, week.map(cell)))),
          h('div', { className: 'mgo-months', 'aria-hidden': true },
            months.map(({ name, column }, i) => h('span', { key: column, style: { gridColumn: i === months.length - 1 ? -2 : column } }, name)))) : h('p', { className: 'mgo-note' }, t.usageNone));
    }

    // The input classes (lib/breakdown.js INPUT_PARTS).
    const INPUT_KEYS = ['sp', 'td', 'um', 'sk', 'ij', 'tr', 'th', 'ar', 'un'];
    // A tip for the largest class, only for classes the user can act on and only when it takes this much of the input.
    const TIP_SHARE = 0.3;

    /**
     * Whole units for parts that add up to `units` (largest remainder): each
     * part gets its floor, and the units left go to the largest fractions, so
     * the figures shown add up to the total shown.
     */
    const apportion = (values, units) => {
      const sum = values.reduce((a, b) => a + b, 0);
      if (!(sum > 0) || !(units > 0)) return values.map(() => 0);
      const exact = values.map((v) => (v / sum) * units);
      const out = exact.map(Math.floor);
      let left = units - out.reduce((a, b) => a + b, 0);
      const order = exact.map((v, i) => [v - out[i], i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]);
      for (const [, i] of order) { if (left <= 0) break; out[i] += 1; left -= 1; }
      return out;
    };
    /**
     * Shares in tenths of a percent that add up to 100%, as shown: 61%, 0.6%,
     * and 0% for a sliver too small to get a tenth (its true share goes in
     * `exact`, for a tooltip). `units` are the tenths, for judging ties as shown.
     */
    const shareView = (values) => {
      const sum = values.reduce((a, b) => a + b, 0);
      const units = apportion(values, 1000);
      const text = (u) => `${u % 10 ? (u / 10).toFixed(1) : u / 10}%`;
      return { units, parts: units.map(text), exact: values.map((v) => (sum > 0 ? `${+((v / sum) * 100).toPrecision(2)}%` : '0%')) };
    };
    /** Token counts in one unit, the total's, rounded so they add up to the total shown; a sliver shows its allocated 0. */
    const tokenTexts = (values, total) => {
      const [unit, suffix, digits] = total >= 1e9 ? [1e9, 'B', 2] : total >= 1e6 ? [1e6, 'M', 2] : total >= 1e4 ? [1e3, 'K', 1] : [1, '', 0];
      const step = unit / 10 ** digits;
      const text = (u) => (unit === 1 ? u.toLocaleString() : `${+(u * step / unit).toFixed(digits)}${suffix}`);
      const units = Math.round(total / step);
      return { total: text(units), parts: apportion(values, units).map(text) };
    };
    const COST_UNITS = 1e8; // lib/usage.js COMPARE_UNITS
    /**
     * Amounts from a total in fixed point (`totalUnits`, 10⁻⁸ of the currency, as
     * the host added the stored costs): the total rounded half up to 4 places
     * under 1 (else 2), then spread over the classes by their weights so the parts
     * add up to it. Nothing is $0; a positive amount below the precision reads
     * "<$0.0001" on its own line only, with no additional sign.
     */
    const moneyView = (weights, totalUnits, currency) => {
      const digits = totalUnits < COST_UNITS ? 4 : 2;
      const div = 10 ** (8 - digits);
      const units = Math.floor((totalUnits + div / 2) / div);
      const sym = SYMBOLS[currency];
      const fixed = (u) => { const n = (u / 10 ** digits).toFixed(digits); return sym ? `${sym}${n}` : `${n} ${currency}`; };
      const zero = sym ? `${sym}0` : `0 ${currency}`;
      const show = (u, positive) => (u ? fixed(u) : positive ? `<${fixed(1)}` : zero);
      return { total: show(units, totalUnits > 0), parts: apportion(weights, units).map((u, i) => show(u, weights[i] > 0)) };
    };
    /** A share on its own (not one of parts to add up): a real sliver is "<0.1%", never 0.0%. */
    const fraction = (x) => (x > 0 && x < 0.0005 ? '<0.1%' : percent(x));

    /**
     * Allocate input tokens and recorded costs across sources, preserving totals
     * after rounding. Keep incomplete coverage visible even with the tooltip closed.
     */
    function InputsBox({ t, inputs, currency, session }) {
      const shell = (info, ...body) => h('section', { key: 'inputs', className: 'mgo-box mgo-box-inputs' },
        h('div', { className: 'mgo-input-head' },
          h('div', null, h('h3', { className: 'mgo-box-title' }, t.inputsTitle), info),
          info ? h('span', { className: 'mgo-note' }, t.usageCovered(inputs.calls, inputs.calls + (inputs.uncovered ?? 0))) : null,
          info && !session ? h('span', { className: 'mgo-note' }, t.inputsCache(fraction((inputs.cacheRead ?? 0) / inputs.input))) : null),
        ...body);
      if (!inputs?.calls || !(inputs.input > 0)) return shell(null, h('p', { className: 'mgo-note' }, session ? t.inputsNoneSession : t.inputsNone));
      const costCalls = inputs.costCalls ?? 0;
      const page = currency ?? 'USD';
      const rows = INPUT_KEYS.filter((key) => inputs.tokens?.[key] > 0).map((key) => ({ key, tokens: inputs.tokens[key], share: inputs.tokens[key] / inputs.input, cost: inputs.cost?.[key] }))
        .sort((a, b) => b.tokens - a.tokens);
      const shares = shareView(rows.map((row) => row.tokens));
      const tokens = tokenTexts(rows.map((row) => row.tokens), inputs.input);
      const totalUnits = Number.isSafeInteger(inputs.costUnits) ? inputs.costUnits : Math.round(rows.reduce((a, row) => a + (row.cost ?? 0), 0) * COST_UNITS);
      const money = costCalls ? moneyView(rows.map((row) => row.cost ?? 0), totalUnits, page) : undefined;
      const partly = costCalls > 0 && costCalls < inputs.calls;
      // One tip, for a largest class that is the largest as shown: a tie in the shares shown gets none.
      const top = rows[0];
      const tie = rows.length > 1 && shares.units[1] >= shares.units[0];
      const tip = top && top.share >= TIP_SHARE && !tie ? t.inputTips[top.key] : undefined;
      const costNote = !costCalls ? (inputs.otherCurrency ? t.inputsNoCostCurrency(page) : t.inputsNoCost) : partly ? t.inputsCostPartly(inputs.calls, costCalls, page) : null;
      const info = h(InfoTip, { label: t.inputsTitle, id: session ? 'mgo-session-input-method' : 'mgo-input-method' },
        session && inputs.uncovered ? h('span', null, t.inputsSessionCache(inputs.calls, fraction((inputs.cacheRead ?? 0) / inputs.input))) : null,
        h('span', null, t.inputsSince(localDay(inputs.since))),
        h('span', null, t.inputsMethod),
        h('span', null, t.inputsPricing),
        tip ? h('span', { className: 'mgo-input-tip' }, tip) : null);
      return shell(info,
        costNote ? h('p', { className: 'mgo-note' }, costNote) : null,
        h('table', { className: 'mgo-input-table', 'aria-label': t.inputsTitle },
          h('thead', null, h('tr', null,
            h('th', { scope: 'col' }, t.inputsSource),
            h('th', { scope: 'col' }, t.inputsShare),
            h('th', { scope: 'col' }, t.inputsTokens),
            money ? h('th', { scope: 'col' }, partly ? t.inputsSubtotal : t.usageCost) : null)),
          h('tbody', null, rows.map((row, i) => h('tr', { key: row.key },
            h('th', { scope: 'row', title: t.inputHints[row.key] }, t.inputNames[row.key]),
            h('td', null, h('div', { className: 'mgo-input-share', title: shares.exact[i] },
              h('span', { className: 'mgo-share', 'aria-hidden': true }, h('span', { style: { width: `${row.share * 100}%`, minWidth: '1px' } })),
              h('span', null, shares.parts[i]))),
            h('td', { title: Math.round(row.tokens).toLocaleString() }, tokens.parts[i]),
            money ? h('td', null, row.cost === undefined ? '—' : money.parts[i]) : null))),
          h('tfoot', null, h('tr', null,
            h('th', { scope: 'row' }, t.inputsTotal), h('td', null, '100%'),
            h('td', { title: inputs.input.toLocaleString() }, tokens.total),
            money ? h('td', null, money.total) : null))));
    }

    const shareBar = (share) => h('div', { className: 'mgo-input-share' },
      h('span', { className: 'mgo-share', 'aria-hidden': true }, h('span', { style: { width: `${(share ?? 0) * 100}%` } })),
      h('span', null, fraction(share)));

    // One header per column on desktop. Narrow panels repeat the labels beside the values.
    function StatsTable({ label, columns, rows }) {
      return h('table', { className: 'mgo-stats-table', 'aria-label': label },
        h('thead', null, h('tr', null, columns.map((name) => h('th', { key: name, scope: 'col' }, name)))),
        h('tbody', null, rows.map(({ key, name, values }) => h('tr', { key },
          h('th', { scope: 'row' }, name),
          values.map((value, i) => h('td', { key: columns[i + 1], 'data-label': columns[i + 1] }, value))))));
    }

    function PhasesView({ t, timing }) {
      const phases = timing.phases;
      if (!phases?.calls || !(phases.total > 0)) return null;
      const keys = ['wait', 'reasoning', 'text', 'toolArgs', 'other'].filter((key) => phases[key] > 0);
      const shares = shareView(keys.map((key) => phases[key]));
      const reasoned = phases.reasoningTokens ?? timing.reasoningTokens;
      return h('div', { className: 'mgo-phases' },
        h('div', { className: 'mgo-stat-title' },
          h('h4', null, t.phasesTitle),
          h(InfoTip, { label: t.phasesTitle, id: 'mgo-phase-note' },
            h('span', null, t.phasesNote(phases.calls)),
            reasoned?.calls ? h('span', null, t.phasesReasoning(reasoned.calls, shortTokens(reasoned.tokens))) : null)),
        h('div', { className: 'mgo-phase-bar', 'aria-hidden': true },
          keys.map((key, i) => h('span', { key, className: `mgo-ph-${key}`, title: `${t.phaseNames[key]} ${shares.parts[i]} · ${duration(phases[key])}`, style: { width: `${(phases[key] / phases.total) * 100}%` } }))),
        h('div', { className: 'mgo-legend' }, keys.map((key, i) => h('span', { key, className: 'mgo-legend-item', title: `${duration(phases[key])} · ${shares.exact[i]}` },
          h('span', { className: `mgo-swatch mgo-ph-${key}`, 'aria-hidden': true }), t.phaseNames[key], ' ', h('strong', null, shares.parts[i])))));
    }

    function Performance({ t, timing, models }) {
      const metric = (label, value) => h('div', null, h('span', { className: 'mgo-note' }, label), h('strong', null, value));
      return h('section', { className: 'mgo-box mgo-box-timing' },
        h('div', { className: 'mgo-section-head' },
          h('div', { className: 'mgo-stat-title mgo-grow' },
            h('h3', { className: 'mgo-box-title' }, t.usageTiming),
            h(InfoTip, { label: t.usageTiming, id: 'mgo-timing-note' },
              h('span', null, t.usageTimingNote),
              timing.firstP50 != null ? h('span', null, `${t.usageFirstRange} P50 ${duration(timing.firstP50)} · P95 ${duration(timing.firstP95)}`) : null,
              timing.calls ? h('span', null, t.usageFailSub(timing.failed, timing.aborted)) : null,
              timing.untimed ? h('span', null, t.usageUntimed(timing.untimed)) : null)),
          h('span', { className: 'mgo-note' }, t.usageCovered(timing.calls, timing.calls + (timing.untimed ?? 0)))),
        timing.calls ? h('div', { className: 'mgo-metrics' },
          metric(t.usageFirst, duration(timing.firstAvg)), metric(t.usageTotal, duration(timing.totalAvg)),
          metric(t.usageSpeed, speedText(timing.speed)), metric(t.usageFail, percent(timing.failRate)))
          : h('p', { className: 'mgo-note' }, t.usageTimingNone),
        h(PhasesView, { t, timing }),
        models?.length ? h('div', { className: 'mgo-performance' },
          h('h4', null, t.usageTimingModels),
          h(StatsTable, {
            label: t.usageTimingModels,
            columns: [t.usageColModel, t.usageColFirstAvg, t.usageColFirstP50, t.usageColFirstP95, t.usageSpeed, t.usageFail, t.usageColCalls],
            rows: models.map((row) => ({
              key: row.model,
              name: h('span', { className: 'mgo-stat-name' }, h(Logo, { family: familyOf(row.model), id: row.model, size: 19 }), h('span', { className: 'mgo-ellipsis', title: row.model }, row.model)),
              values: [duration(row.firstAvg), duration(row.firstP50), duration(row.firstP95), speedText(row.speed), percent(row.failRate), row.calls.toLocaleString()],
            })),
          })) : null);
    }

    const RECENT_PREVIEW = 15;
    function UsageBoard({ t, call, newSession, onCleared, onModels, connected }) {
      const [recentExpanded, setRecentExpanded] = useState(false);
      const [range, setRange] = useState('7d');
      const [groupBy, setGroupBy] = useState('family');
      const [span, setSpan] = useState({ from: localDay(daysBack(6)), to: localDay(Date.now()) });
      const [outside, setOutside] = useState(false);
      const [metric, setMetric] = useState('tokens');
      const [version, setVersion] = useState(0);
      const [state, setState] = useState({ busy: true });
      const [confirming, setConfirming] = useState(false);
      const [cleared, setCleared] = useState(false);
      const [clearFailed, setClearFailed] = useState(undefined);
      const turn = useRef(0);
      const sessionOf = useSessionRows();
      useEffect(() => { setRecentExpanded(false); }, [range, span.from, span.to]);
      useEffect(() => {
        if (!call) return undefined;
        const mine = turn.current += 1;
        setState((was) => ({ ...was, busy: true, error: undefined }));
        call('usage', range === 'custom' ? { range, from: span.from, to: span.to } : { range }).then(
          (value) => { if (mine === turn.current) setState({ busy: false, value }); },
          (error) => { if (mine === turn.current) setState({ busy: false, error }); },
        );
        return () => { turn.current += 1; };
      }, [range, span.from, span.to, version, Boolean(call)]);
      const data = state.value;
      const currency = data?.currency ?? 'USD';
      const ranges = [['today', t.rangeToday], ['7d', t.range7d], ['30d', t.range30d], ['all', t.rangeAll], ['custom', t.rangeCustom]];
      const retention = data?.retentionDays ?? RETENTION_DAYS;
      const bounds = data?.bounds ?? { min: localDay(daysBack(retention - 1)), max: localDay(Date.now()) };
      // Days past retention are not offered; one typed in anyway is refused and the reason shown.
      const pickDay = (end) => (event) => {
        const day = event?.target?.value;
        if (!day) return;
        if (day < bounds.min || day > bounds.max) { setOutside(true); return; }
        setOutside(false);
        setSpan((was) => {
          const next = { ...was, [end]: day };
          // An end that passes the other moves both to the chosen day.
          return next.from > next.to ? { from: day, to: day } : next;
        });
      };
      const dateField = (end, label) => h('label', { className: 'mgo-date-field' },
        h('span', { className: 'mgo-note' }, label),
        h('input', { type: 'date', className: 'mgo-input mgo-date', 'aria-label': label, min: bounds.min, max: bounds.max, value: span[end], required: true, onChange: pickDay(end) }));
      const customRow = range === 'custom' ? h('div', { key: 'custom', className: 'mgo-custom' },
        h('div', { className: 'mgo-row' }, dateField('from', t.usageFrom), h('span', { className: 'mgo-dim', 'aria-hidden': true }, '—'), dateField('to', t.usageTo)),
        h('p', { className: outside ? 'mgo-msg bad' : 'mgo-note', role: outside ? 'alert' : undefined }, outside ? t.usageCustomOut(bounds.min, bounds.max) : t.usageCustomNote(retention, bounds.min))) : null;

      const head = h('header', { key: 'head', className: 'mgo-usage-head' },
        h('h3', { className: 'mgo-grow mgo-overview', title: t.usageIntro }, t.overview),
        h('div', { className: 'mgo-row' },
          h('div', { className: 'mgo-row', role: 'group', 'aria-label': t.usageRange }, ranges.map(([id, name]) => h('button', { key: id, type: 'button', className: 'mgo-pill', 'aria-pressed': range === id, onClick: () => setRange(id) }, name))),
          h('button', { type: 'button', className: 'mgo-btn', disabled: state.busy, onClick: () => setVersion((n) => n + 1) }, state.busy ? t.loading : t.usageRefresh)));
      const note = [h('p', { key: 'note', className: 'mgo-notice info', role: 'note' }, t.usageNote),
        data?.unwritten ? h('p', { key: 'unwritten', className: 'mgo-notice', role: 'status' }, t.usageUnwritten(data.unwritten)) : null];
      const saving = h('p', { key: 'saving', className: 'mgo-note' }, t.costSaving);
      if (!data) return [head, customRow, note, h(Pending, { key: 'wait', t, state })];
      if (!data.enabled) return [head, h('p', { key: 'off', className: 'mgo-notice' }, t.usageOff)];

      const est = h('span', { className: 'mgo-est' }, t.usageEst);
      const box = (key, title, extra, ...body) => h('section', { key, className: `mgo-box mgo-box-${key}` }, h('div', { className: 'mgo-section-head' }, h('h3', { className: 'mgo-box-title mgo-grow' }, title), extra), ...body);
      const foot = h('footer', { key: 'foot', className: 'mgo-cost-section' },
        h('div', { className: 'mgo-stat-title' },
          h('p', { className: 'mgo-note' }, t.usageKept(data.kept, data.retentionDays)),
          h(InfoTip, { label: t.usageFieldsTitle, id: 'mgo-record-fields' }, t.usageFields)),
        data.file ? h('p', { className: 'mgo-note' }, `${t.usageFile} `, h('span', { className: 'mgo-path' }, data.file)) : null,
        cleared && data.kept ? h('p', { className: 'mgo-msg ok', role: 'status' }, t.usageCleared) : null,
        clearFailed ? h('p', { className: 'mgo-msg bad', role: 'alert' }, t.usageClearFailed(clearFailed)) : null,
        data.kept ? h('div', { className: 'mgo-row' },
          confirming
            ? [h('button', { key: 'yes', type: 'button', className: 'mgo-btn danger', onClick: () => { setConfirming(false); setClearFailed(undefined); void call('usageClear').then((value) => { onCleared?.(); if (value?.cleared === false && value.problem) { setClearFailed(value.problem.code); setVersion((n) => n + 1); return; } setCleared(true); setVersion((n) => n + 1); }, (error) => setClearFailed(String(error?.code ?? 'FAILED'))); } }, t.usageClearSure),
              h('button', { key: 'no', type: 'button', className: 'mgo-btn', onClick: () => setConfirming(false) }, t.usageClearCancel)]
            : h('button', { type: 'button', className: 'mgo-btn danger', onClick: () => { setCleared(false); setConfirming(true); } }, t.usageClear)) : null);

      // No history differs from an empty date range: only the former needs onboarding.
      if (!data.kept) return h('div', { className: 'mgo-welcome' },
        h(Scene), h('h3', { role: 'status' }, cleared ? t.usageCleared : connected ? t.welcome : t.usageNone),
        h('p', null, connected ? [t.startHint, h('br', { key: 'break' })] : null, t.usageHelp),
        h('div', { className: 'mgo-row' },
          connected && typeof newSession === 'function' ? h('button', { type: 'button', className: 'mgo-btn primary', onClick: () => newSession() }, t.usageNewSession) : null,
          h('button', { type: 'button', className: 'mgo-btn', onClick: onModels }, t.choose, glyph(15, 'M2 8h12M9 3l5 5-5 5')),
          h('button', { type: 'button', className: 'mgo-btn quiet', disabled: state.busy, onClick: () => setVersion((n) => n + 1) }, t.usageRefresh)),
        data.unwritten ? h('p', { role: 'status' }, t.usageUnwritten(data.unwritten)) : null);

      const sum = data.total;
      const unpriced = noPrice(sum);
      // Prices out of reach: the calls without a saved estimate wait for the catalog, whatever their model.
      const down = data.catalog === 'unavailable';
      const chartMetric = unpriced ? 'tokens' : metric;
      const tokenPart = (label, value) => h('span', { className: 'mgo-token-part' }, label, ' ', shortTokens(value));
      const tokensSub = h('span', null,
        tokenPart(t.usageInput, sum.input), ' · ', tokenPart(t.usageOutput, sum.output),
        h('br'), tokenPart(t.usageCacheRead, sum.cacheRead),
        sum.cacheWrite ? ' · ' : null, sum.cacheWrite ? tokenPart(t.usageCacheWrite, sum.cacheWrite) : null);
      const nothing = h('p', { className: 'mgo-note' }, t.usageNone);
      const whole = data.shareBy === 'cost' ? sum.cost : sum.tokens;
      const shareOf = (row) => (whole ? (data.shareBy === 'cost' ? row.cost : row.tokens) / whole : 0);
      const merge = (rows, keyOf) => {
        const groups = new Map();
        for (const row of rows) {
          const key = keyOf(row);
          const group = groups.get(key) ?? groups.set(key, { key, calls: 0, tokens: 0, cost: 0, unpriced: 0, sessions: 0 }).get(key);
          group.calls += row.calls; group.tokens += row.tokens; group.cost += row.cost; group.unpriced += row.unpriced; group.sessions += 1;
        }
        return [...groups.values()].sort((a, b) => (b.cost - a.cost) || (b.tokens - a.tokens));
      };
      const dimensions = { family: t.usageVendors, model: t.usageModels, project: t.usageProjects };
      const groups = groupBy === 'model' ? data.byModel : groupBy === 'family'
        ? merge(data.byModel, (row) => familyOf(row.model).key)
        : merge(data.bySession, (row) => {
          const cwd = row.sessionId && sessionOf(row.sessionId)?.cwd;
          return cwd ? folderName(cwd) : '';
        }).slice(0, 8);
      const distribution = box('distribution', t.usageDistribution,
        h('div', { className: 'mgo-row', role: 'group', 'aria-label': t.usageDistribution },
          Object.entries(dimensions).map(([key, name]) => h('button', { type: 'button', key, className: 'mgo-pill', 'aria-pressed': key === groupBy, onClick: () => setGroupBy(key) }, name))),
        groups.length ? h(StatsTable, {
          label: t.usageDistribution,
          columns: [dimensions[groupBy], t.usageShare(data.shareBy), t.usageColCalls, t.usageTokens, t.usageCost],
          rows: groups.map((row) => {
            const family = groupBy === 'model' ? familyOf(row.model) : FAMILIES.find((f) => f.key === row.key) ?? OTHER;
            const name = groupBy === 'project' ? row.key || t.usageNoProject : groupBy === 'model' ? row.model : familyName(t, family);
            const share = data.shareBy === 'cost' && noPrice(row) ? undefined : shareOf(row);
            return {
              key: row.model ?? row.key,
              name: h('span', { className: 'mgo-stat-name' },
                groupBy === 'project' ? glyph(17, 'M1 4a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1Z') : h(Logo, { family, id: name, size: 21 }),
                h('strong', { className: 'mgo-ellipsis', title: name }, name)),
              values: [
                shareBar(share),
                row.calls.toLocaleString(), shortTokens(row.tokens), h(Amount, { t, value: costOf(row), currency }),
              ],
            };
          }),
        }) : nothing);
      const tile = (label, value, sub, wide, field) => {
        return h('div', { className: `mgo-glass mgo-tile${wide ? ' wide' : ''}` },
          h('div', { className: 'mgo-label', title: label }, label),
          h('div', { className: 'mgo-big' }, value, field ? h(Spark, { field, points: data.series.points }) : null),
          h('div', { className: 'mgo-note' }, sub));
      };
      const tags = (row) => [
        row.tier ? h('span', { key: 'tier', className: 'mgo-tag plain' }, (t === ZH ? row.tier : row.tierEn) || row.tier) : null,
        row.peak ? h('span', { key: 'peak', className: 'mgo-tag plain' }, `${t.costPeak} ${(t === ZH ? row.peak : row.peakEn) || row.peak}`) : null,
        row.purpose ? h('span', { key: 'purpose', className: 'mgo-tag plain' }, t.usagePurpose[row.purpose] ?? row.purpose) : null,
      ];
      const rule = (label, r) => h('li', { className: 'mgo-rule' },
        h('div', { className: 'mgo-grow' }, h('strong', null, label), h('div', { className: 'mgo-note' }, t.usageCallsN(r.calls))),
        // Calls without a price have no extra to show: none priced is "—", some priced say how many were left out.
        h('div', { className: 'mgo-right' }, r.calls && r.unpriced !== r.calls ? h(Amount, { t, value: r.extra, currency }) : '—',
          r.calls ? h('div', { className: 'mgo-note' }, r.unpriced === r.calls ? t.usageExtraNone(r.unpriced) : r.unpriced ? `${t.usageExtra} · ${t.usageUnpricedShort(r.unpriced)}` : t.usageExtra) : null));
      const recent = recentExpanded ? data.recent : data.recent.slice(0, RECENT_PREVIEW);
      const remaining = data.recent.length - RECENT_PREVIEW;
      const sessionsShown = data.bySession.slice(0, 8);
      const sessionBox = box('sessions', t.usageSessions,
        h('span', { className: 'mgo-note' }, [data.sessionCount > sessionsShown.length ? t.usageSessionsOf(sessionsShown.length, data.sessionCount) : null, t.usageSessionsScope].filter(Boolean).join(' · ')),
        sessionsShown.length ? h(StatsTable, {
          label: t.usageSessions,
          columns: [t.usageSessionsN, t.usageLast, t.usageColCalls, t.usageTokens, t.usageCost],
          rows: sessionsShown.map((row) => {
            const known = row.sessionId ? sessionOf(row.sessionId) : undefined;
            const name = row.sessionId ? known?.title || t.usageUntitled : t.usageNoSession;
            const folder = known?.cwd && folderName(known.cwd);
            return {
              key: row.sessionId ?? '-',
              name: h('div', null, h('strong', { className: 'mgo-ellipsis', title: name }, name),
                folder ? h('div', { className: 'mgo-note mgo-ellipsis', title: folder }, folder) : null),
              values: [when(t, row.last), row.calls.toLocaleString(), shortTokens(row.tokens),
                h('div', null, h(Amount, { t, value: costOf(row), currency }),
                  row.vsOfficial?.calls ? h('div', { className: 'mgo-note' }, savingLine(t, row.vsOfficial.saved, currency)) : null)],
            };
          }),
        }) : nothing);
      const latency = (row) => (row.durationMs === undefined ? h('span', { className: 'mgo-dim' }, '—') : h('span', { className: 'mgo-cell-model', title: t.usageLatencyTitle(duration(row.firstMs), duration(row.durationMs)) },
        h('span', null, `${duration(row.firstMs)} / ${duration(row.durationMs)}`),
        row.outcome ? h('span', { className: `mgo-tag ${row.outcome === 'error' ? 'bad' : 'plain'}` }, t.usageOutcome[row.outcome] ?? row.outcome) : null));

      return [
        head,
        customRow,

        h('div', { key: 'hero', className: 'mgo-hero mgo-usage-hero' },
          h('div', { className: data.vsOfficial ? 'mgo-usage-tiles six' : 'mgo-usage-tiles' },
            // Not one call with a price: what was used leads, and no amount is made up for the rest.
            ...(unpriced ? [
              tile(t.usageTokens, shortTokens(sum.tokens), tokensSub, true, 'tokens'),
              tile(t.usageColCalls, sum.calls.toLocaleString(), t.sessionCount(sum.sessions), false, 'calls'),
              tile(t.usageHit, percent(sum.hitRate), t.usageHitSub, false, 'hitRate'),
              tile(t.usageCost, down ? t.usageNoEstimate : t.usageNoPrice, h(NoPriceNote, { t, rows: down ? [] : data.byModel, down })),
              tile(t.usageSaved, '—', t.usageSavedNone),
              data.vsOfficial ? tile(t.usageVsOfficial, '—', t.usageVsOfficialNone) : null,
            ] : [
              // The saving against official prices leads; dearer is said as such, and nothing to compare is "—", never $0.
              data.vsOfficial ? saveTile(t, data.vsOfficial, currency) : null,
              tile(t.usageCost, h(Amount, { t, value: costOf(sum), currency }), down && sum.unpriced ? t.usageUnpricedDown(sum.unpriced) : t.usageCostSub(sum.unpriced), !data.vsOfficial, 'cost'),
              tile(t.usageTokens, shortTokens(sum.tokens), tokensSub, false, 'tokens'),
              tile(t.usageColCalls, sum.calls.toLocaleString(), t.sessionCount(sum.sessions), false, 'calls'),
              tile(t.usageHit, percent(sum.hitRate), t.usageHitSub, false, 'hitRate'),
              // Without the current price there is no saving to work out: "—", or how many were left out.
              sum.cacheCalls && sum.savedUnknown === sum.cacheCalls
                ? tile(t.usageSaved, '—', t.usageSavedNoNow)
                : tile(t.usageSaved, h(Amount, { t, value: sum.saved, currency }), sum.savedUnknown ? `${t.usageSavedSub} · ${t.usageSavedSome(sum.savedUnknown)}` : t.usageSavedSub),
            ])),
          unpriced ? hitFact(t, sum) : null),
        h(Activity, { key: 'activity', t, days: data.activity ?? [], bounds }),
        h('div', { key: 'row1', className: 'mgo-usage-grid' },
          box('chart', t.trend,
            // Nothing to chart by cost when no call has a price.
            unpriced ? null : h('div', { className: 'mgo-row', role: 'group', 'aria-label': t.usageChart },
              h('button', { type: 'button', className: 'mgo-pill', 'aria-pressed': metric === 'tokens', onClick: () => setMetric('tokens') }, t.usageChartTokens),
              h('button', { type: 'button', className: 'mgo-pill', 'aria-pressed': metric === 'cost', onClick: () => setMetric('cost') }, t.usageChartCost)),
            h(UsageChart, { t, series: data.series, metric: chartMetric, currency }), chartMetric === 'cost' ? est : null),
          h(ModelMix, { key: 'mix', data, t, currency })),
        box('recent', t.usageRecent, est,
          recent.length ? h('div', { className: 'mgo-table-wrap' }, h('table', { className: 'mgo-table' },
            h('thead', null, h('tr', null, [t.usageColTime, t.usageColModel, t.usageInput, t.usageCacheRead, t.usageCacheWrite, t.usageOutput, t.usageColLatency, t.usageColCost].map((name) => h('th', { key: name, scope: 'col' }, name)))),
            h('tbody', { id: 'mgo-recent-calls' }, recent.map((row, i) => h('tr', { key: `${row.time}-${i}` },
              h('td', null, when(t, row.time)),
              h('td', null, h('span', { className: 'mgo-cell-model' }, h(Logo, { family: familyOf(row.model), id: row.model, size: 18 }), h('span', null, row.model), tags(row))),
              h('td', null, row.input.toLocaleString()),
              h('td', null, row.cacheRead.toLocaleString()),
              h('td', null, row.cacheWrite.toLocaleString()),
              h('td', null, row.output.toLocaleString()),
              h('td', null, latency(row)),
              h('td', null, row.cost === undefined ? h('span', { className: 'mgo-dim' }, t.costNoPrice) : h(Amount, { t, value: row.cost, currency }))))))) : nothing,
          remaining > 0 ? h('button', {
            type: 'button', className: 'mgo-link mgo-recent-toggle', 'aria-controls': 'mgo-recent-calls', 'aria-expanded': recentExpanded,
            onClick: () => setRecentExpanded((open) => !open),
          }, recentExpanded ? t.usageRecentLess : t.usageRecentMore(remaining), glyph(13, 'M3 6l5 5 5-5')) : null),
        note,
        h('details', { key: 'detail', className: 'mgo-details' }, h('summary', null, t.moreStats),
          h('div', { className: 'mgo-stack' },
            h(InputsBox, { t, inputs: data.inputs, currency }),
            data.timing ? h(Performance, { key: 'timing', t, timing: data.timing, models: data.timingByModel }) : null,
            distribution,
            box('rules', t.usageRules, null,
              data.rules.tier.calls || data.rules.peak.calls
                ? h('ul', { className: 'mgo-rules' }, rule(t.usageTierCalls, data.rules.tier), rule(t.usagePeakCalls, data.rules.peak))
                : h('p', { className: 'mgo-note' }, !sum.calls ? t.usageNone : unpriced ? t.usageRulesNoPrice : sum.unpriced ? t.usageRulesSome(sum.unpriced) : t.usageRulesNone)),
            sessionBox,
          )),
        foot,
        saving,
      ];
    }

    /** The sidebar's "ModelGo" page in the main column: the same page as under Plugins. */
    // ------------------------------------------------------ the Insight tab
    // Every session on this computer, whatever its provider (lib/insight-summary.js).
    //
    // Portions adapted from dsh-context 0.100.0 (https://github.com/bowenliang123/dsh-context, Apache-2.0, see
    // LICENSE-dsh-context). Modified by ModelGo: the layout, the sections and what can be done in each follow its
    // pages; the components are rewritten without its build step, host services and styles, draw this plugin's own
    // figures, show amounts only from checked official prices, and leave out its balance, price list, recommendations,
    // settings and `/context` command.
    const about = (n, currency) => `≈ ${money(n, currency)}`;
    /** A long time as people read it: 840 ms, 12.5 s, 3 min 20 s, 2 h 5 min, 1 d 4 h. */
    const spanText = (t, ms) => {
      if (!Number.isFinite(ms) || ms < 60_000) return duration(ms);
      const s = Math.round(ms / 1000);
      if (s < 3600) return t.insight.minutes(Math.floor(s / 60), s % 60);
      const m = Math.round(s / 60);
      if (m < 1440) return t.insight.hours(Math.floor(m / 60), m % 60);
      const hours = Math.round(m / 60);
      return t.insight.days(Math.floor(hours / 24), hours % 24);
    };
    /** The same in little room: 840ms, 12.5s, 3m20s, 2h5m, 1d4h. */
    const shortSpan = (ms) => {
      if (!Number.isFinite(ms) || ms < 60_000) return duration(ms).replace(' ', '');
      const s = Math.round(ms / 1000), m = Math.round(s / 60), h = Math.round(m / 60);
      return s < 3600 ? `${Math.floor(s / 60)}m${s % 60}s` : m < 2880 ? `${Math.floor(m / 60)}h${m % 60}m` : `${Math.floor(h / 24)}d${h % 24}h`;
    };
    const secondText = (time) => { const d = new Date(time); return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':'); };
    const agoText = (t, time) => {
      const minutes = Math.floor((Date.now() - time) / 60_000);
      return minutes < 1 ? t.insight.justNow : minutes < 60 ? t.insight.ago.minute(minutes) : minutes < 1440 ? t.insight.ago.hour(Math.floor(minutes / 60)) : t.insight.ago.day(Math.floor(minutes / 1440));
    };
    /** Estimated spending, one currency beside the other; "—" when no call has an amount. */
    const costText = (cost) => (cost?.money.length ? cost.money.map((m) => about(m.cost, m.currency)).join(' · ') : '—');
    /** The same a line each, where one line has no room for two currencies. */
    const costLines = (cost) => (cost.money.length > 1 ? h('span', { className: 'mgo-in-lines' }, cost.money.map((m) => h('span', { key: m.currency }, about(m.cost, m.currency)))) : costText(cost));
    /** What several agents cost together, a currency at a time. */
    const costsOf = (list) => {
      const sums = new Map();
      for (const cost of list) for (const m of cost?.money ?? []) sums.set(m.currency, (sums.get(m.currency) ?? 0) + m.cost);
      return { calls: list.reduce((n, cost) => n + (cost?.calls ?? 0), 0), priced: list.reduce((n, cost) => n + (cost?.priced ?? 0), 0), money: [...sums].map(([currency, cost]) => ({ currency, cost })) };
    };
    const signed = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${shortTokens(Math.abs(n))}`;

    // Classes of tokens (lib/insight-fold.js CONTEXT_PARTS and OUTPUT_PARTS) as the page groups them: everything that was
    // sent and written, then what is in the context.
    const SPENT_CATS = [['system', '#6366f1', ['sp']], ['tools', '#f59e0b', ['td']], ['user', '#22c55e', ['um']], ['inject', '#a855f7', ['ij']], ['skill', '#f97316', ['sk']],
      ['calls', '#14b8a6', ['tr', 'ac', 'oa']], ['think', '#8b5cf6', ['th', 'ot']], ['reply', '#ec4899', ['ar', 'ox']], ['other', '#94a3b8', ['un']]];
    const NOW_CATS = [...SPENT_CATS.slice(0, 5), ['assistant', '#3b82f6', ['th', 'ar', 'ac']], ['result', '#14b8a6', ['tr']], ['other', '#94a3b8', ['un']]];
    const TIME_CATS = [['wait', '#3b82f6'], ['think', '#8b5cf6'], ['text', '#ec4899'], ['args', '#f59e0b'], ['tools', '#14b8a6'], ['rest', '#94a3b8']];
    const catSums = (cats, parts) => cats.map(([key, color, keys]) => ({ key, color, value: keys.reduce((n, part) => n + (parts?.[part] ?? 0), 0) }));
    const partsOf = (rows) => Object.fromEntries((rows ?? []).map((row) => [row.part, row.tokens]));
    const nodeCat = (node) => { const part = Object.keys(node.parts)[0]; return NOW_CATS.find(([, , keys]) => keys.includes(part))?.[0] ?? 'other'; };
    const nodeTokens = (node) => Object.values(node.parts).reduce((a, b) => a + b, 0);
    /** One of eight colours for a name, always the same one. */
    const NAME_COLORS = ['#3b82f6', '#22c55e', '#a855f7', '#f97316', '#14b8a6', '#ec4899', '#6366f1', '#f59e0b'];
    const nameColor = (name) => { let hash = 5381; for (let i = 0; i < name.length; i += 1) hash = ((hash << 5) + hash + name.charCodeAt(i)) >>> 0; return NAME_COLORS[hash % 8]; };
    /** An agent's colour: the first is ModelGo blue, the others a turn of the wheel apart. */
    const agentColor = (index) => (index ? `hsl(${Math.round(index * 137.508) % 360} 58% 45%)` : 'var(--mgo-blue)');

    const IN_ICONS = {
      usage: 'M2 14h12M4 11V8M8 11V3M12 11V6', heat: 'M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 9.5h4v4h-4z', tokens: 'M2.5 4c0-1.1 2.5-2 5.5-2s5.5.9 5.5 2-2.5 2-5.5 2-5.5-.9-5.5-2v8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2V4M2.5 8c0 1.1 2.5 2 5.5 2s5.5-.9 5.5-2',
      time: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13M8 4.5V8l2.5 1.5', project: 'M1.5 4a1 1 0 0 1 1-1h3.5l1.5 2h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z', skill: 'M4 2h8v12H4zM6.5 5.5h3M6.5 8.5h3',
      tool: 'M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5Z', command: 'M3 4.5 6.5 8 3 11.5M8.5 12H13', stats: 'M2.5 13.5v-5M6.2 13.5v-9M9.8 13.5v-6M13.5 13.5v-11', now: 'M2.5 11a6 6 0 1 1 11 0M8 9l2.5-3.5',
      timeline: 'M2.5 4h7M2.5 8h11M2.5 12h5', browser: 'M3 2h10v12H3zM5.5 5h5M5.5 8h5M5.5 11h3', events: 'M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.1M2.5 8h.1M2.5 12h.1', files: 'M4 1.5h5l3.5 3.5v9.5H4zM9 1.5V5h3.5',
      fleet: 'M8 2.5v4M8 6.5 3.5 10M8 6.5l4.5 3.5M8 2.5h.1M3.5 11.5h.1M12.5 11.5h.1', lanes: 'M2 4h12M2 8h12M2 12h12M5 4v4M10 8v4', tasks: 'M2.5 4l1 1 2-2M2.5 11l1 1 2-2M8 4.5h5.5M8 11.5h5.5', io: 'M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10M8.5 10.5 11 13l2.5-2.5',
      inject: 'M8 3v10M3 8h10', compaction: 'M8 1.5v4M6 4l2 2 2-2M8 14.5v-4M6 12l2-2 2 2M2.5 8h11', prune: 'M3 4.5h10M6 4.5v-2h4v2M4.5 4.5l.5 9h6l.5-9', model: 'M2.5 6h10L10 3.5M13.5 10h-10L6 12.5', plan: 'M3 2.5h10v11H3zM5.5 6h5M5.5 9.5h3', 'goal-create': 'M4 14V2.5h8L10 5.5l2 3H4', 'goal-complete': 'M3 8.5 6.5 12 13 4.5',
      todo: 'M2.5 4l1 1 2-2M8 4.5h5.5M2.5 11.5h11', agent: 'M8 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5M3 14c.5-3 2.5-4.5 5-4.5s4.5 1.5 5 4.5', task: 'M3 2.5h10v11H3zM5.5 8l2 2 3-4', message: 'M2 3h12v8H7l-3 2.5V11H2z', ask: 'M6 6a2 2 0 1 1 2.5 2v1.5M8.5 12h.1', longest: 'M8 1.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13M8 4.5V8', growth: 'M2.5 12 6.5 8l2.5 2.5 4.5-6',
    };
    const inIcon = (name, size = 15) => glyph(size, IN_ICONS[name] ?? IN_ICONS.events);
    const chevron = (open) => h('span', { className: `mgo-in-chev${open ? ' on' : ''}`, 'aria-hidden': true }, glyph(12, 'M6 3.500 10.500 8 6 12.500'));
    const insightTile = (label, value, sub, series, field) => h('div', { key: label, className: 'mgo-tile' },
      h('div', { className: 'mgo-label' }, label), h('div', { className: 'mgo-big' }, value, series ? h(Spark, { field, points: series.points }) : null), h('div', { className: 'mgo-note' }, sub));
    const insightBox = (key, title, { tip, extra, icon, note, className } = {}, ...body) => h('section', { key, className: `mgo-box mgo-in-box${className ? ` ${className}` : ''}`, 'data-insight': key },
      h('div', { className: 'mgo-section-head mgo-in-head' }, icon ? h('span', { className: 'mgo-in-icon' }, inIcon(icon)) : null,
        h('div', { className: 'mgo-stat-title mgo-grow' }, h('h3', { className: 'mgo-box-title' }, title), tip ? h(InfoTip, { label: title, id: `mgo-in-tip-${key}` }, tip) : null, note ? h('span', { className: 'mgo-note' }, note) : null), extra), ...body);
    /** A few choices beside each other, one of them on. `options`: `[key, name, count?]`. */
    const segment = (label, options, value, onPick) => h('div', { className: 'mgo-in-seg', role: 'group', 'aria-label': label },
      options.map(([key, name, count, disabled]) => h('button', { key, type: 'button', 'data-pick': key, 'aria-pressed': value === key, disabled: disabled === true, onClick: () => onPick(key) }, name, count === undefined ? null : h('span', { className: 'mgo-in-n' }, ` ${count.toLocaleString()}`))));
    const searchBox = (label, value, onChange) => h('input', { type: 'search', className: 'mgo-input mgo-in-search', placeholder: label, 'aria-label': label, value, onChange: (event) => onChange(event.target.value) });
    const dot = (color) => h('i', { className: 'mgo-in-dot', style: { backgroundColor: color }, 'aria-hidden': true });

    /** The first `size` rows of a long list, and a way to the rest. */
    function Longer({ t, rows, size, more = 0, draw }) {
      const [all, setAll] = useState(false);
      return h('div', { className: 'mgo-in-longer' }, draw(all ? rows : rows.slice(0, size)),
        rows.length > size ? h('button', { type: 'button', className: 'mgo-btn quiet', 'aria-expanded': all, onClick: () => setAll(!all) }, all ? t.insight.showLess : t.insight.showAll(rows.length)) : null,
        more > 0 && (all || rows.length <= size) ? h('p', { className: 'mgo-note' }, t.insight.cut(more)) : null);
    }

    /**
     * Some of a session's own text, read from its log for what is on screen (lib/insight-text.js) and kept only
     * here, while the view is open. `want`: `{ seqs, tool }`; nothing is asked while it is undefined.
     */
    function useTexts(call, id, want) {
      const had = useRef(new Map()).current;
      const [, setTick] = useState(0);
      const key = want?.seqs?.length ? JSON.stringify([id, want.seqs, want.tool]) : undefined;
      // Not there when it was asked for (cleared, or DSH restarted): asked again once the session or its team has been read anew.
      const turn = useRef({ reads, n: 0 }).current;
      if (turn.reads !== reads) { turn.reads = reads; if (had.get(key)?.gone) { had.delete(key); turn.n += 1; } }
      useEffect(() => {
        if (!key || !call || (had.has(key) && !had.get(key).error && !had.get(key).more && had.get(key).texts)) return undefined;
        const stop = stopper();
        let gone = false;
        had.set(key, { busy: true });
        const put = (value) => { if (gone) return; had.set(key, value); if (had.size > 60) had.delete(had.keys().next().value); setTick((n) => n + 1); };
        call('insightText', { sessionId: id, ...want }, stop?.signal).then((value) => put(value?.found === false ? { gone: value } : { texts: value?.texts ?? {}, more: value?.more, over: value?.over }), (error) => put({ error }));
        return () => { gone = true; stop?.abort(); if (had.get(key)?.busy) had.delete(key); };
      }, [key, turn.n, Boolean(call)]);
      return key ? had.get(key) ?? { busy: true } : {};
    }
    /** Why a session, its team or its text is not there. */
    const goneText = (s, value) => (value.cleared ? s.cleared : value.unopened ? s.unopened : value.enabled === false ? s.sessionOff : s.gone);
    const blockText = (block) => (block.type === 'call' ? `${block.name ?? ''} ${block.text}`.trim() : block.text);
    /** What one message says, read now. `index`: only this block of it (a section of the system prompt). */
    function MessageText({ t, call, id, seq, tool, index }) {
      const s = t.insight;
      const got = useTexts(call, id, { seqs: [seq], ...(tool === undefined ? {} : { tool }) });
      if (got.error) return h('p', { className: 'mgo-msg bad', role: 'alert' }, t.loadFailed(describe(t, got.error)));
      if (got.gone) return h('p', { className: 'mgo-note', role: 'status' }, goneText(s, got.gone));
      if (!got.texts) return h('p', { className: 'mgo-note', role: 'status' }, t.loading);
      const entry = got.texts[seq];
      const blocks = (entry?.blocks ?? []).filter((_, i) => index === undefined || i === index);
      if (!blocks.some((block) => block.text || block.more || block.type === 'call')) return h('p', { className: 'mgo-note' }, !entry && got.more ? s.textUnread : s.textNone);
      return h('div', { className: 'mgo-in-text' }, blocks.map((block, i) => h('div', { key: i },
        block.type === 'text' ? null : h('span', { className: 'mgo-tag plain' }, block.type === 'call' ? `${s.kinds.call} · ${block.name ?? ''}` : s.kinds[block.type] ?? block.type),
        block.text ? h('pre', { tabIndex: 0 }, block.text) : null, block.more ? h('p', { className: 'mgo-note' }, s.textCut(block.more.toLocaleString())) : null)),
        entry.left ? h('p', { className: 'mgo-note' }, s.cut(entry.left)) : null, got.over ? h('p', { className: 'mgo-note' }, s.textOver) : null);
    }
    /** A row that opens to show more. `head`: what is always seen. */
    function Unfold({ head, body, className, open: at, onOpen }) {
      const [own, setOwn] = useState(false);
      const open = at ?? own;
      return h('div', { className: `mgo-in-fold${className ? ` ${className}` : ''}${open ? ' on' : ''}` },
        h('button', { type: 'button', 'aria-expanded': open, onClick: () => (onOpen ? onOpen(!open) : setOwn(!open)) }, chevron(open), head),
        open ? h('div', { className: 'mgo-in-folded' }, body()) : null);
    }

    const unfold = (props, body) => h(Unfold, { ...props, body });

    function difference(s, m) {
      return m.saved < 0 ? s.colSavedMore(money(-m.saved, m.currency)) : `${s.colSaved} ${about(m.saved, m.currency)}`;
    }

    /**
     * What the calls made with other providers would have cost on ModelGo: for the checked models only, at the
     * prices of each call's own time, one currency at a time; what has no figure is counted, never given one.
     */
    function InsightSaving({ t, data, scoped }) {
      const s = t.insight;
      const e = data.elsewhere;
      const excluded = Object.entries(e.none ?? {}).filter(([, n]) => n > 0);
      const skipped = excluded.reduce((sum, [, n]) => sum + n, 0);
      const since = !e.none?.time ? null : data.pricesSince ? s.saveSince(when(t, data.pricesSince)) : scoped || data.pricing === false ? null : s.saveNoPrices;
      const more = e.money.length > 0 && e.money.every((m) => m.saved < 0);
      const less = e.money.length > 0 && e.money.every((m) => m.saved > 0);
      const title = more ? s.saveMore : less ? s.save : s.saveNone;
      const own = scoped ? [] : (data.modelgo?.money ?? []).filter((m) => m.cost > 0);
      return h('section', { key: 'saving', className: 'mgo-box mgo-in-saving', 'data-insight': 'saving' },
        h('div', { className: 'mgo-section-head' },
          h('div', { className: 'mgo-stat-title mgo-grow' }, h('h3', { className: 'mgo-box-title' }, title),
            h(InfoTip, { label: s.saveBasis, id: scoped ? 'mgo-in-basis-session' : 'mgo-in-basis' }, h('span', null, s.saveBasisText))),
          e.calls && !scoped ? h(ConsoleLink, { t, place: 'insight', className: 'mgo-btn quiet' }, s.saveGo) : null),
        e.money.length ? h('div', { className: 'mgo-in-sums' }, e.money.map((m) => h('div', { key: m.currency },
          h('div', { className: `mgo-in-sum${m.saved < 0 ? ' more' : !scoped && m.saved > 0 ? ' saving' : ''}` }, !more && !less && m.saved !== 0 ? difference(s, m) : about(Math.abs(m.saved), m.currency)),
          h('div', { className: 'mgo-note' }, `${s.saveLine(money(m.official, m.currency), money(m.modelgo, m.currency))} · ${s.saveCalls(m.calls)}`))))
          : h('p', { className: 'mgo-note' }, !e.calls ? (data.total.calls ? s.saveAllOwn : s.saveNoCalls) : data.pricing === false ? s.savePricingOff : s.saveNothing),
        e.models.length ? h(Longer, {
          t, rows: e.models, size: scoped ? 4 : 5, draw: (rows) => h(StatsTable, {
            label: title, columns: [s.colModel, t.usageColCalls, s.colOfficial, s.colModelgo, s.colDifference],
            rows: rows.map((m) => ({
              key: `${m.id} ${m.currency}`,
              name: h('span', { className: 'mgo-stat-name' }, h(Logo, { family: familyOf(m.id), id: m.id, size: 21 }), h('strong', { className: 'mgo-ellipsis', title: m.id }, m.id)),
              values: [m.calls.toLocaleString(), about(m.official, m.currency), about(m.modelgo, m.currency),
                m.saved === 0 ? about(0, m.currency) : h('strong', { className: m.saved < 0 ? 'mgo-in-more' : 'mgo-in-less' }, difference(s, m))],
            })),
          }),
        }) : null,
        own.length || skipped ? h('div', { className: 'mgo-row mgo-note mgo-in-compare-foot' },
          own.length ? h('span', null, s.ownCost(own.map((m) => about(m.cost, m.currency)).join(' · '), data.modelgo.calls - (data.modelgo.unpriced ?? 0))) : null,
          skipped ? h('span', { className: 'mgo-stat-title' }, s.excludedCalls(skipped),
            h(InfoTip, { label: s.excludedCalls(skipped), id: scoped ? 'mgo-in-excluded-session' : 'mgo-in-excluded' },
              excluded.map(([why, n]) => h('span', { key: why }, s.noFigure[why](n))),
              since ? h('span', null, since) : null)) : null) : null);
    }

    // ------------------------------------------------------ Insight: rings and strips
    /** A ring of shares; the one pointed at stands out. */
    function Donut({ segments, size = 118, top, sub, hover, onHover }) {
      const total = segments.reduce((n, one) => n + Math.max(0, one.value), 0);
      let done = 0;
      const arcs = total > 0 ? segments.filter((one) => one.value > 0).map((one) => { const len = (100 * one.value) / total; const arc = { ...one, len, offset: 125 - done }; done += len; return arc; }) : [];
      const gap = arcs.length > 1 ? 0.5 : 0;
      return h('span', { className: 'mgo-in-donut', style: { width: size, height: size } },
        h('svg', { viewBox: '0 0 42 42', width: size, height: size, 'aria-hidden': true, onMouseLeave: onHover ? () => onHover(undefined) : undefined },
          h('circle', { className: 'track', cx: 21, cy: 21, r: 15.9155 }),
          arcs.map((arc) => { const cut = Math.min(gap / 2, arc.len / 4); return h('circle', { key: arc.key, cx: 21, cy: 21, r: 15.9155, className: hover && hover !== arc.key ? 'dim' : undefined, style: { stroke: arc.color }, strokeDasharray: `${arc.len - cut * 2} ${100 - arc.len + cut * 2}`, strokeDashoffset: arc.offset - cut, onMouseEnter: onHover ? () => onHover(arc.key) : undefined }); })),
        h('span', { className: 'mgo-in-hole' }, h('b', null, top), sub ? h('span', null, sub) : null));
    }
    /** The order things came in, as one band of colour, with a scale under it. */
    const strip = (bands, axis, label) => {
      const total = bands.reduce((n, band) => n + band.value, 0);
      if (!(total > 0)) return null;
      let x = 0;
      return h('div', { className: 'mgo-in-strip' },
        h('div', { className: 'mgo-in-scale', 'aria-hidden': true }, [0, 0.25, 0.5, 0.75, 1].map((at) => h('span', { key: at }, axis(total * at)))),
        h('svg', { viewBox: '0 0 1000 10', preserveAspectRatio: 'none', role: 'img', 'aria-label': label }, bands.map((band, i) => {
          const width = (1000 * band.value) / total;
          const rect = h('rect', { key: i, x, y: 0, width: Math.max(width, 0.4), height: 10, fill: band.color }, h('title', null, band.tip));
          x += width;
          return rect;
        })));
    };
    /** In a session the totals are already in the summary. Compare the largest contributors first. */
    function SessionBreakdown({ t, id, title, tip, extra, rows, note, band }) {
      const [all, setAll] = useState(false);
      const ranked = rows.filter((row) => row.value > 0).sort((a, b) => b.value - a.value);
      const shares = shareView(ranked.map((row) => row.value));
      const limit = 5;
      const expand = ranked.length > limit ? h('button', { className: 'mgo-in-pick mgo-in-expand', type: 'button', 'aria-expanded': all, onClick: () => setAll(!all) },
        all ? t.insight.showLess : t.insight.showAll(ranked.length), chevron(all)) : null;
      return insightBox(id, title, { tip, note: extra, extra: expand },
        ranked.length ? h('ul', { className: 'mgo-in-bars' }, (all ? ranked : ranked.slice(0, limit)).map((row, i) =>
          h('li', { key: row.key },
            h('span', null, row.name),
            h('span', { className: 'mgo-share', 'aria-hidden': true }, h('span', { style: { width: `${shares.units[i] / 10}%` } })),
            h('span', { title: row.text }, id === 'time' ? shortSpan(row.value) : row.text),
            h('strong', { title: shares.exact[i] }, shares.units[i] ? shares.parts[i] : '<0.1%'))))
          : h('p', { className: 'mgo-note' }, t.insight.none),
        note ? h('p', { className: 'mgo-note' }, note) : null,
        band ? h('details', { className: 'mgo-in-band' }, h('summary', null, t.insight.byStep), band,
          h('div', { className: 'mgo-in-keys left' }, ranked.map((row) => h('span', { key: row.key }, dot(row.color), row.name)))) : null);
    }
    /** Where tokens or time went: the ring, and each part with its amount and share. The shares shown add up to 100%. */
    function RingCard({ t, id, icon, title, tip, extra, rows, top, sub, note }) {
      const [hover, setHover] = useState(undefined);
      const shares = shareView(rows.map((row) => row.value));
      return insightBox(id, title, { icon, tip, extra: extra ? h('span', { className: 'mgo-in-extra' }, extra) : null, className: 'mgo-in-ring' },
        rows.some((row) => row.value > 0) ? h('div', { className: 'mgo-in-ringed' }, h(Donut, { segments: rows, top, sub, hover, onHover: setHover }),
          h('ul', { className: 'mgo-in-shares' }, rows.map((row, i) => h('li', { key: row.key, className: [row.value ? '' : 'none', hover && hover !== row.key ? 'dim' : ''].filter(Boolean).join(' ') || undefined, onMouseEnter: () => setHover(row.key), onMouseLeave: () => setHover(undefined) },
            dot(row.color), h('span', { className: 'mgo-grow' }, h('span', null, row.name), h('small', null, row.text)), h('strong', { title: shares.exact[i] }, row.value && !shares.units[i] ? '<0.1%' : shares.parts[i])))))
          : h('p', { className: 'mgo-note' }, t.insight.none), note ? h('p', { className: 'mgo-note' }, note) : null);
    }
    const tokenBreakdown = (t, data, session = false) => {
      const s = t.insight;
      const rows = catSums(SPENT_CATS, partsOf(data.parts)).filter((row) => row.key !== 'other' || row.value).map((row) => ({ ...row, name: s.cats[row.key], text: `≈ ${shortTokens(row.value)}` }));
      return h(session ? SessionBreakdown : RingCard, { key: 'parts', t, id: 'parts', icon: 'tokens', title: s.parts, tip: s.partsNote, extra: `${s.hit} ${percent(data.total.hitRate)}`, rows, top: shortTokens(data.total.tokens), sub: s.tokenUse, band: session ? tokenBand(t, data) : null });
    };
    /** Waiting for the user is no work of anyone's: it is told apart, and in no share. */
    const activeOf = (data) => data.time.rows.reduce((n, row) => n + (row.part === 'user' ? 0 : row.ms), 0);
    const timeBreakdown = (t, data, session = false) => {
      const s = t.insight;
      const ms = Object.fromEntries(data.time.rows.map((row) => [row.part, row.ms]));
      const count = { wait: s.times(data.total.calls), think: s.blocks(data.total.thinks), text: s.blocks(data.total.texts), args: s.blocks(data.total.toolCalls), tools: s.times(data.total.toolCalls) };
      const rows = TIME_CATS.map(([key, color]) => ({ key, color, value: ms[key] ?? 0, name: s.timeNames[key], text: ms[key] ? [shortSpan(ms[key]), count[key]].filter(Boolean).join(' · ') : '—' }));
      return h(session ? SessionBreakdown : RingCard, { key: 'time', t, id: 'time', icon: 'time', title: s.time, tip: s.timeNote, extra: data.total.speed ? `${s.speed} ${speedText(data.total.speed)}` : null, rows, top: shortSpan(activeOf(data)), sub: s.active, note: ms.user ? s.waited(spanText(t, ms.user)) : null, band: session ? timeBand(t, data) : null });
    };

    // ------------------------------------------------------ Insight: the overview
    const niceTop = (high) => { const unit = 10 ** Math.floor(Math.log10((high || 1) / 4)); return Math.ceil((high || 1) / (4 * unit)) * 4 * unit; };
    /** An amount on a scale: as short as it can be said. */
    const costMark = (n, currency) => (n ? `≈${SYMBOLS[currency] ?? ''}${+n.toPrecision(3)}` : '0');
    const COST_COLORS = ['#22c55e', '#f59e0b', '#a855f7'];
    /**
     * Tokens and estimated spending side by side over the range: tokens on the left scale, amounts on the right.
     * Each currency has bars of its own, drawn to its own largest amount; a period in which nothing had a price has no bar, not a zero.
     */
    function RangeUsage({ t, series, cost }) {
      const s = t.insight;
      const [at, setAt] = useState(undefined);
      const { points } = series;
      const [metric, setMetric] = useState('side');
      const header = { className: 'mgo-box-chart', extra: segment(s.usage, [['side', s.bySide], ['tokens', s.byFlow], ['cost', s.cost]], metric, setMetric) };
      if (metric !== 'cost') return insightBox('usage', s.usage, header, h(UsageChart, { t, series, metric }));
      const top = niceTop(Math.max(0, ...points.map((p) => p.tokens)));
      const paid = (p, currency) => p.cost.money.find((m) => m.currency === currency)?.cost;
      const lines = cost.money.slice(0, 3).map(({ currency }, k) => { const high = Math.max(0, ...points.map((p) => paid(p, currency) ?? 0)); return { currency, color: COST_COLORS[k], high, top: k ? high || 1 : niceTop(high) }; });
      const name = (p) => (series.unit === 'hour' ? `${String(new Date(p.start).getHours()).padStart(2, '0')}:00` : p.day.slice(5));
      const W = 1000, H = 200;
      const slot = W / Math.max(points.length, 1);
      const bar = Math.min(26, (slot * 0.78) / (1 + lines.length));
      const say = (p) => [p.to ? `${p.day} – ${p.to}` : p.day ?? name(p), `${shortTokens(p.tokens)} Token`, p.cost.calls ? `${costText(p.cost)}${p.cost.priced < p.cost.calls ? ` (${s.priced(p.cost.priced, p.cost.calls)})` : ''}` : null].filter(Boolean).join(' · ');
      const marks = [4, 3, 2, 1, 0];
      const ticks = [...new Set([0, 1, 2, 3, 4].map((k) => Math.round(((points.length - 1) * k) / 4)))].filter((k) => points[k]);
      const p = points[at];
      const step = (event) => {
        const next = { ArrowLeft: (at ?? points.length) - 1, ArrowRight: (at ?? -1) + 1, Home: 0, End: points.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setAt(Math.max(0, Math.min(points.length - 1, next)));
      };
      return insightBox('usage', s.usage, header,
        h('div', { className: 'mgo-in-axes' },
          h('div', { className: 'mgo-in-axis', 'aria-hidden': true }, marks.map((k) => h('span', { key: k }, shortTokens((top * k) / 4)))),
          h('svg', { className: 'mgo-in-plot', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', tabIndex: 0, 'aria-label': `${s.usage}: ${p ? say(p) : s.usageHint}`, onKeyDown: step, onMouseLeave: () => setAt(undefined), onBlur: () => setAt(undefined) },
            marks.map((k) => h('path', { key: k, className: 'grid', d: `M0 ${H - (H * k) / 4}H${W}` })),
            points.map((one, i) => {
              const x = i * slot + (slot - bar * (1 + lines.length)) / 2;
              return h('g', { key: one.start, className: i === at ? 'on' : undefined },
                h('rect', { x, y: H - (H * one.tokens) / top, width: bar, height: (H * one.tokens) / top, fill: 'var(--mgo-blue)' }),
                lines.map((line, k) => { const amount = paid(one, line.currency); return amount === undefined ? null : h('rect', { key: line.currency, 'data-cost': line.currency, x: x + bar * (k + 1), y: H - (H * amount) / line.top, width: bar, height: (H * amount) / line.top, fill: line.color }); }),
                h('rect', { className: 'over', x: i * slot, y: 0, width: slot, height: H, onMouseEnter: () => setAt(i) }));
            })),
          h('div', { className: 'mgo-in-axis right', 'aria-hidden': true }, marks.map((k) => h('span', { key: k }, lines[0] ? costMark((lines[0].top * k) / 4, lines[0].currency) : '—'))),
          h('div', { className: 'mgo-in-days', 'aria-hidden': true }, ticks.map((k) => h('span', { key: k }, name(points[k]))))),
        h('p', { className: 'mgo-note mgo-in-say', role: 'status' }, p ? say(p) : s.usageHint),
        h('div', { className: 'mgo-in-keys' }, h('span', null, dot('var(--mgo-blue)'), 'Token'),
          lines.length ? lines.map((line, k) => h('span', { key: line.currency }, dot(line.color), lines.length > 1 ? s.costKeyIn(line.currency, k ? about(line.high, line.currency) : undefined) : s.costKey)) : h('span', null, dot(COST_COLORS[0]), s.costKeyNone)));
    }

    /** What was used since the first session kept, whatever the range: projects, skills, tools, programs. A name picks the sessions listed below. */
    function Tally({ t, kind, icon, title, empty, sum, list, filter, onFilter }) {
      const s = t.insight;
      const [sort, setSort] = useState('count');
      const [query, setQuery] = useState('');
      const words = query.trim().toLowerCase();
      const project = kind === 'project';
      const nameOf = (row) => (project ? (row.name ? folderName(row.name) : s.noProject) : row.name);
      const by = project ? (row) => row.tokens ?? 0 : (row) => row.calls;
      const rows = list.rows.filter((row) => !words || row.name.toLowerCase().includes(words)).sort((a, b) => (sort === 'last' ? b.last - a.last : by(b) - by(a)));
      const top = Math.max(1, ...rows.map(by));
      const sortSkills = kind === 'skill' && list.rows.length > 1;
      const extra = sortSkills ? segment(s.sort, [['count', s.byCount], ['last', s.byLast]], sort, setSort) : null;
      return insightBox(kind, title, { icon, note: sum, extra, className: 'mgo-in-tally' },
        sortSkills && list.rows.length > 8 ? h('div', { className: 'mgo-in-tools' }, searchBox(s.findSkill, query, setQuery)) : null,
        rows.length ? h('ul', { className: 'mgo-in-names' }, rows.map((row) => {
          const on = filter?.kind === kind && filter.name === row.name;
          const color = nameColor(row.name);
          return h('li', { key: row.name || '-' }, h('button', { type: 'button', 'aria-pressed': on, disabled: project && !row.name, title: `${project ? row.name || s.noProject : row.name} · ${s.lastUsed(when(t, row.last))}`, onClick: () => onFilter(on ? undefined : { kind, name: row.name }) },
            h('span', { className: 'mgo-in-name' }, dot(color), h('span', { className: 'mgo-ellipsis mgo-grow' }, nameOf(row)), h('span', { className: 'mgo-in-count' }, project ? `×${row.sessions} · ${shortTokens(row.tokens ?? 0)}` : `×${row.calls.toLocaleString()}`)),
            h('span', { className: 'mgo-in-line', 'aria-hidden': true }, h('span', { style: { width: `${(100 * by(row)) / top}%`, backgroundColor: color } }))));
        })) : h('p', { className: 'mgo-note mgo-in-empty' }, words ? s.noMatchRow : empty),
        list.count > list.rows.length ? h('p', { className: 'mgo-note' }, s.cut(list.count - list.rows.length)) : null);
    }

    function InsightWho({ t, data, filter, onFilter }) {
      const s = t.insight;
      const [by, setBy] = useState('providers');
      const dims = Object.entries(s.dims).filter(([key]) => data[key]);
      const kind = { models: 'model', projects: 'project' }[by];
      const rows = data[by];
      const color = (i) => MIX_COLORS[Math.min(i, MIX_COLORS.length - 1)];
      return insightBox('who', s.who, { className: 'mgo-mix mgo-box-distribution',
        extra: segment(s.who, dims, by, setBy) },
        data.total.tokens ? h('div', { className: 'mgo-mix-bar', 'aria-hidden': true }, MIX_COLORS.map((backgroundColor, i) => {
          const tokens = i === MIX_COLORS.length - 1 ? rows.slice(i).reduce((n, row) => n + row.tokens, 0) : rows[i]?.tokens;
          return tokens ? h('span', { key: i, style: { backgroundColor, flexGrow: tokens / data.total.tokens } }) : null;
        })) : null,
        rows.length ? h(Longer, {
          key: by, t, rows, size: 3, draw: (items) => h('ul', { className: 'mgo-in-mix' }, items.map((row, i) => {
            const name = by === 'projects' ? (row.cwd ? folderName(row.cwd) : s.noProject) : by === 'models' ? row.model : row.modelgo && row.provider?.toLowerCase() === 'modelgo' ? s.own : row.provider;
            const value = by === 'projects' ? row.cwd : row.model;
            const label = h('span', { className: 'mgo-ellipsis', title: by === 'projects' ? row.cwd : by === 'models' ? `${row.model} · ${row.provider}` : name }, name);
            const on = Boolean(filter && filter.kind === kind && filter.name === value);
            return h('li', { key: by === 'projects' ? row.cwd ?? '-' : `${row.provider} ${row.model ?? ''}` },
              h('div', { className: 'mgo-mix-row' },
                h('i', { style: { backgroundColor: color(i) }, 'aria-hidden': true }),
                by === 'models' ? h(Logo, { family: familyOf(row.model), id: row.model, size: 21 }) : null,
                h('span', { className: 'mgo-grow mgo-ellipsis' }, kind && value && onFilter
                  ? h('button', { type: 'button', className: 'mgo-in-pick', 'aria-pressed': on, onClick: () => onFilter(on ? undefined : { kind, name: value }) }, label) : label),
                h('span', { title: row.tokens.toLocaleString() }, shortTokens(row.tokens)), h('small', null, `${row.share}%`)),
              h('div', { className: 'mgo-note' }, [by === 'models' ? row.provider : null, row.modelgo && row.provider?.toLowerCase() !== 'modelgo' ? s.own : null,
                t.usageCallsN(row.calls), `${s.hit} ${percent(row.hitRate)}`].filter(Boolean).join(' · ')));
          })),
        }) : h('p', { className: 'mgo-note' }, s.none));
    }

    const CARDS = 12;
    /** What the user last said in each of these sessions, read from their logs a page of cards at a time. */
    function useLastWords(call, rows, data) {
      const had = useRef(new Map()).current;
      const [, setTick] = useState(0);
      // Nothing was learnt (cleared, DSH restarted, no answer): that is said, and asked again with the next figures.
      const turn = useRef({ data, n: 0, lost: false }).current;
      if (turn.data !== data) { turn.data = data; if (turn.lost) { turn.lost = false; turn.n += 1; } if (!data.progress?.running) for (const [id, one] of had) if (one.failed) had.delete(id); }
      const missing = rows.filter((row) => had.get(row.id)?.at !== row.last).slice(0, CARDS);
      const key = missing.map((row) => `${row.id} ${row.last}`).join('\n');
      useEffect(() => {
        if (!key || !call) return undefined;
        let gone = false;
        const stop = stopper();
        call('insightText', { last: true, sessionIds: missing.map((row) => row.id) }, stop?.signal).then((value) => {
          if (gone) return;
          if (!value?.said) { turn.lost = true; setTick((n) => n + 1); return; }
          // Not one of them: asking the same again would go no further.
          const none = !missing.some((row) => value.said[row.id]);
          for (const row of missing) {
            const said = value.said[row.id];
            // The time ran out before this one: it is asked for again, with the others done.
            if (!said && value.more && !none) continue;
            had.set(row.id, { at: row.last, text: said?.last, title: said?.title, more: said?.more, failed: said?.failed || (none && value.more) });
          }
          setTick((n) => n + 1);
        }, () => { if (!gone) { turn.lost = true; setTick((n) => n + 1); } });
        return () => { gone = true; stop?.abort(); };
      }, [key, turn.n, Boolean(call)]);
      return (id) => had.get(id) ?? (turn.lost ? { failed: true } : undefined);
    }
    const cardMoney = (t, row) => row.money.filter((m) => m.saved !== 0).map((m) => (m.saved < 0 ? h('span', { key: m.currency, className: 'mgo-in-more' }, t.insight.colSavedMore(money(-m.saved, m.currency)))
      : h('span', { key: m.currency, className: 'mgo-in-less' }, `${t.insight.colSaved} ${about(m.saved, m.currency)}`)));
    /** Both views share the same filtered, sorted page. */
    function InsightSessions({ t, call, data, filter, onFilter, onPick, view, onView }) {
      const s = t.insight;
      const sessionOf = useSessionRows();
      const [query, setQuery] = useState('');
      const [sort, setSort] = useState('last');
      const [project, setProject] = useState(undefined);
      const [page, setPage] = useState(0);
      const saved = (row) => (row.money.length ? Math.max(...row.money.map((m) => m.saved)) : -Infinity);
      const by = { last: (r) => r.last, tokens: (r) => r.tokens, context: (r) => r.lastInput ?? 0, saved }[sort];
      const words = query.trim().toLowerCase();
      const every = data.sessions.map((row) => { const known = sessionOf(row.id); return { ...row, title: known?.title, folder: row.cwd ? folderName(row.cwd) : s.noProject }; });
      const projects = new Map();
      for (const row of every) projects.set(row.cwd ?? '', { name: row.folder, n: (projects.get(row.cwd ?? '')?.n ?? 0) + 1 });
      const at = projects.has(project) ? project : undefined;
      const mine = every.filter((row) => at === undefined || (row.cwd ?? '') === at).sort((a, b) => by(b) - by(a) || b.last - a.last);
      const onPage = (rows) => { const last = Math.max(0, Math.ceil(rows.length / CARDS) - 1); const now = Math.min(page, last); return { now, pages: last + 1, list: rows.slice(now * CARDS, now * CARDS + CARDS) }; };
      // A search looks through every session's last words, so it reads them all, a page at a time.
      const saidOf = useLastWords(call, words ? mine : onPage(mine).list, data);
      const all = mine.filter((row) => !words || [row.title ?? saidOf(row.id)?.title ?? '', row.cwd ?? '', saidOf(row.id)?.text ?? '', ...row.models].some((text) => text.toLowerCase().includes(words)));
      const { now, pages, list } = onPage(all);
      const turnPage = (to) => setPage(Math.max(0, Math.min(pages - 1, to)));
      const viewButton = (key, label, icon) => h('button', { type: 'button', title: label, 'aria-label': label, 'data-view': key, 'aria-pressed': view === key, onClick: () => onView(key) }, glyph(16, icon));
      const titleOf = (row) => row.title || saidOf(row.id)?.title || s.noTitle;
      const updated = (row) => row.last > 0 ? agoText(t, row.last) : '—';
      const compact = (row) => {
        const title = titleOf(row);
        const gain = cardMoney(t, row);
        return {
          key: row.id,
          name: h('button', { type: 'button', className: 'mgo-in-open', title, onClick: () => onPick(row.id) }, h('span', { className: 'mgo-ellipsis' }, title)),
          values: [
            h('span', { title: row.last > 0 ? when(t, row.last) : undefined }, updated(row)),
            shortTokens(row.tokens), costLines(row.cost), gain.length ? gain : '—',
          ],
        };
      };
      const card = (row) => {
        const cats = catSums(NOW_CATS, row.context);
        const said = saidOf(row.id);
        const title = titleOf(row);
        const fact = (label, ...value) => h('span', { key: label, className: 'mgo-in-fact' }, h('span', null, label), h('b', null, ...value));
        const gain = cardMoney(t, row);
        return h('li', { key: row.id }, h('button', { type: 'button', className: 'mgo-in-card', title: s.openHint, onClick: () => onPick(row.id) },
          h('span', { className: 'mgo-in-cardhead' }, h('strong', { className: 'mgo-in-cardtitle', title }, title), h('span', { className: 'mgo-in-when' }, h('span', null, updated(row)), row.last > 0 ? h('span', null, localDay(row.last)) : null)),
          h('span', { className: 'mgo-in-tags' }, h('span', { className: 'mgo-tag plain mgo-ellipsis', title: row.cwd }, row.folder), row.agents ? h('span', { className: 'mgo-tag plain' }, s.agents(row.agents)) : null),
          h('span', { className: 'mgo-in-cardbody' }, h(Donut, { size: 72, segments: cats, top: row.lastInput ? shortTokens(row.lastInput) : '—', sub: row.lastInput && row.contextWindow ? fraction(row.lastInput / row.contextWindow) : undefined }),
            h('span', { className: 'mgo-in-factlist' }, fact(s.turns, s.turnsSteps(row.turns, row.steps)), fact(s.tokensAll, shortTokens(row.tokens)), fact(s.costAll, costLines(row.cost)), gain.length ? h('span', { key: 'gain', className: 'mgo-in-fact' }, h('span', null, s.onModelgo), h('b', null, gain)) : null)),
          h('span', { className: 'mgo-in-said' }, h('span', null, s.lastSaid), h('span', { className: 'mgo-ellipsis', title: said?.text }, said ? said.text ?? (said.failed ? s.lastFailed : said.more ? s.lastUnread : '—') : '…'))));
      };
      const filterLabel = filter && (filter.kind === 'project' ? s.filteredProject(filter.name ? folderName(filter.name) : s.noProject)
        : filter.kind === 'model' ? s.filteredModel(filter.name) : s.filtered(filter.name));
      return h('section', { key: 'sessions', className: 'mgo-in-sessions', 'data-insight': 'sessions' },
        filter ? h('div', { className: 'mgo-notice info', role: 'status' }, h('span', { className: 'mgo-grow' }, filterLabel),
          h('button', { type: 'button', className: 'mgo-btn quiet', onClick: () => onFilter(undefined) }, s.clearFilter)) : null,
        h('div', { className: 'mgo-in-tools' }, h('h3', { className: 'mgo-box-title' }, s.list, ' ', h('span', { className: 'mgo-in-badge' }, all.length === data.sessionCount ? all.length : s.countOf(all.length, data.sessionCount))),
          searchBox(s.search, query, (value) => { setQuery(value); setPage(0); }), segment(s.sort, Object.entries(s.sorts), sort, (key) => { setSort(key); setPage(0); }),
          h('div', { className: 'mgo-in-seg mgo-in-views', role: 'group', 'aria-label': s.sessionView },
            viewButton('list', s.listView, 'M2 3h.5M5.5 3H14M2 8h.5M5.5 8H14M2 13h.5M5.5 13H14'),
            viewButton('cards', s.cardView, 'M2 2h4.5v4.5H2zM9.5 2H14v4.5H9.5zM2 9.5h4.5V14H2zM9.5 9.5H14V14H9.5z'))),
        projects.size > 1 ? h('div', { className: 'mgo-in-chips', role: 'group', 'aria-label': s.projects }, [[undefined, { name: t.rangeAll, n: every.length }], ...[...projects].sort((a, b) => b[1].n - a[1].n)].map(([key, one]) => h('button', { key: key ?? '*', type: 'button', className: 'mgo-in-chip', title: key, 'aria-pressed': at === key, onClick: () => { setProject(key); setPage(0); } }, one.name, h('span', { className: 'mgo-in-n' }, ` ${one.n}`)))) : null,
        !list.length ? h('p', { className: 'mgo-empty', role: 'status' }, data.sessionCount ? s.noMatch : s.none)
          : view === 'cards' ? h('ul', { className: 'mgo-in-cards' }, list.map(card))
            : h('div', { className: 'mgo-in-list' }, h(StatsTable, {
              label: s.list, columns: [t.usageSessionsN, s.sorts.last, t.usageTokens, t.usageCost, s.colDifference], rows: list.map(compact),
            })),
        data.sessionCount > every.length ? h('p', { className: 'mgo-note' }, s.cut(data.sessionCount - every.length)) : null,
        pages > 1 ? h('nav', { className: 'mgo-in-pager', 'aria-label': s.list }, h('button', { type: 'button', className: 'mgo-btn', 'aria-label': s.prev, disabled: !now, onClick: () => turnPage(now - 1) }, '‹'), h('span', { className: 'mgo-note' }, s.pageOf(now + 1, pages)),
          h('button', { type: 'button', className: 'mgo-btn', 'aria-label': s.next, disabled: now >= pages - 1, onClick: () => turnPage(now + 1) }, '›')) : null);
    }

    // ------------------------------------------------------ Insight: one session's context
    const inputOf = (row) => row.input + row.cacheRead + row.cacheWrite;
    const OUT_PARTS = ['ot', 'ox', 'oa'];
    /** Steps, or turns: a turn is as large as its last call; its output, time and calls add up. */
    const groupSteps = (steps, per) => {
      if (per === 'step') return steps;
      const turns = new Map();
      for (const row of steps) {
        const was = turns.get(row.turn);
        turns.set(row.turn, was ? { ...row, t: was.t, begun: was.begun, output: was.output + row.output, calls: was.calls + row.calls, ms: was.ms + row.ms, firstMs: was.firstMs, count: was.count + 1, write: Object.fromEntries(['think', 'text', 'args'].map((key) => [key, (was.write?.[key] ?? 0) + (row.write?.[key] ?? 0)])) } : { ...row, begun: row.seq, count: 1 });
      }
      return [...turns.values()];
    };
    const speedOf = (row) => { const ms = row.write ? row.write.think + row.write.text + row.write.args : row.firstMs === undefined ? 0 : row.ms - row.firstMs; return ms > 0 && row.output ? (row.output * 1000) / ms : undefined; };
    const METRICS = { ms: (row) => row.ms, speed: speedOf, hit: (row) => (inputOf(row) ? row.cacheRead / inputOf(row) : undefined) };
    const metricText = (t, metric, v) => (v === undefined ? '—' : { ms: (n) => spanText(t, n), speed: speedText, hit: percent }[metric](v));
    const placeText = (t, row) => (row.turn === undefined ? '' : `T${row.turn}${row.step === undefined ? '' : ` S${row.step}`}`);
    /** What the model was sent in the call whose reply is `seq` (or, without one, what the next call sends). */
    const surfaceAt = (data, seq = Infinity) => {
      const nodes = data.nodes.filter((node) => node.seq < seq && !(node.gone !== undefined && node.gone < seq));
      let header;
      for (const one of data.headers) if (one.seq < seq) header = one;
      return { nodes, header, tools: header?.tools ?? [] };
    };

    const LANDMARKS = ['compaction', 'prune', 'skill', 'model', 'agent', 'plan', 'goal-create', 'goal-complete', 'todo', 'ask', 'task', 'message'];
    const MARK_COLORS = { compaction: '#dc2626', prune: '#dc2626', skill: '#f97316', model: '#3b82f6', agent: '#22c55e', task: '#ec4899', message: '#a855f7', inject: '#a855f7', longest: '#3b82f6', growth: '#14b8a6' };
    /** The session call by call: what each was made of, a curve of how it went, what happened in between; one picked shows its details. */
    function ContextTimeline({ t, call, data, at, onPick }) {
      const s = t.insight;
      const [per, setPer] = useState('step');
      const [mode, setMode] = useState('full');
      const [view, setView] = useState('');
      const [metric, setMetric] = useState('ms');
      const scroller = useRef(null);
      const rows = groupSteps(data.steps, per);
      const found = rows.findIndex((row) => row.seq === at || (per === 'turn' && at !== undefined && row.seq >= at && row.begun <= at));
      const k = found === -1 ? rows.length - 1 : found;
      const wide = view !== 'overview' && view !== 'dna' && rows.length > 34;
      useEffect(() => { const node = scroller.current; if (node && wide && at === undefined) node.scrollLeft = node.scrollWidth; }, [per, view, rows.length]);
      if (!rows.length) return insightBox('steps', s.steps, { icon: 'timeline' }, h('p', { className: 'mgo-note' }, s.noSteps));
      const row = rows[k];
      const made = rows.map((one) => catSums(NOW_CATS, one.parts));
      const change = rows.map((_, i) => made[i].map((cat, c) => ({ ...cat, value: cat.value - (made[i - 1]?.[c].value ?? 0) })));
      // Shares of a whole are of what there is: a change has no whole, and what went away no share.
      const dna = view === 'dna';
      const full = dna || mode === 'full';
      const bars = full ? made : change;
      const ups = bars.map((bar) => bar.reduce((n, cat) => n + Math.max(0, cat.value), 0));
      const downs = bars.map((bar) => bar.reduce((n, cat) => n + Math.max(0, -cat.value), 0));
      const top = niceTop(Math.max(...ups));
      const low = Math.max(...downs);
      const H = 130;
      const zero = low ? H * (top / (top + low)) : H;
      const scale = zero / top;
      const slot = 1000 / rows.length;
      const gap = dna || view === 'overview' ? 0 : Math.min(slot * 0.16, 3);
      const read = METRICS[metric];
      const values = read ? rows.map(read) : [];
      const high = metric === 'hit' ? 1 : Math.max(0, ...values.filter((v) => v !== undefined)) || 1;
      const runs = [];
      values.forEach((v, i) => { if (v === undefined) return; const point = `${(i + 0.5) * slot},${H - (H - 4) * Math.min(1, Math.max(0, v / high))}`; if (i && values[i - 1] !== undefined) runs.at(-1).push(point); else runs.push([point]); });
      const stepName = (one) => (per === 'turn' ? s.turnAt(one.turn) : s.stepAt(one.turn, one.step));
      // What happened before each call, and the two calls worth a look.
      const marks = new Map();
      const mark = (i, kind, text) => marks.set(i, [...(marks.get(i) ?? []), { kind, text }]);
      for (const event of data.events) if (LANDMARKS.includes(event.kind)) { const i = rows.findIndex((one) => one.seq > event.seq); mark(i === -1 ? rows.length - 1 : i, event.kind, s.eventNames[event.kind]); }
      if (rows.length > 3) {
        const most = (list) => list.reduce((best, v, i) => (v > (list[best] ?? 0) ? i : best), 0);
        mark(most(rows.map((one) => one.ms)), 'longest', s.longest);
        mark(most(rows.map((one, i) => (i ? inputOf(one) - inputOf(rows[i - 1]) : 0))), 'growth', s.growth);
      }
      const turns = [];
      rows.forEach((one, i) => { const last = turns.at(-1); if (last && last.turn === one.turn) last.n += 1; else turns.push({ turn: one.turn, from: i, n: 1 }); });
      const move = (event) => {
        const next = { ArrowLeft: k - 1, ArrowRight: k + 1, Home: 0, End: rows.length - 1 }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        onPick(rows[Math.max(0, Math.min(rows.length - 1, next))].seq);
      };
      const say = (i) => `${stepName(rows[i])} · ${full ? shortTokens(inputOf(rows[i])) : signed(ups[i] - downs[i])}${read ? ` · ${s.metrics[metric]} ${metricText(t, metric, values[i])}` : ''}${marks.has(i) ? ` · ${[...new Set(marks.get(i).map((m) => m.text))].join(' · ')}` : ''}`;
      const bar = (one, i) => {
        let up = 0, down = 0;
        const total = ups[i] || 1;
        return h('g', { key: one.seq, className: i === k ? 'on' : undefined }, bars[i].map((cat) => {
          if (!cat.value) return null;
          const tall = Math.abs(cat.value) * (dna ? zero / total : scale);
          const y = cat.value > 0 ? zero - (up += tall) : zero + down;
          if (cat.value < 0) down += tall;
          return h('rect', { key: cat.key, x: i * slot + gap / 2, y, width: slot - gap, height: Math.min(tall, H), fill: cat.color, opacity: cat.value < 0 ? 0.45 : undefined });
        }), h('rect', { className: 'hit', x: i * slot, y: 0, width: slot, height: H, onClick: () => onPick(one.seq) }, h('title', null, say(i))));
      };
      const levels = low ? [top, 0, -low] : [1, 0.75, 0.5, 0.25, 0].map((part) => top * part);
      return insightBox('steps', s.steps, { icon: 'timeline', className: 'mgo-in-timeline', extra: h('div', { className: 'mgo-in-controls' },
        segment(s.view, Object.entries(s.views), view, (key) => setView(view === key ? '' : key)),
        h('select', { className: 'mgo-in-select', 'aria-label': s.metric, value: metric, onChange: (event) => setMetric(event.target.value) }, [['', s.metricNone], ...Object.entries(s.metrics)].map(([key, name]) => h('option', { key, value: key }, name))),
        segment(s.per, [['step', s.perStep], ['turn', s.perTurn]], per, setPer), segment(s.mode, [['full', s.full], ['delta', s.delta, undefined, dna]], full ? 'full' : mode, setMode)) },
      data.dropped?.steps ? h('p', { className: 'mgo-note' }, s.stepsCut(data.dropped.steps)) : null,
      h('div', { className: 'mgo-in-axes' },
        h('div', { className: 'mgo-in-axis', 'aria-hidden': true }, dna ? [100, 75, 50, 25, 0].map((n) => h('span', { key: n }, `${n}%`)) : levels.map((n) => h('span', { key: n, style: low ? { position: 'absolute', right: 0, top: `${(100 * (top - n)) / (top + low)}%` } : undefined }, n < 0 ? signed(n) : shortTokens(n)))),
        h('div', { className: 'mgo-in-scroll', ref: scroller, tabIndex: wide ? 0 : undefined, role: wide ? 'group' : undefined, 'aria-label': wide ? s.steps : undefined }, h('div', { style: wide ? { width: `${rows.length * 18}px`, minWidth: '100%' } : undefined },
          h('div', { className: 'mgo-in-marks' }, [...marks].map(([i, list]) => { const first = list[0]; return h('button', { key: i, type: 'button', tabIndex: -1, style: { left: `${((i + 0.5) * 100) / rows.length}%`, color: MARK_COLORS[first.kind] ?? 'var(--mgo-ink2)' }, title: `${stepName(rows[i])} · ${[...new Set(list.map((m) => m.text))].join(' · ')}`, 'aria-label': `${stepName(rows[i])} · ${[...new Set(list.map((m) => m.text))].join(' · ')}`, onClick: () => onPick(rows[i].seq) }, inIcon(first.kind, 12)); })),
          h('svg', { className: 'mgo-in-plot steps', viewBox: `0 0 1000 ${H}`, preserveAspectRatio: 'none', tabIndex: 0, role: 'img', onKeyDown: move, 'aria-label': `${s.steps}: ${say(k)}` },
            levels.map((n) => h('path', { key: n, className: 'grid', d: `M0 ${zero - n * scale}H1000` })), rows.map(bar),
            [...marks].map(([i, list]) => h('path', { key: `m${i}`, className: 'mark', style: { stroke: MARK_COLORS[list[0].kind] }, d: `M${(i + 0.5) * slot} 0V${H}` })),
            runs.map((points, i) => (points.length > 1 ? h('polyline', { key: `l${i}`, className: 'curve', points: points.join(' ') }) : null))),
          h('div', { className: 'mgo-in-turns', 'aria-hidden': true }, turns.map((one) => h('span', { key: one.from, className: turns.length > 1 && one.turn === row.turn ? 'on' : undefined, style: { flexGrow: one.n } }, one.turn))))),
        h('div', { className: 'mgo-in-axis right', 'aria-hidden': true }, read ? [1, 0.75, 0.5, 0.25, 0].map((part) => h('span', { key: part }, metricText(t, metric, high * part))) : null)),
      h(StepDetail, { t, call, data, row, name: per === 'turn' ? s.turnAt(row.turn) : s.stepOf(row.turn, row.step, data.steps.filter((one) => one.turn === row.turn).length) }));
    }

    const catList = (t, cats, { zero = true, over } = {}) => {
      const shares = shareView(cats.map((cat) => cat.value));
      return h('ul', { className: 'mgo-in-cats' }, cats.map((cat, i) => (!cat.value && (!zero || cat.key === 'other') ? null : h('li', { key: cat.key }, dot(cat.color), h('span', { className: 'mgo-grow' }, t.insight.cats[cat.key]), h('b', null, `≈ ${shortTokens(cat.value)}`), h('span', null, over ? fraction(cat.value / over) : shares.parts[i])))));
    };
    const catBar = (cats, of) => { const total = of ?? cats.reduce((n, cat) => n + cat.value, 0); return h('div', { className: 'mgo-in-bar', 'aria-hidden': true }, cats.map((cat) => (cat.value ? h('span', { key: cat.key, style: { width: `${(100 * cat.value) / (total || 1)}%`, backgroundColor: cat.color } }) : null))); };
    /** The call picked: its figures, what the user had said, which results it was given and what it answered. */
    function StepDetail({ t, call, data, row, name }) {
      const s = t.insight;
      const asked = data.nodes.filter((node) => node.parts.um !== undefined && node.seq < row.seq && node.turn === row.turn).at(-1);
      const was = data.steps.findLast((one) => one.seq < (row.begun ?? row.seq));
      const given = data.nodes.filter((node) => nodeCat(node) === 'result' && node.seq < row.seq && node.seq > (was?.seq ?? -1));
      const got = useTexts(call, data.id, { seqs: [...(asked ? [asked.seq] : []), row.seq] });
      const line = (seq) => (got.texts?.[seq]?.blocks ?? []).filter((block) => block.type === 'text').map((block) => block.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 600);
      const fact = (label, value) => (value === undefined ? null : h('span', { key: label }, `${label} `, h('b', null, value)));
      const say = (label, ...body) => h('div', { key: label, className: 'mgo-in-sayline' }, h('span', null, label), h('div', { className: 'mgo-grow' }, ...body));
      const names = (list) => { const counts = new Map(); for (const one of list) counts.set(one, (counts.get(one) ?? 0) + 1); return [...counts].map(([one, n]) => h('code', { key: one }, n > 1 ? `${one} ×${n}` : one)); };
      const text = (seq) => (got.error ? t.loadFailed(describe(t, got.error)) : got.gone ? goneText(s, got.gone) : got.texts ? line(seq) || (got.more && !got.texts[seq] ? s.textUnread : got.over && got.texts[seq]?.blocks.some((block) => block.type === 'text' && block.more) ? s.textOver : null) : t.loading);
      return h('div', { className: 'mgo-in-step', 'data-step': true },
        h('div', { className: 'mgo-section-head' }, h('h4', { className: 'mgo-grow' }, name, h('span', { className: 'mgo-note' }, ` ${row.model}`)), h('span', { className: 'mgo-note' }, `${localDay(row.t)} ${secondText(row.t)}`)),
        h('div', { className: 'mgo-in-pills' }, fact(s.actual, shortTokens(inputOf(row))), fact(s.output, shortTokens(row.output)), fact(s.cache, percent(METRICS.hit(row))), fact(s.speed, speedOf(row) === undefined ? undefined : speedText(speedOf(row))), fact(s.took, spanText(t, row.ms)), row.firstMs === undefined ? null : fact(s.firstOut, duration(row.firstMs))),
        asked ? say(s.kinds.user, h('span', { className: 'mgo-in-clamp' }, text(asked.seq))) : null,
        given.length ? say(s.input, names(given.map((node) => node.name ?? s.cats.result))) : null,
        say(s.reply, text(row.seq) ? h('span', { className: 'mgo-in-clamp' }, text(row.seq)) : null, row.tools?.length ? h('span', { className: 'mgo-in-called' }, names(row.tools)) : null),
        catBar(catSums(NOW_CATS, row.parts)), catList(t, catSums(NOW_CATS, row.parts)));
    }

    /** How full the window is now, and with what. */
    const contextNow = (t, data) => {
      const s = t.insight;
      const cats = catSums(NOW_CATS, partsOf(data.context));
      const sized = cats.reduce((n, cat) => n + cat.value, 0);
      const used = data.lastInput ?? sized;
      return insightBox('now', s.now, { icon: 'now', tip: s.nowNote, extra: h('span', { className: 'mgo-note' }, [data.provider, data.model].filter(Boolean).join(' · ')) },
        sized ? [h('div', { key: 'sum', className: 'mgo-in-used' }, h('b', null, shortTokens(used)), h('span', { className: 'mgo-note mgo-grow' }, data.contextWindow ? s.ofWindow(shortTokens(data.contextWindow)) : 'Token'), data.contextWindow ? [h('b', { key: 'share' }, fraction(used / data.contextWindow)), h('span', { key: 'word', className: 'mgo-note' }, s.used)] : null),
          h('div', { key: 'bar' }, catBar(cats, data.contextWindow ? (sized * data.contextWindow) / Math.min(Math.max(used, 1), data.contextWindow) : undefined)), h('div', { key: 'list' }, catList(t, cats))]
          : h('p', { className: 'mgo-note' }, s.noItems));
    };

    /** Areas in proportion to `tokens`, as square as they can be. From dsh-context's treemap.ts. */
    const squarify = (items, box) => {
      const sized = items.filter((item) => item.tokens > 0).sort((a, b) => b.tokens - a.tokens);
      const total = sized.reduce((n, item) => n + item.tokens, 0);
      if (!total || box.w <= 0 || box.h <= 0) return [];
      const scale = (box.w * box.h) / total;
      const out = [];
      let rem = { ...box };
      let row = [];
      const worst = (areas, side) => { const thick = areas.reduce((a, b) => a + b, 0) / side; return Math.max(...areas.map((a) => { const len = a / thick; return len > thick ? len / thick : thick / len; })); };
      const flush = () => {
        const sum = row.reduce((n, one) => n + one.a, 0);
        const flat = rem.w >= rem.h;
        const thick = sum / (flat ? rem.h : rem.w);
        let along = flat ? rem.y : rem.x;
        for (const one of row) { const len = one.a / thick; out.push({ item: one.item, ...(flat ? { x: rem.x, y: along, w: thick, h: len } : { x: along, y: rem.y, w: len, h: thick }) }); along += len; }
        rem = flat ? { x: rem.x + thick, y: rem.y, w: rem.w - thick, h: rem.h } : { x: rem.x, y: rem.y + thick, w: rem.w, h: rem.h - thick };
        row = [];
      };
      for (const item of sized) {
        const a = item.tokens * scale;
        if (row.length) { const side = Math.min(rem.w, rem.h); if (worst([...row.map((one) => one.a), a], side) > worst(row.map((one) => one.a), side)) flush(); }
        row.push({ item, a });
      }
      flush();
      return out;
    };

    /** Everything the model is sent in one call: by class, each opened to its items, each item to its text as it is in the log now. */
    function ContextBrowser({ t, call, data, at, onPick }) {
      const s = t.insight;
      const [against, setAgainst] = useState('step');
      const [mode, setMode] = useState('full');
      const [map, setMap] = useState(false);
      const [open, setOpen] = useState(undefined);
      const [all, setAll] = useState(false);
      const { steps } = data;
      const i = steps.findIndex((one) => one.seq === at);
      const step = steps[i];
      // Against the call before it, or the last one of the turn before.
      const last = i === -1 ? steps.length : i;
      const turn = step?.turn ?? steps.at(-1)?.turn;
      const before = against === 'step' ? steps[last - 1] : steps.slice(0, last).findLast((one) => one.turn !== turn);
      const now = surfaceAt(data, step?.seq);
      const was = before && surfaceAt(data, before.seq);
      const had = new Set(was?.nodes.map((node) => node.seq));
      const has = new Set(now.nodes.map((node) => node.seq));
      const groups = NOW_CATS.map(([key, color]) => {
        const items = key === 'tools' ? now.tools.map((tool) => ({ ...tool, tool: true, fresh: was ? !was.tools.some((one) => one.name === tool.name) : false })) : now.nodes.filter((node) => nodeCat(node) === key).map((node) => ({ ...node, tokens: nodeTokens(node), fresh: was ? !had.has(node.seq) : false })).reverse();
        const left = !was ? [] : key === 'tools' ? was.tools.filter((tool) => !now.tools.some((one) => one.name === tool.name)) : was.nodes.filter((node) => nodeCat(node) === key && !has.has(node.seq)).map((node) => ({ ...node, tokens: nodeTokens(node) }));
        const sum = (list) => list.reduce((n, item) => n + item.tokens, 0);
        const fresh = items.filter((item) => item.fresh);
        return { key, color, items, fresh, left, tokens: sum(items), more: sum(fresh), less: sum(left), count: key === 'tools' ? now.header?.count ?? 0 : items.length };
      }).filter((group) => group.key !== 'other' || group.items.length);
      const total = groups.reduce((n, group) => n + group.tokens, 0);
      const actual = step ? inputOf(step) : undefined;
      const shares = shareView(groups.map((group) => group.tokens));
      const itemName = (key, item) => (item.tool ? item.name : key === 'user' ? s.kinds.user : key === 'assistant' ? [...new Set(steps.find((one) => one.seq === item.seq)?.tools ?? [])].join(' › ') || s.reply : key === 'system' ? s.cats.system : key === 'inject' || key === 'skill' || key === 'result' ? item.name ?? s.cats[key] : `#${item.seq}`);
      const itemRow = (group, item, gone) => {
        const id = `${group.key} ${item.tool ? item.name : item.seq}`;
        const head = [h('span', { key: 'name', className: 'mgo-grow mgo-ellipsis', title: itemName(group.key, item) }, itemName(group.key, item)), item.bad ? h('span', { key: 'bad', className: 'mgo-tag bad' }, s.failed) : null, gone ? h('span', { key: 'gone', className: 'mgo-tag bad' }, s.gone1) : item.fresh ? h('span', { key: 'new', className: 'mgo-in-up' }, s.new1) : null,
          h('span', { key: 'at', className: 'mgo-note' }, placeText(t, item)), h('b', { key: 'n' }, `≈ ${shortTokens(item.tokens)}`)];
        return unfold({ key: `${gone ? '-' : ''}${id}`, head }, () => (group.key === 'system' && item.sections?.length ? h(SystemPrompt, { t, call, id: data.id, node: item })
          : h(MessageText, { t, call, id: data.id, ...(item.tool ? { seq: now.header.seq, tool: item.at } : { seq: item.seq }) })));
      };
      const listed = (group) => (mode === 'delta' ? [...group.fresh.map((item) => [item]), ...group.left.map((item) => [item, true])] : group.items.map((item) => [item]));
      const section = (group, k) => {
        const items = listed(group);
        const shown = all && open === group.key ? items : items.slice(0, 30);
        return unfold({ key: group.key, className: 'mgo-in-cat', open: open === group.key, onOpen: (on) => { setOpen(on ? group.key : undefined); setAll(false); }, head: [
          dot(group.color), h('strong', { key: 'name' }, s.cats[group.key]), h('span', { key: 'count', className: 'mgo-note mgo-grow' }, s.items(mode === 'delta' ? items.length : group.count)),
          group.more ? h('span', { key: 'up', className: 'mgo-in-up' }, `+${shortTokens(group.more)}`) : null, group.less ? h('span', { key: 'down', className: 'mgo-in-down' }, `−${shortTokens(group.less)}`) : null,
          mode === 'delta' ? null : h('b', { key: 'n' }, `≈ ${shortTokens(group.tokens)}`), mode === 'delta' ? null : h('span', { key: 'p', className: 'mgo-in-pct' }, shares.parts[k])] },
        () => [items.length ? shown.map(([item, gone]) => itemRow(group, item, gone)) : h('p', { key: 'none', className: 'mgo-note' }, mode === 'delta' ? s.noChange : s.noItems),
          items.length > shown.length ? h('button', { key: 'more', type: 'button', className: 'mgo-btn quiet', onClick: () => setAll(true) }, s.showAll(items.length)) : null, group.key === 'tools' && group.count > group.items.length ? h('p', { key: 'cut', className: 'mgo-note' }, s.cut(group.count - group.items.length)) : null]);
      };
      // Items of a kind together, the twelfth and on as one.
      const blocksOf = (group) => {
        const sums = new Map();
        for (const item of group.items) { const name = ['user', 'assistant'].includes(group.key) ? `${itemName(group.key, item)} ${placeText(t, item)}` : itemName(group.key, item); const one = sums.get(name) ?? sums.set(name, { name, tokens: 0, n: 0 }).get(name); one.tokens += item.tokens; one.n += 1; }
        const list = [...sums.values()].sort((a, b) => b.tokens - a.tokens);
        return list.length > 12 ? [...list.slice(0, 11), { name: s.others(list.length - 11), tokens: list.slice(11).reduce((n, one) => n + one.tokens, 0), n: 1 }] : list;
      };
      const share = (box, of) => ({ left: `${(100 * box.x) / of.w}%`, top: `${(100 * box.y) / of.h}%`, width: `${(100 * box.w) / of.w}%`, height: `${(100 * box.h) / of.h}%` });
      const frame = { x: 0, y: 0, w: 640, h: 340 };
      return insightBox('browser', s.browser, { icon: 'browser', extra: h('div', { className: 'mgo-in-controls' },
        h('select', { className: 'mgo-in-select', 'aria-label': s.request, value: step ? String(at) : '', onChange: (event) => onPick(event.target.value === '' ? undefined : Number(event.target.value)) }, h('option', { value: '' }, s.current), steps.slice(-200).reverse().map((one) => h('option', { key: one.seq, value: String(one.seq) }, s.stepAt(one.turn, one.step))), i !== -1 && i < steps.length - 200 ? h('option', { key: 'far', value: String(at) }, s.stepAt(step.turn, step.step)) : null),
        segment(s.compare, [['step', s.vsStep], ['turn', s.vsTurn]], against, setAgainst), segment(s.mode, [['full', s.full], ['delta', s.delta]], mode, setMode)) },
      h('div', { className: 'mgo-in-used small' }, h('strong', { className: 'mgo-grow' }, step ? s.stepAt(step.turn, step.step) : s.nextRequest), h('span', { className: 'mgo-note' }, s.sized(shortTokens(total)), actual ? ` · ${s.actual} ${shortTokens(actual)}` : null),
        h('button', { type: 'button', className: 'mgo-in-mapgo', 'aria-pressed': map, 'aria-label': s.map, title: s.map, onClick: () => setMap(!map) }, glyph(16, 'M2 2h7v12H2zM9 2h5v5H9zM9 7h5v7H9z'))),
      catBar(groups.map((group) => ({ key: group.key, color: group.color, value: group.tokens }))),
      data.dropped?.nodes ? h('p', { className: 'mgo-note' }, s.itemsCut(data.dropped.nodes)) : null,
      map && total ? h('div', { className: 'mgo-in-map', role: 'img', 'aria-label': `${s.map}: ${groups.filter((g) => g.tokens).map((g) => `${s.cats[g.key]} ${Math.round((100 * g.tokens) / total)}%`).join(', ')}` }, squarify(groups.map((group) => ({ ...group })), frame).map((box) => h('div', { key: box.item.key, className: 'mgo-in-region', style: { ...share(box, frame), '--c': box.item.color } },
        h('span', { className: 'mgo-ellipsis' }, `${s.cats[box.item.key]} ${shortTokens(box.item.tokens)}`), h('div', null, squarify(blocksOf(box.item), { x: 0, y: 0, w: box.w, h: box.h }).map((one) => h('span', { key: one.item.name, style: share(one, { w: box.w, h: box.h }), title: `${one.item.name}${one.item.n > 1 ? ` ×${one.item.n}` : ''} · ≈ ${shortTokens(one.item.tokens)}` }, h('span', null, one.item.name))))))) : null,
      h('div', { className: 'mgo-in-groups' }, groups.map(section)));
    }

    /** The system prompt by the sections DSH put it together from: how much of it each takes, the ones before and after DSH's own text by name. */
    function SystemPrompt({ t, call, id, node }) {
      const s = t.insight;
      const shares = shareView(node.sections.map((one) => one.tokens));
      const nameOf = (name) => (/persona-prefix$/.test(name) ? s.prefix : /persona-suffix$/.test(name) ? s.suffix : name);
      const colored = node.sections.map((one, i) => ({ key: String(i), value: one.tokens, color: /persona-(prefix|suffix)$/.test(one.name) ? (one.name.endsWith('prefix') ? '#3b82f6' : '#ec4899') : nameColor(one.name) }));
      return h('div', { className: 'mgo-in-system' }, h('p', { className: 'mgo-note' }, s.sections(node.sections.length)), catBar(colored), node.sections.map((one, i) => unfold({ key: i, head: [
        dot(colored[i].color), h('span', { key: 'name', className: 'mgo-grow mgo-ellipsis', title: one.name }, nameOf(one.name)), h('b', { key: 'n' }, `≈ ${shortTokens(one.tokens)}`), h('span', { key: 'p', className: 'mgo-in-pct' }, shares.parts[i])] }, () => h(MessageText, { t, call, id, seq: node.seq, index: one.block ?? -1 }))));
    }

    // ------------------------------------------------------ Insight: events, files, commands
    // Leave a selected filter available even if refreshing the log clears that category.
    const activityFilter = (label, options, kind, setKind) => {
      const available = options.filter(([key, , count]) => key === 'all' || count > 0 || kind === key);
      return available.length > 1 ? segment(label, available, kind, setKind) : null;
    };
    function ContextEvents({ t, call, data }) {
      const s = t.insight;
      const [kind, setKind] = useState('all');
      const count = (name) => data.events.filter((event) => event.kind === name).length;
      const rows = data.events.filter((event) => kind === 'all' || event.kind === kind).reverse();
      const text = (e) => [
        e.kind === 'plan' ? (e.on ? s.planOn : s.planOff) : e.kind === 'todo' ? s.todoDone(e.done, e.count) : e.kind === 'model' ? [e.from, e.name].filter(Boolean).join(' → ') : e.kind === 'task' ? [s.taskNames[e.name], e.subject].filter(Boolean).join(' · ') : e.kind === 'compaction' && e.count ? s.compacted(e.count) : e.name, e.who].filter(Boolean).join(' · ');
      const size = (e) => (!e.tokens ? null : h('b', { key: 'n', className: e.kind === 'compaction' || e.kind === 'prune' ? 'mgo-in-down' : 'mgo-in-up' }, `${e.kind === 'compaction' || e.kind === 'prune' ? '−' : '+'}${shortTokens(e.tokens)}`));
      const row = (e, i) => {
        const head = [h('span', { key: 'icon', className: 'mgo-in-icon', style: { color: MARK_COLORS[e.kind] } }, inIcon(e.kind, 13)), h('span', { key: 'name', className: 'mgo-grow mgo-ellipsis', title: text(e) }, h('b', null, s.eventNames[e.kind] ?? e.kind), text(e) ? ` · ${text(e)}` : null), h('span', { key: 'at', className: 'mgo-note' }, placeText(t, e)), size(e), h('span', { key: 't', className: 'mgo-note', title: localDay(e.t) }, secondText(e.t))];
        return e.kind === 'inject' || e.kind === 'skill' ? unfold({ key: `${e.seq} ${i}`, head }, () => h(MessageText, { t, call, id: data.id, seq: e.seq })) : h('div', { key: `${e.seq} ${i}`, className: 'mgo-in-fold flat' }, h('div', null, head));
      };
      return insightBox('events', s.events, { icon: 'events', extra: activityFilter(s.events, [['all', t.rangeAll, data.events.length], ...['inject', 'compaction', 'prune', 'model'].map((name) => [name, s.eventShort[name], count(name)])], kind, setKind) },
        rows.length ? h('div', { className: 'mgo-in-rows', tabIndex: 0, role: 'group', 'aria-label': s.events }, rows.map(row)) : h('p', { className: 'mgo-note' }, s.noEvents),
        data.dropped?.events ? h('p', { className: 'mgo-note' }, s.cut(data.dropped.events)) : null);
    }

    const isImage = (op) => op.tool === 'read_image';
    /** Files read, written and searched. `who`: which agents touched each, in a team. */
    function FileActivity({ t, id = 'files', title, files, more, cwd, agents }) {
      const s = t.insight;
      const [kind, setKind] = useState('all');
      const [sort, setSort] = useState('lines');
      const [query, setQuery] = useState('');
      const [agent, setAgent] = useState('');
      const images = (f) => f.ops.filter(isImage).length;
      const has = { all: () => true, r: (f) => f.r > images(f), w: (f) => f.w, s: (f) => f.s, image: images };
      const count = { all: (f) => f.r + f.w + f.s, r: (f) => f.r - images(f), w: (f) => f.w, s: (f) => f.s, image: images };
      const sum = (key) => files.reduce((n, f) => n + count[key](f), 0);
      const words = query.trim().toLowerCase();
      const by = { count: (a, b) => count.all(b) - count.all(a), lines: (a, b) => b.added + b.removed - a.added - a.removed, last: (a, b) => b.last - a.last, path: (a, b) => a.path.localeCompare(b.path), name: (a, b) => folderName(a.path).localeCompare(folderName(b.path)) }[sort];
      const rows = files.filter((f) => has[kind](f) && (!words || f.path.toLowerCase().includes(words)) && (!agent || f.who?.some((one) => one.id === agent))).sort((a, b) => by(a, b) || b.last - a.last);
      const shown = (file) => (cwd && file.startsWith(`${cwd}/`) ? `./${file.slice(cwd.length + 1)}` : file);
      const added = files.reduce((n, f) => n + f.added, 0);
      const removed = files.reduce((n, f) => n + f.removed, 0);
      const lines = (f) => [f.added ? h('b', { key: 'a', className: 'mgo-in-up' }, `+${f.added}`) : null, f.removed ? h('b', { key: 'r', className: 'mgo-in-down' }, `−${f.removed}`) : null];
      return insightBox(id, title ?? s.files, { icon: 'files', note: [h('span', { key: 'n' }, s.filesN(files.length + (more > 0 ? more : 0))), ' ', ...lines({ added, removed })],
        extra: activityFilter(s.files, [['all', t.rangeAll, sum('all')], ['r', s.read, sum('r')], ['w', s.write, sum('w')], ['s', s.searched, sum('s')], ['image', s.image, sum('image')]], kind, setKind) },
      files.length ? h('div', { className: 'mgo-in-tools' }, agents ? h('select', { className: 'mgo-in-select', 'aria-label': s.agent, value: agent, onChange: (event) => setAgent(event.target.value) }, h('option', { value: '' }, s.allAgents), agents.map((one) => h('option', { key: one.id, value: one.id }, one.name))) : null,
        searchBox(s.findPath, query, setQuery), segment(s.sort, Object.entries(s.fileSorts), sort, setSort)) : null,
      rows.length ? h('div', { className: 'mgo-in-rows', tabIndex: 0, role: 'group', 'aria-label': title ?? s.files }, rows.map((f) => {
        const text = shown(f.path);
        const name = folderName(f.path);
        return unfold({ key: f.path, head: [h('span', { key: 'path', className: 'mgo-grow mgo-ellipsis', title: f.path }, h('span', { className: 'mgo-dim' }, text.slice(0, text.length - name.length)), h('b', null, name)),
          ...(f.who ?? []).slice(0, 2).map((one) => h('span', { key: one.id, className: 'mgo-in-who', style: { '--c': one.color } }, one.name)), f.who?.length > 2 ? h('span', { key: 'w', className: 'mgo-note' }, `+${f.who.length - 2}`) : null,
          f.r ? h('span', { key: 'r', className: 'mgo-tag plain' }, `${s.read} ${f.r}`) : null, f.w ? h('span', { key: 'w1', className: 'mgo-tag' }, `${s.write} ${f.w}`) : null, f.s ? h('span', { key: 's', className: 'mgo-tag plain' }, `${s.searched} ${f.s}`) : null, f.bad ? h('span', { key: 'b', className: 'mgo-tag bad' }, s.bad(f.bad)) : null, ...lines(f), h('span', { key: 't', className: 'mgo-note', title: localDay(f.last) }, secondText(f.last))] },
        () => h('ul', { className: 'mgo-in-ops' }, f.ops.slice().reverse().map((op, i) => h('li', { key: i }, h('code', null, op.tool), op.who ? h('span', { className: 'mgo-note' }, op.who) : null, op.bad ? h('span', { className: 'mgo-tag bad' }, s.failed) : null, h('span', { className: 'mgo-grow' }), op.added || op.removed ? lines({ added: op.added ?? 0, removed: op.removed ?? 0 }) : null, h('span', { className: 'mgo-note' }, placeText(t, op)), h('span', { className: 'mgo-note' }, secondText(op.t)))),
          count.all(f) > f.ops.length ? h('li', { className: 'mgo-note' }, s.cut(count.all(f) - f.ops.length)) : null));
      })) : h('p', { className: 'mgo-note' }, files.length ? s.noMatchRow : s.noFiles),
      more > 0 ? h('p', { className: 'mgo-note' }, s.cut(more)) : null);
    }

    const SLOW_MS = 10_000;
    /** The commands of a session with their full text and output, read from its log and shown here only. */
    function CommandPanel({ t, call, data }) {
      const s = t.insight;
      const [kind, setKind] = useState('all');
      const [sort, setSort] = useState('last');
      const [query, setQuery] = useState('');
      const list = data.commands;
      const is = { all: () => true, bad: (c) => c.bad, slow: (c) => c.ms >= SLOW_MS, bg: (c) => c.bg === true };
      const n = (key) => list.filter(is[key]).length;
      const words = query.trim().toLowerCase();
      const rows = list.filter((c) => is[kind](c) && (!words || `${c.cmd ?? ''} ${c.program}`.toLowerCase().includes(words))).sort((a, b) => (sort === 'slow' ? b.ms - a.ms : b.t - a.t));
      const line = (c) => (c.cmd || c.program).replace(/\s+/g, ' ').trim();
      const slowest = list.reduce((best, c) => (!best || c.ms > best.ms ? c : best), undefined);
      const programs = data.programs.rows;
      const worst = programs.filter((p) => p.failed).sort((a, b) => b.failed - a.failed)[0];
      const top = Math.max(1, ...programs.map((p) => p.calls));
      const box = (label, value, tone) => h('div', { key: label, className: 'mgo-in-stat' }, h('b', { className: tone }, value), h('span', null, label));
      return insightBox('commands', s.commands, { icon: 'command', tip: s.commandNote, extra: activityFilter(s.commands, [['all', t.rangeAll, n('all')], ['bad', s.failed, n('bad')], ['slow', s.slow, n('slow')], ['bg', s.background, n('bg')]], kind, setKind) },
        list.length ? h('div', { className: 'mgo-in-commands' },
          h('div', { className: 'mgo-in-side' }, h('h4', null, s.summary),
            h('div', { className: 'mgo-in-stats two' }, box(s.runsN, list.length.toLocaleString()), box(s.ranFor, spanText(t, list.reduce((sum, c) => sum + c.ms, 0))), box(`${s.failed} · ${percent(n('bad') / list.length)}`, n('bad').toLocaleString(), n('bad') ? 'mgo-in-down' : undefined), box(s.background, n('bg').toLocaleString())),
            slowest || worst ? [h('h4', { key: 'h' }, s.notable), h('ul', { key: 'l', className: 'mgo-in-notable' }, slowest ? h('li', null, h('span', null, s.slowest), h('code', { className: 'mgo-grow mgo-ellipsis', title: line(slowest) }, line(slowest)), h('b', null, spanText(t, slowest.ms))) : null, worst ? h('li', null, h('span', null, s.mostFailed), h('code', { className: 'mgo-grow mgo-ellipsis' }, worst.name), h('b', { className: 'mgo-in-down' }, `×${worst.failed}`)) : null)] : null,
            h('h4', null, `${s.programs} · ${programs.length}`), h('ul', { className: 'mgo-in-names' }, programs.slice(0, 8).map((p) => h('li', { key: p.name }, h('div', null, h('span', { className: 'mgo-in-name' }, dot(nameColor(p.name)), h('span', { className: 'mgo-ellipsis mgo-grow' }, p.name), h('span', { className: 'mgo-in-count' }, `×${p.calls}`)), h('span', { className: 'mgo-in-line', 'aria-hidden': true }, h('span', { style: { width: `${(100 * p.calls) / top}%`, backgroundColor: nameColor(p.name) } })))))),
            programs.length > 8 ? h('p', { className: 'mgo-note' }, s.cut(programs.length - 8)) : null),
          h('div', { className: 'mgo-in-main' }, h('div', { className: 'mgo-in-tools' }, searchBox(s.findCommand, query, setQuery), segment(s.sort, [['last', s.newest], ['slow', s.slowest]], sort, setSort)),
            rows.length ? h('div', { className: 'mgo-in-rows', tabIndex: 0, role: 'group', 'aria-label': s.commands }, rows.map((c) => unfold({ key: `${c.seq} ${c.t}`, head: [
              h('span', { key: 'ok', className: c.bad ? 'mgo-in-down' : 'mgo-in-up', role: 'img', 'aria-label': c.bad ? s.failed : s.ok }, c.bad ? '✕' : '✓'), h('code', { key: 'cmd', className: 'mgo-grow mgo-ellipsis', title: line(c) }, line(c)), c.bg ? h('span', { key: 'bg', className: 'mgo-tag plain' }, s.background) : null, h('b', { key: 'ms' }, spanText(t, c.ms)), h('span', { key: 'at', className: 'mgo-note' }, placeText(t, c)), h('span', { key: 't', className: 'mgo-note', title: localDay(c.t) }, secondText(c.t))] },
            () => h('div', { className: 'mgo-in-text' }, h('span', { className: 'mgo-tag plain' }, s.command), h('pre', { tabIndex: 0 }, c.cmd || c.program), c.cmdMore ? h('p', { className: 'mgo-note' }, s.textCut(c.cmdMore.toLocaleString())) : null, h('span', { className: 'mgo-tag plain' }, c.exit === undefined ? s.outputOf : `${s.outputOf} · ${s.exit(c.exit)}`), h(MessageText, { t, call, id: data.id, seq: c.seq }))))) : h('p', { className: 'mgo-note' }, s.noMatchRow),
            data.dropped?.commands ? h('p', { className: 'mgo-note' }, s.cut(data.dropped.commands)) : null)) : h('p', { className: 'mgo-note' }, s.noCommands));
    }

    // ------------------------------------------------------ Insight: a team of agents
    const NODE = { w: 146, h: 78, gap: 10, level: 116, pad: 8, wide: 480 };
    /** Where each agent's card goes: children under their parent, a level that is too wide in rows. From dsh-context's agentTree.ts. */
    const layoutTeam = (agents) => {
      const kids = new Map();
      const ids = new Set(agents.map((one) => one.id));
      for (const one of agents.slice(1)) { const parent = ids.has(one.parent) ? one.parent : agents[0].id; kids.set(parent, [...(kids.get(parent) ?? []), one]); }
      const slot = NODE.w + NODE.gap;
      const at = new Map();
      let leaves = 0, deepest = 0;
      const place = (node, depth) => {
        const mine = kids.get(node.id) ?? [];
        deepest = Math.max(deepest, depth);
        const slots = mine.map((kid) => place(kid, depth + 1));
        const x = slots.length ? (slots[0] + slots.at(-1)) / 2 : (leaves += 1) - 1;
        at.set(node.id, { x: (x + 0.5) * slot, y: NODE.pad + depth * NODE.level });
        return x;
      };
      place(agents[0], 0);
      const per = Math.floor(NODE.wide / slot);
      let width = leaves * slot, height = NODE.pad + deepest * NODE.level + NODE.h + 12;
      if (leaves > per) {
        at.clear();
        width = per * slot;
        let row = 0;
        for (let level = [agents[0]]; level.length;) {
          for (let k = 0; k < level.length; k += per) { const line = level.slice(k, k + per); line.forEach((one, i) => at.set(one.id, { x: (width - line.length * slot) / 2 + (i + 0.5) * slot, y: NODE.pad + row * NODE.level })); row += 1; }
          level = level.flatMap((one) => kids.get(one.id) ?? []);
        }
        height = NODE.pad + (row - 1) * NODE.level + NODE.h + 12;
      }
      return { at, width, height, links: agents.slice(1).map((one) => { const parent = ids.has(one.parent) ? one.parent : agents[0].id; const [a, b] = [at.get(parent), at.get(one.id)]; return { from: parent, to: one.id, color: one.color, x1: a.x, y1: a.y + NODE.h, x2: b.x, y2: b.y }; }) };
    };
    const linkPath = ({ x1, y1, x2, y2 }) => { const k = Math.min(96, Math.max(20, (y2 - y1) * 0.5)); return `M${x1} ${y1}C${x1} ${y1 + k} ${x2} ${y2 - k} ${x2} ${y2}`; };
    const initials = (name) => ([...name][0]?.match(/[\u3000-\uffff]/) ? [...name].slice(0, 2).join('') : name.replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase()) || '·';
    const face = (one, size) => h('span', { className: `mgo-in-face${size ? ` ${size}` : ''}`, style: { '--c': one.color }, 'aria-hidden': true }, initials(one.name));
    const MINUTE = 60_000;
    const SPANS = [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 1440, 2880, 10080];
    /**
     * How much each agent's context grew, minute by minute of the time any of them worked (the hours nobody did are
     * left out), and the moments one started another or reported back. After dsh-context's pulseIncrementModel.ts.
     */
    const teamSeries = (agents, talks) => {
      const spans = [];
      for (const one of agents) for (const [from, , to] of one.grown ?? []) spans.push([from, Math.max(to, from + 1)]);
      spans.sort((a, b) => a[0] - b[0]);
      const busy = [];
      for (const [from, to] of spans) { const last = busy.at(-1); if (last && from <= last.to) last.to = Math.max(last.to, to); else busy.push({ from, to, before: last ? last.before + last.to - last.from : 0 }); }
      const total = busy.length ? busy.at(-1).before + busy.at(-1).to - busy.at(-1).from : 0;
      if (!total) return undefined;
      const each = (SPANS.find((n) => total / (n * MINUTE) <= 48) ?? Math.ceil(total / MINUTE / 48)) * MINUTE;
      const count = Math.max(1, Math.ceil(total / each));
      const bucket = (time) => { let run = busy[0]; for (const one of busy) if (one.from <= time) run = one; return Math.max(0, Math.min(count - 1, Math.floor((run.before + Math.min(Math.max(time, run.from), run.to) - run.from) / each))); };
      const values = new Map(agents.map((one) => { const row = Array(count).fill(0); for (const [time, more] of one.grown ?? []) row[bucket(time)] += more; return [one.id, row]; }));
      return { count, each, total, values, flags: talks.filter((one) => one.kind === 'delegation' || one.kind === 'settled').map((one) => ({ ...one, bucket: bucket(one.t) })) };
    };
    /** Who told whom what: agents started, messages, reports, oldest first. Names go by what started them. */
    const teamTalks = (agents) => {
      const byId = new Map(agents.map((one) => [one.id, one]));
      const named = new Map(agents.map((one) => [one.name, one]));
      const out = [];
      for (const one of agents) {
        for (const row of one.talk?.started ?? []) out.push({ key: `d ${one.id} ${row.to}`, kind: 'delegation', t: row.t, seq: row.seq, from: one.id, to: row.to, team: row.team, text: byId.get(row.to)?.talk?.prompt?.text, more: byId.get(row.to)?.talk?.prompt?.more, log: one.id });
        for (const row of one.talk?.inbox ?? []) out.push({ key: `m ${one.id} ${row.seq}`, kind: row.kind, t: row.t, seq: row.seq, from: byId.has(row.from) ? row.from : named.get(row.fromName)?.id, fromName: row.fromName, to: one.id, text: row.text, more: row.more, log: one.id });
      }
      return out.sort((a, b) => a.t - b.t || a.seq - b.seq);
    };
    const teamLeft = (agents) => agents.reduce((n, one) => n + (one.talk?.left ?? 0), 0);

    /** The agents of a session together: how they grew, who started whom, what they told each other, their tasks and files. */
    function TeamView({ t, call, id, version, onPick }) {
      const s = t.insight;
      const state = useLoad(call, 'insightTeam', `${id} ${version}`, () => ({ sessionId: id }), true);
      const sessionOf = useSessionRows();
      const [picked, setPicked] = useState(undefined);
      const [minute, setMinute] = useState(undefined);
      const [lit, setLit] = useState(undefined);
      const [only, setOnly] = useState('all');
      const data = state.value;
      if (!data) return h(Pending, { t, state });
      if (!data.found) return h('p', { className: 'mgo-notice' }, goneText(s, data));
      const labels = new Map();
      for (const one of data.members) for (const row of one.talk?.started ?? []) labels.set(row.to, row);
      const members = [data.members[0], ...data.members.slice(1).sort((a, b) => (a.start ?? 0) - (b.start ?? 0))];
      const agents = members.map((one, k) => { const label = labels.get(one.id); return { ...one, color: agentColor(k), team: label?.team, name: k ? label?.name ?? label?.label ?? sessionOf(one.id)?.title ?? one.talk?.title ?? s.agentN(k) : s.lead, about: k ? label?.label : sessionOf(one.id)?.title ?? one.talk?.title }; });
      const byId = new Map(agents.map((one) => [one.id, one]));
      const current = byId.get(id) ?? agents[0];
      const talks = teamTalks(agents);
      const series = teamSeries(agents, talks);
      const running = agents.filter((one) => one.busy).length;
      const role = (one) => (one === agents[0] ? s.lead : one.team ? s.mate : s.sub);
      const tasks = [
        ...(agents[0].talk?.tasks ?? []).map((task) => { const owner = byId.get(task.owner) ?? agents.find((one) => one.name === task.ownerName); return { key: `t ${task.id}`, status: task.status, title: task.subject ?? task.id, text: task.about, owner, who: owner?.name ?? task.ownerName, t: task.t, kind: s.sharedTask, after: task.after }; }),
        ...talks.filter((one) => one.kind === 'delegation').map((one) => { const to = byId.get(one.to); return { key: one.key, status: to?.busy ? 'in_progress' : talks.some((other) => other.kind === 'settled' && other.from === one.to) ? 'completed' : 'pending', idle: true, title: to?.about ?? to?.name ?? s.sub, text: one.text, owner: to, who: to?.name, t: one.t, kind: s.talks.delegation }; })];
      const messages = talks.filter((one) => one.kind !== 'delegation').length;
      const tile = (label, value) => h('div', { key: label, className: 'mgo-in-stat' }, h('b', null, value.toLocaleString()), h('span', null, label));
      const graph = () => {
        // Those above a running agent stay, faded: without them it would hang from an agent that did not start it.
        const above = new Set();
        if (only === 'busy') for (const one of agents) if (one.busy) for (let up = byId.get(one.parent); up && !above.has(up.id); up = byId.get(up.parent)) above.add(up.id);
        const shown = only === 'busy' ? agents.filter((one) => one === agents[0] || one.busy || above.has(one.id)) : agents;
        const idle = (one) => only === 'busy' && !one.busy;
        const { at, width, height, links } = layoutTeam(shown);
        const near = lit && new Set([lit, byId.get(lit)?.parent, ...shown.filter((one) => one.parent === lit).map((one) => one.id)]);
        return insightBox('graph', s.graph, { icon: 'fleet', note: s.graphNote, extra: segment(s.graph, [['all', t.rangeAll, agents.length], ['busy', s.running, running]], only, setOnly) },
          h('div', { className: 'mgo-in-keys left' }, NOW_CATS.slice(0, 7).map(([key, color]) => h('span', { key }, dot(color), s.cats[key]))),
          h('div', { className: 'mgo-in-stage', tabIndex: 0, role: 'group', 'aria-label': s.graph }, h('div', { style: { width, height } },
            h('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': true }, links.map((link) => h('g', { key: link.to, className: near && !(near.has(link.to) && near.has(link.from)) ? 'dim' : undefined }, h('path', { d: linkPath(link), stroke: link.color, fill: 'none', className: byId.get(link.to).busy ? 'live' : undefined }), h('circle', { cx: link.x1, cy: link.y1, r: 2, fill: link.color }), h('circle', { cx: link.x2, cy: link.y2, r: 3, fill: link.color })))),
            shown.map((one) => { const spot = at.get(one.id); const cats = catSums(NOW_CATS, one.context); const sized = cats.reduce((n, cat) => n + cat.value, 0); const full = one.contextTokens && one.contextWindow ? one.contextTokens / one.contextWindow : undefined;
              return h('button', { key: one.id, type: 'button', className: `mgo-in-agent${one === current ? ' me' : ''}${(near ? !near.has(one.id) : idle(one)) ? ' dim' : ''}`, style: { left: spot.x - NODE.w / 2, top: spot.y, width: NODE.w, height: NODE.h, '--c': one.color }, title: one === current ? one.about ?? one.name : s.openHint, onMouseEnter: () => setLit(one.id), onMouseLeave: () => setLit(undefined), onFocus: () => setLit(one.id), onBlur: () => setLit(undefined), onClick: () => (one === current ? undefined : onPick(one.id)) },
                h('span', { className: 'mgo-in-name' }, face(one), h('b', { className: 'mgo-ellipsis mgo-grow' }, one.name), one === current ? h('span', { className: 'mgo-tag plain' }, s.currentOne) : one.busy ? h('span', { className: 'mgo-tag' }, s.running) : idle(one) ? h('span', { className: 'mgo-tag plain' }, s.stoppedOne) : null),
                h('span', { className: 'mgo-in-name' }, h('span', { className: 'mgo-grow' }, `${shortTokens(one.tokens)} Token`), h('span', { className: 'mgo-note' }, s.stepsN(one.steps))),
                h('span', { className: 'mgo-in-name' }, h('span', { className: 'mgo-in-bar mgo-grow' }, cats.map((cat) => (cat.value ? h('span', { key: cat.key, style: { width: `${(100 * cat.value * Math.min(1, full ?? 1)) / sized}%`, backgroundColor: cat.color } }) : null))), full === undefined ? null : h('small', null, fraction(full)))); }))),
          shown.some(idle) ? h('p', { className: 'mgo-note' }, s.graphAbove(shown.filter(idle).length)) : null);
      };
      return h('div', { className: 'mgo-in-stack' },
        h('section', { key: 'team', className: 'mgo-box mgo-in-team', 'data-insight': 'team' }, h('div', { className: 'mgo-grow' }, h('h3', { className: 'mgo-box-title' }, s.team), h('p', { className: 'mgo-note' }, s.teamNote)), h('div', { className: 'mgo-in-stats' }, tile(s.agentsN, agents.length), tile(s.running, running), tile(s.work, tasks.length), tile(s.messages, messages))),
        data.left ? h('p', { key: 'left', className: 'mgo-notice', role: 'status' }, s.agentsCut(data.left)) : null,
        agents.some((one) => one.unread) ? h('p', { key: 'unread', className: 'mgo-notice warn', role: 'status' }, s.unread(agents.filter((one) => one.unread).length)) : null,
        agents.some((one) => one.partial) ? h('p', { key: 'partial', className: 'mgo-notice warn', role: 'status' }, s.agentsPartial(agents.filter((one) => one.partial).length)) : null,
        agents.some((one) => one.skipped) ? h('p', { key: 'skipped', className: 'mgo-notice warn', role: 'status' }, s.agentsSkipped(agents.filter((one) => one.skipped).length)) : null,
        h('div', { key: 'grow', className: 'mgo-in-pair wide-left' }, series ? h(TeamGrowth, { t, agents, current, series, minute, onMinute: setMinute, onPick: setPicked }) : null,
          insightBox('spent', s.teamTokens, { note: minute === undefined ? s.total : s.minuteAt(minuteText(series, minute)), icon: 'tokens', extra: h('strong', null, shortTokens(agents.reduce((n, one) => n + (minute === undefined ? one.tokens : series.values.get(one.id)[minute]), 0))) },
            h('p', { className: 'mgo-note' }, minute === undefined ? `${s.agentsAndSteps(agents.length, agents.reduce((n, one) => n + one.steps, 0))} · ${costText(costsOf(agents.map((one) => one.cost)))}` : s.minuteNote),
            h('ul', { className: 'mgo-in-spent' }, (() => { const amounts = agents.map((one) => (minute === undefined ? one.tokens : series.values.get(one.id)[minute])); const top = Math.max(1, ...amounts); return agents.map((one, k) => h('li', { key: one.id }, dot(one.color), h('span', { className: 'mgo-grow mgo-ellipsis', title: one.name }, one === current && k ? `${one.name} (${s.currentOne})` : one.name), h('span', { className: 'mgo-in-line', 'aria-hidden': true }, h('span', { style: { width: `${(100 * amounts[k]) / top}%`, backgroundColor: one.color } })), h('b', null, shortTokens(amounts[k])))); })()))),
        h('div', { key: 'net', className: 'mgo-in-pair' }, graph(), h('div', { className: 'mgo-in-stack' }, h(TeamLanes, { t, agents, talks, role, picked, onPick: setPicked, onAgent: onPick }), h(TeamTasks, { t, tasks }))),
        h(TalkInspector, { key: 'talks', t, agents, byId, talks, role, picked, onPick: setPicked, onAgent: onPick, left: teamLeft(agents) }),
        h(FileActivity, { key: 'files', t, id: 'team-files', title: s.teamFiles, cwd: agents[0].cwd, agents, files: teamFiles(agents) }));
    }
    const teamFiles = (agents) => {
      const files = new Map();
      for (const one of agents) for (const f of one.files ?? []) {
        const sum = files.get(f.path) ?? files.set(f.path, { path: f.path, r: 0, w: 0, s: 0, bad: 0, added: 0, removed: 0, last: 0, ops: [], who: [] }).get(f.path);
        for (const key of ['r', 'w', 's', 'bad', 'added', 'removed']) sum[key] += f[key];
        sum.last = Math.max(sum.last, f.last);
        sum.ops.push(...f.ops.map((op) => ({ ...op, who: one.name })));
        sum.who.push({ id: one.id, name: one.name, color: one.color });
      }
      for (const f of files.values()) f.ops.sort((a, b) => a.t - b.t);
      return [...files.values()];
    };
    const minuteText = (series, bucket) => { const m = Math.round((bucket * series.each) / MINUTE); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
    /** The current agent's growth above, the others' stacked below it, on one clock. */
    function TeamGrowth({ t, agents, current, series, minute, onMinute, onPick }) {
      const s = t.insight;
      const others = agents.filter((one) => one !== current);
      const H = 60;
      const w = 1000 / series.count;
      const mine = series.values.get(current.id);
      const sums = Array.from({ length: series.count }, (_, k) => others.reduce((n, one) => n + series.values.get(one.id)[k], 0));
      const flags = new Map();
      for (const flag of series.flags) flags.set(flag.bucket, [...(flags.get(flag.bucket) ?? []), flag]);
      const area = (values, color) => { const top = Math.max(1, ...values); return h('path', { fill: color, fillOpacity: 0.28, stroke: color, d: `M0 ${H}${values.map((v, k) => `L${k * w} ${H - ((H - 3) * v) / top}H${(k + 1) * w}`).join('')}V${H}Z` }); };
      const top = Math.max(1, ...sums);
      const nameOf = (one) => agents.find((agent) => agent.id === one)?.name ?? s.sub;
      const lane = (key, label, values, drawing) => h('div', { key, className: 'mgo-in-grow' }, h('div', null, h('span', { className: 'mgo-note' }, label), h('b', null, `+${shortTokens(minute === undefined ? values.reduce((a, b) => a + b, 0) : values[minute])}`), h('span', { className: 'mgo-note' }, s.peak(shortTokens(Math.max(...values, 0))))),
        h('svg', { className: 'mgo-in-plot', viewBox: `0 0 1000 ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `${label} +${shortTokens(values.reduce((a, b) => a + b, 0))}`, onMouseLeave: () => onMinute(undefined) }, drawing, [...flags.keys()].map((k) => h('path', { key: `f${k}`, className: 'mark', d: `M${(k + 0.5) * w} 0V${H}` })),
          values.map((_, k) => h('rect', { key: k, className: `over${k === minute ? ' at' : ''}`, x: k * w, y: 0, width: w, height: H, onMouseEnter: () => onMinute(k) }))));
      const move = (event) => {
        if (event.key === 'Escape') { onMinute(undefined); return; }
        const to = { ArrowLeft: (minute ?? series.count) - 1, ArrowRight: (minute ?? -1) + 1, Home: 0, End: series.count - 1 }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        onMinute(Math.max(0, Math.min(series.count - 1, to)));
      };
      const at = minute === undefined ? '' : `${s.minuteAt(minuteText(series, minute))}: ${s.mineGrew} +${shortTokens(mine[minute])}${others.length ? ` · ${s.othersGrew} +${shortTokens(sums[minute])}` : ''}`;
      return insightBox('growth', s.teamTime, { icon: 'timeline', tip: s.teamTimeNote, extra: h('span', { className: 'mgo-note' }, s.worked(spanText(t, series.total))) },
        h('div', { className: 'mgo-in-grown', tabIndex: 0, role: 'group', 'aria-label': `${s.teamTime} · ${s.growKeys}`, onKeyDown: move, onBlur: (event) => { if (event.target === event.currentTarget) onMinute(undefined); } }, h('span', { className: 'mgo-vh', 'aria-live': 'polite' }, at), h('div', { className: 'mgo-in-marks' }, [...flags].map(([k, list]) => { const text = list.map((one) => (one.kind === 'delegation' ? s.startedOne(nameOf(one.to)) : s.reported(nameOf(one.from)))).join(' · '); return h('button', { key: k, type: 'button', title: text, 'aria-label': text, style: { left: `${((k + 0.5) * 100) / series.count}%`, color: agents.find((one) => one.id === (list[0].kind === 'delegation' ? list[0].to : list[0].from))?.color ?? 'var(--mgo-ink2)' }, onClick: () => onPick(list[0].key) }, inIcon(list[0].kind === 'delegation' ? 'agent' : 'task', 12)); })),
          lane('me', s.mineGrew, mine, area(mine, current.color)),
          others.length ? lane('others', s.othersGrew, sums, sums.map((_, k) => { let up = 0; return h('g', { key: k }, others.map((one) => { const v = ((H - 3) * series.values.get(one.id)[k]) / top; if (!v) return null; up += v; return h('rect', { key: one.id, x: k * w, y: H - up, width: w, height: v, fill: one.color, fillOpacity: 0.75 }); })); })) : null,
          h('div', { className: 'mgo-in-scale', 'aria-hidden': true }, [0, 0.5, 1].map((at) => h('span', { key: at }, minuteText(series, Math.round(series.count * at)))))));
    }

    /** Rows of a team's lists drawn at once. */
    const LISTED = 200;
    /** A lane for each agent, an arrow for each thing one gave or told another. */
    function TeamLanes({ t, agents, talks, role, picked, onPick, onAgent }) {
      const s = t.insight;
      const [order, setOrder] = useState('first');
      const [query, setQuery] = useState('');
      const words = query.trim().toLowerCase();
      const lanes = agents.filter((one) => !words || one.name.toLowerCase().includes(words) || talks.some((row) => (row.from === one.id && agents.find((x) => x.id === row.to)?.name.toLowerCase().includes(words)) || (row.to === one.id && agents.find((x) => x.id === row.from)?.name.toLowerCase().includes(words))));
      const at = new Map(lanes.map((one, k) => [one.id, k]));
      const rows = talks.filter((row) => at.has(row.to) && at.has(row.from));
      const list = (order === 'first' ? rows : rows.slice().reverse()).slice(0, LISTED);
      const ROW = 54, COL = 34;
      const width = Math.max(300, list.length * COL + 12);
      const height = lanes.length * ROW;
      return insightBox('lanes', s.lanes, { icon: 'lanes', note: s.lanesNote(list.length, lanes.length), extra: h('div', { className: 'mgo-in-controls' }, searchBox(s.findAgent, query, setQuery), segment(s.sort, [['first', s.earliest], ['last', s.newest]], order, setOrder)) },
        list.length ? h('div', { className: 'mgo-in-lanes', tabIndex: 0, role: 'group', 'aria-label': s.lanes }, h('div', { className: 'mgo-in-lanenames' }, lanes.map((one) => h('button', { key: one.id, type: 'button', style: { height: ROW }, title: s.openHint, onClick: () => onAgent(one.id) }, face(one), h('span', { className: 'mgo-grow' }, h('b', { className: 'mgo-ellipsis' }, one.name), h('small', { className: 'mgo-ellipsis' }, [role(one), one.model].filter(Boolean).join(' · ')), h('small', null, `${shortTokens(one.tokens)} Token`))))),
          h('div', { style: { width, height, position: 'relative', flex: 'none' } }, h('svg', { width, height, viewBox: `0 0 ${width} ${height}`, 'aria-hidden': true }, lanes.map((one, k) => h('path', { key: one.id, className: 'lane', d: `M0 ${(k + 0.5) * ROW}H${width}` })), list.map((row, k) => {
            const [y1, y2] = [(at.get(row.from) + 0.5) * ROW, (at.get(row.to) + 0.5) * ROW];
            const x = k * COL + 22, d = Math.sign(y2 - y1) || 1, color = agents.find((one) => one.id === row.from).color;
            return h('g', { key: row.key, className: picked && picked !== row.key ? 'dim' : undefined, stroke: color, fill: color }, h('path', { d: `M${x} ${y1}V${y2 - d * 13}`, fill: 'none', strokeWidth: 1.5 }), h('path', { stroke: 'none', d: `M${x - 4} ${y2 - d * 15}h8l-4 ${d * 6}Z` }), h('rect', { x: x - 3.5, y: y1 - 3.5, width: 7, height: 7, rx: 2 }));
          })), list.map((row, k) => { const to = agents.find((one) => one.id === row.to); const label = `${secondText(row.t)} · ${agents.find((one) => one.id === row.from).name} → ${to.name} · ${s.talks[row.kind]}`; return h('button', { key: row.key, type: 'button', className: 'mgo-in-talk', 'aria-pressed': picked === row.key, title: label, 'aria-label': label, style: { left: k * COL + 13, top: (at.get(row.to) + 0.5) * ROW - 9, '--c': to.color }, onClick: () => onPick(row.key) }, row.kind === 'delegation' ? '+' : ''); }))) : h('p', { className: 'mgo-note' }, words ? s.noMatchRow : s.noTalks));
    }

    function TeamTasks({ t, tasks }) {
      const s = t.insight;
      const [status, setStatus] = useState('all');
      const [query, setQuery] = useState('');
      const words = query.trim().toLowerCase();
      const n = (key) => tasks.filter((one) => one.status === key).length;
      const rows = tasks.filter((one) => (status === 'all' || one.status === status) && (!words || `${one.title} ${one.text ?? ''} ${one.who ?? ''}`.toLowerCase().includes(words)));
      return insightBox('tasks', s.tasksTitle, { icon: 'tasks', note: s.workN(rows.length, tasks.length), extra: tasks.length > 4 ? searchBox(s.findTask, query, setQuery) : null },
        segment(s.tasksTitle, [['all', t.rangeAll, tasks.length], ...['in_progress', 'pending', 'completed'].map((key) => [key, s.taskNames[key], n(key)])], status, setStatus),
        rows.length ? h('div', { className: 'mgo-in-rows short', tabIndex: 0, role: 'group', 'aria-label': s.tasksTitle }, rows.slice(0, LISTED).map((one) => unfold({ key: one.key, head: [one.owner ? h('span', { key: 'f' }, face(one.owner, 'small')) : null, h('span', { key: 'n', className: 'mgo-grow mgo-ellipsis', title: one.title }, h('b', null, one.title), one.who && one.who !== one.title ? h('span', { className: 'mgo-note' }, ` ${one.who}`) : null), h('span', { key: 'k', className: 'mgo-tag plain' }, one.kind), h('span', { key: 's', className: `mgo-tag${one.status === 'in_progress' ? '' : ' plain'}` }, one.idle && one.status === 'pending' ? s.idle : s.taskNames[one.status])] },
          () => h('div', { className: 'mgo-in-text' }, one.text ? h('pre', { tabIndex: 0 }, one.text) : h('p', { className: 'mgo-note' }, s.textNone), one.after?.length ? h('p', { className: 'mgo-note' }, s.waitsFor(one.after.length)) : null))), rows.length > LISTED ? h('p', { key: 'left', className: 'mgo-note' }, s.cut(rows.length - LISTED)) : null) : h('p', { className: 'mgo-note' }, tasks.length ? s.noMatchRow : s.noTasks));
    }

    /** Every hand-over, message and report, latest first; the one picked is shown whole. */
    function TalkInspector({ t, agents, byId, talks, role, picked, onPick, onAgent, left }) {
      const s = t.insight;
      const [kind, setKind] = useState('all');
      const [query, setQuery] = useState('');
      const [size, setSize] = useState(LISTED);
      const words = query.trim().toLowerCase();
      const is = { all: () => true, message: (row) => row.kind === 'relay' || row.kind === 'mailbox', settled: (row) => row.kind === 'settled', delegation: (row) => row.kind === 'delegation' };
      const who = (id, name) => byId.get(id) ?? { name: name ?? s.outside, color: 'var(--mgo-ink3)' };
      const rows = talks.filter((row) => is[kind](row) && (!words || `${row.text ?? ''} ${who(row.from, row.fromName).name} ${who(row.to).name}`.toLowerCase().includes(words))).reverse();
      const one = talks.find((row) => row.key === picked) ?? rows[0];
      const party = (label, agent, id) => h('div', { className: 'mgo-in-party', style: { '--c': agent.color } }, face(agent), h('div', { className: 'mgo-grow' }, h('span', { className: 'mgo-note' }, label), h('b', { className: 'mgo-ellipsis' }, agent.name), h('span', { className: 'mgo-note' }, id && byId.has(id) ? role(agent) : '')), id && byId.has(id) ? h('button', { type: 'button', className: 'mgo-btn quiet', onClick: () => onAgent(id) }, s.openAgent) : null);
      return insightBox('talks', s.inspector, { icon: 'message', extra: h('span', { className: 'mgo-note' }, s.shownOf(Math.min(size, rows.length), talks.length)) },
        talks.length ? h('div', { className: 'mgo-in-inspect' }, h('div', { className: 'mgo-in-main' }, h('div', { className: 'mgo-in-tools' }, segment(s.inspector, [['all', t.rangeAll, talks.length], ...['message', 'settled', 'delegation'].map((key) => [key, s.talkKinds[key], talks.filter(is[key]).length])], kind, (key) => { setKind(key); setSize(LISTED); }), searchBox(s.findTalk, query, (value) => { setQuery(value); setSize(LISTED); })),
          rows.length ? h('ul', { className: 'mgo-in-talks', tabIndex: 0, 'aria-label': s.inspector }, rows.slice(0, size).map((row) => { const [from, to] = [who(row.from, row.fromName), who(row.to)]; return h('li', { key: row.key }, h('button', { type: 'button', 'aria-pressed': one?.key === row.key, onClick: () => onPick(row.key) }, h('span', { className: 'mgo-in-name' }, h('span', { className: 'mgo-note' }, secondText(row.t)), face(from, 'small'), h('b', { className: 'mgo-ellipsis' }, from.name), '→', face(to, 'small'), h('b', { className: 'mgo-ellipsis mgo-grow' }, to.name), h('span', { className: 'mgo-tag plain' }, s.talks[row.kind])), h('span', { className: 'mgo-note mgo-ellipsis' }, row.text ?? s.textNone))); })) : h('p', { className: 'mgo-note' }, s.noMatchRow),
          rows.length > size ? h('button', { type: 'button', className: 'mgo-btn quiet', onClick: () => setSize(size + LISTED) }, s.showMore(Math.min(LISTED, rows.length - size).toLocaleString(), (rows.length - size).toLocaleString())) : null,
          left ? h('p', { className: 'mgo-note' }, s.cut(left)) : null),
        one ? h('div', { className: 'mgo-in-whole', 'data-talk': true }, h('div', { className: 'mgo-in-name' }, h('span', { className: 'mgo-tag' }, s.talks[one.kind]), h('span', { className: 'mgo-note' }, `${localDay(one.t)} ${secondText(one.t)} · ${s.inLog(who(one.log).name, one.seq)}`)),
          h('div', { className: 'mgo-in-parties' }, party(s.sender, who(one.from, one.fromName), one.from), h('span', { 'aria-hidden': true }, '→'), party(s.receiver, who(one.to), one.to)),
          one.kind === 'settled' ? h('p', { className: 'mgo-notice' }, s.settledNote) : null, h('div', { className: 'mgo-in-text' }, one.text ? h('pre', { tabIndex: 0 }, one.text) : h('p', { className: 'mgo-note' }, s.textNone), one.more ? h('p', { className: 'mgo-note' }, s.textCut(one.more.toLocaleString())) : null)) : null) : h('p', { className: 'mgo-note' }, s.noTalks));
    }

    // ------------------------------------------------------ Insight: the session page
    /** Session metrics exclude descendants. Show their contribution separately when present. */
    function sessionStats(t, data, onTeam) {
      const s = t.insight;
      const { total: sum, agents } = data;
      const childCost = agents.length ? costsOf(agents.map((a) => a.cost)) : null;
      const childTokens = agents.reduce((n, a) => n + a.tokens, 0);
      const count = (name, n) => h('span', null, name, ' ', h('strong', null, n.toLocaleString()));
      return h('section', { key: 'stats', className: 'mgo-in-tiles', 'data-insight': 'stats', 'aria-label': s.stats },
        insightTile(s.tokenUse, shortTokens(sum.tokens), s.tokensSub(shortTokens(inputOf(sum)), shortTokens(sum.output))),
        insightTile(s.cost, costLines(sum.cost), h('span', { className: 'mgo-stat-title' }, s.priced(sum.cost.priced, sum.cost.calls),
          h(InfoTip, { label: s.saveBasis, id: 'mgo-session-cost-rule' }, s.costRule))),
        insightTile(s.active, spanText(t, activeOf(data)), `${s.first} ${duration(sum.firstAvg)}`),
        insightTile(s.calls, sum.calls.toLocaleString(), s.turnsSteps(sum.turns, sum.steps)),
        h('div', { className: 'mgo-row mgo-note mgo-in-detail' },
          count(s.tools, sum.toolCalls), count(s.commands, data.programs.calls), count(s.skills, data.skills.calls),
          h(InsightExclusions, { t, sum, unmatched: data.unmatched })),
        agents.length ? h('div', { className: 'mgo-row mgo-note mgo-in-detail' },
          h('button', { type: 'button', className: 'mgo-in-pick', onClick: onTeam }, s.agents(agents.length)),
          h('span', null, shortTokens(childTokens), ' Token · ', costText(childCost)),
          h('span', null, s.agentTotal, ' ', h('strong', null, shortTokens(sum.tokens + childTokens), ' Token · ', costText(costsOf([sum.cost, childCost]))))) : null);
    }

    function executionStats(t, data) {
      const s = t.insight;
      const file = (kind) => data.files.reduce((n, f) => n + f[kind], 0);
      const best = (rank) => {
        const rows = rank.rows.slice(0, 4).map((r) => [r.name, r.calls]);
        const rest = rank.calls - rows.reduce((n, [, calls]) => n + calls, 0);
        return rest > 0 ? [...rows, [s.otherOnes, rest]] : rows;
      };
      const line = (name, rows) => rows.some(([, n]) => n) ? h('div', { key: name, className: 'mgo-in-logline' },
        h('strong', null, name), h('div', { className: 'mgo-row' }, rows.filter(([, n]) => n).map(([label, n], i) =>
          h('span', { key: i }, label, ' ', h('b', null, n.toLocaleString()))))) : null;
      const lines = [
        line(s.io, [[s.cats.user, data.total.asks], [s.read, file('r')], [s.write, file('w')], [s.searched, file('s')]]),
        line(s.tools, best(data.tools)),
        line(s.events, [[s.eventShort.inject, data.events.filter((e) => e.kind === 'inject').length],
          [s.skills, data.skills.calls], [s.eventShort.compaction, data.total.compactions], [s.eventShort.prune, data.total.prunes]]),
      ];
      return lines.some(Boolean) ? h('section', { className: 'mgo-box mgo-in-log', 'aria-label': s.execution }, ...lines) : null;
    }
    const BANDS = 240;
    /** What went to the model and came back, call after call; long sessions a few calls to a band. */
    const tokenBand = (t, data) => {
      const each = Math.ceil(data.steps.length / BANDS);
      const bands = [];
      for (let k = 0; k < data.steps.length; k += each) { const some = data.steps.slice(k, k + each); const parts = {}; for (const one of some) for (const key in one.parts) parts[key] = (parts[key] ?? 0) + one.parts[key]; for (const cat of catSums(SPENT_CATS, parts)) if (cat.value) bands.push({ ...cat, tip: `${t.insight.cats[cat.key]} · ${placeText(t, some[0])} · ≈ ${shortTokens(cat.value)}` }); }
      return strip(bands, shortTokens, t.insight.parts);
    };
    const timeBand = (t, data) => {
      const bands = [];
      const colors = Object.fromEntries(TIME_CATS);
      data.steps.forEach((one, k) => {
        const next = data.steps[k + 1];
        const spent = { wait: one.firstMs ?? 0, think: one.write?.think ?? 0, text: one.write?.text ?? 0, args: one.write?.args ?? 0, tools: next && next.turn === one.turn && one.calls ? Math.max(0, next.t - one.t - one.ms) : 0 };
        for (const key in spent) if (spent[key]) bands.push({ key, color: colors[key], value: spent[key], tip: `${t.insight.timeNames[key]} · ${placeText(t, one)} · ${spanText(t, spent[key])}` });
      });
      return strip(bands.length > BANDS * 6 ? bands.filter((_, k) => k >= bands.length - BANDS * 6) : bands, shortSpan, t.insight.time);
    };

    /** Open on usage from the list and on context from a conversation or the agent graph. */
    function InsightSession({ t, call, id, onBack, embedded, initialView = 'usage' }) {
      const s = t.insight;
      const state = useLoad(call, 'insightSession', id, () => ({ sessionId: id }), true);
      const sessionOf = useSessionRows();
      const [picked, onPick] = useState(undefined);
      const [tab, setTab] = useState(embedded ? 'context' : initialView);
      const [at, setAt] = useState(undefined);
      const known = sessionOf(id);
      const data = state.value;
      if (picked) return h(InsightSession, { key: picked, t, call, id: picked, initialView: 'context', onBack: () => onPick(undefined) });
      const open = hostNav.openSession();
      const title = known?.title || data?.talk?.title || s.noTitle;
      const head = h('header', { key: 'head', className: 'mgo-in-session-head' },
        onBack ? h('button', { type: 'button', className: 'mgo-btn mgo-in-back', title: s.back, onClick: onBack },
          glyph(16, 'M10 3 5 8l5 5'), h('span', { className: 'mgo-vh' }, s.back)) : null,
        h('div', { className: 'mgo-grow' }, embedded ? null : h('h3', { className: 'mgo-overview mgo-ellipsis', title }, title),
          data?.found ? h('p', { className: 'mgo-note mgo-ellipsis', title: data.cwd }, [data.cwd ? folderName(data.cwd) : null, data.model, data.last ? when(t, data.last) : null].filter(Boolean).join(' · ')) : null),
        h('button', { type: 'button', className: 'mgo-btn', disabled: state.busy, onClick: () => void state.load() }, state.busy ? t.loading : t.usageRefresh),
        open && !embedded ? h('button', { type: 'button', className: 'mgo-btn', onClick: () => open(id) }, s.open) : null);
      if (!data) return h('div', { className: 'mgo-insight' }, head, state.error ? h(Pending, { t, state }) : skeleton(t, 'session'));
      if (!data.found) return h('div', { className: 'mgo-insight' }, head, h('p', { className: 'mgo-notice' }, goneText(s, data)));
      const team = data.agents.length > 0 || data.parent;
      const views = [['usage', s.stats], ['context', s.tabContext], ['execution', s.execution]];
      if (team) views.push(['team', s.team]);
      const view = tab === 'team' && !team ? 'usage' : tab;
      const nav = h('div', { className: 'mgo-row mgo-in-session-nav' }, segment(s.tabs, views, view, setTab),
        view === 'usage' && team ? h('span', { className: 'mgo-note' }, s.sessionScope) : null);
      const body = () => {
        if (view === 'team') return h(TeamView, { t, call, id, version: state.at, onPick });
        if (view === 'context') return h('div', { className: 'mgo-in-stack' },
          h('div', { className: 'mgo-in-pair' }, h('div', { className: 'mgo-in-stack' }, contextNow(t, data),
            h(ContextTimeline, { t, call, data, at, onPick: setAt })), h(ContextBrowser, { t, call, data, at, onPick: setAt })),
          h('p', { className: 'mgo-note' }, s.sizeNote));
        if (view === 'execution') return h('div', { className: 'mgo-in-stack' }, executionStats(t, data),
          h('div', { className: 'mgo-in-pair' }, h(ContextEvents, { t, call, data }), h(FileActivity, { t, files: data.files, more: data.fileCount - data.files.length, cwd: data.cwd })),
          h(CommandPanel, { t, call, data }));
        return h('div', { className: 'mgo-in-stack' }, sessionStats(t, data, () => setTab('team')),
          h('div', { className: 'mgo-in-pair' }, tokenBreakdown(t, data, true), timeBreakdown(t, data, true)),
          data.elsewhere.calls ? h(InsightSaving, { t, data, scoped: true }) : null);
      };
      return h('div', { className: 'mgo-insight mgo-in-session' }, head, nav,
        data.partial ? h('p', { key: 'partial', className: 'mgo-notice warn', role: 'status' }, s.partial) : null, body());
    }
    /** Where things will be while they are read. */
    const skeleton = (t, kind) => h('div', { className: `mgo-in-wait ${kind}`, role: 'status', 'aria-label': t.loading }, h('span', { className: 'mgo-vh' }, t.loading), Array.from({ length: kind === 'session' ? 5 : 6 }, (_, k) => h('i', { key: k })));

    /** What the figures above leave out, because the provider said nothing of it. */
    const insightUnmetered = (t, sum) => (sum.unmetered || sum.retries ? h('span', { key: 'unmetered', className: 'mgo-note', 'data-insight': 'unmetered' }, t.insight.unmetered(sum.unmetered, sum.retries)) : null);
    /** Records of the usage file with a cost that no call here could be found for. */
    const insightUnmatched = (t, n) => (n ? h('span', { key: 'unmatched', className: 'mgo-note', 'data-insight': 'unmatched' }, t.insight.unmatched(n)) : null);
    function InsightExclusions({ t, sum, unmatched }) {
      const s = t.insight;
      const counts = [sum.unmetered && s.noUsage(sum.unmetered), sum.retries && s.interrupted(sum.retries), unmatched && s.unmatchedShort(unmatched)].filter(Boolean);
      if (!counts.length) return null;
      return h('div', { className: 'mgo-row mgo-in-exclusions' },
        h('span', null, counts.join(' · ')),
        h(InfoTip, { label: s.exclusions, id: 'mgo-in-exclusions' }, insightUnmetered(t, sum), insightUnmatched(t, unmatched)));
    }
    /** Asked again this often while logs are being read behind the page. */
    const INSIGHT_POLL_MS = 1500;
    /** The Insight tab. Nothing is asked of the Host, and so no log read, before the tab is first opened. */
    function InsightPanel({ t, call, active }) {
      const s = t.insight;
      const [range, setRange] = useState('30d');
      const [span, setSpan] = useState({ from: localDay(daysBack(29)), to: localDay(Date.now()) });
      const [filter, setFilter] = useState(undefined);
      const [version, setVersion] = useState(0);
      const [state, setState] = useState({ busy: true });
      const [picked, setPicked] = useState(undefined);
      const [sessionView, setSessionView] = useState('list');
      const [confirming, setConfirming] = useState(false);
      const [told, setTold] = useState(undefined);
      const turn = useRef(0);
      const force = useRef(false);
      const load = (poll) => {
        const mine = turn.current += 1;
        const forced = force.current;
        force.current = false;
        setState((was) => ({ ...was, busy: true, error: undefined }));
        return call('insight', { range, ...(range === 'custom' ? span : {}), ...(filter ? { filter } : {}), ...(forced ? { force: true } : {}), ...(poll ? { poll: true } : {}) }).then(
          (value) => { if (mine === turn.current) setState({ busy: false, value, n: mine }); },
          (error) => { if (mine === turn.current) setState((was) => ({ busy: false, value: was.value, error, n: mine })); },
        );
      };
      useEffect(() => {
        if (!call || !active) return undefined;
        void load();
        return () => { turn.current += 1; };
      }, [range, span.from, span.to, filter?.kind, filter?.name, version, active, Boolean(call)]);
      const data = state.value;
      const running = data?.progress?.running === true;
      useEffect(() => {
        if (!running || !active || state.busy) return undefined;
        const timer = setTimeout(() => void load(true), INSIGHT_POLL_MS);
        return () => clearTimeout(timer);
      }, [running, active, state.busy, state.n]);
      const again = () => { force.current = true; setVersion((n) => n + 1); };
      const act = async (name, payload, done) => {
        setTold(undefined);
        try {
          const value = await call(name, payload);
          if (value?.problem) { setTold({ kind: 'bad', text: s.clearFailed(value.problem.code) }); return; }
          done?.();
        } catch (error) { setTold({ kind: 'bad', text: t.saveFailed(describe(t, error)) }); }
      };
      const turnTo = (enabled) => act('setInsight', { enabled }, () => { setConfirming(false); if (enabled) { again(); return; } setTold({ kind: 'ok', text: s.offDone }); setState({ busy: false, value: { available: true, enabled: false, writable: true } }); });
      const message = told ? h('p', { key: 'told', className: `mgo-msg ${told.kind}`, role: told.kind === 'bad' ? 'alert' : 'status' }, told.text) : null;
      if (picked) return h(InsightSession, { key: picked, t, call, id: picked, onBack: () => setPicked(undefined) });
      if (!data) return state.error ? h(Pending, { t, state: { ...state, load: () => load() } }) : skeleton(t, 'list');
      if (!data.available) return h('p', { className: 'mgo-notice' }, s.unavailable);
      if (!data.enabled) return h('div', { className: 'mgo-stack' }, insightBox('off', s.offTitle, {}, h('p', { className: 'mgo-note' }, s.offText), h('p', { className: 'mgo-note' }, s.privacy), message,
        data.writable ? h('div', { className: 'mgo-row' }, h('button', { type: 'button', className: 'mgo-btn primary', onClick: () => void turnTo(true) }, s.turnOn)) : h('p', { className: 'mgo-note' }, s.locked)));

      const p = data.progress;
      const day = range === 'custom' && span.from === span.to ? span.from : undefined;
      const pickDay = (d) => { if (day === d) { setRange('30d'); return; } setSpan({ from: d, to: d }); setRange('custom'); };
      const field = (end, label) => h('label', { className: 'mgo-date-field' }, h('span', { className: 'mgo-note' }, label),
        h('input', { type: 'date', className: 'mgo-input mgo-date', 'aria-label': label, min: data.bounds.min, max: data.bounds.max, value: span[end], onChange: (event) => {
          const d = event.target.value;
          if (!d || d < data.bounds.min || d > data.bounds.max) return;
          setSpan((was) => { const next = { ...was, [end]: d }; return next.from > next.to ? { from: d, to: d } : next; });
        } }));
      const ranges = [['today', t.rangeToday], ['7d', t.range7d], ['30d', t.range30d], ['all', t.rangeAll], ['custom', t.rangeCustom]];
      const sum = data.total;
      const left = p.large || p.failed || p.bad;
      const top = [
        h('header', { key: 'head', className: 'mgo-usage-head' },
          h('div', { className: 'mgo-stat-title mgo-grow' }, h('h3', { className: 'mgo-overview' }, s.title), h('span', { className: 'mgo-note' }, s.intro)),
          h('div', { className: 'mgo-row' },
            day ? h('button', { type: 'button', className: 'mgo-in-chip', 'aria-pressed': true, 'aria-label': s.clearDay(day), title: s.clearDay(day), onClick: () => pickDay(day) }, `${day} ×`) : null,
            segment(t.usageRange, ranges, range, setRange),
            h('button', { type: 'button', className: 'mgo-btn', disabled: state.busy && !running, onClick: again }, t.usageRefresh))),
        range === 'custom' ? h('div', { key: 'custom', className: 'mgo-row' }, field('from', t.usageFrom), h('span', { className: 'mgo-dim', 'aria-hidden': true }, '—'), field('to', t.usageTo)) : null,
        state.error ? h('p', { key: 'error', className: 'mgo-msg bad', role: 'alert' }, t.loadFailed(describe(t, state.error))) : null,
        p.problem ? h('p', { key: 'problem', className: 'mgo-notice warn', role: 'status' }, p.problem === 'UNSUPPORTED' ? s.unsupported : s.listFailed) : null,
        running ? h('div', { key: 'reading', className: 'mgo-notice info mgo-in-reading', role: 'status' }, h('span', null, s.reading(p.done, p.total)), h('span', { className: 'mgo-share', 'aria-hidden': true }, h('span', { style: { width: `${p.total ? (100 * p.done) / p.total : 0}%` } }))) : null,
        left ? h('p', { key: 'left', className: 'mgo-notice', role: 'status' }, s.left(p.large, p.failed, p.bad)) : null,
      ];
      const foot = h('footer', { key: 'foot', className: 'mgo-cost-section' }, h('p', { className: 'mgo-note' }, s.privacy), message,
        h('div', { className: 'mgo-row' }, confirming
          ? [h('button', { key: 'yes', type: 'button', className: 'mgo-btn danger', onClick: () => { setConfirming(false); void act('insightClear', {}, () => { setTold({ kind: 'ok', text: s.cleared }); setState((was) => ({ ...was, value: { ...was.value, progress: { ...was.value.progress, running: false, sessions: 0, read: 0, large: 0, failed: 0, bad: 0 }, cleared: true } })); }); } }, s.clearSure),
            h('button', { key: 'no', type: 'button', className: 'mgo-btn', onClick: () => setConfirming(false) }, s.cancel)]
          : [h('button', { key: 'clear', type: 'button', className: 'mgo-btn', onClick: () => setConfirming(true) }, s.clear),
            data.writable ? h('button', { key: 'off', type: 'button', className: 'mgo-btn', onClick: () => void turnTo(false) }, s.turnOff) : null]));
      // Cleared here, or by another window while this one was reading: said, and nothing is read until the user looks again.
      if (data.cleared) return h('div', { className: 'mgo-insight' }, top.slice(0, 1), told ? null : h('p', { className: 'mgo-notice info', role: 'status' }, s.cleared), foot);
      if (!data.since && !sum.sessions) return h('div', { className: 'mgo-insight' }, top, running || p.problem || p.failed || p.large ? null : h('p', { className: 'mgo-empty', role: 'status' }, s.noSessions), foot);
      const own = data.providers.reduce((n, row) => n + (row.modelgo ? row.calls : 0), 0);
      return h('div', { className: 'mgo-insight' }, top,
        h(InsightSaving, { key: 'saving', t, data }),
        h('div', { key: 'tiles', className: 'mgo-in-tiles' },
          insightTile(s.tokenUse, shortTokens(sum.tokens), s.tokensSub(shortTokens(sum.input + sum.cacheRead + sum.cacheWrite), shortTokens(sum.output)), data.series, 'tokens'),
          insightTile(s.calls, sum.calls.toLocaleString(), s.callsSub(own.toLocaleString(), (sum.calls - own).toLocaleString()), data.series, 'calls'),
          insightTile(s.hit, percent(sum.hitRate), s.hitSub(shortTokens(sum.cacheRead)), data.series, 'hitRate'),
          insightTile(s.sessionsAll, sum.sessions.toLocaleString(), s.sessionsSub(sum.agents)),
          insightTile(s.turns, sum.turns.toLocaleString(), s.turnsSub(sum.steps.toLocaleString(), sum.asks.toLocaleString())),
          insightTile(s.toolRuns, sum.toolCalls.toLocaleString(), s.toolRunsSub(data.tools.failed)),
          insightTile(s.active, spanText(t, activeOf(data)), s.activeSub(sum.stopped, sum.failed)),
          insightTile(s.first, duration(sum.firstAvg), s.firstSub),
          h('div', { className: 'mgo-row mgo-note mgo-in-detail' },
            h('span', null, s.cost, ' ', h('strong', null, costText(sum.cost))),
            h('span', null, s.priced(sum.cost.priced, sum.cost.calls)),
            h('span', null, s.toolTime(spanText(t, data.time.rows.find((row) => row.part === 'tools')?.ms ?? 0))),
            h(InsightExclusions, { t, sum, unmatched: data.unmatched }))),
        h(Activity, { key: 'activity', t, days: data.activity, bounds: data.bounds, day, onDay: pickDay }),
        h('div', { key: 'trend', className: 'mgo-usage-grid' },
          h(RangeUsage, { t, series: data.series, cost: sum.cost }),
          h(InsightWho, { t, data, filter, onFilter: setFilter })),
        h('div', { key: 'rings', className: 'mgo-in-pair' }, tokenBreakdown(t, data), timeBreakdown(t, data)),
        h('p', { key: 'hint', className: 'mgo-note' }, s.rankHint),
        h('div', { key: 'tallies', className: 'mgo-in-four' }, [['project', 'project', s.projects, s.noProjects, 'projects', s.projectSum], ['skill', 'skill', s.skills, s.noSkills, 'skills', s.skillSum], ['tool', 'tool', s.tools, s.noTools, 'tools', s.toolSum], ['program', 'command', s.commands, s.noCommands, 'programs', s.programSum]].map(([kind, icon, title, empty, of, words]) => {
          const list = data.ever[of];
          return h(Tally, { key: kind, t, kind, icon, title, empty, list, sum: words(list.count.toLocaleString(), kind === 'project' ? shortTokens(list.tokens) : list.calls.toLocaleString()), filter, onFilter: setFilter });
        })),
        h(InsightSessions, { key: 'sessions', t, call, data, filter, onFilter: setFilter, onPick: setPicked, view: sessionView, onView: setSessionView }),
        foot);
    }

    const UsagePage = ({ modelgo, useRemoteAccess }) => h('div', { className: 'mgo-main' }, h(ModelGoPage, { modelgo, access: useRemoteAccess, sidebar: true }));

    // ------------------------------------------------- the session's ModelGo tab
    /**
     * Optional host navigation, filled in by apply() when the host has it:
     * `workspace` (uiWorkspace.startSession) and `layout` (layout.selectPanel).
     * Each getter answers undefined on a host without it, and the button that
     * would use it is not drawn.
     */
    const hostNav = {
      workspace: undefined,
      layout: undefined,
      newSession: () => (typeof hostNav.workspace?.startSession === 'function' ? () => { try { hostNav.workspace.startSession(); } catch { /* the host shows its own notice */ } } : undefined),
      /** Shows a session in the conversation view, on hosts that offer it. */
      openSession: () => (typeof hostNav.workspace?.openSession === 'function' ? (id) => { try { hostNav.workspace.openSession(id); } catch { /* the host shows its own notice */ } } : undefined),
      pendingModel: undefined,
      followOffer: undefined,
      openPage: () => (typeof hostNav.layout?.selectPanel === 'function' ? (id) => {
        hostNav.pendingModel = id;
        try {
          hostNav.layout.selectPanel(USAGE_PANEL);
          hostNav.followOffer?.();
        } catch { hostNav.pendingModel = undefined; }
      } : undefined),
    };

    /**
     * Each session's turn costs as the Chat view last drew them: the latest
     * turn's TURN_COST value, which links back through every loaded turn.
     * Kept in memory only; nothing of the conversation is stored.
     */
    const turnLedger = {
      bySession: new Map(),
      listeners: new Set(),
      note(sessionId, value) {
        if (!sessionId || !value) return;
        const was = this.bySession.get(sessionId);
        if (was === value || (was && was.turn > value.turn)) return;
        this.bySession.set(sessionId, value);
        for (const listener of this.listeners) listener(sessionId);
      },
    };

    /** A TURN_COST chain as a list, oldest first. */
    const chainOf = (latest) => {
      const turns = [];
      for (let at = latest; at; at = at.before) turns.unshift(at);
      return turns;
    };

    /**
     * Where the session tab reads its turns from, filled in by apply(): the
     * host's per-session fold of the loaded events (uiConversation.binding →
     * target), which runs whichever view is open. Undefined on a host without
     * it; the tab then falls back to the turns the Chat view has drawn.
     */
    let turnSource;

    /**
     * The calls DSH makes beside the conversation, never written as an answer
     * (checked in DSH 0.2.1, 0.2.2 and 0.3.0: the agent loop's own calls carry
     * no purpose). A usage line with one of these is a call of its own; any other
     * line may be one of the conversation's answers.
     */
    const SIDE_PURPOSES = new Set(['compaction', 'session-title', 'auto-review', 'timeline-report']);
    const usageOfEvent = (call) => ({ input: call.usage?.inputTokens ?? 0, output: call.usage?.outputTokens ?? 0, cacheRead: call.usage?.cacheReadTokens ?? 0, cacheWrite: call.usage?.cacheWriteTokens ?? 0 });
    const keyOf = (model, u) => `${model}|${u.input}|${u.output}|${u.cacheRead}|${u.cacheWrite}`;
    /** An answer is written as its call ends; its usage line's end (start + duration) is within this of it. */
    const PAIR_MS = 60_000;

    /**
     * The conversation's ModelGo answers set against the usage file's lines,
     * for each turn's amount and for the answers the file lacks. DSH gives a
     * call no id the plugin could keep, so answers and lines are grouped by
     * model and the four token counts; only lines of calls that ended normally
     * and are not a side call count. Where a group has as many answers as
     * lines and each pair, in time order, ended within PAIR_MS of each other,
     * each answer takes its line's saved estimate. Otherwise nothing is
     * guessed: those answers are priced now (`exact: false`); answers beyond
     * the lines are `extra`, and a group as long as its lines but not ending
     * together counts as `unsure`. Answers older than the oldest line the page was sent (the list is
     * the latest SESSION_CALLS) are priced now and not compared.
     * @param turns - { turn, calls } per loaded turn.
     * @param file - sessionUsage `calls`; `complete` when it holds every call of the session.
     * @param priceNow - (call) => its estimate at the current price, or undefined.
     * @returns `{ byEvent, extra, unsure }`: byEvent maps each answer to `{ cost, exact }`; extra lists answers the file lacks,
     *   with their cost now; unsure counts answers that could not be told apart from the file's lines.
     */
    const pairCalls = (turns, file, complete, priceNow) => {
      const oldest = complete || !file.length ? -Infinity : Math.min(...file.map((line) => line.time));
      const groups = new Map();
      const group = (key) => groups.get(key) ?? groups.set(key, { answers: [], lines: [] }).get(key);
      const byEvent = new Map();
      for (const call of turns.flatMap((turn) => turn.calls)) {
        if (Number.isFinite(call.time) && call.time < oldest) byEvent.set(call, { cost: priceNow(call), exact: false });
        else group(keyOf(call.model, usageOfEvent(call))).answers.push(call);
      }
      for (const line of file) if (!line.outcome && !SIDE_PURPOSES.has(line.purpose)) group(keyOf(line.model, line)).lines.push(line);
      const extra = [];
      let unsure = 0;
      const end = (line) => line.time + (line.durationMs ?? 0);
      for (const { answers, lines } of groups.values()) {
        if (!answers.length) continue;
        answers.sort((x, y) => (x.time ?? 0) - (y.time ?? 0));
        lines.sort((x, y) => end(x) - end(y));
        const together = answers.length === lines.length && answers.every((call, i) => !Number.isFinite(call.time) || Math.abs(end(lines[i]) - call.time) <= PAIR_MS);
        if (together) {
          // A line's official cost goes with its saved estimate only: priced now, nothing is compared.
          answers.forEach((call, i) => byEvent.set(call, lines[i].cost !== undefined
            ? { cost: lines[i].cost, exact: true, ...(Number.isFinite(lines[i].official) ? { official: lines[i].official } : {}) }
            : { cost: priceNow(call), exact: true }));
          continue;
        }
        for (const call of answers) byEvent.set(call, { cost: priceNow(call), exact: false });
        if (answers.length > lines.length) for (const call of answers.slice(lines.length)) extra.push({ model: call.model, cost: priceNow(call) });
        else if (answers.length === lines.length) unsure += answers.length;
      }
      return { byEvent, extra, unsure };
    };

    /** The figures of calls known only from the conversation (the usage file has none of the session). */
    const answersSum = (turns, priceNow) => {
      const blank = () => ({ calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, unpriced: 0 });
      const add = (to, call, cost) => {
        to.calls += 1;
        const u = usageOfEvent(call);
        for (const key of ['input', 'output', 'cacheRead', 'cacheWrite']) to[key] += u[key];
        if (cost === undefined) to.unpriced += 1; else to.cost += cost;
      };
      const finish = (sum) => {
        const prompt = sum.input + sum.cacheRead + sum.cacheWrite;
        return { ...sum, tokens: sum.input + sum.output + sum.cacheRead + sum.cacheWrite, hitRate: prompt ? sum.cacheRead / prompt : undefined };
      };
      const total = blank();
      const models = new Map();
      for (const call of turns.flatMap((turn) => turn.calls)) {
        const cost = priceNow(call);
        add(total, call, cost);
        add(models.get(call.model) ?? models.set(call.model, blank()).get(call.model), call, cost);
      }
      const byModel = [...models].map(([model, sum]) => finish({ model, ...sum })).sort((a, b) => (b.cost - a.cost) || (b.tokens - a.tokens) || a.model.localeCompare(b.model));
      return { total: finish(total), byModel, shareBy: total.cost > 0 ? 'cost' : 'tokens' };
    };

    /**
     * The turns that used ModelGo, oldest first, each answer priced as
     * pairCalls() says; `whole` when the loaded turns start at turn 1.
     * @param turns - { turn, calls } per loaded turn, oldest first, turns without ModelGo calls included.
     */
    const turnsOf = (turns, byEvent) => {
      const whole = !turns.length || turns[0].turn <= 1;
      const rows = turns.filter((turn) => turn.calls.length).map((turn) => {
        const priced = turn.calls.map((call) => byEvent.get(call));
        return {
          turn: turn.turn,
          models: [...new Set(turn.calls.map((call) => call.model))],
          cost: priced.reduce((total, one) => total + (one?.cost ?? 0), 0),
          priced: priced.some((one) => one?.cost !== undefined),
          unpriced: priced.filter((one) => one?.cost === undefined).length,
          inexact: priced.some((one) => one && !one.exact),
          // Against checked official prices, from the Host's figures for each call (none: not compared).
          compared: priced.filter((one) => one?.official !== undefined).length,
          // In the Host's fixed-point units (lib/usage.js compareUnits), so a turn adds up as the totals do: a net zero is zero.
          saved: priced.reduce((units, one) => units + (one?.official !== undefined ? Math.round(one.official * 1e8) - Math.round(one.cost * 1e8) : 0), 0) / 1e8,
        };
      });
      return { rows, whole };
    };

    /**
     * "ModelGo" at the top of a session, next to Chat: what this session has
     * cost, turn by turn, the models it used, cache hits and timing. The
     * figures come from the plugin's usage records for this session id; the
     * turns from the host's fold of the session's loaded events (or, on a
     * host without it, from what the Chat view has drawn). "Settings" opens the
     * sidebar's ModelGo page.
     */
    function SessionUsageView({ sessionId, modelgo }) {
      const t = strings();
      const call = modelgo?.call;
      const table = usePrices();
      const [version, setVersion] = useState(0);
      const [state, setState] = useState({ busy: true });
      const [latest, setLatest] = useState(() => turnLedger.bySession.get(sessionId));
      // The host's fold of this session's loaded events: turns are there without the Chat view.
      const source = useRef(undefined);
      if (source.current?.sessionId !== sessionId) source.current = { sessionId, value: openTurnSource(sessionId) };
      const folded = source.current.value;
      const [rows, setRows] = useState(() => folded?.getSnapshot());
      const turn = useRef(0);
      const [deep, setDeep] = useState(false);
      useEffect(() => {
        if (!folded) return undefined;
        setRows(folded.getSnapshot());
        let last;
        const off = folded.subscribe(() => {
          const next = folded.getSnapshot();
          if (next === last) return;
          last = next;
          setRows(next);
        });
        return () => { if (typeof off === 'function') off(); };
      }, [folded]);
      useEffect(() => {
        setLatest(turnLedger.bySession.get(sessionId));
        const listener = (id) => { if (id === sessionId) { setLatest(turnLedger.bySession.get(sessionId)); setVersion((n) => n + 1); } };
        turnLedger.listeners.add(listener);
        return () => { turnLedger.listeners.delete(listener); };
      }, [sessionId]);
      // New calls land while this tab is open too; look again now and then, at the prices too (as old as their TTL allows).
      useEffect(() => {
        if (version) loadPrices();
        const timer = setTimeout(() => setVersion((n) => n + 1), 30_000);
        return () => clearTimeout(timer);
      }, [version]);
      useEffect(() => {
        if (!call || !sessionId) return undefined;
        const mine = turn.current += 1;
        setState((was) => ({ ...was, busy: true, error: undefined }));
        call('sessionUsage', { sessionId }).then(
          (value) => { if (mine === turn.current) setState({ busy: false, value }); },
          (error) => { if (mine === turn.current) setState({ busy: false, error }); },
        );
        return () => { turn.current += 1; };
      }, [sessionId, version, Boolean(call)]);
      const openPage = modelgo?.openPage?.();
      const data = state.value;
      const head = h('header', { key: 'head', className: 'mgo-usage-head' },
        h('h2', { className: 'mgo-hero-title' }, t.sessionTitle),
        h('div', { className: 'mgo-row' },
          // Prices too: a catalog that was out of reach may be back.
          h('button', { type: 'button', className: 'mgo-btn', disabled: state.busy, onClick: () => { loadPrices(true); setVersion((n) => n + 1); } }, state.busy ? t.loading : t.usageRefresh),
          openPage ? h('button', { type: 'button', className: 'mgo-btn', title: t.sessionSettingsTitle, onClick: () => openPage() },
            glyph(14, 'M8 5.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5zM8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1'),
            h('span', null, t.sessionSettings)) : null));
      const shell = (...body) => h('div', { className: 'mgo-session-view' }, h('div', { className: 'mgo-page mgo-usage' }, head, ...body));
      if (!data) return shell(h(Pending, { key: 'wait', t, state }));
      if (!data.enabled) return shell(h('p', { key: 'off', className: 'mgo-notice' }, t.usageOff));

      const currency = data.currency ?? 'USD';
      const tile = (key, label, value, hint, ...notes) => h('div', { key, className: 'mgo-tile' },
        h('div', { className: 'mgo-label' }, label, hint ? h(InfoTip, { label, id: `mgo-session-${key}` }, hint) : null),
        h('div', { className: 'mgo-big' }, value),
        notes.some(Boolean) ? h('div', { className: 'mgo-note' }, ...notes) : null);
      const box = (key, title, extra, ...body) => h('section', { key, className: `mgo-box mgo-box-${key}` }, h('div', { className: 'mgo-section-head' }, h('h3', { className: 'mgo-box-title mgo-grow' }, title), extra), ...body);
      // The host's fold when it has one; the Chat view's chain otherwise, or when it has seen more.
      const loaded = folded ? (rows ?? []) : [];
      const drawn = chainOf(latest);
      const shown = drawn.length > loaded.length ? drawn : loaded;
      const prices = table?.enabled ? table : undefined;
      const priceNow = (call) => { const known = priceFor(prices, call.model); return known ? estimateCall(known, call.usage, call.time).cost : undefined; };
      // The totals are the usage file's, whole (as on the usage page). The conversation's answers give each
      // turn's amount, and the answers the file lacks are listed apart; only a session the file has nothing of
      // is counted from the conversation.
      const fromFile = data.total.calls > 0;
      const complete = (data.calls ?? []).length >= data.total.calls;
      const paired = pairCalls(shown, fromFile ? data.calls ?? [] : [], complete, priceNow);
      const { byEvent } = paired;
      // Counted from the conversation itself: nothing of it is left out.
      const extra = fromFile ? paired.extra : [];
      const unsure = fromFile ? paired.unsure : 0;
      const { rows: turns, whole } = turnsOf(shown, byEvent);
      const answers = fromFile ? undefined : answersSum(shown, priceNow);
      const sum = answers?.total ?? data.total;
      const byModel = answers?.byModel ?? data.byModel;
      const shareBy = answers?.shareBy ?? data.shareBy;
      const timing = fromFile ? data.timing ?? {} : {};
      // Every unpriced call is so for want of a catalog when prices could not be read where it was priced.
      const down = fromFile ? data.catalog === 'unavailable' : !prices?.prices;
      sum.down = down ? sum.unpriced : 0;
      const extraCost = extra.reduce((n, call) => n + (call.cost ?? 0), 0);
      const extraPriced = extra.some((call) => call.cost !== undefined);
      const empty = !sum.calls;
      const unpriced = noPrice(sum);
      const whole$ = sum.cost > 0 ? sum.cost : 0;
      // The saving against official prices is the Host's, for the whole session (the usage page's figure for it).
      const vs = fromFile && data.vsOfficial ? data.vsOfficial : undefined;
      const turnBox = box('turns', t.sessionTurns, !whole && turns.length ? h('span', { className: 'mgo-note' }, t.sessionTurnsLoaded) : null,
        turns.length ? h(StatsTable, {
          label: t.sessionTurns,
          columns: [t.sessionTurnCol, t.usageColModel, t.usageShare('cost'), t.usageCost],
          rows: turns.slice().reverse().map((row) => ({
            key: row.turn,
            name: h('strong', null, t.sessionTurn(row.turn)),
            values: [
              [row.models.join(' · '),
                vs?.calls ? (row.compared ? savingLine(t, row.saved, currency) : t.sessionTurnNoCompare) : null,
                row.unpriced ? (down ? t.usageUnpricedDown(row.unpriced) : t.usageUnpriced(row.unpriced)) : null,
                fromFile && row.inexact ? t.sessionTurnNow : null].filter(Boolean).join(' · '),
              shareBar(whole$ && row.priced ? Math.min(1, row.cost / whole$) : undefined),
              h(Amount, { t, value: row.priced ? row.cost : undefined, currency }),
            ],
          })),
        }) : h('p', { className: 'mgo-note' }, !folded ? t.sessionTurnsWait : loaded.length ? t.sessionTurnsOlder : t.sessionTurnsReading));
      const total = shareBy === 'cost' ? sum.cost : sum.tokens;
      const modelBox = box('models', t.sessionModels, null,
        h(StatsTable, {
          label: t.sessionModels,
          columns: [t.usageColModel, t.usageShare(shareBy), t.usageColCalls, t.usageTokens, t.usageCost],
          rows: byModel.map((row) => {
            const amount = costOf(row);
            const metric = shareBy === 'cost' ? amount : row.tokens;
            return {
              key: row.model,
              name: h('span', { className: 'mgo-stat-name' }, h(Logo, { family: familyOf(row.model), id: row.model, size: 21 }),
                h('strong', { className: 'mgo-ellipsis', title: row.model }, row.model)),
              values: [shareBar(total && metric !== undefined ? metric / total : undefined),
                row.calls.toLocaleString(), shortTokens(row.tokens), h(Amount, { t, value: amount, currency })],
            };
          }),
        }));
      const detail = (label, value) => h('span', null, label, ' ', value);
      const tokens = tile('tokens', t.usageTokens, shortTokens(sum.tokens), null,
        detail(t.usageInput, shortTokens(sum.input)), detail(t.usageOutput, shortTokens(sum.output)));
      const calls = tile('calls', t.usageColCalls, sum.calls.toLocaleString(), null,
        timing.failed || timing.aborted ? h('span', null, t.usageFailSub(timing.failed ?? 0, timing.aborted ?? 0)) : null,
        fromFile ? detail(t.sessionFirst, duration(timing.firstAvg)) : null,
        fromFile ? detail(t.sessionTotal, duration(timing.totalAvg)) : null);
      const hit = tile('hit', t.sessionHit, percent(empty ? 0 : sum.hitRate), t.usageHitSub,
        detail(t.usageCacheRead, shortTokens(sum.cacheRead)),
        sum.cacheWrite ? detail(t.usageCacheWrite, shortTokens(sum.cacheWrite)) : null);
      const cost = unpriced
        ? tile('cost', t.usageCost, sum.down === sum.calls ? t.usageNoEstimate : t.usageNoPrice)
        : tile('cost', t.usageCost, h(Amount, { t, value: costOf(sum), currency }), fromFile ? t.sessionAux : null,
          !empty && vs ? saveTile(t, vs, currency, t.sessionSaveScope(vs.calls, vs.uncounted)) : null,
          sum.down ? t.usageUnpricedDown(sum.unpriced) : sum.unpriced ? t.usageUnpriced(sum.unpriced) : null);
      return shell(
        h('div', { key: 'hero', className: 'mgo-usage-hero' },
          h('div', { className: 'mgo-usage-tiles' },
            ...(unpriced ? [tokens, calls, hit, cost] : [cost, tokens, calls, hit]),
            empty || unpriced || !fromFile ? h('div', { className: 'mgo-session-facts' },
              empty ? h('span', { role: 'status' }, t.sessionEmpty) : null,
              unpriced ? h(NoPriceNote, { t, rows: down ? [] : byModel, down }) : null,
              !fromFile && sum.calls ? h('span', null, t.sessionFromAnswers) : null) : null),
          extra.length ? h('p', { key: 'extra', className: 'mgo-note' }, t.sessionExtra(extra.length, extraPriced ? money(extraCost, currency) : undefined)) : null,
          unsure ? h('p', { key: 'unsure', className: 'mgo-note' }, t.sessionUnsure(unsure)) : null),
        !empty ? h(InputsBox, { key: 'inputs', t, inputs: fromFile ? data.inputs : undefined, currency, session: true }) : null,
        !empty ? modelBox : null,
        !empty ? turnBox : null,
        // Read from the session's log, so only when asked for.
        h('details', { key: 'insight', className: 'mgo-details', open: deep, onToggle: (event) => setDeep(event.currentTarget.open) }, h('summary', null, t.insight.sessionOpen),
          deep && call ? h(InsightSession, { key: sessionId, t, call, id: sessionId, embedded: true }) : null),
        h(Announcements, { key: 'news', t, call, onModel: openPage }),
        data.unwritten ? h('p', { key: 'unwritten', className: 'mgo-notice', role: 'status' }, t.usageUnwritten(data.unwritten)) : null,
        !unpriced ? h('p', { key: 'note', className: 'mgo-note' }, t.usageNote) : null);
    }

    // ------------------------------------------------------ the peak-hour hint
    /**
     * Where the hint was closed: `session|end of the peak period`, `*` for every
     * session ("not again"). Until then each peak model a session is on is hinted.
     * Kept in the browser, pruned as periods end. Up to 0.13.0 it also held `seen`, one model per session and period.
     */
    const PEAK_STORE = 'modelgo.peakHint';
    const peakMemory = (() => {
      const listeners = new Set();
      const notify = (reload) => { for (const listener of listeners) listener(reload); };
      const closed = {};
      try { Object.assign(closed, JSON.parse(globalThis.localStorage?.getItem(PEAK_STORE) ?? '{}')?.closed); } catch { /* private mode */ }
      const store = () => { try { globalThis.localStorage?.setItem(PEAK_STORE, JSON.stringify({ closed })); } catch { /* not kept */ } };
      return {
        closed: (session, endsAt) => Boolean(closed[`*|${endsAt}`] || closed[`${session}|${endsAt}`]),
        close(session, endsAt, everywhere) {
          const now = Date.now();
          for (const key of Object.keys(closed)) if (Number(key.split('|').pop()) < now) delete closed[key];
          // After the pruning: by this page's clock the period may be over while DSH, on another machine, still says peak.
          closed[`${everywhere ? '*' : session}|${endsAt}`] = true;
          store();
          notify(false);
        },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        mutedUntil() {
          const ends = Object.keys(closed).filter((key) => key.startsWith('*|')).map((key) => Number(key.slice(2)));
          return Math.max(0, ...ends.filter((end) => end > Date.now()));
        },
        resume() {
          // Keep dismissals made with × in individual sessions.
          for (const key of Object.keys(closed)) if (key.startsWith('*|')) delete closed[key];
          store();
          notify(true);
        },
        refresh() { notify(true); },
      };
    })();
    const clock = (t, time) => new Date(time).toLocaleTimeString(t === ZH ? 'zh-CN' : 'en', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

    function PeakSetting({ t, call, enabled, locked, pricing }) {
      const [checked, setChecked] = useState(enabled);
      const [saving, setSaving] = useState(false);
      const [error, setError] = useState(undefined);
      const [, redraw] = useState(0);
      const refresh = () => redraw((n) => n + 1);
      useEffect(() => peakMemory.subscribe(refresh), []);
      useEffect(() => setChecked(enabled), [enabled]);
      const until = peakMemory.mutedUntil();
      useEffect(() => {
        if (!until) return undefined;
        const timer = setTimeout(refresh, Math.max(0, until - Date.now() + 1));
        return () => clearTimeout(timer);
      }, [until]);
      const muted = pricing && checked !== false && until > 0;
      if (enabled === undefined && !muted) return null;
      const change = async (event) => {
        const next = event.target.checked;
        setSaving(true);
        setError(undefined);
        try {
          await call('savePeakHint', { enabled: next });
          setChecked(next);
          if (next) peakMemory.resume();
          else peakMemory.refresh();
        } catch (err) {
          setError(t.saveFailed(describe(t, err)));
        } finally { setSaving(false); }
      };
      return h('div', { className: 'mgo-row mgo-fresh-setting' },
        h('div', { className: 'mgo-grow' },
          h('h3', { className: 'mgo-title' }, t.peakSetting),
          h('p', { id: 'mgo-peak-hint', className: 'mgo-note' }, !pricing ? t.peakNeedsPricing : muted ? t.peakMuted(clock(t, until)) : t.peakSettingHint),
          error ? h('p', { className: 'mgo-msg bad', role: 'alert' }, error) : null),
        muted ? h('button', { type: 'button', className: 'mgo-btn quiet', disabled: saving, onClick: peakMemory.resume }, t.peakResume) : null,
        enabled === undefined ? null : h('input', {
          type: 'checkbox', role: 'switch', className: 'mgo-switch', 'aria-label': t.peakSetting, 'aria-describedby': 'mgo-peak-hint',
          checked: pricing && checked, disabled: !pricing || locked || saving, onChange: change,
        }));
    }

    /**
     * Above the message box: the conversation's ModelGo model is in its peak
     * hours. Says the multiplier and the end, and offers up to two of the
     * user's shown models that cost less now. Never a dialog, never takes focus.
     */
    function PeakHint({ sessionId, useProjection, useAccess, modelgo }) {
      const t = strings();
      // What the host publishes: `next`, the model the next message uses (null while the session's initial one does), and `lastUsed`.
      const selection = typeof useProjection === 'function' ? useProjection('modelSelection') : undefined;
      // A Hook like the others: asked on every draw, before any early return.
      const allowed = typeof useAccess === 'function' ? useAccess('session/selectModel') !== false : true;
      // The conversation's turns: each message sent begins one, also on the model used before.
      const outline = typeof useProjection === 'function' ? useProjection('turnOutline') : undefined;
      const turn = Array.isArray(outline) ? outline.at(-1)?.turn : undefined;
      const chosen = selection?.next ?? selection?.lastUsed;
      const model = chosen?.provider === ROUTE ? chosen.model : undefined;
      const [hint, setHint] = useState(undefined);
      const [tick, setTick] = useState(0);
      const [, redraw] = useState(0);
      useEffect(() => peakMemory.subscribe((reload) => {
        if (reload) setTick((n) => n + 1);
        else redraw((n) => n + 1);
      }), []);
      const [switching, setSwitching] = useState(undefined);
      const [message, setMessage] = useState(undefined);
      const call = modelgo?.call;
      useEffect(() => {
        if (!model || !call) { setHint(undefined); return undefined; }
        let live = true;
        call('peakHint', { model }).then((value) => { if (live) setHint(value?.model === model || value?.peak === false ? value : undefined); }, () => { if (live) setHint(undefined); });
        return () => { live = false; };
      }, [model, tick, Boolean(call)]);
      // Look again when the period ends, and every few minutes for one starting.
      useEffect(() => {
        if (!model) return undefined;
        // Over by this page's clock and still peak by DSH's: asked again now and then, not every second.
        const wait = hint?.peak ? Math.max(hint.endsAt > Date.now() ? 1000 : 30_000, Math.min(hint.endsAt - Date.now() + 1000, 10 * 60_000)) : 10 * 60_000;
        const timer = setTimeout(() => setTick((n) => n + 1), wait);
        return () => clearTimeout(timer);
      }, [model, hint?.endsAt, tick]);
      const lastUsed = selection?.lastUsed?.model;
      // Switched here: the peak line no longer applies, only the confirmation stays, until it is closed, the
      // next message is sent, or another model is picked. The host may say the new model is next a moment after its answer.
      const arrived = message?.kind === 'ok' && model === message.to;
      useEffect(() => { if (arrived && !message.arrived) setMessage({ ...message, arrived: true }); }, [arrived]);
      const done = message?.kind === 'ok' && message.lastUsed === lastUsed && message.turn === turn && (arrived || (model === message.from && !message.arrived));
      // Over is over: picking that model again later does not bring it back.
      const over = message?.kind === 'ok' && !done;
      useEffect(() => { if (over) setMessage(undefined); }, [over]);
      if (done) {
        return h(DockNotice, { t, ok: true, onClose: () => { peakMemory.close(sessionId, message.endsAt); setMessage(undefined); } }, message.text);
      }
      if (!hint?.enabled || !hint.peak || hint.model !== model || !sessionId) return null;
      if (peakMemory.closed(sessionId, hint.endsAt)) return null;
      const select = modelgo?.selectModel;
      const canSwitch = typeof select === 'function' && allowed;
      const end = clock(t, hint.endsAt);
      const ruleEnd = hint.end && hint.end !== end ? t.peakZone(hint.timeZone, hint.end) : '';
      const pct = (x) => x > 0 ? `−${percent(x)}` : '0%';
      const close = (everywhere) => peakMemory.close(sessionId, hint.endsAt, everywhere);
      const swap = (alt) => {
        setSwitching(alt.id);
        setMessage(undefined);
        Promise.resolve().then(() => select({ sessionId, provider: ROUTE, model: alt.id })).then(
          (result) => { setSwitching(undefined); setMessage(result?.ok === false ? { kind: 'bad', text: t.peakSwitchFailed } : { kind: 'ok', text: t.peakSwitched(alt.name), from: model, to: alt.id, lastUsed, turn, endsAt: hint.endsAt }); },
          () => { setSwitching(undefined); setMessage({ kind: 'bad', text: t.peakSwitchFailed }); },
        );
      };
      const alternatives = hint.cheaper ?? [];
      const rate = t.peakChipRate(+Number(hint.rate).toFixed(2));
      const info = h(InfoTip, { label: t.peakInfo, id: 'mgo-peak-info' },
        h('strong', null, model),
        ruleEnd ? h('span', null, ruleEnd) : null,
        hint.current ? h('span', null, t.peakPrices(money(hint.current.input, hint.currency), money(hint.current.output, hint.currency))) : null,
        alternatives.length ? h('span', null, t.peakBasis) : null);
      return h('div', { className: 'mgo-peak', role: 'status' },
        h('div', { className: 'mgo-peak-row' },
          h('div', { className: 'mgo-peak-line' },
            h('span', { className: 'mgo-peak-chip' }, rate),
            h('strong', { className: 'mgo-ellipsis', title: model }, model),
            h('time', { dateTime: new Date(hint.endsAt).toISOString() }, t.peakNow(end)), info),
          alternatives.length ? h('div', { className: 'mgo-peak-alts' },
            alternatives.map((alt) => h('div', { key: alt.id, className: 'mgo-peak-alt' },
              h(Logo, { family: familyOf(alt.id), id: alt.id, size: 15 }),
              h('strong', { className: 'mgo-ellipsis', title: alt.name }, alt.name),
              h('span', { className: 'mgo-peak-off', title: t.peakPrices(money(alt.input, hint.currency), money(alt.output, hint.currency)) },
                t.peakOff(pct(alt.inputOff), pct(alt.outputOff))),
              canSwitch ? h('button', { type: 'button', className: 'mgo-peak-action mgo-peak-switch', disabled: Boolean(switching),
                'aria-label': t.peakSwitchTo(alt.name), onClick: () => swap(alt) }, switching === alt.id ? t.loading : t.peakSwitch) : null))) : null,
          // Said before any click, and where a touch screen shows it too: the models are not otherwise alike.
          alternatives.length ? h('p', { className: 'mgo-peak-note' }, t.peakCapability) : null,
          h('div', { className: 'mgo-peak-actions' },
            h('button', { type: 'button', className: 'mgo-update-close', 'aria-label': t.peakMute, title: t.peakMute, onClick: () => close(true) },
              glyph(14, 'M2 2l12 12M6 2.6A4 4 0 0 1 12 6v1l1 2M4.3 4.3A4 4 0 0 0 4 6v1l-2 4h9M6.5 13.5a2 2 0 0 0 3 0')),
            h(DockClose, { t, onClose: () => close(false) })),
          message?.kind === 'bad' ? h('p', { className: 'mgo-msg bad', role: 'alert' }, message.text) : null));
    }

    function DockClose({ t, onClose }) {
      return h('button', { type: 'button', className: 'mgo-update-close', 'aria-label': t.peakClose, title: t.peakClose, onClick: onClose }, '×');
    }

    function DockNotice({ t, ok, onClose, children }) {
      return h('div', { className: 'mgo-peak', role: ok ? 'status' : 'alert' },
        h('div', { className: 'mgo-peak-row' },
          h('p', { className: ok ? 'mgo-msg ok' : 'mgo-msg bad' }, children),
          h(DockClose, { t, onClose })));
    }

    // ------------------------------------------- a new conversation with a model
    // "New chat" on a model row opens a new conversation through the host's own
    // New Session (uiWorkspace.startSession), then sets its model with the public
    // Session call once the conversation's input row appears for it. Without both
    // host calls the button is not shown.
    let startSessionCall;
    let selectModelCall;
    // The host's public "send a message" call, for "Retry" under a call the balance or a limit stopped.
    let promptCall;
    let pendingStart;
    const START_WINDOW_MS = 20_000;
    const sessionStarter = () => (startSessionCall && selectModelCall ? (model) => {
      pendingStart = { model, at: Date.now() };
      try { startSessionCall(); return true; } catch { pendingStart = undefined; return false; }
    } : undefined);

    /** Sits in the input row; applies a model chosen on the Models tab to the conversation just opened for it. */
    function StartModel({ sessionId }) {
      const t = strings();
      // What happened to the switch: the host also keeps the model as the default
      // for new sessions, so a success says so, as the peak hint does.
      const [outcome, setOutcome] = useState(undefined);
      useEffect(() => {
        const want = pendingStart;
        if (!sessionId || !want || Date.now() - want.at > START_WINDOW_MS || !selectModelCall) return;
        pendingStart = undefined;
        Promise.resolve().then(() => selectModelCall({ sessionId, provider: ROUTE, model: want.model })).then(
          (result) => setOutcome({ ok: result?.ok !== false, model: want.model }),
          () => setOutcome({ ok: false, model: want.model }),
        );
      }, [sessionId]);
      if (!outcome) return null;
      return h(DockNotice, { t, ok: outcome.ok, onClose: () => setOutcome(undefined) },
        outcome.ok ? t.startDone(outcome.model) : t.startFailed(outcome.model));
    }

    const UsageIcon = ({ size = 18 }) => h('img', {
      src: brandMark, alt: '', 'aria-hidden': true, draggable: false,
      width: size, height: size, style: { display: 'block', objectFit: 'contain' },
    });

    // ------------------------------------------------- images in the conversation
    const SAVED_FILE = /^- (.*?(modelgo-\d{8}-\d{6}-[0-9a-f]{6}-\d\.(?:png|jpg|webp|gif))) \((.*)\)$/gm;

    const imageURL = (file) => new URL(`api/modelgo.file?name=${encodeURIComponent(file)}`, document.baseURI).href;

    function Picture({ t, image, openFile }) {
      const [missing, setMissing] = useState(false);
      if (missing) return h('p', null, `${t.imageMissing} ${image.path}`);
      const src = imageURL(image.file);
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

    /**
     * The ModelGo calls of each turn, as the conversation records them: model,
     * when, and the usage the API returned. Each turn also holds the one before
     * it, for the session view when the host has no separate turn source.
     */
    const turnCost = {
      kind: TURN_COST,
      match(event) {
        if (event.type === 'turn/start') return { id: String(event.data.turn), role: 'start' };
        if (event.type === 'assistant/message' && event.data?.message?.source?.provider === ROUTE && event.data.usage) return { id: String(event.data.turn), role: 'update' };
        return null;
      },
      start: (_context, { event }, reader) => ({ turn: event.data.turn, calls: [], before: reader?.previous?.(TURN_COST)?.state }),
      update({ state }, { event }) {
        const call = { model: event.data.message.source.model, time: event.time, usage: event.data.usage };
        return { ...state, calls: [...state.calls, call] };
      },
      buildLocationData({ state }, scope, previous) {
        if (scope !== 'turn' || !state) return null;
        if (previous?.key === TURN_COST && previous.value === state) return previous;
        return { kind: 'turn', turn: state.turn, key: TURN_COST, value: state };
      },
    };

    /**
     * A failed turn, for the plugin to say whether ModelGo refused one of its own calls for want of money
     * (lib/refusal.js `Refusals`). The page never reads a reason out of the failure's text, which any provider can write.
     */
    const TOPUP = 'billing_insufficient';
    const turnBlocked = {
      kind: TURN_BLOCKED,
      match: (event) => (event.type === 'turn/end' && event.data?.reason?.kind === 'error' ? { id: String(event.data.turn), role: 'start' } : null),
      start(_context, { event }) {
        const { message, status } = event.data.reason.error ?? {};
        return { turn: event.data.turn, seq: event.seq, text: typeof message === 'string' && (status === undefined || status === 402) ? message : undefined };
      },
      update: ({ state }) => state,
      buildLocationData({ state }, scope, previous) {
        if (scope !== 'turn' || !state?.text) return null;
        if (previous?.key === TURN_BLOCKED && previous.value === state) return previous;
        return { kind: 'turn', turn: state.turn, key: TURN_BLOCKED, value: state };
      },
    };
    const REASONS = ['billing_insufficient', 'api_key_limit_reached', 'key_budget_limit_reached', 'workspace_budget_limit_reached', 'member_budget_limit_reached'];
    /** Asks the plugin about one failure. @param where - `{ sessionId }` or `{ callId }`. @returns `{ by, retry }`, or undefined: not one of those. */
    function useRefusal(where, text) {
      const [n, setN] = useState(0);
      const asks = pageConnection && text && Object.values(where).every(Boolean);
      const { value, failed, busy } = useLoad(asks ? caller(pageConnection) : undefined, 'refusal', `${n}|${JSON.stringify(where)}|${text}`, () => ({ ...where, text }));
      // A question that got no answer is asked again when the page comes back into view or something changed.
      useEffect(() => (asks && failed && !busy ? onChanged(() => setN((was) => was + 1)) : undefined), [Boolean(asks), failed, busy]);
      return asks && REASONS.includes(value?.by) ? value : undefined;
    }

    /**
     * The same calls folded for the session tab: one node per turn, ModelGo
     * calls or not, in a target of its own. The host folds a target whenever
     * the session's events are loaded and someone subscribes to it, whichever
     * view is showing, so the tab lists turns without the Chat view.
     */
    const turnRows = {
      kind: TURN_ROWS,
      target: TURN_ROWS,
      match: turnCost.match,
      start: (_context, { event }) => ({ turn: event.data.turn, calls: [] }),
      update: turnCost.update,
      buildViewNode(context) {
        const state = context.state;
        if (!state || !Number.isFinite(state.turn)) return null;
        return { key: context.key, kind: context.kind, id: context.id, target: TURN_ROWS, data: state };
      },
    };

    /** The session tab's snapshot: { turn, calls } per loaded turn, oldest first. */
    const EMPTY_TURNS = Object.freeze([]);
    const turnRowsView = {
      target: TURN_ROWS,
      create() {
        const nodes = new Map();
        let current = EMPTY_TURNS;
        const snapshot = () => {
          current = [...nodes.values()].map((node) => node.data).sort((a, b) => a.turn - b.turn);
          return current;
        };
        return {
          empty: EMPTY_TURNS,
          replace({ nodes: all }) {
            nodes.clear();
            for (const node of all) nodes.set(node.key, node);
            return snapshot();
          },
          apply({ upserts }) {
            let changed = false;
            for (const node of upserts) {
              if (nodes.get(node.key) === node) continue;
              nodes.set(node.key, node);
              changed = true;
            }
            return changed ? snapshot() : current;
          },
        };
      },
    };

    /**
     * How many messages wait in the session's queue, from the changes to it DSH records. What came before the loaded
     * history is not known, only that the queue was at least as long as a change says.
     */
    const queued = (state, { target, start = 0, removedCount = 0, inserted }) => ({ ...state, [target]: Math.max(state[target] ?? 0, start + removedCount) - removedCount + (inserted?.length ?? 0) });
    const inbox = {
      kind: INBOX,
      target: INBOX,
      match: (event) => (event.type === 'agent/inbox/spliced' && event.data ? { id: 'inbox', role: 'start' } : null),
      start: (_context, { event }) => queued({}, event.data),
      update: ({ state }, { event }) => queued(state, event.data),
      buildViewNode: (context) => (context.state ? { key: context.key, kind: context.kind, id: context.id, target: INBOX, data: context.state } : null),
    };
    /** That view's snapshot: how many messages wait. */
    const inboxView = {
      target: INBOX,
      create() {
        let waiting = 0;
        const read = (nodes) => { for (const node of nodes) waiting = Object.values(node.data).reduce((sum, n) => sum + n, 0); return waiting; };
        return { empty: 0, replace: ({ nodes }) => { waiting = 0; return read(nodes); }, apply: ({ upserts }) => read(upserts) };
      },
    };

    /** This session's TURN_ROWS (or INBOX) source, or undefined on a host without per-session targets. */
    const openTurnSource = (sessionId, target = TURN_ROWS) => {
      if (!sessionId || !turnSource) return undefined;
      try { return turnSource(sessionId, target); } catch { return undefined; }
    };

    /** The price table, read once for the whole page and again after a while. */
    const PRICES_TTL = 10 * 60 * 1000;
    const prices = { at: 0, value: undefined, inflight: undefined, listeners: new Set() };
    let pageConnection;
    const loadPrices = (force = false) => {
      if (!pageConnection || prices.inflight || (!force && prices.value && Date.now() - prices.at < PRICES_TTL)) return;
      prices.inflight = caller(pageConnection)('pricing').then(
        (value) => { prices.value = value; },
        () => { /* no estimate this time; the next look asks again */ },
      ).finally(() => { prices.at = Date.now(); prices.inflight = undefined; for (const listener of prices.listeners) listener(); });
    };
    // Where the console links go (lib/sites.js); read once per page life. A failed read is asked
    // again when a link is drawn after LINKS_RETRY_MS; until then the links use CONSOLE_FALLBACK.
    const LINKS_RETRY_MS = 30_000;
    const links = { value: undefined, inflight: undefined, failedAt: undefined, listeners: new Set() };
    const loadLinks = () => {
      if (!pageConnection || links.value || links.inflight || (links.failedAt !== undefined && Date.now() - links.failedAt < LINKS_RETRY_MS)) return;
      links.inflight = caller(pageConnection)('links').then(
        (value) => { if (value && typeof value === 'object' && value.zh && value.en) { links.value = value; links.failedAt = undefined; } else links.failedAt = Date.now(); },
        () => { links.failedAt = Date.now(); },
      ).finally(() => { links.inflight = undefined; for (const listener of links.listeners) listener(); });
    };
    /**
     * The console's own pages, for when the plugin cannot be asked where they are
     * (no connection to the plugin, or the call failed). The same as SITES[0] in
     * lib/sites.js (test/manifest.test.js checks); without the campaign tags.
     */
    const CONSOLE_FALLBACK = Object.freeze({ origin: 'https://console.modelgo.ai', pages: Object.freeze({ console: '/dashboard', keys: '/api-keys', billing: '/billing' }) });
    const CONSOLE_PATHS = Object.values(CONSOLE_FALLBACK.pages);
    const TOPUP_PAGES = ['https://console.modelgo.ai/billing', 'https://console.modelgo.com/billing'];
    const FALLBACK_PAGE = Object.freeze({ console: 'console', heroKey: 'keys', setupKey: 'keys', settingsKey: 'keys', billing: 'billing' });
    /**
     * A console link the plugin sent, checked again here: https, the console's
     * own host and one of the pages used, no user, password or port. Topping up
     * is the bill's page only, at either console.
     * Anything else is undefined, and the built-in address is used instead.
     */
    const consoleHref = (href, topup = false) => {
      if (typeof href !== 'string' || !href.trim()) return undefined;
      let url;
      try { url = new URL(href); } catch { return undefined; }
      const known = topup ? TOPUP_PAGES.includes(`${url.origin}${url.pathname}`) : url.origin === CONSOLE_FALLBACK.origin && CONSOLE_PATHS.includes(url.pathname);
      return known && !url.username && !url.password ? url.href : undefined;
    };
    const consoleFallback = (place, lang) => (FALLBACK_PAGE[place] ? `${CONSOLE_FALLBACK.origin}${CONSOLE_FALLBACK.pages[FALLBACK_PAGE[place]]}?lang=${lang}` : undefined);
    function useLinks() {
      const [, setTick] = useState(0);
      useEffect(() => {
        const listener = () => setTick((n) => n + 1);
        links.listeners.add(listener);
        return () => links.listeners.delete(listener);
      }, []);
      // On every draw, not once: a read that failed is tried again later.
      loadLinks();
      return links.value;
    }

    function usePrices() {
      const [, setTick] = useState(0);
      useEffect(() => {
        const listener = () => setTick((n) => n + 1);
        prices.listeners.add(listener);
        loadPrices();
        return () => prices.listeners.delete(listener);
      }, []);
      return prices.value;
    }

    // ---------------------------------------------------------- new models
    /**
     * New models (lib/panel.js `newModels`), read once for the page and the
     * sidebar mark alike. Opening the Models tab records the batch: its models
     * leave the count at once and the Host is asked to remember them; if that
     * fails they stay out of the count for this page.
     */
    const FRESH_TTL = 10 * 60 * 1000;
    // `closed`: the rows recorded from this page, by id; they leave the count but keep their tag while the page is open.
    const fresh = { at: 0, value: undefined, inflight: undefined, closed: new Map(), listeners: new Set() };
    const freshChanged = () => { for (const listener of fresh.listeners) listener(); };
    const loadFresh = (force = false) => {
      if (!pageConnection || fresh.inflight || (!force && fresh.value && Date.now() - fresh.at < FRESH_TTL)) return fresh.inflight;
      fresh.inflight = caller(pageConnection)('newModels').then(
        (value) => { fresh.value = value; },
        () => { /* nothing to announce this time */ },
      ).finally(() => { fresh.at = Date.now(); fresh.inflight = undefined; freshChanged(); });
      return fresh.inflight;
    };
    function useFresh() {
      const [, setTick] = useState(0);
      useEffect(() => {
        const listener = () => setTick((n) => n + 1);
        fresh.listeners.add(listener);
        loadFresh();
        return () => fresh.listeners.delete(listener);
      }, []);
      return fresh.value;
    }
    /** The models the sidebar counts now: new since last recorded (none while the switch is off). */
    const freshBatch = (value) => (value?.notice && Array.isArray(value.models) ? value.models.filter((m) => !fresh.closed.has(m.id)) : []);
    /** Every usable model to tag "New": the Host's, and those recorded from this page. */
    const freshRecent = (value) => {
      const rows = new Map((Array.isArray(value?.recent) ? value.recent : []).map((m) => [m.id, m]));
      for (const [id, m] of fresh.closed) if (!rows.has(id)) rows.set(id, m);
      return [...rows.values()];
    };
    const freshIds = (value) => new Set(freshRecent(value).map((m) => m.id));
    const closeFresh = (rows) => {
      for (const m of rows) fresh.closed.set(m.id, m);
      const ids = rows.map((m) => m.id);
      freshChanged();
      if (!pageConnection) return Promise.resolve();
      return caller(pageConnection)('dismissNew', { ids }).then(() => loadFresh(true), () => { /* hidden for this page's life */ });
    };

    /** Beside "ModelGo" in the sidebar while a batch waits: the count, or a dot on the collapsed rail. Never interactive. */
    function FreshMark({ wide = true }) {
      const t = strings();
      const n = freshBatch(useFresh()).length;
      if (!n) return null;
      return h('span', { className: `mgo-fresh-mark${wide ? '' : ' dot'}` },
        h('span', { className: 'mgo-sr' }, t.freshMarkLabel(n)),
        wide ? h('span', { 'aria-hidden': true }, t.freshMark(n)) : null);
    }

    /** Where DSH draws a finished reply's time and usage. Its class name is DSH's own and may change: see TurnCost. */
    const TOOLBAR = ':scope > div > span[class$="_endInfo"]';

    /**
     * A turn's estimated cost: in the reply's toolbar beside DSH's own usage, else on a line of its own under the
     * reply. The turnTail slot only gives a place under the reply, so the toolbar is found by DSH's class name;
     * whenever it is not there (another DSH, a reply still being written), the line shows instead, never nothing.
     */
    function TurnCost({ t, value }) {
      const marker = useRef(null);
      const [target, setTarget] = useState(undefined);
      const table = usePrices();
      useEffect(() => {
        const tail = marker.current?.closest?.('[data-turn-tail]');
        const find = () => setTarget((createPortal && tail?.querySelector(TOOLBAR)) || null);
        find();
        // The toolbar can arrive after the last usage event, and be drawn anew.
        if (!tail || !createPortal || typeof MutationObserver === 'undefined') return undefined;
        const observer = new MutationObserver(find);
        observer.observe(tail, { childList: true, subtree: true });
        return () => observer.disconnect();
      }, [value.turn]);
      const known = table?.enabled && table.prices;
      return [
        h('span', { key: 'marker', ref: marker, hidden: true, className: 'mgo-cost-anchor' },
          known && target ? createPortal(h(CostAction, { t, value, table }), target) : null),
        // `undefined` is before the first look, which is over before anything is painted wrong.
        known && target === null ? h('div', { key: 'line', className: 'mgo-cost-line' }, h(CostAction, { t, value, table, line: true })) : null,
      ];
    }

    /** What the conversation came to up to this turn, as far as its turns are loaded; calls without a price are said, not hidden. */
    function costSoFar(t, value, estimate, currency) {
      let calls = [];
      let first = value;
      for (let at = value; at; at = at.before) { calls = calls.concat(at.calls); first = at; }
      const priced = calls.map(estimate).filter(Boolean);
      const earlier = (calls.length - priced.length) - value.calls.filter((call) => !estimate(call)).length;
      const amount = priced.length ? money(priced.reduce((sum, e) => sum + e.cost, 0), currency) : t.usageNoPrice;
      // Turns are numbered from 1; an earlier one missing means older history is not loaded here.
      return `${(first.turn <= 1 ? t.costSession : t.costLoaded)(amount)}${earlier && priced.length ? t.costEarlierMissing(earlier) : ''}`;
    }

    function CostAction({ t, value, table, line }) {
      const [open, setOpen] = useState(false);
      const estimateOf = (call) => { const price = priceFor(table, call.model); return price && estimateCall(price, call.usage, call.time); };
      const rows = value.calls.map((call) => ({ call, estimate: estimateOf(call) }));
      const soFar = costSoFar(t, value, estimateOf, table.currency);
      const priced = rows.filter((r) => r.estimate);
      const amount = priced.length ? money(priced.reduce((sum, r) => sum + r.estimate.cost, 0), table.currency) : t.usageNoPrice;
      const missing = rows.length - priced.length;
      const label = `ModelGo · ${t.costEstimate} ${amount}${missing ? ' · ' + t.usageUnpriced(missing) : ''}`;
      return h('span', { className: 'mgo-cost' },
        h('button', { type: 'button', className: 'mgo-cost-trigger', 'aria-label': label, 'aria-haspopup': 'dialog', 'aria-expanded': open,
          onClick: () => setOpen(!open) },
          glyph(15, 'M8 1.25a6.75 6.75 0 1 1 0 13.5 6.75 6.75 0 1 1 0-13.5ZM8 4v1m0 6v1M10 5.6C8.8 4.5 6 4.9 6 6.5c0 2 4 1 4 3 0 1.6-2.8 2-4 0.9'),
          line ? [t.costTurn(amount), soFar, missing ? t.costMissing(missing) : null].filter(Boolean).join(' · ') : missing && priced.length ? amount + '*' : amount),
        open ? h(CostDialog, { t, rows, priced, missing, amount, soFar, currency: table.currency, onClose: () => setOpen(false) }) : null);
    }

    /**
     * Keeps the box beside its button where CSS cannot anchor it there: above when it fits, else under, inside the
     * window, again on every scroll and resize; closed once the button has left the window.
     * @returns what stops it.
     */
    function placeCost(box, onClose) {
      if (globalThis.CSS?.supports?.('anchor-name', '--mgo-cost')) return () => {};
      const place = () => {
        const at = box.parentElement.getBoundingClientRect();
        if (at.bottom < 0 || at.top > window.innerHeight) { onClose(); return; }
        const { offsetWidth: width, offsetHeight: height } = box;
        const top = at.top - height - 8 >= 12 ? at.top - height - 8 : Math.max(12, Math.min(at.bottom + 8, window.innerHeight - height - 12));
        Object.assign(box.style, { inset: 'auto', top: `${top}px`, left: `${Math.max(12, Math.min(at.left, window.innerWidth - width - 12))}px` });
      };
      place();
      // Whatever scrolls: the conversation has a scroller of its own, and scroll events do not bubble.
      document.addEventListener('scroll', place, true);
      window.addEventListener('resize', place);
      return () => { document.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
    }

    function CostDialog({ t, rows, priced, missing, amount, soFar, currency, onClose }) {
      const panel = useRef(null);
      useEffect(() => {
        const box = panel.current;
        if (!box) return undefined;
        // Read from the element itself: React 18 (DSH 0.2.1 and 0.2.2) does not pass a div's `toggle` on to `onToggle`.
        if (typeof box.showPopover === 'function') {
          const toggled = (event) => { if (event.newState === 'closed') onClose(); };
          box.addEventListener('toggle', toggled);
          box.showPopover();
          const stop = placeCost(box, onClose);
          return () => { box.removeEventListener('toggle', toggled); stop(); };
        }
        // A browser without popovers: the same box over the page, closed the same ways, by a press outside it or Escape.
        box.removeAttribute('popover');
        box.style.zIndex = 1000;
        const stop = placeCost(box, onClose);
        const pressed = (event) => { if (!box.parentElement?.contains(event.target)) onClose(); };
        const typed = (event) => { if (event.key === 'Escape') onClose(); };
        // Before the page's own handlers, which may keep an event to themselves.
        document.addEventListener('pointerdown', pressed, true);
        document.addEventListener('keydown', typed, true);
        return () => { document.removeEventListener('pointerdown', pressed, true); document.removeEventListener('keydown', typed, true); stop(); };
      }, []);
      const part = (key, label) => {
        const tokens = (r) => r.call.usage[key + 'Tokens'] ?? 0;
        const count = priced.reduce((n, r) => n + tokens(r), 0);
        if (!count) return null;
        const cost = priced.reduce((n, r) => n + tokens(r) * r.estimate.rates[key], 0) / 1_000_000;
        return h('div', { className: 'mgo-cost-part' }, h('span', null, label), h('span', null, count.toLocaleString() + ' tok'), h('span', null, money(cost, currency)));
      };
      return h('div', { ref: panel, className: 'mgo-cost-dialog', popover: 'auto', role: 'dialog', 'aria-label': t.costEstimate },
        h('div', { className: 'mgo-cost-pair mgo-cost-head' }, t.costEstimate, h('span', null, amount)),
        h('div', { className: 'mgo-cost-pair' }, t.usageColModel, h('span', null, [...new Set(rows.map((r) => r.call.model))].join(', '))),
        part('input', t.costInput), part('cacheRead', t.usageCacheRead), part('cacheWrite', t.usageCacheWrite), part('output', t.usageOutput),
        missing ? h('small', null, t.usageUnpriced(missing)) : null,
        h('div', { className: 'mgo-cost-so-far' }, soFar),
        h('details', null, h('summary', null, t.costDetail(rows.length)),
          h('ol', null, rows.map(({ call, estimate }, i) => h('li', { key: i },
            h('div', { className: 'mgo-cost-pair' }, h('span', null, `${i + 1}. ${call.model}`), h('span', null, estimate ? money(estimate.cost, currency) : t.costNoPrice)),
            h('small', null, t.costRow((call.usage.inputTokens ?? 0).toLocaleString(), (call.usage.cacheReadTokens ?? 0).toLocaleString(), (call.usage.outputTokens ?? 0).toLocaleString(), call.usage.cacheWriteTokens ? call.usage.cacheWriteTokens.toLocaleString() : '')),
            estimate?.tier ? h('span', { className: 'mgo-tag plain' }, ruleLabel(t, estimate.tier)) : null,
            estimate?.peak ? h('span', { className: 'mgo-tag plain' }, `${t.costPeak} ${ruleLabel(t, estimate.peak)}`) : null))),
          h('small', null, t.costNote)));
    }

    /**
     * Under a turn ModelGo refused for want of money: why, the way to top up when it is the balance, and
     * "Retry". Nothing opens or is sent by itself. DSH's own "go on after a failure" (an empty prompt) does
     * not take this failure, so a retry is a short message, as its button says. Gone once the conversation went on.
     * Every retry of one failure carries the same `requestId`, on this page, after a reload and in another window:
     * DSH takes a request it already has as accepted, so an answer that got lost never makes two messages. Where DSH
     * may take two at the same moment for two (`once` is false, lib/panel.js `promptsOnce`), there is no button.
     * Nothing stays "retrying" for long: without an answer it can be sent again, and taken but not followed by a turn, the notice says what to do.
     */
    const RETRY_MS = 15_000;
    function BlockedNotice({ t, by, retry: once, turn, seq, sessionId }) {
      const [state, setState] = useState(undefined);
      const [, setTick] = useState(0);
      // A second click in the same moment, before the button is drawn disabled, sends nothing.
      const sending = useRef(false);
      const source = useRef({});
      if (source.current.sessionId !== sessionId) source.current = { sessionId, rows: openTurnSource(sessionId), inbox: openTurnSource(sessionId, INBOX) };
      const { rows, inbox: queue } = source.current;
      useEffect(() => {
        const offs = [rows, queue].map((one) => one?.subscribe(() => setTick((n) => n + 1)));
        return () => { for (const off of offs) off?.(); };
      }, [rows, queue]);
      useEffect(() => {
        if (state !== 'busy' && state !== 'sent') return undefined;
        const timer = setTimeout(() => { sending.current = false; setState(state === 'busy' ? 'failed' : 'idle'); }, RETRY_MS);
        return () => clearTimeout(timer);
      }, [state]);
      const tries = useRef(0);
      if ((rows?.getSnapshot() ?? []).some((row) => row.turn > turn)) return null;
      const canRetry = Boolean(once && promptCall && sessionId);
      // Asked again at the click: a message may have been queued since this was drawn.
      const waiting = () => (queue?.getSnapshot() ?? 0) > 0;
      const retry = () => {
        if (sending.current) return;
        if (waiting()) { setTick((n) => n + 1); return; }
        sending.current = true;
        const mine = tries.current += 1;
        setState('busy');
        Promise.resolve().then(() => promptCall({ requestId: `modelgo-retry/${sessionId}/${turn}/${seq}`, sessionId, mode: 'queue', content: [{ type: 'text', text: t.blockedRetrySays }] })).then(
          (result) => result?.ok !== false, () => false,
          // A late "yes" to an earlier click counts, a late "no" does not.
        ).then((ok) => { if (ok || mine === tries.current) { sending.current = ok; setState(ok ? 'sent' : 'failed'); } });
      };
      const sent = state === 'busy' || state === 'sent';
      const idle = state === 'idle';
      const held = canRetry && !sent && !idle && waiting();
      return h('div', { className: 'mgo-notice warn mgo-blocked' },
        h('p', { className: 'mgo-grow', role: 'status' }, by === TOPUP && !canRetry ? t.blockedByHand : t.blocked[by]),
        by === TOPUP ? h(FailedTopup, { key: 'topup', t, className: 'mgo-btn primary' }) : null,
        canRetry && !idle ? h('button', { key: 'retry', type: 'button', className: 'mgo-btn', disabled: sent || held, onClick: retry }, sent ? t.blockedRetrying : t.blockedRetry) : null,
        held ? h('p', { key: 'held', className: 'mgo-note', role: 'status' }, t.blockedQueued) : null,
        idle ? h('p', { key: 'idle', className: 'mgo-note', role: 'status' }, waiting() ? t.blockedInQueue : t.blockedNoTurn) : null,
        state === 'failed' ? h('p', { key: 'failed', className: 'mgo-msg bad', role: 'alert' }, t.blockedRetryFailed) : null);
    }

    /** What the plugin adds under a finished turn: its pictures, its estimated cost, and why ModelGo refused to go on. */
    function TurnImages({ turn, openFile, sessionId }) {
      const t = strings();
      const images = turn?.data?.get(TURN_IMAGES);
      const cost = turn?.data?.get(TURN_COST);
      useEffect(() => { if (cost?.calls.length) turnLedger.note(sessionId, cost); }, [sessionId, cost]);
      const blocked = turn?.data?.get(TURN_BLOCKED);
      const refusal = useRefusal({ sessionId }, blocked?.text);
      const action = cost?.calls.length ? h(TurnCost, { t, value: cost }) : null;
      if (!images?.length && !refusal) return action;
      return h('div', { className: 'mgo-tool' },
        images?.length ? h(Gallery, { t, images, openFile }) : null,
        action,
        refusal ? h(BlockedNotice, { key: 'blocked', t, by: refusal.by, retry: refusal.retry, turn: blocked.turn, seq: blocked.seq, sessionId }) : null);
    }

    /** One call of the image tool. The files are read from the result's text, which every kind of call records. */
    function ImageToolView({ block, openFile, callId = block?.callId }) {
      const t = strings();
      const said = Array.isArray(block?.content) && block.isError ? textOf(block.content).replace(/^Error: /, '') : undefined;
      const refusal = useRefusal({ callId }, said);
      if (!Array.isArray(block?.content)) return h('div', { className: 'mgo-tool', role: 'status' }, h('p', null, t.drawing));
      const text = textOf(block.content);
      const images = savedImages(text);
      if (block.isError || !images.length) {
        const stopped = /abort/i.test(text) && !/ModelGo/.test(text);
        return h('div', { className: 'mgo-tool' }, h('p', null, stopped ? t.drawStopped : t.drawFailed), stopped ? null : h('p', { className: 'mgo-msg bad' }, text.replace(/^Error: /, '')),
          refusal?.by === TOPUP ? h('p', { className: 'mgo-note' }, h(FailedTopup, { t, className: 'mgo-link', after: ' ' }), t.imageTopup) : null);
      }
      return h('div', { className: 'mgo-tool' },
        h('p', null, t.drew(images.length)),
        h(Gallery, { t, images, openFile }));
    }

    // ---------------------------------------------------------- plugin updates
    /**
     * This plugin's own updates (lib/updates.js, lib/panel.js `updates`; the
     * table at the top of lib/updates.js lists every state): read once for
     * every page, like the new-model notice. "Update" hands the
     * version to the host's plugin manager (`pluginManager.updateBundle`) and
     * follows its steps (`plugin-manager/update-state`); the plugin page never
     * installs anything itself. Without that call, or without the right to use
     * it, the page only says where to update.
     */
    const UPDATE_STEPS = ['checking', 'removing', 'installing', 'restoring'];
    const upd = { value: undefined, inflight: undefined, run: undefined, listeners: new Set() };
    let pluginManagerRemote;
    let remoteEvents;
    const updChanged = () => { for (const listener of upd.listeners) listener(); };
    /**
     * An update of this page whose answer never came ("not known yet", "the connection dropped") gives way
     * once the plugin's record has ended the same update: the page then shows that end, the version running
     * and the button. An answer that still comes to this page is shown after all.
     */
    const matchRun = () => {
      const { run, value } = upd;
      if (!run?.id || !['waiting', 'lost'].includes(run.phase) || value?.last?.id !== run.id) return;
      const { outcome } = value.last;
      run.float?.end({ to: run.to, from: run.from, phase: { kept: 'failed', interrupted: 'unknown' }[outcome] ?? outcome });
      upd.run = undefined;
    };
    const loadUpdates = (method = 'updates') => {
      if (!pageConnection) return Promise.resolve();
      if (upd.inflight && method === 'updates') return upd.inflight;
      const read = caller(pageConnection)(method).then(
        (value) => { upd.value = value; matchRun(); },
        () => { /* nothing to say about updates this time */ },
      ).finally(() => { if (upd.inflight === read) upd.inflight = undefined; updChanged(); });
      upd.inflight = read;
      return read;
    };
    /**
     * The host's answer to the page's last update, when the plugin was gone before it could be told
     * (its removal failed, or DSH was still loading the new version): kept in this browser and sent,
     * with the update's id, the next time the page opens. The plugin drops it if it matches nothing.
     */
    const ANSWER_KEY = 'modelgo-update-answer';
    const keepAnswer = (payload) => { try { globalThis.localStorage?.setItem(ANSWER_KEY, JSON.stringify(payload)); } catch { /* not kept */ } };
    let delivering;
    // One delivery at a time: every part of the page that reads the updates asks for it when it opens.
    const deliverKeptAnswer = () => (delivering ??= (async () => {
      let payload;
      try { payload = JSON.parse(globalThis.localStorage?.getItem(ANSWER_KEY) ?? 'null'); } catch { payload = null; }
      if (!payload || typeof payload !== 'object' || !pageConnection) return;
      try {
        await caller(pageConnection)('updateFinish', payload);
        globalThis.localStorage?.removeItem(ANSWER_KEY);
      } catch { /* the plugin is not back yet: next time */ }
    })().finally(() => { delivering = undefined; }));
    const sendAnswer = (payload) => {
      if (!pageConnection) { keepAnswer(payload); return Promise.resolve(); }
      return caller(pageConnection)('updateFinish', payload).then(
        (value) => { upd.value = { ...upd.value, ...value }; updChanged(); },
        () => keepAnswer(payload),
      );
    };
    // While an update is under way, or its call unanswered, read again now and then.
    let followTimer;
    const follow = () => {
      const { pending, awaiting, unanswered } = upd.value ?? {};
      if (followTimer !== undefined || !(pending || awaiting || unanswered)) return;
      followTimer = setTimeout(() => { followTimer = undefined; void loadUpdates(); }, pending || awaiting ? 5000 : 60_000);
    };
    upd.listeners.add(follow);
    function useUpdates() {
      const [, setTick] = useState(0);
      useEffect(() => {
        const listener = () => setTick((n) => n + 1);
        upd.listeners.add(listener);
        // Read again each time the page opens, and when it comes back into view: the timer may have
        // looked, updated or failed meanwhile. This reads the plugin's record; the plugin asks for the
        // versions again only when its last look is out of date (a day old, or due within the hour: a
        // version just published, one that went missing, a look that failed).
        void deliverKeptAnswer().finally(() => loadUpdates());
        const onVisible = () => { if (globalThis.document?.visibilityState !== 'hidden') void loadUpdates(); };
        globalThis.document?.addEventListener?.('visibilitychange', onVisible);
        return () => { upd.listeners.delete(listener); globalThis.document?.removeEventListener?.('visibilitychange', onVisible); };
      }, []);
      return upd;
    }
    /** Whether this page can hand the update to the host: the call exists and this person may use it. */
    const canUpdateHere = (value, allowed) => value?.mode === 'host' && value?.via === 'host' && allowed !== false && typeof pluginManagerRemote?.updateBundle === 'function';
    /**
     * What the host's answer left behind, by the stage it stopped at (lib/updates.js `outcomeOf`):
     * `failed` (nothing changed), `stopped` (ModelGo switched off, its removal failed), `restored`,
     * `reinstalled` (put back, but not known to run), `broken` (the old version could not be put back), `unknown`.
     */
    const outcomeOf = (value) => {
      const result = value?.result;
      const application = result?.application;
      if (application === 'applied') return 'applied';
      if (application === 'restart-required') return 'restart';
      if (application === 'overridden') return 'overridden';
      if (application !== 'failed' && application !== 'cancelled') return 'unknown';
      if (value?.restore !== undefined && value?.restore !== null) {
        const back = value.restore?.application;
        if (back === 'applied') return 'restored';
        if (back === 'restart-required' || back === 'overridden') return 'reinstalled';
        return typeof back === 'string' ? 'broken' : 'unknown';
      }
      if (result.changed === false) return 'failed';
      return value?.step === 'remove' ? 'stopped' : 'unknown';
    };
    /** What the end of an update says, and its tone. */
    const runSays = (t, run) => {
      const [text, tone] = {
        applied: [t.updApplied(run.to), 'ok'], restart: [t.updRestart(run.to), 'ok'], overridden: [t.updOverridden(run.to), ''],
        restored: [t.updRestored(run.to, run.from), 'bad'], reinstalled: [t.updReinstalled(run.to, run.from), 'bad'], broken: [t.updBroken(run.to), 'bad'], failed: [t.updFailed(run.to, run.from), 'bad'],
        stopped: [t.updStopped(run.to), 'bad'], unknown: [t.updUnknown(run.to), 'bad'], stale: [t.updStale, 'bad'],
        lost: [t.updLost, 'bad'], waiting: [t.updWaiting(run.to), ''], busy: [t.updBusy, 'bad'], unsaved: [t.updUnsaved, 'bad'], unchecked: [t.updUnchecked, 'bad'], restartFirst: [t.updRestartFirst, 'bad'],
      }[run.phase];
      const why = tone === 'bad' && Object.hasOwn(t.updWhy, run.kind ?? '') ? t.updWhy[run.kind] : undefined;
      return [why ? `${text}${t === ZH ? '' : ' '}${why}` : text, tone];
    };
    /**
     * The update's progress, outside this plugin's pages: DSH takes those away with the old version, and
     * its own Plugins page then looks as if nothing were happening. Plain DOM with its own styles, so it
     * outlives the plugin's page, its style sheet and the switch to the new version.
     */
    const FLOAT_ID = 'mgo-update-float';
    /** Without the host's answer for this long the panel stops counting and says the result is not known yet: as long as DSH itself waits for a silent pnpm. */
    const FLOAT_WAIT_MS = 10 * 60 * 1000;
    /** Confirming the version asks the registries through DSH, 20 s each; after this, all told, the update is given up before it begins. */
    const BEGIN_WAIT_MS = 90 * 1000;
    const openFloat = (t, to, live) => {
      const doc = globalThis.document;
      if (typeof doc?.body?.appendChild !== 'function') return { step() {}, end() {} };
      doc.getElementById(FLOAT_ID)?.remove();
      const el = (tag, css, text = '') => { const node = doc.createElement(tag); node.style.cssText = css; node.textContent = text; return node; };
      const muted = 'margin:6px 0 0;color:var(--dsw-alias-label-secondary,#57606a)';
      const box = el('div', 'position:fixed;right:20px;bottom:20px;z-index:1000;box-sizing:border-box;width:380px;max-width:calc(100vw - 40px);padding:14px 16px;border:1px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1));border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#17191d);box-shadow:0 8px 28px rgba(0,0,0,.16);font-size:13px;line-height:1.55;overflow-wrap:anywhere');
      box.id = FLOAT_ID;
      box.setAttribute('role', 'status');
      box.setAttribute('aria-label', t.updLabel);
      let shown = false;
      const show = () => { if (!shown) { doc.getElementById(FLOAT_ID)?.remove(); doc.body.appendChild(box); shown = true; } };
      const hide = () => { if (shown) { box.remove(); shown = false; } };
      // Put away while the update runs, the panel comes back with news.
      const button = (label, text) => {
        const node = el('button', 'position:absolute;top:8px;right:8px;width:24px;height:24px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-size:16px;line-height:1;cursor:pointer', text);
        node.type = 'button';
        node.title = label;
        node.setAttribute('aria-label', label);
        node.onclick = hide;
        return node;
      };
      const title = el('div', 'font-weight:600;padding-right:24px', `${t.updRunning(to)}…`);
      const doing = el('span', '', t.updPreparing);
      // The seconds are for the eye only: read aloud, they would never stop.
      const clock = el('span', 'margin-left:8px;font-variant-numeric:tabular-nums;opacity:.75');
      clock.setAttribute('aria-hidden', 'true');
      const line = el('div', muted);
      line.append(doing, clock);
      box.append(title, line);
      if (live) box.append(el('div', muted, t.updFloatNote));
      box.append(button(t.updHide, '–'));
      show();
      const from = Date.now();
      let timer;
      const tick = () => { clock.textContent = t.updElapsed(Math.round((Date.now() - from) / 1000)); timer = setTimeout(tick, 1000); };
      tick();
      return {
        // DSH's progress events stop reaching this plugin once it is stopped, so this step also names what follows it.
        step(name) { doing.textContent = name === 'removing' ? t.updFloatReplacing : t.updStep[name]; },
        /** How it ended, or, for `waiting`, that nobody can say yet: the end may still come. */
        end(run) {
          clearTimeout(timer);
          const [text, tone] = runSays(t, run);
          box.setAttribute('role', tone === 'bad' ? 'alert' : 'status');
          box.replaceChildren(el('div', 'padding-right:24px', text), button(t.updClose, '×'));
          // Only after a failure DSH has undone: quitting DSH while it may still be installing would leave ModelGo uninstalled.
          if (run.phase === 'restored' && run.command) box.append(el('div', muted, t.updCommand), el('code', 'display:block;margin-top:6px;padding:8px;border-radius:8px;background:var(--dsw-alias-interactive-bg-hover,rgba(38,49,72,.06));font:12px ui-monospace,SFMono-Regular,Menlo,monospace;user-select:all', run.command));
          show();
          if (tone !== 'bad' && run.phase !== 'waiting') setTimeout(hide, 15_000);
        },
      };
    };
    /** `work(signal)`, or an error once `ms` have passed (by the clock too: timers stand still while a computer sleeps); what it answers after that is dropped. */
    const within = (ms, work) => new Promise((resolve, reject) => {
      const stop = typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : undefined;
      const until = Date.now() + ms;
      const late = () => { reject(Object.assign(new Error('no answer'), { code: 'TIMEOUT' })); stop?.abort(); };
      const timer = setTimeout(late, ms);
      work(stop?.signal).then((value) => { if (Date.now() > until) late(); else resolve(value); }, reject).finally(() => clearTimeout(timer));
    });
    /** This page's own id for one update: with it, the page can take the update back even when the plugin's go-ahead never reached it. */
    const updateId = () => Array.from({ length: 16 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
    let runs = 0;
    const runUpdate = async (t, to) => {
      if (upd.run?.phase === 'running' || !pageConnection) return;
      const float = openFloat(t, to, upd.value?.hmr !== false);
      // Once the person began another update, a late answer to this one only goes to the record.
      const mine = (runs += 1);
      let shown;
      const put = (run) => { upd.run = shown = run; updChanged(); };
      const ended = (run) => { if (mine === runs) { put(run); float.end(run); } };
      const from = upd.value?.installed;
      const id = updateId();
      const call = caller(pageConnection);
      put({ phase: 'running', id, to, from, steps: [] });
      // The plugin asks the host again: a button drawn earlier may offer a version no longer on offer.
      // Its answer is the go-ahead, written down before it is given; DSH is asked right after it, or never.
      let begun;
      try {
        begun = await within(BEGIN_WAIT_MS, (signal) => call('updateBegin', { to, id }, signal));
      } catch (error) {
        const code = error?.code ?? '';
        ended({ phase: /BUSY/.test(code) ? 'busy' : /STALE/.test(code) ? 'stale' : /UNSAVED/.test(code) ? 'unsaved' : /UNCHECKED|TIMEOUT|CANCELLED/.test(code) ? 'unchecked' : /RESTART/.test(code) ? 'restartFirst' : 'failed', to, from });
        // Not refused by the plugin: it may have given a go-ahead this page did not hear. DSH was not asked, and only this page knows.
        if (!/^(BUSY|STALE|UNSAVED|UNCHECKED|RESTART|CANCELLED|DISPOSED|BAD_REQUEST)$/.test(code)) await call('updateCancel', { id }).catch(() => {});
        void loadUpdates();
        return;
      }
      to = typeof begun?.to === 'string' ? begun.to : to;
      const registry = typeof begun?.registry === 'string' ? begun.registry : undefined;
      const command = typeof begun?.command === 'string' ? begun.command : undefined;
      put({ ...shown, to });
      const requestId = `modelgo-update-${Date.now().toString(36)}`;
      let off;
      const unlisten = () => { const stop = off; off = undefined; try { if (typeof stop === 'function') stop(); } catch { /* already gone */ } };
      try {
        off = remoteEvents?.('plugin-manager/update-state', (progress) => {
          if (progress?.requestId !== requestId || mine !== runs || shown.phase !== 'running' || !UPDATE_STEPS.includes(progress.step) || shown.steps.includes(progress.step)) return;
          put({ ...shown, steps: [...shown.steps, progress.step] });
          float.step(progress.step);
        });
      } catch { /* progress is a nicety */ }
      // Not an end: DSH may still be installing. Its answer, should it come, replaces this.
      const patience = setTimeout(() => { unlisten(); ended({ phase: 'waiting', id, to, from, float }); void loadUpdates(); }, FLOAT_WAIT_MS);
      let answer;
      try {
        answer = await pluginManagerRemote.updateBundle(PACKAGE, to, { requestId, ...(registry ? { registry } : {}) });
      } catch (error) {
        answer = { ok: false, error };
      } finally {
        clearTimeout(patience);
        unlisten();
      }
      if (!answer?.ok) { ended({ phase: 'lost', id, to, from, float }); void loadUpdates(); return; }
      const kind = answer.value?.result?.packageResult?.kind;
      ended({ phase: outcomeOf(answer.value), to, from, kind, command });
      // Every answer goes back with the update's id, to this copy or to the one DSH loaded meanwhile;
      // when no copy can take it now, it waits in this browser for the next time the page opens.
      const result = answer.value?.result;
      const code = result?.error?.code;
      const restore = answer.value?.restore;
      void sendAnswer({
        id, to, application: result?.application ?? 'failed',
        ...(typeof answer.value?.step === 'string' ? { step: answer.value.step } : {}),
        ...(typeof result?.changed === 'boolean' ? { changed: result.changed } : {}),
        ...(typeof code === 'string' ? { code } : {}), ...(typeof kind === 'string' ? { kind } : {}),
        ...(typeof restore?.application === 'string' ? { restore: restore.application } : restore !== undefined && restore !== null ? { restore: '' } : {}),
      });
    };

    /** The line under the top block: a new version, an update under way, or how the last one went. */
    function UpdateNotice({ t, allowed }) {
      const { value, run } = useUpdates();
      const [confirming, setConfirming] = useState(false);
      const close = (onClose) => h('button', { type: 'button', className: 'mgo-update-close', 'aria-label': t.updClose, title: t.updClose, onClick: onClose }, '×');
      const line = (text, { tone = '', role = 'status', actions = [] } = {}) => h('div', { className: `mgo-notice mgo-update ${tone}`.trim(), 'aria-label': t.updLabel },
        h('span', { className: 'mgo-grow', role }, text), ...actions);
      if (run) {
        if (run.phase === 'running') {
          const step = run.steps.at(-1);
          return line(`${t.updRunning(run.to)}${step ? `${t.colon}${t.updStep[step]}` : ''}…`);
        }
        // Closing the line of an update that ended also closes the same news kept in the record, so one × is enough.
        const recorded = ['applied', 'overridden', 'restored', 'reinstalled', 'broken', 'failed', 'stopped', 'unknown'].includes(run.phase);
        const done = () => {
          upd.run = undefined;
          if (recorded) upd.value = upd.value && { ...upd.value, done: undefined, lastFailure: undefined };
          updChanged();
          const dismissed = recorded && pageConnection ? caller(pageConnection)('updateDismiss').catch(() => {}) : Promise.resolve();
          void dismissed.finally(() => loadUpdates());
        };
        const say = runSays(t, run);
        return line(say[0], { tone: say[1], role: say[1] === 'bad' ? 'alert' : 'status', actions: [close(done)] });
      }
      if (!value || value.mode === 'none') return null;
      const gap = t === ZH ? '' : ' ';
      // Installed for the next start comes first: nothing else happens until DSH restarts.
      if (value.restart) return line(t.updRestart(value.restart), { tone: 'ok' });
      if (value.pending) {
        const to = typeof value.pending === 'object' ? value.pending.to : value.pending;
        return line(value.pending?.auto === false ? `${t.updRunning(to)}…${gap}${t.updAwaitNote}` : t.updRunningAuto(to, value.hmr !== false));
      }
      // Handed to DSH before this page was loaded, and not answered: no "Update" that could only be refused.
      if (value.awaiting) return line((value.awaiting.to === value.installed ? t.updAwaitRuns : t.updWaiting)(value.awaiting.to));
      const failure = value.lastFailure;
      const why = Object.hasOwn(t.updWhy, failure?.kind ?? '') ? `${gap}${t.updWhy[failure.kind]}` : '';
      const dismiss = () => {
        upd.value = { ...upd.value, done: undefined, lastFailure: undefined };
        updChanged();
        if (pageConnection) void caller(pageConnection)('updateDismiss').catch(() => {});
      };
      // An update that stopped ModelGo half-way, or could not put it back, needs looking at first.
      if (failure && (failure.outcome === 'stopped' || failure.outcome === 'broken')) {
        const text = failure.outcome === 'stopped' ? t.updWasStopped(failure.version, failure.auto) : t.updWasBroken(failure.version, failure.auto);
        return line(text, { tone: 'bad', role: 'alert', actions: [close(dismiss)] });
      }
      // How the last update failed comes before anything else; only what is known, and the version running now.
      const failed = !failure ? undefined : `${failure.outcome === 'unknown' ? t.updWasUnknown(failure.version, failure.auto, value.installed)
        : failure.outcome === 'interrupted' ? t.updWasInterrupted(failure.version, failure.auto, value.installed)
        : failure.outcome === 'reinstalled' ? t.updWasReinstalled(failure.version, failure.auto, value.installed)
        : t.updWasFailed(failure.version, failure.auto, value.installed)}${why}`;
      if (!value.latest) {
        if (failed) return line(failed, { tone: 'bad', actions: [close(dismiss)] });
        // A newer version on offer says more than that the last update went well.
        if (value.done) return line(value.done.auto ? t.updDoneAuto(value.done.to) : t.updDone(value.done.to), { tone: 'ok', actions: [close(dismiss)] });
        return null;
      }
      const before = failed ? `${failed}${gap}` : '';
      if (value.unanswered) return line(`${before}${t.updUnanswered}`, { tone: failed ? 'bad' : '', actions: failed ? [close(dismiss)] : [] });
      if (!canUpdateHere(value, allowed)) return line(`${before}${value.mode === 'registry' ? t.updOldHost(value.latest) : t.updElsewhere(value.latest)}`);
      if (confirming) {
        return line(t.updConfirm(value.installed, value.latest, value.hmr !== false), {
          actions: [
            h('button', { key: 'go', type: 'button', className: 'mgo-btn primary', onClick: () => { setConfirming(false); void runUpdate(t, value.latest); } }, t.updConfirmGo),
            h('button', { key: 'cancel', type: 'button', className: 'mgo-btn', onClick: () => setConfirming(false) }, t.updCancel),
          ],
        });
      }
      return line(`${before}${t.updAvailable(value.latest)}${!failed && value.failed === value.latest ? ` ${t.updRetry}` : ''}`, {
        actions: [h('button', { key: 'update', type: 'button', className: 'mgo-btn primary', 'aria-label': t.updNowLabel(value.latest), onClick: () => setConfirming(true) }, t.updNow)],
      });
    }

    /** Under the self-check: the version, "Check now", and the "Update automatically" switch. */
    function UpdateSettings({ t, call, allowed }) {
      const { value } = useUpdates();
      const [checking, setChecking] = useState(false);
      const [message, setMessage] = useState(undefined);
      if (!value || value.mode === 'none') return null;
      const status = [t.updVersion(value.installed), value.restart ? t.updRestartShort(value.restart) : value.latest ? t.updLatest(value.latest) : value.soon ? t.updSoon(value.soon) : value.checkedAt ? t.updUpToDate : null].filter(Boolean).join(t === ZH ? '，' : ' · ');
      const check = () => {
        if (checking) return;
        setChecking(true);
        void loadUpdates('updateCheck').finally(() => setChecking(false));
      };
      const automatic = value.mode === 'host';
      return h('section', { key: 'updates', className: 'mgo-updates', 'aria-labelledby': 'mgo-update-title' },
        h('div', { className: 'mgo-row' },
          h('div', { className: 'mgo-grow' },
            h('h3', { id: 'mgo-update-title', className: 'mgo-title' }, t.updTitle),
            h('p', { className: 'mgo-note', role: 'status' }, status),
            value.checkedAt ? h('p', { className: 'mgo-note' }, t.updChecked(when(t, value.checkedAt))) : null,
            value.checkError ? h('p', { className: 'mgo-note' }, t.updCheckFailed) : null),
          h('button', { type: 'button', className: 'mgo-btn', 'aria-disabled': checking, onClick: check }, checking ? t.updChecking : t.updCheckNow)),
        automatic ? h('div', { className: 'mgo-row mgo-update-setting' },
          h('div', { className: 'mgo-grow' },
            h('div', { className: 'mgo-setting-label' },
              h('h3', { id: 'mgo-update-setting', className: 'mgo-title' }, t.updSetting),
              h(InfoTip, { label: t.updRulesLabel, id: 'mgo-update-rules' },
                t.updRules.map((rule) => h('span', { key: rule }, rule)))),
            h('p', { id: 'mgo-update-hint', className: 'mgo-note' }, t.updSettingHint),
            allowed === false ? h('p', { className: 'mgo-note' }, t.updNeedRight) : null,
            value.autoBroken ? h('p', { className: 'mgo-note' }, t.updAutoBroken) : null),
          h('input', {
            type: 'checkbox', role: 'switch', className: 'mgo-switch', 'aria-label': t.updSetting, 'aria-describedby': 'mgo-update-hint', checked: value.auto === true && !value.autoBroken, disabled: value.writable === false || !call || allowed === false || value.autoBroken === true,
            onChange: (event) => {
              const enabled = event.target.checked;
              setMessage(undefined);
              upd.value = { ...value, auto: enabled };
              updChanged();
              call('saveAutoUpdate', { enabled }).then(() => loadUpdates(), (error) => { setMessage(t.saveFailed(describe(t, error))); void loadUpdates(); });
            },
          })) : h('p', { className: 'mgo-note' }, t.updNoAuto),
        message ? h('p', { className: 'mgo-notice bad', role: 'alert' }, message) : null);
    }

    return {
      inject: ['slots', 'remote', 'remote.credentials', 'remote.llm'],
      apply(ctx) {
        ensureStyles();
        trackGlass();
        ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
          name: 'settings.models.provider-card',
          key: NS,
          // The plugin's own calls, where the Host has them: for how many models a key can use at all.
          inject: () => ({ modelgo: { remote: ctx.remote, connection: () => pageConnection } }),
        }, ModelGoCard));
        // Optional: the host's public Session calls, for the peak hint's one-click switch.
        // Read only through an inject; a host without them gets a hint that only informs.
        let sessionCalls;
        ctx.inject(['remote.session'], (scope) => {
          const remote = scope.remote?.session;
          if (typeof remote?.prompt === 'function') {
            promptCall = (request) => remote.prompt(request);
            scope.effect(() => () => { promptCall = undefined; });
          }
          if (typeof remote?.selectModel !== 'function') return;
          sessionCalls = (request) => remote.selectModel(request);
          selectModelCall = sessionCalls;
          scope.effect(() => () => { sessionCalls = undefined; selectModelCall = undefined; });
        });
        // Which key and settings are in use can change in another window: DSH's own events about it, where it forwards them.
        if (typeof ctx.remote?.$on === 'function') { hostEvents = (name, listener) => ctx.remote.$on(name, listener); ctx.effect(() => () => { hostEvents = undefined; }); }
        // Optional: the host's plugin manager, for "Update" on the plugin page. Without it the page only says where to update.
        ctx.inject(['remote.pluginManager'], (scope) => {
          const manager = scope.remote?.pluginManager;
          if (typeof manager?.updateBundle !== 'function') return;
          pluginManagerRemote = manager;
          if (typeof scope.remote.$on === 'function') remoteEvents = (name, listener) => scope.remote.$on(name, listener);
          scope.effect(() => () => { pluginManagerRemote = undefined; remoteEvents = undefined; });
        });
        // Optional host navigation: "New session" on the empty usage page and the
        // model rows, and the session tab's "Settings". A host without either simply gets no button.
        ctx.inject(['remote.desktopFiles'], (scope) => {
          const files = scope.remote?.desktopFiles;
          if (typeof files?.open !== 'function') return;
          hostNav.files = files;
          scope.effect(() => () => { hostNav.files = undefined; });
        });
        ctx.inject(['uiWorkspace'], (scope) => {
          const workspace = scope.uiWorkspace;
          if (typeof workspace?.startSession !== 'function') return;
          hostNav.workspace = workspace;
          startSessionCall = () => workspace.startSession();
          scope.effect(() => () => { hostNav.workspace = undefined; startSessionCall = undefined; });
        });
        ctx.inject(['layout'], (scope) => {
          if (typeof scope.layout?.selectPanel !== 'function') return;
          hostNav.layout = scope.layout;
          scope.effect(() => () => { hostNav.layout = undefined; hostNav.pendingModel = undefined; });
        });
        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: `${PACKAGE}/start-model`,
        }, StartModel));
        // Not required: without it the page still has the key field.
        let connection;
        ctx.inject(['connection'], (scope) => {
          if (typeof scope.connection?.rpc?.call !== 'function') return;
          connection = scope.connection;
          pageConnection = connection;
          scope.effect(() => () => { connection = undefined; pageConnection = undefined; });
          // "ModelGo" in the sidebar: the plugin's whole page, key first. A host
          // without the sidebar's panel list or the keyed main column never
          // declares them, and the entry simply does not appear.
          const entry = [
            scope.slots.inject('main', () => scope.slots.register({
              name: 'main',
              key: USAGE_PANEL,
              inject: () => ({ modelgo: { remote: ctx.remote, connection: () => connection } }),
            }, UsagePage)),
            scope.slots.inject('sidebar.panellist', () => scope.slots.register({
              name: 'sidebar.panellist',
              id: USAGE_PANEL,
              order: 30,
              label: () => strings().usageEntry,
            }, UsageIcon)),
            // The count of newly launched models beside the entry, on hosts whose panel rows take trailing content.
            scope.slots.inject('sidebar.panellist.trailing', () => scope.slots.register({
              name: 'sidebar.panellist.trailing',
              id: USAGE_PANEL,
            }, FreshMark)),
          ].filter((off) => typeof off === 'function');
          // "ModelGo" among the session's views (next to Chat), while cost
          // estimates are on: it shows only this session's costs. A host
          // without that list never declares it, and there is no tab.
          let sessionTab;
          const syncSessionTab = () => {
            const on = prices.value?.enabled === true;
            if (on && !sessionTab) {
              sessionTab = scope.slots.inject('conversation.view', () => scope.slots.register({
                name: 'conversation.view',
                id: SESSION_VIEW,
                order: 40,
                label: () => strings().sessionTab,
                inject: () => ({ modelgo: { call: connection && caller(connection), openPage: hostNav.openPage } }),
              }, SessionUsageView)) ?? null;
            } else if (!on && sessionTab) {
              sessionTab();
              sessionTab = undefined;
            }
          };
          // The peak-hour hint above the message box, on hosts that have that row.
          const off = scope.slots.inject('conversation.input.dock', () => scope.slots.register({
            name: 'conversation.input.dock',
            id: `${PACKAGE}/peak-hint`,
            inject: () => ({ modelgo: {
              call: connection && caller(connection),
              // One-click switching uses the host's public Session call; without it the hint only informs.
              selectModel: sessionCalls,
            } }),
          }, PeakHint));
          if (typeof off === 'function') scope.effect(() => off);
          prices.listeners.add(syncSessionTab);
          loadPrices();
          // Read at start, so the sidebar can show the count before the page is opened.
          loadFresh();
          syncSessionTab();
          scope.effect(() => () => {
            prices.listeners.delete(syncSessionTab);
            for (const off of entry) off();
            if (typeof sessionTab === 'function') sessionTab();
            sessionTab = undefined;
          });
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
        // Optional: session titles on the usage page. Without it rows show a short id.
        ctx.inject(['sessions'], (scope) => {
          if (typeof scope.sessions?.list?.getSnapshot !== 'function') return;
          sessionsSource = scope.sessions;
          scope.effect(() => () => { sessionsSource = undefined; });
        });
        ctx.inject(['uiConversation'], (scope) => {
          if (typeof scope.uiConversation?.events?.register !== 'function') return;
          scope.uiConversation.events.register(turnImages);
          scope.uiConversation.events.register(turnCost);
          scope.uiConversation.events.register(turnBlocked);
          // The session tab's turns, folded by the host without the Chat view (DSH 0.2.1 and later).
          const conversation = scope.uiConversation;
          if (typeof conversation.views?.register === 'function' && typeof conversation.binding === 'function') {
            conversation.views.register(turnRowsView);
            conversation.events.register(turnRows);
            conversation.views.register(inboxView);
            conversation.events.register(inbox);
            turnSource = (sessionId, name) => {
              const target = conversation.binding(sessionId)?.target?.(name);
              return typeof target?.getSnapshot === 'function' && typeof target.subscribe === 'function' ? target : undefined;
            };
            scope.effect(() => () => { turnSource = undefined; });
          }
          scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
            name: 'conversation.chat.turnTail',
            id: PACKAGE,
          }, TurnImages));
        });
      },
    };
  },
});
