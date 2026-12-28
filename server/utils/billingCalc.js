const { roundMoney, roundQty } = require('./measurements');

const ALLOWED_PAYMENT_METHODS = new Set(['Cash', 'UPI', 'Card', 'Credit']);

function calculateBillTotals({ lineTotals = [], discountType = 'amount', discountValue = 0, taxPercent = 0 }) {
  const subtotal = roundMoney(lineTotals.reduce((sum, x) => sum + Number(x || 0), 0));

  let discountAmount = 0;
  const rawDiscount = Math.max(0, Number(discountValue) || 0);
  if (discountType === 'percent') {
    const pct = Math.min(100, rawDiscount);
    discountAmount = roundMoney((subtotal * pct) / 100);
  } else {
    discountAmount = roundMoney(Math.min(subtotal, rawDiscount));
  }

  const taxableAmount = roundMoney(Math.max(0, subtotal - discountAmount));
  const cleanTaxPct = Math.min(100, Math.max(0, Number(taxPercent) || 0));
  const taxAmount = roundMoney((taxableAmount * cleanTaxPct) / 100);
  const grandTotal = roundMoney(taxableAmount + taxAmount);

  return {
    subtotal,
    discountType: discountType === 'percent' ? 'percent' : 'amount',
    discountValue: roundQty(rawDiscount, 2),
    discountAmount,
    taxPercent: roundQty(cleanTaxPct, 2),
    taxAmount,
    grandTotal,
  };
}

function generateInvoiceNumber(now = new Date()) {
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const rand = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `INV-${yyyy}${mm}${dd}-${rand}`;
}

module.exports = {
  ALLOWED_PAYMENT_METHODS,
  calculateBillTotals,
  generateInvoiceNumber,
};
