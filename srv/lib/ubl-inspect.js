/**
 * Entegratörün gelen UBL-TR XML'den ihtiyaç duyduğu alanları okuması.
 * Sade: gerçek entegratör XSD şema doğrulaması ve e-imza kontrolü de yapar.
 */

// Önekli (cbc:ID) veya öneksiz (ID) etiketi bulur
const tagRe = (name, flags = '') =>
  new RegExp(`<(?:[\\w-]+:)?${name}\\b([^>]*)>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, flags);

const decode = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

const first = (xml, name) => {
  const m = xml && tagRe(name).exec(xml);
  return m ? { attrs: m[1], inner: m[2] } : null;
};
const text = (el) => (el ? decode(el.inner) : null);

// Her açılan etiket doğru sırayla kapanıyor mu?
function isWellFormed(xml) {
  const stack = [];
  const body = xml.replace(/<\?xml[^>]*\?>/, '').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of body.matchAll(/<(\/?)([\w:.-]+)[^>]*?(\/?)>/g)) {
    const [, close, name, self] = m;
    if (self) continue;
    if (close) { if (stack.pop() !== name) return false; }
    else stack.push(name);
  }
  return stack.length === 0;
}

// Taraf bloğundan VKN/TCKN
function partyTaxId(block) {
  if (!block) return null;
  const m = /<(?:[\w-]+:)?ID\b[^>]*schemeID\s*=\s*["'](VKN|TCKN)["'][^>]*>([^<]+)</.exec(block);
  return m ? m[2].trim() : null;
}

function inspectInvoice(xml) {
  if (typeof xml !== 'string' || !xml.trim()) throw new Error('XML boş');
  if (!isWellFormed(xml)) throw new Error('XML iyi biçimli değil');

  const root = first(xml, 'Invoice');
  if (!root) throw new Error('Kök eleman Invoice değil');

  // Kök seviyedeki cbc alanları ilk cac elemanından önce gelir
  const head = root.inner.split(/<(?:cac:|[\w-]+:)?Accounting|<cac:/)[0];
  const payable = first(root.inner, 'PayableAmount');

  const r = {
    documentNo:    text(first(head, 'ID')),
    ettn:          text(first(head, 'UUID')),
    profile:       text(first(head, 'ProfileID')),
    invoiceType:   text(first(head, 'InvoiceTypeCode')),
    issueDate:     text(first(head, 'IssueDate')),
    note:          text(first(head, 'Note')),
    payableAmount: payable ? Number(text(payable)) : null,
    currency:      payable ? (/currencyID\s*=\s*["']([A-Z]{3})/.exec(payable.attrs) || [])[1] : null,
    senderTaxId:   partyTaxId(first(root.inner, 'AccountingSupplierParty')?.inner),
    receiverTaxId: partyTaxId(first(root.inner, 'AccountingCustomerParty')?.inner)
  };

  const missing = Object.entries({
    'Belge numarası (ID)': r.documentNo, 'ETTN (UUID)': r.ettn, 'Senaryo (ProfileID)': r.profile,
    'Tarih (IssueDate)': r.issueDate, 'Satıcı VKN/TCKN': r.senderTaxId,
    'Alıcı VKN/TCKN': r.receiverTaxId, 'Ödenecek tutar': r.payableAmount
  }).filter(([, v]) => v === null || v === undefined || Number.isNaN(v)).map(([k]) => k);
  if (missing.length) throw new Error(`Eksik alan: ${missing.join(', ')}`);

  return r;
}

module.exports = { inspectInvoice, isWellFormed };