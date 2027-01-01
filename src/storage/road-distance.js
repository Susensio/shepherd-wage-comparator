/**
 * The road distance between two points, asked of FOSSGIS's OSRM server over OpenStreetMap data (ADR-0038): the one
 * module that holds its address. Its terms ask for at most one request a second and for the attribution on the Leyes
 * page. The two points are all that is sent.
 */

import { KEY, store } from '../state.js';

const ROUTE_URL = 'https://routing.openstreetmap.de/routed-car/route/v1/driving';
const MIN_GAP_MS = 1000;
const TIMEOUT_MS = 10_000;

/** @typedef {[lat: number, lon: number]} Point */

/**
 * @param {object} env
 * @param {typeof fetch} env.fetch
 * @param {{ get(key: string, fallback: any): any, set(key: string, value: any): void }} env.store where the answers are remembered
 * @param {() => number} env.now milliseconds
 * @param {(ms: number) => Promise<unknown>} env.wait
 * @param {number} [env.timeoutMs]
 * @returns {(from: Point, to: Point) => Promise<number>} whole kilometres by car; rejects if the server does not answer
 *   with a route in time
 */
export function createRoadDistance({ fetch, store, now, wait, timeoutMs = TIMEOUT_MS }) {
  /** @type {Map<string, Promise<number>>} */
  const inFlight = new Map();
  let nextAt = 0;

  async function ask(pair) {
    const delay = Math.max(0, nextAt - now());
    nextAt = now() + delay + MIN_GAP_MS;
    if (delay) await wait(delay);
    const response = await fetch(`${ROUTE_URL}/${pair}?overview=false`, {
      credentials: 'omit',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`${ROUTE_URL}: HTTP ${response.status}`);
    const metres = (await response.json())?.routes?.[0]?.distance;
    if (!Number.isFinite(metres)) throw new Error(`${ROUTE_URL}: no route in the answer`);
    const km = Math.round(metres / 1000);
    store.set(KEY.roadKm, { ...store.get(KEY.roadKm, {}), [pair]: km });
    return km;
  }

  return function roadKm(from, to) {
    const pair = [from, to].map(([lat, lon]) => `${lon},${lat}`).join(';');
    const known = store.get(KEY.roadKm, {})?.[pair];
    if (known !== undefined) return Promise.resolve(known);
    let asked = inFlight.get(pair);
    if (!asked) {
      asked = ask(pair).finally(() => inFlight.delete(pair));
      inFlight.set(pair, asked);
    }
    return asked;
  };
}

export const roadKm = createRoadDistance({
  fetch: (url, options) => fetch(url, options),
  store,
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
