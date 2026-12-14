// The quote desk: all of Cotizo's business rules and state, with no DOM.
// The page's buttons and the assistant's actions call these same methods.
// Money is kept in integer cents so totals never drift.
import { JOB_TYPES, DEFAULTS, BASE_ITEMS, assumptionsFor, estimate } from "./estimator.js";

const STORE_KEY = "cotizo.v1";
const MAX_JOBS = 30;
const MAX_EXTRAS = 60;
const MAX_SAVED = 200;

/** In-memory stand-in for localStorage (Node tests, private mode). */
export class MemoryStorage {
  constructor() { this.data = new Map(); }
  getItem(k) { return this.data.has(k) ? this.data.get(k) : null; }
  setItem(k, v) { this.data.set(k, String(v)); }
  removeItem(k) { this.data.delete(k); }
}

function toCents(amount) {
  return Math.round(amount * 100);
}

function emptyQuote() {
  return {
    client: "", title: "", currency: "RD$", lang: "es", marginPct: 0, taxPct: 0,
    validityDays: 15, notes: "", jobs: [], extras: [], nextId: 1,
  };
}

export class Desk {
  /**
   * :param storage: localStorage-like object (getItem/setItem). Defaults to memory.
   * :param clock: function returning a Date, so tests can fix the day.
   * :param onChange: called after every state change, so the page re-renders.
   */
  constructor({ storage, clock, onChange } = {}) {
    this.storage = storage || new MemoryStorage();
    this.clock = clock || (() => new Date());
    this.onChange = onChange || (() => {});
    this.data = { version: 1, prices: {}, overrides: {}, quote: emptyQuote(), saved: [], seq: 0, uiLang: null, profile: { name: "", contact: "" } };
    this.version = 0;
    this.load();
    this.seedPriceBook();
  }

