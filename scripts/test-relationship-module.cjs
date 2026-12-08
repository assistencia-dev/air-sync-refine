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
const publicConfig = read("supabase/functions/relationship-public-config/index.ts");
const dispatcher = read("supabase/functions/relationship-dispatch/index.ts");
const worker = read("public/relationship-push/sw.js");
const clientFunctions = read("src/lib/relationship-client.functions.ts");
const clientPortalChat = read("src/components/ClientRelationshipChat.tsx");
const chatIdentityMigration = read("supabase/migrations/20261208093000_relationship_chat_identity_support.sql");
const visitorMigration = read("supabase/migrations/20261208123000_relationship_visitor_analytics.sql");
const visitorTracker = read("src/components/RelationshipVisitorTracker.tsx");
const visitorFunction = read("supabase/functions/relationship-visitor-tracking/index.ts");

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
assert.match(chatIdentityMigration, /portal_user_id/, "O contato deve ser associado à identidade autenticada do portal.");
assert.match(chatIdentityMigration, /relationship_active_website_chat_contact_unique_idx/, "Deve existir unicidade de conversa comercial ativa por contato.");
assert.match(chatIdentityMigration, /new.sender_type in/, "Mensagens de clientes autenticados também devem alertar a Inbox.");
assert.match(clientFunctions, /created_by_user_id/, "A conversa deve verificar o dono autenticado do chamado.");
assert.match(clientFunctions, /sender_type: "client"/, "A mensagem autenticada deve ser identificada como cliente.");
assert.match(clientFunctions, /thread_type: "support_link"/, "Cada chamado deve ter conversa de suporte.");
assert.match(clientPortalChat, /Fale com a DBS/, "O Portal deve apresentar o canal de comunicação.");
assert.match(portalRoute, /ClientRelationshipChat/, "O canal deve ser montado no Portal do Cliente.");

assert.match(widget, /relationship_verify/, "O formulário deve processar confirmação de e-mail.");
assert.match(widget, /relationship_unsubscribe/, "O visitante deve poder cancelar inscrição.");
assert.match(widget, /Notification\.requestPermission/, "Push só pode ser solicitado por ação explícita do visitante.");
assert.match(widget, /localStorage\.getItem\(CHAT_SESSION_KEY\)/, "A conversa deve sobreviver à atualização da página na mesma sessão.");
assert.match(widget, /localStorage\.setItem\(CHAT_SESSION_KEY/, "O token temporário deve ser preservado apenas na sessão do navegador.");
assert.ok(widget.indexOf("pushAvailable") < widget.indexOf("Notification.requestPermission"), "O app deve confirmar a configuração VAPID antes de pedir permissão ao navegador.");
assert.match(worker, /showNotification/, "O service worker deve exibir notificações push.");
assert.doesNotMatch(widget, /RESEND_API_KEY|SUPABASE_SERVICE_ROLE_KEY|RELATIONSHIP_VAPID_PRIVATE_KEY/, "Segredos privados não podem chegar ao frontend.");

assert.match(visitorMigration, /create table if not exists public\.relationship_visitor_sessions/i, "A camada de visitantes deve usar tabela própria e aditiva.");
assert.match(visitorMigration, /enable row level security/i, "A tabela de visitantes deve ter RLS.");
assert.match(visitorMigration, /revoke all on table public\.relationship_visitor_sessions from public, anon, authenticated/i, "O público não pode consultar dados de visitantes diretamente.");
assert.match(visitorMigration, /grant select, insert, update, delete on table public\.relationship_visitor_sessions to service_role/i, "Somente o serviço do servidor deve acessar sessões.");
assert.match(visitorMigration, /security invoker/i, "As funções de visitantes não devem elevar privilégios.");
assert.match(visitorMigration, /relationship_visitor_analytics_summary/i, "O painel deve ter resumo de analytics restrito ao servidor.");
assert.doesNotMatch(visitorMigration, /\b(?:drop\s+(?:table|column|function)|truncate)\b/i, "A nova migração não pode remover objetos ou dados.");
assert.match(visitorFunction, /HMAC/, "Os identificadores de visitante devem ser pseudonimizados com chave do servidor.");
assert.match(visitorFunction, /relationship_visitor_record_event/, "Os eventos devem ser gravados por função de banco com transação.");
assert.match(visitorFunction, /SUPABASE_SERVICE_ROLE_KEY/, "A chave administrativa só pode existir na Edge Function.");
assert.doesNotMatch(visitorFunction, /insert\([^)]*user_agent|\.from\([^)]*\)\.insert\([^)]*ip_address/i, "IP e User-Agent bruto não devem ser persistidos.");
assert.match(visitorTracker, /Aceitar análise/, "O consentimento deve oferecer opção clara de aceitar.");
assert.match(visitorTracker, /Somente essenciais/, "O consentimento deve oferecer recusa efetiva.");
assert.match(visitorTracker, /histórico poderá ser associado à conversa/, "A associação futura com o atendimento deve estar informada no consentimento.");
assert.match(visitorTracker, /data-visitor-event/, "O tracker deve reconhecer a intenção de abrir o chat.");
assert.match(visitorTracker, /window\.addEventListener\("storage"/, "A retirada do consentimento deve sincronizar entre abas.");
assert.match(visitorTracker, /SESSION_VISITOR_KEY/, "Uma nova autorização em outra aba deve iniciar uma sessão ligada ao visitante correto.");
assert.match(visitorTracker, /utmCampaign/, "O tracker deve registrar apenas parâmetros de campanha permitidos.");
assert.doesNotMatch(visitorTracker, /geolocation|getCurrentPosition|getUserMedia|Notification\.requestPermission|mediaDevices/i, "A análise não pode pedir GPS, câmera, microfone ou notificações.");
assert.match(widget, /getOptedInVisitorId/, "O chat deve associar histórico somente quando a análise estiver autorizada.");
assert.match(intake, /visitorHmac\("visitor:" \+ visitorId\)/, "O servidor deve associar o contato ao hash de visitante, nunca ao ID bruto.");
assert.match(adminPage, /Visitantes do Site/, "O Relacionamento deve incluir a área Visitantes do Site.");
assert.match(adminFunctions, /relationship_visitor_analytics_summary/, "O resumo deve passar pela função de servidor autenticada.");
assert.match(publicIndex, /<RelationshipVisitorTracker\s*\/>/, "O rastreador deve estar montado na landing pública.");

console.log("Relacionamento DBS Air: chat, Radar, RLS, consentimento, rastreamento pseudônimo e painel de visitantes verificados.");
