
const fs = require("node:fs");
const assert = require("node:assert/strict");

function read(path) {
  return fs.readFileSync(path, "utf8");
}

const migration = read("supabase/migrations/20261208040000_relationship_foundation.sql");
const publicIndex = read("src/routes/index.tsx");
const siteRoute = read("src/routes/site.tsx");
const portalRoute = read("src/routes/_authenticated/portal.tsx");
const adminRoute = read("src/routes/_authenticated/admin.tsx");
const mobileNavigation = read("src/components/MobileAdminNavigation.tsx");
const routeTree = read("src/routeTree.gen.ts");
const adminFunctions = read("src/lib/relationship.functions.ts");
const adminPage = read("src/routes/_authenticated/relacionamento.tsx");
const widget = read("src/components/RelationshipPublicWidget.tsx");
const intake = read("supabase/functions/relationship-public-intake/index.ts");
const conversation = read("supabase/functions/relationship-public-conversation/index.ts");
const radar = read("supabase/functions/relationship-radar-search/index.ts");
const radarEnrichment = read("supabase/functions/relationship-radar-search/contact-enrichment.ts");
const contentResearch = read("supabase/functions/relationship-content-research/index.ts");
const publicConfig = read("supabase/functions/relationship-public-config/index.ts");
const dispatcher = read("supabase/functions/relationship-dispatch/index.ts");
const worker = read("public/relationship-push/sw.js");
const clientFunctions = read("src/lib/relationship-client.functions.ts");
const clientPortalChat = read("src/components/ClientRelationshipChat.tsx");
const clientPortalPublications = read("src/components/ClientRelationshipPublications.tsx");
const chatIdentityMigration = read("supabase/migrations/20261208093000_relationship_chat_identity_support.sql");
const contactMethodsMigration = read("supabase/migrations/20261208150000_relationship_contact_methods.sql");

const createdTables = [...migration.matchAll(/create table if not exists public\.(relationship_[a-z_]+)/g)].map((match) => match[1]);
const arrayStart = migration.indexOf("tables text[]");
const arrayEnd = migration.indexOf("begin\n  foreach t", arrayStart);
assert.ok(arrayStart >= 0 && arrayEnd > arrayStart, "A lista central de RLS deve existir.");
const securedTables = [...migration.slice(arrayStart, arrayEnd).matchAll(/'(relationship_[a-z_]+)'/g)].map((match) => match[1]);
assert.deepEqual([...securedTables].sort(), [...createdTables].sort(), "Todas as tabelas relationship_* devem receber RLS.");
assert.equal(new Set(createdTables).size, createdTables.length, "A migração não deve repetir nomes de tabelas.");
assert.match(migration, /enable row level security/i, "RLS deve ser habilitado.");
assert.match(migration, /relationship_super_admin_all/, "A política central de Super Admin deve existir.");
assert.match(migration, /current_role_key\(\)/, "A política deve consultar o papel efetivo do usuário.");
assert.match(migration, /t,\s*'SUPER_ADMIN',\s*'SUPER_ADMIN'/, "A política deve limitar leitura e escrita ao papel SUPER_ADMIN.");
assert.match(migration, /relationship_email_verifications/, "Tokens de verificação precisam estar sob RLS.");
assert.match(migration, /relationship_conversation_access_links/, "Links temporários de conversa precisam estar sob RLS.");
assert.doesNotMatch(migration, /\b(?:drop\s+(?:table|column|function)|truncate)\b/i, "A migração não pode remover estruturas ou dados.");
assert.match(migration, /extensions\.digest/, "Hash de acesso temporário deve usar SHA-256 no banco.");
assert.match(migration, /relationship_consume_intake_limit/, "A captação deve ter rate limit persistente.");

