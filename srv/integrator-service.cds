using { integrator as db } from '../db/integrator';

// SAHTE entegratör servisi.
// Belgeyi alır, birkaç saniye sonra "teslim eder", TICARIFATURA'da alıcı adına cevap verir.
@path: '/integrator'
@requires: 'authenticated-user'
service IntegratorService {

  @readonly entity Envelopes as projection on db.Envelopes excluding { xml };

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

  // --- Sadece test için ---
  // Alıcının yerine kabul/red cevabı ver
  action respond(ettn : UUID, code : String, reason : String) returns StatusResult;
  // Teslim zamanını geriye al (8 gün kuralını beklemeden denemek için)
  action backdateDelivery(ettn : UUID, days : Integer) returns StatusResult;
}