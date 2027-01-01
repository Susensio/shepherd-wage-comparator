// The account sync against a fake supabase-js client. Run with `npm run test:unit`.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEF_CFG, DEF_MINE, DEF_TERMS, makeOffer } from '../../src/offer.js';
import { createOffers } from '../../src/offers.js';
import { PAGE_VERSION, SCHEMA_VERSION } from '../../src/schema.js';
import { notifySaved, state as pageState } from '../../src/state.js';
import { createAccount, createAccountLoader } from '../../src/storage/account.js';
import { fakeClient, ME } from './fake-client.js';

const OTHER = '00000000-0000-0000-0000-00000000000b';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const id = (n) => `10000000-0000-0000-0000-00000000000${n}`;

/** An account row as the two tables hold it: the offer and its own figures. */
const accountRow = (n, terms = {}, mine = {}, cmp = true) => [
  { id: id(n), user_id: ME, terms: { ...DEF_TERMS, ...terms } },
  { offer_id: id(n), mine: { ...DEF_MINE, ...mine }, cmp },
];

/** The offers module over a test state; the account never saves through it (`persist` does). */
const offerListOf = (state) => createOffers({ state, store: { get: (_key, fallback) => fallback, set() {} } });

const accountTables = (...rows) => ({ offers: rows.map((r) => r[0]), offer_mine: rows.map((r) => r[1]) });

function setUp({ tables, session, localOffers, synced = ME } = {}) {
  const offers = localOffers ?? [{ ...makeOffer(), id: id(9) }];
  const state = { offers, activeId: offers[0].id, placeholderId: null, firstRun: false, config: { ...DEF_CFG } };
  const memory = new Map(synced ? [['cj.accountUser', synced]] : []);
  const store = { get: (key, fallback) => memory.get(key) ?? fallback, set: (key, value) => memory.set(key, value) };
  const persisted = [];
  const replaced = [];
  const errors = [];
  const statuses = [];
  const fakeAll = fakeClient({ session, tables });
  const account = createAccount({
    client: fakeAll.client,
    state,
    offerList: offerListOf(state),
    store,
    persist: () => persisted.push(state.offers.map((o) => o.id)),
    onReplaced: () => replaced.push(state.offers.map((o) => o.id)),
    onError: (e) => errors.push(e),
    onStatus: (status) => statuses.push(status),
    debounceMs: 5,
  });
  return { account, state, store: memory, persisted, replaced, errors, statuses, ...fakeAll };
}

const ids = (state) => state.offers.map((o) => o.id);

describe('nothing is loaded or called without an account', () => {
  const noBundle = () => assert.fail('the bundle must not load');

  test('with a null config', async () => {
    assert.equal(
      await createAccountLoader({ config: { url: null, anonKey: null }, loadBundle: noBundle }).start(),
      null,
    );
  });

  test('with a config but no saved session', async () => {
    const config = { url: 'https://x.supabase.co', anonKey: 'k' };
    assert.equal(await createAccountLoader({ config, loadBundle: noBundle }).start(), null);
  });

  test('with a saved session the bundle loads and the session is read', async () => {
    globalThis.localStorage = { getItem: (key) => (key === 'cj.session' ? '{"a":1}' : null), setItem() {} };
    try {
      const { client, calls } = fakeClient({ session: null });
      let loaded = 0;
      const loadBundle = async () => {
        loaded++;
        return { createClient: () => client };
      };
      const config = { url: 'https://x.supabase.co', anonKey: 'k' };
      const result = await createAccountLoader({ config, loadBundle }).start();
      assert.equal(loaded, 1);
      assert.equal(result?.user, null);
      assert.deepEqual(calls, []);
    } finally {
      delete globalThis.localStorage;
    }
  });

  test('preload fetches the bundle only for a returning user, and start reuses it', async () => {
    const config = { url: 'https://x.supabase.co', anonKey: 'k' };
    let loaded = 0;
    const loadBundle = async () => {
      loaded++;
      return { createClient: () => fakeClient({ session: null }).client };
    };
    createAccountLoader({ config, loadBundle }).preload();
    assert.equal(loaded, 0);
    globalThis.localStorage = { getItem: (key) => (key === 'cj.session' ? '{"a":1}' : null), setItem() {} };
    try {
      const loader = createAccountLoader({ config, loadBundle });
      loader.preload();
      assert.equal(loaded, 1);
      await loader.start();
      assert.equal(loaded, 1);
    } finally {
      delete globalThis.localStorage;
    }
  });

  test('a client with no session reads and writes nothing', async () => {
    const { account, calls, state } = setUp({ session: null });
    const before = structuredClone(state.offers);
    assert.deepEqual(await account.connect(), { user: null, pending: [] });
    account.changed();
    await account.flush();
    assert.deepEqual(calls, []);
    assert.deepEqual(state.offers, before);
  });
});

