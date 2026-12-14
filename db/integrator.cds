namespace integrator;

using { cuid } from '@sap/cds/common';

// SAHTE entegratörün kendi tablosu.
// Gerçekte bu veri, GİB'e bağlı entegratör firmanın kendi sistemindedir.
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

// Bize (alıcıya) gelen faturalar: entegratörün "gelen kutusu"
@assert.unique: { ettn: [ettn] }
entity Inbox : cuid {
  ettn           : UUID;
  documentNo     : String(16);
  profile        : String(20);
  senderTaxId    : String(11);
  receiverTaxId  : String(11);
  payableAmount  : Decimal(15, 2);
  receivedAt     : Timestamp;
  fetched        : Boolean default false;   // alıcı sistem bu faturayı çekti mi?
  responseCode   : String(10) enum { Accepted; Rejected; };   // bizim uygulama yanıtımız
  responseReason : String(500);
  respondedAt    : Timestamp;
  xml            : LargeString;
}

// Mutabakat mektupları: gönderen firma -> muhatap
entity ReconLetters : cuid {
  senderTaxId   : String(11);
  receiverTaxId : String(11);
  asOfDate      : Date;
  balance       : Decimal(15, 2);   // gönderenin gözünden (pozitif: muhatap borçlu)
  letterText    : String(1000);
  receivedAt    : Timestamp;
  responseCode  : String(10) enum { Agreed; Disagreed; };   // muhatabın cevabı
  partnerAmount : Decimal(15, 2);   // muhatabın kendi kayıtlarındaki tutar
  partnerSide   : String(10) enum { Debtor; Creditor; };    // muhatap: borçluyuz / alacaklıyız
  note          : String(500);      // itiraz açıklaması
  respondedAt   : Timestamp;
}