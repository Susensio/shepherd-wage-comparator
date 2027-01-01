/** The village fields: comboboxes over the place list. Typing suggests; picking fills the municipality and province. */

import { html, render } from 'lit-html';
import { $ } from '../dom.js';
import { offers } from '../offers.js';
import { searchPlaces } from '../places.js';
import { active } from '../state.js';
import { loadPlaces, onPlacesChange, placesIfLoaded } from '../storage/places.js';
import { areaLine } from '../text.js';
import { workOutDistance } from './home-distance.js';
import { scrollToElement } from './motion.js';

/** @typedef {{ place: string, municipality: string, province: string }} Village */

/**
 * One village combobox: the input `#<id>` and its list `#<id>List`.
 * @param {object} field
 * @param {string} field.id
 * @param {(offer: any) => { place?: string, municipality?: string, province?: string }} field.villageOf what the offer holds
 * @param {(offer: any, village: Village) => void} field.write
 */
function createPlaceField({ id, villageOf, write }) {
  /** @type {import('../places.js').Place[]} */
  let suggestions = [];
  let highlighted = -1;
  /** @type {() => void} */
  let commit = () => {};

  const input = () => /** @type {HTMLInputElement} */ ($(`#${id}`));
  const listElement = () => $(`#${id}List`);
  const optionId = (i) => `${id}Option${i}`;

  function paintList() {
    const open = suggestions.length > 0;
    render(
      suggestions.map(
        (place, i) =>
          html`<li role="option" id=${optionId(i)} data-index=${i} aria-selected=${String(i === highlighted)}><b>${place.name}</b><span>${areaLine(place)}</span></li>`,
      ),
      listElement(),
    );
    listElement().hidden = !open;
    input().setAttribute('aria-expanded', String(open));
    if (highlighted >= 0) input().setAttribute('aria-activedescendant', optionId(highlighted));
    else input().removeAttribute('aria-activedescendant');
    listElement().querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }

  function suggest() {
    const index = placesIfLoaded();
    suggestions = index ? searchPlaces(index, input().value) : [];
    highlighted = -1;
    paintList();
  }

  function close() {
    suggestions = [];
    highlighted = -1;
    paintList();
  }

  function pick(i) {
    const place = suggestions[i];
    write(active(), { place: place.name, municipality: place.municipalityCode, province: place.provinceCode });
    input().value = place.name;
    close();
    commit();
    workOutDistance(active());
  }

  /** Typing replaces what was picked: the codes go, the text stays as yours. */
  function onInput() {
    write(active(), { place: input().value, municipality: '', province: '' });
    suggest();
    commit();
  }

  function onKeyDown(e) {
    const count = suggestions.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!count) suggest();
      if (!suggestions.length) return;
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      highlighted = (highlighted + step + suggestions.length) % suggestions.length;
      paintList();
    } else if (e.key === 'Enter' && count) {
      e.preventDefault();
      if (highlighted >= 0) pick(highlighted);
    } else if (e.key === 'Escape' && count) {
      e.preventDefault();
      close();
    }
  }

  /** «Cambiar»: the codes go, the village stays selected to type over. */
  function change() {
    const o = active();
    write(o, { place: villageOf(o).place ?? '', municipality: '', province: '' });
    commit();
    input().focus();
    input().select();
    suggest();
  }

  /**
   * @param {{ commit: () => void, paint: () => void }} callbacks `commit` saves and repaints after an edit; `paint`
   *   only repaints, when the list arrives.
   */
  function setUp(callbacks) {
    commit = callbacks.commit;
    const field = input();
    field.addEventListener('input', onInput);
    field.addEventListener('keydown', onKeyDown);
    field.addEventListener('focus', () => {
      // Where the list is held back (data saving), the field asks for it
      loadPlaces().catch(console.warn);
      suggest();
      // Up near the top, so the phone keyboard does not cover the suggestions
      scrollToElement(field);
    });
    field.addEventListener('focusout', close);
    const list = listElement();
    // The tap must not take focus from the field, or the list would close before the click
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => {
      const option = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-index]'));
      if (option) pick(Number(option.dataset.index));
    });
    onPlacesChange(() => {
      callbacks.paint();
      if (document.activeElement === field) suggest();
    });
  }

  return { setUp, change };
}

const job = createPlaceField({
  id: 'place',
  villageOf: (o) => o.terms,
  write: (o, village) => offers.setVillage(o, 'job', village),
});

const home = createPlaceField({
  id: 'home',
  villageOf: (o) => o.mine.home,
  write: (o, village) => offers.setVillage(o, 'home', village),
});

export const changePlace = job.change;
export const changeHome = home.change;

/** @param {{ commit: () => void, paint: () => void }} callbacks */
export function setUpPlaceFields(callbacks) {
  job.setUp(callbacks);
  home.setUp(callbacks);
}