describe('sign in', () => {
  test("hands Google's ID token and the raw nonce to Supabase", async () => {
    const { account, fake } = setUp();
    await account.signInWithGoogleToken('jwt', 'raw-nonce');
    assert.deepEqual(fake.idToken, { provider: 'google', token: 'jwt', nonce: 'raw-nonce' });
  });

  test('emails a code with a link back to this page, and checks the code', async () => {
    globalThis.location = { origin: 'https://example.org', pathname: '/app/' };
    try {
      const { account, fake, store } = setUp();
      await account.sendEmailCode('ana@example.com');
      assert.deepEqual(fake.otp, {
        email: 'ana@example.com',
        options: { emailRedirectTo: 'https://example.org/app/' },
      });
      assert.equal(store.get('cj.accountReturn'), true);
      await account.verifyEmailCode('ana@example.com', '123456');
      assert.deepEqual(fake.verified, { email: 'ana@example.com', token: '123456', type: 'email' });
      await assert.rejects(account.verifyEmailCode('ana@example.com', '000000'), /invalid/);
    } finally {
      delete globalThis.location;
    }
  });

  test('goes to Google and comes back to this page', async () => {
    globalThis.location = { origin: 'https://example.org', pathname: '/app/' };
    try {
      const { account, fake, store } = setUp();
      await account.signIn();
      assert.equal(fake.oauth.provider, 'google');
      assert.equal(fake.oauth.options.redirectTo, 'https://example.org/app/');
      assert.equal(store.get('cj.accountReturn'), true);
    } finally {
      delete globalThis.location;
    }
  });

  test("the account's offers and settings replace the browser's", async () => {
    const { account, state, persisted, replaced } = setUp({
      tables: {
        ...accountTables(accountRow(1, { payAmount: 50 }, { name: 'Nube' }, false), accountRow(2)),
        settings: [{ user_id: ME, cfg: { others: 7 } }],
      },
    });
    const { user, pending } = await account.connect();
    assert.equal(user?.id, ME);
    assert.deepEqual(pending, []);
    assert.deepEqual(ids(state), [id(1), id(2)]);
    assert.equal(state.offers[0].terms.payAmount, 50);
    assert.equal(state.offers[0].mine.name, 'Nube');
    assert.equal(state.offers[0].cmp, false);
    assert.equal(state.config.others, 7);
    assert.equal(state.activeId, id(1));
    assert.equal(persisted.length, 1);
    assert.equal(replaced.length, 1);
  });

  test('other users rows in the same tables are not taken', async () => {
    const tables = accountTables(accountRow(1));
    tables.offers.push({ id: id(5), user_id: OTHER, terms: DEF_TERMS });
    const { account, state } = setUp({ tables });
    await account.connect();
    assert.deepEqual(ids(state), [id(1)]);
  });

  test('an empty account starts like a first visit, with a placeholder never written; the settings are uploaded', async () => {
    const { account, state, calls } = setUp();
    await account.connect();
    assert.equal(state.offers.length, 1);
    assert.equal(state.placeholderId, state.offers[0].id);
    assert.equal(state.firstRun, true);
    await account.flush();
    assert.deepEqual(
      calls.map((c) => c.table),
      ['settings'],
    );
  });

  test('known offers keep their place', async () => {
    const { account, state } = setUp({
      localOffers: [
        { ...makeOffer(), id: id(2) },
        { ...makeOffer(), id: id(1) },
      ],
      tables: accountTables(accountRow(1), accountRow(2), accountRow(3)),
    });
    await account.connect();
    assert.deepEqual(ids(state), [id(2), id(1), id(3)]);
  });
});

