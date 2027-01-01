/** The list of offers: the active one, the first-visit placeholder, and saving them. Callers ask for transitions; none sets these fields itself. */

import * as record from './model/record.js';
import { defaultVacation, makeOffer, newId, sideOf, todayISO } from './offer.js';
import { ingestSaved } from './schema.js';
import { KEY, notifySaved, offersOf, resetFigures, state, store } from './state.js';

/**
 * @param {object} deps
 * @param {typeof state} deps.state
 * @param {{ get(key: string, fallback: any): any, set(key: string, value: any): void }} deps.store
 * @param {() => void} [deps.notify] called after every save of offers (the account sync listens)
 */
export function createOffers({ state, store, notify = () => {} }) {
  let persistRequested = false;
  /** A step is being changed: edits stay in memory until `release(true)`, so cancelling leaves nothing saved or synced. */
  let held = false;

  /** Writes the offers and the active id, and tells the listeners. */
  function save() {
    if (held) return;
    store.set(KEY.offers, state.offers);
    store.set(KEY.active, state.activeId);
    notify();
    // Ask the browser not to delete them when short of space
    if (!persistRequested && !state.placeholderId) {
      persistRequested = true;
      globalThis.navigator?.storage?.persist?.().catch(() => {});
    }
  }

  /** Starts keeping edits in memory. */
  function hold() {
    held = true;
  }

  /** Stops keeping them; `keep` saves what was changed, else the caller has put it back and nothing is written. */
  function release(keep) {
    held = false;
    if (keep) save();
  }

  /** Runs a transition of the offer's record and saves if it changed something. Returns what the transition returned. */
  function edit(offer, transition) {
    const result = transition(offer.mine.record);
    if (result) save();
    return result;
  }

  /** Runs a transition of the offer itself (its parties, its claim steps) and saves if it changed something. */
  function change(transition) {
    const result = transition();
    if (result) save();
    return result;
  }

  /** The record's edits (`model/record.js`), saved. */
  const recording = {
    toggleDay: (offer, span, day) => edit(offer, (r) => record.toggleDay(offer, r, span, day)),
    closeMonth: (offer, span) => edit(offer, (r) => record.closeMonth(offer, r, span, todayISO())),
    reopenMonth: (offer, key) => edit(offer, (r) => record.reopenMonth(r, key)),
    completeRecord: (offer) => edit(offer, (r) => record.completeRecord(r, todayISO())),
    expectPayment: (offer, by) => edit(offer, (r) => record.expectPayment(r, by)),
    clearExpectation: (offer) => edit(offer, (r) => record.clearExpectation(r)),
    addPayment: (offer, payment) => edit(offer, (r) => record.addPayment(r, payment)),
    updatePayment: (offer, id, fields) => edit(offer, (r) => record.updatePayment(r, id, fields)),
    removePayment: (offer, id) => edit(offer, (r) => record.removePayment(r, id)),
    confirmStart: (offer, date) => edit(offer, (r) => record.confirmStart(r, date)),
    setEnd: (offer, end) => edit(offer, (r) => record.setEnd(r, end)),
    startSick: (offer, from) => edit(offer, (r) => record.startSick(r, from, todayISO())),
    endSick: (offer, to) => edit(offer, (r) => record.endSick(r, to)),
    answerRecall: (offer, year, answer) => edit(offer, (r) => record.answerRecall(r, year, answer)),
    clearEnd: (offer) => edit(offer, (r) => record.clearEnd(r)),
    setPaid: (offer, paid) => edit(offer, (r) => record.setPaid(r, paid, todayISO())),
    enterTotalDays: (offer, months, total) => edit(offer, (r) => record.enterTotalDays(r, months, total)),
    addEvidence: (offer, note) => edit(offer, (r) => record.addEvidence(r, note)),
    removeEvidence: (offer, index) => edit(offer, (r) => record.removeEvidence(r, index)),
    setParties: (offer, parties) => change(() => record.setParties(offer, parties)),
    markStep: (offer, id, mark) => change(() => record.markStep(offer, id, mark)),
    setPromise: (offer, date) => change(() => record.setPromise(offer, date, todayISO())),
    unmarkStep: (offer, id) => change(() => record.unmarkStep(offer, id)),
  };

  /**
   * The edits of an offer's own fields (`terms` and `mine`). They do not save: the caller saves with `save` or
   * `commit`, once its edit is whole. Each forgets the figures worked out for the offers.
   */
  const fields = {
    /** One field, on the side it lives on. */
    setField(offer, name, value) {
      sideOf(offer, name)[name] = value;
      resetFigures();
    },
    patchTerms(offer, patch) {
      Object.assign(offer.terms, patch);
      resetFigures();
    },
    patchMine(offer, patch) {
      Object.assign(offer.mine, patch);
      resetFigures();
    },
    /** Runs a function that changes the terms in place (the pay answers, the vacation default); returns what it returned. */
    editTerms(offer, change) {
      const result = change(offer.terms);
      resetFigures();
      return result;
    },
    /** The vacation default of every offer, as the page loads or the offers are replaced. */
    defaultVacations() {
      for (const offer of state.offers) defaultVacation(offer.terms);
      resetFigures();
    },
    /**
     * The job's village (`terms`) or the shepherd's home (`mine.home`). Kilometres worked out by road between the
     * villages there were go with them (ADR-0038).
     * @param {any} offer
     * @param {'job' | 'home'} side
     * @param {{ place: string, municipality: string, province: string }} village
     */
    setVillage(offer, side, village) {
      const held = side === 'home' ? offer.mine.home : offer.terms;
      const moved = held.place !== village.place || held.municipality !== village.municipality;
      if (side === 'home') offer.mine.home = { ...village };
      else Object.assign(offer.terms, village);
      if (moved && offer.mine.kmHomeByRoad) Object.assign(offer.mine, { kmHome: '', kmHomeByRoad: false });
      resetFigures();
    },
    /** The km home as typed; empty is no figure, which a distance may fill. */
    typeKmHome(offer, km) {
      Object.assign(offer.mine, { kmHome: km, kmHomeByRoad: false });
      resetFigures();
    },
    /** The km home worked out by road between the two villages. */
    setRoadKmHome(offer, km) {
      Object.assign(offer.mine, { kmHome: km, kmHomeByRoad: true });
      resetFigures();
    },
    /** A new offer (`makeOffer`), with the home of the latest offer that has one (ADR-0038). */
    make(terms, mine) {
      const latest = myOffers().findLast((o) => o.mine.home.place.trim());
      return makeOffer(terms, { ...(latest ? { home: { ...latest.mine.home } } : {}), ...mine });
    },
    /** Another offer's terms and own figures in its place, keeping its id and place in the list. */
    replaceFields(offer, fresh) {
      Object.assign(offer, { terms: fresh.terms, mine: fresh.mine });
      resetFigures();
    },
    /** A copy of an offer as a new one, named after it. */
    duplicate(offer) {
      const copy = { ...structuredClone(offer), id: newId(), cmp: true };
      copy.mine.name = `${offer.mine.name} (copia)`;
      return copy;
    },
  };

  /** Reads the saved offers (after `state.config`). Nothing saved is a first visit: a placeholder, replaced by the template picked. */
  function start() {
    const saved = store.get(KEY.offers, null);
    const firstRun = !Array.isArray(saved);
    const { offers: ingested } = ingestSaved(
      { offers: firstRun ? [] : saved, cfg: state.config },
      { fallbackCfg: state.config },
    );
    const list = ingested.length ? ingested : [makeOffer()];
    let activeId = store.get(KEY.active, null) || list[0].id;
    if (!list.some((o) => o.id === activeId)) activeId = list[0].id;
    Object.assign(state, { offers: list, activeId, firstRun, placeholderId: firstRun ? list[0].id : null });
  }

  /** Shows an offer. */
  function select(id) {
    state.activeId = id;
    save();
  }

  /** Adds an offer, after `after` if given, else at the end, and shows it. */
  function add(offer, { after = null } = {}) {
    if (after) state.offers.splice(state.offers.indexOf(after) + 1, 0, offer);
    else state.offers.push(offer);
    select(offer.id);
  }

  /** The template picked: it replaces the placeholder, if any. */
  function chooseTemplate(offer) {
    state.offers = myOffers();
    state.placeholderId = null;
    add(offer);
  }

  /** The placeholder stays as the only offer, now a real one (the templates were cancelled). */
  function keepPlaceholder() {
    state.placeholderId = null;
    save();
  }

  /**
   * Deletes an offer and shows its neighbour. Deleting the last one goes back to a first visit: the placeholder is
   * not kept in storage, so a reload starts with the templates. Returns whether it did.
   */
  function remove(offer) {
    const at = state.offers.indexOf(offer);
    state.offers.splice(at, 1);
    const emptied = !state.offers.length;
    if (emptied) {
      const blank = makeOffer();
      state.offers.push(blank);
      state.placeholderId = blank.id;
    }
    select(state.offers[emptied ? 0 : Math.max(0, at - 1)].id);
    // After the save, which the account sync needs to see the deletion
    if (emptied) store.set(KEY.offers, null);
    return emptied;
  }

  /** Adds the offers of a backup, dropping the placeholder. Returns whether there was one. */
  function addImported(fresh) {
    const hadPlaceholder = !!state.placeholderId;
    state.offers = [...myOffers(), ...fresh];
    state.placeholderId = null;
    select(state.offers.some((o) => o.id === state.activeId) ? state.activeId : state.offers[0].id);
    return hadPlaceholder;
  }

  /** The account's offers become the list; an empty account is a first visit. Does not save: the account does. */
  function replaceFromAccount(list) {
    const empty = !list.length;
    state.offers = empty ? [makeOffer()] : list;
    if (!state.offers.some((o) => o.id === state.activeId)) state.activeId = state.offers[0].id;
    state.placeholderId = empty ? state.offers[0].id : null;
    state.firstRun = empty;
  }

  /** Signed out: a first visit, so the next user does not inherit these offers. Does not save. */
  function clearForSignOut() {
    const placeholder = makeOffer();
    Object.assign(state, {
      offers: [placeholder],
      activeId: placeholder.id,
      placeholderId: placeholder.id,
      firstRun: true,
    });
  }

  /** Gives an offer a new id, keeping it the active one if it was. */
  function remapId(offer, newId) {
    if (state.activeId === offer.id) state.activeId = newId;
    offer.id = newId;
  }

  const myOffers = () => offersOf(state);

  return {
    save,
    hold,
    release,
    start,
    select,
    add,
    chooseTemplate,
    keepPlaceholder,
    remove,
    addImported,
    replaceFromAccount,
    clearForSignOut,
    remapId,
    ...recording,
    ...fields,
    mine: myOffers,
  };
}

export const offers = createOffers({ state, store, notify: notifySaved });
