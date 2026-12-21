/**
 * The `X-ModelGo-Client` header: tells ModelGo that a request came from this
 * plugin, and which release of it.
 *
 *   X-ModelGo-Client: dsh-modelgo-provider/0.7.0 (dsh/0.3.0-rc.4; desktop)
 *
 * The value is built from public product facts only: the plugin's version, the
 * DSH release and the shipped entry (profile) DSH names itself with in its
 * `User-Agent`. A part that cannot be read is left out rather than guessed, and
 * a profile the user named themselves is never sent (its name may say anything
 * about them). No key, account, session, path or machine detail goes in.
 *
 * Sent only to a ModelGo gateway: a `baseURL` pointed anywhere else, a result
 * link the image tool downloads, and the public price catalog never get it.
 */

export const CLIENT_HEADER = 'x-modelgo-client';
export const CLIENT_PRODUCT = 'dsh-modelgo-provider';

/** Hosts this header is sent to. */
const MODELGO_HOSTS = [/(^|\.)modelgo\.ai$/i];

/**
 * DSH's shipped entries, as its launcher names them in `dsh-profile/<name>`.
 * Any other profile name was chosen by the user and stays on the machine.
 */
export const KNOWN_ENTRIES = Object.freeze(['desktop', 'web', 'headless', 'tui', 'acp', 'sdk', 'sdk-preset', 'sdk-minimal', 'cua-mcp']);

// RFC 9110 `token` characters, the only ones a product version may use here.
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

/** Whether a gateway address belongs to ModelGo. */
export function isModelGoGateway(baseURL) {
  let url;
  try { url = new URL(String(baseURL ?? '')); } catch { return false; }
  return url.protocol === 'https:' && MODELGO_HOSTS.some((pattern) => pattern.test(url.hostname));
}

/**
 * Read the DSH release and shipped entry from DSH's own `User-Agent`
 * (`deepseek-harness/<version> (+<url>) dsh-profile/<name>`).
 * @returns `{ dsh, entry }`, each undefined when absent or not recognized.
 */
export function readHost(userAgent) {
  const text = String(userAgent ?? '');
  const version = /^deepseek-harness\/(\S+)/.exec(text)?.[1];
  const profile = /(?:^|\s)dsh-profile\/(\S+)$/.exec(text)?.[1];
  return {
    dsh: version && TOKEN.test(version) ? version : undefined,
    entry: profile && KNOWN_ENTRIES.includes(profile) ? profile : undefined,
  };
}

/**
 * The header value.
 * @param plugin - this plugin's version (package.json).
 * @param userAgent - DSH's `User-Agent`, from `attributionHeaders()`.
 */
export function clientValue(plugin, userAgent) {
  const { dsh, entry } = readHost(userAgent);
  const details = [dsh && `dsh/${dsh}`, entry].filter(Boolean);
  const product = TOKEN.test(String(plugin ?? '')) ? `${CLIENT_PRODUCT}/${plugin}` : CLIENT_PRODUCT;
  return details.length ? `${product} (${details.join('; ')})` : product;
}

/**
 * The headers to add to one request to a site: the client header when the site
 * is a ModelGo gateway, nothing otherwise.
 */
export function clientHeaders(site, plugin, userAgent) {
  return isModelGoGateway(site?.baseURL) ? { [CLIENT_HEADER]: clientValue(plugin, userAgent) } : {};
}
