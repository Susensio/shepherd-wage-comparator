/**
 * The offer form, one section per step. Its markup is static, in index.html; this fills its fields from the offer,
 * shows the fields that apply and writes the hints that depend on the figures.
 */

import { html, render } from 'lit-html';
import { $, $$ } from '../dom.js';
import { fCount, fE, fEntered, fInputValue, fN, isWorthCounting, joinAnd, num } from '../format.js';
import { LAW, overnightOf } from '../law.js';
import { overlapsOf } from '../model/phase.js';
import {
  actualYear,
  contractOf,
  distanceGap,
  endOf,
  foodPerDay,
  HERD,
  implausible,
  isoOf,
  mealsGiven,
  missing,
  sideOf,
} from '../offer.js';
import { answersOf, askExtraPays, isAnswerable, isCasual, vacationPayable } from '../pay-answers.js';
import { placeOfTerms } from '../places.js';
import { overnightHint } from '../rights.js';
import { areaLine, VACATION_SAYS } from '../text.js';

/** «El salario mínimo» chosen as the pay itself: no amount, all of it on payroll at the minimum. */
const isAllMinimum = (a) => a.payroll === 'min' && !(num(a.amount) > 0);

/** The minimum as the agreed pay, gross per month: the monthly minimum with its extra pays prorated. */
const minimumGross = (r) => r.min.monthly;

/** How that figure comes about: the monthly minimum, the pays it is paid in and the twelve it is shared over. */
const minimumHow = (r) =>
  `${fE(r.wage.annual / LAW.paymentsPerYear)} × ${LAW.paymentsPerYear} pagas / 12${r.min.monthly < r.wage.annual / 12 - 0.5 ? ', por las horas' : ''}`;

/** When each block of the form shows: the data-show attribute in the HTML. */
const SHOW = {
  // With «El salario mínimo» as the pay the question has one answer, so it is not asked
  payrollAsk: (o) => !isAllMinimum(answersOf(o.terms)),
  // «¿Cuánto va en nómina?» only where there is a payslip
  payrollQuestion: (o) => !isAllMinimum(answersOf(o.terms)) && !['none', 'selfEmployed'].includes(o.terms.contract),
  withDuration: (o) => o.terms.durationUnit !== 'unknown',
  hasStart: (o) => !!o.terms.start,
  hasEnd: (o) => !!endOf(o.terms),
  payPart: (o) => answersOf(o.terms).payroll === 'part',
  // Gross or net goes with whatever is on the payslip: the amount itself («Todo») or its part
  onPayroll: (o) => ['all', 'part'].includes(answersOf(o.terms).payroll),
  payLegacy: (o) => !isAnswerable(o.terms),
  hasExtraPays: (o) => askExtraPays(o.terms),
  vacationTaken: (o) => o.terms.contract !== 'selfEmployed',
  // Asked only where an agreement pays it (the place's province) or where it was already said (the Puerto template)
  askOvernight: (o) => o.terms.overnight === 'yes' || Boolean(overnightOf(o.terms.province)),
  overnight: (o) => o.terms.overnight === 'yes',
  showRent: (o) => o.terms.housing === 'yes',
  showMeals: (o) => mealsGiven(o.terms).length > 0,
  mealBreakfast: (o) => !!o.terms.mealBreakfast,
  mealSnack: (o) => !!o.terms.mealSnack,
  mealLunch: (o) => !!o.terms.mealLunch,
  mealDinner: (o) => !!o.terms.mealDinner,
  trips: (o) => o.mine.car !== 'noCar',
  tripsHome: (o) => o.mine.car !== 'noCar' && o.mine.commute === 'liveIn',
  ownCar: (o) => o.mine.car === 'own',
  noCar: (o) => o.mine.car === 'noCar',
  kmRate: (o) => o.mine.car === 'own' && num(o.mine.kmWorkPerDay) > 0,
  irpfManual: (o) => o.mine.irpfMode === 'manual',
  withContract: (o) => o.terms.contract !== 'none' && o.terms.contract !== 'selfEmployed',
  selfEmployed: (o) => o.terms.contract === 'selfEmployed',
};

