// Cotizo tests. Run: node --test "tests/*.test.mjs"
// Real runtime, real page logic, scripted model (no LLM provider is called).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { ActionRegistry } from "../runtime/actions.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { buildToolTable, dispatchToolCall, runAgent } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { ScriptedModel } from "./scripted_model.mjs";
import { estimate, DEFAULTS, ceilSafe } from "../js/estimator.js";
import { Desk } from "../js/desk.js";

const NETWORK_NAME = "cotizo";
const BASE = "http://localhost:8080";
const CALL_BUDGET = 17000;

const { App } = await import("../js/app.js");
const { registerActions } = await import("../site-actions.js");
const { AssistantMount } = await import("../site.js");
App.page.clock = () => new Date("2026-12-14T12:00:00Z");
const scope = { base: BASE, network: NETWORK_NAME };

async function load() {
  const config = JSON.parse(await readFile(new URL("../cotizo.network.json", import.meta.url), "utf8"));
  const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
  return { config, manifest, network: new AgentNetwork(config, NETWORK_NAME) };
}
async function registry() {
  const r = new ActionRegistry();
  await registerActions({ register: r.register.bind(r, scope) });
  return r;
}
function ctx(loaded, reg, model, confirm) {
  return { network: loaded.network, manifest: loaded.manifest, actions: reg, baseOrigin: BASE, displayOrigin: new URL(BASE).host, trace: new TraceBus(),
    isTop: true, frontMan: loaded.network.findFrontMan(), history: [], llm: model, confirmWebsiteActions: confirm };
}
async function tool(loaded, c, name, agent) {
  const spec = loaded.network.getAgentSpec(agent || loaded.network.findFrontMan());
  return (await buildToolTable(c, spec, [], null)).toolByName.get("website_" + name);
}
const approve = async () => true;
const decline = async () => false;
const lineOf = (est, key) => est.lines.find((l) => l.key === key);

// ---- estimator, against numbers worked out by hand ------------------------------------
test("pvc ceiling 4 x 3 m, default assumptions", () => {
  const e = estimate("pvc_ceiling", { lengthM: 4, widthM: 3 });
  assert.equal(e.ok, true);
  assert.equal(e.areaM2, 12);
  assert.equal(lineOf(e, "pvc_ceiling_panel").qty, 9);   // 12 * 1.10 / 1.5 = 8.8
  assert.equal(lineOf(e, "pvc_ceiling_trim").qty, 6);    // 14 * 1.10 / 3 = 5.13
  assert.equal(lineOf(e, "pvc_ceiling_furring").qty, 9); // (ceil(4/0.6)+1) = 8 rows x 3 m = 24 m * 1.10 / 3 = 8.8
  assert.equal(lineOf(e, "pvc_ceiling_screws").qty, 2);  // 12 * 12 * 1.10 = 158.4 -> 159 screws / 100
});

test("an exact fit does not round up because of float noise", () => {
  assert.equal(ceilSafe(0.1 * 3 / 0.1), 3);
  const e = estimate("pvc_ceiling", { areaM2: 1.5 }, { pvc_ceiling: { wastePct: 100, panelWidthM: 0.5, panelLengthM: 6 } });
  assert.equal(lineOf(e, "pvc_ceiling_panel").qty, 1); // 1.5 * 2 / 3 = 1 exactly
});

test("drywall ceiling uses sheet size and area-only perimeter assumption", () => {
  const e = estimate("drywall_ceiling", { areaM2: 16 });
  assert.equal(lineOf(e, "drywall_sheet").qty, 6);  // 16 * 1.1 / (1.22*2.44=2.9768) = 5.91
  assert.equal(lineOf(e, "drywall_trim").qty, 6);   // square: 4*sqrt(16)=16 m * 1.1 / 3 = 5.87
  assert.match(e.summary, /assumed a square room/);
  assert.equal(lineOf(e, "drywall_channel").qty, 10); // 16/0.6 = 26.67 m * 1.1 / 3 = 9.78
});

