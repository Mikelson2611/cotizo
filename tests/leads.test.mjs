// Tests for quote requests ("Solicitudes"): validation, the hand-off links, the inbox and the
// contractor's one-click "price and send". No network, no LLM.
import assert from "node:assert/strict";
import test from "node:test";
import { Desk } from "../js/desk.js";
import { buildLead, checkClient, decodeLead, encodeLead, handoff, normalizePhone, requestText, newLeadId } from "../js/leads.js";
import { estimate } from "../js/estimator.js";
import { RequestWindow } from "../bridge/request-window.js";

const NOW = new Date("2026-12-14T12:00:00Z");
const REQ = { type: "pvc_ceiling", params: { lengthM: 4, widthM: 3 }, location: "Los Alcarrizos, Santo Domingo Oeste", client: { name: "Maria Perez", phone: "(809) 555-0142", email: "" }, note: "Kitchen" };
const desk = () => new Desk({ clock: () => NOW });
const lead = () => { const b = buildLead(REQ, { id: "R-ABC234", now: NOW }); assert.equal(b.ok, true); return b; };

test("phone numbers: Dominican 10-digit numbers get +1, others need a country code, junk is refused", () => {
  assert.equal(normalizePhone("(809) 555-0142"), "18095550142");
  assert.equal(normalizePhone("829-555-0142"), "18295550142");
  assert.equal(normalizePhone("+1 849 555 0142"), "18495550142");
  assert.equal(normalizePhone("+34 600 123 456"), "34600123456");
  assert.equal(normalizePhone("0034600123456"), "34600123456");
  for (const bad of ["", "abc", "12345", "555-0142", "1".repeat(16), null, 5]) assert.equal(normalizePhone(bad), null, String(bad));
});

test("a request needs a located, valid job and a client with a way to answer", () => {
  assert.equal(buildLead({ ...REQ, location: "  " }).field, "location");
  assert.equal(buildLead({ ...REQ, type: "roof" }).field, "type");
  assert.equal(buildLead({ ...REQ, params: { lengthM: 4 } }).field, "widthM");
  assert.equal(buildLead({ ...REQ, params: { lengthM: -4, widthM: 3 } }).ok, false);
  assert.equal(checkClient({ name: "", phone: "8095550142" }).field, "name");
  assert.equal(checkClient({ name: "Ana" }).field, "phone");                       // no way to answer
  assert.equal(checkClient({ name: "Ana", phone: "12" }).field, "phone");
  assert.equal(checkClient({ name: "Ana", email: "not-an-email" }).field, "email");
  const ok = checkClient({ name: " Ana\n\tLopez ", email: "ana@example.com" });
  assert.deepEqual(ok.client, { name: "Ana Lopez", phone: "", email: "ana@example.com" });
});

test("a request carries the job and the contact, and no price", () => {
  const b = lead();
  assert.equal(b.lead.id, "R-ABC234");
  assert.equal(b.lead.client.phone, "18095550142");
  assert.equal(JSON.stringify(b).match(/price|cents/i), null);
  assert.equal(b.estimate.lines.find((l) => l.key === "pvc_ceiling_panel").qty, 9);
  assert.match(newLeadId(), /^R-[A-Z2-9]{6}$/);
});

test("encode/decode round-trips, and every damaged or forged code is refused", () => {
  const { lead: l } = lead();
  const code = encodeLead(l);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  const back = decodeLead(code);
  assert.equal(back.ok, true);
  assert.deepEqual(back.lead, l);
  const forge = (patch) => encodeLead({ ...l, ...patch });
  const raw = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  for (const bad of ["", "###", "a".repeat(5000), "e30", code.slice(0, 20), raw({ v: 2 }),
    raw({ v: 1, id: "../x", t: l.t, j: l.job, l: "x", c: ["a", "", "a@b.co"], n: "" }),
    raw({ v: 1, id: "R-ABC234", t: "never", j: l.job, l: "x", c: ["a", "", "a@b.co"], n: "" }),
    raw({ v: 1, id: "R-ABC234", t: l.t, j: { type: "painting", params: { areaM2: -5 } }, l: "x", c: ["a", "", "a@b.co"], n: "" }),
    raw({ v: 1, id: "R-ABC234", t: l.t, j: { type: "pvc_ceiling", params: { lengthM: 4, widthM: 3 } }, l: "x", c: ["", "", ""], n: "" }),
    null, 42]) {
    assert.equal(decodeLead(bad).ok, false, String(bad).slice(0, 30));
  }
  // markup in a name is kept as plain text (the page renders with textContent) and capped
  const xss = decodeLead(forge({ client: { name: "<img src=x onerror=alert(1)>" + "A".repeat(200), phone: "18095550142", email: "" } }));
  assert.equal(xss.ok, true);
  assert.ok(xss.lead.client.name.length <= 80);
});

