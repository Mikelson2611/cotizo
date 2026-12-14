// Cotizo estimator: pure material take-off for small maintenance and finishing jobs.
// No DOM, no storage, no network, no dependencies. Safe to import anywhere (the page, the
// bridge frame other agent sites load, Node tests, or another project).
//
// Every formula is plain arithmetic that the result prints in "basis", so a user can check it.
// The numbers in DEFAULTS are starting assumptions (common rules of thumb), NOT facts about
// a specific product: the page lets the user change each one to match what their store sells.

export const JOB_TYPES = ["pvc_ceiling", "drywall_ceiling", "painting", "pvc_pipe"];

export const DEFAULTS = {
  pvc_ceiling: {
    panelWidthM: 0.25, panelLengthM: 6, trimPieceLengthM: 3, furringSpacingM: 0.6,
    furringPieceLengthM: 3, screwsPerM2: 12, screwPackSize: 100, wastePct: 10,
  },
  drywall_ceiling: {
    sheetWidthM: 1.22, sheetLengthM: 2.44, trimPieceLengthM: 3, channelSpacingM: 0.6,
    channelPieceLengthM: 3, screwsPerM2: 12, screwPackSize: 100, wastePct: 10,
  },
  painting: { coverageM2PerLiter: 10, coats: 2, wastePct: 5, litersPerGallon: 3.785 },
  pvc_pipe: { pipeLengthM: 6, wastePct: 5 },
};

export const ASSUMPTION_LIMITS = { min: 0.001, max: 100000 };

export const FITTING_KINDS = [
  "elbow_90", "elbow_45", "tee", "coupling", "reducer", "cap", "male_adapter",
  "female_adapter", "union", "ball_valve", "p_trap",
];

const FITTING_NAMES = {
  elbow_90: { en: "90° elbow", es: "Codo 90°" },
  elbow_45: { en: "45° elbow", es: "Codo 45°" },
  tee: { en: "Tee", es: "Tee" },
  coupling: { en: "Coupling", es: "Cupla / acople" },
  reducer: { en: "Reducer", es: "Reducción" },
  cap: { en: "Cap", es: "Tapón" },
  male_adapter: { en: "Male adapter", es: "Adaptador macho" },
  female_adapter: { en: "Female adapter", es: "Adaptador hembra" },
  union: { en: "Union", es: "Unión universal" },
  ball_valve: { en: "Ball valve", es: "Llave de paso (bola)" },
  p_trap: { en: "P-trap", es: "Sifón P" },
};

/** Fixed price-book entries (the ones that do not depend on a diameter). */
export const BASE_ITEMS = {
  pvc_ceiling_panel: { name: { en: "PVC ceiling panel", es: "Panel de plafón PVC" }, unit: { en: "panel", es: "panel" } },
  pvc_ceiling_trim: { name: { en: "PVC ceiling perimeter trim", es: "Moldura perimetral plafón PVC" }, unit: { en: "piece", es: "pieza" } },
  pvc_ceiling_furring: { name: { en: "Furring strip / hanger profile (PVC ceiling)", es: "Perfil / listón de soporte (plafón PVC)" }, unit: { en: "piece", es: "pieza" } },
  pvc_ceiling_screws: { name: { en: "Screws (PVC ceiling)", es: "Tornillos (plafón PVC)" }, unit: { en: "pack", es: "paquete" } },
  drywall_sheet: { name: { en: "Drywall ceiling sheet", es: "Plancha de yeso (plafón)" }, unit: { en: "sheet", es: "plancha" } },
  drywall_trim: { name: { en: "Drywall perimeter angle", es: "Ángulo perimetral (yeso)" }, unit: { en: "piece", es: "pieza" } },
  drywall_channel: { name: { en: "Drywall channel / runner", es: "Canal / perfil (yeso)" }, unit: { en: "piece", es: "pieza" } },
  drywall_screws: { name: { en: "Screws (drywall)", es: "Tornillos (yeso)" }, unit: { en: "pack", es: "paquete" } },
  paint_gallon: { name: { en: "Paint", es: "Pintura" }, unit: { en: "gal", es: "gal" } },
  primer_gallon: { name: { en: "Primer / sealer", es: "Sellador / primer" }, unit: { en: "gal", es: "gal" } },
};

/** Round up without float noise (2.0000000001 stays 2). */
export function ceilSafe(x) {
  return Math.ceil(Math.round(x * 1e6) / 1e6);
}

function pos(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return { ok: false, reason: label + " must be a number greater than 0.", field: label };
  }
  if (value > 100000) {
    return { ok: false, reason: label + " is too large (max 100000).", field: label };
  }
  return null;
}

/** Merge the user's overrides over the defaults, ignoring unknown or invalid keys. */
export function assumptionsFor(type, overrides) {
  const out = { ...(DEFAULTS[type] || {}) };
  for (const [k, v] of Object.entries((overrides && overrides[type]) || {})) {
    if (k in out && typeof v === "number" && Number.isFinite(v) && (v > 0 || (k === "wastePct" && v === 0))) {
      out[k] = v;
    }
  }
  return out;
}

