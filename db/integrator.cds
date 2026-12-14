namespace integrator;

using { cuid } from '@sap/cds/common';

// SAHTE entegratörün kendi tablosu.
// Gerçekte bu veri, entegratör firmanın kendi sistemindedir.
// Her gönderilen belge bir "zarf" (envelope) içinde taşınır.
@assert.unique: { ettn: [ettn] }   // aynı belge iki kez gönderilemez
entity Envelopes : cuid {
  ettn           : UUID;
  documentNo     : String(16);
  profile        : String(20);
  senderTaxId    : String(11);
  receiverTaxId  : String(11);
  payableAmount  : Decimal(15, 2);
  status         : String(12) enum { Received; Delivered; Error; };
  errorMessage   : String(500);
  responseCode   : String(10) enum { Accepted; Rejected; };   // alıcının cevabı (TICARIFATURA)
  responseReason : String(500);
  receivedAt     : Timestamp;
  deliveredAt    : Timestamp;
  respondedAt    : Timestamp;
  xml            : LargeString;
}