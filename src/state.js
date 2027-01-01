/** The app's state: settings and preferences, saving them in the browser, and the fields `offers.js` owns. */

import { calc } from './model/calc.js';
import { happenedOf } from './model/happened.js';
import { settle } from './model/settle.js';
import { DEF_CFG, todayISO } from './offer.js';
import { ingestSaved } from './schema.js';
import { UNITS } from './units.js';

/** Storage keys. Changing one abandons what was saved under it; `offers` was renamed for the terms/mine shape (ADR-0007). */
export const KEY = {
  backup: 'cj.copia',
  backupNotice: 'cj.copiaAviso',
  offers: 'cj.ofertas2',
  active: 'cj.active',
  cfg: 'cj.cfg',
  cmpUnit: 'cj.unidadCmp',
  tab: 'cj.tab',
  folds: 'cj.secs',
  /** Road distances already asked, by pair of points. */
  roadKm: 'cj.roadKm',
};

/** localStorage, as JSON; it can be missing or full, so every access may fail quietly. */
export const store = {
  get(key, fallback) {
    try {
      const value = localStorage.getItem(key);
      return value ? JSON.parse(value) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
};

export const state = {
  /** @type {object[]} */
  offers: [],
  activeId: '',
  /** On first run, a placeholder offer is replaced by the template you pick. */
  placeholderId: /** @type {string | null} */ (null),
  firstRun: false,
  config: { ...DEF_CFG },
  /** The Comparar unit: per day by default, the way offers are usually told; per hour is fairer between workdays. */
  cmpUnit: 'day',
  /** Comparar shows the figures of the terms alone (not saved: a way of looking). */
  termsOnly: false,
  /** Comparar ranks the figures agreed in every job, also those finished with a closed record (not saved: a way of looking). */
  agreedOnly: false,
  /** Comparar ranks your offers that were only offers (not worked) too; on by default (not saved: a way of looking). */
  showOfferOnly: true,
  /** Comparar ranks by what you earn alone, without the paro each offer generates (not saved: a way of looking). */
  moneyOnly: false,
  /**
   * Other shepherds' shared offers (ADR-0006). Never saved and never mixed into `offers`. `available`: signed in with
   * sharing on; `viewId`: the one open read-only.
   */
  others: {
    available: false,
    status: /** @type {'idle' | 'loading' | 'ready' | 'error'} */ ('idle'),
    items: /** @type {{ o: any, sharer: any }[]} */ ([]),
    viewId: /** @type {string | null} */ (null),
  },
  /** «Comparar dos»: whether it is on, in which ranking (`scope`) and which offers are picked (not saved: every visit starts without it). */
  pairing: { on: false, scope: /** @type {'compare' | 'others'} */ ('compare'), ids: /** @type {string[]} */ ([]) },
  /** Named collapsibles (data-fold) and whether they are open. */
  folds: /** @type {Record<string, boolean>} */ ({}),
};

/** The offer being shown and edited. The form edits it directly and it is saved on every change. */
export const active = () => state.offers.find((o) => o.id === state.activeId);
/** Your offers, without the first-run placeholder. */
export const offersOf = (s) => s.offers.filter((o) => o.id !== s.placeholderId);
export const myOffers = () => offersOf(state);
/** What the model needs besides an offer: your settings and your other offers. */
export const calcContext = () => ({ cfg: state.config, offers: myOffers() });

/** @type {Map<object, { today: string, r?: ReturnType<typeof calc>, settled?: ReturnType<typeof settle>, happened?: ReturnType<typeof happenedOf> }>} */
const figures = new Map();

/** Forgets the figures of every offer: after a save and at the start of a paint, so no figure outlives its state. */
export const resetFigures = () => figures.clear();

/** The memo of an offer for today: its figures are worked out on first read and kept until `resetFigures`. */
function memoOf(o) {
  const today = todayISO();
  const kept = figures.get(o);
  if (kept?.today === today) return kept;
  const fresh = { today };
  figures.set(o, fresh);
  return fresh;
}

/** Every figure of an offer, with your settings and your other offers. */
export function calcOffer(o) {
  const memo = memoOf(o);
  memo.r ??= calc(o, calcContext());
  return memo.r;
}

/** What an offer's record settles to today (`model/settle.js`). */
export function settleOffer(o) {
  const memo = memoOf(o);
  memo.settled ??= settle(o, o.mine.record, memo.today, calcOffer(o));
  return memo.settled;
}

/** What happened in a job, with what was agreed as its default (`model/happened.js`): null for a job not begun or only an offer. */
export function happenedOffer(o) {
  const memo = memoOf(o);
  if (!('happened' in memo)) memo.happened = happenedOf(o, memo.today, calcOffer(o), settleOffer(o));
  return memo.happened;
}

/** Called after every save of offers or settings (the account sync listens). */
const listeners = new Set();
export const onSave = (fn) => listeners.add(fn);
export const notifySaved = () => {
  resetFigures();
  for (const fn of listeners) fn();
};

export function saveConfig() {
  store.set(KEY.cfg, state.config);
  notifySaved();
}
export function saveFolds() {
  store.set(KEY.folds, state.folds);
}
/** @param {string} tab */
export function saveTab(tab) {
  store.set(KEY.tab, tab);
}
export function saveCmpUnit() {
  store.set(KEY.cmpUnit, state.cmpUnit);
}

/** Reads the settings and preferences saved in this browser; the offers are `offers.start()`. */
export function load() {
  const { cfg: config } = ingestSaved({ offers: [], cfg: store.get(KEY.cfg, null) }, { fallbackCfg: DEF_CFG });
  const unit = store.get(KEY.cmpUnit, 'day');
  resetFigures();
  Object.assign(state, {
    config,
    cmpUnit: UNITS[unit] ? unit : 'day',
    folds: { breakdown: true, ...store.get(KEY.folds, {}) },
  });
}
