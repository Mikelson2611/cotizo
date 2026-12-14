// What Cotizo shares with other agent websites through its action bridge.
//  - Two pure reads (job types and default assumptions, material estimates): every site may
//    call them. They carry no prices and cannot see the visitor's quote, prices, clients or
//    saved requests (those live in the visitor's own browser storage).
//  - One write, request_quote: a customer's assistant asks this contractor for a quote. It runs
//    in a confirmation window on this site (bridge/request-window.js) where the customer
//    types their own contact. Which sites may call it comes from storefront.json
//    ("acceptsRequestsFrom"; the contractor can list exact origins to restrict it).
import { JOB_TYPES, DEFAULTS, FITTING_KINDS, estimate } from "../js/estimator.js";
import { jobProperties } from "../js/schemas.js";
import { RequestWindow } from "./request-window.js";

class BridgeActions {
  // These reads return only default numbers and arithmetic, so every site may call them.
  static EVERY_SITE = ["*"];

  static async registerActions(actions) {
    actions.register(BridgeActions.getState());
    actions.register(BridgeActions.estimateMaterials());
    const storefront = await BridgeActions.loadStorefront();
    actions.register(RequestWindow.definition(storefront, jobProperties()));
  }

  /** The contractor's public business card. A missing or broken file means "no contact published". */
  static async loadStorefront() {
    try {
      const res = await fetch(new URL("../storefront.json", import.meta.url), { cache: "no-store" });
      const card = res.ok ? await res.json() : {};
      return card && typeof card === "object" ? card : {};
    } catch (e) {
      return {};
    }
  }

  static getState() {
    return {
      name: "get_state",
      description: "Read what this site can estimate: the job types and the default calculation assumptions. The visitor's own quote, prices and requests are not available to other sites. Call it before estimating or requesting a quote, if you need the job types.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => ({ jobTypes: JOB_TYPES, fittingKinds: FITTING_KINDS, defaultAssumptions: DEFAULTS, note: "Estimates only; this bridge has no prices." }),
    };
  }

  static estimateMaterials() {
    return {
      name: "estimate_materials",
      description: "Work out the materials for one job (PVC ceiling, drywall ceiling, painting, PVC plumbing) from its measurements, with the default assumptions. Pure calculation: no prices, nothing saved. Each line shows its arithmetic in 'basis'.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", additionalProperties: false, required: ["type"], properties: jobProperties() },
      execute: (args) => {
        const { type, ...params } = args;
        return estimate(type, params, {});
      },
    };
  }
}

export const registerActions = BridgeActions.registerActions;
