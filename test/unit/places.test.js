// The place list: search, and the loader's choices (when to preload, the cache). Run with `npm run test:unit`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  articleFirst,
  buildIndex,
  coordsOf,
  fold,
  MAX_SUGGESTIONS,
  placeOfTerms,
  searchPlaces,
} from '../../src/places.js';
import { createPlacesLoader, defersPreload, PLACES_VERSION } from '../../src/storage/places.js';

const real = JSON.parse(readFileSync(new URL(`../../data/places-${PLACES_VERSION}.json`, import.meta.url), 'utf8'));

/** A few places that exercise the three groups of the search. */
const small = {
  provinces: [
    ['HU', 'Huesca'],
    ['Z', 'Zaragoza'],
  ],
  municipalities: [
    ['Aínsa-Sobrarbe', 0, '22000'],
    ['Zaragoza', 1, '50297'],
  ],
  places: [
    ['Aínsa', 0],
    ['Mediano Aínsa', 0],
    ['Ribainsa', 0],
    ['Sobrarbe', 0],
    ['Zaragoza', 1],
    ['Zaragoza Sur', 1],
  ],
};

const names = (index, query) => searchPlaces(index, query).map((p) => p.name);

test('fold drops accents and case', () => {
  assert.equal(fold('  Aínsa-Sobrarbe '), 'ainsa-sobrarbe');
  assert.equal(fold('ÑÁÉÍÓÚÜ'), 'naeiouu');
});

test('the article goes back to the front of a name', () => {
  assert.equal(articleFirst("Ènova, l'"), "l'Ènova");
  assert.equal(articleFirst('Puerto de Santa María, El'), 'El Puerto de Santa María');
  assert.equal(articleFirst('Coruña, A'), 'A Coruña');
  assert.equal(articleFirst('Pinós, el/Pinoso'), 'El Pinós/Pinoso');
  assert.equal(articleFirst("Lorcha/Orxa, l'"), "Lorcha/l'Orxa");
  assert.equal(articleFirst('Yebra de Basa'), 'Yebra de Basa');
  assert.equal(articleFirst('Santa Caterina i La Ribera'), 'Santa Caterina i La Ribera');
});

test('the built list has no trailing articles', () => {
  const names = [...real.municipalities.map(([name]) => name), ...real.places.map(([name]) => name)];
  assert.deepEqual(
    names.filter((name) => articleFirst(name) !== name),
    [],
  );
});

test('the built list names every province by its name alone, never «Province of…»', () => {
  assert.deepEqual(
    real.provinces.map(([, name]) => name).filter((name) => /^Provin|^Província/.test(name)),
    [],
  );
  assert.equal(new Map(real.provinces).get('C'), 'A Coruña');
});

test('search: words start or whole; the municipality name finds its places; accents and case do not matter', () => {
  const index = buildIndex(small);
  assert.deepEqual(names(index, 'AINSA'), ['Aínsa', 'Mediano Aínsa', 'Ribainsa', 'Sobrarbe']);
  assert.deepEqual(names(index, 'sur'), ['Zaragoza Sur']);
});

test('search: shorter names first within a group', () => {
  const index = buildIndex({
    ...small,
    places: [
      ['Zaragoza Sur', 1],
      ['Zaragoza', 1],
    ],
  });
  assert.deepEqual(names(index, 'zara'), ['Zaragoza', 'Zaragoza Sur']);
});

test('search: text inside a word is not matched, only word starts', () => {
  const index = buildIndex({
    ...small,
    places: [
      ['Ribainsa Alta', 1],
      ['Ribainsa', 1],
    ],
  });
  assert.deepEqual(names(index, 'ains'), []);
});

test('search: a result names the village, its municipality and province', () => {
  assert.deepEqual(searchPlaces(buildIndex(small), 'mediano')[0], {
    name: 'Mediano Aínsa',
    municipality: 'Aínsa-Sobrarbe',
    municipalityCode: '22000',
    province: 'Huesca',
    provinceCode: 'HU',
  });
});

test('search: nothing under two letters, and at most eight results', () => {
  const index = buildIndex(real);
  assert.deepEqual(searchPlaces(index, 'a'), []);
  assert.deepEqual(searchPlaces(index, '  '), []);
  assert.equal(searchPlaces(index, 'san').length, MAX_SUGGESTIONS);
});