function num(x) {
  return Math.round(x * 100) / 100;
}

function room(params) {
  const { lengthM, widthM, areaM2, perimeterM } = params;
  if (lengthM !== undefined || widthM !== undefined) {
    for (const [v, n] of [[lengthM, "lengthM"], [widthM, "widthM"]]) {
      const bad = pos(v, n);
      if (bad) return bad;
    }
    return {
      ok: true, areaM2: lengthM * widthM, perimeterM: 2 * (lengthM + widthM),
      longM: Math.max(lengthM, widthM), shortM: Math.min(lengthM, widthM),
      shape: num(lengthM) + " m x " + num(widthM) + " m",
    };
  }
  const bad = pos(areaM2, "areaM2");
  if (bad) return bad;
  let perim = perimeterM;
  let note = "";
  if (perim === undefined) {
    perim = 4 * Math.sqrt(areaM2);
    note = " (perimeter not given: assumed a square room)";
  } else {
    const p = pos(perim, "perimeterM");
    if (p) return p;
  }
  return { ok: true, areaM2, perimeterM: perim, longM: null, shortM: null, shape: num(areaM2) + " m2" + note };
}

function pieces(totalM, pieceM, wastePct) {
  return ceilSafe((totalM * (1 + wastePct / 100)) / pieceM);
}

function ceilingJob(type, params, a) {
  const r = room(params);
  if (!r.ok) return r;
  const w = a.wastePct;
  const lines = [];
  const isPvc = type === "pvc_ceiling";
  const area = r.areaM2;
  const waste = " + " + w + "% waste";
  if (isPvc) {
    const cover = a.panelWidthM * a.panelLengthM;
    lines.push({ key: "pvc_ceiling_panel", qty: ceilSafe((area * (1 + w / 100)) / cover),
      basis: num(area) + " m2" + waste + " / (" + a.panelWidthM + " m x " + a.panelLengthM + " m panel = " + num(cover) + " m2)" });
  } else {
    const cover = a.sheetWidthM * a.sheetLengthM;
    lines.push({ key: "drywall_sheet", qty: ceilSafe((area * (1 + w / 100)) / cover),
      basis: num(area) + " m2" + waste + " / (" + a.sheetWidthM + " m x " + a.sheetLengthM + " m sheet = " + num(cover) + " m2)" });
  }
  const trimKey = isPvc ? "pvc_ceiling_trim" : "drywall_trim";
  lines.push({ key: trimKey, qty: pieces(r.perimeterM, a.trimPieceLengthM, w),
    basis: num(r.perimeterM) + " m perimeter" + waste + " / " + a.trimPieceLengthM + " m pieces" });
  const spacing = isPvc ? a.furringSpacingM : a.channelSpacingM;
  const pieceLen = isPvc ? a.furringPieceLengthM : a.channelPieceLengthM;
  let supportTotal;
  let supportBasis;
  if (r.longM !== null) {
    const rows = ceilSafe(r.longM / spacing) + 1;
    supportTotal = rows * r.shortM;
    supportBasis = rows + " rows (" + num(r.longM) + " m / " + spacing + " m spacing + 1) x " + num(r.shortM) + " m = " + num(supportTotal) + " m";
  } else {
    supportTotal = area / spacing;
    supportBasis = num(area) + " m2 / " + spacing + " m spacing = " + num(supportTotal) + " m";
  }
  lines.push({ key: isPvc ? "pvc_ceiling_furring" : "drywall_channel", qty: pieces(supportTotal, pieceLen, w),
    basis: supportBasis + waste + " / " + pieceLen + " m pieces" });
  const screws = Math.ceil(area * a.screwsPerM2 * (1 + w / 100));
  lines.push({ key: isPvc ? "pvc_ceiling_screws" : "drywall_screws", qty: ceilSafe(screws / a.screwPackSize),
    basis: num(area) + " m2 x " + a.screwsPerM2 + " screws/m2" + waste + " = " + screws + " screws / packs of " + a.screwPackSize });
  return { ok: true, summary: r.shape + " = " + num(area) + " m2", areaM2: num(area), lines };
}

function paintingJob(params, a) {
  const bad = pos(params.areaM2, "areaM2");
  if (bad) return bad;
  const open = params.openingsM2 === undefined ? 0 : params.openingsM2;
  if (typeof open !== "number" || !Number.isFinite(open) || open < 0 || open >= params.areaM2) {
    return { ok: false, reason: "openingsM2 must be 0 or more and less than areaM2.", field: "openingsM2" };
  }
  const coats = params.coats === undefined ? a.coats : params.coats;
  if (!Number.isInteger(coats) || coats < 1 || coats > 6) {
    return { ok: false, reason: "coats must be a whole number from 1 to 6.", field: "coats" };
  }
  const net = params.areaM2 - open;
  const waste = " + " + a.wastePct + "% waste";
  const toGal = (liters) => Math.ceil(Math.round((liters * (1 + a.wastePct / 100) / a.litersPerGallon) * 4 * 1e6) / 1e6) / 4;
  const paintL = (net * coats) / a.coverageM2PerLiter;
  const lines = [{ key: "paint_gallon", qty: toGal(paintL),
    basis: num(net) + " m2 x " + coats + " coats / " + a.coverageM2PerLiter + " m2 per liter = " + num(paintL) + " L" + waste + ", " + a.litersPerGallon + " L per gal, rounded up to 1/4 gal" }];
  if (params.primer === true) {
    const primerL = net / a.coverageM2PerLiter;
    lines.push({ key: "primer_gallon", qty: toGal(primerL),
      basis: num(net) + " m2 x 1 coat / " + a.coverageM2PerLiter + " m2 per liter = " + num(primerL) + " L" + waste + ", rounded up to 1/4 gal" });
  }
  return { ok: true, summary: num(net) + " m2 to paint" + (open ? " (" + num(open) + " m2 of openings removed)" : ""), areaM2: num(net), lines };
}