assert.match(publicIndex, /import\s+\{\s*RelationshipPublicWidget\s*\}\s+from\s+["']@\/components\/RelationshipPublicWidget["']/, "O chat deve ser importado no site público.");
assert.match(publicIndex, /<RelationshipPublicWidget\s*\/>/, "O chat deve estar montado no site público.");
assert.match(siteRoute, /component:\s*Index/, "A rota /site deve usar o site público que contém o chat.");
assert.match(routeTree, /AuthenticatedRelacionamentoRoute/, "A rota autenticada deve estar registrada.");
assert.match(adminRoute, /isSuperAdmin\s*&&[\s\S]{0,500}Relacionamento/, "O menu desktop deve restringir Relacionamento ao Super Admin.");
assert.ok(
  adminRoute.indexOf('navigate({ to: "/relacionamento" })') < adminRoute.indexOf('navigate({ to: "/treinamento" })'),
  "Relacionamento deve ficar antes de Treinamento no menu desktop.",
);
assert.match(mobileNavigation, /isSuperAdmin\s*&&[\s\S]{0,500}Relacionamento/, "O menu mobile deve restringir Relacionamento ao Super Admin.");
assert.ok(mobileNavigation.indexOf("goRelationship") < mobileNavigation.indexOf("goTraining"), "Treinamento deve continuar depois de Relacionamento no menu mobile.");

assert.match(adminFunctions, /profile\.role_key\s*!==\s*["']SUPER_ADMIN["']/, "As funções de servidor devem validar o Super Admin.");
assert.match(adminFunctions, /profile\.status\s*!==\s*["']ativo["']/, "As funções de servidor devem exigir uma conta ativa.");
assert.match(adminFunctions, /linkRelationshipLeadToClient/, "O CRM deve permitir vincular um lead a um cliente já existente.");
assert.match(adminPage, /Vincular a cliente existente/, "A interface deve oferecer o vínculo ao cadastro de cliente.");
assert.match(adminPage, /excludedDomains:\s*temporaryExcluded/, "Exclusões temporárias do Radar devem chegar ao servidor.");
assert.match(adminFunctions, /blockedMatch\(item\.domain,\s*data\.excludedDomains\)/, "O servidor deve revalidar domínios excluídos.");
assert.match(adminFunctions, /!website && !emails\.length && !phones\.length/, "O CRM pode importar fichas locais sem site quando houver e-mail ou telefone.");
assert.match(adminFunctions, /eq\("phone", method\.value\)/, "A importação deve conferir duplicidade por telefone.");
assert.match(adminPage, /Site não informado no perfil local/, "O Radar deve informar quando o perfil local não publica um site.");
assert.match(adminPage, /inboxFilter/, "A Inbox deve permitir separar comercial e suporte.");

assert.match(intake, /RELATIONSHIP_RATE_LIMIT_SALT/, "A captação deve aceitar segredo de rate limit dedicado.");
assert.match(intake, /configuredSalt\.length >= 32 \? configuredSalt : SERVICE_KEY/, "O rate limit deve usar um segredo do servidor como fallback seguro.");
assert.match(intake, /function hasEmailDeliveryConfig\(\)/, "O envio de e-mail deve ser opcional para receber a primeira mensagem.");
assert.match(intake, /received: true/, "A captação deve confirmar o recebimento mesmo sem e-mail de acesso.");
assert.match(intake, /createConversationAccessLink/, "O chat deve criar sessão temporária quando o e-mail não estiver disponível.");
assert.match(intake, /conversationToken/, "A sessão temporária deve permitir continuar a conversa no navegador.");
assert.match(intake, /token_hash:\s*await sha256\(accessToken\)/, "O token da sessão deve ser armazenado somente como hash.");
assert.match(intake, /emailLinkSent/, "A interface deve distinguir o recebimento da mensagem do envio do link seguro.");
assert.match(intake, /company_website/, "A captação deve ter honeypot.");
assert.match(intake, /token_hash/, "O link temporário de confirmação deve ser armazenado somente como hash.");
assert.match(conversation, /relationship_conversation_access_links/, "A conversa deve aceitar links temporários.");
assert.match(conversation, /\.eq\(["']visibility["'],\s*["']public["']\)/, "O endpoint público só pode retornar mensagens públicas.");
assert.match(conversation, /p_limit:\s*30/, "Mensagens públicas precisam de rate limit.");
assert.match(conversation, /Rate-limit by the unguessable conversation token/, "O limite da conversa não pode depender de IP enviado pelo cliente.");
for (const source of [intake, conversation, radar, publicConfig]) {
  assert.doesNotMatch(source, /http:\/\/localhost/, "Origens de desenvolvimento não devem estar habilitadas por padrão em produção.");
}
assert.match(dispatcher, /RESEND_API_KEY/, "O Resend deve usar Secret no servidor.");
assert.match(dispatcher, /Idempotency-Key/, "Envios Resend devem ser idempotentes.");
assert.match(dispatcher, /relationship_email_outbox/, "E-mails devem usar fila persistente.");
assert.match(dispatcher, /RELATIONSHIP_VAPID_PRIVATE_KEY/, "A chave privada VAPID deve permanecer no worker.");
assert.match(radar, /auth\.getUser\(token\)/, "O Radar deve validar a sessão.");
assert.match(radar, /role_key\s*!==\s*["']SUPER_ADMIN["']/, "O Radar deve exigir Super Admin.");
assert.match(publicConfig, /Deno\.serve\(async\s*\(request\)/, "A configuração pública deve usar handler assíncrono.");
assert.match(publicConfig, /access-control-allow-methods.*GET.*POST.*OPTIONS/, "O CORS da configuração deve aceitar a consulta GET.");
assert.match(widget, /relationship_access/, "O visitante deve poder retomar uma conversa por link.");
assert.match(widget, /request_access/, "O visitante deve solicitar retomada usando somente o e-mail.");
assert.match(widget, /data\.contactId && data\.conversationId && data\.conversationToken/, "O cliente deve abrir uma sessão de conversa quando o link por e-mail não estiver disponível.");
assert.match(widget, /data\.received === true && !data\.awaitingEmail/, "O cliente deve ver a confirmação de recebimento quando não houver sessão temporária.");
assert.match(widget, /Mensagem recebida pela DBS/, "A tela não deve informar falsamente que o link foi enviado.");
assert.match(intake, /action === "request_access"/, "A retomada localiza conversas existentes sem criar lead.");
assert.match(intake, /enqueueConversationAccess/, "A confirmação do e-mail deve usar um link seguro.");
assert.match(intake, /awaitingEmail: emailLinkSent/, "A retomada por link permanece condicionada ao envio real do e-mail.");
assert.match(radar, /search_api_key_invalid/, "O Radar deve identificar uma chave Serper inválida.");
assert.match(radar, /search_quota_exhausted/, "O Radar deve diferenciar falta de cota do provedor.");
assert.match(radar, /google\.serper\.dev\/places/, "O Radar deve consultar perfis locais para localizar telefones públicos.");
assert.match(radar, /phoneNumber/, "O Radar deve importar telefone estruturado dos perfis locais.");
assert.match(radar, /enrichPublicWebsiteContacts/, "O Radar deve procurar contatos nos sites públicos das empresas.");
assert.match(radar, /\.slice\(0,\s*8\)/, "A busca deve limitar o número de sites enriquecidos por execução.");
assert.match(radarEnrichment, /MAX_HTML_BYTES/, "A leitura de sites deve limitar o volume de HTML.");
assert.match(radarEnrichment, /PAGE_TIMEOUT_MS/, "A leitura de sites deve ter tempo máximo por página.");
assert.match(radarEnrichment, /redirect:\s*"manual"/, "O enriquecimento deve validar redirecionamentos de sites.");
assert.match(radarEnrichment, /findPublicContactPageUrls/, "O Radar deve procurar páginas públicas de contato.");
assert.doesNotMatch(radarEnrichment, /method:\s*["']POST["']/, "O enriquecimento não deve enviar formulários a sites externos.");
assert.match(chatIdentityMigration, /portal_user_id/, "O contato deve ser associado à identidade autenticada do portal.");
assert.match(chatIdentityMigration, /relationship_active_website_chat_contact_unique_idx/, "Deve existir unicidade de conversa comercial ativa por contato.");
assert.match(chatIdentityMigration, /new.sender_type in/, "Mensagens de clientes autenticados também devem alertar a Inbox.");
assert.match(clientFunctions, /created_by_user_id/, "A conversa deve verificar o dono autenticado do chamado.");
assert.match(clientFunctions, /sender_type: "client"/, "A mensagem autenticada deve ser identificada como cliente.");
assert.match(clientFunctions, /thread_type: "support_link"/, "Cada chamado deve ter conversa de suporte.");
assert.match(clientPortalChat, /Fale com a DBS/, "O Portal deve apresentar o canal de comunicação.");
assert.match(portalRoute, /ClientRelationshipChat/, "O canal deve ser montado no Portal do Cliente.");
assert.match(portalRoute, /ClientRelationshipPublications/, "O Portal deve exibir notícias e artigos publicados.");
assert.match(clientFunctions, /getMyRelationshipPublications/, "O Portal deve consultar os comunicados do cliente no servidor.");
assert.match(clientFunctions, /markMyRelationshipNotificationRead/, "O Portal deve registrar a leitura da notificação.");
assert.match(clientFunctions, /eq\("contact_id", contact\.id\)/, "A consulta deve restringir notificações ao contato autenticado.");
assert.match(clientFunctions, /eq\("status", "published"\)/, "O leitor não deve expor rascunhos ou artigos arquivados.");
assert.match(clientPortalPublications, /Ler artigo/, "O cliente deve ter ação explícita para abrir o artigo.");
assert.match(clientPortalPublications, /selected\.publication\?\.body/, "O leitor do Portal deve renderizar o corpo integral do artigo.");
assert.match(clientPortalPublications, /relationship_notification/, "O Portal deve aceitar links diretos para uma notificação específica.");
assert.match(conversation, /get_notification_article/, "O chat público deve oferecer leitura segura do artigo.");
assert.match(conversation, /\.eq\("contact_id", thread\.contact_id\)/, "O endpoint público deve validar que a notificação pertence ao contato do token.");
assert.match(conversation, /\.eq\("status", "published"\)/, "O endpoint público deve retornar somente artigos publicados.");
assert.match(widget, /get_notification_article/, "O widget deve abrir o artigo completo associado ao aviso.");
assert.match(widget, /relationship_notification/, "O widget deve processar o link direto vindo do push.");
assert.match(adminFunctions, /notificationIdByContact/, "A publicação deve mapear a notificação individual de cada contato.");
assert.match(adminFunctions, /relationship_notification=/, "O push deve abrir a notificação/artigo correspondente.");
assert.match(worker, /existing\.navigate\(target\)/, "O clique do push deve navegar a aba já aberta até o artigo.");

assert.match(widget, /relationship_verify/, "O formulário deve processar confirmação de e-mail.");
assert.match(widget, /relationship_unsubscribe/, "O visitante deve poder cancelar inscrição.");
assert.match(widget, /Notification\.requestPermission/, "Push só pode ser solicitado por ação explícita do visitante.");
assert.match(widget, /localStorage\.getItem\(CHAT_SESSION_KEY\)/, "A conversa deve sobreviver à atualização da página na mesma sessão.");
assert.match(widget, /localStorage\.setItem\(CHAT_SESSION_KEY/, "O token temporário deve ser preservado apenas na sessão do navegador.");
assert.ok(widget.indexOf("pushAvailable") < widget.indexOf("Notification.requestPermission"), "O app deve confirmar a configuração VAPID antes de pedir permissão ao navegador.");
assert.match(worker, /showNotification/, "O service worker deve exibir notificações push.");
assert.doesNotMatch(widget, /RESEND_API_KEY|SUPABASE_SERVICE_ROLE_KEY|RELATIONSHIP_VAPID_PRIVATE_KEY/, "Segredos privados não podem chegar ao frontend.");

assert.match(radarEnrichment, /extractPublicContactMethods/, "O Radar deve extrair múltiplos meios de contato.");
assert.match(radarEnrichment, /emails: PublicContactMethod\[\]/, "O enriquecimento deve retornar listas de e-mails.");
assert.match(radarEnrichment, /phones: PublicContactMethod\[\]/, "O enriquecimento deve retornar listas de telefones.");
assert.match(radar, /emails: contacts\.emails, phones: contacts\.phones/, "A busca deve manter todos os contatos públicos encontrados.");
assert.match(adminFunctions, /relationship_contact_methods/, "A importação deve persistir os contatos e suas fontes.");
assert.match(adminPage, /item\.emails/, "A interface deve exibir vários e-mails por empresa.");
assert.match(adminPage, /item\.phones/, "A interface deve exibir vários telefones por empresa.");
assert.match(contactMethodsMigration, /enable row level security/i, "A tabela de contatos adicionais deve ter RLS.");
assert.match(contactMethodsMigration, /revoke all .*anon, authenticated/i, "A tabela de contatos não deve ficar acessível diretamente ao navegador.");
assert.match(contactMethodsMigration, /source_url text/i, "Cada contato adicional deve preservar sua fonte.");
assert.ok(contentResearch.includes("https://google.serper.dev/") && contentResearch.includes("+ endpoint"), "A curadoria deve consultar as verticais atuais da Serper.");
assert.match(contentResearch, /endpointByMode.*news.*scholar.*search/s, "A curadoria deve oferecer Notícias, Scholar e Web.");
assert.match(contentResearch, /auth\.getUser\(token\)/, "A pesquisa editorial deve validar a sessão.");
assert.match(contentResearch, /role_key\s*!==\s*["']SUPER_ADMIN["']/, "A pesquisa editorial deve exigir Super Admin.");
assert.match(contentResearch, /providerCredits/, "A curadoria deve devolver os créditos informados pelo provedor, quando disponíveis.");
assert.match(adminPage, /relationship-content-research/, "A publicação deve pesquisar conteúdo técnico.");
assert.match(adminPage, /Leitura original:/, "Os rascunhos devem preservar a fonte original.");
assert.match(adminPage, /audience: "subscribers"/, "O rascunho editorial deve priorizar os inscritos confirmados.");
assert.match(adminPage, /sendEmail: false/, "A pesquisa nunca deve disparar campanha sem revisão humana.");
assert.match(adminPage, /Abrir fonte original/, "Cada referência deve ter acesso ao material original.");
assert.match(adminFunctions, /contactMethods: methodsByContact/, "A ficha do CRM deve carregar os contatos adicionais salvos.");
assert.match(adminPage, /lead\.contactMethods/, "O CRM deve exibir os contatos adicionais importados.");
assert.match(adminPage, /Ver origem/, "O CRM deve manter o link da origem de cada contato.");
assert.match(adminFunctions, /email_verified_at/ , "Os disparos continuam restritos a inscrições confirmadas.");


console.log("Relacionamento DBS Air: RLS, Super Admin, chat público, privacidade, Resend, Radar, push e navegação verificados.");