describe('first sign-in on a browser with offers', () => {
  const local = () => [
    { ...makeOffer({ payAmount: 1 }, { name: 'Vieja' }), id: 'o1abc' },
    { ...makeOffer({ payAmount: 2 }), id: id(7) },
  ];
  const first = () => setUp({ synced: null, localOffers: local(), tables: accountTables(accountRow(1)) });

  test('uploads them without asking, with new uuids, beside the account offers', async () => {
    const { account, state, calls, data, persisted, store } = first();
    state.activeId = 'o1abc';
    assert.deepEqual((await account.connect()).pending, []);

    const after = ids(state);
    assert.equal(after.length, 3);
    assert.ok(after.every((x) => UUID.test(x)));
    assert.ok(!after.includes('o1abc'));
    assert.ok(after.includes(id(7)) && after.includes(id(1)));
    assert.equal(state.activeId, state.offers.find((o) => o.mine.name === 'Vieja')?.id);
    assert.ok(persisted.length >= 1);
    assert.deepEqual(data.offers.map((o) => o.id).sort(), [...after].sort());
    assert.equal(data.offer_mine.find((m) => m.mine.name === 'Vieja')?.offer_id, state.activeId);
    assert.ok(calls.every((c) => c.op === 'upsert'));
    assert.equal(store.get('cj.accountUser'), ME);
  });

  test('a failed upload lists them and leaves the browser offers in place', async () => {
    const { account, state, fake, errors, store } = first();
    fake.failNext = true;
    const result = await account.connect();
    assert.deepEqual(
      result.pending.map((o) => o.mine.name),
      ['Vieja', state.offers[1].mine.name],
    );
    assert.deepEqual(account.pendingOffers(), result.pending);
    assert.equal(errors.length, 1);
    assert.equal(state.offers.length, 2);
    assert.ok(ids(state).includes(id(7)));
    assert.notEqual(store.get('cj.accountUser'), ME);
  });

  test('after a failed upload, retrying keeps them beside the account offers', async () => {
    const { account, state, fake, data } = first();
    fake.failNext = true;
    await account.connect();
    await account.uploadPending();
    assert.equal(state.offers.length, 3);
    assert.deepEqual(data.offers.map((o) => o.id).sort(), ids(state).sort());
    assert.deepEqual(account.pendingOffers(), []);
  });

  test('after a failed upload, discarding them takes the account copy', async () => {
    const { account, state, fake } = first();
    fake.failNext = true;
    await account.connect();
    account.discardPending();
    assert.deepEqual(ids(state), [id(1)]);
  });

  test('offers already in the account are not extra', async () => {
    const { account } = setUp({
      synced: null,
      localOffers: [{ ...makeOffer(), id: id(1) }],
      tables: accountTables(accountRow(1)),
    });
    assert.deepEqual((await account.connect()).pending, []);
  });

  test('a browser that synced before drops offers the account lost', async () => {
    const { account, state } = setUp({ localOffers: local(), tables: accountTables(accountRow(1)) });
    await account.connect();
    assert.deepEqual(ids(state), [id(1)]);
  });
});

describe('the page version gate', () => {
  const tooOld = { app_meta: [{ min_page_version: PAGE_VERSION + 1 }] };
  const tablesWith = (extra) => ({ ...accountTables(accountRow(1), accountRow(2)), ...extra });

  test('a page at or above min_page_version syncs as usual', async () => {
    const { account, state, calls, statuses } = setUp({
      tables: tablesWith({ app_meta: [{ min_page_version: PAGE_VERSION }] }),
    });
    await account.connect();
    state.offers[0].terms.payAmount = 7;
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
    assert.ok(!statuses.includes('outdated'));
  });

  test('on connect a page that is too old reads nothing into the browser and says so', async () => {
    const { account, state, statuses, calls } = setUp({ tables: tablesWith(tooOld) });
    const before = ids(state);
    await account.connect();
    assert.deepEqual(ids(state), before);
    assert.deepEqual(statuses, ['outdated']);
    state.offers[0].terms.payAmount = 7;
    account.changed();
    await account.flush();
    assert.deepEqual(calls, []);
  });

  test('raised while the page is open, the next flush writes nothing and keeps the changes for after the reload', async () => {
    const { account, state, store, calls, data, statuses } = setUp({ tables: tablesWith({}) });
    await account.connect();
    data.app_meta[0].min_page_version = PAGE_VERSION + 1;
    state.offers[1].terms.payAmount = 7;
    await account.flush();
    assert.deepEqual(calls, []);
    assert.deepEqual(statuses, ['outdated']);
    assert.deepEqual(store.get('cj.accountUnsynced').changed, [id(2)]);
    state.offers[0].terms.payAmount = 8;
    account.changed(); // later edits are recorded for the reload, neither written nor timed
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(calls, []);
    assert.deepEqual(statuses, ['outdated']);
    assert.deepEqual(store.get('cj.accountUnsynced').changed.sort(), [id(1), id(2)]);
  });

  test('a reconnect after the minimum was lowered syncs again and reports saved', async () => {
    const { account, state, data, calls, statuses } = setUp({ tables: tablesWith(tooOld) });
    await account.connect();
    assert.deepEqual(statuses, ['outdated']);
    data.app_meta[0].min_page_version = PAGE_VERSION;
    await account.connect();
    state.offers[0].terms.payAmount = 7;
    await account.flush();
    await account.signOut(); // not refused any more
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
  });

  test('a row-less app_meta sets no minimum', async () => {
    const { account, state, calls } = setUp({ tables: tablesWith({ app_meta: [] }) });
    await account.connect();
    state.offers[0].terms.payAmount = 7;
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
  });

  test('a background save that finds the page too old reports outdated, not saved', async () => {
    const { account, state, data, statuses } = setUp({ tables: tablesWith({}) });
    await account.connect();
    data.app_meta[0].min_page_version = PAGE_VERSION + 1;
    state.offers[0].terms.payAmount = 7;
    account.changed();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(statuses.at(-1), 'outdated');
    assert.ok(!statuses.includes('saved'));
  });

  test('signing out is refused while unsaved changes cannot be written', async () => {
    const { account, state, data, fake } = setUp({ tables: tablesWith({}) });
    await account.connect();
    data.app_meta[0].min_page_version = PAGE_VERSION + 1;
    state.offers[0].terms.payAmount = 7;
    await assert.rejects(account.signOut(), /out of date/);
    assert.equal(fake.signedOut, false);
    assert.equal(state.offers[0].terms.payAmount, 7);
  });

  test('signing out is allowed when the page was too old on connect and nothing was recorded', async () => {
    const { account, fake } = setUp({ tables: tablesWith(tooOld) });
    await account.connect();
    await account.signOut();
    assert.equal(fake.signedOut, true);
  });

  test('a project without app_meta yet sets no minimum', async () => {
    const { account, state, calls, fake, statuses } = setUp({ tables: tablesWith({}) });
    fake.selectErrors.app_meta = { code: 'PGRST205', message: 'Could not find the table' };
    await account.connect();
    state.offers[0].terms.payAmount = 7;
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
    assert.ok(!statuses.includes('outdated'));
  });

  test('any other error reading it fails the save, which is retried with the next change', async () => {
    const { account, state, fake, calls } = setUp({ tables: tablesWith({}) });
    await account.connect();
    fake.selectErrors.app_meta = { code: '500', message: 'boom' };
    state.offers[0].terms.payAmount = 7;
    await assert.rejects(account.flush(), { message: 'boom' });
    assert.deepEqual(calls, []);
    delete fake.selectErrors.app_meta;
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
  });
});

