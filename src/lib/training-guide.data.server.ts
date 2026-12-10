/**
 * Conteúdo restrito do POP operacional.
 * Este módulo é importado apenas pelo handler server-side e não deve ser
 * importado diretamente por componentes ou rotas do navegador.
 */
export const restrictedTrainingGuide = [
  {
    id: "inicio",
    label: "Visão geral",
    eyebrow: "Comece aqui",
    title: "O fluxo operacional em um só lugar",
    description: "Uma leitura rápida para orientar o dia a dia, do acesso à conferência final.",
    icon: "sparkles",
    accent: "#1769D1",
    steps: [
      ["Entrar", "Confira seu perfil, base e permissões antes de iniciar."],
      ["Organizar", "Crie, receba ou filtre as OS que fazem parte da sua operação."],
      ["Executar", "Registre checklist, peças, fotos, observações e assinatura."],
      ["Concluir", "Escolha o status correto e confirme que a sincronização terminou."],
    ],
    checklist: [
      "Use sempre a mesma sessão autenticada durante o atendimento.",
      "Acompanhe o indicador de sincronização antes de fechar a tela.",
      "Em caso de dúvida, consulte o módulo correspondente antes de repetir um lançamento.",
    ],
    tip: "O sistema foi organizado para que cada alteração operacional seja gravada como uma ação individual, preservando histórico e rastreabilidade.",
  },
  {
    id: "dbs-control",
    label: "DBS CONTROL",
    eyebrow: "Ordens de serviço",
    title: "Emitir, despachar e concluir OS com segurança",
    description: "Procedimento padrão para administração, despacho e execução em campo.",
    icon: "wrench",
    accent: "#0284C7",
    steps: [
      ["Emitir", "Selecione o cliente da base correta e apenas os equipamentos necessários."],
      ["Atribuir", "Escolha o técnico responsável e confirme o tipo de atendimento."],
      ["Executar", "Preencha o checklist por etapas, registre evidências e colha o aceite."],
      [
        "Classificar",
        "Use Concluída, Concluída com pendência, Aguardando peça, Aguardando aprovação, Retorno necessário ou Cancelada.",
      ],
    ],
    checklist: [
      "O colaborador só deve visualizar clientes vinculados à sua base operacional.",
      "A opção Equipamento identifica o ativo atendido; local de atendimento não é um segundo cadastro de equipamento.",
      "Ao concluir, informe observações, peças, fotos, geolocalização e assinatura quando aplicável.",
      "Para abrir a rota do cliente, toque no endereço e escolha o aplicativo de navegação do aparelho.",
    ],
    tip: "Uma OS concluída não deve voltar para aberta após a reconexão. Se houver conflito, revise a versão mais recente e preserve o preenchimento local.",
  },
  {
    id: "rh",
    label: "RH e ponto",
    eyebrow: "Pessoas e jornada",
    title: "Corrigir ponto sem perder o histórico",
    description: "Rotina de conferência, correção e exportação do ponto eletrônico.",
    icon: "users",
    accent: "#0F766E",
    steps: [
      ["Conferir", "Revise as marcações do colaborador e o fuso da unidade."],
      ["Corrigir", "Informe o horário corrigido e uma justificativa objetiva."],
      ["Aprovar", "Mantenha o registro original, a alteração e o responsável pela aprovação."],
      ["Exportar", "Gere PDF ou CSV depois de confirmar que a tela e o relatório estão iguais."],
    ],
    checklist: [
      "Jornadas que atravessam a meia-noite devem ser conferidas pelo dia operacional correto.",
      "Até quatro marcações diárias podem ser auditadas sem apagar a marcação original.",
      "Use a justificativa da correção para facilitar a auditoria futura.",
    ],
    tip: "Correção de ponto é uma nova informação de auditoria, não uma substituição silenciosa do registro original.",
  },
  {
    id: "financeiro",
    label: "Financeiro",
    eyebrow: "DBS TREASURY",
    title: "Lançamentos com dupla entrada",
    description: "Referência rápida para registrar, conferir e acompanhar o módulo financeiro.",
    icon: "landmark",
    accent: "#7C3AED",
    steps: [
      ["Preparar", "Confirme conta, competência, descrição e valor do lançamento."],
      ["Lançar", "Registre as partidas de débito e crédito pela estrutura relacional do Ledger."],
      ["Conferir", "O total de débitos e créditos deve fechar em zero antes da confirmação."],
      ["Acompanhar", "Verifique o evento na Outbox e a atualização do saldo após o commit."],
    ],
    checklist: [
      "Use a competência do fato gerador, não apenas a data de pagamento.",
      "Em uma falha de rede, repita com a mesma idempotency key; não crie outro lançamento.",
      "Snapshots antigos são referência histórica; novos lançamentos seguem pelo Ledger relacional.",
    ],
    tip: "Se a confirmação não aparecer, pare e consulte o estado do lançamento. Repetir várias vezes pode dificultar a conciliação.",
  },
  {
    id: "cadastros",
    label: "Usuários e clientes",
    eyebrow: "Cadastro e permissões",
    title: "Cadastrar cliente ou colaborador com o vínculo correto",
    description:
      "Roteiro completo para criar o acesso, registrar a pessoa e liberar somente o escopo necessário.",
    icon: "book-open",
    accent: "#0891B2",
    steps: [
      [
        "Preparar",
        "Confirme se você está usando um acesso SUPER_ADMIN e reúna nome, e-mail, documento, empresa e unidade.",
      ],
      [
        "Cadastrar cliente",
        "Use Admin → Usuários vinculados → + Novo Acesso. Escolha Cliente e vincule uma empresa existente ou crie uma nova.",
      ],
      [
        "Cadastrar colaborador",
        "Registre primeiro a pessoa em RH → Funcionários → Novo funcionário; depois crie o login com o papel Colaborador.",
      ],
      [
        "Definir escopo",
        "No cadastro do funcionário, selecione a Base DBS, vincule os clientes da base e marque Permitir emitir OS quando autorizado.",
      ],
      [
        "Vincular login",
        "Em Acesso do funcionário, selecione o login COLABORADOR criado em Usuários vinculados e confirme o vínculo.",
      ],
      [
        "Validar",
        "Faça um teste de entrada, confira o nome/base e valide que o usuário enxerga somente os clientes autorizados.",
      ],
    ],
    details: [
      {
        title: "A · Usuário de cliente / gestor",
        bullets: [
          "Abra o Painel Administrativo e entre em Usuários vinculados.",
          "Clique em + Novo Acesso e preencha Nome completo, E-mail, CPF opcional, Papel e Senha temporária.",
          "Para uma empresa que já existe, escolha Vincular a uma Rede/Empresa já existente e selecione Empresa e Unidade / Loja.",
          "Para uma empresa nova, escolha Cliente Novo, informe Nome da Empresa/Cliente, CNPJ e, se necessário, Nome da Unidade.",
          "Use Cliente para acesso de cliente, Gestor de conta para o responsável da rede e Gestor regional para o escopo regional.",
          "Clique em Criar Acesso, copie as credenciais exibidas uma única vez e entregue por canal seguro.",
        ],
      },
      {
        title: "B · Cadastro mestre do colaborador",
        bullets: [
          "Entre em Admin → RH → Funcionários e clique em Novo funcionário.",
          "Preencha Nome completo e Unidade / setor; depois complete CPF, telefone, cargo, admissão, jornada, salário e observações conforme a necessidade do RH.",
          "A ficha mestre alimenta ponto, DP, folha, benefícios e o vínculo operacional do DBS CONTROL.",
          "Salve o funcionário antes de liberar o acesso. Não use apenas um login solto sem cadastro RH.",
          "Se o colaborador já existir, edite o registro em vez de criar uma segunda ficha; isso evita duplicidade de histórico e de ponto.",
        ],
      },
      {
        title: "C · Login e permissão de emissão de OS",
        bullets: [
          "Em Usuários vinculados → + Novo Acesso, escolha o papel Colaborador, informe nome, e-mail e senha temporária e crie o login.",
          "Volte ao RH → Funcionários, abra Acesso do funcionário e selecione o login criado em Usuários vinculados.",
          "Marque Acesso à Folha de Ponto se ele usará o ponto e Liberar DBS CONTROL para habilitar o módulo de OS.",
          "No cadastro do funcionário, selecione uma Base operacional ativa. Sem base ativa, a emissão de OS permanece bloqueada.",
          "Marque Permitir emitir OS somente quando necessário. Essa permissão força o colaborador como responsável e limita os clientes à base.",
        ],
      },
      {
        title: "D · Base, clientes e conferência",
        bullets: [
          "No RH → Funcionários → Bases DBS, crie a base com nome e código opcional.",
          "Selecione quantos clientes forem necessários, filtre por nome/CNPJ e clique em Salvar base e vínculos.",
          "A base precisa estar ativa e os clientes precisam existir no cadastro relacional do DBS CONTROL.",
          "Para cadastrar o cliente operacional usado na OS, abra DBS CONTROL → Clientes e informe Razão Social/Nome, CNPJ/CPF, Endereço Completo e Pessoa de Contato.",
          "Depois de vincular a base, teste o login do colaborador: o menu deve mostrar Emitir OS e o seletor deve listar somente clientes daquela base.",
        ],
      },
      {
        title: "E · Segurança e manutenção",
        bullets: [
          "Nunca coloque senha, chave de integração ou credencial em observações, planilhas ou mensagens públicas.",
          "Entregue a senha temporária por canal seguro e peça a troca no primeiro acesso quando essa política estiver habilitada.",
          "Para alterar empresa, unidade ou papel, edite o usuário e registre a mudança; não crie outro login para contornar uma configuração.",
          "Para suspender, bloqueie o acesso ou inative o vínculo. O histórico de OS, ponto e auditoria deve permanecer preservado.",
          "Após qualquer mudança, saia e entre novamente no aparelho para renovar permissões e limpar o cache de sessão.",
        ],
      },
    ],
    checklist: [
      "Nome e e-mail não podem pertencer a outro acesso ativo sem uma decisão administrativa.",
      "Cliente de portal, cliente operacional e empresa/unidade são vínculos diferentes; confira cada um no módulo correto.",
      "Colaborador emissor precisa de: ficha RH ativa, login COLABORADOR, vínculo de acesso, DBS CONTROL liberado, base ativa e clientes vinculados.",
      "Faça um teste real de login e emissão antes de entregar o aparelho para o campo.",
      "Se o menu não aparecer, atualize a sessão depois de conferir todos os seis vínculos acima.",
    ],
    tip: "A ordem correta evita o problema mais comum do sistema: login criado sem funcionário, funcionário sem base ou base sem cliente vinculado. Cada etapa deve ser salva e conferida antes da próxima.",
  },
  {
    id: "sincronizacao",
    label: "Sincronização",
    eyebrow: "Confiabilidade",
    title: "O que fazer quando a conexão oscilar",
    description: "Como interpretar os estados e agir sem perder uma alteração.",
    icon: "wifi",
    accent: "#EA580C",
    steps: [
      ["Sincronizado", "A alteração foi confirmada na nuvem e pode ser encerrada."],
      ["Pendente", "A alteração está protegida na fila local; aguarde a reconexão."],
      ["Conflito", "Outro dispositivo alterou a mesma OS; revise antes de reconciliar."],
      [
        "Offline",
        "Continue o atendimento, mantenha a tela aberta e sincronize ao recuperar a rede.",
      ],
    ],
    checklist: [
      "Não exclua nem recadastre uma OS só porque o aviso de sincronização apareceu.",
      "Se houver conflito, use Revisar depois ou Reconciliar mantendo minhas alterações.",
      "A mesma alteração deve ser reprocessada com a mesma chave de idempotência.",
      "Se o estado permanecer pendente, registre o horário e encaminhe o protocolo ao administrador.",
    ],
    tip: "O aviso técnico não significa perda de dados: ele indica que o sistema bloqueou uma sobrescrita insegura e precisa concluir a reconciliação.",
  },
  {
    id: "duvidas",
    label: "Perguntas frequentes",
    eyebrow: "Ajuda rápida",
    title: "Respostas para os cenários mais comuns",
    description: "Consulte antes de repetir um processo ou abrir um chamado.",
    icon: "circle-help",
    accent: "#DB2777",
    faqs: [
      [
        "Por que o colaborador não vê uma empresa?",
        "A tela deve respeitar a base vinculada ao colaborador. Confirme a base, o vínculo cliente-base e a permissão de emissão de OS.",
      ],
      [
        "A OS não aparece depois de concluir. O que fazer?",
        "Confira o status e o indicador de sincronização. Não recadastre a OS; aguarde a fila ou abra a revisão do conflito.",
      ],
      [
        "Posso apagar uma OS?",
        "Use a exclusão lógica somente quando autorizada. O registro desaparece da operação do colaborador, mas permanece disponível para auditoria administrativa.",
      ],
      [
        "O que significa uma OS com pendência?",
        "O atendimento foi realizado, mas ainda depende de peça, aprovação, retorno ou outra decisão operacional.",
      ],
      [
        "Como pedir ajuda?",
        "Registre o número da OS, horário, usuário, mensagem exibida e se estava online ou offline. Essas informações aceleram a investigação.",
      ],
    ],
    checklist: [
      "Tenha o número da OS em mãos antes de abrir um chamado.",
      "Descreva a ação que estava sendo executada e o resultado exibido.",
      "Nunca envie senha, token ou chave de integração em mensagens de suporte.",
    ],
    tip: "Uma descrição curta e precisa é mais útil do que várias tentativas repetidas na mesma tela.",
  },
] as const;
