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
  billing: { page: 'billing', content: 'plugin_billing' },
  // Topping up is done on the bill's page: from the balance on the plugin page, and from a call the balance stopped.
  topup: { page: 'billing', content: 'plugin_topup' },
  topupFailed: { page: 'billing', content: 'plugin_topup_failed' },
});
const CAMPAIGN = Object.freeze({ utm_source: 'dsh-market', utm_medium: 'sponsorship', campaign_id: 'dsh-market', ad_group_id: 'market_first_plugin' });

/**
 * A link into the site's console for one place in the plugin.
 * @param site - a resolved site (`console`, `consolePages`).
 * @param place - one of {@link PLACES}.
 * @param lang - the page's language.
 * @returns the address, or undefined for a place or page the site does not have.
 */
export function consoleLink(site, place, lang) {
  const where = PLACES[place];
  const path = where && site?.consolePages?.[where.page];
  if (!path || !site.console) return undefined;
  const url = new URL(path, site.console);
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
