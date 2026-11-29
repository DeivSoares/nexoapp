# Firebase Authentication e Firestore

O Ascend autentica por usuário e senha usando diretamente o Firebase Authentication e salva os dados do app no Cloud Firestore. Cada empresa tem um `companyId`; contas vinculadas ao mesmo identificador compartilham clientes, financeiro, serviços, atividades e equipe. Os serviços de catálogo são documentos separados em `companies/{companyId}/services/{serviceId}`. Empresas com identificadores diferentes permanecem isoladas. A configuração funciona no plano Spark, sem Cloud Functions, App Check ou plano Blaze.

## Configurar o Firebase no plano Spark

1. No [Firebase Console](https://console.firebase.google.com/), crie ou selecione o projeto gratuito.
2. Em **Authentication → Sign-in method**, habilite **E-mail/senha**.
3. Em **Firestore Database**, crie um banco de dados no modo de produção. O Firestore tem cota gratuita no plano Spark; não habilite o Blaze para seguir estes passos.
4. Publique as regras de [`firestore.rules`](./firestore.rules) no Firestore. Se o Console não mostrar **Publicar**, use a Firebase CLI a partir da raiz do projeto:

   ```powershell
   npx firebase-tools login
   npx firebase-tools deploy --only firestore:rules --project ID_DO_PROJETO
   ```

   O arquivo [`firebase.json`](./firebase.json) aponta a CLI para as regras corretas. As regras exigem um vínculo por UID em `companyMemberships` e autorizam o acesso aos dados comerciais somente à empresa desse vínculo. Administradores com `canManageUsers: true` podem ler vínculos da própria empresa para gerenciar membros. A conta global em `platformAdmins` pode consultar vínculos e diretórios de equipe entre empresas para gerenciar nome e função, mas não lê dados comerciais de outras empresas. Cada conta pode alterar apenas os próprios dados de perfil permitidos pelas regras.
5. Em **Configurações do projeto → Seus apps**, registre um app Web.
6. Copie a configuração do app Web para `.env.local`. O projeto atual tem um exemplo em `.env.example`; confirme que o `projectId` corresponde ao projeto desejado.

Na raiz do projeto, crie o arquivo local:

```powershell
Copy-Item .env.example .env.local
```

As variáveis `VITE_FIREBASE_*` do `.env.local` são a configuração pública do app Web. Não coloque senhas de usuário, service accounts ou credenciais administrativas nesse arquivo.

## Configurar o administrador da empresa

1. Crie a primeira conta em **Authentication → Users → Add user**. O e-mail Firebase é técnico e tem o formato `<usuario>@<projectId>.firebaseapp.com`; o administrador entra no Ascend usando somente o nome de usuário e a senha.
2. Copie o UID da conta em **Authentication → Users**.
3. Em **Firestore Database → Dados**, crie/edite `companyMemberships/{UID}` com estes campos:
   - `companyId` (string): identificador da empresa, por exemplo `dvs-web`.
   - `active` (boolean): `true`.
   - `canManageUsers` (boolean): `true`.
4. Entre no Ascend com essa conta. O app inicializa os dados da empresa ou migra os dados legados existentes.

`canManageUsers: true` autoriza a conta a criar outros logins. Essa permissão inicial do primeiro administrador deve ser concedida pelo Console do Firebase uma única vez. Depois, administradores autorizados podem criar novos membros com a permissão preenchida automaticamente conforme a função escolhida.

## Administrador global de usuários

Para permitir que somente o login `deivsoares` crie usuários e gerencie a lista global, conceda o acesso global ao UID dessa conta, não ao nome de usuário:

1. Em **Authentication → Users**, copie o UID da conta `deivsoares`.
2. Em **Firestore Database → Dados**, crie a coleção `platformAdmins` e um documento cujo ID seja esse UID.
3. No documento, adicione `active` como booleano `true`.
4. Se houver um documento `platformAdmins` antigo para `deivison`, remova-o ou defina `active: false`.
5. Publique as regras atualizadas de [`firestore.rules`](./firestore.rules) e a versão atualizada do app.

As regras não permitem que o app crie ou altere documentos `platformAdmins`; essa concessão deve ser feita pelo Console. O formulário de `deivsoares` exibirá o campo **ID da empresa de destino**. Informe o identificador desejado para a empresa; `deivsoares` pode criar o primeiro usuário antes de existir qualquer documento dessa empresa. No primeiro login desse usuário, o app inicializa `companies/{companyId}/data/main`. Se ele precisar gerenciar a equipe, escolha a função **Administrador**. Administradores comuns continuam criando usuários somente na própria empresa.

Na aba **Equipe**, `deivsoares` pode alternar para **Todas as empresas** para listar os usuários vinculados e alterar nome e função. Essa permissão não libera clientes, financeiro, serviços ou os documentos comerciais de outras empresas. Novos usuários são indexados em `companies/{companyId}/team/{UID}` e seus vínculos ficam em `companyMemberships/{UID}`.

Usuários antigos com vínculo aparecem na lista global; um administrador ativo da empresa precisa entrar no app para indexar seus perfis e habilitar a edição global. Até a sincronização, a edição fica desabilitada. Contas sem vínculo `companyMemberships/{UID}` não são consideradas usuários vinculados e precisam ser associadas pelo Console. No plano Spark, login e senha de outras pessoas não podem ser alterados com segurança pelo app; faça essas operações em **Authentication → Users** no Console. Cada pessoa ainda pode alterar o próprio login e senha pelo perfil do Ascend.

## Criar contas para a equipe

Na aba **Equipe → Adicionar pessoa**, informe nome, usuário, senha inicial (mínimo de 6 caracteres), e-mail de contato opcional e função. O Ascend cria uma conta no Firebase Authentication, salva o membro na equipe compartilhada e cria `companyMemberships/{UID}` automaticamente com o mesmo `companyId`, `active: true` e `usuario` preenchido com o nome informado. `canManageUsers` também é definido automaticamente: `true` para a função **Administrador**, `false` para as outras funções. Assim é possível localizar o vínculo pelo UID no Firestore e ver o nome do membro. Não é necessário criar ou editar o vínculo de cada novo membro pelo Console. Depois de mudar o código ou as regras, publique ambos: regras no Firebase Console e a nova versão compilada do app no GitHub Pages.

O usuário que realiza o cadastro precisa ter `canManageUsers: true` no próprio vínculo. A permissão inicial do administrador da empresa deve ser concedida pelo Console uma única vez; usuários comuns não podem concedê-la a si mesmos. Os nomes de usuário são normalizados para minúsculas e aceitam de 3 a 64 caracteres: letras sem acento, números, ponto, hífen ou sublinhado. São únicos no projeto. Se a criação da associação falhar, o app tenta remover a conta recém-criada; se não conseguir, exibirá instruções para remover o usuário órfão em **Authentication → Users**.

As contas criadas por essa tela não recebem e-mail de recuperação, porque usam e-mails técnicos. O administrador deve redefinir senhas pelo Firebase Console. A função **Administrador** permite criar usuários; as funções não restringem o acesso às outras telas do app.

Ao remover um membro criado pelo Ascend, o app exclui em uma transação o registro da equipe e `companyMemberships/{UID}`. Para essa operação, as regras permitem que um administrador autorizado leia vínculos apenas da própria empresa. A pessoa perde acesso aos dados da empresa e a sessão aberta é encerrada quando o Firestore detecta a remoção. A conta de autenticação permanece em **Authentication → Users** e pode ser excluída manualmente pelo administrador; a exclusão de outras contas do Firebase Authentication exige acesso administrativo de servidor e não é feita pelo app web. Membros antigos sem UID salvo podem ser removidos da lista, mas precisam ter o vínculo e a conta revogados manualmente no Console.

### Vincular contas que já existem

Para cada conta existente criada diretamente no Firebase Console, crie/edite `companyMemberships/{UID}` com `companyId` igual ao da empresa, `active: true` e `canManageUsers: false`. Para permitir que uma conta existente gerencie cadastros, o administrador pode definir `canManageUsers: true` manualmente no Console.

O ID do documento deve ser o UID exato da conta, e a coleção `companyMemberships` fica no nível principal do Firestore, ao lado de `companies` e `nexoUsers`.

## Nome, privilégio e foto no perfil

Na aba **Serviços**, cada serviço é cadastrado como um documento separado em `companies/{companyId}/services/{serviceId}` e fica compartilhado entre as contas da empresa. O cadastro do serviço inclui nome, tipo, mensalidade, valor fixo/de entrada e status; não inclui cliente nem data de renovação. Ao cadastrar um cliente, selecione um serviço do catálogo. A seleção preenche os valores, que podem ser ajustados para aquele cliente. Clientes antigos continuam exibindo o serviço já salvo.

Clientes e Financeiro compartilham os mesmos dados da empresa. A mensalidade do cliente gera um lançamento sincronizado: começa como `ATIVO`, exibe `PRAZO X DIAS` durante os 10 dias anteriores ao vencimento, passa para `EXPIRADO` após a data e só retorna a `ATIVO` quando alguém confirma a renovação. A entrada fixa é registrada como recebida ao cadastrar o cliente. Clientes cancelados permanecem na lista, mas a mensalidade fica `CANCELADO` e deixa de contar como receita recorrente ou valor a receber. Na Visão Geral, a receita inclui mensalidades `ATIVO` e valores recebidos; “A receber” soma cobranças no contador, expiradas e lançamentos pendentes. Lançamentos, inclusive os vinculados a clientes, podem ser excluídos manualmente no Financeiro; uma mensalidade excluída não é recriada até a próxima renovação, enquanto uma entrada fixa excluída permanece removida.

No Sidebar, o Ascend exibe o nome registrado para a pessoa na aba Equipe ou o campo `usuario` do vínculo `companyMemberships/{UID}`. A função da pessoa é exibida como privilégio; se não houver registro de equipe, o app usa **Administrador** quando `canManageUsers` for `true` e **Membro** nos demais casos. Para uma conta vinculada manualmente, preencha `usuario` com o nome que deseja exibir.

Clique no avatar do Sidebar para informar uma URL pública da imagem. O valor é salvo no campo `photoUrl` do vínculo daquela conta; deixe o campo vazio para remover a foto. Use uma URL direta `http://` ou `https://` com no máximo 2048 caracteres. Clique no nome para editar os dados da conta. Para aplicar estas edições em um projeto já configurado, publique também as regras atualizadas de [`firestore.rules`](./firestore.rules) no Console do Firebase e publique a nova versão do app.

### Editar a equipe e a própria conta

Administradores da empresa podem abrir **Equipe → Editar pessoa** para alterar o nome e a função de qualquer membro vinculado à própria empresa, inclusive a própria conta. A função atualiza junto a permissão `canManageUsers`; a tela impede remover o último administrador. Essa edição não permite trocar o login ou a senha de outra pessoa.

Cada pessoa pode abrir o próprio perfil pelo nome no Sidebar para alterar seu nome e usuário de acesso. A troca do usuário exige confirmar a senha atual e altera o login técnico no Firebase Authentication e o perfil no Firestore. Se o Firestore negar a gravação após a troca, o app tenta restaurar o login anterior; se a restauração também falhar, entre com o novo usuário informado na mensagem e peça ao administrador para conferir as regras e o perfil.

Em **Meu perfil → Trocar senha**, a própria pessoa confirma a senha atual, informa a nova senha e a confirmação. A nova senha precisa ter ao menos 6 caracteres. O Ascend não permite que um administrador altere a senha de outra conta; esse fluxo não depende de Cloud Functions ou do plano Blaze. A senha atual e a nova senha são usadas somente pelo Firebase Authentication e nunca são salvas no Firestore.

### Contas que já existiam

Para preservar o UID e os dados locais de uma conta existente, o administrador pode alterar o e-mail dessa conta no Firebase Authentication para o e-mail técnico correspondente ao nome de usuário. Depois, vincule o UID em `companyMemberships`.

**Limitação dos e-mails técnicos:** eles não recebem mensagens. Recuperação de senha por e-mail e verificação de endereço não funcionarão para esses endereços; o administrador deve trocar a senha pelo Firebase Console. Se o usuário precisar de e-mail de recuperação ou verificação, será necessário usar um e-mail real como login ou desenvolver um fluxo administrativo alternativo.

## Publicar no GitHub Pages

O repositório `DeivSoares/nexoapp` inclui um workflow que compila o React e publica a pasta `dist` no caminho `/nexoapp/`. Para ativar:

1. No GitHub, abra **DeivSoares/nexoapp → Settings → Secrets and variables → Actions → Variables**.
2. Crie as variáveis do tipo **Repository variable** com os valores de configuração do app Web do Firebase:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID`
   - `VITE_FIREBASE_STORAGE_BUCKET`
   - `VITE_FIREBASE_MESSAGING_SENDER_ID`
   - `VITE_FIREBASE_APP_ID`
3. Em **Settings → Pages**, selecione **GitHub Actions** como fonte de publicação.
4. Em **Firebase Console → Authentication → Settings → Authorized domains**, adicione `deivsoares.github.io` (somente o domínio, sem `https://` nem `/nexoapp`).
5. Envie um commit para a branch `main` ou execute manualmente o workflow **Deploy GitHub Pages** em **Actions**.

O endereço do app será `https://deivsoares.github.io/nexoapp/`. O workflow falha claramente se faltar qualquer variável Firebase obrigatória, em vez de publicar uma tela sem configuração. A configuração Web do Firebase é destinada ao cliente; não coloque senhas de contas, service accounts ou credenciais administrativas nas variáveis `VITE_*`.

## Executar

```powershell
npm install
npm start
```

Abra o endereço local que o Vite mostrar, normalmente `http://127.0.0.1:5173/login.html`. Se alterar `.env.local`, reinicie o servidor.

Os dados de cada empresa são salvos no documento `companies/{companyId}/data/main` e sincronizados em tempo real com as contas vinculadas à empresa. No primeiro acesso, se esse documento ainda não existir, o app migra os dados antigos de `nexoUsers/{uid}` ou os dados locais daquele navegador. Se não houver dados anteriores, a empresa começa vazia. Crie primeiro o vínculo do administrador e faça seu primeiro login antes de vincular outras contas a uma empresa existente, para que os dados legados sejam migrados para o local compartilhado. Dados locais e documentos legados não são apagados do Firestore pela migração.

Se aparecer `Missing or insufficient permissions`, publique as regras atuais de [`firestore.rules`](./firestore.rules) no mesmo projeto do `projectId` em `.env.local`. Para entrar, confirme que existe `companyMemberships/{UID}` com `companyId` string e `active: true`; para criar contas na aba Equipe, a conta que está cadastrando também precisa ter `canManageUsers: true`. Novos usuários recebem essa permissão automaticamente quando cadastrados com a função Administrador. Não use regras abertas para corrigir o erro. O limite de tamanho do Firestore por documento é 1 MiB; para volumes maiores, será necessário migrar as listas para coleções separadas.
