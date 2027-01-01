/**
 * The saved format: its version, the upgraders between versions, and the one way in for everything read from the
 * browser, a backup, the account or another shepherd (docs/model.md, «Saved format»).
 */

import {
  DEF_CFG,
  DEF_MINE,
  DEF_TERMS,
  defaultVacation,
  emptyClaim,
  emptyHome,
  emptyParties,
  emptyRecord,
  newId,
} from './offer.js';
import { toAnswerable } from './pay-answers.js';

/**
 * Version of the format written to the account and to backups; other users' pages read shared rows (ADR-0006).
 * Raise it only with a database migration that rewrites the rows and an `upgrade` entry for the old version.
 */
export const SCHEMA_VERSION = 10;

/**
 * Version of this page's code, compared with the database's `min_page_version`: raise it by hand when a change makes
 * older pages unsafe to write (a new `SCHEMA_VERSION`, a changed meaning of a field), and raise the database's in the
 * same release.
 */
export const PAGE_VERSION = 9;

/** Keys that are in neither DEF_MINE nor DEF_TERMS are legacy and dropped (`vacationAuto` is a flag set at runtime, so it stays). */
const TERM_KEYS = new Set([...Object.keys(DEF_TERMS), 'vacationAuto']);
/** Own figures of version 1 that are terms from version 3 on: `fromFlat` must still sort them. */
const FORMER_MINE_KEYS = new Set(['offerOnly', 'place']);
const MINE_KEYS = new Set(Object.keys(DEF_MINE));
const CFG_KEYS = new Set(Object.keys(DEF_CFG));

const isCurrentShape = (saved) => typeof saved.terms === 'object' && saved.terms !== null;

/** An offer with every field at the top level, split into terms and own figures; one already split is returned as it is. */
function fromFlat(saved) {
  if (isCurrentShape(saved)) return saved;
  const { id, cmp, ...fields } = saved;
  const terms = {};
  const mine = {};
  for (const [key, value] of Object.entries(fields)) {
    if (MINE_KEYS.has(key) || FORMER_MINE_KEYS.has(key)) mine[key] = value;
    else if (TERM_KEYS.has(key)) terms[key] = value;
  }
  return { id, cmp, terms, mine };
}

/**
 * Settings that were once editable and are now read from law.js, and `unemployment` (removed by ADR-0022). Saved values
 * are dropped so they are not re-saved.
 */
const FORMER_LAW_KEYS = ['ssPct', 'ssEmp', 'annualHours', 'overnightPct', 'vacationDaysPerYear', 'unemployment'];

const withoutLawFigures = (cfg) =>
  Object.fromEntries(Object.entries(cfg).filter(([key]) => !FORMER_LAW_KEYS.includes(key)));

/**
 * `upgrade[n]` turns version n into n + 1; `offer` and `cfg` are each optional. Versions:
 * 1: offers with every field at the top level (before ADR-0007; backups made before 30 October 2026); settings that
 *    may hold figures that now come from law.js.
 * 2: offers as `{ id, cmp, terms, mine }`; settings without those figures. `offerOnly` and the village (`place`) in
 *    `mine`; `offerOnly` moved there from `terms` on 30 October 2026 (ADR-0017) without a version bump, so it may be
 *    in either, and `mine`'s wins.
 * 3: `offerOnly` and `place` in `terms`, shared (ADR-0028). The migration of 4 November 2026 rewrote every account row.
 * 4: `contract: 'selfEmployed'` and `terms.vatIncluded` (ADR-0029). Nothing saved changes shape: the default fills
 *    `vatIncluded`, so the upgrader is the identity; the version keeps pages that do not know the contract from writing.
 * 5: `mine.record`, what happened (days by month, payments received; ADR-0032). The migration of 12 November 2026 gave
 *    every account row an empty one.
 * 6: how and when a job ended (`record.end`), the start confirmed (`record.started`), the parties (`mine.parties`),
 *    `closedAt` on a month, `record.evidence`, `record.nothingPaid` (gone in 8), `record.sick` (a leave that does not end the job),
 *    `record.recall` (called back for a season or not) and the claim steps done (`mine.claim`; ADR-0034).
 *    All optional. The migration of 14 November 2026 gave every account row empty parties and claim.
 * 7: `record.complete = { date }`, the record closed by the shepherd (every cobro recorded). Optional; the upgrader is the
 *    identity and the version keeps pages that do not know the field from writing (migration of 15 November 2026).
 * 8: `record.paid` (`asAgreed` | `none`; absent: unknown) replaces `record.nothingPaid`; a month may hold `count`
 *    (`{ work, off, sick }`) instead of per-day marks; a cobro may be `approx` (ADR-0035). The migration of 15 November
 *    2026 rewrote every account row's `nothingPaid`; `normalizeRecord` keeps unknown fields, so `upgrade[7]` deletes it.
 * 9: `record.expecting = { by? }`, the shepherd said a cobro is still expected (with the date it was promised), the
 *    counterpart of `record.complete`: none is expected. Optional; the upgrader is the identity and the version keeps pages
 *    that do not know the field from writing (migration of 17 November 2026).
 * 10: `mine.home = { place, municipality, province }`, the shepherd's home village for the job, and `mine.kmHomeByRoad`,
 *    `kmHome` worked out by road and not typed (ADR-0038). Both optional (absent: no home, typed); the upgrader is the
 *    identity and the version keeps pages that do not know the fields from writing (migration of 1 January 2027).
 */
