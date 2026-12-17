/**
 * Which of a site's chat models the model picker shows, and under what name.
 *
 * Presentation only. The stored choice is applied where the picker's list is
 * built and nowhere else, so a conversation already using a hidden model keeps
 * working. With nothing stored, every chat model is shown under its own id.
 *
 * Two modes, because "what happens to a model the site adds next week" needs an
 * answer: with `showNew` (the default) the stored list names what is hidden and
 * a new model appears by itself; without it the stored list names what is shown
 * and a new model waits until it is ticked.
 */

const ids = (value) => [...new Set((Array.isArray(value) ? value : []).filter((id) => typeof id === 'string' && id))];

const MAX_NAME = 80;

/** A complete, well-formed choice from whatever is stored or submitted. */
export function normalizePicker(raw) {
  const names = {};
  for (const [id, value] of Object.entries(raw?.names ?? {})) {
    const name = typeof value === 'string' ? value.trim().slice(0, MAX_NAME) : '';
    if (id && name && name !== id) names[id] = name;
  }
  return { showNew: raw?.showNew !== false, hidden: ids(raw?.hidden), shown: ids(raw?.shown), names };
}

/** Whether this choice changes nothing. */
export function isDefaultPicker(picker) {
  return picker.showNew && picker.hidden.length === 0 && Object.keys(picker.names).length === 0;
}

export function isShown(picker, id) {
  return picker.showNew ? !picker.hidden.includes(id) : picker.shown.includes(id);
}

/** The picker's rows: hidden models left out, custom names applied, site order kept. */
export function presentModels(picker, rows) {
  return rows.filter((row) => isShown(picker, row.id)).map((row) => ({ ...row, name: picker.names[row.id] ?? row.name }));
}

/**
 * The choice to store after editing the models listed now. What was stored for
 * a model the site does not list at the moment is kept, so a model that comes
 * back is still the way it was left.
 * @param previous - the stored choice.
 * @param edit - `showNew`, `shown` (ids ticked) and `names` for the listed models.
 * @param listed - ids of every model the page offered.
 */
export function editPicker(previous, edit, listed) {
  const here = new Set(listed);
  const ticked = new Set(ids(edit?.shown).filter((id) => here.has(id)));
  const showNew = edit?.showNew !== false;
  const gone = (list) => list.filter((id) => !here.has(id));
  const names = { ...Object.fromEntries(Object.entries(previous.names).filter(([id]) => !here.has(id))) };
  for (const id of listed) if (edit?.names?.[id]) names[id] = edit.names[id];
  return normalizePicker({
    showNew,
    hidden: showNew ? [...gone(previous.hidden), ...listed.filter((id) => !ticked.has(id))] : [],
    shown: showNew ? [] : [...gone(previous.shown), ...ticked],
    names,
  });
}

/**
 * Starting points marked "recommended" on the settings page: the current model
 * of each family the plugin ships a checked profile for. A mark only; it never
 * changes what is shown, and an id the site does not list is not mentioned.
 */
export const RECOMMENDED = Object.freeze([
  'claude-opus-5.5', 'claude-sonnet-5.5', 'gpt-6.2-sol', 'gemini-3.7-flash', 'deepseek-v4-pro',
  'glm-5.3', 'kimi-k3.1-pro', 'qwen4-max', 'grok-4.7',
]);
