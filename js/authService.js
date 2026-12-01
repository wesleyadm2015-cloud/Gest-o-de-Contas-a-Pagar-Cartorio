/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário - 2º Oficial SJC
 * Serviço de Autenticação e Controle de Acesso (AuthService)
 * Integração com Supabase Auth e Tabela public.profiles
 */

(function (window) {
  'use strict';

  class AuthService {
    constructor() {
      this.currentUser = null;
      this.currentProfile = null;
      this.isRecoveryMode = false;
      this.authChangeListeners = [];
    }

    /**
     * Retorna o cliente Supabase instanciado
     * @private
     */
    get _client() {
      return window.supabaseClient;
    }

    /**
     * Verifica se o Supabase está com credenciais reais configuradas
     */
    get isLiveConfigured() {
      return window.SUPABASE_CONFIG && window.SUPABASE_CONFIG.isConfigured();
    }

    /**
     * Inicializa o serviço de autenticação, escuta mudanças de estado e valida a sessão
     * @param {Object} callbacks { onAuthenticated, onUnauthenticated, onPasswordRecovery }
     */
    async init(callbacks = {}) {
      const { onAuthenticated, onUnauthenticated, onPasswordRecovery } = callbacks;

      // 1. Detecção de modo de recuperação de senha pela URL (quando o convidado clica no e-mail)
      const hash = window.location.hash || '';
      if (hash.includes('type=recovery') || hash.includes('access_token=')) {
        this.isRecoveryMode = true;
      }

      // 2. Se o Supabase estiver configurado com credenciais reais
      if (this.isLiveConfigured && this._client) {
        // Escuta eventos de autenticação do Supabase
        this._client.auth.onAuthStateChange(async (event, session) => {
          console.log('[AuthService] Evento Supabase Auth:', event);

          if (event === 'PASSWORD_RECOVERY') {
            this.isRecoveryMode = true;
            this.currentUser = session?.user || null;
            if (typeof onPasswordRecovery === 'function') {
              onPasswordRecovery(this.currentUser);
            }
            return;
          }

          if (event === 'SIGNED_IN' && session?.user) {
            this.currentUser = session.user;
            await this._loadUserProfile(session.user.id);

            // Validação de conta ativa
            if (this.currentProfile && this.currentProfile.ativo === false) {
              await this.logout();
              if (window.UIManager) {
                window.UIManager.showToast('Seu acesso está inativo. Entre em contato com o administrador Master.', 'error', 5000);
              }
              if (typeof onUnauthenticated === 'function') onUnauthenticated();
              return;
            }

            if (!this.isRecoveryMode && typeof onAuthenticated === 'function') {
              onAuthenticated(this.currentUser, this.currentProfile);
            }
          } else if (event === 'SIGNED_OUT') {
            this.currentUser = null;
            this.currentProfile = null;
            this.isRecoveryMode = false;
            if (typeof onUnauthenticated === 'function') {
              onUnauthenticated();
            }
          }
        });

        // Verificação da sessão ativa existente
        try {
          const { data: { session }, error } = await this._client.auth.getSession();
          if (error) throw error;

          if (this.isRecoveryMode) {
            if (typeof onPasswordRecovery === 'function') {
              onPasswordRecovery(session?.user || null);
            }
            return;
          }

          if (session && session.user) {
            this.currentUser = session.user;
            await this._loadUserProfile(session.user.id);

            if (this.currentProfile && this.currentProfile.ativo === false) {
              await this.logout();
              if (typeof onUnauthenticated === 'function') onUnauthenticated();
              return;
            }

            if (typeof onAuthenticated === 'function') {
              onAuthenticated(this.currentUser, this.currentProfile);
            }
          } else {
            if (typeof onUnauthenticated === 'function') {
              onUnauthenticated();
            }
          }
        } catch (err) {
          console.error('[AuthService] Erro ao obter sessão inicial:', err);
          if (typeof onUnauthenticated === 'function') onUnauthenticated();
        }
      } else {
        // Modo Local/Demonstração (caso o usuário ainda não tenha colado a URL e Anon Key do Supabase)
        this._initDemoMode(callbacks);
      }
    }

    /**
     * Inicialização em modo demonstração local seguro (quando Supabase não configurado)
     * @private
     */
    _initDemoMode(callbacks) {
      console.warn('[AuthService] Executando em modo de pré-visualização local. Configure o Supabase para segurança total.');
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
      } else {
        if (typeof callbacks.onUnauthenticated === 'function') {
          callbacks.onUnauthenticated();
        }
      }
    }

    /**
     * Carrega o perfil do usuário na tabela public.profiles
     * @private
     * @param {string} userId
     */
    async _loadUserProfile(userId) {
      if (!this._client) return null;

      try {
        const { data, error } = await this._client
          .from('profiles')
          .select('*')
          .eq('id', userId)
          .single();

        if (error) {
          console.warn('[AuthService] Perfil não localizado na tabela profiles. Criando perfil padrão...', error);
          // Fallback: se o perfil ainda não foi criado pela trigger, cria ou usa metadados
          const meta = this.currentUser?.user_metadata || {};
          const fallbackProfile = {
            id: userId,
            nome: meta.nome || (this.currentUser?.email ? this.currentUser.email.split('@')[0] : 'Usuário'),
            email: this.currentUser?.email || '',
            role: meta.role || 'operador',
            ativo: true,
            created_at: new Date().toISOString()
          };
          this.currentProfile = fallbackProfile;
          return fallbackProfile;
        }

        this.currentProfile = data;
        return data;
      } catch (err) {
        console.error('[AuthService] Falha ao carregar perfil:', err);
        return null;
      }
    }

    /**
     * Realiza o login com E-mail e Senha
     * @param {string} email
     * @param {string} password
     * @returns {Promise<{user: Object, profile: Object}>}
     */
    async login(email, password) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanPass = String(password || '').trim();

      if (!cleanEmail || !cleanPass) {
        throw new Error('Por favor, informe seu e-mail institucional e senha.');
      }

      // Se Supabase real configurado
      if (this.isLiveConfigured && this._client) {
        const { data, error } = await this._client.auth.signInWithPassword({
          email: cleanEmail,
          password: cleanPass
        });

        if (error) {
          if (error.message.includes('Invalid login credentials')) {
            throw new Error('E-mail ou senha incorretos. Verifique suas credenciais.');
          } else if (error.message.includes('Email not confirmed')) {
            throw new Error('E-mail ainda não confirmado. Verifique sua caixa de entrada.');
          }
          throw new Error(error.message || 'Erro ao realizar login.');
        }

        if (!data.user) {
          throw new Error('Não foi possível autenticar o usuário.');
        }

        this.currentUser = data.user;
        const profile = await this._loadUserProfile(data.user.id);

        if (profile && profile.ativo === false) {
          await this.logout();
          throw new Error('Seu acesso está inativo no sistema. Contate o administrador Master.');
        }

        return { user: data.user, profile: this.currentProfile };
      } else {
        // Fallback Demo Login
        return this._loginDemo(cleanEmail, cleanPass);
      }
    }

    /**
     * Fallback Demo Login para testes sem chaves configuradas
     * @private
     */
    _loginDemo(email, password) {
      // Reconhece master padrão de demonstração
      const isMaster = email.includes('admin') || email.includes('master') || email.includes('wesley');
      const mockUser = {
        id: 'usr_demo_' + Date.now().toString(36),
        email: email,
        user_metadata: { nome: isMaster ? 'Wesley Paranhos (Master)' : 'Operador do Cartório' }
      };
      const mockProfile = {
        id: mockUser.id,
        nome: isMaster ? 'Wesley Paranhos' : 'Operador do Cartório',
        email: email,
        role: isMaster ? 'master' : 'operador',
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
     * Encerra a sessão ativa com segurança
     */
    async logout() {
      try {
        if (this.isLiveConfigured && this._client) {
          await this._client.auth.signOut();
        }
      } catch (err) {
        console.warn('[AuthService] Erro ao encerrar sessão no Supabase:', err);
      } finally {
        this.currentUser = null;
        this.currentProfile = null;
        this.isRecoveryMode = false;
        localStorage.removeItem('contadiaria_demo_auth_user');
        localStorage.removeItem('contadiaria_demo_auth_profile');

        // Limpa tokens do hash da URL
        if (window.location.hash) {
          history.replaceState(null, null, window.location.pathname + window.location.search);
        }
      }
    }

    /**
     * Envia link de redefinição de senha para o e-mail informado
     * @param {string} email
     */
    async sendPasswordReset(email) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail) {
        throw new Error('Informe o e-mail para receber as instruções de redefinição.');
      }

      if (this.isLiveConfigured && this._client) {
        const redirectUrl = window.location.origin + window.location.pathname;
        const { error } = await this._client.auth.resetPasswordForEmail(cleanEmail, {
          redirectTo: redirectUrl
        });

        if (error) {
          throw new Error(error.message || 'Erro ao enviar e-mail de redefinição.');
        }
        return true;
      } else {
        // Simulação Demo
        return new Promise((resolve) => setTimeout(resolve, 800));
      }
    }

    /**
     * Atualiza a senha do usuário atualmente autenticado (usado na criação/redefinição de senha)
     * @param {string} newPassword
     */
    async updatePassword(newPassword) {
      const cleanPass = String(newPassword || '').trim();
      if (!cleanPass || cleanPass.length < 6) {
        throw new Error('A nova senha deve ter no mínimo 6 caracteres.');
      }

      if (this.isLiveConfigured && this._client) {
        const { data, error } = await this._client.auth.updateUser({
          password: cleanPass
        });

        if (error) {
          throw new Error(error.message || 'Falha ao atualizar senha.');
        }

        this.isRecoveryMode = false;
        if (window.location.hash) {
          history.replaceState(null, null, window.location.pathname + window.location.search);
        }

        if (data && data.user) {
          this.currentUser = data.user;
          await this._loadUserProfile(data.user.id);
        }

        return true;
      } else {
        this.isRecoveryMode = false;
        return true;
      }
    }

    /**
     * Cadastra um novo usuário e envia o convite com link por e-mail para ele definir a senha
     * EXCLUSIVO PARA O PAPEL MASTER
     * @param {Object} param0 { nome, email, role }
     */
    async inviteUser({ nome, email, role = 'operador' }) {
      if (!this.isMaster()) {
        throw new Error('Acesso negado: Apenas administradores com papel Master podem convidar novos usuários.');
      }

      const cleanNome = String(nome || '').trim();
      const cleanEmail = String(email || '').trim().toLowerCase();
      const cleanRole = role === 'master' ? 'master' : 'operador';

      if (!cleanNome) throw new Error('Por favor, informe o nome completo do usuário.');
      if (!cleanEmail || !cleanEmail.includes('@')) throw new Error('Por favor, informe um endereço de e-mail válido.');

      if (this.isLiveConfigured && this._client) {
        // Gera senha temporária de alta entropia para criação inicial segura no Supabase
        const tempPassword = 'Auth_' + Math.random().toString(36).substring(2) + Date.now().toString(36) + '!#A1';
        const redirectUrl = window.location.origin + window.location.pathname;

        // 1. Cria o usuário no Auth informando metadados de nome e role
        const { data: signUpData, error: signUpError } = await this._client.auth.signUp({
          email: cleanEmail,
          password: tempPassword,
          options: {
            data: {
              nome: cleanNome,
              role: cleanRole
            }
          }
        });

        if (signUpError) {
          // Se o usuário já existir no auth, dispara o resetPassword para redefinição/convite
          if (signUpError.message.includes('already registered') || signUpError.message.includes('already exists')) {
            await this._client.auth.resetPasswordForEmail(cleanEmail, { redirectTo: redirectUrl });
            // Garante que o perfil está atualizado
            await this._client.from('profiles').upsert({
              nome: cleanNome,
              email: cleanEmail,
              role: cleanRole,
              ativo: true
            }, { onConflict: 'email' });
            return { email: cleanEmail, nome: cleanNome, role: cleanRole, resent: true };
          }
          throw new Error(signUpError.message || 'Erro ao registrar usuário no Supabase.');
        }

        // 2. Dispara imediatamente o e-mail de redefinição / criação da própria senha com redirectTo
        try {
          await this._client.auth.resetPasswordForEmail(cleanEmail, {
            redirectTo: redirectUrl
          });
        } catch (mailErr) {
          console.warn('[AuthService] Aviso ao enviar link de redefinição:', mailErr);
        }

        // 3. Garante que a linha em public.profiles exista com os dados corretos
        if (signUpData?.user?.id) {
          await this._client.from('profiles').upsert({
            id: signUpData.user.id,
            nome: cleanNome,
            email: cleanEmail,
            role: cleanRole,
            ativo: true
          });
        }

        return { email: cleanEmail, nome: cleanNome, role: cleanRole, user: signUpData.user };
      } else {
        // Mock local
        const mockNew = {
          id: 'usr_' + Date.now().toString(36),
          nome: cleanNome,
          email: cleanEmail,
          role: cleanRole,
          ativo: true,
          created_at: new Date().toISOString()
        };
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        const list = raw ? JSON.parse(raw) : [];
        list.push(mockNew);
        localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        return mockNew;
      }
    }

    /**
     * Lista todos os perfis de usuários cadastrados
     * Apenas o Master tem permissão pelas regras de RLS
     */
    async listUsers() {
      if (!this.isMaster()) {
        return [];
      }

      if (this.isLiveConfigured && this._client) {
        const { data, error } = await this._client
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: false });

        if (error) {
          console.error('[AuthService] Erro ao listar perfis:', error);
          throw new Error('Falha ao carregar lista de usuários do Supabase.');
        }

        return data || [];
      } else {
        // Mock demo
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        let list = raw ? JSON.parse(raw) : null;
        if (!list || list.length === 0) {
          list = [
            {
              id: 'usr_master_demo',
              nome: 'Wesley Paranhos',
              email: 'wesley@2oficialsjc.com.br',
              role: 'master',
              ativo: true,
              created_at: new Date(Date.now() - 3600000 * 24 * 30).toISOString()
            },
            {
              id: 'usr_op_demo',
              nome: 'Equipe Financeira',
              email: 'financeiro@2oficialsjc.com.br',
              role: 'operador',
              ativo: true,
              created_at: new Date(Date.now() - 3600000 * 24 * 10).toISOString()
            }
          ];
          localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        }
        return list;
      }
    }

    /**
     * Atualiza dados de um perfil de usuário (nome, role, status)
     * @param {string} userId
     * @param {Object} data { nome, role, ativo }
     */
    async updateProfile(userId, { nome, role, ativo }) {
      if (!this.isMaster()) {
        throw new Error('Apenas o administrador Master pode atualizar dados de usuários.');
      }

      const cleanNome = String(nome || '').trim();
      const cleanRole = role === 'master' ? 'master' : 'operador';
      const cleanAtivo = ativo !== false;

      if (this.isLiveConfigured && this._client) {
        const { data, error } = await this._client
          .from('profiles')
          .update({
            nome: cleanNome,
            role: cleanRole,
            ativo: cleanAtivo
          })
          .eq('id', userId)
          .select()
          .single();

        if (error) {
          throw new Error(error.message || 'Erro ao atualizar perfil.');
        }

        // Se estiver atualizando o próprio usuário logado, reflete no currentProfile
        if (this.currentUser && this.currentUser.id === userId) {
          this.currentProfile = { ...this.currentProfile, nome: cleanNome, role: cleanRole, ativo: cleanAtivo };
        }

        return data;
      } else {
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        const list = raw ? JSON.parse(raw) : [];
        const item = list.find((u) => u.id === userId);
        if (item) {
          item.nome = cleanNome;
          item.role = cleanRole;
          item.ativo = cleanAtivo;
          localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        }
        if (this.currentUser && this.currentUser.id === userId) {
          this.currentProfile = { ...this.currentProfile, nome: cleanNome, role: cleanRole, ativo: cleanAtivo };
        }
        return item;
      }
    }

    /**
     * Alterna o status ativo/inativo de um usuário
     * @param {string} userId
     * @param {boolean} novoAtivo
     */
    async toggleUserStatus(userId, novoAtivo) {
      if (!this.isMaster()) {
        throw new Error('Apenas o administrador Master pode alterar o status de acesso.');
      }

      if (this.currentUser && this.currentUser.id === userId && !novoAtivo) {
        throw new Error('Você não pode inativar seu próprio acesso Master.');
      }

      if (this.isLiveConfigured && this._client) {
        const { error } = await this._client
          .from('profiles')
          .update({ ativo: novoAtivo, updated_at: new Date().toISOString() })
          .eq('id', userId);

        if (error) throw new Error(error.message || 'Erro ao atualizar status do usuário.');
        return true;
      } else {
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        const list = raw ? JSON.parse(raw) : [];
        const item = list.find((u) => u.id === userId);
        if (item) {
          item.ativo = novoAtivo;
          localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        }
        return true;
      }
    }

    /**
     * Remove um usuário (Exclusivo Master)
     * @param {string} userId
     */
    async deleteUser(userId) {
      if (!this.isMaster()) {
        throw new Error('Apenas o administrador Master pode excluir usuários.');
      }

      if (this.currentUser && this.currentUser.id === userId) {
        throw new Error('Você não pode excluir seu próprio usuário Master.');
      }

      if (this.isLiveConfigured && this._client) {
        const { error } = await this._client
          .from('profiles')
          .delete()
          .eq('id', userId);

        if (error) throw new Error(error.message || 'Erro ao remover usuário.');
        return true;
      } else {
        const raw = localStorage.getItem('contadiaria_demo_profiles_v1');
        let list = raw ? JSON.parse(raw) : [];
        list = list.filter((u) => u.id !== userId);
        localStorage.setItem('contadiaria_demo_profiles_v1', JSON.stringify(list));
        return true;
      }
    }

    /**
     * Reenvia link de convite / definição de senha para um usuário já existente
     * @param {string} email
     */
    async resendInviteLink(email) {
      return this.sendPasswordReset(email);
    }

    /**
     * Verifica se o usuário atual é Master
     * @returns {boolean}
     */
    isMaster() {
      if (!this.currentProfile) return false;
      return this.currentProfile.role === 'master';
    }

    /**
     * Retorna o perfil completo do usuário logado
     */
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
