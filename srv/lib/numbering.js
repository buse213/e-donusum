/**
 * Belge numarası: 3 karakter seri + 4 haneli yıl + 9 haneli sıra
 *   EDF + 2026 + 000000001  ->  EDF2026000000001
 */

const SERIES = /^[A-Z0-9]{3}$/;
const DOC_NO = /^([A-Z0-9]{3})(\d{4})(\d{9})$/;
const MAX_SEQ = 999_999_999;

function formatDocumentNo(prefix, year, seq) {
  if (!SERIES.test(prefix ?? '')) throw new Error(`Seri 3 karakter (A-Z, 0-9) olmalı: ${prefix}`);
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new Error(`Geçersiz yıl: ${year}`);
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`Sıra numarası 1 veya büyük olmalı: ${seq}`);
  if (seq > MAX_SEQ) throw new Error(`${prefix}${year} serisi doldu`);
  return `${prefix}${year}${String(seq).padStart(9, '0')}`;
}

function parseDocumentNo(no) {
  const m = DOC_NO.exec(no ?? '');
  if (!m) return null;
  return { prefix: m[1], year: Number(m[2]), seq: Number(m[3]) };
}

function isValidDocumentNo(no) {
  return parseDocumentNo(no) !== null;
}

module.exports = { formatDocumentNo, parseDocumentNo, isValidDocumentNo };