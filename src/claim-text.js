/**
 * The texts of the claim ladder (ADR-0034), each from what `settle` and `standingOf` say, so the amounts equal the
 * screens': «Resumen para el ganadero» (net, conversational, no citations), «Petición de pago» (gross, dated),
 * «Hechos para la Inspección» (facts only) and the fields of the papeleta de conciliación. Impersonal, like the other
 * texts; short enough for a phone and for a message. No DOM.
 */

import { capitalize, fDate, fE, joinAnd } from './format.js';
import { fSumE, spreadTo } from './ledger.js';
import { spanOf } from './model/accounts.js';
import { countsOf, defaultMarks, marksOf } from './model/record.js';
import { ITEMS, netOfRow } from './model/settle.js';
import { isoOf, parseDate } from './offer.js';
import { ITEM_TEXT, monthName, monthYear, summaries } from './text.js';

/** @typedef {{ employerName: string, employerId?: string, workerName?: string }} Parties */

/** «5 jun 2026» from an ISO date. */
const fIso = (iso) => fDate(parseDate(iso));
const jobName = (o) => o.mine.name || 'sin nombre';
const WAY = { payroll: 'en nómina', cash: 'en mano' };

/**
 * When the job really ran, from `settle`: the offer's dates unless the end said or the days marked make it otherwise.
 * «21 jun – 18 sept 2026»; «desde el 21 jun 2026» without an end.
 * @param {{ from: string, to: string }} job `settled.job`
 */
export function jobDates(job) {
  if (!job.from) return '';
  if (!job.to) return `desde el ${fIso(job.from)}`;
  const from = parseDate(job.from);
  const sameYear = from.getFullYear() === parseDate(job.to).getFullYear();
  return `${fDate(from, !sameYear)} – ${fIso(job.to)}`;
}

/** ISO date `days` after `iso`. */
export function daysAfter(iso, days) {
  const date = parseDate(iso);
  date.setDate(date.getDate() + days);
  return isoOf(date);
}

/** The pay-by date a request starts with: a fortnight on. */
export const defaultPayBy = (today) => daysAfter(today, 15);

/**
 * What is still owed, by month and item, in net, adding up to Falta (`standing.falta`) as the tiles show it.
 * @param {ReturnType<typeof import('./model/settle.js').settle>} settled
 * @param {number} falta `standing.falta`
 * @param {number} netFactor
 * @param {number} [unit] 1 for whole euros, as the tiles show them; cents by default
 * @param {string[]} [counted] `standing.counted`: only these months are spread; without it, every month with something owed
 * @returns {{ month: string, total: number, items: { item: 'salary' | 'overnight' | 'vacation' | 'severance', amount: number }[] }[]}
 */
export function owedNet(settled, falta, netFactor, unit = 0.01, counted) {
  const rows = settled.rows.filter((row) => row.owed > 0 && (!counted || counted.includes(row.month)));
  const months = spreadTo(
    rows.map((row) => netOfRow(row, 'owed', netFactor)),
    falta,
    unit,
  );
  return rows.map((row, i) => {
    const owing = ITEMS.filter((item) => row.items[item].owed > 0);
    const amounts = spreadTo(
      owing.map((item) => row.items[item].owed),
      months[i],
      unit,
    );
    return { month: row.month, total: months[i], items: owing.map((item, j) => ({ item, amount: amounts[j] })) };
  });
}

/**
 * The days of each month as the calendar has them: worked, off, and how many worked above (+) or below (−) the offer's
 * own days; and whether the month is closed.
 */
function jornadasOf(o, settled, record, counted) {
  return settled.rows
    .filter((row) => row.days > 0 && (!counted || counted.includes(row.month)))
    .map((row) => {
      const span = spanOf(row);
      const counts = countsOf(marksOf(o, record, span, { from: row.jobFrom, to: row.jobTo }).filter((m) => !m.outside));
      return {
        month: row.month,
        closed: row.closed,
        worked: counts.work,
        off: counts.off,
        delta: counts.work - countsOf(defaultMarks(o, span)).work,
      };
    });
}