describe('saving changes', () => {
  async function connected() {
    const tables = { ...accountTables(accountRow(1), accountRow(2)), settings: [{ user_id: ME, cfg: {} }] };
    const context = setUp({ tables });
    await context.account.connect();
    return context;
  }

  test('only the changed offer is written, with schema_version', async () => {
    const { account, state, calls } = await connected();
    state.offers[1].terms.payAmount = 1200;
    state.offers[1].cmp = false;
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
    const [offers, mine] = calls;
    assert.deepEqual([offers.table, offers.op, mine.table, mine.op], ['offers', 'upsert', 'offer_mine', 'upsert']);
    assert.equal(offers.rows.length, 1);
    assert.equal(offers.rows[0].id, id(2));
    assert.equal(offers.rows[0].user_id, ME);
    assert.equal(offers.rows[0].schema_version, SCHEMA_VERSION);
    assert.equal(offers.rows[0].terms.payAmount, 1200);
    assert.equal(mine.rows[0].cmp, false);
    assert.equal('mine' in offers.rows[0], false);
    assert.equal('terms' in mine.rows[0], false);
  });

  test('the home village goes to the private rows only (ADR-0038)', async () => {
    const { account, state, calls } = await connected();
    state.offers[1].mine.home = { place: 'Casaescondida', municipality: '22907', province: 'HU' };
    await account.flush();
    const [offers, mine] = calls;
    assert.doesNotMatch(JSON.stringify(offers.rows), /Casaescondida|22907|"home"|kmHomeByRoad/);
    assert.equal(mine.rows[0].mine.home.place, 'Casaescondida');
  });

  test('a row of a newer format is read without unknown fields and never written, edited or not', async () => {
    const newer = accountRow(2, { futureTerm: 1 });
    newer[0].schema_version = SCHEMA_VERSION + 1;
    const { account, state, calls, data } = setUp({ tables: accountTables(accountRow(1), newer) });
    await account.connect();
    assert.equal('futureTerm' in state.offers[1].terms, false);
    assert.equal(state.offers[1].schema_version, SCHEMA_VERSION + 1);
    state.offers[1].terms.payAmount = 1;
    state.offers[0].terms.payAmount = 2;
    await account.flush();
    assert.deepEqual(
      calls.filter((c) => c.table === 'offers').flatMap((c) => c.rows.map((r) => r.id)),
      [id(1)],
    );
    assert.equal(data.offers[1].terms.futureTerm, 1);
    await account.signOut(); // would loop forever if a skipped offer stayed "unsynced"
  });

  test('a row of an older format is rewritten in the current one on connect', async () => {
    const older = accountRow(2);
    older[0].schema_version = 1;
    const { account, calls } = setUp({ tables: accountTables(accountRow(1), older) });
    await account.connect();
    await account.flush();
    const [offers] = calls;
    assert.deepEqual(
      offers.rows.map((r) => [r.id, r.schema_version]),
      [[id(2), SCHEMA_VERSION]],
    );
  });

  test('a version 2 row, offerOnly and the village in mine, is rewritten at version 3 with them in the terms', async () => {
    const old = accountRow(2);
    old[0].schema_version = 2;
    for (const key of ['offerOnly', 'place']) delete old[0].terms[key];
    Object.assign(old[1].mine, { offerOnly: true, place: 'Sarvisé' });
    const { account, state, calls } = setUp({ tables: accountTables(accountRow(1), old) });
    await account.connect();
    assert.equal(state.offers[1].terms.offerOnly, true);
    assert.equal(state.offers[1].terms.place, 'Sarvisé');
    await account.flush();
    const [offers, mine] = calls;
    assert.deepEqual(
      offers.rows.map((r) => [r.id, r.schema_version, r.terms.offerOnly, r.terms.place]),
      [[id(2), SCHEMA_VERSION, true, 'Sarvisé']],
    );
    assert.equal('offerOnly' in mine.rows[0].mine, false);
    assert.equal('place' in mine.rows[0].mine, false);
    calls.length = 0;
    await account.flush();
    assert.deepEqual(calls, []);
  });

  test('nothing is written when nothing changed', async () => {
    const { account, calls } = await connected();
    await account.flush();
    assert.deepEqual(calls, []);
  });

  test('a batch of changes is written once, after the pause', async () => {
    const { account, state, calls } = await connected();
    state.offers[0].mine.name = 'a';
    account.changed();
    state.offers[0].mine.name = 'ab';
    account.changed();
    assert.deepEqual(calls, []);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
  });

  test('settings are written when they change', async () => {
    const { account, state, calls } = await connected();
    state.config = { ...state.config, others: 3000 };
    await account.flush();
    assert.deepEqual(
      calls.map((c) => c.table),
      ['settings'],
    );
    assert.equal(calls[0].rows[0].cfg.others, 3000);
    assert.equal(calls[0].rows[0].user_id, ME);
  });

  test('deleting an offer deletes its row', async () => {
    const { account, state, calls, data } = await connected();
    state.offers.splice(0, 1);
    await account.flush();
    assert.deepEqual(calls, [{ table: 'offers', op: 'delete', ids: [id(1)] }]);
    assert.deepEqual(
      data.offers.map((o) => o.id),
      [id(2)],
    );
  });

  test('a new offer is written; one with an old id gets a uuid first', async () => {
    const { account, state, calls } = await connected();
    state.offers.push({ ...makeOffer(), id: 'o9zz' });
    state.activeId = 'o9zz';
    await account.flush();
    const written = calls[0].rows[0].id;
    assert.match(written, UUID);
    assert.equal(state.activeId, written);
    assert.ok(ids(state).includes(written));
  });

  test('a background save reports saving, then saved', async () => {
    const { account, state, statuses } = await connected();
    state.offers[0].terms.payAmount = 5;
    account.changed();
    assert.deepEqual(statuses, ['saving']);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(statuses, ['saving', 'saved']);
  });

  test('a failed write is reported and retried with the next change', async () => {
    const { account, state, calls, errors, statuses, fake } = await connected();
    state.offers[0].terms.payAmount = 5;
    fake.failNext = true;
    account.changed();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(errors.length, 1);
    assert.deepEqual(statuses, ['saving', 'error']);
    assert.deepEqual(calls, []);
    await account.flush();
    assert.equal(calls[0].rows[0].id, id(1));
  });

  test('after sign-out nothing is written', async () => {
    const { account, state, calls, fake } = await connected();
    await account.signOut();
    state.offers[0].terms.payAmount = 9;
    account.changed();
    await account.flush();
    assert.deepEqual(calls, []);
    assert.equal(fake.signedOut, true);
    assert.equal(account.currentUser(), null);
  });
});

