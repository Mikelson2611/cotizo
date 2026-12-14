// Registers Cotizo's operations as actions the assistant can call.
// Each one wraps a method of the page's own quote desk (App.page), so the buttons and the
// assistant follow the same rules. Operations return {ok:false, reason, field} when they
// refuse; the runtime reports a thrown error as "unknown".
import { App } from "./js/app.js";
import { JOB_TYPES, FITTING_KINDS, DEFAULTS } from "./js/estimator.js";

const ASSUMPTION_NAMES = [...new Set(Object.values(DEFAULTS).flatMap((o) => Object.keys(o)))];

/** The measurements shared by estimate_materials and add_job. */
function jobProperties() {
  return {
    type: { type: "string", enum: JOB_TYPES, description: "Job type: pvc_ceiling, drywall_ceiling, painting or pvc_pipe." },
    lengthM: { type: "number", minimum: 0.1, maximum: 100000, description: "Ceilings: room length in meters. Give with widthM." },
    widthM: { type: "number", minimum: 0.1, maximum: 100000, description: "Ceilings: room width in meters. Give with lengthM." },
    areaM2: { type: "number", minimum: 0.1, maximum: 100000, description: "Ceilings (when the room is not a rectangle) or painting: area in m2. Not used when lengthM and widthM are given." },
    perimeterM: { type: "number", minimum: 0.1, maximum: 100000, description: "Ceilings with areaM2: perimeter in meters. Optional; a square room is assumed when missing." },
    openingsM2: { type: "number", minimum: 0, maximum: 100000, description: "Painting: area of doors and windows to subtract, in m2." },
    coats: { type: "integer", minimum: 1, maximum: 6, description: "Painting: number of coats. Leave out to use the site default." },
    primer: { type: "boolean", description: "Painting: true to add one coat of primer/sealer." },
    runs: {
      type: "array", maxItems: 20, description: "pvc_pipe: pipe runs.",
      items: { type: "object", additionalProperties: false, required: ["diameter", "lengthM"], properties: {
        diameter: { type: "string", minLength: 1, maxLength: 12, description: "Pipe diameter as the visitor says it, such as 1/2\", 3/4\" or 2\"." },
        lengthM: { type: "number", minimum: 0.1, maximum: 100000, description: "Run length in meters." } } },
    },
    fittings: {
      type: "array", maxItems: 40, description: "pvc_pipe: fittings the visitor counted.",
      items: { type: "object", additionalProperties: false, required: ["kind", "diameter", "qty"], properties: {
        kind: { type: "string", enum: FITTING_KINDS, description: "Fitting kind." },
        diameter: { type: "string", minLength: 1, maxLength: 12, description: "Fitting diameter." },
        qty: { type: "integer", minimum: 1, maximum: 10000, description: "How many." } } },
    },
  };
}

/** Pull the measurement fields out of an action's arguments. */
function paramsOf(args) {
  const out = {};
  for (const k of ["lengthM", "widthM", "areaM2", "perimeterM", "openingsM2", "coats", "primer", "runs", "fittings"]) {
    if (args[k] !== undefined) out[k] = args[k];
  }
  return out;
}

class SiteActions {
  static registerActions(actions) {
    actions.register(SiteActions.getState());
    actions.register(SiteActions.estimateMaterials());
    actions.register(SiteActions.addJob());
    actions.register(SiteActions.removeEntry());
    actions.register(SiteActions.setPrice());
    actions.register(SiteActions.setAssumption());
    actions.register(SiteActions.addExtra());
    actions.register(SiteActions.setDetails());
    actions.register(SiteActions.quoteText());
    actions.register(SiteActions.saveQuote());
  }

