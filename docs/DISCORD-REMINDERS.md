# Lembretes Discord do Ascend

A integração fica desativada por padrão no dvswebbot. No Ascend, Financeiro e administradores podem abrir a ficha do cliente, informar o ID numérico do Discord e registrar que o cliente autorizou mensagens privadas. Não é necessário comando do lado do cliente. Desativar remove a autorização.

A ponte lê apenas o livro financeiro aprovado e autorizações da empresa configurada. Não compartilha o livro com o bot: a resposta contém só a chave do aviso, ID Discord de destino, data e tipo do lembrete. O bot confere novamente a autorização e se a cobrança continua na lista antes de enviar. São considerados lançamentos mensais em aberto, três dias antes e no dia, a partir das 09:00 de São Paulo. Não são publicados avisos em canais. O bot registra falhas no seu log local; a fila de WhatsApp do Ascend continua independente.

## Montar um teste

1. Use um projeto de testes ou o emulador. Para um teste real futuro, combine o envio com o dono da conta Discord de teste antes de ativar.
2. Nas regras do projeto, a conta da ponte é uma conta Firebase Authentication dedicada, E-mail/senha, sem vínculo em `companyMemberships` nem papel administrativo. Um administrador cria no Console Firestore `discordReminderWorkers/{UID_DA_CONTA}` com `companyId` (ID da empresa, texto) e `active: true` (booleano). A regra só autoriza consultas individuais do livro e dos consentimentos para essa empresa, sem escrita.
3. No Ascend, prepare um arquivo local `.env.reminders` contendo `ASCEND_BRIDGE_EMAIL`, `ASCEND_BRIDGE_PASSWORD`, `ASCEND_BRIDGE_COMPANY` e `ASCEND_BRIDGE_TOKEN` (segredo exclusivo aleatório de pelo menos 32 caracteres). É ignorado pelo Git. Rode `node --env-file=.env.local --env-file=.env.reminders discord-reminder-bridge.mjs`. Ele usa o projeto indicado em `.env.local`; confirme que é o ambiente de teste antes de iniciar. A ponte só escuta no loopback. Se ficarem em máquinas diferentes, use um proxy HTTPS existente e mantenha a porta interna privada.
4. No bot, defina o mesmo `ASCEND_BRIDGE_TOKEN`. Aponte `ASCEND_REMINDER_URL` para a ponte e use `ASCEND_REMINDER_MODE=simulate` para ver apenas o log, sem DMs. Para um teste futuro de envio, use `ASCEND_REMINDER_MODE=send` **junto de** `ASCEND_REMINDER_TEST_USER=ID_DA_SUA_CONTA` e um lançamento mensal fictício do dia ou de daqui a três dias.
5. Para uso real após validar, mantenha apenas uma instância ativa ou um diretório de estado compartilhado com criação atômica, e configure `ASCEND_REMINDER_STATE_DIR` num volume persistente. O bot reserva cada envio antes de chamar o Discord; envios cujo resultado ficou incerto não são repetidos automaticamente. A retirada da restrição de conta habilita somente usuários com autorização registrada.

A integração não confirma pagamentos nem adiciona cobranças. Ela para de avisar quando o lançamento deixa de estar em aberto no livro financeiro. Se o ambiente ainda não oferece baixa manual, ela deve ser implementada antes de ativar avisos reais. Para desligar imediatamente, volte o modo para `off` e reinicie o bot ou desative a conta da ponte no Firestore.

## Editor e prévia no Ascend

- Somente a conta de administração deivsoares acessa **Mensagens do Discord** no menu lateral. Escolha texto simples ou embed com título, cor, rodapé e URLs opcionais para thumbnail e banner. As imagens precisam de links públicos, diretos e em HTTPS. As variáveis `{{data_vencimento}}` e `{{quando_vence}}` são substituídas no aviso. Salvar o modelo não dispara mensagens nem altera o modo do bot.
- **Enviar teste para mim** usa o rascunho atual com data fictícia. O bot aceita somente o ID fixo de `ASCEND_REMINDER_PREVIEW_USER` que você configurou no dvswebbot. Não há destinatário editável no site. Um teste em andamento expira em dois minutos. Assim que o resultado chega, outro teste pode ser solicitado. Imagens públicas HTTPS em PNG, JPEG, GIF ou WebP (até 3 MB por arquivo) são anexadas à prévia. A prévia funciona com os avisos de clientes em `simulate`.
- Para instalar: publique o `firestore.rules` inteiro no projeto Firebase do Ascend, atualize a aplicação **Ascend Lembretes** com o pacote v3 e atualize o `dvswebbot` com o código novo. Preserve as variáveis de produção e mantenha `ASCEND_REMINDER_MODE=simulate`. No bot, adicione apenas `ASCEND_REMINDER_PREVIEW_USER` com o seu ID (não o ID do servidor nem o do bot). Publique o Ascend e teste pelo menu.
- A conta dedicada da ponte segue sem escrita no financeiro ou nos consentimentos. Nos testes, ela só pode mudar o estado do pedido de prévia existente, sem mexer no texto, no autor ou no destinatário. O modelo salvo é lido na revalidação final das cobranças autorizadas quando o envio real estiver habilitado.

## Resumo privado das cobranças enviadas

Somente no modo `send`, a conta já configurada em `ASCEND_REMINDER_PREVIEW_USER` recebe uma embed por dia (horário de Brasília). A primeira rodada com um envio aceito pelo Discord abre a DM; rodadas seguintes editam a mesma mensagem. A lista mostra nome aprovado do cliente (quando disponível), conta Discord, horário e vencimento, sem valores. Não inclui prévias, simulações, DMs bloqueadas ou envios não confirmados. O aceite do Discord não prova leitura.

Antes de ativar `send`, configure `ASCEND_REMINDER_STATE_DIR` como um caminho absoluto em armazenamento persistente e mantenha somente uma instância. Esse diretório guarda as reservas dos avisos, as confirmações e o identificador da DM editável. Se o primeiro envio do resumo ficar incerto, o bot não cria outro automaticamente para evitar duplicatas. As versões atualizadas da ponte e do bot podem ser publicadas com o modo `simulate`.

### Limpeza dos registros operacionais

Em `send`, depois de fechada a janela do resumo (dia atual e anterior), o bot confere periodicamente quais cobranças já presentes no resumo foram efetivamente baixadas no livro aprovado. Só então remove nome, conta Discord e detalhes do envio dos arquivos operacionais. Mantém por 30 dias apenas a chave antirrepetição e sua data de expiração. Não altera o Firestore nem edita ou apaga as DMs antigas. Ausência de cobrança, cancelamento, perda de consentimento e falhas de consulta não contam como baixa.