export const upgrade = {
  1: { offer: fromFlat, cfg: withoutLawFigures },
  2: { offer: ownToTerms },
  3: { offer: (offer) => offer },
  4: { offer: withRecord },
  5: { offer: withClaim },
  6: { offer: (offer) => offer },
  7: { offer: withPaid },
  8: { offer: (offer) => offer },
  9: { offer: (offer) => offer },
};

/** Version 2 to 3: `offerOnly` and `place` move from `mine` to `terms` (ADR-0028). */
function ownToTerms(offer) {
  const { offerOnly, place, ...mine } = offer.mine ?? {};
  const terms = { ...offer.terms };
  if (offerOnly !== undefined) terms.offerOnly = offerOnly;
  if (place !== undefined) terms.place = place;
  return { ...offer, terms, mine };
}

/** Version 4 to 5: an empty `record` in `mine` where there is none; nothing else is touched. */
function withRecord(offer) {
  const mine = offer.mine ?? {};
  return { ...offer, mine: { ...mine, record: mine.record ?? emptyRecord() } };
}

/** Version 5 to 6: empty parties and claim where there are none; nothing else is touched. */
function withClaim(offer) {
  const mine = offer.mine ?? {};
  return { ...offer, mine: { ...mine, parties: mine.parties ?? emptyParties(), claim: mine.claim ?? emptyClaim() } };
}

/** Version 7 to 8: `nothingPaid: true` becomes `paid: 'none'`, and the old field goes whatever it held. */
function withPaid(offer) {
  const record = offer.mine?.record;
  if (!isObject(record) || !('nothingPaid' in record)) return offer;
  const { nothingPaid, ...rest } = record;
  return { ...offer, mine: { ...offer.mine, record: { ...rest, ...(nothingPaid === true ? { paid: 'none' } : {}) } } };
}

const DAY_KINDS = new Set(['work', 'off', 'sick']);
const PAYMENT_WAYS = new Set(['payroll', 'cash']);
const END_HOWS = new Set(['agreed', 'dismissed', 'quit']);
const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const isIsoDate = (x) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);

const KNOWN_RECORD_KEYS = [
  'months',
  'payments',
  'end',
  'started',
  'paid',
  'complete',
  'expecting',
  'sick',
  'recall',
  'evidence',
];

/** The fields of `saved` this page does not know, copied: what a newer page wrote there stays when this one writes back. */
const unknownOf = (saved, known) =>
  structuredClone(Object.fromEntries(Object.entries(saved).filter(([key]) => !known.includes(key))));

/** A month's counts of days by kind, whole numbers from 0 to 31; a missing or bad kind is 0. */
const countOf = (saved) =>
  Object.fromEntries(
    [...DAY_KINDS].map((kind) => [
      kind,
      Number.isInteger(saved[kind]) && saved[kind] >= 0 && saved[kind] <= 31 ? saved[kind] : 0,
    ]),
  );

/**
 * A saved record, clean: a day whose kind is unknown, a payment with a non-finite amount or an unknown way, and months
 * that are not `YYYY-MM` are dropped; a payment without an id gets one. Fields this page does not know are kept, in the
 * record and in its months, payments, end, start, completion, leave and notes, for a newer page's data to survive a
 * write from this one. Always a new object, never the input's or the default.
 */
