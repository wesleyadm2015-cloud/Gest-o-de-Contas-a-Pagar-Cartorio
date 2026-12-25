/**
 * Sistema de Gerenciamento de Pagamento de Contas Diário
 * Configurações Gerais, Definições de Domínio e Helpers Globais
 */

(function (window) {
  'use strict';

  const AppConfig = {
    APP_NAME: '2º Oficial SJC',
    APP_TAGLINE: 'Registro de Imóveis, Títulos e Documentos e Civil de Pessoa Jurídica de São José dos Campos',
    STORAGE_KEY: 'contadiaria_bills_v1',
    SETTINGS_KEY: 'contadiaria_settings_v1',

    // Locais das Contas (Unidades / Filiais)
    LOCATIONS: {
      LD: { id: 'LD', label: 'LD' },
      CG: { id: 'LD', label: 'LD' }, // Compatibilidade reversa automática para registros legados
      REC: { id: 'REC', label: 'REC' },
      SE: { id: 'SE', label: 'SE' }
    },

    // Tipo / Classificação de Despesa (Fixa = F ou Variável = V)
    EXPENSE_TYPES: {
      fixa: {
        id: 'fixa',
        code: 'F',
        label: 'Fixa',
        shortLabel: 'F',
        icon: 'pin',
        color: '#059669',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
      },
      variavel: {
        id: 'variavel',
        code: 'V',
        label: 'Variável',
        shortLabel: 'V',
        icon: 'trending-up',
        color: '#d97706',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
      }
    },

    // Categorias de despesas
    CATEGORIES: {
      moradia: {
        id: 'moradia',
        label: 'Moradia',
        icon: 'home',
        color: '#3b82f6',
        badgeClass: 'bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800'
      },
      alimentacao: {
        id: 'alimentacao',
        label: 'Alimentação',
        icon: 'utensils',
        color: '#10b981',
        badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
      },
      fixas: {
        id: 'fixas',
        label: 'Fixas',
        icon: 'pin',
        color: '#6366f1',
        badgeClass: 'bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
      },
      variaveis: {
        id: 'variaveis',
        label: 'Variáveis',
        icon: 'trending-up',
        color: '#f59e0b',
        badgeClass: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
      },
      negocios: {
        id: 'negocios',
        label: 'Negócios',
        icon: 'briefcase',
        color: '#8b5cf6',
        badgeClass: 'bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800'
      },
      lazer: {
        id: 'lazer',
        label: 'Lazer',
        icon: 'gamepad-2',
        color: '#ec4899',
        badgeClass: 'bg-pink-100 text-pink-700 border-pink-200 dark:bg-pink-950/60 dark:text-pink-300 dark:border-pink-800'
      },
      transporte: {
        id: 'transporte',
        label: 'Transporte',
        icon: 'car',
        color: '#06b6d4',
        badgeClass: 'bg-cyan-100 text-cyan-700 border-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800'
      },
      saude: {
        id: 'saude',
        label: 'Saúde',
        icon: 'heart-pulse',
        color: '#f43f5e',
        badgeClass: 'bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
      },
      educacao: {
        id: 'educacao',
        label: 'Educação',
        icon: 'graduation-cap',
        color: '#eab308',
        badgeClass: 'bg-yellow-100 text-yellow-700 border-yellow-200 dark:bg-yellow-950/60 dark:text-yellow-300 dark:border-yellow-800'
      },
      outros: {
        id: 'outros',
        label: 'Outros',
        icon: 'tag',
        color: '#64748b',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
      }
    },

    // Métodos de Pagamento
    PAYMENT_METHODS: {
      boleto: { id: 'boleto', label: 'Boleto Bancário', icon: 'barcode' },
      pix: { id: 'pix', label: 'PIX', icon: 'zap' },
      cartao_credito: { id: 'cartao_credito', label: 'Cartão de Crédito', icon: 'credit-card' },
      debito_automatico: { id: 'debito_automatico', label: 'Débito Automático', icon: 'refresh-cw' },
      transferencia: { id: 'transferencia', label: 'Transferência Bancária', icon: 'arrow-right-left' },
      dinheiro: { id: 'dinheiro', label: 'Dinheiro', icon: 'banknote' }
    },

    // Status da Nota Fiscal (NF)
    INVOICE_STATUSES: {
      aguardando: {
        id: 'aguardando',
        label: 'Aguardando',
        icon: 'file-clock',
        color: '#f59e0b',
        badgeClass: 'bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
      },
      recebida: {
        id: 'recebida',
        label: 'Recebida',
        icon: 'file-check-2',
        color: '#10b981',
        badgeClass: 'bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
      }
    },

    // Status da Conta
    STATUSES: {
      pendente: {
        id: 'pendente',
        label: 'Aguardando Pagamento',
        badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
        dotClass: 'bg-amber-500'
      },
      pago: {
        id: 'pago',
        label: 'Pago',
        badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
        dotClass: 'bg-emerald-500'
      },
      atrasado: {
        id: 'atrasado',
        label: 'Atrasado',
        badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/60',
        dotClass: 'bg-rose-500 animate-pulse'
      }
    },

    // Perfis / Cargos de Usuários do Cartório (Master vs Operador)
    USER_ROLES: {
      master: {
        id: 'master',
        label: 'Master (Administrador)',
        shortLabel: 'Master',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
        icon: 'shield-alert'
      },
      operador: {
        id: 'operador',
        label: 'Operador',
        shortLabel: 'Operador',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
        icon: 'user'
      },
      operator: {
        id: 'operator',
        label: 'Operador',
        shortLabel: 'Operador',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
        icon: 'user'
      },
      // Aliases para compatibilidade legada
      admin: {
        id: 'master',
        label: 'Master (Administrador)',
        shortLabel: 'Master',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-800',
        icon: 'shield-alert'
      },
      financeiro: {
        id: 'operador',
        label: 'Operador',
        shortLabel: 'Operador',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/70 dark:text-sky-300 dark:border-sky-800',
        icon: 'user'
      }
    },

    // Tipos / Abrangências de Feriados
    HOLIDAY_TYPES: {
      municipal_sjc: {
        id: 'municipal_sjc',
        label: 'Municipal (SJC)',
        shortLabel: 'SJC',
        color: '#0284c7',
        badgeClass: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950 dark:text-sky-300 dark:border-sky-800'
      },
      estadual_sp: {
        id: 'estadual_sp',
        label: 'Estadual (SP)',
        shortLabel: 'Estadual SP',
        color: '#7c3aed',
        badgeClass: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950 dark:text-purple-300 dark:border-purple-800'
      },
      nacional: {
        id: 'nacional',
        label: 'Nacional',
        shortLabel: 'Nacional',
        color: '#059669',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300 dark:border-emerald-800'
      },
      bancario_cartorio: {
        id: 'bancario_cartorio',
        label: 'Bancário / Cartorário',
        shortLabel: 'Bancário',
        color: '#d97706',
        badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300 dark:border-amber-800'
      },
      facultativo: {
        id: 'facultativo',
        label: 'Ponto Facultativo',
        shortLabel: 'Facultativo',
        color: '#64748b',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
      }
    },

    // =========================================================================
    // PORTAL DO EXTRAJUDICIAL — TJSP (PLANO DE CONTAS OFICIAL DO PORTAL TJSP)
    // Referências: NSCGJ Cap. XIII, Provimento CNJ nº 149/2023 e Comunicado CG nº 43/2023
    // =========================================================================
    PORTAL_TJSP_GROUPS: {
      trabalhistas: {
        id: 'trabalhistas',
        code: '1',
        label: '1. Despesas Trabalhistas',
        shortLabel: 'Trabalhistas',
        badgeClass: 'bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800'
      },
      outras: {
        id: 'outras',
        code: '2',
        label: '2. Outras Despesas',
        shortLabel: 'Outras Despesas',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
      }
    },

    PORTAL_TJSP_RUBRICAS: [
      // Grupo 1 - Despesas Trabalhistas (1.01 a 1.17)
      { id: '1.01', group: 'trabalhistas', label: '1.01 - Salários' },
      { id: '1.02', group: 'trabalhistas', label: '1.02 - 13º Salário' },
      { id: '1.03', group: 'trabalhistas', label: '1.03 - Férias' },
      { id: '1.04', group: 'trabalhistas', label: '1.04 - FGTS' },
      { id: '1.05', group: 'trabalhistas', label: '1.05 - IAMSPE' },
      { id: '1.06', group: 'trabalhistas', label: '1.06 - INSS' },
      { id: '1.07', group: 'trabalhistas', label: '1.07 - Cart. Prev. Serv.' },
      { id: '1.08', group: 'trabalhistas', label: '1.08 - Imposto de Renda Retido na Fonte' },
      { id: '1.09', group: 'trabalhistas', label: '1.09 - Vale Transporte' },
      { id: '1.10', group: 'trabalhistas', label: '1.10 - Vale Refeição/Alimentação' },
      { id: '1.11', group: 'trabalhistas', label: '1.11 - Convênio Médico/Odontológico' },
      { id: '1.12', group: 'trabalhistas', label: '1.12 - Seguros de Vida e Previdência' },
      { id: '1.13', group: 'trabalhistas', label: '1.13 - Uniformes' },
      { id: '1.14', group: 'trabalhistas', label: '1.14 - Aperfeiçoamento Educacional' },
      { id: '1.15', group: 'trabalhistas', label: '1.15 - Medicina do Trabalho e Saúde Ocupacional' },
      { id: '1.16', group: 'trabalhistas', label: '1.16 - Estágio/Aprendiz' },
      { id: '1.17', group: 'trabalhistas', label: '1.17 - Verbas Rescisórias, FGTS e Indenizações' },
      // Grupo 2 - Outras Despesas (2.01 a 2.29)
      { id: '2.01', group: 'outras', label: '2.01 - Aluguel do Imóvel' },
      { id: '2.02', group: 'outras', label: '2.02 - Condomínio, IPTU, Taxas, Seguro Bem Móvel/Imóvel' },
      { id: '2.03', group: 'outras', label: '2.03 - Água, Energia, Gás, Telefone e Internet' },
      { id: '2.04', group: 'outras', label: '2.04 - Material de Consumo e Limpeza' },
      { id: '2.05', group: 'outras', label: '2.05 - Material Escritório e Suprimentos de Informática' },
      { id: '2.06', group: 'outras', label: '2.06 - Livros e Periódicos Técnicos' },
      { id: '2.07', group: 'outras', label: '2.07 - Aquisição Mobiliário, Computadores e Equipamentos' },
      { id: '2.08', group: 'outras', label: '2.08 - Locação de Bens Móveis, Mobiliário e Computadores' },
      { id: '2.09', group: 'outras', label: '2.09 - Assessoria Jurídica e Contábil e Consultorias' },
      { id: '2.10', group: 'outras', label: '2.10 - Custas e Despesas processuais' },
      { id: '2.11', group: 'outras', label: '2.11 - Serviços informática, Softwares e Tec. Informação' },
      { id: '2.12', group: 'outras', label: '2.12 - Conservação e Reforma do Imóvel' },
      { id: '2.13', group: 'outras', label: '2.13 - Conservação de Manutenção de Bens Móveis' },
      { id: '2.14', group: 'outras', label: '2.14 - Serviços Terceirizados (Segurança, Limpeza, Etc.)' },
      { id: '2.15', group: 'outras', label: '2.15 - Material Gráfico, Selos e Impressos' },
      { id: '2.16', group: 'outras', label: '2.16 - Postagem, Intimação e Publicação de Edital' },
      { id: '2.17', group: 'outras', label: '2.17 - Despesas locomoção para atender obrigações legais' },
      { id: '2.18', group: 'outras', label: '2.18 - Pagamentos a Entidades de Classe' },
      { id: '2.19', group: 'outras', label: '2.19 - Despesas de Custeio de Distribuição (Protesto)' },
      { id: '2.20', group: 'outras', label: '2.20 - Despesas de Custeio de Distribuição (RTDCPJ)' },
      { id: '2.21', group: 'outras', label: '2.21 - Congressos/Cursos - Aperf. Profiss. do Responsável' },
      { id: '2.22', group: 'outras', label: '2.22 - ISS (Valor desembolsado pelo Responsável)' },
      { id: '2.23', group: 'outras', label: '2.23 - Seguro de Responsabilidade Civil' },
      { id: '2.24', group: 'outras', label: '2.24 - Tarifas Bancárias' },
      { id: '2.25', group: 'outras', label: '2.25 - Repasse aos Juízes de Casamento (Diligência)' },
      { id: '2.26', group: 'outras', label: '2.26 - Repasse ao Ex-Titular ou Espólio (Protestos)' },
      { id: '2.27', group: 'outras', label: '2.27 - Repasse ao Ex-Titular ou Espólio (Atos Gratuitos)' },
      { id: '2.28', group: 'outras', label: '2.28 - Repasse ao FEDTJ (Protestos)' },
      { id: '2.29', group: 'outras', label: '2.29 - Repasse ao FEDTJ (Atos Gratuitos)' }
    ],

    PORTAL_TJSP_STATUSES: {
      pendente: {
        id: 'pendente',
        label: 'Pendente de Lançamento',
        shortLabel: 'Pendente',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
      },
      lancado: {
        id: 'lancado',
        label: 'Lançado no Portal TJSP',
        shortLabel: 'Lançado',
        badgeClass: 'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800'
      },
      conferido: {
        id: 'conferido',
        label: 'Conferido / Protocolado',
        shortLabel: 'Conferido',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
      }
    },

    suggestPortalRubrica(description = '', category = '') {
      const text = `${description} ${category}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (/(13|decimo)/.test(text)) return '1.02';
      if (/(ferias)/.test(text)) return '1.03';
      if (/(rescis|indeniz)/.test(text)) return '1.17';
      if (/(fgts)/.test(text)) return '1.04';
      if (/(iamspe)/.test(text)) return '1.05';
      if (/(inss|gps)/.test(text)) return '1.06';
      if (/(prev\.?\s*serv|cart\.?\s*prev)/.test(text)) return '1.07';
      if (/(irrf|imposto de renda|darf)/.test(text)) return '1.08';
      if (/(vale.?transporte|\bvt\b)/.test(text)) return '1.09';
      if (/(vale.?refeicao|vale.?alimentacao|\bvr\b|\bva\b|ticket|sodexo|alelo)/.test(text)) return '1.10';
      if (/(unimed|amil|sulamerica|bradesco saude|plano de saude|convenio|odonto|medico)/.test(text)) return '1.11';
      if (/(seguro de vida|previdencia)/.test(text)) return '1.12';
      if (/(uniforme)/.test(text)) return '1.13';
      if (/(aperfeicoamento educacional|educacional)/.test(text)) return '1.14';
      if (/(medicina do trabalho|saude ocupacional|pcmso|ppra|aso)/.test(text)) return '1.15';
      if (/(estagi|aprendiz|ciee)/.test(text)) return '1.16';
      if (/(salario|folha|holerite|escrevente|preposto|adiantamento)/.test(text)) return '1.01';
      if (/(aluguel)/.test(text)) return '2.01';
      if (/(condominio|iptu|taxa|alvara|seguro predial|seguro imovel)/.test(text)) return '2.02';
      if (/(agua|esgoto|sabesp|energia|luz|edp|cpfl|enel|eletric|gas|telefon|internet|fibra|vivo|claro|tim)/.test(text)) return '2.03';
      if (/(consumo|limpeza|copa|cafe|higiene)/.test(text)) return '2.04';
      if (/(papel|papelaria|toner|cartucho|escritorio|gimba|kalunga|suprimento)/.test(text)) return '2.05';
      if (/(livro|periodico|revista|doutrina)/.test(text)) return '2.06';
      if (/(aquisicao|mobiliario|movel|moveis|cadeira|mesa|notebook|computador|equipamento)/.test(text)) return '2.07';
      if (/(locacao|outsourcing|impressora)/.test(text)) return '2.08';
      if (/(contabil|contador|advogad|juridic|consultoria|assessoria|auditoria)/.test(text)) return '2.09';
      if (/(custa|processual|processuais)/.test(text)) return '2.10';
      if (/(sistema|software|licenca|siscart|microsoft|adobe|ti|informatica|suporte|nuvem|cloud|backup|heros)/.test(text)) return '2.11';
      if (/(reforma|obra|pintura|predial|conservacao.*imovel)/.test(text)) return '2.12';
      if (/(manutencao.*movel|manutencao.*equip|reparo|ar.?condicionado)/.test(text)) return '2.13';
      if (/(terceiriz|seguranca|vigilancia|alarme|monitoramento|portaria)/.test(text)) return '2.14';
      if (/(grafico|selo|impresso|encadernacao|carimbo)/.test(text)) return '2.15';
      if (/(correio|sedex|postagem|intimacao|edital|publicacao)/.test(text)) return '2.16';
      if (/(locomocao|motoboy|transporte|uber|estacionamento|combustivel)/.test(text)) return '2.17';
      if (/(anoreg|arisp|cnb|onr|entidade|classe|sindicato|associacao)/.test(text)) return '2.18';
      if (/(distribuicao.*protesto|custeio.*protesto)/.test(text)) return '2.19';
      if (/(rtdcpj|rtd)/.test(text)) return '2.20';
      if (/(congresso|curso|palestra|treinamento)/.test(text)) return '2.21';
      if (/(iss|issqn)/.test(text)) return '2.22';
      if (/(responsabilidade civil|seguro)/.test(text)) return '2.23';
      if (/(tarifa|banco|bancari|boleto|ted|doc|pix)/.test(text)) return '2.24';
      if (/(juiz.*casamento|diligencia)/.test(text)) return '2.25';
      if (/(ex.?titular|espolio).*(protesto)/.test(text)) return '2.26';
      if (/(ex.?titular|espolio)/.test(text)) return '2.27';
      if (/(fedtj).*(protesto)/.test(text)) return '2.28';
      if (/(fedtj)/.test(text)) return '2.29';
      return '2.05';
    },

    // Feriados Padrão Oficiais (São José dos Campos & Nacionais)
    DEFAULT_HOLIDAYS: [
      // 2025
      { id: 'hol_2025_01_01', date: '2025-01-01', name: 'Confraternização Universal (Ano Novo)', type: 'nacional' },
      { id: 'hol_2025_03_03', date: '2025-03-03', name: 'Carnaval (Segunda-feira)', type: 'bancario_cartorio' },
      { id: 'hol_2025_03_04', date: '2025-03-04', name: 'Carnaval (Terça-feira)', type: 'bancario_cartorio' },
      { id: 'hol_2025_03_05', date: '2025-03-05', name: 'Quarta-feira de Cinzas', type: 'facultativo' },
      { id: 'hol_2025_03_19', date: '2025-03-19', name: 'Dia de São José (Padroeiro de SJC)', type: 'municipal_sjc' },
      { id: 'hol_2025_04_18', date: '2025-04-18', name: 'Sexta-feira Santa (Paixão de Cristo)', type: 'nacional' },
      { id: 'hol_2025_04_21', date: '2025-04-21', name: 'Tiradentes', type: 'nacional' },
      { id: 'hol_2025_05_01', date: '2025-05-01', name: 'Dia do Trabalho', type: 'nacional' },
      { id: 'hol_2025_06_19', date: '2025-06-19', name: 'Corpus Christi', type: 'municipal_sjc' },
      { id: 'hol_2025_07_09', date: '2025-07-09', name: 'Revolução Constitucionalista de 1932', type: 'estadual_sp' },
      { id: 'hol_2025_07_27', date: '2025-07-27', name: 'Aniversário de São José dos Campos', type: 'municipal_sjc' },
      { id: 'hol_2025_09_07', date: '2025-09-07', name: 'Independência do Brasil', type: 'nacional' },
      { id: 'hol_2025_10_12', date: '2025-10-12', name: 'Nossa Senhora Aparecida', type: 'nacional' },
      { id: 'hol_2025_11_02', date: '2025-11-02', name: 'Finados', type: 'nacional' },
      { id: 'hol_2025_11_15', date: '2025-11-15', name: 'Proclamação da República', type: 'nacional' },
      { id: 'hol_2025_11_20', date: '2025-11-20', name: 'Dia Nacional de Zumbi e da Consciência Negra', type: 'nacional' },
      { id: 'hol_2025_12_25', date: '2025-12-25', name: 'Natal', type: 'nacional' },
      { id: 'hol_2025_12_31', date: '2025-12-31', name: 'Véspera de Ano Novo (Sem expediente bancário)', type: 'bancario_cartorio' },

      // 2026 (Ano Corrente)
      { id: 'hol_2026_01_01', date: '2026-01-01', name: 'Confraternização Universal (Ano Novo)', type: 'nacional' },
      { id: 'hol_2026_02_16', date: '2026-02-16', name: 'Carnaval (Segunda-feira)', type: 'bancario_cartorio' },
      { id: 'hol_2026_02_17', date: '2026-02-17', name: 'Carnaval (Terça-feira)', type: 'bancario_cartorio' },
      { id: 'hol_2026_02_18', date: '2026-02-18', name: 'Quarta-feira de Cinzas', type: 'facultativo' },
      { id: 'hol_2026_03_19', date: '2026-03-19', name: 'Dia de São José (Padroeiro de SJC)', type: 'municipal_sjc' },
      { id: 'hol_2026_04_03', date: '2026-04-03', name: 'Sexta-feira Santa (Paixão de Cristo)', type: 'nacional' },
      { id: 'hol_2026_04_21', date: '2026-04-21', name: 'Tiradentes', type: 'nacional' },
      { id: 'hol_2026_05_01', date: '2026-05-01', name: 'Dia do Trabalho', type: 'nacional' },
      { id: 'hol_2026_06_04', date: '2026-06-04', name: 'Corpus Christi', type: 'municipal_sjc' },
      { id: 'hol_2026_07_09', date: '2026-07-09', name: 'Revolução Constitucionalista de 1932', type: 'estadual_sp' },
      { id: 'hol_2026_07_27', date: '2026-07-27', name: 'Aniversário de São José dos Campos', type: 'municipal_sjc' },
      { id: 'hol_2026_09_07', date: '2026-09-07', name: 'Independência do Brasil', type: 'nacional' },
      { id: 'hol_2026_10_12', date: '2026-10-12', name: 'Nossa Senhora Aparecida', type: 'nacional' },
      { id: 'hol_2026_11_02', date: '2026-11-02', name: 'Finados', type: 'nacional' },
      { id: 'hol_2026_11_15', date: '2026-11-15', name: 'Proclamação da República', type: 'nacional' },
      { id: 'hol_2026_11_20', date: '2026-11-20', name: 'Dia Nacional de Zumbi e da Consciência Negra', type: 'nacional' },
      { id: 'hol_2026_12_25', date: '2026-12-25', name: 'Natal', type: 'nacional' },
      { id: 'hol_2026_12_31', date: '2026-12-31', name: 'Véspera de Ano Novo (Sem expediente bancário)', type: 'bancario_cartorio' },

      // 2027
      { id: 'hol_2027_01_01', date: '2027-01-01', name: 'Confraternização Universal (Ano Novo)', type: 'nacional' },
      { id: 'hol_2027_02_08', date: '2027-02-08', name: 'Carnaval (Segunda-feira)', type: 'bancario_cartorio' },
      { id: 'hol_2027_02_09', date: '2027-02-09', name: 'Carnaval (Terça-feira)', type: 'bancario_cartorio' },
      { id: 'hol_2027_02_10', date: '2027-02-10', name: 'Quarta-feira de Cinzas', type: 'facultativo' },
      { id: 'hol_2027_03_19', date: '2027-03-19', name: 'Dia de São José (Padroeiro de SJC)', type: 'municipal_sjc' },
      { id: 'hol_2027_03_26', date: '2027-03-26', name: 'Sexta-feira Santa (Paixão de Cristo)', type: 'nacional' },
      { id: 'hol_2027_04_21', date: '2027-04-21', name: 'Tiradentes', type: 'nacional' },
      { id: 'hol_2027_05_01', date: '2027-05-01', name: 'Dia do Trabalho', type: 'nacional' },
      { id: 'hol_2027_05_27', date: '2027-05-27', name: 'Corpus Christi', type: 'municipal_sjc' },
      { id: 'hol_2027_07_09', date: '2027-07-09', name: 'Revolução Constitucionalista de 1932', type: 'estadual_sp' },
      { id: 'hol_2027_07_27', date: '2027-07-27', name: 'Aniversário de São José dos Campos', type: 'municipal_sjc' },
      { id: 'hol_2027_09_07', date: '2027-09-07', name: 'Independência do Brasil', type: 'nacional' },
      { id: 'hol_2027_10_12', date: '2027-10-12', name: 'Nossa Senhora Aparecida', type: 'nacional' },
      { id: 'hol_2027_11_02', date: '2027-11-02', name: 'Finados', type: 'nacional' },
      { id: 'hol_2027_11_15', date: '2027-11-15', name: 'Proclamação da República', type: 'nacional' },
      { id: 'hol_2027_11_20', date: '2027-11-20', name: 'Dia Nacional de Zumbi e da Consciência Negra', type: 'nacional' },
      { id: 'hol_2027_12_25', date: '2027-12-25', name: 'Natal', type: 'nacional' },
      { id: 'hol_2027_12_31', date: '2027-12-31', name: 'Véspera de Ano Novo (Sem expediente bancário)', type: 'bancario_cartorio' }
    ],

    // Parâmetros de Feriados e Aviso Prévio de Vencimento
    HOLIDAY_PARAMS: {
      alertAdvanceBusinessDays: 2, // 1, 2, 3 ou 5 dias úteis de aviso prévio
      autoProrogateNonBusinessDays: true, // Prorroga vencimento em sáb/dom/feriados
      consideredTypes: ['municipal_sjc', 'estadual_sp', 'nacional', 'bancario_cartorio', 'facultativo'],
      autoShowDailyPopup: true // Exibe o lembrete diário em popup ao carregar a página
    },

    // Cache interno de feriados cadastrados (carregado dinamicamente)
    _holidaysCache: null,

    // Utilitários de formatação e datas
    utils: {
      /**
       * Formata número para moeda brasileira (R$)
       * @param {number} value
       * @returns {string}
       */
      formatBRL(value) {
        const num = Number(value) || 0;
        return new Intl.NumberFormat('pt-BR', {
          style: 'currency',
          currency: 'BRL',
          minimumFractionDigits: 2
        }).format(num);
      },

      /**
       * Formata data YYYY-MM-DD para DD/MM/YYYY
       * @param {string} dateString
       * @returns {string}
       */
      formatDate(dateString) {
        if (!dateString) return '-';
        // Divide sem timezone para evitar deslocamento de fuso horário
        const parts = dateString.split('-');
        if (parts.length === 3) {
          return `${parts[2]}/${parts[1]}/${parts[0]}`;
        }
        return dateString;
      },

      /**
       * Retorna string ISO YYYY-MM-DD de um objeto Date local
       * @param {Date} dateObj
       * @returns {string}
       */
      toISODateString(dateObj = new Date()) {
        const year = dateObj.getFullYear();
        const month = String(dateObj.getMonth() + 1).padStart(2, '0');
        const day = String(dateObj.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      },

      /**
       * Retorna rótulo amigável relativo à data de hoje considerando o vencimento efetivo e feriados
       * @param {string} dueDateStr
       * @param {string} status
       * @returns {{ text: string, type: 'today'|'overdue'|'upcoming'|'normal', isProrogated: boolean, holiday: Object|null }}
       */
      getRelativeDateInfo(dueDateStr, status) {
        if (!dueDateStr) return { text: '-', type: 'normal', isProrogated: false, holiday: null };

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const effectiveDue = this.getEffectiveBusinessDueDate(dueDateStr);
        effectiveDue.setHours(0, 0, 0, 0);

        const diffTime = effectiveDue.getTime() - today.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
        const bDaysDiff = this.getBusinessDaysDiff(this.toISODateString(today), this.toISODateString(effectiveDue));

        if (status === 'pago') {
          return { text: this.formatDate(dueDateStr), type: 'normal', isProrogated: false, holiday: null };
        }

        const isProrogated = this.toISODateString(effectiveDue) !== dueDateStr;
        const holiday = this.isHoliday(dueDateStr);

        if (diffDays === 0) {
          return {
            text: isProrogated ? 'Vence Hoje! (Prorrogado)' : 'Vence Hoje!',
            type: 'today',
            isProrogated,
            holiday
          };
        } else if (bDaysDiff === 1 && diffDays > 0) {
          return {
            text: isProrogated ? 'Vence Amanhã (Prorrogado)' : 'Vence Amanhã',
            type: 'upcoming',
            isProrogated,
            holiday
          };
        } else if (effectiveDue.getTime() < today.getTime()) {
          const pastDays = Math.abs(diffDays);
          return {
            text: pastDays === 1 ? 'Venceu Ontem' : `Atrasada há ${pastDays} dias`,
            type: 'overdue',
            isProrogated,
            holiday
          };
        } else if (bDaysDiff === 2) {
          return {
            text: isProrogated ? 'Vence em 2 dias úteis (Prorrogado)' : 'Vence em 2 dias úteis',
            type: 'upcoming',
            isProrogated,
            holiday
          };
        } else if (bDaysDiff <= 5 && bDaysDiff > 2) {
          return {
            text: `Vence em ${bDaysDiff} dias úteis`,
            type: 'upcoming',
            isProrogated,
            holiday
          };
        } else {
          return {
            text: this.formatDate(this.toISODateString(effectiveDue)),
            type: 'normal',
            isProrogated,
            holiday
          };
        }
      },

      /**
       * Define diretamente o cache em memória de feriados vindos de `public.holidays` (Supabase)
       * @param {Array<Object>} holidays
       * @returns {Array<Object>}
       */
      setHolidaysCache(holidays = []) {
        const safeList = Array.isArray(holidays) ? [...holidays] : [];
        window.AppConfig._holidaysCache = safeList;
        return safeList;
      },

      /**
       * Atualiza o cache em memória de feriados e parâmetros (priorizando dados do Supabase)
       * @param {Array<Object>|null} holidays
       * @returns {Array<Object>}
       */
      reloadHolidays(holidays = null) {
        try {
          // Só usa o espelho local se HOLIDAY_PARAMS ainda não tiver sido carregado do Supabase
          if (!window.AppConfig.HOLIDAY_PARAMS || typeof window.AppConfig.HOLIDAY_PARAMS !== 'object') {
            const rawParams = localStorage.getItem('contadiaria_holiday_params_v1');
            if (rawParams) {
              const parsedParams = JSON.parse(rawParams);
              if (parsedParams && typeof parsedParams === 'object') {
                window.AppConfig.HOLIDAY_PARAMS = parsedParams;
              }
            }
          }
        } catch (e) {
          console.warn('Erro ao carregar parâmetros de feriados:', e);
        }

        if (Array.isArray(holidays)) {
          window.AppConfig._holidaysCache = [...holidays];
          return window.AppConfig._holidaysCache;
        }
        if (window.StorageService && Array.isArray(window.StorageService._holidaysCache)) {
          window.AppConfig._holidaysCache = [...window.StorageService._holidaysCache];
          return window.AppConfig._holidaysCache;
        }
        if (!Array.isArray(window.AppConfig._holidaysCache)) {
          window.AppConfig._holidaysCache = [];
        }
        return window.AppConfig._holidaysCache;
      },

      /**
       * Retorna todos os feriados cadastrados em memória (carregados de `public.holidays` no Supabase)
       * @returns {Array<Object>}
       */
      getHolidays() {
        if (!Array.isArray(window.AppConfig._holidaysCache)) {
          return this.reloadHolidays();
        }
        return window.AppConfig._holidaysCache;
      },

      /**
       * Verifica se uma data específica é feriado cadastrado
       * @param {Date|string} dateVal
       * @returns {Object|null}
       */
      isHoliday(dateVal) {
        if (!dateVal) return null;
        let isoStr = '';
        if (typeof dateVal === 'string') {
          isoStr = dateVal.includes('T') ? dateVal.split('T')[0] : dateVal;
        } else if (dateVal instanceof Date) {
          isoStr = this.toISODateString(dateVal);
        }
        isoStr = (isoStr || '').trim();
        const holidays = this.getHolidays();
        return holidays.find((h) => String(h.holidayDate || h.holiday_date || h.date || '').trim() === isoStr) || null;
      },

      /**
       * Verifica se um dia é dia útil (não é sábado, não é domingo e não é feriado cadastrado)
       * Regra Cartorária: Qualquer feriado registrado no Cadastro de Feriados & Calendário Cartorário
       * NÃO é considerado dia útil para fins de vencimento e contagem de lembretes.
       * @param {Date|string} dateVal
       * @returns {boolean}
       */
      isBusinessDay(dateVal) {
        let d = typeof dateVal === 'string' ? new Date(dateVal.trim() + 'T00:00:00') : new Date(dateVal);
        d.setHours(0, 0, 0, 0);
        const day = d.getDay();
        if (day === 0 || day === 6) return false; // Sábado ou Domingo

        // Regra Cartorária Oficial: Se existe feriado cadastrado, esse dia NÃO é considerado dia útil!
        const hol = this.isHoliday(d);
        if (hol) {
          return false;
        }
        return true;
      },

      /**
       * Se a data cair em final de semana ou feriado, avança para o próximo dia útil bancário/cartorário
       * @param {Date|string} dateVal
       * @returns {Date}
       */
      getEffectiveBusinessDueDate(dateVal) {
        if (!dateVal) return new Date();
        const params = window.AppConfig.HOLIDAY_PARAMS || { autoProrogateNonBusinessDays: true };
        let d = typeof dateVal === 'string' ? new Date(dateVal + 'T00:00:00') : new Date(dateVal);
        d.setHours(0, 0, 0, 0);

        if (params.autoProrogateNonBusinessDays === false) {
          return d;
        }

        let maxLoop = 30; // Proteção contra loops infinitos
        while (!this.isBusinessDay(d) && maxLoop > 0) {
          d.setDate(d.getDate() + 1);
          maxLoop--;
        }
        return d;
      },

      /**
       * Adiciona N dias úteis a uma data (pula sábados, domingos e feriados cadastrados)
       * @param {Date|string} startDate
       * @param {number} businessDays
       * @returns {Date}
       */
      addBusinessDays(startDate, businessDays = 2) {
        let cur = typeof startDate === 'string' ? new Date(startDate + 'T00:00:00') : new Date(startDate);
        cur.setHours(0, 0, 0, 0);
        let added = 0;
        let maxLoop = 120; // Proteção contra loops infinitos
        while (added < businessDays && maxLoop > 0) {
          cur.setDate(cur.getDate() + 1);
          if (this.isBusinessDay(cur)) {
            added++;
          }
          maxLoop--;
        }
        return cur;
      },

      /**
       * Calcula a diferença em dias úteis entre duas datas (descontando fins de semana e feriados)
       * @param {Date|string} startDate
       * @param {Date|string} targetDate
       * @returns {number}
       */
      getBusinessDaysDiff(startDate, targetDate) {
        let cur = typeof startDate === 'string' ? new Date(startDate + 'T00:00:00') : new Date(startDate);
        cur.setHours(0, 0, 0, 0);
        let target = typeof targetDate === 'string' ? new Date(targetDate + 'T00:00:00') : new Date(targetDate);
        target.setHours(0, 0, 0, 0);

        if (cur.getTime() === target.getTime()) return 0;

        const isForward = target.getTime() > cur.getTime();
        const step = isForward ? 1 : -1;
        let count = 0;
        let maxLoop = 365;

        while ((isForward ? cur.getTime() < target.getTime() : cur.getTime() > target.getTime()) && maxLoop > 0) {
          cur.setDate(cur.getDate() + step);
          if (this.isBusinessDay(cur)) {
            count += step;
          }
          maxLoop--;
        }
        return count;
      },

      /**
       * Retorna o nome por extenso do dia da semana em Português
       * @param {string|Date} dateVal
       * @returns {string}
       */
      getDayOfWeekName(dateVal) {
        const d = typeof dateVal === 'string' ? new Date(dateVal + 'T00:00:00') : new Date(dateVal);
        const days = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
        return days[d.getDay()] || '';
      },

      /**
       * Gera estilo inline (fundo suave, borda e texto contrastado) a partir da cor hexadecimal da categoria
       * @param {string} hexColor
       * @returns {string}
       */
      getCategoryBadgeStyle(hexColor = '#059669') {
        const raw = String(hexColor || '#059669').trim();
        const clean = raw.replace('#', '');
        let r = 5;
        let g = 150;
        let b = 105;

        if (/^[0-9a-fA-F]{6}$/.test(clean)) {
          r = parseInt(clean.slice(0, 2), 16);
          g = parseInt(clean.slice(2, 4), 16);
          b = parseInt(clean.slice(4, 6), 16);
        } else if (/^[0-9a-fA-F]{3}$/.test(clean)) {
          r = parseInt(clean[0] + clean[0], 16);
          g = parseInt(clean[1] + clean[1], 16);
          b = parseInt(clean[2] + clean[2], 16);
        }

        const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
        const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        let textColor;

        if (isDark) {
          const tr = luminance < 0.45 ? Math.min(255, Math.round(r + (255 - r) * 0.45)) : r;
          const tg = luminance < 0.45 ? Math.min(255, Math.round(g + (255 - g) * 0.45)) : g;
          const tb = luminance < 0.45 ? Math.min(255, Math.round(b + (255 - b) * 0.45)) : b;
          textColor = `rgb(${tr}, ${tg}, ${tb})`;
        } else {
          const factor = luminance > 0.62 ? 0.65 : luminance > 0.48 ? 0.82 : 1;
          const tr = Math.round(r * factor);
          const tg = Math.round(g * factor);
          const tb = Math.round(b * factor);
          textColor = `rgb(${tr}, ${tg}, ${tb})`;
        }

        const bgAlpha = isDark ? 0.2 : 0.13;
        const borderAlpha = isDark ? 0.45 : 0.35;
        return `background-color: rgba(${r}, ${g}, ${b}, ${bgAlpha}); color: ${textColor}; border-color: rgba(${r}, ${g}, ${b}, ${borderAlpha});`;
      },

      /**
       * Formata um valor numérico (ex: 1250.5) para exibição em campo de entrada BRL ("1.250,50")
       * @param {number|string} value
       * @returns {string}
       */
      formatCurrencyInput(value) {
        if (value === '' || value === null || value === undefined) return '';
        const num = typeof value === 'number' ? value : this.parseCurrencyInput(value);
        if (!isFinite(num) || num <= 0) return '';
        return num.toLocaleString('pt-BR', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
      },

      /**
       * Formata dígitos digitados em tempo real (estilo caixa bancário, sem precisar digitar vírgula)
       * Ex: "1" -> "0,01" | "125" -> "1,25" | "12525" -> "125,25" | "100000" -> "1.000,00"
       * @param {string} rawText
       * @returns {string}
       */
      formatCurrencyFromDigits(rawText) {
        const digits = String(rawText || '').replace(/\D/g, '');
        if (!digits) return '';
        const limited = digits.slice(0, 14);
        const cents = parseInt(limited, 10);
        if (isNaN(cents)) return '';
        return (cents / 100).toLocaleString('pt-BR', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        });
      },

      /**
       * Converte valor monetário formatado em pt-BR ("1.250,50" ou "125,25") ou numérico para float
       * @param {string|number} rawValue
       * @returns {number}
       */
      parseCurrencyInput(rawValue) {
        if (typeof rawValue === 'number') return isFinite(rawValue) ? rawValue : 0;
        const str = String(rawValue || '').replace(/R\$/gi, '').replace(/\s+/g, '').trim();
        if (!str) return 0;
        if (str.includes(',')) {
          const normalized = str.replace(/\./g, '').replace(',', '.');
          const parsed = parseFloat(normalized);
          return isNaN(parsed) ? 0 : parsed;
        }
        if (/^\d{1,3}(\.\d{3})+$/.test(str)) {
          const parsed = parseFloat(str.replace(/\./g, ''));
          return isNaN(parsed) ? 0 : parsed;
        }
        const parsed = parseFloat(str);
        return isNaN(parsed) ? 0 : parsed;
      },

      /**
       * Gera ID único
       */
      generateId() {
        return 'bill_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
      }
    }
  };

  window.AppConfig = AppConfig;
})(window);
