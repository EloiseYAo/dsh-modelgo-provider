/**
 * The peak-hour hint: whether the model a conversation uses is in a peak
 * window now, how many times its base price that is, when the window ends,
 * and which of the user's other models cost less at this moment.
 *
 * Prices and windows are those of lib/pricing.js (the 0.6.1 reading: base ×
 * rate, Monday to Friday when a rule names no days, on the rule's own clock).
 * Only price facts are stated; nothing ranks models any other way.
 */
import { inPeak, wallMinutes } from './pricing.js';

/** At most this many cheaper models are offered. */
export const PEAK_ALTERNATIVES = 2;
const MINUTE = 60_000;

/** The peak window `price` is in at `now`, with its multiplier and end, or undefined. */
export function peakNow(price, now) {
  const window = (price?.peaks ?? []).find((w) => inPeak(now, w));
  if (!window) return undefined;
  const rate = window.rate ?? (price.input > 0 ? window.input / price.input : price.output > 0 ? window.output / price.output : undefined);
  const at = wallMinutes(now, window.timeZone);
  const left = ((window.end - at + 1440) % 1440) || 1440;
  return {
    window,
    rate,
    endsAt: Math.floor(now / MINUTE) * MINUTE + left * MINUTE,
    end: `${String(Math.floor(window.end / 60)).padStart(2, '0')}:${String(window.end % 60).padStart(2, '0')}`,
  };
}

/**
 * What a model charges per million tokens at `now`, for a prompt in its first
 * context band: input and output, peak multiplier applied when it is in one.
 */
export function unitNow(price, now) {
  const first = price.tiers?.[0]?.min === 0 ? price.tiers[0] : price;
  const peak = peakNow(price, now);
  const window = peak?.window;
  if (!window) return { input: first.input, output: first.output };
  if (window.rate !== undefined) return { input: first.input * window.rate, output: first.output * window.rate };
  return { input: window.input, output: window.output };
}

const off = (now, was) => (was > 0 ? 1 - now / was : 0);

/**
 * The hint for one model.
 * @param options.prices - model id → price, from the site's table.
 * @param options.model - the conversation's model.
 * @param options.candidates - the user's enabled models: `{ id, name }`, in picker order.
 * @param options.now - epoch ms.
 * @returns `{ peak: false }`, or the window (`rate`, `endsAt`, `end` on the rule's
 *   clock, `timeZone`, labels), the model's current unit prices, and up to
 *   {@link PEAK_ALTERNATIVES} enabled models that cost less now on both input and
 *   output, most saved first, each with how much less. One whose output price is 0 is never offered.
 */
export function peakHint({ prices = {}, model, candidates = [], now = Date.now() }) {
  const price = prices[model];
  const peak = price && peakNow(price, now);
  if (!peak) return { peak: false };
  const current = unitNow(price, now);
  const cheaper = [];
  for (const { id, name } of candidates) {
    const other = prices[id];
    if (id === model || !other || other.currency !== price.currency) continue;
    const unit = unitNow(other, now);
    // A chat model charges for what it writes: an output price of 0 is another kind of model or an unfinished price, not a bargain.
    if (!(unit.output > 0)) continue;
    const less = unit.input <= current.input && unit.output <= current.output && (unit.input < current.input || unit.output < current.output);
    if (!less) continue;
    cheaper.push({ id, name: name || id, input: unit.input, output: unit.output, inputOff: off(unit.input, current.input), outputOff: off(unit.output, current.output), peak: Boolean(peakNow(other, now)) });
  }
  cheaper.sort((a, b) => (b.inputOff + b.outputOff) - (a.inputOff + a.outputOff) || a.id.localeCompare(b.id));
  return {
    peak: true,
    model,
    currency: price.currency,
    rate: peak.rate,
    endsAt: peak.endsAt,
    end: peak.end,
    timeZone: peak.window.timeZone,
    label: peak.window.label,
    labelEn: peak.window.labelEn,
    current,
    cheaper: cheaper.slice(0, PEAK_ALTERNATIVES),
  };
}
