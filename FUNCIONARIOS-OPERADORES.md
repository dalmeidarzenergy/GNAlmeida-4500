# Funcionários por operador

Em **Gestão de Empresa → Recursos Humanos → Funcionários**, a página completa e todas as fichas existentes ficam em **IBERDROLA**. **GOLDENERGY**, **NOS**, **MEO**, **VODAFONE** e **PROSEGUR** começam sem fichas e têm registo próprio.

## Configurar o mesmo login em várias marcas

1. Em RH, crie uma ficha ativa no separador de cada operador em que a pessoa trabalha.
2. Em **Definições → Utilizadores → Fichas por operador**, associe essas fichas à mesma conta. A associação é explícita; o email e a ficha IBERDROLA nunca contam como associação a outra marca.
3. Em **Permissões por área**, atribua **Ver** e, quando aplicável, **Editar** em cada página de CRM. Associar uma ficha não dá permissões. Administradores e diretores com acesso ao módulo podem gerir os registos desse operador; os restantes perfis só acedem aos registos da sua ficha ativa. As permissões dos separadores de RH são independentes das permissões de CRM.

Os clientes e vendas históricos não mudam de ficha automaticamente. Um administrador ou diretor com permissão de edição deve abrir os registos e escolher uma ficha ativa do operador para os reatribuir. Sem essa intervenção, os registos históricos continuam visíveis aos perfis de gestão autorizados, mas não são atribuídos implicitamente a um novo login.

## Migrações (não aplicadas à produção)

Faça uma cópia de segurança e valide numa cópia da base. Com as escritas da aplicação pausadas, aplique os ficheiros abaixo por ordem, antes de arrancar o novo código. Use um executor que preserve as transações dos ficheiros (`sqlite3 -bail` para SQLite local). Não use `db:push` como substituto destas migrações.

1. `packages/web/scripts/gold-energy-schema.sql` e `packages/web/migrations/commercial-areas.sql`: pré-requisitos, repetíveis.
2. `packages/web/migrations/operator-staff.sql`: aplicar **uma única vez**. Adiciona o operador às fichas e a tabela de associações, sem copiar nem remover fichas.
3. `packages/web/migrations/iberdrola-sale-references.sql`: repetível. Muda `VD-AAAA-NNNN` para `IB-AAAA-NNNN` na tabela `sales`; os IDs, o ano, a sequência e as relações mantêm-se. Não toca nas referências Gold Energy (`GE-`) nem nas outras marcas. Se detetar duas vendas com a mesma referência após a conversão, a transação é revertida: reveja os duplicados na cópia antes de retomar. As novas referências IBERDROLA usam `IB-` e continuam a sequência existente.

Se for necessário reverter a instalação antes de voltar a aceitar escritas, restaure o código anterior e a cópia de segurança em conjunto. Depois de aceitar escritas, planeie a reversão sem perder faturação ou registos novos; não restaure a cópia diretamente.