  static getState() {
    return {
      name: "get_state",
      description: "Read the quote being built (jobs with their material lines, extra lines, details, totals, which prices are missing), the price book (the visitor's own prices; null = not set), the calculation assumptions, saved quote numbers and the version. Call it before answering about the quote and again in each turn that needs it: the visitor can also use the page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  static estimateMaterials() {
    const props = jobProperties();
    return {
      name: "estimate_materials",
      description: "Work out the materials for one job from its measurements, using the visitor's assumptions. Pure calculation: changes nothing and never returns prices. Use it for questions such as how much plafón, paint or pipe a job needs. Each line has a 'basis' that shows the arithmetic. Does not add anything to the quote.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, required: ["type"], properties: props },
      execute: (args) => App.page.estimate(args.type, paramsOf(args)),
    };
  }

  static addJob() {
    const props = { ...jobProperties(), label: { type: "string", maxLength: 60, description: "Optional room or note, such as Kitchen." } };
    return {
      name: "add_job",
      description: "Call only when the visitor wants a job in the quote. Adds one job (same calculation as estimate_materials) with its material lines to the visible quote. The visitor can remove it on the page. Returns the new totals and which prices are still missing. Does not save the quote.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["type"], properties: props },
      execute: (args) => App.page.addJob(args.type, paramsOf(args), args.label),
    };
  }

  static removeEntry() {
    return {
      name: "remove_entry",
      description: "Call only when the visitor asks. Remove one job or one extra line from the quote, by the id in get_state.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["entry", "id"], properties: {
        entry: { type: "string", enum: ["job", "extra"], description: "What to remove." },
        id: { type: "integer", minimum: 1, description: "jobs[].id or extras[].id from get_state." } } },
      execute: (args) => (args.entry === "job" ? App.page.removeJob(args.id) : App.page.removeExtra(args.id)),
    };
  }

  static setPrice() {
    return {
      name: "set_price",
      description: "Set the visitor's unit price for one price-book item. Use only a price the visitor stated in this conversation; never guess or look one up. 'key' comes from get_state priceBook[].key. Updates every quote that uses it.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["key", "price"], properties: {
        key: { type: "string", minLength: 1, maxLength: 60, description: "priceBook[].key from get_state." },
        price: { type: "number", minimum: 0, maximum: 100000000, description: "Unit price in the quote's currency, as the visitor said it." } } },
      execute: (args) => App.page.setPrice(args.key, args.price),
    };
  }

  static setAssumption() {
    return {
      name: "set_assumption",
      description: "Change one calculation assumption of a job type, such as the panel length or the waste percentage, when the visitor says what their product is. All jobs of that type are recalculated. Names and current values are in get_state assumptions.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["jobType", "name", "value"], properties: {
        jobType: { type: "string", enum: JOB_TYPES, description: "Job type." },
        name: { type: "string", enum: ASSUMPTION_NAMES, description: "Assumption name, as in get_state assumptions[jobType]." },
        value: { type: "number", minimum: 0, maximum: 100000, description: "New value (0 is allowed only for wastePct), in the unit the name says (m, %, count)." } } },
      execute: (args) => App.page.setAssumption(args.jobType, args.name, args.value),
    };
  }

  static addExtra() {
    return {
      name: "add_extra",
      description: "Add a labor, extra-material or other line to the quote, such as 'Installation labor', 1, job, 8500. Use only amounts the visitor stated.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["kind", "description", "qty", "unitPrice"], properties: {
        kind: { type: "string", enum: ["labor", "material", "other"], description: "Line kind." },
        description: { type: "string", minLength: 1, maxLength: 80, description: "What the line is." },
        qty: { type: "number", minimum: 0.01, maximum: 100000, description: "Quantity." },
        unit: { type: "string", maxLength: 12, description: "Unit label such as h, day, job, m. Optional." },
        unitPrice: { type: "number", minimum: 0, maximum: 100000000, description: "Price per unit as the visitor said it." } } },
      execute: (args) => App.page.addExtra(args),
    };
  }

  static setDetails() {
    return {
      name: "set_details",
      description: "Set quote details: client name, job title, currency label, quote language (en or es: use the language the visitor writes in), margin percent, tax percent (18 = ITBIS; 0 = none), validity days, notes. Send only the fields to change.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, properties: {
        client: { type: "string", maxLength: 80, description: "Client name." },
        title: { type: "string", maxLength: 100, description: "Job title." },
        currency: { type: "string", maxLength: 6, description: "Currency label such as RD$ or USD." },
        lang: { type: "string", enum: ["en", "es"], description: "Language of the printed quote." },
        marginPct: { type: "number", minimum: 0, maximum: 300, description: "Margin percent added over costs." },
        taxPct: { type: "number", minimum: 0, maximum: 50, description: "Tax percent." },
        validityDays: { type: "integer", minimum: 1, maximum: 365, description: "Days the quote stays valid." },
        notes: { type: "string", maxLength: 500, description: "Notes printed on the quote." } } },
      execute: (args) => App.page.setDetails(args),
    };
  }

  static quoteText() {
    return {
      name: "get_quote_text",
      description: "Read the quote as plain text (for WhatsApp or e-mail) in the quote's language. Changes nothing and sends nothing: the visitor copies it or opens WhatsApp with the page's own buttons.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ text: App.page.quoteText() }),
    };
  }

  static saveQuote() {
    return {
      name: "save_quote",
      description: "Save the quote under the next number (COT-0001...). Call only when the visitor asks to save. First call get_state in the same turn and pass its version. The site refuses an empty quote, a missing client name or any missing price; tell the visitor what to fix. The browser asks the visitor to confirm. Saving cannot be undone by the assistant.",
      effect: "irreversible",
      inputSchema: { type: "object", additionalProperties: false, required: ["expectedVersion"], properties: {
        expectedVersion: { type: "integer", minimum: 0, description: "version from get_state in this turn." } } },
      execute: (args) => App.page.saveQuote(args.expectedVersion),
    };
  }
}

export const registerActions = SiteActions.registerActions;
