/**
 * Gelen UBL-TR XML'i okuma.
 *  - inspectInvoice: entegratörün ihtiyaç duyduğu temel alanlar + doğrulama
 *  - parseInvoice  : faturanın tamamı (taraflar, kalemler, KDV, toplamlar)
 * Bağımlılıksız ve sade: gerçek sistemler XSD şema doğrulaması ve e-imza kontrolü de yapar.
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
const all = (xml, name) => xml ? [...xml.matchAll(tagRe(name, 'g'))].map((m) => ({ attrs: m[1], inner: m[2] })) : [];
const attr = (el, name) => el && (new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`).exec(el.attrs) || [])[1];
const num = (el) => (el ? Number(text(el)) : null);

// İç içe yol: path(xml, 'PartyName', 'Name')
const path = (xml, ...names) => {
  let cur = { inner: xml };
  for (const n of names) { cur = first(cur.inner, n); if (!cur) return null; }
  return cur;
};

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

// Taraf (satıcı/alıcı) bilgileri
function parseParty(block) {
  if (!block) return null;
  const person = [text(path(block, 'Person', 'FirstName')), text(path(block, 'Person', 'FamilyName'))]
    .filter(Boolean).join(' ');
  return {
    taxNumber: partyTaxId(block),
    name: text(path(block, 'PartyName', 'Name')) || person || null,
    taxOffice: text(path(block, 'PartyTaxScheme', 'TaxScheme', 'Name')),
    street: text(path(block, 'PostalAddress', 'StreetName')),
    district: text(path(block, 'PostalAddress', 'CitySubdivisionName')),
    city: text(path(block, 'PostalAddress', 'CityName')),
    email: text(path(block, 'Contact', 'ElectronicMail'))
  };
}

/**
 * Faturayı tüm ayrıntısıyla okur: başlık, taraflar, kalemler, KDV dağılımı, toplamlar.
 * Gelen faturaları sisteme kaydetmek için kullanılır.
 */
function parseInvoice(xml) {
  const head = inspectInvoice(xml);   // önce temel doğrulama
  const root = first(xml, 'Invoice').inner;
  const [beforeLines] = root.split(/<(?:[\w-]+:)?InvoiceLine\b/);

  const items = all(root, 'InvoiceLine').map((l) => {
    const line = l.inner;
    const qty = first(line, 'InvoicedQuantity');
    const allowance = first(line, 'AllowanceCharge');
    return {
      lineNo: Number(text(first(line, 'ID'))),
      description: text(path(line, 'Item', 'Name')),
      quantity: num(qty),
      unit_code: attr(qty, 'unitCode') || 'C62',
      unitPrice: num(path(line, 'Price', 'PriceAmount')),
      discountRate: allowance ? Math.round(num(first(allowance.inner, 'MultiplierFactorNumeric')) * 10000) / 100 : 0,
      discountAmount: allowance ? num(first(allowance.inner, 'Amount')) : 0,
      lineExtensionAmount: num(first(line, 'LineExtensionAmount')),
      vatRate: num(path(line, 'TaxTotal', 'TaxSubtotal', 'Percent')),
      vatAmount: num(path(line, 'TaxTotal', 'TaxAmount'))
    };
  });

  // Belge seviyesindeki TaxTotal: alıcı bloğundan sonra, toplamlardan önce gelir
  const docTax = first(beforeLines.split(/<(?:[\w-]+:)?LegalMonetaryTotal\b/)[0]
    .split(/<(?:[\w-]+:)?AccountingCustomerParty\b[\s\S]*?<\/(?:[\w-]+:)?AccountingCustomerParty>/).pop(), 'TaxTotal');
  const taxBreakdown = all(docTax?.inner, 'TaxSubtotal').map((t) => ({
    vatRate: num(first(t.inner, 'Percent')),
    taxableAmount: num(first(t.inner, 'TaxableAmount')),
    taxAmount: num(first(t.inner, 'TaxAmount'))
  }));

  const total = (name) => num(path(root, 'LegalMonetaryTotal', name));
  return {
    ...head,
    exchangeRate: num(path(root, 'PricingExchangeRate', 'CalculationRate')) || 1,
    supplier: parseParty(first(root, 'AccountingSupplierParty')?.inner),
    customer: parseParty(first(root, 'AccountingCustomerParty')?.inner),
    items,
    taxBreakdown,
    totals: {
      lineExtensionAmount: total('LineExtensionAmount'),
      taxExclusiveAmount: total('TaxExclusiveAmount'),
      taxInclusiveAmount: total('TaxInclusiveAmount'),
      allowanceTotal: total('AllowanceTotalAmount') ?? 0,
      taxTotal: num(docTax && first(docTax.inner, 'TaxAmount')),
      payableAmount: total('PayableAmount')
    }
  };
}

module.exports = { inspectInvoice, parseInvoice, isWellFormed };