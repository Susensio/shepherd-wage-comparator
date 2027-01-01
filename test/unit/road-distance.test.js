// The route service: what is sent, how often, and what is remembered. Run with `npm run test:unit`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRoadDistance } from '../../src/storage/road-distance.js';

const BENASQUE = /** @type {[number, number]} */ ([42.605, 0.523]);
const BIELSA = /** @type {[number, number]} */ ([42.633, 0.219]);
const AINSA = /** @type {[number, number]} */ ([42.415, 0.14]);

const route = (distance) => new Response(JSON.stringify({ code: 'Ok', routes: [{ distance }] }));

/** A service over a fake clock and a fake server that answers with `answer`. */
function setUp(answer = () => route(94_321), memory = new Map()) {
  const requests = [];
  const waits = [];
  let clock = 5000;
  const store = { get: (key, fallback) => memory.get(key) ?? fallback, set: (key, value) => memory.set(key, value) };
  const roadKm = createRoadDistance({
    fetch: async (url, options) => {
      requests.push({ url: String(url), options, at: clock });
      return answer(url, options);
    },
    store,
    now: () => clock,
    wait: async (ms) => {
      waits.push(ms);
      clock += ms;
    },
    timeoutMs: 20,
  });
  return { roadKm, requests, waits, memory };
}

test('only the two points are sent, without credentials, and the answer comes in whole kilometres', async () => {
  const { roadKm, requests } = setUp();
  assert.equal(await roadKm(BENASQUE, BIELSA), 94);
  const [{ url, options }] = requests;
  assert.equal(
    url,
    'https://routing.openstreetmap.de/routed-car/route/v1/driving/0.523,42.605;0.219,42.633?overview=false',
  );
  assert.equal(options.credentials, 'omit');
  assert.deepEqual(Object.keys(options).sort(), ['credentials', 'signal']);
});

test('one request per pair, together or later, and across visits', async () => {
  const first = setUp();
  assert.deepEqual(await Promise.all([first.roadKm(BENASQUE, BIELSA), first.roadKm(BENASQUE, BIELSA)]), [94, 94]);
  assert.equal(await first.roadKm(BENASQUE, BIELSA), 94);
  assert.equal(first.requests.length, 1);
  const later = setUp(undefined, first.memory);
  assert.equal(await later.roadKm(BENASQUE, BIELSA), 94);
  assert.equal(later.requests.length, 0);
});

test('at most one request a second', async () => {
  const { roadKm, requests, waits } = setUp();
  await Promise.all([roadKm(BENASQUE, BIELSA), roadKm(AINSA, BIELSA), roadKm(AINSA, BENASQUE)]);
  assert.deepEqual(waits, [1000, 1000]);
  assert.equal(requests.length, 3);
});

for (const [what, answer, error] of [
  ['an HTTP error', () => new Response('', { status: 429 }), /HTTP 429/],
  ['no route', () => new Response('{"code":"NoRoute"}'), /no route/],
  ['no network', () => Promise.reject(new TypeError('offline')), /offline/],
  [
    'no answer in time',
    (_, options) =>
      new Promise((_resolve, reject) => {
        // A timer keeps Node running while only the abort signal is waited for
        const alive = setTimeout(() => {}, 1000);
        options.signal.addEventListener('abort', () => {
          clearTimeout(alive);
          reject(options.signal.reason);
        });
      }),
    /timeout/i,
  ],
])
  test(`${what} rejects, is not remembered, and the next call asks again`, async () => {
    let failing = true;
    const { roadKm, requests, memory } = setUp((url, options) => (failing ? answer(url, options) : route(1000)));
    await assert.rejects(roadKm(BENASQUE, BIELSA), error);
    assert.equal(memory.size, 0);
    failing = false;
    assert.equal(await roadKm(BENASQUE, BIELSA), 1);
    assert.equal(requests.length, 2);
  });