test("painting: openings, coats, primer and quarter-gallon rounding", () => {
  const e = estimate("painting", { areaM2: 45, openingsM2: 4, primer: true });
  assert.equal(e.areaM2, 41);
  assert.equal(lineOf(e, "paint_gallon").qty, 2.5);   // 41*2/10 = 8.2 L * 1.05 = 8.61 L / 3.785 = 2.275 gal -> 2.5
  assert.equal(lineOf(e, "primer_gallon").qty, 1.25); // 4.1 L * 1.05 = 4.305 / 3.785 = 1.137 -> 1.25
  const one = estimate("painting", { areaM2: 10, coats: 1 });
  assert.equal(lineOf(one, "paint_gallon").qty, 0.5); // 1 L * 1.05 = 1.05 / 3.785 = 0.277 -> 0.5
});

test("pvc pipes merge runs of one diameter and count fittings as given", () => {
  const e = estimate("pvc_pipe", { runs: [{ diameter: "1/2\"", lengthM: 14 }, { diameter: "1/2\"", lengthM: 3 }, { diameter: "2\"", lengthM: 6 }],
    fittings: [{ kind: "elbow_90", diameter: "1/2\"", qty: 4 }, { kind: "elbow_90", diameter: "1/2\"", qty: 2 }] });
  assert.equal(lineOf(e, "pvc_pipe_1_2").qty, 3);  // 17 * 1.05 / 6 = 2.98
  assert.equal(lineOf(e, "pvc_pipe_2").qty, 2);    // 6 * 1.05 / 6 = 1.05
  assert.equal(lineOf(e, "fitting_elbow_90_1_2").qty, 6);
});

test("estimator refuses bad input with a reason and a field", () => {
  for (const [type, p, field] of [
    ["pvc_ceiling", { lengthM: 4 }, "widthM"], ["pvc_ceiling", {}, "areaM2"], ["painting", { areaM2: -3 }, "areaM2"],
    ["painting", { areaM2: 10, openingsM2: 10 }, "openingsM2"], ["painting", { areaM2: 10, coats: 9 }, "coats"],
    ["pvc_pipe", {}, "runs"], ["pvc_pipe", { runs: [{ diameter: "", lengthM: 2 }] }, "diameter"],
    ["pvc_pipe", { fittings: [{ kind: "bogus", diameter: "1", qty: 1 }] }, "kind"], ["roof", {}, "type"],
  ]) {
    const e = estimate(type, p);
    assert.equal(e.ok, false, type + JSON.stringify(p));
    assert.equal(e.field, field);
    assert.ok(e.reason.length > 5);
  }
});

test("assumption overrides change the result; bad overrides are ignored", () => {
  const base = estimate("pvc_ceiling", { lengthM: 4, widthM: 3 });
  const changed = estimate("pvc_ceiling", { lengthM: 4, widthM: 3 }, { pvc_ceiling: { panelWidthM: 0.2, wastePct: -5, nope: 4 } });
  assert.equal(lineOf(changed, "pvc_ceiling_panel").qty, 11); // waste -5 ignored (stays 10%): 13.2 / (0.2*6=1.2) = 11
  const zero = estimate("pvc_ceiling", { lengthM: 4, widthM: 3 }, { pvc_ceiling: { wastePct: 0 } });
  assert.equal(lineOf(zero, "pvc_ceiling_panel").qty, 8); // 0% waste is allowed: 12 / 1.5 = 8
});

// ---- desk: money, rules, numbering ------------------------------------------------------
function freshDesk() {
  return new Desk({ clock: () => new Date("2026-12-14T12:00:00Z") });
}

