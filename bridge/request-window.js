// request_quote: the write Cotizo shares with other agent sites (a customer's assistant asks
// this contractor for a quote). It runs in a window on THIS site that the customer sees:
// the assistant supplies only the job, measurements and area; the customer types their own
// contact details here, and the assistant never sees them.
//
// Honest delivery: Cotizo has no server. Confirming here saves the request in this browser
// and prepares a WhatsApp / e-mail hand-off for the customer to press. The result says what
// happened ("not_sent_yet" or "customer_opened_..."), never "delivered".
import { Desk } from "../js/desk.js";
import { buildLead, checkJob, handoff, clean } from "../js/leads.js";

const TEXT = {
  en: {
    title: "Request a quote", intro: (who, caller) => "An assistant on " + caller + " is asking " + who + " for a quote. Check the details and type your own contact so they can answer you.",
    materials: "Estimated materials", noPrices: "Quantities use standard assumptions and carry no prices. The contractor confirms them and sets the price.",
    name: "Your name", phone: "WhatsApp / phone", email: "E-mail (optional)", note: "Note for the contractor (optional)",
    save: "Save my request", cancel: "Cancel", savedTitle: (id) => "Request " + id + " saved in this browser",
    notYet: "It is NOT with the contractor yet. Send it with one of these buttons.", sendWa: "Send by WhatsApp", sendMail: "Send by e-mail",
    copy: "Copy request text", copied: "Copied", noChannel: "This contractor has not published a WhatsApp number or e-mail. Copy the text and send it yourself.", done: "Done",
    who: "the contractor", site: "Cotizo",
  },
  es: {
    title: "Pedir una cotización", intro: (who, caller) => "Un asistente de " + caller + " le pide una cotización a " + who + ". Revisa los datos y escribe tu contacto para que te respondan.",
    materials: "Materiales estimados", noPrices: "Las cantidades usan supuestos estándar y no tienen precios. El contratista las confirma y pone el precio.",
    name: "Tu nombre", phone: "WhatsApp / teléfono", email: "Correo (opcional)", note: "Nota para el contratista (opcional)",
    save: "Guardar mi solicitud", cancel: "Cancelar", savedTitle: (id) => "Solicitud " + id + " guardada en este navegador",
    notYet: "Todavía NO la tiene el contratista. Envíala con uno de estos botones.", sendWa: "Enviar por WhatsApp", sendMail: "Enviar por correo",
    copy: "Copiar texto de la solicitud", copied: "Copiado", noChannel: "Este contratista no ha publicado WhatsApp ni correo. Copia el texto y envíalo tú.", done: "Listo",
    who: "el contratista", site: "Cotizo",
  },
};

export class RequestWindow {
  static definition(storefront, schemaProperties) {
    const origins = Array.isArray(storefront.acceptsRequestsFrom) && storefront.acceptsRequestsFrom.length ? storefront.acceptsRequestsFrom : ["*"];
    return {
      name: "request_quote",
      description: "Ask this contractor for a quote on one job, in one call. Give the job type, its measurements and the area (sector or city, not a street address). A window opens on this site where the customer checks the materials and types their own name and WhatsApp or e-mail, so never ask for or pass contact details. It returns only after the customer finishes or cancels there. Returns the request reference, the material take-off (quantities only, no prices) and the delivery state. delivery.status 'not_sent_yet' means the contractor has NOT received it: tell the customer to press the send button in the window next time or send the copied text themselves. Never say the contractor received the request.",
      effect: "write",
      availability: "bridge",
      callerOrigins: origins,
      confirmsInWindow: true,
      timeoutMs: 300000,
      inputSchema: { type: "object", additionalProperties: false, required: ["type", "location"], properties: {
        ...schemaProperties,
        location: { type: "string", minLength: 2, maxLength: 100, description: "Area of the job, such as a sector and city. Not a full address." },
        note: { type: "string", maxLength: 200, description: "Optional job detail (no names, phones, e-mails or addresses)." },
      } },
      execute: (args, context) => RequestWindow.start(storefront, args, context),
    };
  }

  static start(storefront, args, context) {
    const { type, location, note, ...params } = args;
    if (Array.isArray(storefront.services) && storefront.services.length && !storefront.services.includes(type)) {
      return { ok: false, reason: "This contractor does not offer that job type. It offers: " + storefront.services.join(", ") + "." };
    }
    const job = checkJob(type, params, location);
    if (!job.ok) return { ok: false, reason: job.reason, field: job.field };
    const lang = (globalThis.navigator && /^es/i.test(navigator.language || "")) ? "es" : "en";
    const state = { storefront, type, params, location: job.location, note: clean(note, 200), est: job.estimate, lang, t: TEXT[lang],
      caller: RequestWindow.hostOf(context && context.callerOrigin), sent: [], lead: null, desk: null };
    return new Promise((resolve) => { state.resolve = resolve; RequestWindow.render(state); });
  }

  static hostOf(origin) {
    try { return new URL(origin).host; } catch (e) { return "another site"; }
  }

  static el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  static render(state) {
    const t = state.t;
    document.title = t.title + " - " + (state.storefront.name || t.site);
    if (!document.querySelector("link[data-cotizo-css]")) {
      const css = document.createElement("link");
      css.rel = "stylesheet"; css.href = new URL("../styles.css", import.meta.url).href; css.dataset.cotizoCss = "1";
      document.head.append(css);
    }
    document.body.textContent = "";
    const main = RequestWindow.el("main", "rw");
    main.style.cssText = "max-width:34rem;margin:0 auto;padding:1rem;display:grid;gap:.9rem";
    main.append(RequestWindow.el("h1", "", t.title));
    main.append(RequestWindow.el("p", "", t.intro(state.storefront.name || t.who, state.caller)));
    const card = RequestWindow.el("section", "card");
    card.append(RequestWindow.el("h2", "", state.est.summary + " - " + state.location));
    card.append(RequestWindow.el("h3", "", t.materials));
    const ul = RequestWindow.el("ul");
    for (const l of state.est.lines) ul.append(RequestWindow.el("li", "", (l.name[state.lang] || l.name.en) + ": " + l.qty + " " + (l.unit[state.lang] || l.unit.en)));
    card.append(ul, RequestWindow.el("p", "muted", t.noPrices));
    if (state.note) card.append(RequestWindow.el("p", "", state.note));
    main.append(card);
    main.append(RequestWindow.form(state));
    document.body.append(main);
    const first = main.querySelector("input");
    if (first) first.focus();
  }

