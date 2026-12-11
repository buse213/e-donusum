/**
 * Belge tutarlarını hesaplar.
 *
 * Kalem:  brüt    = miktar x birim fiyat
 *         iskonto = brüt x iskonto oranı / 100
 *         net     = brüt - iskonto
 *         KDV     = net x KDV oranı / 100
 *
 * Belge:  KDV, oranlara göre gruplanır ve her grupta matrah üzerinden
 *         yeniden hesaplanır. Böylece kalem kalem yuvarlama farkları birikmez.
 *
 * Kuruş hatası olmasın diye hesaplar kuruş cinsinden tam sayıyla yapılır.
 */

const toCents = (n) => Math.round(Number(n || 0) * 100);
const fromCents = (c) => c / 100;

function calcItem(item) {
  const qty = Number(item.quantity ?? 0);
  const price = Number(item.unitPrice ?? 0);
  const rate = Number(item.discountRate ?? 0);
  const vatRate = Number(item.vatRate ?? 0);

  if (qty < 0) throw new Error('Miktar negatif olamaz');
  if (price < 0) throw new Error('Birim fiyat negatif olamaz');
  if (rate < 0 || rate > 100) throw new Error('İskonto oranı 0 ile 100 arasında olmalı');
  if (vatRate < 0 || vatRate > 100) throw new Error('KDV oranı 0 ile 100 arasında olmalı');

  const grossCents = Math.round(qty * price * 100);
  const discountCents = Math.round((grossCents * rate) / 100);
  const netCents = grossCents - discountCents;
  const vatCents = Math.round((netCents * vatRate) / 100);

  return {
    ...item,
    discountAmount: fromCents(discountCents),
    lineExtensionAmount: fromCents(netCents),
    vatAmount: fromCents(vatCents)
  };
}

function calcDocument(items = []) {
  const calculated = items.map((it, i) => ({ ...calcItem(it), lineNo: i + 1 }));

  let discountCents = 0, netCents = 0;
  const byRate = new Map();   // KDV oranı -> matrah (kuruş)

  for (const it of calculated) {
    discountCents += toCents(it.discountAmount);
    const n = toCents(it.lineExtensionAmount);
    netCents += n;
    const key = Number(it.vatRate);
    byRate.set(key, (byRate.get(key) || 0) + n);
  }

  const taxBreakdown = [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([vatRate, taxableCents]) => ({
      vatRate,
      taxableAmount: fromCents(taxableCents),
      taxAmount: fromCents(Math.round((taxableCents * vatRate) / 100))
    }));

  const taxCents = taxBreakdown.reduce((s, t) => s + toCents(t.taxAmount), 0);

  return {
    items: calculated,
    taxBreakdown,
    totals: {
      lineExtensionAmount: fromCents(netCents),
      allowanceTotal: fromCents(discountCents),
      taxExclusiveAmount: fromCents(netCents),
      taxTotal: fromCents(taxCents),
      taxInclusiveAmount: fromCents(netCents + taxCents),
      payableAmount: fromCents(netCents + taxCents)
    }
  };
}

module.exports = { calcItem, calcDocument };