/** «22 jornadas, 8 libres; 2 más de las pactadas». */
const daysLine = (j) =>
  `${j.worked} ${j.worked === 1 ? 'jornada' : 'jornadas'}, ${j.off} ${j.off === 1 ? 'libre' : 'libres'}${
    j.delta ? `; ${Math.abs(j.delta)} ${j.delta > 0 ? 'más' : 'menos'} de las pactadas` : ''
  }${j.closed ? '' : ' (estimado)'}`;

/** The cobros, oldest first, one line each. */
const cobrosLines = (payments) =>
  [...payments]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((p) => `· ${fIso(p.date)}: ${fSumE(p.amount)} ${WAY[p.via]}${p.note ? ` (${p.note})` : ''}`);

/** The title of what paying en negro or without a contract meant, in the page and in the summary. */
export const NEGRO_TITLE = 'Lo que supone cobrar sin declarar';

/** What the figures of «Lo que supone cobrar sin declarar» are counted on, by `negroOf`'s `basis`. */
export const NEGRO_BASIS = { worked: 'Con los días trabajados', agreed: 'Según lo pactado' };

/** What not declaring does not give the shepherd, said under the rows of the fold. */
export const NEGRO_HINT = 'Lo cobrado sin declarar tampoco cuenta para la jubilación ni para una baja.';

/**
 * The rows of «Lo que supone cobrar sin declarar»: the Social Security the ganadero does not pay and the paro not generated.
 * @param {NonNullable<ReturnType<typeof import('./model/accounts.js').negroOf>>} n
 * @returns {{ label: string, value: string }[]}
 */
export const negroRows = (n) => [
  { label: 'Seguridad Social que no paga el ganadero', value: fE(n.saved, 0) },
  ...(n.paroDays > 0
    ? [
        {
          label: 'Paro sin generar',
          value: `${n.paroDays} ${n.paroDays === 1 ? 'día' : 'días'} · ${fE(n.paroEuros, 0)}`,
        },
      ]
    : []),
];

/**
 * The same as plain text lines, ending with what they are counted on.
 * @param {NonNullable<ReturnType<typeof import('./model/accounts.js').negroOf>>} n
 */
export const negroLines = (n) => [...negroRows(n).map((x) => `${x.label}: ${x.value}`), `${NEGRO_BASIS[n.basis]}.`];

/**
 * «Resumen para el ganadero»: what the job came to and what is still missing, in net, by month and item, for talking
 * to the ganadero; it ends asking when it can be paid. No citations.
 * @param {object} c
 * @param {any} c.o
 * @param {any} c.r the offer's figures
 * @param {ReturnType<typeof import('./model/settle.js').settle>} c.settled
 * @param {ReturnType<typeof import('./model/accounts.js').standingOf>} c.standing
 * @param {import('./model/settle.js').OfferRecord} c.record
 * @param {Parties} c.parties
 * @param {ReturnType<typeof import('./model/accounts.js').negroOf>} [c.negro] what paying without declaring meant, where it did
 * @param {string} [c.until] ISO date: the job is not over, the figures count up to it
 */
export function employerSummaryText({ o, r, settled, standing, record, parties, negro, until }) {
  const lines = summaries(o, r);
  const when = jobDates(settled.job);
  const to = parties.employerName ? `Hola, ${parties.employerName}.` : 'Hola.';
  const out = [to, `Se han repasado las cuentas del trabajo de ${jobName(o)}${when ? ` (${when})` : ''}.`, ''];
  out.push(`Pactado: ${lines.pay}.`);
  out.push('', 'Jornadas por mes:');
  for (const j of jornadasOf(o, settled, record, standing.counted))
    out.push(`· ${capitalize(monthName(j.month))}: ${daysLine(j)}`);
  out.push('');
  // Whole euros, as the tiles show them; the months are spread so they add up to the Falta shown
  const whole = (x) => fE(x, 0);
  // Without a contract nothing is deducted: no «netos»
  const netos = r.noContract ? '' : ' netos';
  const falta = Math.round(standing.falta);
  out.push(`Corresponde${until ? ` hasta el ${fIso(until)}` : ''}: ${whole(standing.corresponde)}${netos}.`);
  const payments = record.payments ?? [];
  if (payments.length) {
    out.push(`Cobrado: ${whole(standing.cobrado)}${netos}.`, ...cobrosLines(payments));
  } else if (record.paid === 'asAgreed') out.push(`Cobrado: lo pactado, ${whole(standing.cobrado)}${netos}.`);
  else out.push('Cobrado: nada hasta ahora.');
  out.push('', `Falta: ${whole(falta)}${netos}.`);
  for (const m of owedNet(settled, falta, r.netFactor, 1, standing.counted))
    out.push(`· ${capitalize(monthName(m.month))}: ${whole(m.total)}`);
  if (standing.unclosed.length)
    out.push(
      '',
      `${capitalize(joinAnd(standing.unclosed.map((row) => monthName(row.month))))}: calculado según lo pactado, sin cerrar.`,
    );
  if (negro) out.push('', `${NEGRO_TITLE}:`, ...negroLines(negro));
  out.push('', '¿Cuándo se puede pagar?');
  return out.join('\n');
}