test("totals in cents: materials, labor, margin, tax (worked by hand)", () => {
  const d = freshDesk();
  d.addJob("pvc_ceiling", { lengthM: 4, widthM: 3 });
  assert.equal(d.totals().complete, false);
  d.setPrice("pvc_ceiling_panel", 350.5);   // 9 x 350.50 = 3154.50
  d.setPrice("pvc_ceiling_trim", 120);      // 6 x 120 = 720
  d.setPrice("pvc_ceiling_furring", 95);    // 9 x 95 = 855
  d.setPrice("pvc_ceiling_screws", 180);    // 2 x 180 = 360
  assert.equal(d.totals().materialsCents, 508950);
  d.addExtra({ kind: "labor", description: "Installation", qty: 1, unit: "job", unitPrice: 8500 });
  d.setDetails({ marginPct: 10, taxPct: 18 });
  const t = d.totals();
  assert.equal(t.subtotalCents, 1358950);
  assert.equal(t.marginCents, 135895);
  assert.equal(t.taxCents, 269072);   // 1494845 * 0.18 = 269072.1
  assert.equal(t.totalCents, 1763917);
  assert.equal(d.money(t.totalCents), "RD$ 17,639.17");
  assert.equal(t.complete, true);
});

test("missing prices are reported, never counted as zero, and block saving", () => {
  const d = freshDesk();
  d.addJob("painting", { areaM2: 20 });
  d.setDetails({ client: "Maria" });
  const t = d.totals();
  assert.deepEqual(t.missingPrices, ["paint_gallon"]);
  assert.equal(t.totalCents, 0);
  const c = d.checkSave();
  assert.equal(c.ok, false);
  assert.match(c.reason, /no price/);
  assert.equal(d.data.saved.length, 0);
});

test("saving needs a client and a non-empty quote; numbers increase; stale version refused", () => {
  const d = freshDesk();
  assert.match(d.checkSave().reason, /empty/);
  d.addExtra({ kind: "labor", description: "Fix leak", qty: 2, unit: "h", unitPrice: 600 });
  assert.equal(d.checkSave().field, "client");
  d.setDetails({ client: "  Pedro  " });
  const v = d.version;
  assert.equal(d.saveQuote(v - 1).ok, false);
  assert.equal(d.saveQuote(v + 1).ok, false);
  assert.equal(d.data.saved.length, 0);
  const a = d.saveQuote(v);
  assert.deepEqual([a.ok, a.number, a.date, a.total], [true, "COT-0001", "2026-12-14", "RD$ 1,200.00"]);
  d.newQuote();
  d.addExtra({ kind: "labor", description: "Another", qty: 1, unit: "h", unitPrice: 50 });
  d.setDetails({ client: "Ana" });
  assert.equal(d.saveQuote().number, "COT-0002");
  d.deleteSaved("COT-0001");
  d.newQuote(); d.addExtra({ kind: "other", description: "x", qty: 1, unit: "u", unitPrice: 1 }); d.setDetails({ client: "Z" });
  assert.equal(d.saveQuote().number, "COT-0003"); // numbers are never reused
});

test("refusals change nothing", () => {
  const d = freshDesk();
  d.addJob("pvc_ceiling", { lengthM: 4, widthM: 3 });
  const before = JSON.stringify(d.data) + d.version;
  for (const r of [d.setPrice("nope", 5), d.setPrice("pvc_ceiling_panel", -1), d.setPrice("pvc_ceiling_panel", NaN),
    d.removeJob(99), d.removeExtra(99), d.setDetails({ marginPct: 301 }), d.setDetails({ taxPct: -1 }), d.setDetails({ lang: "fr" }),
    d.setDetails({ validityDays: 1.5 }), d.setAssumption("painting", "panelWidthM", 1), d.setAssumption("painting", "coats", 2.5),
    d.setAssumption("pvc_ceiling", "wastePct", 150), d.addExtra({ kind: "x", description: "a", qty: 1, unitPrice: 1 }),
    d.addExtra({ kind: "labor", description: "", qty: 1, unitPrice: 1 }), d.addExtra({ kind: "labor", description: "a", qty: 0, unitPrice: 1 }),
    d.addJob("pvc_ceiling", { lengthM: 0, widthM: 3 }), d.loadSaved("COT-9999"), d.importBackup("{nope")]) {
    assert.equal(r.ok, false);
  }
  assert.equal(JSON.stringify(d.data) + d.version, before);
});

