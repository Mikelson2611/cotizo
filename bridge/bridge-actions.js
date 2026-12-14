// What Cotizo shares with other agent websites through its action bridge.
// Only pure reads that return public facts or arithmetic: the job types, the default
// assumptions, and material estimates. Nothing here can see the visitor's quote, prices,
// clients or saved quotes (they live in the visitor's own page and browser storage).
import { JOB_TYPES, DEFAULTS, FITTING_KINDS, estimate } from "../js/estimator.js";

class BridgeActions {
  // These reads return only default numbers and arithmetic, so every site may call them.
  static EVERY_SITE = ["*"];

  static registerActions(actions) {
    actions.register(BridgeActions.getState());
    actions.register(BridgeActions.estimateMaterials());
  }

  static getState() {
    return {
      name: "get_state",
      description: "Read what this site can estimate: the job types and the default calculation assumptions. The visitor's own quote and prices are not available to other sites. Call it before estimating, if you need the job types.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ jobTypes: JOB_TYPES, fittingKinds: FITTING_KINDS, defaultAssumptions: DEFAULTS, note: "Estimates only; this bridge has no prices." }),
    };
  }

  static estimateMaterials() {
    const num = (d) => ({ type: "number", minimum: 0.1, maximum: 100000, description: d });
    return {
      name: "estimate_materials",
      description: "Work out the materials for one job (PVC ceiling, drywall ceiling, painting, PVC plumbing) from its measurements, with the default assumptions. Pure calculation: no prices, nothing saved. Each line shows its arithmetic in 'basis'.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", additionalProperties: false, required: ["type"], properties: {
        type: { type: "string", enum: JOB_TYPES, description: "Job type." },
        lengthM: num("Ceilings: length in m (with widthM)."), widthM: num("Ceilings: width in m (with lengthM)."),
        areaM2: num("Ceilings or painting: area in m2."), perimeterM: num("Ceilings with areaM2: perimeter in m (optional)."),
        openingsM2: { type: "number", minimum: 0, maximum: 100000, description: "Painting: doors and windows to subtract, m2." },
        coats: { type: "integer", minimum: 1, maximum: 6, description: "Painting: coats." },
        primer: { type: "boolean", description: "Painting: add primer." },
        runs: { type: "array", maxItems: 20, description: "pvc_pipe runs.", items: { type: "object", additionalProperties: false, required: ["diameter", "lengthM"], properties: {
          diameter: { type: "string", minLength: 1, maxLength: 12, description: "Diameter, e.g. 1/2\"." }, lengthM: num("Length in m.") } } },
        fittings: { type: "array", maxItems: 40, description: "pvc_pipe fittings.", items: { type: "object", additionalProperties: false, required: ["kind", "diameter", "qty"], properties: {
          kind: { type: "string", enum: FITTING_KINDS, description: "Fitting kind." }, diameter: { type: "string", minLength: 1, maxLength: 12, description: "Diameter." },
          qty: { type: "integer", minimum: 1, maximum: 10000, description: "How many." } } } },
      } },
      execute: (args) => {
        const { type, ...params } = args;
        return estimate(type, params, {});
      },
    };
  }
}

export const registerActions = BridgeActions.registerActions;