describe('signing out', () => {
  test('saves what is pending, clears the browser copy and starts like a first visit, writing nothing after', async () => {
    const { account, state, store, calls, replaced } = setUp({ tables: accountTables(accountRow(1)) });
    await account.connect();
    store.set('cj.ofertas2', 'x');
    store.set('cj.roadKm', { '0,0;1,1': 5 });
    state.config.inKind = false;
    calls.length = 0;
    await account.signOut();
    assert.deepEqual(
      calls.map((c) => c.table),
      ['settings'],
    );
    calls.length = 0;
    assert.equal(state.offers.length, 1);
    assert.equal(state.placeholderId, state.offers[0].id);
    assert.equal(state.firstRun, true);
    assert.equal(state.config.inKind, DEF_CFG.inKind);
    assert.equal(store.get('cj.ofertas2'), null);
    assert.equal(store.get('cj.roadKm'), null);
    assert.equal(store.get('cj.accountUser'), null);
    assert.equal(replaced.length, 2); // connect, then the sign-out
    account.changed();
    await account.flush();
    assert.deepEqual(calls, []);
  });

  test("the next user does not receive the first one's offers", async () => {
    const first = setUp({ tables: accountTables(accountRow(1)) });
    await first.account.connect();
    first.state.offers.push({ ...makeOffer(), id: id(5) }); // not yet in the account: saved by the sign-out
    await first.account.signOut();
    assert.ok(first.data.offers.some((o) => o.id === id(5)));
    assert.ok(!ids(first.state).includes(id(5)));
    const second = fakeClient({ session: { user: { id: OTHER } } });
    const account = createAccount({
      client: second.client,
      state: first.state,
      offerList: offerListOf(first.state),
      store: first.store,
      persist: () => {},
      debounceMs: 5,
    });
    const result = await account.connect();
    assert.deepEqual(result.pending, []);
    assert.deepEqual(
      second.calls.filter((c) => c.op !== 'select'),
      [],
    );
    assert.deepEqual(second.data.offers, []);
  });
});

