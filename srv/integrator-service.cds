using { integrator as db } from '../db/integrator';

// SAHTE entegratör servisi.
// Gerçekte GİB'e bağlı özel entegratör firmanın web servisidir; biz onu taklit ediyoruz.
// Belgeyi alır, birkaç saniye sonra "teslim eder", TICARIFATURA'da alıcı adına cevap verir.
@path: '/integrator'
@requires: 'authenticated-user'
service IntegratorService {

  @readonly entity Envelopes as projection on db.Envelopes excluding { xml };
  @readonly entity Inbox     as projection on db.Inbox     excluding { xml };
  @readonly entity ReconLetters as projection on db.ReconLetters;

  type SendResult {
    envelopeId : UUID;
    status     : String;
  }

  type StatusResult {
    status         : String;
    errorMessage   : String;
    deliveredAt    : Timestamp;
    responseCode   : String;
    responseReason : String;
    respondedAt    : Timestamp;
  }

  // Belge gönder: XML'i doğrular, kabul ederse zarf numarası döner
  action   sendDocument(xml : LargeString) returns SendResult;

  // Belgenin entegratördeki durumunu sorgula
  function getStatus(ettn : UUID) returns StatusResult;

  type IncomingDocument {
    ettn       : UUID;
    receivedAt : Timestamp;
    xml        : LargeString;
  }

  // Bize gelen, henüz çekilmemiş faturaları ver (ve "çekildi" olarak işaretle)
  action fetchIncoming() returns many IncomingDocument;

  // Gelen faturaya uygulama yanıtı (KABUL/RED) gönder
  action sendApplicationResponse(xml : LargeString) returns StatusResult;

  // ----- e-Mutabakat -----
  type ReconSendResult {
    referenceId : UUID;
  }

  type ReconStatusResult {
    responseCode  : String;          // Agreed / Disagreed / boş (cevap yok)
    partnerAmount : Decimal(15, 2);
    partnerSide   : String;          // Debtor / Creditor (muhatabın gözünden)
    note          : String;
    respondedAt   : Timestamp;
  }

  // Mutabakat mektubunu muhataba ilet
  action sendReconciliation(senderTaxId : String, receiverTaxId : String, asOfDate : Date,
                            balance : Decimal(15, 2), letterText : String) returns ReconSendResult;

  // Mektubun cevabını sorgula
  function getReconciliationStatus(referenceId : UUID) returns ReconStatusResult;

  // --- Sadece test için ---
  // Bir tedarikçi bize fatura kesmiş gibi yap
  //   newSupplier = true: sistemimizde kayıtlı olmayan bir tedarikçi
  //   wrongTotal  = true: faturadaki toplam kalemlerle tutmasın (doğrulamayı denemek için)
  action simulateIncoming(profile : String, newSupplier : Boolean, wrongTotal : Boolean) returns IncomingDocument;
  // Alıcının yerine kabul/red cevabı ver
  action respond(ettn : UUID, code : String, reason : String) returns StatusResult;
  // Teslim zamanını geriye al (8 gün kuralını beklemeden denemek için)
  action backdateDelivery(ettn : UUID, days : Integer) returns StatusResult;
  // Muhatap adına mutabakat cevabı ver
  //   code: Agreed / Disagreed; itirazda amount, side (Debtor/Creditor) ve note zorunlu
  action respondReconciliation(referenceId : UUID, code : String, amount : Decimal(15, 2),
                               side : String, note : String) returns ReconStatusResult;
}