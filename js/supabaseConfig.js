/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário - 2º Oficial SJC
 * Configuração e Instanciação do Cliente Supabase (SDK v2 via CDN)
 */

(function (window) {
  'use strict';

  // ===========================================================================
  // CREDENCIAIS DO PROJETO SUPABASE
  // ===========================================================================
  const DEFAULT_SUPABASE_URL = 'https://yygnwxyqaxgrmfazofik.supabase.co';
  const DEFAULT_SUPABASE_ANON_KEY = 'sb_publishable_t-1eGdAK7VaXfbjiibPTbg_qy7GHPaq';
  const DEFAULT_APP_URL = 'https://gestao-contas-cartorio.vercel.app';

  function getRedirectUrl(querySuffix = '') {
    const origin = window.location.origin || '';
    const isHttpsProd =
      origin.startsWith('https://') &&
      !origin.includes('localhost') &&
      !origin.includes('127.0.0.1');
    const pathname = window.location.pathname || '/';
    const normalizedPath = (pathname === '/' || pathname === '/index.html') ? '' : pathname.replace(/\/+$/, '');
    const base = isHttpsProd ? (origin + normalizedPath) : DEFAULT_APP_URL;
    if (!querySuffix) return base;
    const sep = base.includes('?') ? '&' : '?';
    return base + sep + querySuffix.replace(/^[?&]/, '');
  }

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
          flowType: 'implicit',
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: window.localStorage
        }
      });
    } else {
      console.warn('[SupabaseConfig] SDK @supabase/supabase-js não encontrado em window.supabase.');
    }
  } catch (err) {
    console.error('[SupabaseConfig] Erro ao inicializar cliente Supabase:', err);
  }

  /**
   * Cria um cliente temporário sem persistência de sessão
   * Útil para cadastrar/convidar novos usuários sem encerrar a sessão do Master
   */
  function createEphemeralClient() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      return null;
    }
    return window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        flowType: 'implicit',
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false
      }
    });
  }

  // Exportação Global
  window.supabaseClient = client;
  window.SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    appUrl: DEFAULT_APP_URL,
    client: client,
    isConfigured: () => Boolean(isConfigured && client),
    getClient: () => client,
    getRedirectUrl: getRedirectUrl,
    createEphemeralClient: createEphemeralClient,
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