  static field(state, name, label, type, autocomplete, max) {
    const wrap = RequestWindow.el("label", "field");
    wrap.append(RequestWindow.el("span", "", label));
    const i = RequestWindow.el(name === "note" ? "textarea" : "input");
    if (name !== "note") i.type = type;
    i.name = name; i.id = "rw-" + name; i.maxLength = max; if (autocomplete) i.autocomplete = autocomplete;
    wrap.append(i);
    return wrap;
  }

  static form(state) {
    const t = state.t;
    const form = RequestWindow.el("form", "card");
    form.id = "rw-form";
    form.append(
      RequestWindow.field(state, "name", t.name, "text", "name", 80),
      RequestWindow.field(state, "phone", t.phone, "tel", "tel", 30),
      RequestWindow.field(state, "email", t.email, "email", "email", 120),
      RequestWindow.field(state, "note", t.note, "text", "off", 300),
    );
    const err = RequestWindow.el("p", "error"); err.id = "rw-error"; err.setAttribute("role", "alert");
    const row = RequestWindow.el("div", "actions");
    const save = RequestWindow.el("button", "primary", t.save); save.type = "submit"; save.id = "rw-save";
    const cancel = RequestWindow.el("button", "", t.cancel); cancel.type = "button"; cancel.id = "rw-cancel";
    row.append(save, cancel);
    form.append(err, row);
    cancel.addEventListener("click", () => { state.resolve({ ok: false, reason: "The customer cancelled the request in the window." }); });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const v = (n) => form.elements[n].value;
      const built = buildLead({ type: state.type, params: state.params, location: state.location, client: { name: v("name"), phone: v("phone"), email: v("email") }, note: [state.note, v("note")].filter(Boolean).join(" - ") });
      if (!built.ok) { err.textContent = built.reason; return; }
      state.lead = built.lead;
      state.desk = new Desk({ storage: globalThis.localStorage });
      const saved = state.desk.receiveLead(built.lead, "this browser");
      if (!saved.ok) { err.textContent = saved.reason; return; }
      RequestWindow.showSaved(state, built.est || built.estimate);
    });
    return form;
  }

  static showSaved(state, est) {
    const t = state.t;
    const main = document.body.querySelector("main");
    main.querySelector("#rw-form").remove();
    const box = RequestWindow.el("section", "card");
    box.id = "rw-saved";
    box.append(RequestWindow.el("h2", "", t.savedTitle(state.lead.id)), RequestWindow.el("p", "", t.notYet));
    const h = handoff(state.storefront, state.lead, est, new URL("../", import.meta.url).href);
    state.handoff = h;
    const row = RequestWindow.el("div", "actions");
    const link = (id, label, href, channel) => {
      const a = RequestWindow.el("a", "btn primary", label); a.id = id; a.href = href; a.target = "_blank"; a.rel = "noopener";
      a.addEventListener("click", () => { if (!state.sent.includes(channel)) state.sent.push(channel); });
      row.append(a);
    };
    if (h.whatsapp) link("rw-wa", t.sendWa, h.whatsapp, "whatsapp");
    if (h.email) link("rw-mail", t.sendMail, h.email, "email");
    const copy = RequestWindow.el("button", "", t.copy); copy.type = "button"; copy.id = "rw-copy";
    copy.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(h.text); copy.textContent = t.copied; if (!state.sent.includes("copied")) state.sent.push("copied"); } catch (e) { /* clipboard blocked */ }
    });
    row.append(copy);
    box.append(row);
    if (!h.whatsapp && !h.email) box.append(RequestWindow.el("p", "muted", t.noChannel));
    const ta = RequestWindow.el("textarea"); ta.readOnly = true; ta.value = h.text; ta.rows = 8; ta.id = "rw-text"; ta.style.cssText = "width:100%;box-sizing:border-box;margin-top:12px";
    box.append(ta);
    const done = RequestWindow.el("button", "primary", t.done); done.id = "rw-done"; done.type = "button"; done.style.marginTop = "12px";
    done.addEventListener("click", () => state.resolve(RequestWindow.result(state, est)));
    box.append(done);
    main.append(box);
    done.focus();
  }

  /** What the calling assistant gets back: its own request only, never the customer's contact. */
  static result(state, est) {
    const opened = state.sent.filter((c) => c !== "copied");
    let delivery;
    if (opened.length) delivery = { status: "customer_opened_" + opened.join("_and_"), note: "The customer opened the hand-off; Cotizo cannot confirm the contractor read it." };
    else if (state.sent.includes("copied")) delivery = { status: "customer_copied_text", note: "The customer copied the request text to send it themselves; Cotizo cannot confirm it was sent." };
    else delivery = { status: "not_sent_yet", note: "The request is saved only in the customer's browser. The contractor has NOT received it." };
    return {
      ok: true, reference: state.lead.id, summary: est.summary, location: state.location,
      materials: est.lines.map((l) => ({ item: l.name.en, qty: l.qty, unit: l.unit.en })),
      prices: "none (the contractor sets them)", delivery,
    };
  }
}