test('the real list finds Yebra de Basa with its INE code and province', () => {
  const index = buildIndex(real);
  assert.equal(real.provinces.length, 52);
  const [first] = searchPlaces(index, 'yebra de basa');
  assert.deepEqual(first, {
    name: 'Yebra de Basa',
    municipality: 'Yebra de Basa',
    municipalityCode: '22252',
    province: 'Huesca',
    provinceCode: 'HU',
  });
  assert.equal(searchPlaces(index, 'zaragoza')[0].province, 'Zaragoza');
});

test('terms resolve to names by municipality, or by province alone', () => {
  const index = buildIndex(real);
  assert.deepEqual(placeOfTerms(index, { municipality: '22252', province: 'HU' }), {
    municipality: 'Yebra de Basa',
    province: 'Huesca',
  });
  assert.deepEqual(placeOfTerms(index, { municipality: '', province: 'HU' }), { municipality: '', province: 'Huesca' });
  assert.equal(placeOfTerms(index, { municipality: '', province: '' }), null);
  assert.equal(placeOfTerms(index, { municipality: '99999', province: '' }), null);
});

/* --- The loader --- */

test('preload is held back by data saving and by 2G, not otherwise', () => {
  assert.equal(defersPreload(undefined), false); // no Network Information API (Firefox, Safari)
  assert.equal(defersPreload({}), false);
  assert.equal(defersPreload({ saveData: false, effectiveType: '4g' }), false);
  assert.equal(defersPreload({ effectiveType: '3g' }), false);
  assert.equal(defersPreload({ saveData: true, effectiveType: '4g' }), true);
  assert.equal(defersPreload({ effectiveType: '2g' }), true);
  assert.equal(defersPreload({ effectiveType: 'slow-2g' }), true);
});

