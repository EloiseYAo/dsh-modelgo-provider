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
 *
 * Models the site serves but does not show in its model marketplace (`unlisted`,
 * lib/pricing.js Pricing.unlisted) are off unless something speaks for them:
 * the user turned them on (`turnedOn`), or they are in use here (`kept`, worked
 * out in index.js). Off this way is not the user's "hidden", and is not stored.
 * `standing` below is that knowledge, `{ known, unlisted, kept, earlier }`;
 * without it every model counts as listed:
 *   known    - whether any read ever told which models are unlisted;
 *   unlisted - a Set of their ids;
 *   kept     - a Set of those in use here (recent calls, the default model, an open conversation, the config file);
 *   earlier  - the stored choice was saved by 0.10.0 or before, whose page listed these models as on.
 */

const ids = (value) => [...new Set((Array.isArray(value) ? value : []).filter((id) => typeof id === 'string' && id))];

const MAX_NAME = 80;

/**
 * A complete, well-formed choice from whatever is stored or submitted.
 * `turnedOn` is left out when it was never stored: versions up to 0.10.0 did not.
 */
export function normalizePicker(raw) {
  const names = {};
  for (const [id, value] of Object.entries(raw?.names ?? {})) {
    const name = typeof value === 'string' ? value.trim().slice(0, MAX_NAME) : '';
    if (id && name && name !== id) names[id] = name;
  }
  return { showNew: raw?.showNew !== false, hidden: ids(raw?.hidden), shown: ids(raw?.shown), names, ...(Array.isArray(raw?.turnedOn) ? { turnedOn: ids(raw.turnedOn) } : {}) };
}

/** Whether this choice changes nothing. */
export function isDefaultPicker(picker) {
  return picker.showNew && picker.hidden.length === 0 && Object.keys(picker.names).length === 0 && !picker.turnedOn?.length;
}

/** Whether a model is shown while nothing is stored about it. */
export function shownByDefault(id, standing) {
  return !standing?.unlisted.has(id) || standing.kept.has(id);
}

export function isShown(picker, id, standing) {
  if (!picker.showNew) return picker.shown.includes(id);
  if (picker.hidden.includes(id)) return false;
  return shownByDefault(id, standing) || standing.earlier === true || picker.turnedOn?.includes(id) === true;
}

/** Whether a model is off only because the marketplace does not show it: nobody turned it off. */
export function heldBack(picker, id, standing) {
  return standing?.unlisted.has(id) === true && !isShown(picker, id, standing) && !picker.hidden.includes(id);
}

/** The picker's rows: models that are off left out, custom names applied, site order kept. */
export function presentModels(picker, rows, standing) {
  return rows.filter((row) => isShown(picker, row.id, standing)).map((row) => ({ ...row, name: picker.names[row.id] ?? row.name }));
}

/**
 * The choice to store after editing the models listed now. What was stored for
 * a model the site does not list at the moment is kept, so a model that comes
 * back is still the way it was left.
 * @param previous - the stored choice.
 * @param edit - `showNew`, `shown` (ids ticked) and `names` for the listed models, and `unlisted`,
 *   the ids the page knew as unlisted: a tick on one it did not know about yet is not a decision.
 * @param listed - ids of every model the page offered.
 * @param standing - see the top of this file.
 */
export function editPicker(previous, edit, listed, standing) {
  const here = new Set(listed);
  const ticked = new Set(ids(edit?.shown).filter((id) => here.has(id)));
  const showNew = edit?.showNew !== false;
  const gone = (list) => list.filter((id) => !here.has(id));
  const names = { ...Object.fromEntries(Object.entries(previous.names).filter(([id]) => !here.has(id))) };
  for (const id of listed) if (edit?.names?.[id]) names[id] = edit.names[id];
  const told = new Set(ids(edit?.unlisted));
  // Turned on by the user, now or before. Kept for unlisted models; for any while it is not known which are.
  const turnedOn = listed.filter((id) => {
    if (!ticked.has(id)) return false;
    if (previous.turnedOn?.includes(id)) return true;
    if (standing?.known && !standing.unlisted.has(id)) return false;
    if (standing?.earlier || !previous.showNew) return true;
    return !isShown(previous, id, standing) && (told.has(id) || previous.hidden.includes(id));
  });
  // Off without the user's doing stays unsaid; one that would show by itself is turned off by leaving it unticked.
  const off = (id) => !ticked.has(id) && (previous.hidden.includes(id) || shownByDefault(id, standing) || isShown(previous, id, standing));
  return normalizePicker({
    showNew,
    hidden: showNew ? [...gone(previous.hidden), ...listed.filter(off)] : [],
    shown: showNew ? [] : [...gone(previous.shown), ...ticked],
    names,
    turnedOn: [...gone(previous.turnedOn ?? []), ...turnedOn],
  });
}