describe('an edit made while the sign-out request runs', () => {
  test('is lost: the browser copy is cleared all the same', async () => {
    const { account, state, client, fake, store } = setUp({ tables: accountTables(accountRow(1)) });
    await account.connect();
    let release = () => {};
    let started = () => {};
    const requested = new Promise((resolve) => {
      started = resolve;
    });
    client.auth.signOut = async () => {
      started();
      await new Promise((resolve) => {
        release = resolve;
      });
      fake.signedOut = true;
      return { error: null };
    };
    const signingOut = account.signOut();
    await requested; // the flush before it is done
    state.offers[0].terms.payAmount = 42;
    account.changed();
    release();
    await signingOut;
    assert.equal(fake.signedOut, true);
    assert.equal(account.currentUser(), null);
    assert.notEqual(state.offers[0].terms.payAmount, 42);
    assert.equal(state.offers.length, 1);
    assert.equal(state.placeholderId, state.offers[0].id);
    assert.equal(state.firstRun, true);
    assert.equal(store.get('cj.accountUnsynced'), null);
  });

  test('made while the flush before it writes is flushed too', async () => {
    const { account, state, client, calls } = setUp({ tables: accountTables(accountRow(1)) });
    await account.connect();
    calls.length = 0;
    state.offers[0].terms.payAmount = 5;
    const from = client.from;
    let edited = false;
    client.from = (table) => {
      if (table === 'offers' && !edited) {
        edited = true;
        state.offers[0].terms.payAmount = 6;
      }
      return from(table);
    };
    await account.signOut();
    const written = calls.filter((c) => c.table === 'offers').map((c) => c.rows[0].terms.payAmount);
    assert.deepEqual(written, [5, 6]);
  });
});

describe('signing out, when it cannot', () => {
  test('a failed save keeps the session, the offers and the saving', async () => {
    const { account, state, fake, calls, statuses, errors } = setUp({ tables: accountTables(accountRow(1)) });
    await account.connect();
    state.offers[0].terms.payAmount = 7;
    fake.failNext = true;
    await assert.rejects(account.signOut(), /network/);
    assert.equal(fake.signedOut, false);
    assert.equal(account.currentUser()?.id, ME);
    assert.equal(state.offers[0].terms.payAmount, 7);
    assert.equal(statuses.at(-1), 'error');
    assert.deepEqual(errors, []);
    await account.flush(); // still syncing
    assert.equal(calls.find((c) => c.table === 'offers').rows[0].terms.payAmount, 7);
  });

  test('a failed sign-out leaves the page as it was, still saving', async () => {
    const { account, state, fake, client, calls, store } = setUp({ tables: accountTables(accountRow(1)) });
    await account.connect();
    const real = client.auth.signOut;
    client.auth.signOut = async () => ({ error: new Error('offline') });
    await assert.rejects(account.signOut(), /offline/);
    client.auth.signOut = real;
    assert.equal(account.currentUser()?.id, ME);
    assert.equal(store.get('cj.accountUser'), ME);
    assert.equal(ids(state)[0], id(1));
    assert.equal(fake.signedOut, false);
    state.offers[0].terms.payAmount = 3;
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').length, 1);
  });
});

