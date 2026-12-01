/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário - 2º Oficial SJC
 * Alias de compatibilidade para js/supabaseConfig.js
 */

(function (window) {
  'use strict';

  // Se supabaseConfig.js já inicializou o cliente, reutiliza diretamente
  if (window.supabaseClient && window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.isConfigured()) {
    return;
  }

  const DEFAULT_SUPABASE_URL = 'https://yygnwxyqaxgrmfazofik.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_t-1eGdAK7VaXfbjiibPTbg_qy7GHPaq';

  const SUPABASE_URL =
    window.ENV_SUPABASE_URL ||
    localStorage.getItem('contadiaria_supabase_url') ||
    DEFAULT_SUPABASE_URL;

  const SUPABASE_ANON_KEY =
    window.ENV_SUPABASE_ANON_KEY ||
    localStorage.getItem('contadiaria_supabase_anon_key') ||
    DEFAULT_SUPABASE_ANON_KEY;

  const isConfigured = Boolean(
    SUPABASE_URL &&
    SUPABASE_ANON_KEY &&
    SUPABASE_URL.startsWith('https://') &&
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
    }
  } catch (err) {
    console.error('[SupabaseClient] Erro ao instanciar cliente Supabase:', err);
  }

  window.supabaseClient = client;
  window.SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    client: client,
    isConfigured: () => Boolean(isConfigured && client),
    getClient: () => client,
    createEphemeralClient: () => {
      if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
      return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        }
      });
    },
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
