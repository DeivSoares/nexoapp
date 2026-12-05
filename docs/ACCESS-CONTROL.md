# Acesso por função e aprovação de cobranças

O site continua usando Firebase Authentication e Firestore, sem backend adicional.

- Administrador: administra a equipe e os dados da empresa, inclusive revisão de cobranças.
- Financeiro: consulta e grava o financeiro da própria empresa e aprova cobranças originadas dos contratos.
- Operações: consulta e altera clientes e serviços. Não lê nem grava o documento de lançamentos, o plano financeiro, as atividades financeiras ou o backup legado. Vê os valores do catálogo e dos contratos que edita.
- Leitura: consulta, inclusive o financeiro, sem gravar dados comerciais. Membros com papel ausente ou ainda não indexado ficam sem acesso ao documento financeiro.
- Administrador global: mantém apenas suas permissões globais de equipe; o acesso comercial exige vínculo ativo e função apropriada na empresa.

## Revisão

Mudanças nos clientes não alteram imediatamente o financeiro. O Financeiro vê as diferenças entre os contratos atuais e a última revisão aprovada e confirma em **Financeiro → Cobranças para revisão**. A aprovação compara a revisão visível com a revisão mais recente dentro de uma transação. Se alguém alterar um cliente entre a exibição e a confirmação, a tela pede revisão novamente. Mudanças consecutivas são agrupadas no estado atual; valores intermediários não viram lançamentos separados. Entradas manuais são preservadas. Remover uma cobrança vinculada a contrato continua sendo ação de administrador nesta versão.

A última revisão guarda sua versão, quem aprovou e quando. O status do contrato pode ser atualizado sem modificar o financeiro já aprovado. Novas revisões são aplicadas somente depois da confirmação. Dados já baixados, exportados ou guardados por uma versão anterior não podem ser recolhidos pelas regras novas.

## Antes de publicar

1. Testar o fluxo com dados fictícios e Firebase Emulator Suite. O arquivo de testes aceita somente emulador no localhost e usa o projeto fictício demo-nexo-permissions. Com Firebase CLI, Java compatível e o SDK de testes instalados:
   `firebase emulators:exec --only firestore --project demo-nexo-permissions "node --test tests/firestore-permissions.test.js"`
2. Usar uma janela de manutenção e fazer backup dos dados reais antes da atualização. A aplicação nova e as novas regras precisam ser publicadas de forma coordenada; clientes antigos não conseguem continuar gravando no formato antigo. Não usar regras abertas como transição.
3. Após as novas regras, um administrador de cada empresa abre a versão nova para iniciar a migração. Em uma única transação, o documento antigo vira um backup restrito ao administrador, o financeiro é salvo separadamente e o documento compartilhado deixa de conter o financeiro. Um erro de migração interrompe a transação em vez de sobrescrever dados.
4. Conferir o histórico de lançamentos, contratos, catálogos, perfis e revisão de cobrança com contas de Administrador, Financeiro, Operações e Leitura. Não reabrir as regras anteriores com a estrutura nova sem um plano de restauração.
