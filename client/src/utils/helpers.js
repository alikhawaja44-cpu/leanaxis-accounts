// src/utils/helpers.js

// Currency formatter (dynamic, updates with settings)
let _currencyFormatter = new Intl.NumberFormat('en-PK', {
  style: 'currency',
  currency: 'PKR',
  maximumFractionDigits: 0,
});

export function updateCurrencyFormatter(locale, currency) {
  try {
    _currencyFormatter = new Intl.NumberFormat(locale || 'en-PK', {
      style: 'currency',
      currency: currency || 'PKR',
      maximumFractionDigits: 0,
    });
  } catch (e) {
    console.warn('Invalid locale/currency', e);
  }
}

export function formatCurrency(amount) {
  if (amount === undefined || amount === null || isNaN(Number(amount))) {
    return _currencyFormatter.format(0);
  }
  return _currencyFormatter.format(amount);
}

// Tax calculation
export function calculateTax(amount, taxRate = 0) {
  const numAmount = Number(amount) || 0;
  const tax = numAmount * ((Number(taxRate) || 0) / 100);
  return { subtotal: numAmount, tax, total: numAmount + tax };
}

// Invoice total calculation
export function calcInvoiceTotal(items = [], taxRate = 0, discount = 0) {
  // Guard each line item: a null entry in the array used to throw.
  const subtotal = (Array.isArray(items) ? items : []).reduce(
    (s, it) => s + ((parseFloat(it?.qty) || 0) * (parseFloat(it?.rate) || 0)),
    0
  );
  // Clamp to 0–100: the live preview already capped the discount, but the stored
  // calculation did not, so a mistyped 150% produced a negative invoice.
  const pct = Math.min(100, Math.max(0, parseFloat(discount) || 0));
  const discounted = subtotal - (subtotal * (pct / 100));
  const { tax, total } = calculateTax(discounted, taxRate);
  return { subtotal, discounted, tax, total, discountAmount: subtotal - discounted };
}

/**
 * The single source of truth for an invoice's money.
 *
 * This used to be recomputed inline in 24 different places across the app, and
 * they disagreed with each other:
 *   - 13 of them ignored `discount` entirely, over-stating the total on every
 *     discounted invoice (client statements, receivables, dashboard revenue,
 *     the command palette and the "record payment" amount were all affected).
 *   - every one of them ignored `whtDeducted`, so an invoice whose client
 *     withheld tax could never reach a zero balance and stayed on the books
 *     as a phantom receivable forever.
 *
 * `settled` is what actually clears the invoice: cash received plus any tax the
 * client withheld at source (which you never receive but are credited for).
 */
export function invoiceTotals(inv = {}) {
  const { subtotal, discounted, tax, total } = calcInvoiceTotal(
    inv?.items || [], inv?.taxRate, inv?.discount
  );
  const received = Number(inv?.amountReceived) || 0;
  const wht = Number(inv?.whtDeducted) || 0;
  const settled = received + wht;
  const balance = Math.max(0, total - settled);
  // A cent of tolerance so floating-point noise never leaves an invoice "unpaid".
  const isPaid = inv?.status === 'Paid' || (total > 0 && balance <= 0.01);
  return { subtotal, discounted, tax, total, received, wht, settled, balance, isPaid };
}

/**
 * Does a free-text ledger description refer to this client/vendor?
 *
 * Client and vendor statements matched with a bare `description.includes(name)`.
 * That is a substring test, so a client called "Ali" matched "Quality", "Salient"
 * and "Alignment"; a vendor called "AL" matched almost everything. Unrelated
 * transactions were pulled into their statements and their balances came out wrong.
 *
 * This requires the name to appear as a whole word (or whole phrase), and
 * refuses to match on names shorter than two characters.
 */
export function descriptionMatchesParty(description, partyName) {
  const desc = String(description || '').toLowerCase();
  const name = String(partyName || '').toLowerCase().trim().replace(/\s+/g, ' ');
  if (name.length < 2 || !desc) return false;

  // Escape regex metacharacters — names legitimately contain . & ( ) + etc.
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // \b does not fire next to non-word characters (e.g. a trailing "."), so
  // anchor on "start or non-word" / "end or non-word" instead.
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(desc);
}

/**
 * Escapes text before it is interpolated into a hand-built HTML string.
 *
 * The petty-cash ledger printer wrote descriptions, categories and reference
 * numbers straight into a template literal. A description containing "<" broke
 * the printed table, and any markup in a record was executed in the print window.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Parses a stored date as a LOCAL calendar date.
 *
 * `new Date('2026-07-31')` is defined by the spec to mean UTC midnight, but
 * "today" is computed as *local* midnight. In Pakistan (UTC+5) local midnight is
 * 19:00 UTC the previous day, so comparing the two lost a day: an invoice due
 * 31 July still read as "0 days overdue" on 1 August. Every overdue flag, aging
 * bucket and days-overdue count in the app was short by one.
 *
 * Date-only strings are therefore built explicitly in local time. Full
 * timestamps (which carry their own zone) are left alone.
 */
