// «Lo que supone cobrar sin declarar»: its figures follow the days the job really had, and the moment it is shown
// first (ADR-0024 voice is checked in claim-text.test.js). Run with `npm run test:unit`.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { negroDue, negroOf } from '../../src/model/accounts.js';
import { calc } from '../../src/model/calc.js';
import { DEF_CFG } from '../../src/offer.js';
import { ingestSaved } from '../../src/schema.js';

const data = JSON.parse(readFileSync(new URL('../fixtures/offers.json', import.meta.url), 'utf8'));
const { offers, cfg } = ingestSaved(data, { fallbackCfg: DEF_CFG });
const ctx = { cfg, offers };
// 7 days from 2026-04-20 to 2026-04-26, without a contract
const noContract = offers.find((o) => o.mine.name === 'Sin contrato G');
const r = calc(noContract, ctx);
const AFTER = '2026-06-01';

describe('negroOf follows the days of the job', () => {
  test("with nothing recorded, the offer's own figures, said so", () => {
    const negro = negroOf(noContract, { months: {}, payments: [] }, AFTER, r);
    assert.equal(negro?.basis, 'agreed');
    assert.equal(negro?.saved, r.savings.cash);
    assert.equal(negro?.paroDays, Math.round(r.unemployment.lost.days));
  });

  test('an extended job, more days, proportionally more, in both phases', () => {
    const extended = { months: {}, payments: [], end: { how: 'agreed', date: '2026-04-29' } }; // 3 days past the end
    const plain = negroOf(noContract, { months: {}, payments: [] }, AFTER, r);
    for (const today of ['2026-04-29', AFTER]) {
      const negro = negroOf(noContract, extended, today, r);
      assert.equal(negro?.basis, 'worked', today);
      assert.ok(Math.abs(negro.saved / plain.saved - 10 / 7) < 1e-9, `${today} ${negro.saved / plain.saved}`);
      assert.ok(negro.paroDays > plain.paroDays, today);
      assert.ok(Math.abs(negro.paroEuros / plain.paroEuros - 10 / 7) < 1e-9, today);
    }
  });

  test('a job cut short, fewer days', () => {
    const cut = { months: {}, payments: [], end: { how: 'quit', date: '2026-04-22' } };
    const negro = negroOf(noContract, cut, AFTER, r);
    assert.equal(negro?.basis, 'worked');
    assert.ok(Math.abs(negro.saved / r.savings.cash - 3 / 7) < 1e-9);
  });

  test('the same on its last day under way as the day after, finished', () => {
    const extended = { months: {}, payments: [], end: { how: 'agreed', date: '2026-04-29' } };
    assert.deepEqual(negroOf(noContract, extended, '2026-04-29', r), negroOf(noContract, extended, AFTER, r));
  });

  test('a job all on payroll has none', () => {
    const payroll = offers.find((o) => o.mine.name === 'Temporada E');
    assert.equal(negroOf(payroll, { months: {}, payments: [] }, AFTER, calc(payroll, ctx)), null);
  });
});

describe('negroDue, the moment of use', () => {
  const today = '2026-04-25';
  test('under way: only when the end is today or within two days', () => {
    assert.equal(negroDue({ phase: 'underway', end: '2026-04-25', today, falta: 0 }), true);
    assert.equal(negroDue({ phase: 'underway', end: '2026-04-27', today, falta: 0 }), true);
    assert.equal(negroDue({ phase: 'underway', end: '2026-04-28', today, falta: 0 }), false);
    assert.equal(negroDue({ phase: 'underway', end: '', today, falta: 50 }), false);
  });

  test('finished: only with something missing', () => {
    assert.equal(negroDue({ phase: 'finished', end: '2026-04-20', today, falta: 12 }), true);
    assert.equal(negroDue({ phase: 'finished', end: '2026-04-20', today, falta: 0 }), false);
  });
});