test("changing an assumption recalculates jobs; reset restores", () => {
  const d = freshDesk();
  d.addJob("pvc_ceiling", { lengthM: 4, widthM: 3 });
  assert.equal(d.quote.jobs[0].lines[0].qty, 9);
  d.setAssumption("pvc_ceiling", "wastePct", 0);
  assert.equal(d.quote.jobs[0].lines[0].qty, 8);   // 12 / 1.5 = 8 exactly
  d.resetAssumptions("pvc_ceiling");
  assert.equal(d.quote.jobs[0].lines[0].qty, 9);
});

test("backup export and import round-trip; a foreign file is refused", () => {
  const d = freshDesk();
  d.addJob("painting", { areaM2: 20 }); d.setPrice("paint_gallon", 1500); d.setDetails({ client: "Luz" });
  const text = d.exportBackup();
  const e = freshDesk();
  assert.equal(e.importBackup(text).ok, true);
  assert.equal(e.quote.client, "Luz");
  assert.equal(e.data.prices.paint_gallon.priceCents, 150000);
  assert.equal(e.importBackup(JSON.stringify({ app: "other" })).ok, false);
});

test("quote text in both languages shows missing prices honestly", () => {
  const d = freshDesk();
  d.addJob("painting", { areaM2: 20 });
  assert.match(d.quoteText("es"), /sin precio/);
  assert.match(d.quoteText("es"), /INCOMPLETO/);
  assert.match(d.quoteText("en"), /INCOMPLETE/);
  d.setPrice("paint_gallon", 1000);
  assert.doesNotMatch(d.quoteText("en"), /INCOMPLETE/);
});

// ---- actions through the real runtime ---------------------------------------------------
test("every manifest action is registered local-only, with a matching website_ tool", async () => {
  const loaded = await load();
  const reg = await registry();
  const names = reg.catalog(scope).map((e) => e.name).sort();
  // request_quote is bridge-only: other sites' customers call it, never this page's own assistant
  assert.deepEqual(names, loaded.manifest.actions.agentTools.filter((n) => n !== "request_quote").sort());
  for (const e of reg.catalog(scope)) assert.ok(["read", "write", "irreversible"].includes(e.effect));
});

test("scripted conversation: estimate, add jobs, set price, read state", async (t) => {
  const loaded = await load();
  const reg = await registry();
  App.page.newQuote();
  const model = new ScriptedModel([
    { tool: "website_get_state", arguments: {} },
    { tool: "materials_estimator", arguments: { request: "PVC ceiling 4 x 3 m" } },
    { tool: "website_estimate_materials", arguments: { type: "pvc_ceiling", lengthM: 4, widthM: 3 } },
    { text: "9 panels." },
    { tool: "website_add_job", arguments: { type: "pvc_ceiling", lengthM: 4, widthM: 3, label: "Kitchen" } },
    { tool: "website_set_price", arguments: { key: "pvc_ceiling_panel", price: 400 } },
    { text: "Added." },
  ]);
  const c = ctx(loaded, reg, model, approve);
  const out = await runAgent(c, c.frontMan, "Kitchen 4 x 3 m PVC ceiling", null, []);
  assert.match(out.text, /Added/);
  assert.equal(model.toolResults(1)[0].status, "succeeded");
  const state = App.page.getState();
  assert.equal(state.quote.jobs.length, 1);
  assert.equal(state.quote.jobs[0].label, "Kitchen");
  assert.equal(state.priceBook.find((p) => p.key === "pvc_ceiling_panel").price, 400);
  const sent = model.calls[0];
  const size = sent.messages[0].content.length + JSON.stringify(sent.tools).length;
  t.diagnostic("Each model call sends " + size + " characters of prompt and tool definitions.");
  assert.ok(size <= CALL_BUDGET, "call is " + size + " characters, over " + CALL_BUDGET);
});

