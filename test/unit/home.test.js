// The home village is the shepherd's own (ADR-0038): it never reaches what is shared or copied. Run with `npm run test:unit`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calc } from '../../src/model/calc.js';
import { DEF_CFG, makeOffer, termsOnly } from '../../src/offer.js';
import { ingestShared } from '../../src/schema.js';
import { cardText, claimText, leversOf } from '../../src/text.js';

const job = () =>
  makeOffer(
    {
      duration: 3,
      payAmount: 900,
      cashAmount: 200,
      daysOff: 4,
      place: 'Sarvisé',
      municipality: '22052',
      province: 'HU',
    },
    { name: 'Puerto', kmHome: 47, home: { place: 'Casaescondida', municipality: '22907', province: 'HU' } },
  );

test('the copy texts never name the home', () => {
  const o = job();
  const r = calc(o, { cfg: DEF_CFG, offers: [o] });
  const texts = [cardText(o, r), claimText(o, r), ...leversOf(r).map((lever) => lever.proposal)];
  assert.ok(texts.every((text) => text.length > 0));
  for (const text of texts) assert.doesNotMatch(text, /Casaescondida/);
});

test('neither the terms shared nor a shared offer as read carry a home', () => {
  const o = job();
  assert.doesNotMatch(JSON.stringify(o.terms), /Casaescondida|22907/);
  assert.equal(termsOnly(o).mine.home.place, '');
  const shared = ingestShared({ offer: { id: o.id, schema_version: 10, terms: o.terms }, sharer: { name: 'Ana' } });
  assert.deepEqual(shared?.o.mine.home, { place: '', municipality: '', province: '' });
});