export function normalizeRecord(saved) {
  const record = emptyRecord();
  if (!isObject(saved)) return record;
  for (const [key, month] of Object.entries(isObject(saved.months) ? saved.months : {})) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(key) || !isObject(month)) continue;
    const days = Object.fromEntries(
      Object.entries(isObject(month.days) ? month.days : {}).filter(
        ([day, kind]) => /^(0[1-9]|[12]\d|3[01])$/.test(day) && DAY_KINDS.has(kind),
      ),
    );
    record.months[key] = {
      ...unknownOf(month, ['closed', 'closedAt', 'days', 'count']),
      closed: month.closed === true,
      days,
    };
    // one encoding per month: marks of single days win over counts
    if (!Object.keys(days).length && isObject(month.count)) record.months[key].count = countOf(month.count);
    if (isIsoDate(month.closedAt)) record.months[key].closedAt = month.closedAt;
  }
  for (const p of Array.isArray(saved.payments) ? saved.payments : []) {
    if (!isObject(p) || !PAYMENT_WAYS.has(p.via) || typeof p.amount !== 'number' || !Number.isFinite(p.amount))
      continue;
    if (typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) continue;
    const payment = {
      ...unknownOf(p, ['id', 'date', 'amount', 'via', 'note', 'approx']),
      id: typeof p.id === 'string' && p.id ? p.id : newId(),
      date: p.date,
      amount: p.amount,
      via: p.via,
      ...(typeof p.note === 'string' && p.note ? { note: p.note } : {}),
      ...(p.approx === true ? { approx: true } : {}),
    };
    record.payments.push(payment);
  }
  if (isObject(saved.end) && END_HOWS.has(saved.end.how) && isIsoDate(saved.end.date))
    record.end = { ...unknownOf(saved.end, ['how', 'date']), how: saved.end.how, date: saved.end.date };
  if (isObject(saved.started) && isIsoDate(saved.started.date))
    record.started = { ...unknownOf(saved.started, ['date']), date: saved.started.date };
  if (saved.paid === 'asAgreed' || saved.paid === 'none') record.paid = saved.paid;
  if (isObject(saved.complete) && isIsoDate(saved.complete.date))
    record.complete = { ...unknownOf(saved.complete, ['date']), date: saved.complete.date };
  if (isObject(saved.expecting))
    record.expecting = {
      ...unknownOf(saved.expecting, ['by']),
      ...(isIsoDate(saved.expecting.by) ? { by: saved.expecting.by } : {}),
    };
  if (isObject(saved.sick) && isIsoDate(saved.sick.from))
    record.sick = {
      ...unknownOf(saved.sick, ['from', 'to']),
      from: saved.sick.from,
      ...(isIsoDate(saved.sick.to) ? { to: saved.sick.to } : {}),
    };
  if (isObject(saved.recall)) {
    const recall = Object.fromEntries(
      Object.entries(saved.recall).filter(
        ([year, answer]) => /^\d{4}$/.test(year) && (answer === 'yes' || answer === 'no'),
      ),
    );
    if (Object.keys(recall).length) record.recall = recall;
  }
  const notes = (Array.isArray(saved.evidence) ? saved.evidence : []).filter(
    (x) => isObject(x) && isIsoDate(x.date) && typeof x.text === 'string' && x.text.trim(),
  );
  if (notes.length)
    record.evidence = notes.map((x) => ({ ...unknownOf(x, ['date', 'text']), date: x.date, text: x.text }));
  return { ...unknownOf(saved, KNOWN_RECORD_KEYS), ...record };
}

/** Saved parties, clean: strings only; the tax id and the pastor's name only when they hold something. */
export function normalizeParties(saved) {
  const parties = emptyParties();
  if (!isObject(saved)) return parties;
  if (typeof saved.employerName === 'string') parties.employerName = saved.employerName;
  if (typeof saved.employerId === 'string' && saved.employerId) parties.employerId = saved.employerId;
  if (typeof saved.workerName === 'string' && saved.workerName) parties.workerName = saved.workerName;
  return parties;
}

/** A saved home village, clean: strings only. */
export function normalizeHome(saved) {
  const home = emptyHome();
  if (!isObject(saved)) return home;
  for (const key of Object.keys(home)) if (typeof saved[key] === 'string') home[key] = saved[key];
  return home;
}

/** Saved claim steps, clean: a step needs a date of when it was done; its note is kept when it is text. Step ids are not judged. */
export function normalizeClaim(saved) {
  const claim = emptyClaim();
  for (const [id, step] of Object.entries(isObject(saved?.steps) ? saved.steps : {})) {
    if (!isObject(step) || !isIsoDate(step.done)) continue;
    claim.steps[id] = {
      done: step.done,
      ...(typeof step.note === 'string' && step.note ? { note: step.note } : {}),
      ...(isIsoDate(step.promise) ? { promise: step.promise } : {}),
    };
  }
  return claim;
}

const pick = (object, keys) => Object.fromEntries(Object.entries(object ?? {}).filter(([key]) => keys.has(key)));

