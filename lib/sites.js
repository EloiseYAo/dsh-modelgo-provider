/**
 * The ModelGo site this plugin serves.
 *
 * The route id is fixed, never derived: a provider route is recorded in every
 * session that used it, so renaming it orphans that history. The list form is
 * kept so the rest of the plugin stays keyed by site.
 */
import { siteRoot } from './util.js';

export const SITES = Object.freeze([
  Object.freeze({
    id: 'modelgo',
    displayName: 'ModelGo',
    baseURL: 'https://api.modelgo.ai',
    apiKeyEnv: 'MODELGO_API_KEY',
    // The console: its overview, where API keys are made, and the bill.
    console: 'https://console.modelgo.ai',
    consolePages: Object.freeze({ console: '/dashboard', keys: '/api-keys', billing: '/billing' }),
  }),
]);

/** Languages the console has; anything else reads English. */
const CONSOLE_LANGS = ['zh', 'en'];

/** The console that belongs to each gateway: a balance is topped up where it is kept. Any other address has none that is known. */
const TOPUP_CONSOLE = Object.freeze({ 'https://api.modelgo.ai': 'https://console.modelgo.ai', 'https://api.modelgo.com': 'https://console.modelgo.com' });
const topupConsole = (site) => { try { const { origin } = new URL(site?.baseURL); return Object.hasOwn(TOPUP_CONSOLE, origin) ? TOPUP_CONSOLE[origin] : undefined; } catch { return undefined; } };

/**
 * Where each link in the plugin goes: the console page, and the tag that says
 * which link it was (`utm_content`). The campaign tags are the plugin's
 * listing's, the same on every link.
 */
const PLACES = Object.freeze({
  console: { page: 'console', content: 'plugin_console' },
  heroKey: { page: 'keys', content: 'plugin_get_key' },
  setupKey: { page: 'keys', content: 'plugin_setup_key' },
  settingsKey: { page: 'keys', content: 'plugin_settings_key' },
  // Beside what calls made elsewhere would cost here, on the Insight tab.
  insight: { page: 'keys', content: 'plugin_insight' },
  billing: { page: 'billing', content: 'plugin_billing' },
  // Topping up is done on the bill's page: from the balance on the plugin page, and from a call the balance stopped.
  topup: { page: 'billing', content: 'plugin_topup', origin: topupConsole },
  topupFailed: { page: 'billing', content: 'plugin_topup_failed', origin: topupConsole },
});
const CAMPAIGN = Object.freeze({ utm_source: 'dsh-market', utm_medium: 'sponsorship', campaign_id: 'dsh-market', ad_group_id: 'market_first_plugin' });

/**
 * A link into the site's console for one place in the plugin.
 * @param site - a resolved site (`console`, `consolePages`).
 * @param place - one of {@link PLACES}.
 * @param lang - the page's language.
 * @returns the address, or undefined for a place or page the site does not have, and for topping up at a gateway whose console is not known.
 */
export function consoleLink(site, place, lang) {
  const where = PLACES[place];
  const path = where && site?.consolePages?.[where.page];
  const origin = where?.origin ? where.origin(site) : site?.console;
  if (!path || !origin) return undefined;
  const url = new URL(path, origin);
  url.searchParams.set('lang', CONSOLE_LANGS.includes(lang) ? lang : 'en');
  url.searchParams.set('utm_source', CAMPAIGN.utm_source);
  url.searchParams.set('utm_medium', CAMPAIGN.utm_medium);
  url.searchParams.set('utm_content', where.content);
  url.searchParams.set('campaign_id', CAMPAIGN.campaign_id);
  url.searchParams.set('ad_group_id', CAMPAIGN.ad_group_id);
  return url.href;
}

/** Every place's link, in each language the console has, for the page. */
export function consoleLinks(site) {
  return Object.fromEntries(CONSOLE_LANGS.map((lang) => [lang, Object.fromEntries(Object.keys(PLACES).map((place) => [place, consoleLink(site, place, lang)]))]));
}

export const SITE_IDS = Object.freeze(SITES.map((site) => site.id));

/**
 * Merge the shipped site facts with the stored configuration.
 * @param raw - the plugin's resolved config section.
 * @returns every site, shipped order, with `enabled` resolved (default true).
 */
export function resolveSites(raw) {
  const stored = raw?.sites ?? {};
  return SITES.map((site) => {
    const conf = stored[site.id] ?? {};
    return {
      id: site.id,
      console: site.console,
      consolePages: site.consolePages,
      enabled: conf.enabled !== false,
      displayName: conf.displayName || site.displayName,
      baseURL: siteRoot(conf.baseURL || site.baseURL),
      apiKeyEnv: conf.apiKeyEnv || site.apiKeyEnv,
      headers: { ...(conf.headers ?? {}) },
      // Explicit list replaces discovery, as on the built-in providers; empty serves what the site lists.
      models: Array.isArray(conf.models) ? conf.models.filter((m) => m && typeof m.id === 'string' && m.id) : [],
    };
  });
}
