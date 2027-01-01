// «Km a casa» by road from the home and the job's village (ADR-0038). The route service is always faked here.

import { expect, goStep, openStep, saveStep, startOffer, test } from './fixtures.js';

const ROUTES = 'https://routing.openstreetmap.de/**';

/**
 * A fake route service on the page: `km` per asking, in turn (the last one repeats); `null` is no network.
 * @returns the paths asked
 */
async function fakeRoutes(page, ...km) {
  const asked = [];
  await page.route(ROUTES, (route) => {
    asked.push(new URL(route.request().url()).pathname);
    const answer = km.length > 1 ? km.shift() : km[0];
    if (answer === null) return route.abort();
    return route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { code: 'Ok', routes: [{ distance: answer * 1000 }] },
    });
  });
  return asked;
}

/** Types in a village field and picks the suggestion of that name. */
async function pick(page, field, name) {
  await page.fill(field, name);
  await page
    .getByRole('option', { name: new RegExp(`^${name}\\s*Municipio`) })
    .first()
    .click();
}

/** A new offer on «Coche y gastos», with the job in `village` (none: not picked). */
async function tripStep(page, village = 'Bielsa') {
  await startOffer(page, 'offer');
  if (village) await pick(page, '#place', village);
  await goStep(page, 'trip');
}

const mine = (page) => page.evaluate(() => app.active().mine);
const line = (page) => page.locator('#kmLineText');
const km = (page) => page.locator('#kmHome');
const calculate = (page) => page.getByRole('button', { name: 'Calcular' });

test('picking the home works out the km and says between which villages, sending two points only', async ({ page }) => {
  const asked = await fakeRoutes(page, 94.3);
  await tripStep(page);
  await expect(page.getByRole('combobox', { name: 'Casa' })).toBeVisible();
  await expect(page.locator('#homeSent')).toContainText('servicio de rutas de OpenStreetMap');
  await expect(page.locator('#kmLine')).toBeHidden();
  await pick(page, '#home', 'Benasque');
  await expect(km(page)).toHaveValue('94');
  await expect(line(page)).toHaveText('Benasque → Bielsa: 94\u00a0km por carretera');
  await expect(calculate(page)).toBeHidden();
  expect(await mine(page)).toMatchObject({
    kmHome: 94,
    kmHomeByRoad: true,
    home: { place: 'Benasque', municipality: '22054', province: 'HU' },
  });
  expect(asked).toEqual(['/routed-car/route/v1/driving/0.523,42.605;0.219,42.633']);
  expect(await page.evaluate(() => JSON.stringify(app.active().terms))).not.toContain('Benasque');
});

test('a figure typed is kept; «Calcular» replaces it', async ({ page }) => {
  const asked = await fakeRoutes(page, 94);
  await tripStep(page);
  await km(page).fill('120');
  await pick(page, '#home', 'Benasque');
  await expect(line(page)).toHaveText('Benasque → Bielsa, por carretera:');
  await expect(km(page)).toHaveValue('120');
  expect(asked).toHaveLength(0);
  await calculate(page).click();
  await expect(km(page)).toHaveValue('94');
  expect((await mine(page)).kmHomeByRoad).toBe(true);
  await km(page).fill('100');
  expect(await mine(page)).toMatchObject({ kmHome: 100, kmHomeByRoad: false });
  await expect(calculate(page)).toBeVisible();
});

test('without the route service it says so, typing works and «Calcular» asks again', async ({ page }) => {
  await fakeRoutes(page, null, 94);
  await tripStep(page);
  await pick(page, '#home', 'Benasque');
  await expect(line(page)).toHaveText('No se pudo calcular la distancia: los km se pueden escribir a mano.');
  await expect(km(page)).toHaveValue('');
  await calculate(page).click();
  await expect(km(page)).toHaveValue('94');
  await page.fill('#home', 'Mi casa'); // typed, not picked: the figure of the village before goes
  await expect(km(page)).toHaveValue('');
  await expect(line(page)).toHaveText('Para calcular los km, elige la casa en la lista.');
  await km(page).fill('30');
  expect(await mine(page)).toMatchObject({ kmHome: 30, kmHomeByRoad: false });
});

