/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário - 2º Oficial SJC
 * Configuração e Conexão com o Supabase (SDK CDN)
 */

(function (window) {
  'use strict';

  // ===========================================================================
  // CONFIGURAÇÃO DO PROJETO SUPABASE
  // Cole aqui a URL e a Anon Key do seu projeto Supabase
  // (Obtenha em: https://supabase.com/dashboard/project/SEU_PROJETO/settings/api)
  // ===========================================================================
  const DEFAULT_SUPABASE_URL = 'https://SEU_PROJETO.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'SUA_CHAVE_ANON_PUBLICA_AQUI';

  // Permite ler do localStorage ou de variáveis globais caso injetadas
  const SUPABASE_URL = window.ENV_SUPABASE_URL || localStorage.getItem('contadiaria_supabase_url') || DEFAULT_SUPABASE_URL;
  const SUPABASE_ANON_KEY = window.ENV_SUPABASE_ANON_KEY || localStorage.getItem('contadiaria_supabase_anon_key') || DEFAULT_SUPABASE_ANON_KEY;

  const isConfigured = Boolean(
    SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    !SUPABASE_URL.includes('SEU_PROJETO') &&
    !SUPABASE_ANON_KEY.includes('SUA_CHAVE_ANON')
  );

  let client = null;

  try {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: window.localStorage
        }
      });
    } else {
      console.warn('[SupabaseClient] Biblioteca Supabase JS não carregada no window.supabase.');
    }
  } catch (err) {
    console.error('[SupabaseClient] Erro ao instanciar Supabase Client:', err);
  }

  // Exportação Global
  window.supabaseClient = client;
  window.SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    isConfigured: () => isConfigured,
    saveCustomKeys: (url, key) => {
      if (url) localStorage.setItem('contadiaria_supabase_url', url.trim());
      if (key) localStorage.setItem('contadiaria_supabase_anon_key', key.trim());
      window.location.reload();
    },
    clearCustomKeys: () => {
      localStorage.removeItem('contadiaria_supabase_url');
      localStorage.removeItem('contadiaria_supabase_anon_key');
      window.location.reload();
    }
  };
})(window);