/** Cache Storage in memory. */
function fakeCaches(names = []) {
  const stores = new Map(names.map((name) => [name, new Map()]));
  return {
    stores,
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return {
        match: async (url) => store.get(url)?.clone(),
        put: async (url, response) => void store.set(url, response),
      };
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
}

function environment({ caches, connection, ok = true } = {}) {
  const env = {
    requests: 0,
    caches,
    connection: () => connection,
    async fetch() {
      env.requests++;
      return ok ? new Response(JSON.stringify(small)) : new Response('', { status: 503 });
    },
  };
  return env;
}

test('one load at a time, then none: the index is kept', async () => {
  const env = environment();
  const places = createPlacesLoader(env);
  assert.equal(places.status(), 'idle');
  const [a, b] = [places.load(), places.load()];
  assert.equal(places.status(), 'loading');
  assert.equal(await a, await b);
  await places.load();
  assert.equal(env.requests, 1);
  assert.equal(places.status(), 'ready');
  assert.equal(places.loaded(), await a);
});

test('the file is downloaded once per version: a later visit reads Cache Storage', async () => {
  const caches = fakeCaches(['places-2020-01', 'unrelated']);
  const first = environment({ caches });
  await createPlacesLoader(first).load();
  assert.equal(first.requests, 1);
  assert.deepEqual([...caches.stores.keys()].sort(), [`places-${PLACES_VERSION}`, 'unrelated']); // the old version is gone

  const later = environment({ caches });
  const places = createPlacesLoader(later);
  await places.load();
  assert.equal(later.requests, 0);
  assert.equal(places.status(), 'ready');
});

test('without Cache Storage the file is fetched plainly', async () => {
  const env = environment({ caches: undefined });
  const places = createPlacesLoader(env);
  await places.load();
  assert.equal(env.requests, 1);
  assert.equal(places.loaded().municipalities.length, 2);
});

test('preload starts the load, unless data saving holds it back until the field asks', async () => {
  const saving = environment({ connection: { saveData: true } });
  const places = createPlacesLoader(saving);
  places.preload();
  assert.equal(places.status(), 'idle');
  assert.equal(saving.requests, 0);
  await places.load();
  assert.equal(saving.requests, 1);

  const normal = environment({ connection: { effectiveType: '4g' } });
  const other = createPlacesLoader(normal);
  other.preload();
  other.preload();
  assert.equal(other.status(), 'loading');
  await other.load();
  assert.equal(normal.requests, 1);
});

test('a failed load says so and the next call tries again', async () => {
  const env = environment({ ok: false });
  const places = createPlacesLoader(env);
  await assert.rejects(places.load(), /HTTP 503/);
  assert.equal(places.status(), 'error');
  env.fetch = async () => new Response(JSON.stringify(small));
  await places.load();
  assert.equal(places.status(), 'ready');
});

test('listeners hear every change of status', async () => {
  const places = createPlacesLoader(environment());
  const seen = [];
  places.onChange(() => seen.push(places.status()));
  await places.load();
  assert.deepEqual(seen, ['loading', 'ready']);
});

test('a spelling mistake still finds the place (b for v)', () => {
  const index = buildIndex({
    provinces: [['HU', 'Huesca']],
    municipalities: [['Aínsa-Sobrarbe', 0, '22907']],
    places: [['Jabierre', 0]],
  });
  assert.deepEqual(names(index, 'Javierre'), ['Jabierre']);
});

test('a full name the list does not hold is found by its words, the right municipality first', () => {
  const index = buildIndex({
    provinces: [['HU', 'Huesca']],
    municipalities: [
      ['Aínsa-Sobrarbe', 0, '22907'],
      ['Sabiñánigo', 0, '22199'],
    ],
    places: [
      ['Javierre', 1],
      ['Jabierre', 0],
      ['Olsón', 0],
    ],
  });
  // Jabierre and Olsón share a municipality; Jabierre is the first word, so it leads
  assert.deepEqual(names(index, 'Javierre de Olsón'), ['Jabierre', 'Olsón', 'Javierre']);
  assert.deepEqual(names(index, 'Nada de Nada'), []);
});

test('the real list finds Jabierre, in Aínsa-Sobrarbe, for «Javierre de Olsón»', () => {
  const [first] = searchPlaces(buildIndex(real), 'Javierre de Olsón');
  assert.equal(first.name, 'Jabierre');
  assert.equal(first.municipality, 'Aínsa-Sobrarbe');
});

test('the real list forgives typos', () => {
  const index = buildIndex(real);
  const first = (query) => searchPlaces(index, query)[0]?.name;
  assert.equal(first('Sabiñaningo'), 'Sabiñánigo');
  assert.equal(first('Benasqe'), 'Benasque');
  assert.equal(first('San Juan de Plann'), 'San Juan de Plan');
});

test('coordinates are read in the order of the list, by village and municipality', () => {
  const index = buildIndex(small);
  const coords = small.places.flatMap((_, i) => [42000 + i, -i]);
  assert.deepEqual(coordsOf(index, coords, { place: 'Ribainsa', municipality: '22000' }), [42.002, -0.002]);
  assert.deepEqual(coordsOf(index, coords, { place: 'Zaragoza', municipality: '50297' }), [42.004, -0.004]);
  // A name the municipality does not have takes the municipality's own entry, where there is one
  assert.deepEqual(coordsOf(index, coords, { place: 'Otro', municipality: '50297' }), [42.004, -0.004]);
  assert.equal(coordsOf(index, coords, { place: 'Otro', municipality: '22000' }), null);
  assert.equal(coordsOf(index, coords, { place: 'Aínsa', municipality: '' }), null);
  assert.equal(coordsOf(index, coords, { place: 'Aínsa', municipality: '99999' }), null);
});

test('the coordinates file has two figures per place of the list, inside Spain', () => {
  const coords = JSON.parse(
    readFileSync(new URL(`../../data/places-coords-${PLACES_VERSION}.json`, import.meta.url), 'utf8'),
  );
  assert.equal(coords.length, 2 * real.places.length);
  assert.ok(coords.every((x, i) => Number.isInteger(x) && (i % 2 ? x > -18200 && x < 4400 : x > 27600 && x < 43900)));
  const index = buildIndex(real);
  assert.deepEqual(coordsOf(index, coords, { place: 'Benasque', municipality: '22054' }), [42.605, 0.523]);
  assert.deepEqual(coordsOf(index, coords, { place: 'Bielsa', municipality: '22057' }), [42.633, 0.219]);
});

test('the coordinates are fetched on the first call, once, into the same cache; a failure is tried again', async () => {
  const caches = fakeCaches();
  const env = environment({ caches, ok: false });
  const places = createPlacesLoader(env);
  await assert.rejects(places.loadCoords(), /HTTP 503/);
  env.fetch = async (url) => {
    env.requests++;
    assert.match(String(url), /places-coords-/);
    return new Response('[1,2]');
  };
  assert.deepEqual(await places.loadCoords(), [1, 2]);
  assert.deepEqual(await places.loadCoords(), [1, 2]);
  assert.equal(env.requests, 2);
  assert.deepEqual([...caches.stores.keys()], [`places-${PLACES_VERSION}`]);
});