describe('changes that have not reached the account', () => {
  /** A second page load on the same browser: same storage and offers, a client that may differ. */
  const reload = (first, tables) => {
    const next = fakeClient({ tables });
    const state = JSON.parse(JSON.stringify(first.state));
    const account = createAccount({
      client: next.client,
      state,
      offerList: offerListOf(state),
      store: {
        get: (key, fallback) => first.store.get(key) ?? fallback,
        set: (key, value) => first.store.set(key, value),
      },
      persist: () => {},
      debounceMs: 5,
    });
    return { account, state, ...next };
  };

  test('an edit made during a write is written next time', async () => {
    const { account, state, client, calls } = setUp({ tables: accountTables(accountRow(1)) });
    await account.connect();
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const from = client.from;
    client.from = (table) => {
      const query = from(table);
      if (table !== 'offer_mine') return query;
      const run = query.run.bind(query);
      query.run = () => gate.then(run);
      return query;
    };
    state.offers[0].terms.payAmount = 1;
    const writing = account.flush();
    await new Promise((resolve) => setTimeout(resolve, 5));
    state.offers[0].terms.payAmount = 2; // while the request is out
    release();
    await writing;
    assert.equal(calls[0].rows[0].terms.payAmount, 1);
    await account.flush();
    assert.equal(calls.filter((c) => c.table === 'offers').at(-1).rows[0].terms.payAmount, 2);
  });

  test('offline edits survive a reload and reach the account', async () => {
    const first = setUp({ tables: accountTables(accountRow(1), accountRow(2)) });
    await first.account.connect();
    first.state.offers[0].terms.payAmount = 11;
    first.state.offers.push({ ...makeOffer(), id: id(3) });
    first.state.config = { ...first.state.config, others: 500 };
    first.fake.failNext = true;
    first.account.changed();
    await new Promise((resolve) => setTimeout(resolve, 30)); // the save fails
    const accountNow = {
      offers: structuredClone(first.data.offers),
      offer_mine: structuredClone(first.data.offer_mine),
      settings: [{ user_id: ME, cfg: {} }],
    };
    const second = reload(first, accountNow);
    await second.account.connect();
    assert.equal(second.state.offers.find((o) => o.id === id(1)).terms.payAmount, 11);
    assert.deepEqual(ids(second.state).sort(), [id(1), id(2), id(3)]);
    assert.equal(second.state.config.others, 500);
    assert.deepEqual(second.data.offers.map((o) => o.id).sort(), [id(1), id(2), id(3)]);
    assert.equal(second.data.offers.find((o) => o.id === id(1)).terms.payAmount, 11);
    assert.equal(second.data.settings[0].cfg.others, 500);
    assert.equal(first.store.get('cj.accountUnsynced'), null);
  });

  test('a deletion made offline is applied to the account', async () => {
    const first = setUp({ tables: accountTables(accountRow(1), accountRow(2)) });
    await first.account.connect();
    first.state.offers.splice(0, 1);
    first.fake.failNext = true;
    first.account.changed();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = reload(first, {
      offers: structuredClone(first.data.offers),
      offer_mine: structuredClone(first.data.offer_mine),
    });
    await second.account.connect();
    assert.deepEqual(ids(second.state), [id(2)]);
    assert.deepEqual(
      second.data.offers.map((o) => o.id),
      [id(2)],
    );
  });

  test('an account change made elsewhere is kept where nothing was edited here', async () => {
    const first = setUp({ tables: accountTables(accountRow(1), accountRow(2)) });
    await first.account.connect();
    first.state.offers[0].terms.payAmount = 11;
    first.fake.failNext = true;
    first.account.changed();
    await new Promise((resolve) => setTimeout(resolve, 30));
    const elsewhere = accountTables(accountRow(1), accountRow(2, { payAmount: 99 }));
    const second = reload(first, elsewhere);
    await second.account.connect();
    assert.equal(second.state.offers.find((o) => o.id === id(2)).terms.payAmount, 99);
    assert.equal(second.state.offers.find((o) => o.id === id(1)).terms.payAmount, 11);
  });
});

