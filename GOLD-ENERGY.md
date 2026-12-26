# Gold Energy — instalação e verificação

Em **Energia → Gold Energy**, o **Painel Gold Energy** e as seis subabas usam um CRM independente: **Clientes** e **Vendas**, no grupo Vendas, e **Relatórios**, **Evolução**, **Comparativo** e **Filtragem**, no grupo Análise. Não inclui Apoio Comercial, Propostas, RH, campanhas Iberdrola, Autos, penalizações financeiras, comissões ou notificações automáticas. A atribuição de clientes e vendas, os filtros e os rankings usam as fichas GOLDENERGY de RH. Consulte [Funcionários por operador](FUNCIONARIOS-OPERADORES.md) para as associações de conta e a ordem completa das migrações.

MEDEM é exclusivo da Iberdrola. A Gold Energy não permite inserir, editar ou importar vendas MEDEM. Eventuais vendas históricas MEDEM continuam na base de dados, mas não entram nas listagens, contagens, filtros ou correspondência de vendas na importação. Não é necessária migração.

## Instalação numa base CRM existente

1. Faça uma cópia de segurança da base e valide primeiro numa cópia de teste.
2. Aplique `packages/web/scripts/gold-energy-schema.sql` **antes** de arrancar a nova versão. Para um ficheiro SQLite local: `sqlite3 -bail /caminho/da/base.sqlite < packages/web/scripts/gold-energy-schema.sql`. Para uma base Turso/libSQL remota, execute o mesmo ficheiro na ferramenta de migração da base remota.
3. Aplique também as restantes [migrações desta versão](FUNCIONARIOS-OPERADORES.md#migrações-não-aplicadas-à-produção) antes de instalar o código. Por defeito, só o perfil Administrador tem acesso à Gold Energy. Pode delegar o acesso em **Utilizadores**, sem conceder as permissões da Iberdrola.

O SQL é aditivo e repetível. Cria apenas oito tabelas `gold_*` e os respetivos índices, sem copiar clientes, vendas, histórico ou metas. Não execute `db:push` na base de produção para aplicar esta alteração.

## Teste local automatizado

Na raiz do projeto, gere a definição do esquema num diretório temporário (o comando `generate` não se liga à base). O teste cria e elimina a sua própria base SQLite e utiliza apenas dados fictícios.

```bash
ddl_dir=$(mktemp -d)
(cd packages/web && bun x drizzle-kit generate --dialect sqlite --schema ./src/api/database/schema.ts --out "$ddl_dir")
TEST_CRM_SCHEMA=$(find "$ddl_dir" -maxdepth 1 -name '*.sql' -print -quit) \
  bun --no-env-file test packages/web/tools/gold-energy/isolation.test.ts packages/web/tools/permissions/navigation.test.ts
```

Os testes verificam o menu e as rotas, o arranque vazio, o acesso anónimo, as permissões, a numeração, a filtragem, a leitura das metas existentes, a importação e a igualdade do resultado do Painel Geral antes e depois da criação de registos Gold Energy.
### Vendas LUZ

CONVERTIDO conta como venda efetiva; os estados históricos, incluindo Em Fornecimento, não são migrados. O formulário e os novos estados são exclusivos de Gold Energy → Vendas → LUZ. Não requer migração.
