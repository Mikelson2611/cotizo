// Quote requests ("Solicitudes"): the data a customer's AI agent sends to a contractor.
// Pure functions: no DOM, no storage, no network. Used by the bridge window (customer side),
// the page's inbox (contractor side) and the tests.
//
// HOW A REQUEST TRAVELS (honest version): Cotizo is a static site with no server. A request is
// created and confirmed in the CUSTOMER's browser, which keeps a copy in that browser's own
// storage. To reach the contractor it must be handed off by the customer: a WhatsApp or e-mail
// message that contains a readable summary and a link ending in #lead=<code>. Opening that link
// in the contractor's Cotizo puts the request in the contractor's inbox. Nothing is sent by
// Cotizo itself, and the result never says "delivered".
import { JOB_TYPES, estimate } from "./estimator.js";

export const LEAD_VERSION = 1;
export const MAX_CODE_LENGTH = 4000;

const ID_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function clean(value, max) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Digits for wa.me. Dominican 10-digit numbers (809, 829, 849) get the +1 country code. */
export function normalizePhone(value) {
  if (typeof value !== "string") return null;
  let d = value.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 && /^(809|829|849)/.test(d)) d = "1" + d;
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export function validEmail(value) {
  return typeof value === "string" && value.length <= 120 && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value);
}

export function newLeadId(random) {
  const bytes = new Uint8Array(6);
  (random || globalThis.crypto).getRandomValues(bytes);
  return "R-" + Array.from(bytes, (b) => ID_CHARS[b % ID_CHARS.length]).join("");
}

/** Check the part an AI agent supplies: job type, measurements and a coarse location. */
export function checkJob(type, params, location, overrides) {
  const loc = clean(location, 100);
  if (!loc) return { ok: false, reason: "location is required: the area or sector of the job, not a full street address.", field: "location" };
  const est = estimate(type, params, overrides);
  if (!est.ok) return est;
  return { ok: true, location: loc, estimate: est };
}

/** Check what the customer types in the window. */
export function checkClient(client) {
  const name = clean(client && client.name, 80);
  if (!name) return { ok: false, reason: "Your name is required.", field: "name" };
  const phoneRaw = clean(client && client.phone, 30);
  const emailRaw = clean(client && client.email, 120);
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (phoneRaw && !phone) return { ok: false, reason: "That phone number looks wrong. Include the area code (and the country code if it is not a 809, 829 or 849 number).", field: "phone" };
  if (emailRaw && !validEmail(emailRaw)) return { ok: false, reason: "That e-mail does not look right.", field: "email" };
  if (!phone && !emailRaw) return { ok: false, reason: "Give a WhatsApp/phone number or an e-mail so the contractor can answer.", field: "phone" };
  return { ok: true, client: { name, phone: phone || "", email: emailRaw || "" } };
}

/** Build a lead record. Returns {ok:false, reason, field} when anything is invalid. */
export function buildLead({ type, params, location, client, note }, { id, now, overrides } = {}) {
  const job = checkJob(type, params, location, overrides);
  if (!job.ok) return job;
  const c = checkClient(client);
  if (!c.ok) return c;
  return {
    ok: true,
    lead: {
      v: LEAD_VERSION, id: id || newLeadId(), t: (now || new Date()).toISOString(),
      job: { type, params: JSON.parse(JSON.stringify(params || {})) },
      location: job.location, client: c.client, note: clean(note, 300),
    },
    estimate: job.estimate,
  };
}

