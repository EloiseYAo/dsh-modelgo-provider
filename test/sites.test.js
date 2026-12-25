import test from 'node:test';
import assert from 'node:assert/strict';
import { consoleLink, consoleLinks, resolveSites } from '../lib/sites.js';

const TAGS = 'utm_source=dsh-market&utm_medium=sponsorship';
const CAMPAIGN = 'campaign_id=dsh-market&ad_group_id=market_first_plugin';

test('the console links go to the console itself: the overview, the API keys page and the bill', () => {
  const [site] = resolveSites({});
  assert.equal(consoleLink(site, 'console', 'zh'), `https://console.modelgo.ai/dashboard?lang=zh&${TAGS}&utm_content=plugin_console&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'heroKey', 'en'), `https://console.modelgo.ai/api-keys?lang=en&${TAGS}&utm_content=plugin_get_key&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'setupKey', 'zh'), `https://console.modelgo.ai/api-keys?lang=zh&${TAGS}&utm_content=plugin_setup_key&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'settingsKey', 'zh'), `https://console.modelgo.ai/api-keys?lang=zh&${TAGS}&utm_content=plugin_settings_key&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'insight', 'zh'), `https://console.modelgo.ai/api-keys?lang=zh&${TAGS}&utm_content=plugin_insight&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'billing', 'en'), `https://console.modelgo.ai/billing?lang=en&${TAGS}&utm_content=plugin_billing&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'topup', 'zh'), `https://console.modelgo.ai/billing?lang=zh&${TAGS}&utm_content=plugin_topup&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'topupFailed', 'en'), `https://console.modelgo.ai/billing?lang=en&${TAGS}&utm_content=plugin_topup_failed&${CAMPAIGN}`);
  assert.equal(consoleLink(site, 'console', 'fr'), consoleLink(site, 'console', 'en'), 'a language the console does not have reads English');
  assert.equal(consoleLink(site, 'nowhere', 'zh'), undefined, 'no address is made up for a place it does not know');
});

test('every placement, in both languages, for the page to draw', () => {
  const [site] = resolveSites({});
  const all = consoleLinks(site);
  assert.deepEqual(Object.keys(all), ['zh', 'en']);
  for (const lang of ['zh', 'en']) {
    assert.deepEqual(Object.keys(all[lang]), ['console', 'heroKey', 'setupKey', 'settingsKey', 'insight', 'billing', 'topup', 'topupFailed']);
    for (const url of Object.values(all[lang])) {
      const parsed = new URL(url);
      assert.equal(parsed.origin, 'https://console.modelgo.ai');
      assert.equal(parsed.searchParams.get('lang'), lang);
      assert.equal(parsed.searchParams.get('utm_source'), 'dsh-market');
      assert.equal(parsed.searchParams.get('utm_medium'), 'sponsorship');
    }
  }
  // Each place says where the click came from.
  assert.equal(new Set(Object.values(all.zh).map((url) => new URL(url).searchParams.get('utm_content'))).size, 8);
});

test('topping up goes to the console of the gateway in use; a gateway that is neither has no such link; the other links stay', () => {
  const at = (baseURL) => consoleLinks(resolveSites({ sites: { modelgo: { baseURL } } })[0]).zh;
  for (const [baseURL, origin] of [['https://api.modelgo.ai', 'https://console.modelgo.ai'], ['https://api.modelgo.com', 'https://console.modelgo.com'], ['https://api.modelgo.com/v1/', 'https://console.modelgo.com']]) {
    assert.equal(at(baseURL).topup, `${origin}/billing?lang=zh&${TAGS}&utm_content=plugin_topup&${CAMPAIGN}`);
    assert.equal(at(baseURL).topupFailed, `${origin}/billing?lang=zh&${TAGS}&utm_content=plugin_topup_failed&${CAMPAIGN}`);
  }
  for (const baseURL of ['https://gateway.example', 'https://api.modelgo.com.evil.example', 'http://api.modelgo.ai', 'https://api-test.modelgo.com', 'not an address']) {
    assert.deepEqual([at(baseURL).topup, at(baseURL).topupFailed], [undefined, undefined], baseURL);
    assert.equal(at(baseURL).billing, at('https://api.modelgo.ai').billing);
  }
});