describe('changes made on the page before the account connects', () => {
  const config = { url: 'https://x.supabase.co', anonKey: 'k' };

  /**
   * A signed-in returning visit whose bundle is still loading: three offers cached and in the account. `inWindow`
   * runs on the page state before the bundle arrives; `start` then resolves with the page and the fake account.
   */
  async function visit(inWindow) {
    const memory = new Map([
      ['cj.session', '{"a":1}'],
      ['cj.accountUser', ME],
    ]);
    globalThis.localStorage = {
      getItem: (key) => (memory.has(key) ? JSON.stringify(memory.get(key)) : null),
      setItem: (key, value) => memory.set(key, JSON.parse(value)),
    };
    const kept = { offers: pageState.offers, config: pageState.config, activeId: pageState.activeId };
    try {
      const local = [1, 2, 3].map((n) => ({ ...makeOffer(), id: id(n) }));
      Object.assign(pageState, { offers: local, activeId: id(1), placeholderId: null, config: { ...DEF_CFG } });
      const fake = fakeClient({ tables: { ...accountTables(accountRow(1), accountRow(2), accountRow(3)) } });
      let release = () => {};
      const bundle = new Promise((resolve) => {
        release = resolve;
      });
      const loadBundle = () => bundle.then(() => ({ createClient: () => fake.client }));
      const started = createAccountLoader({ config, loadBundle }).start();
      inWindow(pageState);
      notifySaved();
      release();
      await started;
      return { ...fake, page: structuredClone({ offers: pageState.offers, config: pageState.config }), memory };
    } finally {
      Object.assign(pageState, kept);
      delete globalThis.localStorage;
    }
  }
  const accountIds = (data) => data.offers.map((o) => o.id).sort();

  // One visit for all the checks: every account the page creates listens to the page's saves for good.
  let visit1;
  const visited = () => {
    visit1 ??= visit((s) => {
      s.offers[0].terms.payAmount = 777;
      s.offers.push({ ...makeOffer(), id: id(4) });
      s.offers.splice(2, 1); // offer 3
      s.config = { ...s.config, others: 500 };
    });
    return visit1;
  };

  test('an edit is kept over the account copy and written', async () => {
    const { page, data } = await visited();
    assert.equal(page.offers.find((o) => o.id === id(1)).terms.payAmount, 777);
    assert.equal(data.offers.find((o) => o.id === id(1)).terms.payAmount, 777);
  });

  test('a new offer is kept and uploaded', async () => {
    const { page, data } = await visited();
    assert.ok(page.offers.some((o) => o.id === id(4)));
    assert.ok(accountIds(data).includes(id(4)));
  });

  test('a deletion stays and reaches the account', async () => {
    const { page, data } = await visited();
    assert.ok(!page.offers.some((o) => o.id === id(3)));
    assert.ok(!accountIds(data).includes(id(3)));
  });

  test('a change of settings is kept and written', async () => {
    const { page, data } = await visited();
    assert.equal(page.config.others, 500);
    assert.equal(data.settings[0].cfg.others, 500);
  });

  test('nothing is left recorded once connected', async () => {
    const { memory } = await visited();
    assert.equal(memory.get('cj.accountUnsynced') ?? null, null);
  });
});

describe('other users and the profile', () => {
  const tables = () => ({
    ...accountTables(accountRow(1)),
    profiles: [
      { user_id: ME, name: 'Yo', email: 'yo@example.com', phone: null, sharing: true },
      { user_id: OTHER, name: 'Ana', email: 'ana@example.com', phone: '600', sharing: true },
    ],
  });

  test('shared offers come as { id, terms, schema_version } with the sharer', async () => {
    const t = tables();
    t.offers.push({ id: id(5), user_id: OTHER, terms: { payAmount: 80 }, schema_version: 2 });
    t.offer_mine.push({ offer_id: id(5), mine: { name: 'privado' }, cmp: true });
    const { account } = setUp({ tables: t });
    await account.connect();
    const shared = await account.sharedOffers();
    assert.equal(shared.length, 1);
    assert.deepEqual(shared[0].offer, { id: id(5), terms: { payAmount: 80 }, schema_version: 2 });
    assert.equal('mine' in shared[0].offer, false);
    assert.deepEqual(shared[0].sharer, { user_id: OTHER, name: 'Ana', email: 'ana@example.com', phone: '600' });
  });

  test('reads and updates only the allowed profile fields', async () => {
    const { account, data } = setUp({ tables: tables() });
    await account.connect();
    assert.equal((await account.profile()).name, 'Yo');
    const updated = await account.updateProfile({ phone: '611', sharing: false, user_id: OTHER, junk: 1 });
    assert.equal(updated.phone, '611');
    const mine = data.profiles.find((p) => p.user_id === ME);
    assert.equal(mine.sharing, false);
    assert.equal('junk' in mine, false);
    assert.equal(data.profiles.find((p) => p.user_id === OTHER).phone, '600');
  });

  test('deleting the account calls the server function, signs out and clears the browser copy', async () => {
    const { account, fake, state, store } = setUp({ tables: tables() });
    await account.connect();
    store.set('cj.ofertas2', 'x');
    state.config.inKind = false;
    await account.deleteAccount();
    assert.deepEqual(fake.rpc, ['delete_my_account']);
    assert.equal(fake.signedOut, true);
    assert.equal(state.offers.length, 1);
    assert.equal(state.placeholderId, state.offers[0].id);
    assert.equal(state.firstRun, true);
    assert.equal(state.config.inKind, DEF_CFG.inKind);
    assert.equal(store.get('cj.ofertas2'), null);
  });
});
