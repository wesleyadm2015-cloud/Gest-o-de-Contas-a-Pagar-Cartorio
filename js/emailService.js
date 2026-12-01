// Módulo de envio de e-mails desativado e removido conforme solicitação.
(function (window) {
  'use strict';
  // Stub vazio para compatibilidade se houver chamada legada
  window.emailService = {
    getConfig: () => ({}),
    saveConfig: () => false,
    getHistory: () => [],
    sendDirectReport: async () => { throw new Error('Módulo de envio de e-mails desativado.'); },
    formatReportHtml: () => ''
  };
})(window);
