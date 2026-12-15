/**
 * Uçtan uca (entegrasyon) testleri.
 *
 * Diğer testler tek bir fonksiyonu sınar. Bu dosya ise uygulamanın TAMAMINI
 * (veritabanı, servisler, yetkiler, sahte entegratör) bellekte ayağa kaldırır
 * ve gerçek HTTP istekleriyle çalıştırır.
 *
 * "test" profili (package.json -> cds."[test]"):
 *   - zamanlayıcı kapalı: adımları testte biz tetikleriz
 *   - entegratör gecikmeleri 50 ms: testler hızlı biter
 */
process.env.CDS_ENV = 'test';

const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert');
const cds = require('@sap/cds');

// Sunucu açılınca adresini al
let base;
cds.once('listening', ({ url }) => { base = url; });
cds.test(path.join(__dirname, '..'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

// Küçük HTTP yardımcısı: hata kodunda exception atmaz, durumu döner
async function call(method, url, body, user = 'ayse') {
  const res = await fetch(base + url, {
    method,
    headers: {
      Authorization: 'Basic ' + Buffer.from(`${user}:`).toString('base64'),
      'Content-Type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* düz metin */ }
  return { status: res.status, data, type: res.headers.get('content-type') };
}

const EGE_DOC = 'a0000000-0000-0000-0000-000000000001';   // örnek veri: Ege Yapı, TICARIFATURA
const doc = (id) => `/edoc/Documents(ID=${id},IsActiveEntity=true)`;
const act = (id, name) => `${doc(id)}/DocumentService.${name}`;

// ===================== YETKİ =====================

test('Viewer okuyabilir ama belge oluşturamaz', async () => {
  assert.strictEqual((await call('GET', '/edoc/Documents?$top=1', undefined, 'zeynep')).status, 200);
  assert.strictEqual((await call('POST', '/edoc/Documents', {}, 'zeynep')).status, 403);
});

test('Tanımsız kullanıcı hiçbir servise giremez', async () => {
  const r = await call('GET', '/edoc/Documents', undefined, 'yabanci');
  assert.ok([401, 403].includes(r.status), `beklenmeyen durum: ${r.status}`);
});

// ===================== TASLAK -> KAYIT =====================

test('Taslaktan belge oluşturulur; tip, tutar ve geçmiş sistemce doldurulur', async () => {
  const draft = await call('POST', '/edoc/Documents', {
    partner_ID: 'b0000000-0000-0000-0000-000000000002',   // Akdeniz Gıda (e-Fatura mükellefi)
    issueDate: '2026-12-10',
    status: 'Accepted',                                    // istemci uydurursa yok sayılmalı
    items: [{ description: 'Un', quantity: 10, unitPrice: 500, vatRate: 10 }]
  });
  assert.strictEqual(draft.status, 201);

  const saved = await call('POST', `/edoc/Documents(ID=${draft.data.ID},IsActiveEntity=false)/DocumentService.draftActivate`);
  assert.strictEqual(saved.status, 201);
  assert.strictEqual(saved.data.status, 'New');
  assert.strictEqual(saved.data.documentType, 'EINVOICE');
  assert.strictEqual(Number(saved.data.payableAmount), 5500);

  const h = await call('GET', `${doc(draft.data.ID)}/history`);
  assert.strictEqual(h.data.value.length, 1);
});

test('Kalemsiz belge kaydedilemez', async () => {
  const draft = await call('POST', '/edoc/Documents', {
    partner_ID: 'b0000000-0000-0000-0000-000000000002', issueDate: '2026-12-10'
  });
  const saved = await call('POST', `/edoc/Documents(ID=${draft.data.ID},IsActiveEntity=false)/DocumentService.draftActivate`);
  assert.strictEqual(saved.status, 400);
});

test('Geçersiz VKN ile muhatap kaydedilemez', async () => {
  const draft = await call('POST', '/edoc/BusinessPartners', { name: 'Hatalı Firma', taxNumber: '1234567891' });
  const saved = await call('POST', `/edoc/BusinessPartners(ID=${draft.data.ID},IsActiveEntity=false)/DocumentService.draftActivate`);
  assert.strictEqual(saved.status, 400);
});

// ===================== GİDEN FATURA AKIŞI =====================

test('Belge kesilir: numara, XML ve HTML görünüm üretilir', async () => {
  const r = await call('POST', act(EGE_DOC, 'issue'));
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.status, 'Queued');
  assert.match(r.data.documentNo, /^EDF2026\d{9}$/);

  const xml = await call('GET', `${doc(EGE_DOC)}/xmlContent`);
  assert.match(xml.type, /xml/);
  assert.match(xml.data, /<cbc:ID>EDF2026/);

  const html = await call('GET', `${doc(EGE_DOC)}/htmlContent`);
  assert.match(html.type, /text\/html/);
  assert.match(html.data, /Yalnız doksan sekiz bin sekiz yüz sekiz Türk Lirası/);
});

test('Kesilmiş belge ikinci kez kesilemez ve düzenlenemez', async () => {
  assert.strictEqual((await call('POST', act(EGE_DOC, 'issue'))).status, 409);
  assert.strictEqual((await call('POST', act(EGE_DOC, 'draftEdit'), { PreserveChanges: true })).status, 409);
});

test('Gönder -> teslim -> alıcı kabulü (TICARIFATURA)', async () => {
  const sent = await call('POST', act(EGE_DOC, 'submit'));
  assert.strictEqual(sent.data.status, 'Sent');

  await sleep(300);   // sahte entegratör 50 ms sonra teslim eder, 50 ms sonra kabul eder
  const r = await call('POST', act(EGE_DOC, 'refreshStatus'));
  assert.strictEqual(r.data.status, 'Accepted');

  // Durum geçmişinde her adım kayıtlı olmalı
  const h = await call('GET', `${doc(EGE_DOC)}/history`);
  const states = h.data.value.map((x) => x.toStatus);
  for (const st of ['New', 'Queued', 'Sent', 'Delivered', 'Accepted']) assert.ok(states.includes(st), `${st} eksik`);
});

// ===================== GELEN FATURA =====================

test('Gelen fatura çekilir, tutar uyarısı düşer, gerekçeyle reddedilir', async () => {
  await call('POST', '/integrator/simulateIncoming', { profile: 'TICARIFATURA', newSupplier: true, wrongTotal: true });
  const f = await call('POST', '/edoc/fetchIncoming', {});
  assert.strictEqual(f.data.value, 1);

  const list = await call('GET', "/edoc/Documents?$filter=direction eq 'Incoming' and IsActiveEntity eq true");
  const inc = list.data.value[0];
  assert.strictEqual(inc.status, 'Delivered');
  assert.match(inc.verificationNote, /UYARI/);

  assert.strictEqual((await call('POST', act(inc.ID, 'rejectIncoming'), {})).status, 409);   // gerekçe yok
  const rej = await call('POST', act(inc.ID, 'rejectIncoming'), { reason: 'Tutar hatalı' });
  assert.strictEqual(rej.data.status, 'Rejected');

  const inbox = await call('GET', '/integrator/Inbox');
  assert.strictEqual(inbox.data.value[0].responseCode, 'Rejected');   // uygulama yanıtı gitti
});

// ===================== e-MUTABAKAT =====================

test('Mutabakat oluşturulur, gönderilir, muhatap onaylar', async () => {
  const c = await call('POST', '/recon/createReconciliations', { asOfDate: today() });
  assert.ok(c.data.value >= 1);

  const list = await call('GET', '/recon/Reconciliations?$expand=partner');
  const ege = list.data.value.find((r) => r.partner.name.startsWith('Ege'));
  assert.strictEqual(Number(ege.balance), 98808);
  assert.strictEqual(ege.side, 'Receivable');

  const R = (name) => `/recon/Reconciliations(${ege.ID})/ReconciliationService.${name}`;
  assert.strictEqual((await call('POST', R('sendLetter'))).data.status, 'Sent');
  await sleep(300);
  assert.strictEqual((await call('POST', R('checkResponse'))).data.status, 'Agreed');
});

// ===================== PANEL =====================

test('Panel özeti döner', async () => {
  const r = await call('GET', '/dashboard/summary()', undefined, 'zeynep');
  assert.strictEqual(r.status, 200);
  const s = JSON.parse(r.data.value);
  assert.ok(s.kpi.outgoing.count >= 1);
  assert.strictEqual(s.texts.document.Accepted.name, 'Kabul Edildi');
});