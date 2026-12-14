// Cotizo page: builds the UI and exports the one page object (App.page) that both the
// buttons and the assistant's actions use. Only DOM APIs (createElement, textContent) are used,
// so the page also works under Trusted Types.
import { Desk, MemoryStorage } from "./desk.js";
import { JOB_TYPES, FITTING_KINDS, DEFAULTS, assumptionsFor } from "./estimator.js";
import { STRINGS, FITTING_LABELS, ASSUMPTION_LABELS } from "./i18n.js";

const inBrowser = typeof window !== "undefined" && typeof document !== "undefined" && typeof document.createElement === "function" && !!window.document;

function makeStorage() {
  if (!inBrowser) return new MemoryStorage();
  try {
    const s = window.localStorage;
    s.setItem("cotizo.probe", "1");
    s.removeItem("cotizo.probe");
    return s;
  } catch (e) {
    return new MemoryStorage();
  }
}

export class App {
  static view = null;
  static page = new Desk({ storage: makeStorage(), onChange: () => App.view && App.view.render() });

  static start() {
    if (!inBrowser) return;
    App.view = new View(App.page);
    App.view.mount();
  }
}

/** Short DOM helper: h("div", {class: "x"}, child, "text"). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

class View {
  constructor(desk) {
    this.desk = desk;
    this.lang = desk.data.uiLang || (((navigator.language || "es").slice(0, 2)) === "en" ? "en" : "es");
    this.jobType = "pvc_ceiling";
    this.pipeRuns = [{ diameter: "", lengthM: "" }];
    this.pipeFittings = [{ kind: "elbow_90", diameter: "", qty: "" }];
    this.message = "";
  }

  t(key) { const s = STRINGS[key]; return s ? s[this.lang] || s.en : key; }
  name(obj) { return (obj && (obj[this.lang] || obj.en)) || ""; }
  $(id) { return document.getElementById(id); }

  mount() {
    document.documentElement.lang = this.lang;
    this.renderStatic();
    this.renderJobForm();
    this.render();
    this.fillStorefront();
    this.importFromHash();
    window.addEventListener("hashchange", () => this.importFromHash());
  }

  // ---- static texts -----------------------------------------------------------------
  renderStatic() {
    document.querySelectorAll("[data-t]").forEach((el) => { el.textContent = this.t(el.getAttribute("data-t")); });
    document.querySelectorAll("[data-tph]").forEach((el) => { el.placeholder = this.t(el.getAttribute("data-tph")); });
    const bar = this.$("lang-bar");
    bar.textContent = "";
    for (const l of ["es", "en"]) {
      bar.append(h("button", { type: "button", class: "lang" + (l === this.lang ? " on" : ""), "aria-pressed": l === this.lang, onclick: () => this.setLang(l) }, l.toUpperCase()));
    }
  }

  setLang(l) {
    this.lang = l;
    this.desk.setUiLang(l);
    document.documentElement.lang = l;
    this.renderStatic();
    this.renderJobForm();
    this.render(true);
  }

  // ---- job form ---------------------------------------------------------------------
  renderJobForm() {
    const box = this.$("job-form");
    box.textContent = "";
    const type = h("select", { id: "job-type", onchange: (e) => { this.jobType = e.target.value; this.renderJobForm(); } },
      JOB_TYPES.map((jt) => h("option", { value: jt, selected: jt === this.jobType }, this.t(jt))));
    box.append(h("label", {}, this.t("jobType"), type));
    const num = (id, key, step) => h("label", {}, this.t(key), h("input", { id, type: "number", min: "0", step: step || "any", inputmode: "decimal" }));
    if (this.jobType === "pvc_ceiling" || this.jobType === "drywall_ceiling") {
      box.append(h("div", { class: "row2" }, num("f-length", "lengthM"), num("f-width", "widthM")));
      box.append(h("p", { class: "hint" }, this.t("orArea")));
      box.append(h("div", { class: "row2" }, num("f-area", "areaM2"), num("f-perimeter", "perimeterM")));
    } else if (this.jobType === "painting") {
      box.append(h("div", { class: "row2" }, num("f-area", "areaM2"), num("f-openings", "openingsM2")));
      box.append(h("div", { class: "row2" }, num("f-coats", "coats", "1"),
        h("label", { class: "check" }, h("input", { id: "f-primer", type: "checkbox" }), this.t("primer"))));
    } else {
      box.append(h("h4", {}, this.t("pipeRuns")));
      this.pipeRuns.forEach((r, i) => box.append(h("div", { class: "row2" },
        h("label", {}, this.t("diameter"), h("input", { class: "run-d", type: "text", maxlength: "12", value: r.diameter, oninput: (e) => { this.pipeRuns[i].diameter = e.target.value; } })),
        h("label", {}, this.t("lenM"), h("input", { class: "run-l", type: "number", min: "0", step: "any", value: r.lengthM, oninput: (e) => { this.pipeRuns[i].lengthM = e.target.value; } })))));
      box.append(h("button", { type: "button", class: "ghost", onclick: () => { this.pipeRuns.push({ diameter: "", lengthM: "" }); this.renderJobForm(); } }, this.t("addRow")));
      box.append(h("h4", {}, this.t("fittings")));
      this.pipeFittings.forEach((f, i) => box.append(h("div", { class: "row3" },
        h("label", {}, this.t("kind"), h("select", { class: "fit-k", onchange: (e) => { this.pipeFittings[i].kind = e.target.value; } },
          FITTING_KINDS.map((k) => h("option", { value: k, selected: k === f.kind }, FITTING_LABELS[k][this.lang])))),
        h("label", {}, this.t("diameter"), h("input", { class: "fit-d", type: "text", maxlength: "12", value: f.diameter, oninput: (e) => { this.pipeFittings[i].diameter = e.target.value; } })),
        h("label", {}, this.t("qty"), h("input", { class: "fit-q", type: "number", min: "1", step: "1", value: f.qty, oninput: (e) => { this.pipeFittings[i].qty = e.target.value; } })))));
      box.append(h("button", { type: "button", class: "ghost", onclick: () => { this.pipeFittings.push({ kind: "elbow_90", diameter: "", qty: "" }); this.renderJobForm(); } }, this.t("addRow")));
    }
    box.append(h("label", {}, this.t("jobLabel"), h("input", { id: "f-label", type: "text", maxlength: "60" })));
    box.append(h("button", { type: "button", class: "primary", id: "add-job", onclick: () => this.submitJob() }, this.t("addJob")));
    box.append(h("p", { id: "job-error", class: "error", role: "alert" }));
  }

  readNum(id) {
    const el = this.$(id);
    if (!el || el.value === "") return undefined;
    return Number(el.value);
  }

  submitJob() {
    let params = {};
    if (this.jobType === "pvc_ceiling" || this.jobType === "drywall_ceiling") {
      const L = this.readNum("f-length"); const W = this.readNum("f-width");
      if (L !== undefined || W !== undefined) params = { lengthM: L ?? 0, widthM: W ?? 0 };
      else params = { areaM2: this.readNum("f-area") ?? 0, ...(this.readNum("f-perimeter") !== undefined ? { perimeterM: this.readNum("f-perimeter") } : {}) };
    } else if (this.jobType === "painting") {
      params = { areaM2: this.readNum("f-area") ?? 0 };
      if (this.readNum("f-openings") !== undefined) params.openingsM2 = this.readNum("f-openings");
      if (this.readNum("f-coats") !== undefined) params.coats = this.readNum("f-coats");
      if (this.$("f-primer").checked) params.primer = true;
    } else {
      params = {
        runs: this.pipeRuns.filter((r) => r.diameter || r.lengthM).map((r) => ({ diameter: r.diameter, lengthM: Number(r.lengthM) })),
        fittings: this.pipeFittings.filter((f) => f.diameter || f.qty).map((f) => ({ kind: f.kind, diameter: f.diameter, qty: Number(f.qty) })),
      };
    }
    const result = this.desk.addJob(this.jobType, params, this.$("f-label").value);
    const err = this.$("job-error");
    if (result.ok) {
      this.pipeRuns = [{ diameter: "", lengthM: "" }];
      this.pipeFittings = [{ kind: "elbow_90", diameter: "", qty: "" }];
      this.renderJobForm();
    } else {
      err.textContent = result.reason;
    }
  }

  // ---- main render -----------------------------------------------------------------
  render(force) {
    const busy = document.activeElement && document.activeElement.closest && document.activeElement.closest("#quote-card, #price-card, #assump-card");
    this.renderTotals();
    if (busy && !force && document.activeElement.tagName === "INPUT") return;
    this.renderQuote();
    this.renderPrices();
    this.renderAssumptions();
    this.renderSaved();
    this.renderRequests();
  }

  // ---- requests inbox (Solicitudes) -------------------------------------------------
  renderRequests() {
    const d = this.desk;
    const box = this.$("req-body");
    box.textContent = "";
    const views = d.leadViews().slice().reverse();
    const open = views.filter((v) => v.status === "new").length;
    this.$("req-count").textContent = open ? String(open) : "";
    if (!views.length) box.append(h("p", { class: "empty" }, this.t("reqNone")));
    for (const v of views) {
      box.append(h("div", { class: "req", "data-id": v.id },
        h("span", { class: "pill " + v.status }, this.t("st_" + v.status)),
        h("span", { class: "what" }, h("strong", {}, v.client), " - " + v.job + " - " + v.location,
          h("small", {}, v.id + " - " + this.t("src") + ": " + v.source + (v.note ? " - " + v.note : ""))),
        h("button", { type: "button", class: "primary small", onclick: () => this.priceAndSend(v.id) }, this.t("reqPrice")),
        h("button", { type: "button", class: "ghost small", onclick: () => this.removeRequest(v.id) }, this.t("reqDel"))));
    }
  }

  removeRequest(id) {
    this.desk.deleteLead(id);
    if (this.reply && this.reply.id === id) this.showReply(null);
  }

  priceAndSend(id) {
    const r = this.desk.priceLead(id);
    if (!r.ok) { this.flash(r.reason, true); return; }
    if (!r.complete) {
      this.flash(this.t("reqMissing") + r.missing.join(", "), true);
      this.showReply(null);
      this.$("price-card").scrollIntoView({ block: "center" });
      return;
    }
    this.flash("", false);
    this.showReply({ id, ...r });
  }

  /** The reply buttons. The contractor presses them; marking "quote sent" happens on that press. */
  showReply(r) {
    this.reply = r;
    const box = this.$("req-reply");
    box.textContent = "";
    if (!r) return;
    const lead = this.desk.findLead(r.id);
    const mark = () => this.desk.markLead(r.id, "quoted");
    const link = (href, label) => h("a", { class: "btn primary", href, target: "_blank", rel: "noopener", onclick: () => setTimeout(mark, 0) }, label);
    box.append(h("p", { class: "ok" }, this.t("reqReady") + (lead ? lead.client.name : r.id) + ": " + r.total),
      h("div", { class: "actions" }, r.whatsapp ? link(r.whatsapp, this.t("reqSendWa")) : null, r.email ? link(r.email, this.t("reqSendMail")) : null,
        h("button", { type: "button", onclick: () => this.doCopy() }, this.t("copy"))));
    if (!r.whatsapp && !r.email) box.append(h("p", { class: "hint" }, this.t("reqNoChannel")));
  }

  addRequestFromInput() {
    const input = this.$("req-code");
    const res = this.desk.importLeadCode(input.value, "pasted");
    if (res.ok) input.value = "";
    this.flash(res.ok ? this.t("reqAdded") + res.id : res.reason, !res.ok);
  }

  importFromHash() {
    const m = /^#lead=([A-Za-z0-9_-]+)$/.exec(location.hash);
    if (!m) return;
    const res = this.desk.importLeadCode(m[1], "link");
    this.flash(res.ok ? this.t("reqAdded") + res.id : res.reason, !res.ok);
    history.replaceState(null, "", location.pathname + location.search);
    this.$("requests-card").scrollIntoView({ block: "start" });
  }

  fillStorefront() {
    const p = this.desk.data.profile;
    this.$("sf-name").value = p.name;
    this.$("sf-area").value = p.area;
    this.$("sf-wa").value = p.whatsapp ? "+" + p.whatsapp : "";
    this.$("sf-mail").value = p.email;
  }

  saveStorefront() {
    const res = this.desk.setProfile({ name: this.$("sf-name").value, area: this.$("sf-area").value, whatsapp: this.$("sf-wa").value, email: this.$("sf-mail").value });
    this.$("sf-error").textContent = res.ok ? "" : res.reason;
    if (res.ok) this.fillStorefront();
  }

  downloadStorefront() {
    const blob = new Blob([JSON.stringify(this.desk.storefront(), null, 2) + "\n"], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "storefront.json" });
    document.body.append(a);
    a.click();
    a.remove();
  }

  async copyAgentAddress() {
    const url = new URL("cotizo", location.href.replace(/[#?].*$/, "")).href;
    try { await navigator.clipboard.writeText(url); this.flash(this.t("sfCopied"), false); } catch (e) { this.flash(url, false); }
  }

  renderQuote() {
    const d = this.desk;
    const q = d.quote;
    const box = this.$("quote-body");
    box.textContent = "";
    const field = (label, input) => h("label", {}, label, input);
    const commit = (name, conv) => (e) => {
      const res = d.setDetails({ [name]: conv ? conv(e.target) : e.target.value });
      if (!res.ok) this.flash(res.reason, true);
    };
    box.append(h("div", { class: "row2" },
      field(this.t("client"), h("input", { id: "q-client", type: "text", maxlength: "80", value: q.client, onchange: commit("client") })),
      field(this.t("title"), h("input", { id: "q-title", type: "text", maxlength: "100", value: q.title, onchange: commit("title") }))));
    box.append(h("div", { class: "row4" },
      field(this.t("currency"), h("input", { id: "q-currency", type: "text", maxlength: "6", value: q.currency, onchange: commit("currency") })),
      field(this.t("quoteLang"), h("select", { id: "q-lang", onchange: commit("lang") }, ["es", "en"].map((l) => h("option", { value: l, selected: l === q.lang }, l === "es" ? "Español" : "English")))),
      field(this.t("margin"), h("input", { id: "q-margin", type: "number", min: "0", max: "300", step: "any", value: q.marginPct, onchange: commit("marginPct", (el) => Number(el.value || 0)) })),
      field(this.t("validity"), h("input", { id: "q-validity", type: "number", min: "1", max: "365", step: "1", value: q.validityDays, onchange: commit("validityDays", (el) => Number(el.value)) }))));
    box.append(h("label", { class: "check" }, h("input", { id: "q-tax", type: "checkbox", checked: q.taxPct > 0, onchange: (e) => d.setDetails({ taxPct: e.target.checked ? 18 : 0 }) }), this.t("tax")));
    box.append(field(this.t("notes"), h("textarea", { id: "q-notes", maxlength: "500", rows: "2", onchange: commit("notes") }, q.notes)));
    // business profile (printed in the header of the quote)
    box.append(h("div", { class: "row2" },
      field(this.t("bizName"), h("input", { id: "q-biz", type: "text", maxlength: "60", value: d.data.profile.name, onchange: (e) => d.setProfile({ name: e.target.value, contact: d.data.profile.contact }) })),
      field(this.t("bizContact"), h("input", { id: "q-contact", type: "text", maxlength: "80", value: d.data.profile.contact, onchange: (e) => d.setProfile({ name: d.data.profile.name, contact: e.target.value }) }))));

    const lines = d.lines();
    if (!q.jobs.length && !q.extras.length) box.append(h("p", { class: "empty" }, this.t("noJobs")));
    for (const job of q.jobs) {
      const rows = lines.filter((l) => l.jobId === job.id);
      box.append(h("section", { class: "job" },
        h("div", { class: "job-head" },
          h("strong", {}, this.t(job.type) + (job.label ? " - " + job.label : "")), h("span", { class: "muted" }, " " + job.summary),
          h("button", { type: "button", class: "ghost small", onclick: () => d.removeJob(job.id) }, this.t("remove"))),
        this.lineTable(rows)));
    }
    const extraRows = lines.filter((l) => l.extraId);
    box.append(h("section", { class: "job" }, h("strong", {}, this.t("extras")),
      extraRows.length ? this.lineTable(extraRows, true) : null,
      h("div", { class: "row5 extra-form" },
        h("label", {}, this.t("extraKind"), h("select", { id: "x-kind" }, ["labor", "material", "other"].map((k) => h("option", { value: k }, this.t(k))))),
        h("label", {}, this.t("desc"), h("input", { id: "x-desc", type: "text", maxlength: "80" })),
        h("label", {}, this.t("qty"), h("input", { id: "x-qty", type: "number", min: "0", step: "any", value: "1" })),
        h("label", {}, this.t("unit"), h("input", { id: "x-unit", type: "text", maxlength: "12", value: "u" })),
        h("label", {}, this.t("unitPrice"), h("input", { id: "x-price", type: "number", min: "0", step: "any" }))),
      h("button", { type: "button", class: "ghost", id: "add-extra", onclick: () => this.submitExtra() }, this.t("addExtra")),
      h("span", { id: "extra-error", class: "error", role: "alert" })));
  }

  submitExtra() {
    const res = this.desk.addExtra({ kind: this.$("x-kind").value, description: this.$("x-desc").value, qty: Number(this.$("x-qty").value), unit: this.$("x-unit").value, unitPrice: Number(this.$("x-price").value) });
    const el = this.$("extra-error");
    if (el) el.textContent = res.ok ? "" : res.reason;
  }

  lineTable(rows, extras) {
    const d = this.desk;
    return h("table", { class: "lines" },
      h("thead", {}, h("tr", {}, ...[this.t("item"), this.t("qty"), this.t("unit"), this.t("unitPrice"), this.t("lineTotal"), ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, rows.map((l) => h("tr", {},
        h("td", {}, this.name(l.name), l.basis ? h("details", { class: "basis" }, h("summary", {}, this.t("howCalc")), l.basis) : null),
        h("td", { class: "n" }, l.qty), h("td", {}, this.name(l.unit)),
        h("td", { class: "n" }, l.key ? h("input", { class: "inline-price", "aria-label": this.name(l.name) + " " + this.t("unitPrice"), type: "number", min: "0", step: "any", value: l.unitCents === null ? "" : l.unitCents / 100, onchange: (e) => d.setPrice(l.key, e.target.value === "" ? null : Number(e.target.value)) }) : d.money(l.unitCents)),
        h("td", { class: "n" }, l.totalCents === null ? "-" : d.money(l.totalCents)),
        h("td", {}, extras ? h("button", { type: "button", class: "ghost small", onclick: () => d.removeExtra(l.extraId) }, "×") : null)))));
  }

  renderTotals() {
    const d = this.desk;
    const t = d.totals();
    const q = d.quote;
    const box = this.$("totals");
    box.textContent = "";
    const row = (k, v, cls) => h("div", { class: "trow " + (cls || "") }, h("span", {}, k), h("span", {}, v));
    box.append(row(this.t("materials"), d.money(t.materialsCents)), row(this.t("laborT"), d.money(t.laborCents)));
    if (t.otherCents) box.append(row(this.t("otherT"), d.money(t.otherCents)));
    if (q.marginPct) box.append(row(this.t("marginT") + " " + q.marginPct + "%", d.money(t.marginCents)));
    if (q.taxPct) box.append(row(this.t("taxT") + " " + q.taxPct + "%", d.money(t.taxCents)));
    box.append(row(this.t("total"), d.money(t.totalCents), "grand"));
    if (t.lineCount && !t.complete) {
      box.append(h("p", { class: "warn", id: "missing-warning" }, this.t("incomplete") + ": " + t.missingPrices.map((k) => this.name(d.data.prices[k] && d.data.prices[k].name)).join(", ")));
    }
  }

  renderPrices() {
    const d = this.desk;
    const box = this.$("price-body");
    box.textContent = "";
    box.append(h("p", { class: "hint" }, this.t("priceHelp")));
    box.append(h("table", { class: "lines" }, h("thead", {}, h("tr", {}, ...[this.t("item"), this.t("unit"), this.t("unitPrice")].map((x) => h("th", {}, x)))),
      h("tbody", {}, Object.keys(d.data.prices).map((k) => {
        const p = d.data.prices[k];
        return h("tr", {}, h("td", {}, this.name(p.name)), h("td", {}, this.name(p.unit)),
          h("td", {}, h("input", { class: "price-input", "data-key": k, "aria-label": this.name(p.name), type: "number", min: "0", step: "any", value: p.priceCents === null ? "" : p.priceCents / 100,
            onchange: (e) => d.setPrice(k, e.target.value === "" ? null : Number(e.target.value)) })));
      }))));
  }

  renderAssumptions() {
    const d = this.desk;
    const box = this.$("assump-body");
    box.textContent = "";
    box.append(h("p", { class: "hint" }, this.t("assumpHelp")));
    for (const jt of JOB_TYPES) {
      const cur = assumptionsFor(jt, d.data.overrides);
      box.append(h("details", { class: "assump" }, h("summary", {}, this.t(jt)),
        h("div", { class: "grid-assump" }, Object.keys(DEFAULTS[jt]).map((name) => h("label", {}, ASSUMPTION_LABELS[name][this.lang],
          h("input", { type: "number", min: "0", step: "any", value: cur[name], class: cur[name] !== DEFAULTS[jt][name] ? "changed" : "",
            onchange: (e) => { const r = d.setAssumption(jt, name, Number(e.target.value)); if (!r.ok) this.flash(r.reason, true); } })))),
        h("button", { type: "button", class: "ghost small", onclick: () => d.resetAssumptions(jt) }, this.t("reset"))));
    }
  }

  renderSaved() {
    const d = this.desk;
    const box = this.$("saved-body");
    box.textContent = "";
    if (!d.data.saved.length) box.append(h("p", { class: "empty" }, this.t("noSaved")));
    for (const s of d.data.saved.slice().reverse()) {
      box.append(h("div", { class: "saved-row" },
        h("span", {}, h("strong", {}, s.number), " " + s.date + " - " + s.client + (s.title ? " - " + s.title : "") + " - " + d.money(s.totalCents, s.currency)),
        h("button", { type: "button", class: "ghost small", onclick: () => d.loadSaved(s.number) }, this.t("load")),
        h("button", { type: "button", class: "ghost small", onclick: () => d.deleteSaved(s.number) }, this.t("del"))));
    }
  }

  flash(text, isError) {
    const el = this.$("flash");
    el.textContent = text;
    el.className = isError ? "error" : "ok";
  }

  // ---- quote actions ---------------------------------------------------------------
  doSave() {
    const res = this.desk.saveQuote();
    this.flash(res.ok ? this.t("saved") + " " + res.number + " (" + res.total + ")" : res.reason, !res.ok);
  }

  async doCopy() {
    const text = this.desk.quoteText();
    try { await navigator.clipboard.writeText(text); this.flash(this.t("copied"), false); } catch (e) { this.flash(text, false); }
  }

  doWhatsApp() {
    window.open("https://wa.me/?text=" + encodeURIComponent(this.desk.quoteText()), "_blank", "noopener");
  }

  doPrint() {
    const d = this.desk;
    const q = d.quote;
    const L = q.lang;
    const T = (en, es) => (L === "es" ? es : en);
    const t = d.totals();
    const sheet = this.$("print-sheet");
    sheet.textContent = "";
    sheet.append(h("h1", {}, d.data.profile.name || "Cotizo"), d.data.profile.contact ? h("p", {}, d.data.profile.contact) : null,
      h("h2", {}, T("QUOTE", "COTIZACIÓN") + (q.title ? " - " + q.title : "")),
      h("p", {}, T("Client", "Cliente") + ": " + q.client + "   " + T("Date", "Fecha") + ": " + d.clock().toISOString().slice(0, 10)),
      h("table", {}, h("thead", {}, h("tr", {}, ...[T("Item", "Artículo"), T("Qty", "Cant."), T("Unit", "Unidad"), T("Unit price", "Precio unit."), "Total"].map((x) => h("th", {}, x)))),
        h("tbody", {}, d.lines().map((l) => h("tr", {}, h("td", {}, l.name[L] || l.name.en), h("td", {}, l.qty), h("td", {}, l.unit[L] || l.unit.en), h("td", {}, d.money(l.unitCents)), h("td", {}, d.money(l.totalCents)))))),
      q.marginPct ? h("p", {}, "Subtotal: " + d.money(t.subtotalCents + t.marginCents)) : null,
      q.taxPct ? h("p", {}, T("Tax", "Impuesto") + " " + q.taxPct + "%: " + d.money(t.taxCents)) : null,
      h("p", { class: "grand" }, "TOTAL: " + d.money(t.totalCents) + (t.complete ? "" : T(" (INCOMPLETE: prices missing)", " (INCOMPLETO: faltan precios)"))),
      h("p", {}, T("Valid for ", "Válida por ") + q.validityDays + T(" days.", " días.")), q.notes ? h("p", {}, q.notes) : null);
    window.print();
  }

  doExport() {
    const blob = new Blob([this.desk.exportBackup()], { type: "application/json" });
    const a = h("a", { href: URL.createObjectURL(blob), download: "cotizo-backup-" + this.desk.clock().toISOString().slice(0, 10) + ".json" });
    document.body.append(a);
    a.click();
    a.remove();
  }

  async doImport(file) {
    if (!file) return;
    const res = this.desk.importBackup(await file.text());
    this.flash(res.ok ? "OK" : res.reason, !res.ok);
  }
}

if (inBrowser) {
  const go = () => {
    App.start();
    document.getElementById("btn-save").addEventListener("click", () => App.view.doSave());
    document.getElementById("btn-print").addEventListener("click", () => App.view.doPrint());
    document.getElementById("btn-copy").addEventListener("click", () => App.view.doCopy());
    document.getElementById("btn-wa").addEventListener("click", () => App.view.doWhatsApp());
    document.getElementById("btn-new").addEventListener("click", () => App.page.newQuote());
    document.getElementById("req-import").addEventListener("submit", (e) => { e.preventDefault(); App.view.addRequestFromInput(); });
    for (const id of ["sf-name", "sf-area", "sf-wa", "sf-mail"]) document.getElementById(id).addEventListener("change", () => App.view.saveStorefront());
    document.getElementById("sf-download").addEventListener("click", () => App.view.downloadStorefront());
    document.getElementById("sf-link").addEventListener("click", () => App.view.copyAgentAddress());
    document.getElementById("btn-export").addEventListener("click", () => App.view.doExport());
    document.getElementById("file-import").addEventListener("change", (e) => App.view.doImport(e.target.files[0]));
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go);
  else go();
}