/** Under a required question, while it is empty: what cannot be done without it. */
export const REQUIRED_TEXT = {
  // the label of the radio itself, so the two cannot drift
  duration: () =>
    `Si no se sabe, marca «${$('input[name=durationUnit][value=unknown]').parentElement.textContent.trim()}».`,
  hoursPerDay: 'Sin las horas no se puede calcular cuánto se gana.',
  pay: 'Sin el pago no se puede calcular cuánto se gana.',
  payrollPart: 'Sin la parte en nómina no se puede calcular cuánto va en negro.',
  vacation: 'Sin esto no se puede comprobar si se pagan las vacaciones.',
};
/** @param {string | (() => string)} text */
const textOf = (text) => (typeof text === 'function' ? text() : text);
/** Under a question whose answer cannot be right (`implausible`): why. It takes the place of the missing line. */
const IMPLAUSIBLE_TEXT = {
  duration: 'La duración tiene que ser mayor que cero.',
  hoursPerDay: 'Un día tiene 24 horas: revisa la cifra.',
  pay: 'Una cantidad no puede ser negativa.',
};

/** The `missing()` ids that share another's line. */
export const REQUIRED_LINE = { agreedTotal: 'pay', cashInHand: 'pay' };

export const form = () => /** @type {HTMLFormElement} */ ($('#f'));

/** The end date is always start + duration, never saved, so the two cannot disagree. Not while you type in it. */
export function paintEnd(terms) {
  const end = /** @type {HTMLInputElement} */ ($('#end'));
  if (end && document.activeElement !== end) end.value = isoOf(endOf(terms));
}

/** Puts the offer's values in the form. */
export function fillForm(o) {
  for (const field of $$('#f .fld.touched')) field.classList.toggle('touched', false); // another offer: nothing left yet
  paintEnd(o.terms);
  /** @type {HTMLInputElement} */ ($('#place')).value = o.terms.place;
  /** @type {HTMLInputElement} */ ($('#home')).value = o.mine.home.place;
  for (const el of /** @type {HTMLInputElement[]} */ ([...form().elements])) {
    if (!el.name || el.dataset.answer) continue; // «Pago» is read from the terms by paintAnswers
    const side = sideOf(o, el.name);
    if (el.type === 'radio') el.checked = String(side[el.name]) === el.value;
    else if (el.type === 'date') el.value = side[el.name] || '';
    else if (el.type === 'checkbox') el.checked = !!side[el.name];
    else if (el.type === 'text')
      el.value =
        el.name === 'name' ? side.name || '' : side[el.name] === '' ? '' : fInputValue(num(side[el.name]), 0, 2);
  }
}

/** The vacation radios, after the vacation was set for you. */
export function fillVacation(o) {
  for (const el of /** @type {HTMLInputElement[]} */ ($$('#f input[name=vacation]')))
    el.checked = el.value === o.terms.vacation;
}

/** Shows only the fields that apply. Returns those that appeared, for the caller to animate. */
function applyShow(o, r) {
  const appeared = [];
  for (const el of /** @type {HTMLElement[]} */ ($$('[data-show]'))) {
    const visible = !!SHOW[el.dataset.show](o, r);
    if (el.hidden && visible) appeared.push(el);
    el.hidden = !visible;
  }
  return appeared;
}

const text = (selector, value) => {
  $(selector).textContent = value;
};

/**
 * What is said under a village field: the municipality and province picked, and how the list is doing.
 * @param {'place' | 'home'} field
 * @param {{ municipality?: string, province?: string }} village
 * @param {{ index: import('../places.js').PlacesIndex | null, status: string }} places
 */
function paintPlace(field, village, { index, status }) {
  const found = index && placeOfTerms(index, village);
  $(`#${field}Picked`).hidden = !found?.municipality;
  text(`#${field}PickedText`, found?.municipality ? areaLine(found) : '');
  text(
    `#${field}Hint`,
    status === 'loading'
      ? 'Cargando pueblos…'
      : status === 'error'
        ? 'No se pudo cargar la lista de pueblos. Se guarda lo que se escriba.'
        : '',
  );
}

/** Why the distance is not asked; without a home there is nothing to say. */
const GAP_TEXT = {
  homeUnpicked: 'Para calcular los km, elige la casa en la lista.',
  jobUnpicked: 'Para calcular los km falta elegir el pueblo del trabajo (paso «La oferta»).',
  sameVillage: 'Casa y trabajo en el mismo pueblo: 0 km. La distancia se escribe a mano.',
};

/**
 * Under «Km a casa»: where the figure comes from, or why it is not worked out, and «Calcular» where asking can give one.
 * @param {string} status from `distanceStatus`
 */
