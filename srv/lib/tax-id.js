/**
 * VKN ve TCKN doğrulama (kontrol basamağı algoritması).
 */

// Vergi Kimlik Numarası (10 hane)
function isValidVKN(vkn) {
  if (typeof vkn !== 'string' || !/^\d{10}$/.test(vkn)) return false;
  const d = [...vkn].map(Number);
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    const v1 = (d[i] + (9 - i)) % 10;
    let v2 = (v1 * 2 ** (9 - i)) % 9;
    if (v1 !== 0 && v2 === 0) v2 = 9;
    sum += v2;
  }
  return (10 - (sum % 10)) % 10 === d[9];
}

// T.C. Kimlik Numarası (11 hane)
function isValidTCKN(tckn) {
  if (typeof tckn !== 'string' || !/^[1-9]\d{10}$/.test(tckn)) return false;
  const d = [...tckn].map(Number);
  const odd  = d[0] + d[2] + d[4] + d[6] + d[8];   // 1, 3, 5, 7, 9. haneler
  const even = d[1] + d[3] + d[5] + d[7];          // 2, 4, 6, 8. haneler
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === d10 && d[10] === d11;
}

// 10 hane → VKN, 11 hane → TCKN
function validateTaxId(id) {
  if (typeof id !== 'string') return { valid: false, type: null, error: 'Vergi numarası boş' };
  const s = id.trim();
  if (s.length === 10)
    return isValidVKN(s) ? { valid: true, type: 'VKN' } : { valid: false, type: 'VKN', error: 'VKN kontrol basamağı hatalı' };
  if (s.length === 11)
    return isValidTCKN(s) ? { valid: true, type: 'TCKN' } : { valid: false, type: 'TCKN', error: 'TCKN kontrol basamakları hatalı' };
  return { valid: false, type: null, error: 'Vergi numarası 10 (VKN) veya 11 (TCKN) haneli olmalı' };
}

module.exports = { isValidVKN, isValidTCKN, validateTaxId };