test("hand-off links exist only for the channels the contractor published", () => {
  const { lead: l, estimate: est } = lead();
  const base = "https://example.org/cotizo/";
  const none = handoff({}, l, est, base);
  assert.equal(none.whatsapp, null);
  assert.equal(none.email, null);
  assert.match(none.text, /R-ABC234/);
  assert.match(none.text, /#lead=/);
  const both = handoff({ whatsapp: "809 555 0199", email: "obras@example.com", language: "en" }, l, est, base);
  assert.match(both.whatsapp, /^https:\/\/wa\.me\/18095550199\?text=/);
  assert.match(both.email, /^mailto:obras@example\.com\?subject=/);
  assert.match(decodeURIComponent(both.whatsapp), /Quote request R-ABC234/);
  assert.doesNotMatch(both.text, /price|RD\$/i);
  const es = handoff({ whatsapp: "8095550199" }, l, est, base);
  assert.match(es.text, /Solicitud de cotización/);
  assert.equal(handoff({ whatsapp: "nope", email: "bad" }, l, est, base).whatsapp, null);
  // the link round-trips into an inbox
  const code = both.link.split("#lead=")[1];
  assert.equal(decodeLead(code).lead.id, "R-ABC234");
  assert.match(requestText(l, est, "es", ""), /Cliente: Maria Perez/);
});

test("inbox: a pasted code or a full link is imported once, bad ones change nothing", () => {
  const d = desk();
  const { lead: l } = lead();
  const link = "https://x.example/cotizo/#lead=" + encodeLead(l);
  const r = d.importLeadCode(link, "link");
  assert.equal(r.ok, true);
  assert.equal(d.data.leads[0].status, "new");
  assert.equal(d.data.leads[0].source, "link");
  assert.equal(d.importLeadCode(encodeLead(l)).ok, false);       // same request twice
  const before = JSON.stringify(d.data);
  for (const bad of ["", "zzz", "#lead=", "https://x/#lead=AAAA"]) assert.equal(d.importLeadCode(bad).ok, false);
  assert.equal(JSON.stringify(d.data), before);
  const view = d.leadViews()[0];
  assert.deepEqual([view.client, view.location, view.status, view.hasWhatsApp, view.hasEmail], ["Maria Perez", "Los Alcarrizos, Santo Domingo Oeste", "new", true, false]);
  assert.match(view.job, /PVC/i);
  assert.equal(d.getState().requests.length, 1);
});

test("price and send: opens the request as a quote, asks for missing prices, then gives reply links", () => {
  const d = desk();
  d.receiveLead(lead().lead, "this browser");
  const first = d.priceLead("R-ABC234");
  assert.equal(first.ok, true);
  assert.equal(first.complete, false);
  assert.ok(first.missing.length >= 4);
  assert.equal(d.quote.client, "Maria Perez");
  assert.equal(d.quote.jobs.length, 1);
  assert.equal(d.quote.leadId, "R-ABC234");
  assert.equal(d.findLead("R-ABC234").status, "quoting");
  assert.equal(d.replyLinks("R-ABC234").ok, false);               // never a reply with missing prices
  d.priceLead("R-ABC234");                                         // pressing again does not add the job twice
  assert.equal(d.quote.jobs.length, 1);
  for (const k of d.totals().missingPrices) d.setPrice(k, 100);
  const done = d.priceLead("R-ABC234");
  assert.equal(done.complete, true);
  assert.match(done.whatsapp, /^https:\/\/wa\.me\/18095550142\?text=/);
  assert.equal(done.email, null);                                  // the client gave no e-mail
  assert.match(decodeURIComponent(done.whatsapp), /RD\$/);
  assert.match(done.total, /^RD\$ /);
  assert.equal(d.markLead("R-ABC234", "quoted").ok, true);
  assert.equal(d.markLead("R-ABC234", "bogus").ok, false);
});

test("price and send refuses to overwrite a quote in progress, and a new quote clears the link", () => {
  const d = desk();
  d.receiveLead(lead().lead, "link");
  d.addExtra({ kind: "labor", description: "Other job", qty: 1, unit: "u", unitPrice: 50 });
  const r = d.priceLead("R-ABC234");
  assert.equal(r.ok, false);
  assert.equal(r.field, "quote");
  d.newQuote();
  assert.equal(d.priceLead("R-ABC234").ok, true);
  d.newQuote();
  assert.equal(d.quote.leadId, null);
  assert.equal(d.priceLead("R-NOPE22").ok, false);
});

test("deleting a request removes it and detaches the draft; the inbox survives a backup round-trip", () => {
  const d = desk();
  d.receiveLead(lead().lead, "link");
  d.priceLead("R-ABC234");
  const e = desk();
  assert.equal(e.importBackup(d.exportBackup()).ok, true);
  assert.equal(e.data.leads.length, 1);
  assert.equal(d.deleteLead("R-ABC234").ok, true);
  assert.equal(d.data.leads.length, 0);
  assert.equal(d.quote.leadId, null);
  assert.equal(d.deleteLead("R-ABC234").ok, false);
});

test("the public storefront holds contact channels only: no quote, price or request data", () => {
  const d = desk();
  assert.equal(d.setProfile({ name: "Pedro Servicios", whatsapp: "829 555 0100", email: "pedro@example.com", area: "Santo Domingo Oeste" }).ok, true);
  d.receiveLead(lead().lead, "link");
  d.setPrice("paint_gallon", 12345);
  const s = d.storefront();
  assert.equal(s.whatsapp, "18295550100");
  assert.deepEqual(Object.keys(s).sort(), ["acceptsRequestsFrom", "email", "language", "name", "serviceArea", "services", "whatsapp"]);
  assert.doesNotMatch(JSON.stringify(s), /Maria|R-ABC234|12345/);
  assert.equal(d.setProfile({ whatsapp: "12" }).ok, false);
  assert.equal(d.setProfile({ email: "x" }).ok, false);
  assert.equal(d.data.profile.whatsapp, "18295550100");
});

test("request_quote refuses bad requests before any window opens", async () => {
  const sf = { name: "Pedro", services: ["pvc_ceiling", "painting"], whatsapp: "8295550100" };
  const def = RequestWindow.definition(sf, { type: { type: "string" }, location: { type: "string" } });
  assert.equal(def.name, "request_quote");
  assert.equal(def.availability, "bridge");
  assert.equal(def.effect, "write");
  const run = (args) => def.execute(args, { callerOrigin: "https://shop.example" });
  assert.match((await run({ type: "pvc_pipe", location: "Santiago", runs: [{ diameter: "1/2\"", lengthM: 3 }] })).reason, /does not offer/);
  assert.equal((await run({ type: "pvc_ceiling", location: "  ", lengthM: 4, widthM: 3 })).field, "location");
  assert.equal((await run({ type: "pvc_ceiling", location: "Santiago", lengthM: 4 })).field, "widthM");
  assert.equal((await run({ type: "painting", location: "Santiago", areaM2: 10, openingsM2: 20 })).ok, false);
});

test("what the calling assistant gets back never includes the customer's contact, and never says delivered", () => {
  const { lead: l, estimate: est } = lead();
  const base = { lead: l, sent: [] };
  const none = RequestWindow.result(base, est);
  assert.equal(none.ok, true);
  assert.equal(none.reference, "R-ABC234");
  assert.equal(none.delivery.status, "not_sent_yet");
  assert.match(none.delivery.note, /NOT received/);
  const wa = RequestWindow.result({ ...base, sent: ["whatsapp"] }, est);
  assert.equal(wa.delivery.status, "customer_opened_whatsapp");
  assert.equal(RequestWindow.result({ ...base, sent: ["copied"] }, est).delivery.status, "customer_copied_text");
  for (const r of [none, wa]) {
    const text = JSON.stringify(r);
    assert.doesNotMatch(text, /Maria|Perez|5550142|18095550142|@/);
    assert.doesNotMatch(text, /delivered|received by/i);
    assert.equal(r.materials.find((m) => /panel/i.test(m.item)).qty, 9);
    assert.equal(r.prices, "none (the contractor sets them)");
  }
});

test("the take-off in a request equals the estimator's, so the contractor sees the same numbers", () => {
  const { estimate: est } = lead();
  const direct = estimate("pvc_ceiling", { lengthM: 4, widthM: 3 });
  assert.deepEqual(est.lines.map((x) => [x.key, x.qty]), direct.lines.map((x) => [x.key, x.qty]));
});