function paintDistance(o, status) {
  const gap = distanceGap(o);
  const { mine, terms } = o;
  const road = `${mine.home.place} → ${terms.place}`;
  const line =
    mine.car === 'noCar'
      ? ''
      : gap
        ? (GAP_TEXT[gap] ?? '')
        : status === 'loading'
          ? 'Calculando los km por carretera…'
          : status === 'error'
            ? 'No se pudo calcular la distancia: los km se pueden escribir a mano.'
            : status === 'near'
              ? 'Menos de 1 km por carretera: la distancia se escribe a mano.'
              : mine.kmHomeByRoad
                ? `${road}: ${fN(num(mine.kmHome))}\u00a0km por carretera`
                : `${road}, por carretera:`;
  $('#kmLine').hidden = !line;
  text('#kmLineText', line);
  $('#calcKm').hidden = !!gap || mine.kmHomeByRoad || status === 'loading' || status === 'near';
  const input = /** @type {HTMLInputElement} */ ($('#kmHome'));
  // The figure can arrive, or go, without being typed; what is being typed is left alone
  if (document.activeElement !== input || input.value === '') input.value = inputValue(mine.kmHome);
}

const UNIT_PER = { day: 'al día', month: 'al mes', total: 'en total' };

/** Under the vacation options: why one is missing, or has to change, when it may be paid instead; or the automatic choice. */
function vacationHint(o, r) {
  if (!vacationPayable(o.terms, r.time)) return '';
  if (o.terms.vacationAuto && o.terms.vacation === 'paidAtEnd')
    return 'Puesto por defecto: en contratos de un mes o menos lo normal es cobrarlas al acabar.';
  return isCasual(o.terms, r.time)
    ? `En contratos temporales de hasta ${LAW.casualMaxDays} días se pueden librar o cobrar al acabar.`
    : 'En contratos de un mes o menos se pueden librar o cobrar al acabar.';
}

/** An amount typed in the form, as an input shows it. */
const inputValue = (value) => (value === '' || value == null ? '' : fInputValue(num(value), 0, 2));

/** A wage per day split into payroll and cash needs the days worked, which step 4 gives: no figure before it is answered. */
const NEEDS_DAYS = 'Se calcula con las horas y los días (paso 4).';
const awaitsDays = (o, a) => a.unit === 'day' && missing(o.terms).includes('hoursPerDay');

/** The offer told back as answered. The figures are the model's, rounded as the result shows them. */
function payTold(o, r, a) {
  const amount = num(a.amount);
  const allMinimum = isAllMinimum(a);
  if (!(amount > 0) && !allMinimum) return html`Responde abajo y aquí se resume la oferta.`;
  const per = UNIT_PER[a.unit];
  /** @type {(string | import('lit-html').TemplateResult)[]} */
  const parts = [allMinimum ? html`Pago <b>el salario mínimo</b>` : html`Pago <b>${fEntered(amount)} ${per}</b>`];
  if (a.payroll === 'none') parts.push('todo en negro, sin contrato');
  else {
    if (allMinimum) parts.push('todo en nómina');
    else if (a.payroll === 'all') parts.push(a.partType === 'gross' ? 'todo en nómina, bruto' : 'todo en nómina');
    else if (a.payroll === 'min') parts.push('el salario mínimo en nómina');
    else if (num(a.part) > 0)
      parts.push(`${fEntered(num(a.part))} ${a.partType === 'gross' ? 'brutos ' : ''}${per} en nómina`);
    else parts.push('una parte en nómina');
    if (r.split?.cash > 0.5 && (a.payroll === 'min' || num(a.part) > 0) && !awaitsDays(o, a)) {
      parts.push(`unos ${fE(r.split.cash)} en negro`);
      // Vacation inside the total: what is left of it, so the parts add up to the amount
      const rest = amount - num(a.part) - Math.round(r.split.cash);
      if (r.split.included && a.partType !== 'gross' && a.payroll !== 'min' && rest >= 1)
        parts.push(`unos ${fE(rest)} de vacaciones dentro`);
    }
    parts.push(`contrato ${contractOf(o.terms).phrase}`);
    if (askExtraPays(o.terms) && o.terms.extraPays === 'separate') parts.push('dos pagas extra aparte');
    parts.push(VACATION_SAYS[o.terms.vacation] || 'vacaciones sin poner');
  }
  return html`${parts.map((p, i) => html`${i ? ' · ' : ''}${p}`)}.`;
}

/** What goes en negro, said under the question about the payslip; null while there is nothing to say. */
function cashLine(o, r, a) {
  const amount = num(a.amount);
  if (!(amount > 0) || a.payroll === 'all' || (a.payroll === 'part' && !(num(a.part) > 0))) return null;
  const per = UNIT_PER[a.unit];
  if (a.payroll === 'none') return `Todo en negro: ${fEntered(amount)} ${per}.`;
  if (awaitsDays(o, a)) return NEEDS_DAYS;
  if (r.split?.shortfall) return 'Lo que va en nómina supera el pago: no queda nada en negro.';
  return r.split?.cash > 0.5 ? `Unos ${fE(r.split.cash)} ${per} van en negro.` : 'Nada en negro.';
}