/**
 * «Petición de pago»: a dated written request in gross, as the claim is, with a date to pay by. Polite; it does not say
 * that it stops any deadline.
 * @param {object} c
 * @param {any} c.o
 * @param {ReturnType<typeof import('./model/settle.js').settle>} c.settled
 * @param {import('./model/settle.js').OfferRecord} c.record
 * @param {Parties} c.parties
 * @param {string} c.today ISO date
 * @param {string} c.payBy ISO date
 */
export function paymentRequestText({ o, settled, record, parties, today, payBy }) {
  const { rows, totals } = settled;
  const when = jobDates(settled.job);
  const out = [`Fecha: ${fIso(today)}`];
  if (parties.employerName)
    out.push(`A: ${parties.employerName}${parties.employerId ? ` (${parties.employerId})` : ''}`);
  if (parties.workerName) out.push(`De: ${parties.workerName}`);
  out.push(
    '',
    `Asunto: petición de pago del trabajo de pastor en ${jobName(o)}${when ? ` (${when})` : ''}`,
    '',
    'Buenos días:',
    '',
    // One unit: what is owed, in gross as a payslip says it. What arrived is in the accounts already, with no figure
    'Revisadas las cuentas del trabajo, queda por pagar, en bruto:',
  );
  for (const row of rows.filter((x) => x.owed > 0)) {
    const parts = ITEMS.filter((item) => row.items[item].owed > 0).map(
      (item) => `${ITEM_TEXT[item].toLowerCase()} ${fSumE(row.items[item].owed)}`,
    );
    out.push(`· ${capitalize(monthYear(row.month))}: ${parts.join(', ')}`);
  }
  const unclosed = rows.filter((row) => row.days > 0 && !row.closed);
  out.push(
    `Falta: ${fSumE(totals.owed)} brutos.${record.payments?.length ? ' Lo ya cobrado está descontado.' : ''}`,
    ...(unclosed.length
      ? [
          `Cálculo con ${unclosed.length} ${unclosed.length === 1 ? 'mes' : 'meses'} sin revisar (según lo pactado): ${joinAnd(unclosed.map((row) => monthName(row.month)))}.`,
        ]
      : []),
    '',
    `Se pide que se pague antes del ${fIso(payBy)}. Si hay alguna diferencia con estas cuentas, se pueden revisar.`,
    '',
    'Gracias.',
  );
  if (parties.workerName) out.push(parties.workerName);
  return out.join('\n');
}

/**
 * «Hechos para la Inspección»: facts only, no amounts claimed and no legal conclusion: the job, the days, the cobros and how
 * it ended.
 * @param {object} c
 * @param {any} c.o
 * @param {any} c.r the offer's figures
 * @param {ReturnType<typeof import('./model/settle.js').settle>} c.settled
 * @param {import('./model/settle.js').OfferRecord} c.record
 * @param {Parties} c.parties
 */
