/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário - 2º Oficial SJC
 * Serviço de Autenticação e Controle de Acesso (AuthService)
 * Integração com Supabase Auth (e-mail/senha) e tabela public.profiles (master vs operator)
 */

(function (window) {
  'use strict';

  // E-mail principal do administrador Master do Cartório (garante bootstrap seguro)
  const PRIMARY_MASTER_EMAILS = new Set([
    'wesleyadm2015@gmail.com'
  ]);

  const PRIMARY_MASTER_DEFAULT_NAMES = {
    'wesleyadm2015@gmail.com': 'Wesley Paranhos'
  };

  const ROLE_PERMISSIONS = {
    master: new Set([
      'view_bills',
      'create_bill',
      'update_bill',
      'delete_bill',
      'clear_all_bills',
      'export_reports',
      'manage_users',
      'invite_users',
      'edit_users',
      'delete_users',
      'manage_settings'
    ]),
    operator: new Set([
      'view_bills',
      'create_bill',
      'update_bill',
      'delete_bill',
      'export_reports'
    ])
  };

  class AuthService {
    constructor() {
      this.currentUser = null;
      this.currentProfile = null;
      this.isRecoveryMode = false;
      this._authSubscription = null;
      this._lastNotifiedUserId = null;
    }

    /**
     * Retorna o cliente Supabase instanciado por js/supabaseConfig.js
     * @private
     */
    get _client() {
      return window.supabaseClient || (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.getClient());
    }

    /**
     * Verifica se o Supabase está configurado com URL e chave válidas
     */
    get isLiveConfigured() {
      return Boolean(window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.isConfigured() && this._client);
    }

    /**
     * Normaliza o papel do usuário para o par oficial: 'master' | 'operator'
     * Aceita aliases legados/PT-BR ('admin' -> 'master', 'operador'/'financeiro' -> 'operator')
     * @param {string} role
     * @returns {'master'|'operator'}
     */
    normalizeRole(role) {
      const clean = String(role || '').trim().toLowerCase();
      if (clean === 'master' || clean === 'admin') {
        return 'master';
      }
      return 'operator';
    }

    /**
     * Verifica se o usuário precisa trocar a senha provisória com base estrita
     * no campo `must_change_password` da tabela `public.profiles`
     * @param {Object} _user
     * @param {Object} [profile=this.currentProfile]
     * @returns {boolean}
     */
    needsPasswordChange(_user, profile = this.currentProfile) {
      return profile?.must_change_password === true;
    }

    /**
     * Consulta diretamente `must_change_password` do usuário na tabela `public.profiles`
     * Retorna estritamente true apenas quando o valor no banco for true
     * @param {string} userId
     * @returns {Promise<boolean>}
     */
    async checkMustChangePassword(userId) {
      if (!this.isLiveConfigured || !this._client || !userId) {
        return false;
      }

      try {
        const { data, error } = await this._runQuery((supabase) =>
          supabase
            .from('profiles')
            .select('must_change_password')
            .eq('id', userId)
            .single()
        );

        if (error) {
          console.error('[AuthService] Erro ao consultar must_change_password em public.profiles:', error.message);
          return false;
        }

        const mustChange = data?.must_change_password === true;
        if (this.currentProfile && this.currentProfile.id === userId) {
          this.currentProfile.must_change_password = mustChange;
          this._saveCachedProfile(this.currentProfile);
        }
        return mustChange;
      } catch (err) {
        console.error('[AuthService] Falha ao consultar must_change_password em public.profiles:', err);
        return false;
      }
    }

    /**
     * Executa uma promise com timeout de segurança (evita travamento infinito no boot)
     * @private
     */
    _withTimeout(promise, ms = 8000, label = 'Operação de autenticação') {
      let timerId = null;
      const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
          reject(new Error(`${label} excedeu o tempo limite (${Math.round(ms / 1000)}s).`));
        }, ms);
      });
      return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timerId) clearTimeout(timerId);
      });
    }

    /**
     * Limpa tokens locais potencialmente corrompidos/expirados sem depender de rede
     */
    async clearLocalSession() {
      try {
        if (this._client && this._client.auth && typeof this._client.auth.signOut === 'function') {
          await this._withTimeout(
            this._client.auth.signOut({ scope: 'local' }),
            2500,
            'signOut local'
          ).catch(() => {});
        }
      } catch {}

      try {
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const key = localStorage.key(i);
          if (key && key.startsWith('sb-') && key.endsWith('-auth-token')) {
            localStorage.removeItem(key);
          }
        }
      } catch {}

      this.currentUser = null;
      this.currentProfile = null;
      this.isRecoveryMode = false;
      this.isFirstAccessValidation = false;
      this._lastNotifiedUserId = null;
      this._clearCachedProfile();
    }

    /**
     * Executa consultas do AuthService usando o interceptor centralizado de JWT expirado
     * @private
     */
    async _runQuery(operationFn) {
      if (window.SUPABASE_CONFIG && typeof window.SUPABASE_CONFIG.executeWithAuthRetry === 'function') {
        return window.SUPABASE_CONFIG.executeWithAuthRetry(operationFn);
      }
      return operationFn(this._client);
    }

    /**
     * Trata sessão expirada de forma centralizada (debounced para evitar alertas duplicados):
     * limpa sessão local, exibe aviso e redireciona imediatamente para a tela de login.
     */
    async handleSessionExpired() {
      const now = Date.now();
      const shouldToast = !this._lastSessionExpiredAt || (now - this._lastSessionExpiredAt > 3500);
      this._lastSessionExpiredAt = now;

      await this.clearLocalSession();
      if (window.App && typeof window.App._resetSessionState === 'function') {
        window.App._resetSessionState();
      }
      if (window.UIManager) {
        window.UIManager.closeChangePasswordModal?.(true);
        window.UIManager.showLoginScreen();
        if (shouldToast) {
          window.UIManager.showToast('Sua sessão expirou. Faça login novamente.', 'warning', 5500);
        }
      }
    }

    /**
     * Verifica se há sessão válida e se o JWT não está expirado; caso esteja expirado,
     * tenta refreshSession(). Se falhar, executa signOut({ scope: 'local' }) e retorna null.
     * @returns {Promise<{ session: Object|null, refreshed: boolean, expired: boolean }>}
     */
    async ensureValidSession() {
      if (!this.isLiveConfigured || !this._client) {
        return { session: null, refreshed: false, expired: false };
      }

      const hadStoredToken = (() => {
        try {
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) return true;
          }
        } catch {}
        return false;
      })();

      try {
        const { data: { session }, error } = await this._withTimeout(
          this._client.auth.getSession(),
          8000,
          'Verificação de sessão'
        );

        const nowMs = Date.now();
        const expiresAtMs = session?.expires_at ? Number(session.expires_at) * 1000 : 0;
        const isExpiredOrNearExpiry = Boolean(session && expiresAtMs > 0 && expiresAtMs <= nowMs + 60000);

        if (!error && session && session.user && !isExpiredOrNearExpiry) {
          return { session, refreshed: false, expired: false };
        }

        // Sem sessão ou token expirado: se havia sessão/token salvo, tenta refreshSession()
        if (session || hadStoredToken || error) {
          console.warn('[AuthService] Sessão ausente ou token expirado. Tentando refreshSession()...');
          const refreshResult =
            window.SUPABASE_CONFIG && typeof window.SUPABASE_CONFIG.refreshSessionSafely === 'function'
              ? await this._withTimeout(window.SUPABASE_CONFIG.refreshSessionSafely(), 8000, 'Renovação de sessão')
              : await this._withTimeout(this._client.auth.refreshSession(), 8000, 'Renovação de sessão');

          const refreshedSession = refreshResult?.session || refreshResult?.data?.session || null;
          const refreshErr = refreshResult?.error || null;

          if (!refreshErr && refreshedSession && refreshedSession.user) {
            return { session: refreshedSession, refreshed: true, expired: false };
          }

          // Refresh falhou: limpa sessão local
          await this.clearLocalSession();
          return { session: null, refreshed: false, expired: Boolean(hadStoredToken || session) };
        }

        return { session: null, refreshed: false, expired: false };
      } catch (err) {
        console.error('[AuthService] Falha em ensureValidSession():', err);
        await this.clearLocalSession();
        return { session: null, refreshed: false, expired: hadStoredToken };
      }
    }

    /**
     * Inicializa o serviço de autenticação, escuta mudanças de estado e valida a sessão ativa
     * @param {Object} callbacks { onAuthenticated, onUnauthenticated, onPasswordRecovery }
     */
    async init(callbacks = {}) {
      const { onAuthenticated, onUnauthenticated, onPasswordRecovery } = callbacks;

      // 1. Detecção de fluxo de validação de e-mail (primeiro acesso) ou recuperação de senha via URL
      const hash = window.location.hash || '';
      const search = window.location.search || '';
      const searchParams = new URLSearchParams(search);
      const hashParams = new URLSearchParams(hash.replace(/^#/, ''));

      const urlError = hashParams.get('error_description') || searchParams.get('error_description');
      if (urlError && window.UIManager) {
        const cleanErr = decodeURIComponent(urlError.replace(/\+/g, ' '));
        const friendlyErr = cleanErr.toLowerCase().includes('expired')
          ? 'O link de confirmação expirou ou já foi utilizado. Solicite o reenvio ao administrador Master.'
          : `Não foi possível validar o link de acesso: ${cleanErr}`;
        setTimeout(() => window.UIManager.showToast(friendlyErr, 'warning', 7000), 300);
        history.replaceState(null, null, window.location.pathname);
      }

      const isEmailValidationUrl =
        hash.includes('type=signup') ||
        hash.includes('type=email') ||
        hash.includes('type=invite') ||
        search.includes('type=signup') ||
        search.includes('type=email') ||
        search.includes('type=invite') ||
        search.includes('first_access=1');

      const isRecoveryUrl =
        hash.includes('type=recovery') ||
        search.includes('type=recovery');

      this.isFirstAccessValidation = isEmailValidationUrl;
      if (isEmailValidationUrl || isRecoveryUrl) {
        this.isRecoveryMode = true;
      }

      if (!this.isLiveConfigured) {
        this._initDemoMode(callbacks);
        return;
      }

      // 1b. Suporte a links de confirmação via token_hash (ex: ?token_hash=...&type=signup|recovery) ou PKCE (?code=...)
      const authCode = searchParams.get('code');
      if (authCode && typeof this._client.auth.exchangeCodeForSession === 'function') {
        try {
          const { error: codeErr } = await this._client.auth.exchangeCodeForSession(authCode);
          if (codeErr) {
            console.warn('[AuthService] Falha ao validar code PKCE da URL:', codeErr.message);
          } else {
            if (isRecoveryUrl || isEmailValidationUrl) {
              this.isRecoveryMode = true;
            }
            history.replaceState(null, null, window.location.pathname);
          }
        } catch (codeCatchErr) {
          console.warn('[AuthService] Erro inesperado ao trocar code PKCE:', codeCatchErr);
        }
      }

      const tokenHash = searchParams.get('token_hash');
      const tokenType = searchParams.get('type');
      if (tokenHash && tokenType && typeof this._client.auth.verifyOtp === 'function') {
        try {
          const { error: otpErr } = await this._client.auth.verifyOtp({
            token_hash: tokenHash,
            type: tokenType
          });
          if (otpErr) {
            console.warn('[AuthService] Falha ao verificar token_hash da URL:', otpErr.message);
            if (window.UIManager) {
              window.UIManager.showToast(
                'Link de confirmação inválido ou expirado. Solicite um novo link ao administrador.',
                'warning',
                6500
              );
            }
          } else {
            this.isRecoveryMode = true;
            this.isFirstAccessValidation = tokenType !== 'recovery';
            history.replaceState(null, null, window.location.pathname);
          }
        } catch (otpCatchErr) {
          console.warn('[AuthService] Erro inesperado ao validar token_hash:', otpCatchErr);
        }
      }

      const notifyPasswordChange = (user, isFirstAccess = false) => {
        this.isRecoveryMode = true;
        this._lastNotifiedUserId = null;
        if (typeof onPasswordRecovery === 'function') {
          onPasswordRecovery(user, { isFirstAccess: Boolean(isFirstAccess) });
        }
      };

      const notifyAuthenticated = async (user, profile) => {
        if (!user) return;
        if (this.isRecoveryMode) {
          notifyPasswordChange(user, this.isFirstAccessValidation);
          return;
        }
        if (this._lastNotifiedUserId === user.id) return;
        this._lastNotifiedUserId = user.id;
        if (typeof onAuthenticated === 'function') {
          try {
            await onAuthenticated(user, profile);
          } catch (cbErr) {
            console.error('[AuthService] Erro no callback onAuthenticated:', cbErr);
            if (window.UIManager) {
              window.UIManager.hideAuthScreen();
            }
          }
        }
      };

      // 2. Registra listener oficial de eventos do Supabase Auth
      // Usa setTimeout(0) para chamadas assíncronas ao Supabase dentro do callback, evitando deadlock interno no SDK v2
      if (this._authSubscription && typeof this._authSubscription.unsubscribe === 'function') {
        this._authSubscription.unsubscribe();
      }

      const { data: listenerData } = this._client.auth.onAuthStateChange((event, session) => {
        console.log('[AuthService] Evento Supabase Auth:', event);

        if (event === 'PASSWORD_RECOVERY') {
          this.currentUser = session?.user || null;
          notifyPasswordChange(this.currentUser, this.isFirstAccessValidation);
          return;
        }

        if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
          setTimeout(async () => {
            try {
              this.currentUser = session.user;
              await this._withTimeout(this._loadUserProfile(session.user.id), 7000, 'Carregamento de perfil');

              if (this.currentProfile && this.currentProfile.ativo === false) {
                await this.logout();
                if (window.UIManager) {
                  window.UIManager.showToast(
                    'Seu acesso está inativo. Entre em contato com o administrador Master.',
                    'error',
                    5000
                  );
                }
                if (typeof onUnauthenticated === 'function') onUnauthenticated();
                return;
              }

              if (this.isRecoveryMode) {
                notifyPasswordChange(session.user, this.isFirstAccessValidation);
                return;
              }

              if (event === 'SIGNED_IN') {
                await notifyAuthenticated(this.currentUser, this.currentProfile);
              }
            } catch (evtErr) {
              console.warn('[AuthService] Erro ao processar evento auth:', evtErr);
              if (event === 'SIGNED_IN' && this.currentUser) {
                await notifyAuthenticated(this.currentUser, this.currentProfile);
              }
            }
          }, 0);
        } else if (event === 'SIGNED_OUT') {
          this.currentUser = null;
          this.currentProfile = null;
          this.isRecoveryMode = false;
          this.isFirstAccessValidation = false;
          this._lastNotifiedUserId = null;
          this._clearCachedProfile();
          if (typeof onUnauthenticated === 'function') {
            onUnauthenticated();
          }
        }
      });

      this._authSubscription = listenerData?.subscription || null;

      // 3. Verifica sessão existente ao carregar a página (renova token se expirado ou faz signOut local)
      try {
        const { session, expired } = await this.ensureValidSession();

        if (session && session.user) {
          this.currentUser = session.user;

          if (this.isRecoveryMode) {
            await this._withTimeout(this._loadUserProfile(session.user.id), 6000, 'Perfil de recuperação').catch(() => {});
            notifyPasswordChange(session.user, this.isFirstAccessValidation);
            return;
          }

          // Otimização F5: usa perfil em cache de sessão para desbloquear a tela imediatamente
          // e revalida em segundo plano com o Supabase
          const cachedProfile = this._getCachedProfile(session.user.id);
          if (cachedProfile && cachedProfile.ativo !== false) {
            this.currentProfile = cachedProfile;
            await notifyAuthenticated(this.currentUser, this.currentProfile);

            // Revalidação silenciosa em background (inclui checagem de must_change_password)
            this._loadUserProfile(session.user.id).then(async (freshProfile) => {
              if (freshProfile && freshProfile.ativo === false) {
                await this.logout();
                if (window.UIManager) {
                  window.UIManager.showToast('Seu acesso foi inativado pelo administrador Master.', 'error', 5000);
                }
                if (typeof onUnauthenticated === 'function') onUnauthenticated();
                return;
              }
              if (freshProfile && window.UIManager) {
                window.UIManager.updateHeaderUserProfile(freshProfile);
                window.UIManager.applyRoleAccess(freshProfile.role);
                if (freshProfile.must_change_password === true) {
                  window.UIManager.openChangePasswordModal({ mandatory: true });
                }
              }
            }).catch(() => {});
            return;
          }

          await this._withTimeout(this._loadUserProfile(session.user.id), 7000, 'Carregamento do perfil');

          if (this.currentProfile && this.currentProfile.ativo === false) {
            await this.logout();
            if (typeof onUnauthenticated === 'function') onUnauthenticated();
            return;
          }

          await notifyAuthenticated(this.currentUser, this.currentProfile);
        } else if (this.isRecoveryMode) {
          // Aguarda evento do Supabase processar o token da URL (ou exibe tela de nova senha)
          notifyPasswordChange(null, this.isFirstAccessValidation);
        } else {
          this._lastNotifiedUserId = null;
          this._clearCachedProfile();
          if (typeof onUnauthenticated === 'function') {
            onUnauthenticated();
          }
          if (expired && window.UIManager) {
            window.UIManager.showToast('Sua sessão expirou. Faça login novamente.', 'warning', 5500);
          }
        }
      } catch (err) {
        console.error('[AuthService] Erro ou timeout ao validar sessão inicial:', err);
        await this.clearLocalSession();
        if (typeof onUnauthenticated === 'function') {
          onUnauthenticated();
        }
      }
    }

    /**
     * Fallback local caso o cliente Supabase não esteja disponível
     * @private
     */
    _initDemoMode(callbacks) {
      console.warn('[AuthService] Cliente Supabase indisponível. Operando em modo de contingência local.');
      const savedUser = localStorage.getItem('contadiaria_demo_auth_user');
      const savedProfile = localStorage.getItem('contadiaria_demo_auth_profile');

      if (savedUser && savedProfile) {
        try {
          this.currentUser = JSON.parse(savedUser);
          this.currentProfile = JSON.parse(savedProfile);
          if (typeof callbacks.onAuthenticated === 'function') {
            callbacks.onAuthenticated(this.currentUser, this.currentProfile);
          }
        } catch {
          if (typeof callbacks.onUnauthenticated === 'function') callbacks.onUnauthenticated();
        }
      } else if (typeof callbacks.onUnauthenticated === 'function') {
        callbacks.onUnauthenticated();
      }
    }

    /**
     * Cache de perfil em sessionStorage para restauração instantânea no F5
     * @private
     */
    _getCachedProfile(userId) {
      if (!userId) return null;
      try {
        const raw = sessionStorage.getItem('contadiaria_profile_cache_v1');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id === userId) {
          return parsed;
        }
      } catch {}
      return null;
    }

    _saveCachedProfile(profile) {
      if (!profile || !profile.id) return;
      try {
        sessionStorage.setItem('contadiaria_profile_cache_v1', JSON.stringify(profile));
      } catch {}
    }

    _clearCachedProfile() {
      try {
        sessionStorage.removeItem('contadiaria_profile_cache_v1');
      } catch {}
    }

    /**
     * Carrega o perfil do usuário autenticado na tabela public.profiles
     * @private
     * @param {string} userId
     */
    async _loadUserProfile(userId) {
      if (!this._client || !userId) return null;

      const userEmail = String(this.currentUser?.email || '').trim().toLowerCase();
      const isPrimaryMaster = PRIMARY_MASTER_EMAILS.has(userEmail);

      try {
        const { data, error } = await this._runQuery((supabase) =>
          supabase
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .maybeSingle()
        );

        if (error) {
          console.warn('[AuthService] Aviso ao consultar tabela profiles:', error.message);
        }

        if (data) {
          const resolvedRole = isPrimaryMaster ? 'master' : this.normalizeRole(data.role);
          const mustChangePass = data.must_change_password === true;
          const rowEmail = String(data.email || userEmail || '').trim().toLowerCase();
          const emailPrefix = rowEmail.includes('@') ? rowEmail.split('@')[0] : '';
          const rawStoredName = String(data.nome || data.full_name || data.name || '').trim();
          const preferredMasterName = PRIMARY_MASTER_DEFAULT_NAMES[rowEmail] || '';
          const shouldPromoteDefaultName = Boolean(
            preferredMasterName &&
            (!rawStoredName || rawStoredName.toLowerCase() === emailPrefix)
          );
          const resolvedName = shouldPromoteDefaultName
            ? preferredMasterName
            : (rawStoredName || emailPrefix || 'Usuário');

          if (shouldPromoteDefaultName && this._client) {
            this._client
              .from('profiles')
              .update({ nome: preferredMasterName, updated_at: new Date().toISOString() })
              .eq('id', userId)
              .then(() => {})
              .catch(() => {});
          }

          const normalized = {
            ...data,
            nome: resolvedName,
            role: resolvedRole,
            rawRole: data.role,
            ativo: isPrimaryMaster ? true : data.ativo !== false,
            must_change_password: mustChangePass
          };
          this.currentProfile = normalized;
          this._saveCachedProfile(normalized);
          return normalized;
        }

        // Fallback seguro usando metadados do Auth caso a linha em profiles ainda não exista
        const meta = this.currentUser?.user_metadata || {};
        const appMeta = this.currentUser?.app_metadata || {};
        const fallbackRole = isPrimaryMaster
          ? 'master'
          : this.normalizeRole(meta.role || appMeta.role || 'operator');
        const fallbackName =
          meta.nome ||
          meta.name ||
          (isPrimaryMaster ? 'Wesley Paranhos' : (userEmail ? userEmail.split('@')[0] : 'Usuário'));

        const fallbackProfile = {
          id: userId,
          nome: fallbackName,
          email: userEmail,
          role: fallbackRole,
          rawRole: fallbackRole,
          ativo: true,
          created_at: new Date().toISOString()
        };

        // Se a tabela profiles já existir mas o perfil ainda não foi criado, tenta sincronizar automaticamente
        if (!error && userEmail) {
          try {
            await this._upsertProfileWithRoleCompat({
              id: userId,
              nome: fallbackName,
              email: userEmail,
              role: fallbackRole,
              ativo: true
            });
          } catch {
            // Ignora silenciosamente se RLS ainda estiver sendo configurado
          }
        }

        this.currentProfile = fallbackProfile;
        this._saveCachedProfile(fallbackProfile);
        return fallbackProfile;
      } catch (err) {
        console.error('[AuthService] Falha ao carregar perfil do usuário:', err);
        if (isPrimaryMaster) {
          const masterFallback = {
            id: userId,
            nome: 'Wesley Paranhos',
            email: userEmail,
            role: 'master',
            rawRole: 'master',
            ativo: true,
            created_at: new Date().toISOString()
          };
          this.currentProfile = masterFallback;
          return masterFallback;
        }
        return null;
      }
    }

    /**
     * Realiza o login com E-mail e Senha via Supabase Auth
     * @param {string} email
     * @param {string} password
     * @returns {Promise<{user: Object, profile: Object}>}
     */
    async login(email, password) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPass = String(password || '').trim();

      if (!cleanEmail || !cleanPass) {
        throw new Error('Por favor, informe seu e-mail corporativo e senha.');
      }

      if (!this.isLiveConfigured) {
        return this._loginDemo(cleanEmail, cleanPass);
      }

      const { data, error } = await this._client.auth.signInWithPassword({
        email: cleanEmail,
        password: cleanPass
      });

      if (error) {
        const msg = String(error.message || '');
        if (msg.includes('Invalid login credentials')) {
          throw new Error('E-mail ou senha incorretos. Verifique suas credenciais.');
        }
        if (msg.includes('Email not confirmed')) {
          throw new Error('E-mail ainda não confirmado. Verifique sua caixa de entrada.');
        }
        if (msg.includes('Too many requests')) {
          throw new Error('Muitas tentativas de acesso. Aguarde alguns instantes e tente novamente.');
        }
        throw new Error(msg || 'Erro ao realizar autenticação no Supabase.');
      }

      if (!data?.user) {
        throw new Error('Não foi possível autenticar o usuário.');
      }

      this.currentUser = data.user;
      const profile = await this._loadUserProfile(data.user.id);

      if (profile && profile.ativo === false) {
        await this.logout();
        throw new Error('Seu acesso está inativo no sistema. Contate o administrador Master.');
      }

      // Consulta explicitamente must_change_password na tabela public.profiles logo após o login
      const mustChangePassword = await this.checkMustChangePassword(data.user.id);
      if (this.currentProfile) {
        this.currentProfile.must_change_password = mustChangePassword;
        this._saveCachedProfile(this.currentProfile);
      }

      return {
        user: data.user,
        profile: this.currentProfile,
        mustChangePassword,
        requiresPasswordChange: mustChangePassword
      };
    }

    /**
     * Fallback local de login apenas se Supabase não estiver carregado
     * @private
     */
    _loginDemo(email) {
      const isMaster = email.includes('admin') || email.includes('master') || email.includes('wesley');
      const mockUser = {
        id: 'usr_demo_' + Date.now().toString(36),
        email,
        user_metadata: { nome: isMaster ? 'Wesley Paranhos' : 'Operador do Cartório' }
      };
      const mockProfile = {
        id: mockUser.id,
        nome: isMaster ? 'Wesley Paranhos' : 'Operador do Cartório',
        email,
        role: isMaster ? 'master' : 'operator',
        ativo: true,
        created_at: new Date().toISOString()
      };

      this.currentUser = mockUser;
      this.currentProfile = mockProfile;
      localStorage.setItem('contadiaria_demo_auth_user', JSON.stringify(mockUser));
      localStorage.setItem('contadiaria_demo_auth_profile', JSON.stringify(mockProfile));
      return { user: mockUser, profile: mockProfile };
    }

    /**
     * Encerra a sessão ativa no Supabase com segurança
     */
    async logout() {
      try {
        if (this.isLiveConfigured) {
          await this._client.auth.signOut();
        }
      } catch (err) {
        console.warn('[AuthService] Erro ao encerrar sessão no Supabase:', err);
      } finally {
        this.currentUser = null;
        this.currentProfile = null;
        this.isRecoveryMode = false;
        this.isFirstAccessValidation = false;
        this._lastNotifiedUserId = null;
        this._clearCachedProfile();
        localStorage.removeItem('contadiaria_demo_auth_user');
        localStorage.removeItem('contadiaria_demo_auth_profile');

        if (window.location.hash) {
          history.replaceState(null, null, window.location.pathname + window.location.search);
        }
      }
    }

    /**
     * Envia link de redefinição/criação de senha para o e-mail informado
     * @param {string} email
     */
    async sendPasswordReset(email) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail) {
        throw new Error('Informe o e-mail para receber as instruções de redefinição.');
      }

      if (!this.isLiveConfigured) {
        return new Promise((resolve) => setTimeout(resolve, 600));
      }

      const redirectUrl =
        (window.SUPABASE_CONFIG && typeof window.SUPABASE_CONFIG.getRedirectUrl === 'function')
          ? window.SUPABASE_CONFIG.getRedirectUrl()
          : (window.location.origin + window.location.pathname);

      const { error } = await this._client.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: redirectUrl
      });

      if (error) {
        throw new Error(error.message || 'Erro ao enviar e-mail de redefinição.');
      }
      return true;
    }

    /**
     * Atualiza a senha do usuário atualmente autenticado (fluxo de primeiro acesso / recuperação)
     * e remove a flag must_change_password para liberar o acesso definitivo
     * @param {string} newPassword
     */
    async updatePassword(newPassword) {
      const cleanPass = String(newPassword || '').trim();
      if (!cleanPass || cleanPass.length < 6) {
        throw new Error('A nova senha deve ter no mínimo 6 caracteres.');
      }

      if (!this.isLiveConfigured) {
        this.isRecoveryMode = false;
        this.isFirstAccessValidation = false;
        return true;
      }

      // 1. Atualiza a senha no Supabase Auth
      const { data: passData, error: passError } = await this._client.auth.updateUser({
        password: cleanPass
      });

      if (passError) {
        throw new Error(passError.message || 'Falha ao atualizar senha no Supabase Auth.');
      }

      let activeUser = passData?.user || this.currentUser;
      if (!activeUser?.id) {
        const { data: userLookup } = await this._client.auth.getUser();
        activeUser = userLookup?.user || null;
      }

      if (!activeUser?.id) {
        throw new Error('Não foi possível identificar o usuário logado para atualizar o perfil.');
      }

      // 2. Atualiza must_change_password = false na tabela public.profiles (falha lança erro)
      const { data: updatedProfile, error: profileErr } = await this._client
        .from('profiles')
        .update({
          must_change_password: false,
          updated_at: new Date().toISOString()
        })
        .eq('id', activeUser.id)
        .select('id, must_change_password')
        .single();

      if (profileErr || !updatedProfile || updatedProfile.must_change_password !== false) {
        throw new Error(
          profileErr?.message ||
            'Não foi possível atualizar must_change_password na tabela public.profiles. Verifique as permissões RLS.'
        );
      }

      // 3. Atualiza também user_metadata no Supabase Auth
      const { data: metaData, error: metaErr } = await this._client.auth.updateUser({
        data: {
          must_change_password: false
        }
      });

      if (metaErr) {
        throw new Error(metaErr.message || 'Não foi possível atualizar os metadados do usuário no Supabase Auth.');
      }

      this.isRecoveryMode = false;
      this.isFirstAccessValidation = false;

      // Limpa hash (#access_token=...) e query (?first_access=1 / ?code=...) da URL
      if (window.location.hash || window.location.search) {
        history.replaceState(null, null, window.location.pathname);
      }

      this.currentUser = metaData?.user || activeUser;
      if (this.currentProfile) {
        this.currentProfile = {
          ...this.currentProfile,
          must_change_password: false
        };
        this._saveCachedProfile(this.currentProfile);
      }
      await this._loadUserProfile(activeUser.id);

      return true;
    }

    /**
     * Helper para upsert/update em profiles com compatibilidade automática entre 'operator' e 'operador'
     * e fallback seguro caso alguma coluna opcional ainda não exista no schema
     * @private
     */
    async _upsertProfileWithRoleCompat(payload) {
      let attemptPayload = { ...payload };
      let res = await this._client
        .from('profiles')
        .upsert(attemptPayload, { onConflict: attemptPayload.id ? 'id' : 'email' });

      if (
        res.error &&
        String(res.error.message || '').includes('profiles_role_check') &&
        (attemptPayload.role === 'operator' || attemptPayload.role === 'operador')
      ) {
        const altRole = attemptPayload.role === 'operator' ? 'operador' : 'operator';
        attemptPayload = { ...attemptPayload, role: altRole };
        res = await this._client
          .from('profiles')
          .upsert(attemptPayload, { onConflict: attemptPayload.id ? 'id' : 'email' });
      }

      if (
        res.error &&
        String(res.error.message || '').toLowerCase().includes('must_change_password') &&
        'must_change_password' in attemptPayload
      ) {
        const { must_change_password, ...withoutFlag } = attemptPayload;
        res = await this._client
          .from('profiles')
          .upsert(withoutFlag, { onConflict: withoutFlag.id ? 'id' : 'email' });
      }

      return res;
    }

    /**
     * Cria um novo usuário no Supabase Auth e sincroniza o perfil em public.profiles
     * Suporta 2 modos:
     *  - Modo 'invite' (sendInviteEmail = true): gera senha temporária e envia link por e-mail
     *  - Modo 'password' (sendInviteEmail = false): cria diretamente com a senha inicial definida pelo Master
     * EXCLUSIVO PARA O PAPEL MASTER
     * @param {Object} param0 { nome, email, role, password, sendInviteEmail }
     */
    async createUser({ nome, email, role = 'operator', password = '', sendInviteEmail = true }) {
      if (!this.hasPermission('invite_users')) {
        throw new Error('Acesso negado: Apenas administradores Master podem cadastrar novos usuários.');
      }

      const cleanNome = String(nome || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const normalizedRole = this.normalizeRole(role);
      const cleanPass = String(password || '').trim();
      const useInviteFlow = Boolean(sendInviteEmail);

      if (!cleanNome) throw new Error('Por favor, informe o nome completo do usuário.');
      if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Por favor, informe um e-mail válido.');

      if (!useInviteFlow && cleanPass.length < 6) {
        throw new Error('A senha inicial deve ter no mínimo 6 caracteres.');
      }

      if (!this.isLiveConfigured) {
        const mockNew = {
          id: 'usr_' + Date.now().toString(36),
          nome: cleanNome,
          email: cleanEmail,
          role: normalizedRole,
          ativo: true,
          created_at: new Date().toISOString()
        };
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        const list = raw ? JSON.parse(raw) : [];
        if (list.some((u) => String(u.email || '').toLowerCase() === cleanEmail)) {
          throw new Error('Já existe um usuário cadastrado com este e-mail.');
        }
        list.unshift(mockNew);
        localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        return { ...mockNew, mode: useInviteFlow ? 'invite' : 'password' };
      }

      const finalPassword = useInviteFlow
        ? 'Cartorio_' + Math.random().toString(36).substring(2) + Date.now().toString(36) + '!#A9'
        : cleanPass;

      // Usa URL base limpa (sem query params extras) para corresponder exatamente à
      // Site URL / Redirect URLs do Supabase e garantir o link {{ .ConfirmationURL }} válido.
      // A obrigatoriedade de trocar a senha provisória já é garantida por must_change_password: true
      // em user_metadata e pela detecção automática de type=signup / type=email / type=invite.
      const redirectUrl =
        (window.SUPABASE_CONFIG && typeof window.SUPABASE_CONFIG.getRedirectUrl === 'function')
          ? window.SUPABASE_CONFIG.getRedirectUrl()
          : (window.location.origin || 'https://gestao-contas-cartorio.vercel.app');

      // Usa cliente efêmero sem persistência para NÃO derrubar a sessão atual do Master
      const signupClient =
        (window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.createEphemeralClient()) || this._client;

      const { data: signUpData, error: signUpError } = await signupClient.auth.signUp({
        email: cleanEmail,
        password: finalPassword,
        options: {
          emailRedirectTo: redirectUrl,
          data: {
            nome: cleanNome,
            full_name: cleanNome,
            name: cleanNome,
            role: normalizedRole,
            must_change_password: true
          }
        }
      });

      if (signUpError) {
        const msg = String(signUpError.message || '');
        if (msg.includes('already registered') || msg.includes('already exists')) {
          if (useInviteFlow) {
            await this._client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: redirectUrl });
            await this._upsertProfileWithRoleCompat({
              nome: cleanNome,
              email: cleanEmail,
              role: normalizedRole,
              ativo: true
            });
            return { email: cleanEmail, nome: cleanNome, role: normalizedRole, resent: true, mode: 'invite' };
          }
          throw new Error('Este e-mail já está cadastrado no sistema. Use o botão de reenviar link na tabela.');
        }
        if (msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('after') && msg.toLowerCase().includes('seconds')) {
          throw new Error('Limite temporário de envios de e-mail atingido no Supabase. Aguarde 1 minuto e tente novamente.');
        }
        throw new Error(msg || 'Erro ao registrar usuário no Supabase.');
      }

      // Quando o e-mail já existia em auth.users (ex: recriado após exclusão da tabela profiles),
      // o Supabase retorna identities: [] sem disparar novo e-mail automaticamente.
      // Nesses casos, reenviamos explicitamente o link de confirmação de cadastro.
      const isExistingAuthUser = Boolean(
        signUpData?.user &&
        Array.isArray(signUpData.user.identities) &&
        signUpData.user.identities.length === 0
      );

      let resentConfirmation = false;
      if (isExistingAuthUser) {
        try {
          const { error: resendErr } = await signupClient.auth.resend({
            type: 'signup',
            email: cleanEmail,
            options: { emailRedirectTo: redirectUrl }
          });
          if (!resendErr) {
            resentConfirmation = true;
          } else if (useInviteFlow) {
            await this._client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: redirectUrl });
            resentConfirmation = true;
          }
        } catch (resendCatchErr) {
          console.warn('[AuthService] Aviso ao reenviar link de confirmação:', resendCatchErr);
          if (useInviteFlow) {
            try {
              await this._client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: redirectUrl });
              resentConfirmation = true;
            } catch (_) {}
          }
        }
      }

      if (signUpData?.user?.id) {
        const { error: profileErr } = await this._upsertProfileWithRoleCompat({
          id: signUpData.user.id,
          nome: cleanNome,
          email: cleanEmail,
          role: normalizedRole,
          ativo: true,
          must_change_password: true
        });
        if (profileErr) {
          console.warn('[AuthService] Aviso ao sincronizar perfil na tabela profiles:', profileErr.message);
        }

        // Garante explicitamente nome completo + must_change_password = true na tabela public.profiles
        const { error: updateErr } = await this._client
          .from('profiles')
          .update({
            nome: cleanNome,
            role: normalizedRole,
            ativo: true,
            must_change_password: true,
            updated_at: new Date().toISOString()
          })
          .eq('id', signUpData.user.id);

        if (updateErr) {
          console.warn('[AuthService] Aviso ao atualizar nome/must_change_password em profiles:', updateErr.message);
          // Fallback caso a tabela use full_name ou name ou ainda não tenha a coluna must_change_password
          await this._client
            .from('profiles')
            .update({ nome: cleanNome, updated_at: new Date().toISOString() })
            .eq('id', signUpData.user.id);
        }
      }

      return {
        email: cleanEmail,
        nome: cleanNome,
        role: normalizedRole,
        user: signUpData?.user,
        mode: useInviteFlow ? 'invite' : 'password',
        resentConfirmation,
        emailConfirmationPending: !signUpData?.session
      };
    }

    /**
     * Cadastra um novo usuário e envia e-mail com link para definição da própria senha
     * EXCLUSIVO PARA O PAPEL MASTER
     * @param {Object} param0 { nome, email, role }
     */
    async inviteUser({ nome, email, role = 'operator' }) {
      return this.createUser({ nome, email, role, sendInviteEmail: true });
    }

    /**
     * Lista todos os perfis cadastrados (Restrito ao Master)
     */
    async listUsers() {
      if (!this.hasPermission('manage_users')) {
        return [];
      }

      if (!this.isLiveConfigured) {
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        return raw ? JSON.parse(raw) : [];
      }

      const { data, error } = await this._runQuery((supabase) =>
        supabase
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: false })
      );

      if (error) {
        console.error('[AuthService] Erro ao listar perfis:', error);
        throw new Error(error.message || 'Erro ao carregar lista de usuários.');
      }

      return (data || []).map((row) => {
        const rowEmail = String(row.email || '').trim().toLowerCase();
        const emailPrefix = rowEmail.includes('@') ? rowEmail.split('@')[0] : '';
        const rawStoredName = String(row.nome || row.full_name || row.name || '').trim();
        const preferredMasterName = PRIMARY_MASTER_DEFAULT_NAMES[rowEmail] || '';
        const resolvedName =
          preferredMasterName && (!rawStoredName || rawStoredName.toLowerCase() === emailPrefix)
            ? preferredMasterName
            : (rawStoredName || emailPrefix || 'Usuário');
        return {
          ...row,
          nome: resolvedName,
          role: this.normalizeRole(row.role),
          ativo: row.ativo !== false
        };
      });
    }

    /**
     * Atualiza dados de um perfil de usuário (Exclusivo Master)
     * @param {string} userId
     * @param {Object} data { nome, role, ativo }
     */
    async updateProfile(userId, { nome, role, ativo }) {
      if (!this.hasPermission('edit_users')) {
        throw new Error('Apenas o administrador Master pode atualizar dados de usuários.');
      }

      const cleanNome = String(nome || '').trim();
      const normalizedRole = this.normalizeRole(role);
      const cleanAtivo = ativo !== false;

      if (!this.isLiveConfigured) {
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        const list = raw ? JSON.parse(raw) : [];
        const item = list.find((u) => u.id === userId);
        if (item) {
          item.nome = cleanNome;
          item.role = normalizedRole;
          item.ativo = cleanAtivo;
          localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        }
        return item;
      }

      // Tenta primeiro a RPC administrativa que sincroniza public.profiles + auth.users (metadados e ban)
      let res = await this._client.rpc('admin_update_user_profile', {
        p_user_id: userId,
        p_nome: cleanNome,
        p_role: normalizedRole,
        p_ativo: cleanAtivo
      });

      const isMissingRpc =
        res.error &&
        (String(res.error.code || '') === 'PGRST202' ||
          String(res.error.code || '') === '42883' ||
          String(res.error.message || '').toLowerCase().includes('could not find the function'));

      if (isMissingRpc) {
        res = await this._client
          .from('profiles')
          .update({
            nome: cleanNome,
            role: normalizedRole,
            ativo: cleanAtivo,
            updated_at: new Date().toISOString()
          })
          .eq('id', userId)
          .select()
          .single();

        if (
          res.error &&
          String(res.error.message || '').includes('profiles_role_check') &&
          normalizedRole === 'operator'
        ) {
          res = await this._client
            .from('profiles')
            .update({
              nome: cleanNome,
              role: 'operador',
              ativo: cleanAtivo,
              updated_at: new Date().toISOString()
            })
            .eq('id', userId)
            .select()
            .single();
        }
      }

      if (res.error) {
        throw new Error(res.error.message || 'Erro ao atualizar perfil do usuário.');
      }

      if (this.currentUser && this.currentUser.id === userId) {
        this.currentProfile = {
          ...this.currentProfile,
          nome: cleanNome,
          role: normalizedRole,
          ativo: cleanAtivo
        };
        this._saveCachedProfile(this.currentProfile);
      }

      return res.data;
    }

    /**
     * Alterna o status ativo/inativo de um usuário (Exclusivo Master)
     * Sincroniza public.profiles + bloqueio em auth.users
     * @param {string} userId
     * @param {boolean} novoAtivo
     */
    async toggleUserStatus(userId, novoAtivo) {
      if (!this.hasPermission('edit_users')) {
        throw new Error('Apenas o administrador Master pode alterar o status de acesso.');
      }

      if (this.currentUser && this.currentUser.id === userId && !novoAtivo) {
        throw new Error('Você não pode inativar seu próprio acesso Master.');
      }

      if (!this.isLiveConfigured) {
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        const list = raw ? JSON.parse(raw) : [];
        const item = list.find((u) => u.id === userId);
        if (item) {
          item.ativo = novoAtivo;
          localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        }
        return true;
      }

      // Busca nome e papel atuais para acionar a RPC completa (profiles + auth.users.banned_until)
      const { data: existing } = await this._client
        .from('profiles')
        .select('nome, role')
        .eq('id', userId)
        .maybeSingle();

      if (existing) {
        const rpcRes = await this._client.rpc('admin_update_user_profile', {
          p_user_id: userId,
          p_nome: existing.nome || 'Usuário',
          p_role: this.normalizeRole(existing.role),
          p_ativo: Boolean(novoAtivo)
        });

        const isMissingRpc =
          rpcRes.error &&
          (String(rpcRes.error.code || '') === 'PGRST202' ||
            String(rpcRes.error.code || '') === '42883' ||
            String(rpcRes.error.message || '').toLowerCase().includes('could not find the function'));

        if (!rpcRes.error) {
          return true;
        }
        if (!isMissingRpc) {
          throw new Error(rpcRes.error.message || 'Erro ao atualizar status do usuário.');
        }
      }

      const { error } = await this._client
        .from('profiles')
        .update({ ativo: novoAtivo, updated_at: new Date().toISOString() })
        .eq('id', userId);

      if (error) {
        throw new Error(error.message || 'Erro ao atualizar status do usuário.');
      }
      return true;
    }

    /**
     * Remove um usuário completamente do Supabase (auth.users + public.profiles)
     * via RPC `delete_user_by_master` (Exclusivo Master)
     * @param {string} userId
     * @param {string} [email='']
     */
    async deleteUser(userId, email = '') {
      if (!this.hasPermission('delete_users')) {
        throw new Error('Apenas o administrador Master pode excluir usuários.');
      }

      if (!this.isLiveConfigured || !this._client) {
        throw new Error('Conexão com o Supabase não configurada. Não é possível excluir o usuário.');
      }

      let targetUserId = String(userId || '').trim();
      if (targetUserId === 'undefined' || targetUserId === 'null') {
        targetUserId = '';
      }

      const cleanEmail = String(email || '').trim().toLowerCase();

      // Se o userId não vier preenchido, busca o id na tabela profiles pelo e-mail antes de chamar a RPC
      if (!targetUserId) {
        if (!cleanEmail) {
          throw new Error('ID e e-mail do usuário não informados para exclusão.');
        }

        const { data: profileRow, error: lookupError } = await this._client
          .from('profiles')
          .select('id')
          .ilike('email', cleanEmail)
          .maybeSingle();

        if (lookupError) {
          throw new Error(lookupError.message || 'Erro ao localizar o ID do usuário na tabela profiles.');
        }

        targetUserId = profileRow?.id ? String(profileRow.id).trim() : '';
        if (!targetUserId) {
          throw new Error(`Usuário com e-mail "${cleanEmail}" não encontrado na tabela profiles.`);
        }
      }

      if (this.currentUser && this.currentUser.id === targetUserId) {
        throw new Error('Você não pode excluir seu próprio usuário Master.');
      }

      // Exclui diretamente no Supabase via RPC delete_user_by_master
      const { error } = await this._client.rpc('delete_user_by_master', {
        target_user_id: targetUserId
      });

      if (error) {
        throw new Error(error.message || 'Erro ao excluir usuário no Supabase via delete_user_by_master.');
      }

      return true;
    }

    /**
     * Reenvia especificamente o e-mail de confirmação de cadastro (Confirm signup)
     * @param {string} email
     */
    async resendConfirmationEmail(email) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail) {
        throw new Error('Informe o e-mail para reenviar a confirmação.');
      }

      if (!this.isLiveConfigured) {
        return true;
      }

      const redirectUrl =
        (window.SUPABASE_CONFIG && typeof window.SUPABASE_CONFIG.getRedirectUrl === 'function')
          ? window.SUPABASE_CONFIG.getRedirectUrl()
          : (window.location.origin || 'https://gestao-contas-cartorio.vercel.app');

      const { error } = await this._client.auth.resend({
        type: 'signup',
        email: cleanEmail,
        options: { emailRedirectTo: redirectUrl }
      });

      if (error) {
        const msg = String(error.message || '');
        if (msg.toLowerCase().includes('rate limit') || (msg.toLowerCase().includes('after') && msg.toLowerCase().includes('seconds'))) {
          throw new Error('Aguarde 60 segundos antes de reenviar outro e-mail para este endereço.');
        }
        throw new Error(msg || 'Erro ao reenviar e-mail de confirmação.');
      }
      return true;
    }

    /**
     * Reenvia link de convite / redefinição de senha (também confirma o e-mail no Supabase)
     * @param {string} email
     */
    async resendInviteLink(email) {
      return this.sendPasswordReset(email);
    }

    /**
     * Verifica se o usuário autenticado possui uma permissão específica
     * @param {string} permission
     * @returns {boolean}
     */
    hasPermission(permission) {
      if (!this.currentProfile || this.currentProfile.ativo === false) {
        return false;
      }
      const role = this.normalizeRole(this.currentProfile.role);
      const perms = ROLE_PERMISSIONS[role];
      return Boolean(perms && perms.has(permission));
    }

    /**
     * Verifica se o usuário autenticado tem papel Master
     * @returns {boolean}
     */
    isMaster() {
      if (!this.currentProfile || this.currentProfile.ativo === false) return false;
      return this.normalizeRole(this.currentProfile.role) === 'master';
    }

    /**
     * Verifica se o usuário autenticado tem papel Operator
     * @returns {boolean}
     */
    isOperator() {
      if (!this.currentProfile || this.currentProfile.ativo === false) return false;
      return this.normalizeRole(this.currentProfile.role) === 'operator';
    }

    /**
     * Retorna o papel normalizado atual ('master' | 'operator' | null)
     */
    getRole() {
      if (!this.currentProfile) return null;
      return this.normalizeRole(this.currentProfile.role);
    }

    /**
     * Verifica se há usuário autenticado ativo
     */
    isAuthenticated() {
      return Boolean(this.currentUser && this.currentProfile && this.currentProfile.ativo !== false);
    }

    getProfile() {
      return this.currentProfile;
    }

    getCurrentProfile() {
      return this.currentProfile;
    }

    getCurrentUser() {
      return this.currentUser;
    }
  }

  window.AuthService = new AuthService();
})(window);
