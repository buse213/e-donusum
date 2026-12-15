using from '../db/schema';
using from '../db/reconciliation';
using from '../db/codes';

// Panel servisi: tek bir fonksiyon, sadece okuma.
// Sonuç iç içe listeler içerdiği için JSON metni olarak döner.
service DashboardService @(path: '/dashboard', requires: ['Viewer', 'Accountant', 'Admin']) {
  function summary() returns LargeString;
}