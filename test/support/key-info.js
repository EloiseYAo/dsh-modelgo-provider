/** Made-up `GET /v1/key` answers in the gateway's shape. */
const row = (over = {}) => ({ amount: '50', currency: 'USD', period: 'day', period_length: 1, spent: '12.34', remaining: '37.66', window_start: '2026-12-21T00:00:00Z', resets_at: '2026-12-22T00:00:00Z', timezone: 'UTC', ...over });
export const personal = (over = {}) => ({ data: {
  key: { id: 'ak_demo1', name: 'Demo IDE key', prefix: 'mgk_ab12cd34', scope: 'personal', status: 'active' },
  limit: row(),
  budgets: [{ layer: 'global_default', scope: 'guardrail_total', ...row({ amount: '500', spent: '120', remaining: '380', period: 'month', resets_at: '2027-01-01T00:00:00Z' }) }],
  can_spend: '30', shared_budget_exhausted: false, currency: 'USD',
  balance: { available: '88.1', currency: 'USD', balance_status: 'ok' }, as_of: '2026-12-21T08:00:00Z', ...over,
} });
export const member = (over = {}) => personal({ key: { id: 'ak_demo2', name: 'Demo team key', prefix: 'mgk_9f8e7d6c', scope: 'member', status: 'active' }, budgets: [], can_spend: '35', balance: null, ...over });
