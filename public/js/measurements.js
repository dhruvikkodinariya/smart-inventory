/**
 * Shared measurement conversion, image compression, and UI helpers for StockSense.
 */
(function (global) {
  const UNIT_DEFS = {
    pcs:    { label: 'Pieces (pcs)',    short: 'pcs',    family: 'count',  toBase: 1 },
    dozen:  { label: 'Dozen (12 pcs)',  short: 'dozen',  family: 'count',  toBase: 12 },
    kg:     { label: 'Kilogram (kg)',   short: 'kg',     family: 'weight', toBase: 1000 },
    g:      { label: 'Gram (g)',        short: 'g',      family: 'weight', toBase: 1 },
    lb:     { label: 'Pound (lb)',      short: 'lb',     family: 'weight', toBase: 453.59237 },
    L:      { label: 'Litre (L)',       short: 'L',      family: 'volume', toBase: 1000 },
    ml:     { label: 'Millilitre (ml)', short: 'ml',     family: 'volume', toBase: 1 },
    pack:   { label: 'Pack',            short: 'pack',   family: 'pack',   toBase: 1 },
    box:    { label: 'Box',             short: 'box',    family: 'box',    toBase: 1 },
    bag:    { label: 'Bag / Sack',      short: 'bag',    family: 'bag',    toBase: 1 },
    bottle: { label: 'Bottle',          short: 'bottle', family: 'bottle', toBase: 1 },
  };

  function roundQty(val, decimals = 3) {
    const f = Math.pow(10, decimals);
    return Math.round((Number(val) + Number.EPSILON) * f) / f;
  }

  function normalizeUnit(u, fallback = 'pcs') {
    if (!u || typeof u !== 'string') return fallback;
    const t = u.trim();
    if (UNIT_DEFS[t]) return t;
    const found = Object.keys(UNIT_DEFS).find((k) => k.toLowerCase() === t.toLowerCase());
    return found || fallback;
  }

  function getCompatibleUnits(baseUnit) {
    const norm = normalizeUnit(baseUnit, 'pcs');
    const fam = UNIT_DEFS[norm].family;
    return Object.keys(UNIT_DEFS).filter((k) => UNIT_DEFS[k].family === fam);
  }

  function convertMeasurement(qty, fromUnit, toUnit) {
    const from = normalizeUnit(fromUnit, 'pcs');
    const to = normalizeUnit(toUnit, 'pcs');
    const fromDef = UNIT_DEFS[from];
    const toDef = UNIT_DEFS[to];
    if (from === to) return roundQty(qty, 4);
    if (fromDef.family !== toDef.family) return null;
    return roundQty((Number(qty) * fromDef.toBase) / toDef.toBase, 4);
  }

  function formatStockWithUnit(qty, unit) {
    const u = normalizeUnit(unit, 'pcs');
    return `${roundQty(qty || 0, 3)} ${u}`;
  }

  function getQuickPresets(baseUnit) {
    const fam = UNIT_DEFS[normalizeUnit(baseUnit, 'pcs')].family;
    if (fam === 'weight') {
      return [
        { label: '250 g', qty: 250, unit: 'g' },
        { label: '500 g', qty: 500, unit: 'g' },
        { label: '1 kg',  qty: 1,   unit: 'kg' },
        { label: '2 kg',  qty: 2,   unit: 'kg' },
        { label: '5 kg',  qty: 5,   unit: 'kg' },
      ];
    }
    if (fam === 'volume') {
      return [
        { label: '250 ml', qty: 250, unit: 'ml' },
        { label: '500 ml', qty: 500, unit: 'ml' },
        { label: '1 L',    qty: 1,   unit: 'L' },
        { label: '2 L',    qty: 2,   unit: 'L' },
        { label: '5 L',    qty: 5,   unit: 'L' },
      ];
    }
    if (fam === 'count') {
      return [
        { label: '1 pcs',    qty: 1,  unit: 'pcs' },
        { label: '6 pcs',    qty: 6,  unit: 'pcs' },
        { label: '1 dozen',  qty: 1,  unit: 'dozen' },
      ];
    }
    return [
      { label: `1 ${baseUnit}`, qty: 1, unit: baseUnit },
      { label: `2 ${baseUnit}`, qty: 2, unit: baseUnit },
      { label: `5 ${baseUnit}`, qty: 5, unit: baseUnit },
    ];
  }

  function escHtml(val) {
    const d = document.createElement('div');
    d.textContent = val == null ? '' : String(val);
    return d.innerHTML;
  }

  function isSafeImageSrc(url) {
    if (!url || typeof url !== 'string') return false;
    const t = url.trim();
    return /^https:\/\//i.test(t) || /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(t);
  }

  function renderProductThumb(imageUrl, fallbackEmoji = '📦', size = 38) {
    if (isSafeImageSrc(imageUrl)) {
      return `<img src="${escHtml(imageUrl.trim())}" alt="Product" style="width:${size}px;height:${size}px;border-radius:8px;object-fit:cover;border:1px solid rgba(255,255,255,0.14);flex-shrink:0;background:rgba(255,255,255,0.04);">`;
    }
    return `<div style="width:${size}px;height:${size}px;border-radius:8px;background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.22);display:flex;align-items:center;justify-content:center;font-size:${Math.round(size * 0.5)}px;flex-shrink:0;">${fallbackEmoji}</div>`;
  }

  function compressProductImage(file, maxDim = 360, quality = 0.76) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) {
        return reject(new Error('Please choose a valid image file.'));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read the selected image.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image format.'));
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          if (dataUrl.length > 350 * 1024) {
            return resolve(canvas.toDataURL('image/jpeg', 0.55));
          }
          resolve(dataUrl);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  global.StockMeasurements = {
    UNIT_DEFS,
    roundQty,
    normalizeUnit,
    getCompatibleUnits,
    convertMeasurement,
    formatStockWithUnit,
    getQuickPresets,
    renderProductThumb,
    compressProductImage,
    isSafeImageSrc,
    escHtml,
  };
})(window);
