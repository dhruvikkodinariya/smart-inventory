export const UNIT_DEFS = {
  pcs:    { label: 'Pieces (pcs)',    family: 'count',  toBase: 1,         decimals: 0 },
  dozen:  { label: 'Dozen (12 pcs)',  family: 'count',  toBase: 12,        decimals: 2 },
  kg:     { label: 'Kilogram (kg)',   family: 'weight', toBase: 1000,      decimals: 3 },
  g:      { label: 'Gram (g)',        family: 'weight', toBase: 1,         decimals: 2 },
  lb:     { label: 'Pound (lb)',      family: 'weight', toBase: 453.59237, decimals: 3 },
  L:      { label: 'Litre (L)',       family: 'volume', toBase: 1000,      decimals: 3 },
  ml:     { label: 'Millilitre (ml)', family: 'volume', toBase: 1,         decimals: 2 },
  pack:   { label: 'Pack',            family: 'pack',   toBase: 1,         decimals: 2 },
  box:    { label: 'Box',             family: 'box',    toBase: 1,         decimals: 2 },
  bag:    { label: 'Bag / Sack',      family: 'bag',    toBase: 1,         decimals: 2 },
  bottle: { label: 'Bottle',          family: 'bottle', toBase: 1,         decimals: 2 },
};

export const VALID_UNITS = Object.keys(UNIT_DEFS);

export function normalizeUnit(unit, fallback = 'pcs') {
  if (!unit || typeof unit !== 'string') return fallback;
  const trimmed = unit.trim();
  if (UNIT_DEFS[trimmed]) return trimmed;
  const match = VALID_UNITS.find((u) => u.toLowerCase() === trimmed.toLowerCase());
  return match || null;
}

export function roundQty(value, decimals = 3) {
  const factor = Math.pow(10, decimals);
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

export function roundMoney(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function convertMeasurement(qty, fromUnit, toUnit) {
  const from = normalizeUnit(fromUnit, null);
  const to = normalizeUnit(toUnit, null);
  if (!from || !to) {
    const err = new Error(`Unsupported measurement unit (${fromUnit || toUnit}).`);
    err.status = 400;
    throw err;
  }
  const fromDef = UNIT_DEFS[from];
  const toDef = UNIT_DEFS[to];
  if (from === to) return roundQty(qty, toDef.decimals);
  if (fromDef.family !== toDef.family) {
    const err = new Error(`Cannot bill in "${from}" for a product stocked in "${to}".`);
    err.status = 400;
    throw err;
  }
  return roundQty((Number(qty) * fromDef.toBase) / toDef.toBase, 4);
}
