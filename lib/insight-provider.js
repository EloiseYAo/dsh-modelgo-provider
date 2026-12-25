/**
 * Whose calls a provider's are, for the Insight page: ModelGo's own (nothing to
 * compare), a model running on this computer or the local network (there is no
 * price to compare with), or another provider's.
 *
 * A session log holds the provider's name and no address. The address is asked
 * of DSH's configuration as it is now ({@link providerAddresses}), so a
 * provider that has been renamed or removed since is told by its name alone;
 * the page says so where it explains the estimate.
 */

/** Programs that serve models on the user's own machine, by the name providers are given for them (letters and digits only). */
const LOCAL_NAMES = new Set(['ollama', 'lmstudio', 'llamacpp', 'llamaserver', 'llamafile', 'localai', 'gpt4all', 'koboldcpp', 'mlx', 'mlxlm']);
const MODELGO_HOST = /(^|\.)modelgo\.(ai|com)$/;

const urlOf = (address) => { try { return typeof address === 'string' && address ? new URL(address) : undefined; } catch { return undefined; } };

/** Whether an address is this computer's or a private network's. */
export function isLocalAddress(address) {
  const host = urlOf(address)?.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  // `URL` has written every spelling of an IPv4 address as four plain numbers.
  const v4 = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b < 32) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128);
  }
  if (host.includes(':')) {
    const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(host);
    if (mapped) { const [hi, lo] = [parseInt(mapped[1], 16), parseInt(mapped[2], 16)]; return isLocalAddress(`http://${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`); }
    return host === '::1' || host === '::' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  }
  // A name without a dot is only known on the network it is used in.
  return !host.includes('.') || /\.(localhost|local|lan|internal|intranet|home\.arpa)$/.test(host);
}

/**
 * `(provider) => 'own' | 'local' | undefined`.
 * @param options.own - ModelGo's own routes, by name.
 * @param options.gateways - addresses of the gateways this plugin uses.
 * @param options.addresses - `{ provider: address }` as configured now.
 */
export function providerKinds({ own = ['modelgo'], gateways = [], addresses = {} } = {}) {
  const hosts = new Set(gateways.map((address) => urlOf(address)?.host).filter(Boolean));
  const memo = new Map();
  const tell = (provider) => {
    if (own.includes(provider)) return 'own';
    const address = Object.hasOwn(addresses, provider) ? addresses[provider] : undefined;
    const url = urlOf(address);
    if (url && (hosts.has(url.host) || MODELGO_HOST.test(url.hostname.toLowerCase()))) return 'own';
    return isLocalAddress(address) || LOCAL_NAMES.has(String(provider).toLowerCase().replace(/[^a-z0-9]/g, '')) ? 'local' : undefined;
  };
  return (provider) => { if (!memo.has(provider)) memo.set(provider, tell(provider)); return memo.get(provider); };
}

/**
 * The address each provider is configured with now: DSH's directory of
 * providers says where in the settings each one is, and the settings hold its
 * `baseURL`. Secrets are asked to be left out, and only the addresses are kept.
 * A provider without a configured address (it uses its vendor's) is not in the answer.
 */
export function providerAddresses(llm, settings) {
  const out = {};
  let rows;
  try { rows = new Map(settings.describe({ redactSecrets: true }).map((row) => [row.ns, row.value])); } catch { return out; }
  let entries = [];
  try { entries = llm.listConfigurableProviders(); } catch { /* a host without the directory */ }
  for (const { provider, settingsNs, settingsPath } of Array.isArray(entries) ? entries : []) {
    let at = rows.get(settingsNs);
    for (const key of settingsPath ?? []) at = at !== null && typeof at === 'object' && Object.hasOwn(at, key) ? at[key] : undefined;
    if (typeof at?.baseURL === 'string' && at.baseURL) out[provider] = at.baseURL;
  }
  return out;
}