/** «Pago»: the answers read from the terms, and what is told from them. Inputs being typed in are not touched. */
function paintAnswers(o, r) {
  const a = answersOf(o.terms);
  const set = (selector, value) => {
    const el = /** @type {HTMLInputElement} */ ($(selector));
    if (document.activeElement !== el) el.value = value;
  };
  for (const el of /** @type {HTMLInputElement[]} */ ($$('#f input[data-answer]')))
    if (el.type === 'radio') el.checked = el.value === a[el.dataset.answer];
  // The contract radios have no «none»: leaving «Sin contrato» has to uncheck and check them
  for (const el of /** @type {HTMLInputElement[]} */ ($$('#f input[name=contract]')))
    el.checked = el.value === o.terms.contract;
  const allMinimum = isAllMinimum(a);
  const total = /** @type {HTMLInputElement} */ ($('#payTotal'));
  total.disabled = allMinimum;
  // Read-only, it shows the figure the minimum gives; the typed amount is empty meanwhile
  if (allMinimum) total.value = `${fE(minimumGross(r))} brutos`;
  else set('#payTotal', inputValue(a.amount));
  /** @type {HTMLInputElement} */ ($('#payMinimum')).checked = allMinimum;
  set('#payPart', inputValue(a.part));
  text('#payPartPer', UNIT_PER[a.unit]);
  render(payTold(o, r, a), $('#payTold'));
  const line = cashLine(o, r, a);
  $('#payCash').hidden = line === null;
  text('#payCash', line ?? '');
}

/** The hint under the pay: the other side of what you entered (gross or net), the rates and the refund. */
function payHint(o, r) {
  if (o.terms.contract === 'none') return '';
  const a = answersOf(o.terms);
  const se = r.selfEmployed;
  if (se) {
    if (!(se.invoiced > 0)) return '';
    const over = r.time.noDuration ? 'al mes' : r.noContract ? 'en todo el trabajo' : 'en todo el contrato';
    return `${o.terms.vatIncluded ? `Sin el IVA (${fN(LAW.selfEmployed.vatPct)}\u00a0%), se facturan ${fE(se.invoiced)} ${over}. ` : ''}Se pagan unos ${fE(se.quota)} de cuota de autónomos y ${fE(se.irpf)} de IRPF por módulos ${over}.`;
  }
  if (o.terms.payrollMin) {
    const gross = minimumGross(r);
    return `${fE(gross)} brutos al mes (${minimumHow(r)}), unos ${fE(gross * r.netFactor)} netos.${isAllMinimum(a) ? ' Todo va en nómina.' : ''}`;
  }
  if (!(num(o.terms.payAmount) > 0)) return '';
  const per = { day: '/día trabajado', month: '/mes', year: '/año', total: ' en total' }[o.terms.payUnit];
  const withholding =
    o.mine.irpfMode === 'manual'
      ? ''
      : o.terms.contract === 'temporary' && r.pay.irpfPct * 100 < LAW.irpf.withholding + 0.05
        ? ', la mínima de los eventuales agrarios'
        : '';
  const rates = `${fN(r.pay.rates.workerPct, 2)}\u00a0% de Seguridad Social, ${fN(r.pay.irpfPct * 100, 1)}\u00a0% de IRPF${withholding}`;
  const refund = r.pay.irpf - r.pay.irpfYear;
  return [
    o.terms.payType === 'net'
      ? `Unos ${fE(r.pay.entered.gross)} brutos${per} (${rates}).`
      : `Unos ${fE(r.pay.entered.net)} netos${per} (${rates}).`,
    isWorthCounting(refund) ? ` En la renta se devolverían unos ${fE(refund)} (no contado).` : '',
    o.terms.payUnit === 'total' && o.terms.vacation === 'paidAtEnd'
      ? ' Pon el total sin las vacaciones, que se suman aparte.'
      : '',
  ].join('');
}