export function inspectionText({ o, r, settled, record, parties }) {
  const when = jobDates(settled.job);
  const out = [`Hechos del trabajo de pastor en ${jobName(o)}${when ? ` (${when})` : ''}.`];
  if (parties.employerName)
    out.push(`Ganadero: ${parties.employerName}${parties.employerId ? ` (${parties.employerId})` : ''}.`);
  if (r.noContract) out.push('No hubo contrato ni alta en la Seguridad Social.');
  else if ((r.cash?.total ?? 0) >= 1) out.push('Una parte del pago se pactó en negro.');
  out.push(
    `Jornadas por mes: ${jornadasOf(o, settled, record)
      .map((j) => `${monthName(j.month)} ${j.worked}${j.closed ? '' : ' (según lo pactado, mes sin cerrar)'}`)
      .join(', ')}.`,
  );
  const payments = record.payments ?? [];
  if (payments.length) out.push('Cobros recibidos:', ...cobrosLines(payments));
  else if (record.paid === 'none') out.push('No se ha cobrado nada.');
  if (record.end) {
    const how = {
      agreed: 'al final pactado',
      dismissed: 'despedido por el ganadero',
      quit: 'por decisión del pastor',
    };
    out.push(`El trabajo acabó el ${fIso(record.end.date)}, ${how[record.end.how]}.`);
  }
  for (const note of record.evidence ?? []) out.push(`Apunte del ${fIso(note.date)}: ${note.text}`);
  return out.join('\n');
}

/**
 * The fields of the papeleta de conciliación, prefilled from the record, each to copy: `{ id, label, value }`.
 * @param {object} c
 * @param {any} c.o
 * @param {ReturnType<typeof import('./model/settle.js').settle>} c.settled
 * @param {import('./model/settle.js').OfferRecord} c.record
 * @param {Parties} c.parties
 */
export function conciliationFields({ o, settled, record, parties }) {
  const { rows, totals, job } = settled;
  const owing = rows.filter((row) => row.owed > 0);
  // Each month starts a clause, so it is capitalised after the full stop
  const concept = owing
    .map(
      (row) =>
        `${capitalize(monthYear(row.month))}: ${ITEMS.filter((i) => row.items[i].owed > 0)
          .map((i) => `${ITEM_TEXT[i].toLowerCase()} ${fSumE(row.items[i].owed)}`)
          .join(', ')}`,
    )
    .join('; ');
  const dismissed = record.end?.how === 'dismissed';
  return [
    { group: 'general', id: 'worker', label: 'Solicitante (pastor)', value: parties.workerName ?? '' },
    { group: 'general', id: 'employer', label: 'Demandado (ganadero)', value: parties.employerName },
    { group: 'general', id: 'employerId', label: 'NIF o CIF del ganadero', value: parties.employerId ?? '' },
    { group: 'general', id: 'job', label: 'Trabajo', value: `Pastor en ${jobName(o)}` },
    {
      group: 'general',
      id: 'period',
      label: 'Periodo trabajado',
      value: job.from ? `del ${fIso(job.from)}${job.to ? ` al ${fIso(job.to)}` : ''}` : '',
    },
    ...(dismissed
      ? [
          { group: 'dismissal', id: 'dismissalDate', label: 'Fecha del despido', value: fIso(record.end.date) },
          { group: 'dismissal', id: 'dismissalClaim', label: 'Lo que se pide', value: 'Impugnación del despido.' },
        ]
      : []),
    ...(totals.owed > 0
      ? [
          { group: 'amounts', id: 'amount', label: 'Cantidad que se reclama (bruta)', value: fSumE(totals.owed) },
          {
            group: 'amounts',
            id: 'concept',
            label: 'Concepto',
            value: `Cantidades pendientes de pago. ${concept}`.trim(),
          },
        ]
      : []),
  ];
}

/**
 * The one text «Copiar reclamación» copies, from the phase of the offer; null where there is nothing to claim and the
 * entry stays hidden. Offer only or undecided: the offer's own claim. Under way: the talk summary, when something is
 * owed. Finished: the formal letter when something is owed; a dismissal: the papeleta's fields.
 * @param {object} c
 * @param {'offerOnly' | 'undecided' | 'underway' | 'finished'} c.phase
 * @param {boolean} c.dismissed the job ended by dismissal
 * @param {string} c.offerClaim the offer's claim, '' where it has none
 * @param {string} c.summary the talk summary, '' unless owed
 * @param {string} c.request the formal letter, '' unless owed
 * @param {{ label: string, value: string }[]} c.fields the papeleta
 * @returns {string | null}
 */
export function claimToCopy({ phase, dismissed, offerClaim, summary, request, fields }) {
  if (phase === 'underway') return summary || null;
  if (phase === 'finished') {
    if (dismissed)
      return (
        fields
          .filter((f) => f.value)
          .map((f) => `${f.label}: ${f.value}`)
          .join('\n') || null
      );
    return request || null;
  }
  return offerClaim || null;
}