/**
 * A saved offer, complete. Fields the page does not know are kept, so a write does not lose what a newer page added
 * without raising the version.
 */
export const normalizeOffer = (saved) => ({
  ...saved,
  terms: { ...DEF_TERMS, ...saved.terms },
  mine: {
    ...DEF_MINE,
    ...saved.mine,
    home: normalizeHome(saved.mine?.home),
    record: normalizeRecord(saved.mine?.record),
    parties: normalizeParties(saved.mine?.parties),
    claim: normalizeClaim(saved.mine?.claim),
  },
});

/**
 * What version a saved offer is in: its own stamp (account rows have one), else its bundle's (backups), else what its
 * shape says, since browser copies were never stamped.
 */
function offerVersion(row, bundleVersion) {
  if (Number.isInteger(row.schema_version)) return row.schema_version;
  if (Number.isInteger(bundleVersion)) return bundleVersion;
  // Read as 2 even when written as 3: the 2-to-3 upgrade leaves an offer already in version 3 as it is
  return isCurrentShape(row) ? 2 : 1;
}

/**
 * One saved offer through the chain to today's shape, or null if it is not an offer. From a newer version it is read
 * without the fields this page does not know, and keeps that version in `schema_version`: such an offer is never
 * written back (the account skips it), because a write would cut what the newer page put there.
 */
function upgradeOffer(row, bundleVersion) {
  if (!row || typeof row !== 'object' || typeof row.id !== 'string') return null;
  const version = offerVersion(row, bundleVersion);
  if (version > SCHEMA_VERSION) {
    const known = { id: row.id, cmp: row.cmp, terms: pick(row.terms, TERM_KEYS), mine: pick(row.mine, MINE_KEYS) };
    return { ...normalizeOffer(known), schema_version: version };
  }
  let offer = row;
  for (let v = version; v < SCHEMA_VERSION; v++) if (upgrade[v]?.offer) offer = upgrade[v].offer(offer);
  const { schema_version: _stamp, ...current } = offer;
  return normalizeOffer(current);
}

/** Settings through the chain; those of a newer version are read without the keys this page does not know. */
function upgradeCfg(cfg, version) {
  if (version > SCHEMA_VERSION) return { ...DEF_CFG, ...pick(cfg, CFG_KEYS) };
  let upgraded = cfg;
  for (let v = version; v < SCHEMA_VERSION; v++) if (upgrade[v]?.cfg) upgraded = upgrade[v].cfg(upgraded);
  return { ...DEF_CFG, ...upgraded };
}

/**
 * `{ offers, cfg }` from a saved bundle (browser, backup or account), completed with defaults.
 * `fallbackCfg` (the caller's current settings) is the base when the bundle has none. The input is not touched.
 * Offers and settings go through the upgrade chain; then pay shapes the form's questions cannot say are converted,
 * once, here: the figures are worked out with these settings and the other offers.
 * @param {{ offers?: any[], cfg?: any, schema_version?: number }} data `schema_version`: of a backup; without one, each offer's own stamp or shape tells
 * @param {{ fallbackCfg: any }} options
 */
export function ingestSaved(data, { fallbackCfg }) {
  const offers = (data.offers ?? []).map((row) => upgradeOffer(row, data.schema_version)).filter(Boolean);
  // Settings have no stamp in the account: the oldest version is assumed, and the steps can run on newer data.
  const cfg = data.cfg ? upgradeCfg(data.cfg, data.schema_version ?? 1) : { ...fallbackCfg };
  for (const offer of offers) toAnswerable(offer, { cfg, offers });
  return { offers, cfg };
}

/**
 * Another shepherd's shared offer as `{ o, sharer }`, or null if it has no terms. Missing fields take today's defaults
 * and unknown ones (a newer `schema_version`) are dropped. It has no `mine`: the only own figure is the
 * name, which is the sharer's, since the terms have none. Never saved.
 */
export function ingestShared({ offer, sharer }) {
  if (typeof offer?.terms !== 'object' || offer.terms === null) return null;
  const upgraded = upgradeOffer({ id: offer.id, schema_version: offer.schema_version, terms: offer.terms, mine: {} });
  if (!upgraded) return null;
  const { schema_version: _newer, ...o } = upgraded;
  o.mine = {
    ...DEF_MINE,
    name: sharer?.name || 'Otro pastor',
    home: emptyHome(),
    record: emptyRecord(),
    parties: emptyParties(),
    claim: emptyClaim(),
  };
  defaultVacation(o.terms);
  return { o, sharer: sharer ?? {} };
}
