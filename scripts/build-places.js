// Builds data/places-<version>.json and data/places-coords-<version>.json from GeoNames' Spain dump (CC BY 4.0):
// `npm run places [-- <dir>]`. <dir> holds ES.txt and admin2Codes.txt; without it they are downloaded. The version is
// PLACES_VERSION, in the loader. A list already built for that version is left as it is (browsers keep it under the
// version), and only the coordinates are written, matched to it by name and INE code; admin2Codes.txt is then not needed.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { articleFirst, fold } from '../src/places.js';
import { PLACES_VERSION } from '../src/storage/places.js';

const DUMP = 'https://download.geonames.org/export/dump';

/** Column numbers of the GeoNames table (0-based). */
const COL = { name: 1, lat: 4, lon: 5, featureClass: 6, featureCode: 7, province: 11, ineCode: 12, population: 14 };

async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

async function sourceDir(argument) {
  if (argument) return argument;
  const dir = mkdtempSync(join(tmpdir(), 'geonames-'));
  await download(`${DUMP}/admin2Codes.txt`, join(dir, 'admin2Codes.txt'));
  await download(`${DUMP}/ES.zip`, join(dir, 'ES.zip'));
  execFileSync('unzip', ['-o', '-q', join(dir, 'ES.zip'), 'ES.txt', '-d', dir]);
  return dir;
}

const lines = (file) => readFileSync(file, 'utf8').split('\n').filter(Boolean);

const out = new URL(`../data/places-${PLACES_VERSION}.json`, import.meta.url);
const coordsOut = new URL(`../data/places-coords-${PLACES_VERSION}.json`, import.meta.url);

const dir = await sourceDir(process.argv[2]);
const rows = lines(join(dir, 'ES.txt')).map((line) => line.split('\t'));

/** The list of places, as `src/places.js` reads it (`PlacesFile`). */
function buildList() {
  /** The provinces GeoNames names in English or Galician only («Province of Asturias», «Provincia da Coruña»). */
  const SPANISH_NAME = { O: 'Asturias', CO: 'Córdoba', TO: 'Toledo', C: 'A Coruña' };

  /** Province code → name; «ES.52.HU» is the admin2 key for Huesca. */
  const provinceNames = new Map();
  for (const line of lines(join(dir, 'admin2Codes.txt'))) {
    const [key, name] = line.split('\t');
    const [country, , code] = key.split('.');
    if (country === 'ES')
      provinceNames.set(code, SPANISH_NAME[code] ?? name.replace(/^(Provin?cia|Província) de /, ''));
  }

  /** INE code → { name, province code }, from the municipalities (ADM3). */
  const municipalities = new Map();
  for (const row of rows)
    if (row[COL.featureCode] === 'ADM3' && row[COL.ineCode] && provinceNames.has(row[COL.province]))
      municipalities.set(row[COL.ineCode], { name: articleFirst(row[COL.name]), province: row[COL.province] });

  /** Populated places inside a known municipality, and each municipality's own name (people type it too). */
  const places = [];
  for (const row of rows)
    if (row[COL.featureClass] === 'P' && municipalities.has(row[COL.ineCode]))
      places.push({ name: articleFirst(row[COL.name]), ineCode: row[COL.ineCode] });
  for (const [ineCode, { name }] of municipalities) places.push({ name, ineCode });

  const collator = new Intl.Collator('es');
  const provinceCodes = [...new Set([...municipalities.values()].map((m) => m.province))].sort((a, b) =>
    collator.compare(provinceNames.get(a), provinceNames.get(b)),
  );
  const municipalityCodes = [...municipalities.keys()].sort(
    (a, b) => collator.compare(municipalities.get(a).name, municipalities.get(b).name) || (a < b ? -1 : 1),
  );
  const provinceIndex = new Map(provinceCodes.map((code, i) => [code, i]));
  const municipalityIndex = new Map(municipalityCodes.map((code, i) => [code, i]));

  const seen = new Set();
  const unique = [];
  for (const { name, ineCode } of places) {
    const folded = fold(name);
    const key = `${folded}|${ineCode}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ name, ineCode, folded });
  }
  unique.sort((a, b) => collator.compare(a.folded, b.folded) || (a.ineCode < b.ineCode ? -1 : 1));

  return {
    provinces: provinceCodes.map((code) => [code, provinceNames.get(code)]),
    municipalities: municipalityCodes.map((code) => [
      municipalities.get(code).name,
      provinceIndex.get(municipalities.get(code).province),
      code,
    ]),
    places: unique.map(({ name, ineCode }) => [name, municipalityIndex.get(ineCode)]),
  };
}

/**
 * `[lat, lon, lat, lon, …]` in thousandths of a degree (about 100 m), in the order of the list's places. A place the
 * dump no longer has under that name and municipality takes the municipality's point.
 * @param {import('../src/places.js').PlacesFile} list
 */
function buildCoords(list) {
  const byName = new Map();
  const byMunicipality = new Map();
  // The most populated wins where the dump has the same name twice in a municipality
  const populated = rows
    .filter((row) => row[COL.featureClass] === 'P')
    .sort((a, b) => Number(b[COL.population]) - Number(a[COL.population]));
  for (const row of populated) {
    const key = `${fold(articleFirst(row[COL.name]))}|${row[COL.ineCode]}`;
    if (!byName.has(key)) byName.set(key, row);
    if (!byMunicipality.has(row[COL.ineCode])) byMunicipality.set(row[COL.ineCode], row);
  }
  for (const row of rows)
    if (row[COL.featureCode] === 'ADM3' && row[COL.ineCode]) byMunicipality.set(row[COL.ineCode], row);

  let fallbacks = 0;
  const coords = list.places.flatMap(([name, municipality]) => {
    const ineCode = list.municipalities[municipality][2];
    const exact = byName.get(`${fold(name)}|${ineCode}`);
    if (!exact) fallbacks++;
    const row = exact ?? byMunicipality.get(ineCode);
    if (!row) throw new Error(`No coordinates for ${name} (${ineCode})`);
    return [Math.round(Number(row[COL.lat]) * 1000), Math.round(Number(row[COL.lon]) * 1000)];
  });
  console.log(`${coordsOut.pathname}: ${coords.length / 2} places, ${fallbacks} at their municipality's point`);
  return coords;
}

if (!existsSync(out)) {
  const file = buildList();
  writeFileSync(out, JSON.stringify(file));
  console.log(
    `${out.pathname}: ${file.provinces.length} provinces, ${file.municipalities.length} municipalities, ${file.places.length} places`,
  );
}
writeFileSync(coordsOut, JSON.stringify(buildCoords(JSON.parse(readFileSync(out, 'utf8')))));