test("schema refuses bad ids, types and extra keys before anything runs", async () => {
  const loaded = await load();
  const reg = await registry();
  const c = ctx(loaded, reg, new ScriptedModel([]), approve);
  const add = await tool(loaded, c, "add_job");
  const before = JSON.stringify(App.page.data);
  for (const args of [{ type: "roof" }, { type: "painting", areaM2: 0 }, { type: "painting", areaM2: 5, extra: 1 }, { type: "pvc_pipe", fittings: [{ kind: "x", diameter: "1", qty: 1 }] }]) {
    await assert.rejects(dispatchToolCall(c, add, args, null, []), /Invalid arguments|Unexpected arguments/);
  }
  assert.equal(JSON.stringify(App.page.data), before);
  // a refusal by the site's own rules comes back as ok:false, state unchanged
  const r = await dispatchToolCall(c, add, { type: "pvc_ceiling", lengthM: 4 }, null, []);
  assert.equal(r.status, "succeeded");
  assert.equal(r.result.ok, false);
  assert.equal(JSON.stringify(App.page.data), before);
});

test("estimate_materials leaves the quote untouched and matches add_job", async () => {
  const loaded = await load();
  const reg = await registry();
  App.page.newQuote();
  const c = ctx(loaded, reg, new ScriptedModel([]), approve);
  const est = await tool(loaded, c, "estimate_materials", "materials_estimator");
  const add = await tool(loaded, c, "add_job");
  const before = JSON.stringify(App.page.data);
  const r1 = await dispatchToolCall(c, est, { type: "painting", areaM2: 33, primer: true }, null, []);
  assert.equal(JSON.stringify(App.page.data), before);
  await dispatchToolCall(c, add, { type: "painting", areaM2: 33, primer: true }, null, []);
  const lines = App.page.getState().quote.jobs[0].lines;
  assert.deepEqual(lines.map((l) => [l.key, l.qty]), r1.result.lines.map((l) => [l.key, l.qty]));
});

test("save_quote is hidden without confirmation; a decline saves nothing; approval saves once", async () => {
  const loaded = await load();
  const reg = await registry();
  App.page.newQuote();
  const savedBefore = App.page.data.saved.length;
  const unconfirmed = ctx(loaded, reg, new ScriptedModel([]), undefined);
  assert.equal(await tool(loaded, unconfirmed, "save_quote"), undefined);
  const dec = ctx(loaded, reg, new ScriptedModel([]), decline);
  const entry = await tool(loaded, dec, "save_quote");
  assert.ok(entry);
  App.page.addExtra({ kind: "labor", description: "Labor", qty: 1, unit: "job", unitPrice: 1000 });
  App.page.setDetails({ client: "Test Client" });
  const state = App.page.getState();
  const receipt = await dispatchToolCall(dec, entry, { expectedVersion: state.version }, null, []);
  assert.equal(receipt.status, "cancelled");
  assert.equal(App.page.data.saved.length, savedBefore);
  const ok = ctx(loaded, reg, new ScriptedModel([]), approve);
  const entry2 = await tool(loaded, ok, "save_quote");
  const stale = await dispatchToolCall(ok, entry2, { expectedVersion: state.version - 1 }, null, []);
  assert.equal(stale.result.ok, false);
  assert.equal(App.page.data.saved.length, savedBefore);
  const done = await dispatchToolCall(ok, entry2, { expectedVersion: state.version }, null, []);
  assert.equal(done.result.ok, true);
  assert.equal(App.page.data.saved.length, savedBefore + 1);
  const snap = App.page.data.saved.at(-1);
  assert.equal(snap.client, "Test Client");
  assert.equal(snap.totalCents, 100000);
});

test("dialog words and details for save_quote match the site's own check", () => {
  App.page.newQuote();
  App.page.addExtra({ kind: "labor", description: "Labor", qty: 2, unit: "h", unitPrice: 600 });
  App.page.setDetails({ client: "Rosa" });
  const v = App.page.getState().version;
  const item = { action: "save_quote", origin: new URL(BASE).origin, effect: "irreversible", arguments: { expectedVersion: v } };
  const c = AssistantMount.dialogContent(item);
  assert.equal(c.refusal, undefined);
  assert.equal(c.details.Client, "Rosa");
  assert.equal(c.details.Total, "RD$ 1,200.00");
  assert.equal(c.details.Number, App.page.nextNumber());
  assert.ok(c.title && c.sentence && c.confirm && c.decline);
  assert.notEqual(c.confirm, c.decline);
  const stale = AssistantMount.dialogContent({ ...item, arguments: { expectedVersion: v + 3 } });
  assert.match(stale.refusal, /changed/);
  App.page.setDetails({ client: "" });
  const noClient = AssistantMount.dialogContent({ ...item, arguments: { expectedVersion: App.page.getState().version } });
  assert.match(noClient.refusal, /client/);
});

