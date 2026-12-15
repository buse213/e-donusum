# e-Dönüşüm Merkezi

SAP CAP (Node.js) ile geliştirilmiş bir **e-Fatura, e-Arşiv ve e-Mutabakat** uygulaması.
Türkiye'deki e-dönüşüm süreçlerini uçtan uca modeller: fatura kesme, UBL-TR XML üretme,
entegratöre gönderme, alıcı cevabını takip etme, gelen faturaları kabul/red etme ve
muhataplarla cari hesap mutabakatı.

> Gerçek GİB'e veya bir özel entegratöre bağlanmaz. Entegratör, uygulamanın içinde
> **sahte bir servis** olarak çalışır; böylece tüm akış yerelde denenebilir.

## Özellikler

**Giden faturalar**
- Taslaktan fatura oluşturma; kalem, iskonto ve KDV hesapları kuruş hassasiyetinde
- Alıcıya göre otomatik tip: e-Fatura mükellefiyse **e-Fatura**, değilse **e-Arşiv**
- GİB formatında belge numarası (`EDF2026000000001`), çakışmaya karşı kilitli seri
- UBL-TR 1.2 XML üretimi ve okunabilir **HTML fatura görünümü** (tutar yazıyla)
- Durum makinesi: `Yeni → Kuyrukta → Gönderildi → Teslim Edildi → Kabul / Red`
- TICARIFATURA'da 8 günlük kabul/red süresi; süre dolunca otomatik kabul
- Geçici hatalarda katlanarak artan beklemeyle (exponential backoff) otomatik yeniden deneme
- İptal kuralları: gönderilmiş e-Fatura iptal edilemez, e-Arşiv edilebilir

**Gelen faturalar**
- Entegratörden otomatik çekme, bilinmeyen tedarikçi için muhatap kaydı açma
- "Güven ama doğrula": kalemlerden toplam yeniden hesaplanır, fark varsa uyarı
- Kabul / gerekçeli red; **uygulama yanıtı** (ApplicationResponse) entegratöre gider

**e-Mutabakat**
- Seçilen tarih itibarıyla, faturası olan her muhatap için bakiye hesabı
- Mutabakat mektubu gönderme, muhatabın "mutabıkız" veya "itiraz" cevabını işleme
- İtirazda farkın hesaplanması; 30 gün cevap gelmezse "cevapsız"

**Arayüz**
- Fiori Elements listeleri ve detay sayfaları; Türkçe durum adları ve renkleri
- Duruma göre açılıp kapanan butonlar
- Panel: aylık toplamlar, durum dağılımları, bekleyen işler

**Güvenlik**
- Roller: `Viewer` (okur), `Accountant` (işlem yapar), `Admin` (siler, seri yönetir)
- Sistem alanları (durum, numara, tutarlar) istemciden gelse bile sunucuda yeniden yazılır
- Dışarıdan gelen metinler (tedarikçi adı, kalem adı) HTML'e basılmadan önce kaçırılır (XSS)

## Mimari

```mermaid
flowchart LR
  subgraph UI[Arayüz]
    FE[Fiori Elements<br/>Belgeler, Mutabakatlar]
    P[Panel<br/>app/panel]
  end

  subgraph CAP[SAP CAP sunucusu]
    DS[DocumentService<br/>/edoc]
    RS[ReconciliationService<br/>/recon]
    DB2[DashboardService<br/>/dashboard]
    J[Zamanlayıcı<br/>jobs.js]
    LIB[(srv/lib<br/>saf iş kuralları)]
    IS[IntegratorService<br/>sahte entegratör]
  end

  DB[(SQLite)]

  FE --> DS & RS
  P --> DB2
  J -->|submit, refreshStatus,<br/>retry, fetchIncoming| DS
  J -->|checkResponse| RS
  DS -->|sendDocument, getStatus,<br/>sendApplicationResponse| IS
  RS -->|sendReconciliation| IS
  DS & RS & DB2 --> LIB
  DS & RS & DB2 & IS --> DB
```

Tasarım kararları:

- **İş kuralları `srv/lib` içinde, saf fonksiyonlar olarak** durur (vergi numarası, tutar hesabı,
  numara serisi, durum makinesi, UBL üretme/okuma, mutabakat). Veritabanı bilmezler; bu yüzden
  hızlıca test edilirler.
- **Zamanlayıcı, kullanıcının bastığı butonlarla aynı action'ları çağırır.** Kural tek yerdedir;
  zamanlayıcı sadece "ne zaman" sorusunu cevaplar.
