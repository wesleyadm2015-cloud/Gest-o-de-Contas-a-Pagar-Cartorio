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
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true,
          flowType: 'implicit'
        }
      });
    } else {
      console.warn('[SupabaseConfig] SDK @supabase/supabase-js não encontrado em window.supabase.');
    }
  } catch (err) {
    console.error('[SupabaseConfig] Erro ao inicializar cliente Supabase:', err);
  }

  /**
   * Identifica se o erro retornado pelo Supabase/PostgREST indica JWT expirado ou inválido (PGRST301 / 401)
   * @param {Object|Error|null} error
   * @returns {boolean}
   */
  function isJwtExpiredError(error) {
    if (!error) return false;
    const code = String(error.code || '').toUpperCase();
    const status = Number(error.status || error.statusCode || 0);
    const msg = String(error.message || error.error_description || '').toLowerCase();
    return (
      code === 'PGRST301' ||
      status === 401 ||
      msg.includes('jwt expired') ||
      msg.includes('invalid jwt') ||
      msg.includes('pgrst301') ||
      msg.includes('token has expired')
    );
  }

  // Lock compartilhado para evitar múltiplos refreshSession() simultâneos
  let activeRefreshPromise = null;

  async function refreshSessionSafely() {
    if (!client || !client.auth) return { session: null, error: new Error('Cliente Supabase indisponível.') };
    if (activeRefreshPromise) return activeRefreshPromise;

    activeRefreshPromise = (async () => {
      try {
        const { data, error } = await client.auth.refreshSession();
        if (error || !data?.session) {
          return { session: null, error: error || new Error('Sessão expirada.') };
        }
        return { session: data.session, error: null };
      } catch (err) {
        return { session: null, error: err };
      } finally {
        activeRefreshPromise = null;
      }
    })();

    return activeRefreshPromise;
  }

  /**
   * Interceptor centralizado para consultas ao Supabase:
   * - Se retornar JWT expired / PGRST301 / 401, força refreshSession() e repete a operação uma vez.
   * - Se continuar inválido, encerra a sessão local, avisa o usuário e redireciona para o login.
   * @param {Function} operationFn async (supabaseClient) => ({ data, error })
   */
  async function executeWithAuthRetry(operationFn) {
    if (!client || typeof operationFn !== 'function') {
      return { data: null, error: { message: 'Cliente Supabase indisponível.' } };
    }

    let result;
    try {
      result = await operationFn(client);
    } catch (caughtErr) {
      result = { data: null, error: caughtErr };
    }

    if (!result || !result.error || !isJwtExpiredError(result.error)) {
      return result;
    }

    console.warn('[SupabaseConfig] JWT expirado/inválido detectado. Tentando refreshSession()...');
    const { session, error: refreshErr } = await refreshSessionSafely();

    if (!refreshErr && session) {
      try {
        result = await operationFn(client);
      } catch (retryErr) {
        result = { data: null, error: retryErr };
      }

      if (!result || !result.error || !isJwtExpiredError(result.error)) {
        return result;
      }
    }

    // Refresh falhou ou o token continuou inválido: encerra sessão local e exibe login
    if (window.AuthService && typeof window.AuthService.handleSessionExpired === 'function') {
      await window.AuthService.handleSessionExpired();
    } else {
      try {
        await client.auth.signOut({ scope: 'local' });
      } catch {}
      if (window.UIManager) {
        window.UIManager.showToast('Sua sessão expirou. Faça login novamente.', 'warning', 5500);
        window.UIManager.showLoginScreen();
      }
    }

    return {
      data: null,
      error: {
        message: 'Sua sessão expirou. Faça login novamente.',
        code: 'PGRST301',
        status: 401,
        sessionExpired: true
      }
    };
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
    isJwtExpiredError: isJwtExpiredError,
    refreshSessionSafely: refreshSessionSafely,
    executeWithAuthRetry: executeWithAuthRetry,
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
