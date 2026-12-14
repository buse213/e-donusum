// CAP, proje kökünde server.js varsa onu kullanır.
// Burada sunucu ayağa kalktıktan sonra arka plan işlerini başlatıyoruz.
const cds = require('@sap/cds');
const { startJobs } = require('./srv/jobs');

cds.on('served', () => startJobs());

module.exports = cds.server;