function slug(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
}

function pipeJob(params, a) {
  const runs = params.runs || [];
  const fittings = params.fittings || [];
  if (!Array.isArray(runs) || !Array.isArray(fittings) || runs.length + fittings.length === 0) {
    return { ok: false, reason: "Give at least one pipe run or one fitting.", field: "runs" };
  }
  const byDia = new Map();
  for (const run of runs) {
    const d = typeof run.diameter === "string" ? run.diameter.trim() : "";
    if (!d || d.length > 12 || !slug(d)) {
      return { ok: false, reason: "Each run needs a diameter such as 1/2\", 3/4\" or 2\".", field: "diameter" };
    }
    const bad = pos(run.lengthM, "lengthM");
    if (bad) return bad;
    byDia.set(d, (byDia.get(d) || 0) + run.lengthM);
  }
  const lines = [];
  let totalM = 0;
  for (const [d, m] of byDia) {
    totalM += m;
    lines.push({ key: "pvc_pipe_" + slug(d), diameter: d, qty: pieces(m, a.pipeLengthM, a.wastePct),
      basis: num(m) + " m of " + d + " pipe + " + a.wastePct + "% waste / " + a.pipeLengthM + " m pipes" });
  }
  const counts = new Map();
  for (const f of fittings) {
    if (!FITTING_KINDS.includes(f.kind)) {
      return { ok: false, reason: "Unknown fitting kind " + f.kind + ".", field: "kind" };
    }
    const d = typeof f.diameter === "string" ? f.diameter.trim() : "";
    if (!d || d.length > 12 || !slug(d)) {
      return { ok: false, reason: "Each fitting needs a diameter.", field: "diameter" };
    }
    if (!Number.isInteger(f.qty) || f.qty < 1 || f.qty > 10000) {
      return { ok: false, reason: "Fitting qty must be a whole number from 1 to 10000.", field: "qty" };
    }
    const k = f.kind + "|" + d;
    counts.set(k, (counts.get(k) || 0) + f.qty);
  }
  for (const [k, qty] of counts) {
    const [kind, d] = k.split("|");
    lines.push({ key: "fitting_" + kind + "_" + slug(d), kind, diameter: d, qty, basis: qty + " counted by you" });
  }
  return { ok: true, summary: num(totalM) + " m of pipe, " + counts.size + " fitting types", areaM2: null, lines };
}

/**
 * Estimate the materials of one job.
 *
 * :param type: One of JOB_TYPES.
 * :param params: The job's measurements (see the page's forms and the action schema).
 * :param overrides: The user's assumption overrides by job type, optional.
 * :return: {ok: true, type, summary, assumptions, lines[{key, name, unit, qty, basis}]} or
 *   {ok: false, reason, field}. Prices are never part of an estimate.
 */
export function estimate(type, params, overrides) {
  if (!JOB_TYPES.includes(type)) {
    return { ok: false, reason: "Unknown job type " + type + ". Use one of: " + JOB_TYPES.join(", ") + ".", field: "type" };
  }
  const a = assumptionsFor(type, overrides);
  const p = params || {};
  let out;
  if (type === "painting") out = paintingJob(p, a);
  else if (type === "pvc_pipe") out = pipeJob(p, a);
  else out = ceilingJob(type, p, a);
  if (!out.ok) return out;
  const lines = out.lines.map((l) => {
    const base = BASE_ITEMS[l.key];
    if (base) {
      return { key: l.key, name: base.name, unit: base.unit, qty: l.qty, basis: l.basis };
    }
    if (l.key.startsWith("pvc_pipe_")) {
      return { key: l.key, name: { en: "PVC pipe " + l.diameter, es: "Tubo PVC " + l.diameter }, unit: { en: "pipe", es: "tubo" }, qty: l.qty, basis: l.basis };
    }
    const f = FITTING_NAMES[l.kind];
    return { key: l.key, name: { en: f.en + " " + l.diameter, es: f.es + " " + l.diameter }, unit: { en: "unit", es: "unidad" }, qty: l.qty, basis: l.basis };
  });
  return { ok: true, type, summary: out.summary, areaM2: out.areaM2, assumptions: a, lines };
}
