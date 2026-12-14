// Input schemas shared by the page's actions and the bridge's actions.
import { JOB_TYPES, FITTING_KINDS } from "./estimator.js";

/** The measurements shared by estimate_materials, add_job and request_quote. */
export function jobProperties() {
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
export function paramsOf(args) {
  const out = {};
  for (const k of ["lengthM", "widthM", "areaM2", "perimeterM", "openingsM2", "coats", "primer", "runs", "fittings"]) {
    if (args[k] !== undefined) out[k] = args[k];
  }
  return out;
}
