# Áreas comerciais — MEO, NOS, Vodafone e Prosegur

Cada marca tem sete páginas: Painel, Clientes, Vendas, Relatórios, Evolução, Comparativo e Filtragem.

- **Clientes:** registo e edição de nome, comercial e telefone opcional.
- **Vendas:** registo e edição de cliente, comercial, data, produto/pacote e estado (Em análise, Ativa ou Cancelada).
- **Análise:** resumo mensal, relatório por comercial, evolução de 12 meses, comparação com o mês anterior e filtros de vendas.
- **Permissões:** só os administradores têm acesso por defeito. Em Utilizadores, atribua Ver e, quando disponível, Editar por marca e por aba. Administradores e diretores autorizados acedem aos registos da marca; os restantes perfis autorizados acedem apenas aos seus registos, através de uma ficha ativa da marca, explicitamente associada à conta. Para configurar associações e aplicar as migrações por ordem, consulte [Funcionários por operador](FUNCIONARIOS-OPERADORES.md).

## Instalação

Antes de arrancar esta versão numa base existente, faça uma cópia de segurança e aplique `packages/web/migrations/commercial-areas.sql`. Para SQLite local:

```bash
sqlite3 -bail /caminho/da/base.sqlite < packages/web/migrations/commercial-areas.sql
```

A migração cria duas tabelas e os índices correspondentes. É aditiva e repetível. Não copia vendas de Energia, não altera o Painel Geral e não adiciona regras de energia às novas marcas. Cada marca começa sem clientes e sem vendas.

## Verificação local

Os testes em `packages/web/tools/gold-energy/isolation.test.ts` e `packages/web/tools/permissions/navigation.test.ts` cobrem as novas marcas com dados fictícios, usando o procedimento de teste em `GOLD-ENERGY.md`.