- **Her durum değişikliği tek bir noktadan geçer** (`changeStatus`): kayıt kilitlenir, durum makinesine
  sorulur, geçmişe yazılır. Uygulama yanıtı gibi dış çağrılar başarısız olursa durum değişikliği de geri alınır.

### Fatura durumları

```mermaid
stateDiagram-v2
  [*] --> New
  New --> Queued: issue
  Queued --> Sent: send
  Sent --> Delivered: deliver
  Delivered --> Accepted: accept / autoAccept (8 gün)
  Delivered --> Rejected: reject
  Queued --> Failed: fail
  Sent --> Failed: fail
  Failed --> Queued: retry
  New --> Cancelled: cancel
  Queued --> Cancelled: cancel
  Failed --> Cancelled: cancel
```

## Kurulum

Gerekenler: Node.js 20 veya üzeri.

```bash
git clone https://github.com/buse213/e-donusum.git
cd e-donusum
npm install
npm run watch
```

Tarayıcıda `http://localhost:4004` adresini aç. Veritabanı bellekte çalışır; her yeniden başlatmada
örnek verilerle sıfırlanır.

| Kullanıcı | Şifre | Rol |
|-----------|-------|-----|
| `ayse`    | (boş) | Accountant |
| `mehmet`  | (boş) | Accountant, Admin |
| `zeynep`  | (boş) | Viewer |

| Ekran | Adres |
|-------|-------|
| Belgeler | `/$fiori-preview/DocumentService/Documents` |
| Mutabakatlar | `/$fiori-preview/ReconciliationService/Reconciliations` |
| Panel | `/panel/index.html` |

### Denemek için

1. **Belgeler** ekranında bir faturayı seçip **Belgeyi Kes**'e bas. Zamanlayıcı birkaç saniye içinde
   gönderir; TICARIFATURA ise alıcı yaklaşık 15 saniye sonra kabul eder.
2. Bir tedarikçinin bize fatura kesmesini taklit etmek için tarayıcı konsolunda:
   ```js
   fetch('/integrator/simulateIncoming', { method: 'POST', headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({ profile: 'TICARIFATURA', newSupplier: true, wrongTotal: true }) })
   ```
3. **Mutabakatlar** ekranında **Mutabakat Oluştur** ile bugünün tarihini gir, bir mutabakatı **Gönder**.
   Akdeniz Gıda (VKN 4561237896) her zaman itiraz eder, diğer muhataplar onaylar.

Sahte entegratörün davranışı `package.json` → `cds.integrator` altından ayarlanır
(gecikmeler, hata alacak alıcılar, otomatik cevap).

## Testler

```bash
npm test
```

92 test: iş kuralları için birim testleri ve uygulamayı bellekte ayağa kaldırıp gerçek HTTP
istekleriyle çalışan **uçtan uca testler** (`test/integration.test.js`). Uçtan uca testler `test`
profiliyle çalışır: zamanlayıcı kapalı, entegratör gecikmeleri 50 ms.

## Klasör yapısı

```
db/
  schema.cds            belgeler, kalemler, muhataplar, ürünler, numara serileri
  reconciliation.cds    mutabakatlar
  codes.cds             durum kodlarının Türkçe adları ve renkleri
  integrator.cds        sahte entegratörün tabloları
  data/                 örnek veriler (CSV)
srv/
  document-service.*    belgeler: oluşturma, kesme, gönderme, gelen faturalar
  reconciliation-service.*  e-Mutabakat
  dashboard-service.*   panel özeti
  integrator-service.*  sahte entegratör
  jobs.js               zamanlayıcı
  annotations.cds, recon-annotations.cds   Fiori arayüz tanımları
  lib/                  saf iş kuralları
app/panel/              panel sayfası
test/                   birim ve uçtan uca testler
```

## Yol haritası

- [ ] SAP BTP Cloud Foundry'ye yayın (SAP HANA Cloud, XSUAA ile gerçek kimlik doğrulama)
- [ ] e-İrsaliye XML üretimi (DespatchAdvice)
- [ ] Mutabakata ödeme/tahsilat kayıtlarının eklenmesi
- [ ] Gerçek bir özel entegratör API'sine bağlantı

## Teknolojiler

SAP Cloud Application Programming Model (CAP) · Node.js · CDS · OData V4 · SAP Fiori Elements ·
SQLite · UBL-TR 1.2 · node:test