export function parseLocalDate(value) {
  if (!value) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
  const str = String(value).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Today's date as YYYY-MM-DD, in the user's own calendar.
 *
 * `new Date().toISOString().split('T')[0]` was used everywhere for this, but
 * toISOString converts to UTC first. In Pakistan (UTC+5) that means between
 * midnight and 5am it returns *yesterday* — so a payslip entered at 2am was
 * dated a day early, and one entered in the small hours of the 1st fell into
 * the previous month's pay period.
 */
export function todayISO(date) {
  const d = date instanceof Date ? date : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The current month as YYYY-MM, in the user's own calendar. */
export function currentMonthISO(date) {
  return todayISO(date).slice(0, 7);
}

/** Local midnight today — the reference point for all age calculations. */
export function startOfDay(value) {
  const d = value ? parseLocalDate(value) : new Date();
  if (!d) return null;
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

/** Whole days between two dates (b - a), calendar-accurate in local time. */
export function daysBetween(later, earlier) {
  const a = startOfDay(later);
  const b = startOfDay(earlier);
  if (!a || !b) return 0;
  return Math.round((a - b) / 86400000);
}

/** Convenience: just the invoice total. */
export const invoiceTotal = (inv) => invoiceTotals(inv).total;
/** Convenience: what is still owed on an invoice. */
export const invoiceBalance = (inv) => invoiceTotals(inv).balance;

// Hash password (client side, for legacy compat)
export async function hashPassword(password) {
  if (!password) return '';
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}

// CSV export
export function exportToCSV(data, filename) {
  if (!data || !data.length) return;
  const cleanData = data.map(item => {
    const row = { ...item };
    if (row.items && Array.isArray(row.items)) {
      row.items = row.items.map(i => `${i.desc} (${i.qty}x${i.rate})`).join('; ');
    }
    return row;
  });

  import('papaparse').then((mod) => {
    const Papa = mod.default || mod;
    const csv = Papa.unparse(cleanData);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `${filename}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  });
}

// Print helper
export function printDocument(elementId, title) {
  const el = document.getElementById(elementId);
  if (!el) {
    console.error(`printDocument: #${elementId} not found`);
    return false;
  }
  const win = window.open('', '_blank', 'width=900,height=1000');
  // Pop-up blocked: report it instead of failing silently.
  if (!win) return false;

  const styles = Array.from(document.styleSheets)
    .map((ss) => {
      try { return Array.from(ss.cssRules).map((r) => r.cssText).join('\n'); }
      catch (e) { return ''; }
    })
    .filter(Boolean)
    .map((css) => `<style>${css}</style>`)
    .join('');

  win.document.write(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8" />
        <title>${title}</title>
        <style>
          * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
          body { font-family: 'Inter', system-ui, sans-serif; margin: 0; padding: 20px; }
          @media print { body { padding: 0; } }
        </style>
        ${styles}
      </head>
      <body>${el.innerHTML}</body>
    </html>
  `);
  win.document.close();

  // Wait for every image to decode before opening the dialog, or signatures
  // and logos print as blank gaps. Never close the window ourselves: Chrome's
  // print preview is asynchronous and closing it cancels the job.
  let printed = false;
  const go = () => {
    if (printed) return;
    printed = true;
    try { win.focus(); win.print(); } catch (e) { /* user cancelled */ }
  };
  const pending = Array.from(win.document.images).filter((i) => !i.complete);
  if (pending.length === 0) {
    setTimeout(go, 200);
  } else {
    let left = pending.length;
    pending.forEach((i) => { i.onload = i.onerror = () => { if (--left === 0) setTimeout(go, 150); }; });
    setTimeout(go, 3000);
  }
  return true;
}

// PDF download helper
export async function downloadElementAsPDF(elementId, filename) {
  // Uses the browser's own PDF engine via the print dialog rather than
  // html2canvas.
  //
  // html2canvas rasterises the page and silently produced a BLANK file when the
  // element it was given sat outside the viewport. It also cost 669KB of
  // bundle, turned text into an unselectable image, and needed hand-rolled
  // waits for images to decode. The browser already renders PDFs properly:
  // vector text, real fonts, correct page breaks, and it cannot come out blank.
  return printDocument(elementId, String(filename || '').replace(/\.pdf$/i, ''));
}

// Date helpers
export function today() {
  return todayISO();
}

export function formatDate(dateStr) {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (isNaN(d)) return dateStr;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