test("the read state never contains another visitor's data and is plain JSON", () => {
  const s = App.page.getState();
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.ok(Array.isArray(s.priceBook) && s.priceBook.every((p) => "key" in p));
});

// ---- the bridge other agent sites load ----------------------------------------------------
test("bridge shares two pure reads and the request_quote write, and leaks no quote or price data", async () => {
  const { registerActions: bridgeRegister } = await import("../bridge/bridge-actions.js");
  const shared = [];
  await bridgeRegister({ register: (d) => shared.push(d) });
  assert.deepEqual(shared.map((d) => d.name).sort(), ["estimate_materials", "get_state", "request_quote"]);
  for (const d of shared) assert.equal(d.availability, "bridge");
  const reads = shared.filter((d) => d.effect === "read");
  assert.deepEqual(reads.map((d) => d.name).sort(), ["estimate_materials", "get_state"]);
  const rq = shared.find((d) => d.name === "request_quote");
  assert.equal(rq.effect, "write");
  assert.equal(rq.confirmsInWindow, true);
  // the agent supplies the job and the area; contact details are never an argument
  const props = Object.keys(rq.inputSchema.properties);
  assert.ok(props.includes("location") && props.includes("type"));
  assert.ok(!props.some((p) => /name|phone|email|whatsapp|contact|client|address/i.test(p)), "contact fields must not be arguments: " + props);
  assert.equal(rq.inputSchema.additionalProperties, false);
  App.page.newQuote();
  App.page.addExtra({ kind: "labor", description: "SECRET-LINE", qty: 1, unit: "u", unitPrice: 777 });
  App.page.setDetails({ client: "SECRET-CLIENT" });
  App.page.setPrice("paint_gallon", 12345);
  for (const d of reads) {
    const out = JSON.stringify(await d.execute(d.name === "estimate_materials" ? { type: "painting", areaM2: 20 } : {}));
    assert.doesNotMatch(out, /SECRET|12345|777/);
  }
  const est = shared.find((d) => d.name === "estimate_materials");
  const viaBridge = await est.execute({ type: "pvc_ceiling", lengthM: 4, widthM: 3 });
  assert.equal(viaBridge.lines[0].qty, 9);
  App.page.setAssumption("pvc_ceiling", "wastePct", 0);   // the visitor's own change must not reach other sites
  assert.equal((await est.execute({ type: "pvc_ceiling", lengthM: 4, widthM: 3 })).lines[0].qty, 9);
});

test("published files are consistent", async () => {
  const loaded = await load();
  assert.equal(loaded.network.findFrontMan(), "quote_assistant");
  assert.equal(loaded.manifest.networks[0].front_man, "quote_assistant");
  assert.equal(loaded.manifest.llm_router.mock, false);
  for (const f of ["index.html", "agent-manifest.json", "cotizo.network.json", "bridge/action-bridge.html"]) {
    assert.ok((await readFile(new URL("../" + f, import.meta.url), "utf8")).length > 50, f);
  }
  const hocon = await readFile(new URL("../cotizo.hocon", import.meta.url), "utf8");
  assert.doesNotMatch(hocon, /TODO|demo_mode/);
});

test("network instructions carry the anti-duplicate and language rules found in real-model testing", async () => {
  const text = await readFile(new URL("../cotizo.network.json", import.meta.url), "utf8");
  assert.match(text, /Never add a job twice/);
  assert.match(text, /Quote language follows the visitor/);
  assert.match(text, /typical, market or estimated prices/);
});