  load() {
    try {
      const raw = this.storage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.version === 1) {
          this.data = { ...this.data, ...parsed, quote: { ...emptyQuote(), ...(parsed.quote || {}) } };
        }
      }
    } catch (error) {
      // A damaged save must never stop the page: start clean and keep the damaged text aside.
      try { this.storage.setItem(STORE_KEY + ".damaged", this.storage.getItem(STORE_KEY) || ""); } catch (e) { /* ignore */ }
    }
  }

  seedPriceBook() {
    for (const [key, item] of Object.entries(BASE_ITEMS)) {
      if (!this.data.prices[key]) {
        this.data.prices[key] = { name: item.name, unit: item.unit, priceCents: null };
      }
    }
  }

  save() {
    this.version += 1;
    try {
      this.storage.setItem(STORE_KEY, JSON.stringify(this.data));
    } catch (error) {
      console.warn("Cotizo could not save to this browser", error);
    }
    this.onChange();
  }

  get quote() { return this.data.quote; }

  refuse(reason, field) {
    return field ? { ok: false, reason, field } : { ok: false, reason };
  }

  // ---- estimating -------------------------------------------------------------------

  /** Pure estimate with the user's assumptions; changes nothing. */
  estimate(type, params) {
    return estimate(type, params, this.data.overrides);
  }

  addJob(type, params, label) {
    if (this.quote.jobs.length >= MAX_JOBS) return this.refuse("A quote can have at most " + MAX_JOBS + " jobs.");
    const est = this.estimate(type, params);
    if (!est.ok) return est;
    const text = typeof label === "string" ? label.trim().slice(0, 60) : "";
    const job = { id: this.quote.nextId++, type, label: text, params: JSON.parse(JSON.stringify(params || {})), summary: est.summary, lines: est.lines };
    for (const line of est.lines) {
      if (!this.data.prices[line.key]) {
        this.data.prices[line.key] = { name: line.name, unit: line.unit, priceCents: null };
      }
    }
    this.quote.jobs.push(job);
    this.save();
    return { ok: true, jobId: job.id, version: this.version, summary: job.summary, totals: this.totalsView() };
  }

  removeJob(id) {
    const i = this.quote.jobs.findIndex((j) => j.id === id);
    if (i < 0) return this.refuse("There is no job " + id + " in this quote.", "jobId");
    this.quote.jobs.splice(i, 1);
    this.save();
    return { ok: true, version: this.version, totals: this.totalsView() };
  }

  /** Re-run every job with the current assumptions (after an assumption changes). */
  recalcJobs() {
    for (const job of this.quote.jobs) {
      const est = this.estimate(job.type, job.params);
      if (est.ok) {
        job.lines = est.lines;
        job.summary = est.summary;
      }
    }
  }

  // ---- prices and assumptions ------------------------------------------------------

  setPrice(key, price) {
    const entry = this.data.prices[key];
    if (!entry) return this.refuse("There is no price-book item " + key + ". Add the job first, or use an id from the state.", "key");
    if (price === null) {
      entry.priceCents = null;
    } else {
      if (typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 100000000) {
        return this.refuse("Price must be a number from 0 to 100,000,000, or null to clear it.", "price");
      }
      entry.priceCents = toCents(price);
    }
    this.save();
    return { ok: true, version: this.version, item: this.priceView(key), totals: this.totalsView() };
  }

  setAssumption(type, name, value) {
    if (!JOB_TYPES.includes(type)) return this.refuse("Unknown job type " + type + ".", "type");
    if (!(name in DEFAULTS[type])) return this.refuse(name + " is not an assumption of " + type + ".", "name");
    const min = name === "wastePct" ? 0 : Number.MIN_VALUE;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value === 0 && name !== "wastePct" || value > 100000) {
      return this.refuse("Value must be a number greater than 0 (wastePct may be 0) and at most 100000.", "value");
    }
    if (name === "wastePct" && value > 100) return this.refuse("wastePct must be 100 or less.", "value");
    if (name === "coats" && (!Number.isInteger(value) || value > 6)) return this.refuse("coats must be a whole number from 1 to 6.", "value");
    this.data.overrides[type] = { ...(this.data.overrides[type] || {}), [name]: value };
    this.recalcJobs();
    this.save();
    return { ok: true, version: this.version, assumptions: assumptionsFor(type, this.data.overrides) };
  }

  resetAssumptions(type) {
    delete this.data.overrides[type];
    this.recalcJobs();
    this.save();
    return { ok: true, version: this.version };
  }

  // ---- extra lines (labor, transport, anything else) ----------------------------------

  addExtra({ kind, description, qty, unit, unitPrice }) {
    if (this.quote.extras.length >= MAX_EXTRAS) return this.refuse("A quote can have at most " + MAX_EXTRAS + " extra lines.");
    if (!["labor", "material", "other"].includes(kind)) return this.refuse("kind must be labor, material or other.", "kind");
    const d = typeof description === "string" ? description.trim() : "";
    if (!d || d.length > 80) return this.refuse("Description is required (up to 80 characters).", "description");
    if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > 100000) return this.refuse("qty must be greater than 0.", "qty");
    if (typeof unitPrice !== "number" || !Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice > 100000000) return this.refuse("unitPrice must be 0 or more.", "unitPrice");
    const u = typeof unit === "string" && unit.trim() ? unit.trim().slice(0, 12) : "u";
    const extra = { id: this.quote.nextId++, kind, description: d, qty, unit: u, unitPriceCents: toCents(unitPrice) };
    this.quote.extras.push(extra);
    this.save();
    return { ok: true, extraId: extra.id, version: this.version, totals: this.totalsView() };
  }

  removeExtra(id) {
    const i = this.quote.extras.findIndex((e) => e.id === id);
    if (i < 0) return this.refuse("There is no extra line " + id + ".", "extraId");
    this.quote.extras.splice(i, 1);
    this.save();
    return { ok: true, version: this.version, totals: this.totalsView() };
  }

  // ---- quote details -------------------------------------------------------------------

  setDetails(d) {
    const q = this.quote;
    const next = {};
    if (d.client !== undefined) {
      if (typeof d.client !== "string" || d.client.length > 80) return this.refuse("client must be text up to 80 characters.", "client");
      next.client = d.client.trim();
    }
    if (d.title !== undefined) {
      if (typeof d.title !== "string" || d.title.length > 100) return this.refuse("title must be text up to 100 characters.", "title");
      next.title = d.title.trim();
    }
    if (d.currency !== undefined) {
      if (typeof d.currency !== "string" || !d.currency.trim() || d.currency.length > 6) return this.refuse("currency must be a short label such as RD$ or USD.", "currency");
      next.currency = d.currency.trim();
    }
    if (d.lang !== undefined) {
      if (!["en", "es"].includes(d.lang)) return this.refuse("lang must be en or es.", "lang");
      next.lang = d.lang;
    }
    if (d.marginPct !== undefined) {
      if (typeof d.marginPct !== "number" || !(d.marginPct >= 0 && d.marginPct <= 300)) return this.refuse("marginPct must be from 0 to 300.", "marginPct");
      next.marginPct = d.marginPct;
    }
    if (d.taxPct !== undefined) {
      if (typeof d.taxPct !== "number" || !(d.taxPct >= 0 && d.taxPct <= 50)) return this.refuse("taxPct must be from 0 to 50 (0 = no tax; 18 = ITBIS in the Dominican Republic).", "taxPct");
      next.taxPct = d.taxPct;
    }
    if (d.validityDays !== undefined) {
      if (!Number.isInteger(d.validityDays) || d.validityDays < 1 || d.validityDays > 365) return this.refuse("validityDays must be a whole number from 1 to 365.", "validityDays");
      next.validityDays = d.validityDays;
    }
    if (d.notes !== undefined) {
      if (typeof d.notes !== "string" || d.notes.length > 500) return this.refuse("notes must be text up to 500 characters.", "notes");
      next.notes = d.notes.trim();
    }
    Object.assign(q, next);
    this.save();
    return { ok: true, version: this.version, totals: this.totalsView() };
  }

  setProfile(p) {
    const name = typeof p.name === "string" ? p.name.trim() : "";
    const contact = typeof p.contact === "string" ? p.contact.trim() : "";
    if (name.length > 60 || contact.length > 80) return this.refuse("Business name up to 60 characters and contact up to 80.");
    this.data.profile = { name, contact };
    this.save();
    return { ok: true };
  }

  setUiLang(lang) {
    if (!["en", "es"].includes(lang)) return this.refuse("lang must be en or es.", "lang");
    this.data.uiLang = lang;
    this.save();
    return { ok: true };
  }

  // ---- totals ----------------------------------------------------------------------------

  /** Every priced line of the quote, with its cents (null when its price is missing). */
  lines() {
    const out = [];
    for (const job of this.quote.jobs) {
      for (const line of job.lines) {
        const price = this.data.prices[line.key];
        const unitCents = price ? price.priceCents : null;
        out.push({ jobId: job.id, kind: "material", key: line.key, name: line.name, unit: line.unit, qty: line.qty, unitCents,
          totalCents: unitCents === null ? null : Math.round(unitCents * line.qty), basis: line.basis });
      }
    }
    for (const e of this.quote.extras) {
      out.push({ extraId: e.id, kind: e.kind, key: null, name: { en: e.description, es: e.description }, unit: { en: e.unit, es: e.unit },
        qty: e.qty, unitCents: e.unitPriceCents, totalCents: Math.round(e.unitPriceCents * e.qty), basis: "" });
    }
    return out;
  }

  totals() {
    const lines = this.lines();
    let materials = 0;
    let labor = 0;
    let other = 0;
    const missing = [];
    for (const l of lines) {
      if (l.totalCents === null) {
        if (!missing.includes(l.key)) missing.push(l.key);
        continue;
      }
      if (l.kind === "labor") labor += l.totalCents;
      else if (l.kind === "other") other += l.totalCents;
      else materials += l.totalCents;
    }
    const subtotal = materials + labor + other;
    const margin = Math.round((subtotal * this.quote.marginPct) / 100);
    const taxable = subtotal + margin;
    const tax = Math.round((taxable * this.quote.taxPct) / 100);
    return {
      materialsCents: materials, laborCents: labor, otherCents: other, subtotalCents: subtotal,
      marginCents: margin, taxCents: tax, totalCents: taxable + tax,
      missingPrices: missing, complete: missing.length === 0 && lines.length > 0, lineCount: lines.length,
    };
  }

  /** The totals as text the page and the assistant show; the assistant never recomputes money. */
  totalsView() {
    const t = this.totals();
    const fmt = (c) => this.money(c);
    return {
      materials: fmt(t.materialsCents), labor: fmt(t.laborCents), other: fmt(t.otherCents), subtotal: fmt(t.subtotalCents),
      margin: fmt(t.marginCents), tax: fmt(t.taxCents), total: fmt(t.totalCents), complete: t.complete, missingPriceKeys: t.missingPrices,
    };
  }

  money(cents, currency) {
    const c = currency || this.quote.currency;
    if (cents === null || cents === undefined) return "-";
    const neg = cents < 0 ? "-" : "";
    const abs = Math.abs(cents);
    const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return neg + c + " " + whole + "." + String(abs % 100).padStart(2, "0");
  }

  priceView(key) {
    const p = this.data.prices[key];
    return { key, name: p.name, unit: p.unit, price: p.priceCents === null ? null : p.priceCents / 100, priceText: this.money(p.priceCents) };
  }

  // ---- saving, numbering, backups --------------------------------------------------------

  /** Read-only check used by save_quote and by its confirmation dialog. */
  checkSave() {
    const t = this.totals();
    if (this.quote.jobs.length + this.quote.extras.length === 0) return this.refuse("The quote is empty. Add a job or an extra line first.");
    if (!this.quote.client) return this.refuse("Add the client's name before saving.", "client");
    if (!t.complete) {
      const names = t.missingPrices.map((k) => (this.data.prices[k] ? this.data.prices[k].name.en : k));
      return this.refuse(t.missingPrices.length + " item(s) have no price yet: " + names.join(", ") + ". Set their prices first.", "price");
    }
    if (this.data.saved.length >= MAX_SAVED) return this.refuse("Too many saved quotes. Delete some first.");
    return { ok: true, number: this.nextNumber(), client: this.quote.client, total: this.money(t.totalCents), totalCents: t.totalCents, lines: t.lineCount };
  }

  nextNumber() {
    return "COT-" + String(this.data.seq + 1).padStart(4, "0");
  }

  saveQuote(expectedVersion) {
    if (expectedVersion !== undefined && expectedVersion !== this.version) {
      return this.refuse("The quote changed (version " + this.version + ", you saw " + expectedVersion + "). Read it again.", "expectedVersion");
    }
    const check = this.checkSave();
    if (!check.ok) return check;
    const t = this.totals();
    this.data.seq += 1;
    const date = this.clock().toISOString().slice(0, 10);
    const snapshot = JSON.parse(JSON.stringify({ quote: this.quote, lines: this.lines(), totals: t }));
    this.data.saved.push({ number: check.number, date, client: this.quote.client, title: this.quote.title, totalCents: t.totalCents, currency: this.quote.currency, snapshot });
    this.save();
    return { ok: true, number: check.number, date, total: check.total, version: this.version };
  }

  deleteSaved(number) {
    const i = this.data.saved.findIndex((s) => s.number === number);
    if (i < 0) return this.refuse("There is no saved quote " + number + ".", "number");
    this.data.saved.splice(i, 1);
    this.save();
    return { ok: true };
  }

  /** Copy a saved quote's jobs and extras back into the draft, to edit or reuse. */
  loadSaved(number) {
    const s = this.data.saved.find((x) => x.number === number);
    if (!s) return this.refuse("There is no saved quote " + number + ".", "number");
    this.data.quote = JSON.parse(JSON.stringify(s.snapshot.quote));
    this.recalcJobs();
    this.save();
    return { ok: true, version: this.version };
  }

  newQuote() {
    const keep = { currency: this.quote.currency, lang: this.quote.lang, taxPct: this.quote.taxPct, marginPct: this.quote.marginPct, validityDays: this.quote.validityDays };
    this.data.quote = { ...emptyQuote(), ...keep };
    this.save();
    return { ok: true, version: this.version };
  }

  exportBackup() {
    return JSON.stringify({ app: "cotizo", exportedAt: this.clock().toISOString(), data: this.data }, null, 2);
  }

  importBackup(text) {
    let parsed;
    try { parsed = JSON.parse(text); } catch (e) { return this.refuse("That file is not valid JSON."); }
    if (!parsed || parsed.app !== "cotizo" || !parsed.data || parsed.data.version !== 1 || !parsed.data.quote || typeof parsed.data.prices !== "object") {
      return this.refuse("That file is not a Cotizo backup.");
    }
    this.data = { ...this.data, ...parsed.data, quote: { ...emptyQuote(), ...parsed.data.quote } };
    this.seedPriceBook();
    this.recalcJobs();
    this.save();
    return { ok: true };
  }

  // ---- views ---------------------------------------------------------------------------------

  /** Plain-text quote for WhatsApp or e-mail, in the quote's language. */
  quoteText(lang) {
    const L = lang || this.quote.lang;
    const q = this.quote;
    const t = this.totals();
    const es = L === "es";
    const out = [];
    out.push((es ? "COTIZACIÓN" : "QUOTE") + (q.title ? " - " + q.title : ""));
    if (q.client) out.push((es ? "Cliente: " : "Client: ") + q.client);
    out.push("");
    for (const l of this.lines()) {
      const name = l.name[L] || l.name.en;
      const unit = l.unit[L] || l.unit.en;
      out.push("- " + name + ": " + l.qty + " " + unit + (l.totalCents === null ? " (" + (es ? "sin precio" : "no price") + ")" : " x " + this.money(l.unitCents) + " = " + this.money(l.totalCents)));
    }
    out.push("");
    if (q.marginPct) out.push((es ? "Subtotal: " : "Subtotal: ") + this.money(t.subtotalCents));
    if (q.taxPct) out.push((es ? "Impuesto (" : "Tax (") + q.taxPct + "%): " + this.money(t.taxCents));
    out.push("TOTAL: " + this.money(t.totalCents) + (t.complete ? "" : (es ? " (INCOMPLETO: faltan precios)" : " (INCOMPLETE: prices missing)")));
    out.push((es ? "Válida por " : "Valid for ") + q.validityDays + (es ? " días." : " days."));
    if (q.notes) out.push(q.notes);
    return out.join("\n");
  }

  /** Plain JSON for the page, the assistant and the tests. Copies, never live objects. */
  getState() {
    const q = this.quote;
    const t = this.totals();
    const fmt = (c) => this.money(c);
    return {
      version: this.version,
      today: this.clock().toISOString().slice(0, 10),
      nextQuoteNumber: this.nextNumber(),
      jobTypes: JOB_TYPES,
      quote: {
        client: q.client, title: q.title, currency: q.currency, lang: q.lang, marginPct: q.marginPct, taxPct: q.taxPct,
        validityDays: q.validityDays, notes: q.notes,
        jobs: q.jobs.map((j) => ({ id: j.id, type: j.type, label: j.label, summary: j.summary, params: j.params,
          lines: j.lines.map((l) => ({ key: l.key, name: l.name.en, qty: l.qty, unit: l.unit.en, basis: l.basis })) })),
        extras: q.extras.map((e) => ({ id: e.id, kind: e.kind, description: e.description, qty: e.qty, unit: e.unit, unitPrice: e.unitPriceCents / 100 })),
      },
      totals: this.totalsView(),
      priceBook: Object.keys(this.data.prices).map((k) => {
        const v = this.priceView(k);
        return { key: k, name: v.name.en, unit: v.unit.en, price: v.price };
      }),
      assumptions: Object.fromEntries(JOB_TYPES.map((jt) => [jt, assumptionsFor(jt, this.data.overrides)])),
      saved: this.data.saved.map((s) => ({ number: s.number, date: s.date, client: s.client, title: s.title, total: this.money(s.totalCents, s.currency) })),
    };
  }
}
