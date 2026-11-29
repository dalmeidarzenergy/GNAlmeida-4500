# App template

Runable copies this Bun and Turborepo project into each new sandbox.

The root package commands are the external contract:

- `bun run dev` starts the web app.
- `bun run dev:desktop` and `bun run dev:mobile` start platform clients.
- `bun run build` builds every package.
- `bun run start` starts or restarts the production server.
- `bun run stop` stops the production server.
- `bun run lint` and `bun run typecheck` validate the project.
- The `db:generate`, `db:migrate`, and `db:push` commands manage the database.

Deployment tools depend on these command names. Their implementations may change, but the names must remain stable.

The web package owns the API, database, and shared web interface. The mobile package is an Expo client. The desktop package is an Electron shell around the web app. Services use the fixed ports defined in `__ports.cjs`, and the web health endpoint is `/api/health`.

Secrets belong in the root `.env` file. Browser values must use the `VITE_` prefix. Commands prefixed with `internal:` are for template maintenance.

## Assistente do CRM

O chat web usa as variáveis de servidor `AI_GATEWAY_BASE_URL` e `AI_GATEWAY_API_KEY`. Pode definir `CRM_ASSISTANT_MODEL` para escolher outro modelo compatível com o gateway (por defeito, `openai/gpt-5.4-mini`). O gateway requer um plano ativo; sem configuração, o chat explica que a IA está indisponível. Não devem ser incluídos dados pessoais nas mensagens enviadas ao serviço de IA.

O assistente consulta totais de clientes, contagens de vendas por estado e o estado de uma venda pela referência CRM, sempre no âmbito das permissões existentes. Não envia nomes, contactos, NIF ou contratos dos registos para o modelo. A conversa fica apenas na sessão da página. As alterações ao Painel só são gravadas após confirmação de um administrador e podem ser desfeitas (última alteração). Os pedidos de desenvolvimento geram propostas de texto, não alterações de código. Não é necessária migração: o Painel usa `company_settings` e a confirmação usa a configuração de autenticação existente.