function daysOffHint(o, r) {
  const t = r.time;
  if (t.months <= 0) return '';
  const hours = `Unas ${fN(t.hoursPerWeek)}\u00a0h a la semana.`;
  if (o.terms.daysOffUnit === 'total' && !t.noDuration) {
    const more = [o.terms.holidays === 'yes' && 'los festivos', t.vacationTaken > 0 && 'las vacaciones']
      .filter(Boolean)
      .map((x, i) => `${i ? ' y ' : ', más '}${x}`)
      .join('');
    return `En todo el ${o.terms.contract === 'none' ? 'trabajo' : 'contrato'}, unos ${fN(t.daysWorked)} días de trabajo y ${fCount(t.daysOffTotal)} libres${more}. ${hours}`;
  }
  return `Al mes, unos ${fN(t.workedPerMonth)} días de trabajo y ${fCount(t.daysOffMonth)} libres${o.terms.holidays === 'yes' ? ', más los festivos' : ''}. ${hours}`;
}

function carHint(o, r) {
  if (o.mine.car === 'noCar') return 'No se cuentan gasolina ni desgaste.';
  if (!(r.car.km > 0)) return '';
  return `Unos ${fN(r.time.months > 0 ? r.car.km / r.time.months : 0)}\u00a0km al mes en coche propio. Consumo y gasolina, en «Datos comunes».`;
}

/** Only what the dates leave out; the minimum wage itself is on the Leyes page. */
function yearHint(o, r) {
  const year = actualYear(o.terms);
  return year !== r.year ? `Aún no está el salario mínimo de ${year}: se usa el de ${r.year}.` : '';
}

/**
 * What changes in the form on every recalculation: the fields shown and the hints.
 * @param {object} o the active offer
 * @param {object} r its figures
 * @param {object[]} offers your offers, to warn about overlapping dates
 * @param {{ index: import('../places.js').PlacesIndex | null, status: string }} places the place list, to name the municipality
 * @param {string} distance how asking for the km home is going (`distanceStatus`)
 * @returns {HTMLElement[]} the fields that appeared
 */
export function paintForm(o, r, offers, places, distance) {
  const cfg = r.cfg;
  const appeared = applyShow(o, r);
  // The folds open on their own where they hold something that is not the default
  const t = o.terms;
  const opened = {
    payMoreFold: o.mine.irpfMode === 'manual' || t.extraPays === 'separate',
    offerMore: HERD.some(([f]) => t[f]),
    tripMore: num(o.mine.kmWorkPerDay) > 0 || num(o.mine.expenses) > 0 || num(t.kmRate) > 0,
  };
  for (const [id, open] of Object.entries(opened))
    if (open) /** @type {HTMLDetailsElement} */ ($(`#${id}`)).open = true;
  // Without a start date an offer is never counted as worked (`workedOffers`): it says so
  text('#offerOnlyHint', o.terms.start ? '' : `Sin fecha: cuenta como solo oferta, de ${actualYear(o.terms)}.`);
  text('#vacationHint', vacationHint(o, r));
  paintPlace('place', o.terms, places);
  paintPlace('home', o.mine.home, places);
  paintDistance(o, distance);
  const lines = missing(o.terms).map((id) => REQUIRED_LINE[id] ?? id);
  const odd = implausible(o.terms);
  for (const line of $$('[data-required]')) {
    const id = line.dataset.required;
    line.textContent = odd.has(id) ? IMPLAUSIBLE_TEXT[id] : lines.includes(id) ? textOf(REQUIRED_TEXT[id]) : '';
    // What is missing shows once the field is left (`.touched`) or the entry asks for it; a wrong figure shows at once
    line.toggleAttribute('data-late', !odd.has(id));
  }
  text('#payHint', payHint(o, r));
  paintAnswers(o, r);
  const food = foodPerDay(o.terms, cfg);
  text(
    '#mealsHint',
    mealsGiven(o.terms).length
      ? `Se ahorra ${fE(food, food % 1 ? 2 : 0)} por día trabajado (precios en «Datos comunes»).`
      : '',
  );
  /** @type {HTMLInputElement} */ ($('#rentValue')).placeholder = fInputValue(num(cfg.rentValue), 0);
  text('#rentHint', `Vacío: ${fE(num(cfg.rentValue))}, el de «Datos comunes». Pon 0 si sigue pagándose la casa.`);
  text('#yearHint', yearHint(o, r));
  const overlaps = overlapsOf(o, offers);
  text(
    '#overlapHint',
    overlaps.length
      ? `Coincide en fechas con ${joinAnd(overlaps.map((p) => `«${p.mine.name}»`))}. Si es solo una oferta, marca «Solo oferta» en este paso.`
      : '',
  );
  text('#daysOffHint', daysOffHint(o, r));
  text('#overnightHint', overnightHint(o.terms));
  text('#carHint', carHint(o, r));
  return appeared;
}
