/**
 * UBL-TR e-Fatura / e-Arşiv XML üretici.
 * Sadeleştirilmiş: e-imza ve bazı isteğe bağlı alanlar yok.
 * Eleman SIRASI UBL 2.1 şemasına uygun (şema sırayı denetler).
 */

const NS = {
  inv: 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2'
};

// ----- yardımcılar -----

// XML'i bozan karakterleri kaçır: & < > " '
const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

const money = (n) => Number(n ?? 0).toFixed(2);
const qty = (n) => String(Number(n ?? 0));

// <cbc:Ad>değer</cbc:Ad>  (değer boşsa hiç yazmaz)
const cbc = (name, value, attrs = {}) => {
  if (value === undefined || value === null || value === '') return '';
  const a = Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return `<cbc:${name}${a}>${esc(value)}</cbc:${name}>`;
};
const amount = (name, value, currency) => cbc(name, money(value), { currencyID: currency });

// <cac:Ad>...alt elemanlar...</cac:Ad>  (içi boşsa hiç yazmaz)
const cac = (name, ...children) => {
  const inner = children.flat().filter(Boolean).join('');
  return inner ? `<cac:${name}>${inner}</cac:${name}>` : '';
};

// ----- taraflar (satıcı / alıcı) -----

function party(p) {
  if (!p?.taxNumber) throw new Error('Tarafın vergi numarası yok');
  const scheme = p.taxNumber.length === 11 ? 'TCKN' : 'VKN';

  // TCKN'li (şahıs) tarafta ad-soyad zorunlu
  let person = '';
  if (scheme === 'TCKN') {
    const words = String(p.name).replace(/\(.*?\)/g, '').trim().split(/\s+/);
    const family = words.length > 1 ? words.pop() : words[0];
    person = cac('Person', cbc('FirstName', words.join(' ') || family), cbc('FamilyName', family));
  }

  return cac('Party',
    cac('PartyIdentification', cbc('ID', p.taxNumber, { schemeID: scheme })),
    cac('PartyName', cbc('Name', p.name)),
    cac('PostalAddress',
      cbc('StreetName', p.street),
      cbc('CitySubdivisionName', p.district || '-'),
      cbc('CityName', p.city || '-'),
      cac('Country', cbc('Name', p.country || 'Türkiye'))
    ),
    cac('PartyTaxScheme', cac('TaxScheme', cbc('Name', p.taxOffice))),
    cac('Contact', cbc('Telephone', p.phone), cbc('ElectronicMail', p.email)),
    person
  );
}

// ----- vergi -----

function taxSubtotal(taxable, tax, rate, currency) {
  return cac('TaxSubtotal',
    amount('TaxableAmount', taxable, currency),
    amount('TaxAmount', tax, currency),
    cbc('Percent', qty(rate)),
    cac('TaxCategory', cac('TaxScheme', cbc('Name', 'KDV'), cbc('TaxTypeCode', '0015')))
  );
}

// ----- kalem -----

function invoiceLine(it, currency) {
  const gross = Number(it.lineExtensionAmount) + Number(it.discountAmount || 0);
  const discount = Number(it.discountAmount || 0) > 0
    ? cac('AllowanceCharge',
        cbc('ChargeIndicator', 'false'),   // false = iskonto, true = ek ücret
        cbc('MultiplierFactorNumeric', (Number(it.discountRate) / 100).toFixed(4)),
        amount('Amount', it.discountAmount, currency),
        amount('BaseAmount', gross, currency))
    : '';

  return cac('InvoiceLine',
    cbc('ID', it.lineNo),
    cbc('InvoicedQuantity', qty(it.quantity), { unitCode: it.unit_code || 'C62' }),
    amount('LineExtensionAmount', it.lineExtensionAmount, currency),
    discount,
    cac('TaxTotal',
      amount('TaxAmount', it.vatAmount, currency),
      taxSubtotal(it.lineExtensionAmount, it.vatAmount, it.vatRate, currency)),
    cac('Item', cbc('Name', it.description)),
    cac('Price', amount('PriceAmount', it.unitPrice, currency))
  );
}

// ----- belge -----

/**
 * @param doc       Belge + items + taxBreakdown
 * @param supplier  Faturayı kesen firma (biz)
 * @param customer  Alıcı (muhatap)
 * @param opts      { issueTime: 'SS:DD:ss' }
 */
function buildInvoiceXml(doc, supplier, customer, opts = {}) {
  if (doc.documentType === 'EDESPATCH') throw new Error('İrsaliye için ayrı üretici kullanılmalı');
  if (!doc.documentNo) throw new Error('Belge numarası yok');
  if (!doc.ettn) throw new Error('ETTN yok');
  if (!doc.items?.length) throw new Error('Belgede kalem yok');

  const cur = doc.currency || 'TRY';
  const items = [...doc.items].sort((a, b) => a.lineNo - b.lineNo);

  const body = [
    cbc('UBLVersionID', '2.1'),
    cbc('CustomizationID', 'TR1.2'),
    cbc('ProfileID', doc.profile),
    cbc('ID', doc.documentNo),
    cbc('CopyIndicator', 'false'),
    cbc('UUID', doc.ettn),
    cbc('IssueDate', doc.issueDate),
    cbc('IssueTime', opts.issueTime || '00:00:00'),
    cbc('InvoiceTypeCode', doc.invoiceType || 'SATIS'),
    cbc('Note', doc.note),
    cbc('DocumentCurrencyCode', cur),
    cbc('LineCountNumeric', items.length),
    cur !== 'TRY'
      ? cac('PricingExchangeRate',
          cbc('SourceCurrencyCode', cur), cbc('TargetCurrencyCode', 'TRY'),
          cbc('CalculationRate', Number(doc.exchangeRate).toFixed(6)))
      : '',
    cac('AccountingSupplierParty', party(supplier)),
    cac('AccountingCustomerParty', party(customer)),
    cac('TaxTotal',
      amount('TaxAmount', doc.taxTotal, cur),
      (doc.taxBreakdown || []).map((t) => taxSubtotal(t.taxableAmount, t.taxAmount, t.vatRate, cur))),
    cac('LegalMonetaryTotal',
      amount('LineExtensionAmount', doc.lineExtensionAmount, cur),
      amount('TaxExclusiveAmount', doc.taxExclusiveAmount, cur),
      amount('TaxInclusiveAmount', doc.taxInclusiveAmount, cur),
      amount('AllowanceTotalAmount', doc.allowanceTotal, cur),
      amount('PayableAmount', doc.payableAmount, cur)),
    items.map((it) => invoiceLine(it, cur))
  ].flat().filter(Boolean).join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="${NS.inv}" xmlns:cac="${NS.cac}" xmlns:cbc="${NS.cbc}">
  ${body}
</Invoice>
`;
}

module.exports = { buildInvoiceXml, esc };