test('a new village for the job works the figure out again', async ({ page }) => {
  await fakeRoutes(page, 94, 40);
  await tripStep(page);
  await pick(page, '#home', 'Benasque');
  await expect(km(page)).toHaveValue('94');
  await goStep(page, 'offer');
  await pick(page, '#place', 'Aínsa');
  await goStep(page, 'trip');
  await expect(km(page)).toHaveValue('40');
  await expect(line(page)).toHaveText('Benasque → Aínsa: 40\u00a0km por carretera');
});

test('an answer for villages that have changed is ignored', async ({ page }) => {
  const held = [];
  await page.route(ROUTES, (route) => void held.push(route));
  const answer = (route, distance) =>
    route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json: { routes: [{ distance }] } });
  await tripStep(page);
  await pick(page, '#home', 'Benasque');
  await expect(line(page)).toHaveText('Calculando los km por carretera…');
  await expect.poll(() => held.length).toBe(1);
  await pick(page, '#home', 'Aínsa');
  await expect.poll(() => held.length).toBe(2);
  await answer(held[1], 40_000);
  await expect(km(page)).toHaveValue('40');
  await answer(held[0], 94_000);
  await page.waitForTimeout(200);
  await expect(km(page)).toHaveValue('40');
});

test('it says what is missing, and asks nothing within one village or without a car', async ({ page }) => {
  const asked = await fakeRoutes(page, 94);
  await tripStep(page, '');
  await pick(page, '#home', 'Benasque');
  await expect(line(page)).toHaveText('Para calcular los km falta elegir el pueblo del trabajo (paso «La oferta»).');
  await goStep(page, 'offer');
  await pick(page, '#place', 'Benasque');
  await goStep(page, 'trip');
  await expect(line(page)).toContainText('en el mismo pueblo: 0 km');
  await expect(km(page)).toHaveValue('');
  await page.getByRole('radio', { name: /^Sin coche propio/ }).check();
  await expect(page.locator('#home')).toBeHidden();
  await expect(page.locator('#kmLine')).toBeHidden();
  expect(asked).toHaveLength(0);
});

test('a new job starts with the latest home; changing or clearing it changes only that job', async ({ page }) => {
  await fakeRoutes(page, 94);
  await tripStep(page);
  await pick(page, '#home', 'Benasque');
  await expect(km(page)).toHaveValue('94');
  await page.evaluate(() => app.closeEntry());

  await page.locator('#btnAdd').click();
  await startOffer(page, 'offer');
  await pick(page, '#place', 'Bielsa');
  await goStep(page, 'trip');
  await expect(page.locator('#home')).toHaveValue('Benasque');
  await expect(km(page)).toHaveValue('94');
  await page.fill('#home', '');
  expect((await mine(page)).home.place).toBe('');
  expect(await page.evaluate(() => app.state.offers[0].mine.home.place)).toBe('Benasque');
});

test('a job with typed km offers «Calcular», and «Cancelar» puts everything back', async ({ loaded: page }) => {
  await fakeRoutes(page, 94);
  const before = await mine(page);
  await openStep(page, 'offer');
  await pick(page, '#place', 'Bielsa');
  await saveStep(page);
  await openStep(page, 'trip');
  await pick(page, '#home', 'Benasque');
  await expect(km(page)).toHaveValue(String(before.kmHome));
  await calculate(page).click();
  await expect(km(page)).toHaveValue('94');
  await page.locator('#entryClose').click();
  expect(await mine(page)).toMatchObject({ kmHome: before.kmHome, kmHomeByRoad: false, home: { place: '' } });
});

test('«Leyes» credits OpenStreetMap, OSRM and FOSSGIS, with the link to fix the map', async ({ page }) => {
  await page.evaluate(() => app.openLawsPage());
  await page.locator('.lawindex [data-target=law-sources]').click();
  const credit = page.locator('[data-panel=laws] li', { hasText: 'Distancias por carretera' });
  for (const name of ['colaboradores de OpenStreetMap', 'ODbL', 'OSRM', 'FOSSGIS'])
    await expect(credit).toContainText(name);
  await expect(credit.getByRole('link', { name: 'Corregir el mapa' })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/fixthemap',
  );
});
