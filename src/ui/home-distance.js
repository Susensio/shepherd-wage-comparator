/**
 * Works out «Km a casa» by road from the two villages (ADR-0038): when it is asked, how it is going, and what is done
 * with an answer. A figure typed is only replaced when asked for again («Calcular»).
 */

import { distanceGap } from '../offer.js';
import { offers } from '../offers.js';
import { coordsOf } from '../places.js';
import { state } from '../state.js';
import { loadPlaceCoords, loadPlaces } from '../storage/places.js';
import { roadKm } from '../storage/road-distance.js';

/** @typedef {'loading' | 'error' | 'near'} DistanceStatus `near`: the road between them rounds to 0 km. */

/** The last asking of each offer, by its id, for the pair of villages it was for. */
const asked = /** @type {Map<string, { pair: string, status: DistanceStatus }>} */ (new Map());

const pairOf = ({ terms, mine }) =>
  [mine.home.municipality, mine.home.place, terms.municipality, terms.place].join('|');

/** @type {() => void} */
let paint = () => {};

/** @param {() => void} repaint */
export function setUpHomeDistance(repaint) {
  paint = repaint;
}

/** How asking for the villages the offer has now is going, or `''`. */
export function distanceStatus(o) {
  const last = asked.get(o.id);
  return last && last.pair === pairOf(o) ? last.status : '';
}

/**
 * Asks for the distance and fills the km home, where there is none or `again`. Nothing is asked for without a car, or
 * while a village is missing.
 * @param {any} o
 * @param {{ again?: boolean }} [options]
 */
export async function workOutDistance(o, { again = false } = {}) {
  if (o.mine.car === 'noCar' || distanceGap(o) || (!again && o.mine.kmHome !== '')) return;
  if (distanceStatus(o) === 'loading') return;
  const request = { pair: pairOf(o), status: /** @type {DistanceStatus} */ ('loading') };
  const before = o.mine.kmHome;
  asked.set(o.id, request);
  paint();
  let km;
  try {
    const [index, coords] = await Promise.all([loadPlaces(), loadPlaceCoords()]);
    const from = coordsOf(index, coords, o.mine.home);
    const to = coordsOf(index, coords, o.terms);
    if (!from || !to) throw new Error(`No coordinates for ${request.pair}`);
    km = await roadKm(from, to);
  } catch (error) {
    console.warn(error);
  }
  // A later asking, for other villages, has taken its place
  if (asked.get(o.id) !== request) return;
  // The villages or the figure changed, or the offer went, while it was asked
  const stale = !state.offers.includes(o) || pairOf(o) !== request.pair || o.mine.kmHome !== before;
  if (stale || km > 0) asked.delete(o.id);
  else asked.set(o.id, { ...request, status: km === 0 ? 'near' : 'error' });
  if (!stale && km > 0) {
    offers.setRoadKmHome(o, km);
    offers.save();
  }
  paint();
}
