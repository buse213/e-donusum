/**
 * Uygulama Yanıtı (UBL ApplicationResponse).
 *
 * TICARIFATURA'da alıcı, faturayı kabul ya da reddettiğini satıcıya
 * ayrı bir UBL belgesiyle bildirir. Bu belge de entegratör üzerinden gider.
 *
 *   ResponseCode: KABUL veya RED
 *   ReferenceID : cevap verilen faturanın ETTN'si
 */
const { esc } = require('./ubl-builder');
const { isWellFormed } = require('./ubl-inspect');

const NS = {
  ar: 'urn:oasis:names:specification:ubl:schema:xsd:ApplicationResponse-2',
  cac: 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2',
  cbc: 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2'
};

const CODES = { Accepted: 'KABUL', Rejected: 'RED' };

const party = (p) => {
  const scheme = String(p.taxNumber).length === 11 ? 'TCKN' : 'VKN';
  return `<cac:Party><cac:PartyIdentification><cbc:ID schemeID="${scheme}">${esc(p.taxNumber)}</cbc:ID></cac:PartyIdentification>` +
         `<cac:PartyName><cbc:Name>${esc(p.name)}</cbc:Name></cac:PartyName></cac:Party>`;
};

/**
 * @param r { id, uuid, issueDate, issueTime, code: 'Accepted'|'Rejected', reason,
 *            invoice: { ettn, documentNo, issueDate }, sender, receiver }
 */
function buildApplicationResponse(r) {
  const code = CODES[r.code];
  if (!code) throw new Error(`Geçersiz cevap kodu: ${r.code}`);
  if (r.code === 'Rejected' && !r.reason?.trim()) throw new Error('Red gerekçesi zorunlu');
  if (!r.invoice?.ettn) throw new Error('Cevap verilen faturanın ETTN\'si yok');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ApplicationResponse xmlns="${NS.ar}" xmlns:cac="${NS.cac}" xmlns:cbc="${NS.cbc}">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>${esc(r.id)}</cbc:ID>
  <cbc:UUID>${esc(r.uuid)}</cbc:UUID>
  <cbc:IssueDate>${esc(r.issueDate)}</cbc:IssueDate>
  <cbc:IssueTime>${esc(r.issueTime || '00:00:00')}</cbc:IssueTime>
  <cac:SenderParty>${party(r.sender).replace(/^<cac:Party>|<\/cac:Party>$/g, '')}</cac:SenderParty>
  <cac:ReceiverParty>${party(r.receiver).replace(/^<cac:Party>|<\/cac:Party>$/g, '')}</cac:ReceiverParty>
  <cac:DocumentResponse>
    <cac:Response>
      <cbc:ReferenceID>${esc(r.invoice.ettn)}</cbc:ReferenceID>
      <cbc:ResponseCode>${code}</cbc:ResponseCode>${r.reason ? `
      <cbc:Description>${esc(r.reason)}</cbc:Description>` : ''}
    </cac:Response>
    <cac:DocumentReference>
      <cbc:ID>${esc(r.invoice.documentNo)}</cbc:ID>
      <cbc:IssueDate>${esc(r.invoice.issueDate)}</cbc:IssueDate>
      <cbc:DocumentTypeCode>FATURA</cbc:DocumentTypeCode>
    </cac:DocumentReference>
  </cac:DocumentResponse>
</ApplicationResponse>
`;
}

// Entegratör tarafı: yanıttan gereken alanları okur
function parseApplicationResponse(xml) {
  if (typeof xml !== 'string' || !isWellFormed(xml)) throw new Error('Yanıt XML\'i iyi biçimli değil');
  if (!/<(?:[\w-]+:)?ApplicationResponse\b/.test(xml)) throw new Error('Kök eleman ApplicationResponse değil');
  const get = (name) => {
    const m = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([^<]*)</(?:[\\w-]+:)?${name}>`).exec(xml);
    return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim() : null;
  };
  const code = get('ResponseCode');
  const map = { KABUL: 'Accepted', RED: 'Rejected' };
  if (!map[code]) throw new Error(`Geçersiz yanıt kodu: ${code}`);
  const ettn = get('ReferenceID');
  if (!ettn) throw new Error('ReferenceID (fatura ETTN) yok');
  return { ettn, code: map[code], reason: get('Description') };
}

module.exports = { buildApplicationResponse, parseApplicationResponse };