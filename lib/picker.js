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
 * and a new model waits until it is ticked. What the user turned off by hand is
 * in `hidden` in both, so changing the mode and back forgets nothing.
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
  if (picker.hidden.includes(id)) return false;
  // In use here or turned on: in either mode. `kept` can end, so it is asked each time and never written down.
  if (standing?.unlisted.has(id) && !standing.earlier) return standing.kept.has(id) || picker.turnedOn?.includes(id) === true;
  return picker.showNew || picker.shown.includes(id);
}

/** Whether a model is off only because the marketplace does not show it: nobody turned it off. */
export function heldBack(picker, id, standing) {
  return standing?.unlisted.has(id) === true && !isShown(picker, id, standing) && !picker.hidden.includes(id);
}

/** The picker's rows: models that are off left out, custom names applied, site order kept. */
export function presentModels(picker, rows, standing) {
  return rows.filter((row) => isShown(picker, row.id, standing)).map((row) => ({ ...row, name: picker.names[row.id] ?? row.name }));
}

/** One word for what `standing` says: two readings with the same word list the same models by default. */
export function standingStamp(standing) {
  return JSON.stringify(standing ? [standing.known, [...standing.unlisted].sort(), [...standing.kept].sort(), standing.earlier === true] : null);
}

/**
 * The choice to store after a change on the page. Only what the user changed is
 * taken from the page; every other model keeps what is stored about it, however
 * old the list was that the page drew. What the user turned on or off is kept
 * in both modes (`turnedOn`, `hidden`), also for a model the site does not list
 * at the moment.
 * @param previous - the stored choice.
 * @param edit - what changed: `changes` (id → on or off), `names` (id → name, empty for none) and `showNew`; each may be left out.
 * @param listed - ids of every model the site offers now; a change to any other is ignored.
 * @param standing - see the top of this file.
 */
export function editPicker(previous, edit, listed, standing) {
  const here = new Set(listed);
  const [hidden, shown, turnedOn] = [new Set(previous.hidden), new Set(previous.shown), new Set(previous.turnedOn)];
  const names = { ...previous.names };
  const showNew = typeof edit?.showNew === 'boolean' ? edit.showNew : previous.showNew;

  // A choice from 0.10.0 or before stays as it was once `turnedOn` is stored: on is on, and off is off. That goes for
  // models the site leaves out at the moment too (a gap in its list, a key that may use less), as this is the only time
  // the choice is carried over. Only what was stored counts here, not what is in use.
  if (standing?.earlier) {
    const unlisted = (id) => !standing.known || standing.unlisted.has(id);
    for (const id of new Set([...listed, ...standing.unlisted, ...previous.shown])) {
      if (!isShown(previous, id, standing)) { if (unlisted(id)) hidden.add(id); }
      // Ticked by name while later models wait; otherwise on without a word, which only an unlisted model needs written down.
      else if (!previous.showNew || unlisted(id)) turnedOn.add(id);
    }
  }
  if (previous.showNew && !showNew) {
    // Later models wait from here on; the ones that show now stay.
    for (const id of new Set([...listed, ...turnedOn])) if (isShown(previous, id, standing)) shown.add(id);
  } else if (!previous.showNew && showNew) {
    // What was left out stays out, except what only the marketplace keeps off: nobody decided that.
    for (const id of listed) if (!isShown(previous, id, standing) && !heldBack(previous, id, standing)) hidden.add(id);
    shown.clear();
  }

  for (const [id, on] of Object.entries(edit?.changes ?? {})) {
    if (!here.has(id)) continue;
    if (on) {
      hidden.delete(id);
      if (!showNew) shown.add(id);
      // Also for a model the marketplace shows now: it may leave it later, and the user's word still holds.
      turnedOn.add(id);
    } else {
      hidden.add(id);
      shown.delete(id);
      turnedOn.delete(id);
    }
  }
  for (const [id, name] of Object.entries(edit?.names ?? {})) if (here.has(id)) names[id] = name;
  return normalizePicker({ showNew, hidden: [...hidden], shown: [...shown], names, turnedOn: [...turnedOn] });
}