function toB64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64Url(code) {
  const bin = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export function encodeLead(lead) {
  return toB64Url(JSON.stringify({ v: lead.v, id: lead.id, t: lead.t, j: lead.job, l: lead.location, c: [lead.client.name, lead.client.phone, lead.client.email], n: lead.note }));
}

/** Decode and fully re-validate a code from a link or a paste. Never trusts the sender. */
export function decodeLead(code, { overrides } = {}) {
  if (typeof code !== "string" || !code || code.length > MAX_CODE_LENGTH || !/^[A-Za-z0-9_-]+$/.test(code)) {
    return { ok: false, reason: "That request code is not valid." };
  }
  let raw;
  try { raw = JSON.parse(fromB64Url(code)); } catch (e) { return { ok: false, reason: "That request code is damaged." }; }
  if (!raw || raw.v !== LEAD_VERSION || typeof raw.id !== "string" || !/^R-[A-Z2-9]{6}$/.test(raw.id) || !raw.j || !Array.isArray(raw.c)) {
    return { ok: false, reason: "That request code is not a Cotizo request (or is from a newer version)." };
  }
  const t = new Date(raw.t);
  if (Number.isNaN(t.getTime())) return { ok: false, reason: "That request code has no valid date." };
  const built = buildLead({ type: raw.j.type, params: raw.j.params, location: raw.l, client: { name: raw.c[0], phone: raw.c[1], email: raw.c[2] }, note: raw.n }, { id: raw.id, now: t, overrides });
  if (!built.ok) return { ok: false, reason: "That request code failed the checks: " + built.reason };
  return built;
}

export const JOB_LABELS = {
  pvc_ceiling: { en: "PVC ceiling", es: "Plafón de PVC" }, drywall_ceiling: { en: "Drywall ceiling", es: "Plafón de drywall" },
  painting: { en: "Painting", es: "Pintura" }, pvc_pipe: { en: "PVC plumbing", es: "Plomería PVC" },
};

function lines(est, lang) {
  return est.lines.map((l) => "- " + (l.name[lang] || l.name.en) + ": " + l.qty + " " + (l.unit[lang] || l.unit.en));
}

/** Readable text of a request, for WhatsApp or e-mail. The link lets a Cotizo inbox import it. */
export function requestText(lead, est, lang, link) {
  const es = lang === "es";
  const L = [];
  L.push((es ? "Solicitud de cotización " : "Quote request ") + lead.id);
  L.push((es ? "Cliente: " : "Client: ") + lead.client.name + (lead.client.phone ? " | WhatsApp/tel: +" + lead.client.phone : "") + (lead.client.email ? " | " + lead.client.email : ""));
  L.push((es ? "Lugar: " : "Location: ") + lead.location);
  L.push((es ? "Trabajo: " : "Job: ") + (JOB_LABELS[lead.job.type] || {})[lang] + " - " + est.summary);
  L.push((es ? "Materiales estimados (con supuestos estándar; el contratista confirma):" : "Estimated materials (standard assumptions; the contractor will confirm):"));
  L.push(...lines(est, lang));
  if (lead.note) L.push((es ? "Nota: " : "Note: ") + lead.note);
  if (link) L.push((es ? "Abrir en Cotizo: " : "Open in Cotizo: ") + link);
  return L.join("\n");
}

export function leadLink(siteBase, lead) {
  return siteBase.replace(/#.*$/, "") + "#lead=" + encodeLead(lead);
}

/** Links the CUSTOMER clicks to hand the request to the contractor. Only the channels the contractor published. */
export function handoff(storefront, lead, est, siteBase) {
  const lang = storefront.language === "en" ? "en" : "es";
  const link = leadLink(siteBase, lead);
  const text = requestText(lead, est, lang, link);
  const out = { text, link, whatsapp: null, email: null };
  const wa = normalizePhone(String(storefront.whatsapp || ""));
  if (wa) out.whatsapp = "https://wa.me/" + wa + "?text=" + encodeURIComponent(text);
  if (validEmail(String(storefront.email || ""))) {
    out.email = "mailto:" + storefront.email + "?subject=" + encodeURIComponent((lang === "es" ? "Solicitud de cotización " : "Quote request ") + lead.id) + "&body=" + encodeURIComponent(text);
  }
  return out;
}

export { JOB_TYPES };
