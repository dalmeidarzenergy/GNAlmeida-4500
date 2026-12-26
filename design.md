# GNAlmeida — Design

**Conceito:** painel de controlo de uma empresa de energia solar. Grafite escuro como uma sala de controlo; o verde-lima elétrico marca o que está "ligado" (ações, progresso, valores positivos) e o âmbar é para avisos e pendentes.

## Cores
- Fundo `--bg` #0c0e0d · Superfície `--surface` #141715 · Superfície 2 `--surface-2` #1b1f1c
- Linha `--line` #262b27 · Texto `--ink` #eef2ea · Texto suave `--ink-2` #9aa39b · Apagado `--ink-3` #636b64
- Primária (lima) `--volt` #c6f432 · Âmbar `--amber` #f5a524 · Céu `--sky` #38bdf8 · Rosa `--rose` #f472b6 · Vermelho `--danger` #f05252

## Tipografia
- Títulos: **Sora** (600/700), com tracking apertado
- Corpo: **Poppins** (400/500), 14px
- Números/valores: **JetBrains Mono** (tabular)

## Layout
- Menu lateral fixo de 248px com grupos (Geral, Recursos Humanos, Vendas, Administração); no telemóvel abre como gaveta
- Conteúdo com largura máxima de 1400px e margem de 32px
- Cabeçalho de página: um rótulo em mono maiúsculas acima do título em Sora
- Cartões: raio de 14px, borda de 1px na cor da linha, sem sombras; o destaque faz-se com borda lima ou com um brilho subtil
- Tabelas densas com cabeçalho em maiúsculas e linhas a 52px

## Movimento
- Entrada em cascata dos KPIs e dos cartões (fade + subida de 8px, 40ms entre cada)
- Modais com fade e escala de 0.98 para 1

## Padrões
- Estados mostrados como pílulas com ponto colorido
- Sempre com estados de carregamento (skeletons) e estados vazios com ação
- Valores em €, no formato pt-PT

## Plano Mensal
- Página de Gestão de Empresa com a tipografia e os cartões do CRM. Fundo cinzento-azulado no modo claro, cabeçalho da tabela azul-petróleo `#1B5F7E` e linha de totais azul-claro `#DCECF5`, com superfícies equivalentes no modo escuro.
- Tabela compacta de largura total no computador; em espaço estreito, cada colaborador e o total passam a cartões de duas colunas. Verde e vermelho distinguem o sinal do lucro.
- O botão «Exportar PDF» descarrega a simulação atual em A4 horizontal, com tabela paginada e resumo mensal. Os logótipos RZ Energy e Iberdrola (Colaborador Oficial) aparecem no cabeçalho de todas as páginas. O PDF mantém o fundo branco e as cores dos totais e do lucro, independentemente do tema do CRM.

## Gestão de Territórios
- A página está no menu «Gestão Territorial», junto a «Terreno D2D» e «Histórico GPS», sem alterar o endereço ou as permissões.
- Uma linha por concelho, com distrito, sem campos Freguesia ou Aldeia na tabela, formulário ou modelo Excel. A migração usa a data de varrimento mais recente de cada concelho e mantém a tabela antiga intacta como histórico. O botão «Histórico» mostra as datas dos registos anteriores em modo de consulta.
- «KM» mostra os quilómetros de ida, de carro, desde a Rua do Mato, 1, 2000-531 Póvoa de Santarém, até à sede do concelho. O catálogo CAOP/OpenStreetMap é local e distingue concelho não reconhecido de ausência de rota exclusivamente por estrada.
- «Nº contratos» soma todo o histórico de Vendas no estado «Em Fornecimento» por concelho, sem depender da freguesia ou localidade da venda. O total só está disponível com acesso global a Vendas.
- «População residente» mostra a estimativa anual mais recente do INE e o ano de referência. «Taxa de penetração» divide os contratos em fornecimento pela população residente e só é apresentada com acesso global a Vendas. A app consulta o INE em segundo plano, sem bloquear a tabela, e conserva um catálogo validado como fallback.
- O Excel anterior continua a ser aceite: as colunas antigas são ignoradas e, para novos concelhos repetidos no mesmo ficheiro, fica a data mais recente. A importação não altera os concelhos já registados.
- A ação Eliminar pede confirmação e afeta só a linha ativa, sem alterar Vendas nem o arquivo histórico.
- Pesquisa, distrito e concelho ficam acima da tabela. Os filtros avançados, num painel recolhível com os mesmos controlos do CRM, combinam varrimento, descanso, contratos (só com acesso global a Vendas) e distância. A lista aplica os filtros antes de paginar, com 20 registos por página.
- O nome do concelho abre um detalhe só para perfis com acesso global a Vendas. A interface separa o total em fornecimento do total de todos os estados e agrupa os registos por funcionário e mês/ano da venda, com referências e estado atual, sem dados de clientes.
- Cada linha tem uma ação «PDF», também para perfis de consulta. O ficheiro A4 usa branco e azul-petróleo, um mapa numerado ligado às tabelas e cabeçalhos repetidos na paginação; a secção de penetração só existe no PDF de quem tem acesso global a Vendas.
- «Exportar PDF» fica ao lado de «Importar Excel» e também está disponível em consulta. Exporta a tabela completa dos resultados filtrados em A4 horizontal, com resumo dos filtros e cabeçalhos repetidos. Não inclui as fichas individuais nem dados de Vendas sem acesso global.

## Assistente do CRM
- Botão flutuante no canto inferior direito das páginas autenticadas, painel compacto com superfícies e tipografia do CRM; mantém a conversa durante a navegação, sem guardar transcrições no servidor.
- Ajuda em português, com consultas de leitura limitadas ao âmbito atual de vendas e clientes. O modelo recebe contagens e estados, nunca campos pessoais dos registos.
- Administradores podem rever e aplicar alterações textuais, avisos e atalhos permitidos no Painel e desfazer a última alteração. Pedidos de código geram apenas uma proposta textual. Sem alterações à identidade, navegação ou permissões existentes.
- Um clipe junto ao campo da mensagem permite selecionar ficheiros e removê-los antes de enviar. Os nomes aparecem apenas no chat local; os ficheiros seguem para a IA só no pedido em que são anexados.
- Um pedido explícito de preenchimento por fatura abre um rascunho novo no Simulador RES/NEG, com aviso de revisão e campos não identificados em branco. O cálculo, a gravação e o envio de propostas continuam a requerer ação do utilizador.

## Necessidades
- «Gestão de Empresa → Necessidades», logo abaixo de «Plano Mensal». Usa o cabeçalho e a tipografia do CRM, cartões adaptados ao tema, grelhas de consulta com cabeçalho carvão e totais sobre fundo cinzento.
- Parâmetros à esquerda e necessidade diária em destaque à direita; no telemóvel os cartões empilham e as tabelas deslizam na horizontal. O progresso usa a cor de ação do CRM e a verificação tem texto e ícone, além da cor.
- Metas e vendas são consultadas automaticamente para o mês selecionado, apenas com acesso às duas áreas e dentro do âmbito do utilizador. Só entram funcionários com a opção «Funcionário D2D Consulting» ativa; vendas sem comercial atribuído também não entram. A data da venda tem de pertencer ao mês selecionado. Anulações e baixas contam pela data da mudança do estado principal, apenas se também pertencer ao mês selecionado. «Pedido de Baixa» seguido de «Baixa» não conta duas vezes. Os números não são editados nem guardados no navegador.
- A data de referência (hoje por defeito, em Lisboa) está incluída nos dias em falta se for útil. Só os parâmetros de calendário são guardados no navegador, por conta e mês.
- O filtro «Comercial», junto ao mês, começa em «Todos os comerciais». Ao selecionar um nome, o resumo, as semanas e o PDF mostram apenas esse comercial, sem alterar os dados ou as permissões.
- «Descarregar PDF» no cabeçalho, também em modo de consulta. Exporta apenas o mês apresentado, no navegador, em A4 horizontal, com resumo e grelhas paginadas.

## Simulador RES/NEG
- A tarifa bi-horária pede os kWh em vazio e fora de vazio e soma-os automaticamente no campo de consumo total. Sem consumo num período, indica-se 0.
- Ao abrir propostas antigas, o total e a percentagem guardados são convertidos em kWh por período; não se alteram os registos guardados até gravar a proposta.

## Documentos dos funcionários
- A ficha guardada tem a aba «Documentos» a seguir a «Autos», com nome, data e tamanho dos anexos e ações de anexar e descarregar.
- Só quem pode editar a ficha tem acesso. Os ficheiros ficam na base de dados, fora das pastas públicas, e não são enviados ao Assistente.

## Energia, Telecomunicações e Segurança
- No menu lateral, «Agenda» é um link direto entre «Painel» e «Energia», com o mesmo endereço e permissões. Já não aparece em «Apoio Comercial».
- Depois de «Agenda», o menu lateral apresenta «Energia» com as subabas «Iberdrola» e «Gold Energy», por esta ordem e ao mesmo nível, «Telecomunicações» com as subabas «MEO», «NOS» e «VODAFONE», e «Segurança» com a subaba «Prosegur».
- As páginas de Telecomunicações e Segurança usam o cabeçalho habitual do CRM e, por agora, não apresentam conteúdo nem dados. «Auto Iberdrola» mantém-se em «Pagamentos».
- Em «Energia → Iberdrola», ficam apenas «Vendas», «Apoio Comercial», «Propostas» e «Análise», nesta ordem, com os mesmos links e permissões. Ao abrir um link direto de uma destas áreas, o menu expande os grupos até à página atual.

## Menu Gestão de Empresa
- «Recursos Humanos» e «Pagamentos» ficam dentro de «Gestão de Empresa», como grupos recolhíveis, sem alterar links ou permissões.

## Quadro de permissões
- Ao criar ou editar um utilizador, o quadro segue a mesma ordem e hierarquia do menu lateral. Cada grupo é recolhível e os seus controlos alteram as subabas em conjunto; um traço indica valores diferentes entre subabas.
- As páginas apresentam «Ver», «Editar» e «Visualizar». As páginas sem operações de escrita só apresentam «Ver». Páginas que já usam a mesma permissão continuam sincronizadas e estão identificadas. As permissões sem item de menu ficam em «Outras permissões».
- O menu e o quadro usam o mesmo catálogo. Uma nova página sem chave explícita recebe uma chave baseada no seu endereço e, por defeito, só é visível para administradores. Renomear um endereço que já tenha permissões guardadas deve preservar a sua chave. A autorização da API continua a ser feita no servidor.

## Gold Energy
- A Gold Energy disponibiliza LUZ, GÁS, DUAL e SOLAR. MEDEM é exclusivo da Iberdrola; os registos históricos Gold MEDEM não aparecem na operação corrente.
- «Energia → Gold Energy» contém «Painel Gold Energy», «Vendas» com Clientes e Vendas, e «Análise» com Relatórios, Evolução, Comparativo e Filtragem. Não inclui Apoio Comercial nem Propostas.
- Reutiliza a apresentação, filtros e cálculos comerciais do Painel Geral, com dados e metas Gold Energy. Não mostra indicadores globais de RH nem atalhos ou personalizações do Painel Geral.
- A área começa sem clientes, vendas, leads, reports, histórico ou metas. Usa tabelas e permissões próprias. Comerciais e equipas vêm do diretório comum; não copia campanhas, autos, comissões, alertas ou dados da Iberdrola. Na Filtragem, só está disponível a fonte de vendas do CRM Gold Energy.

## Telecomunicações e Segurança — áreas comerciais
- MEO, NOS, Vodafone e Prosegur têm Painel, Vendas → Clientes e Vendas, e Análise → Relatórios, Evolução, Comparativo e Filtragem. Mantêm o menu, cabeçalhos e componentes visuais do CRM.
- O formulário de venda usa cliente, comercial, data, estado e produto/pacote. Não usa campos, regras de faturação ou alertas de energia. O acesso é atribuído por marca e por aba em Utilizadores.

### Funcionários por operador

Manter a página e a ficha atuais na aba IBERDROLA. Usar navegação por abas com o mesmo estilo do CRM e uma tabela compacta nas restantes marcas, com formulário modal e estado vazio explícito. Em Utilizadores, mostrar as associações a fichas por operador num modal separado das permissões.

### Gold Energy · Vendas LUZ

Usar o formulário existente em duas colunas, com os campos na ordem da folha e Vendedor no fim. O estado de novos registos em branco é NÃO CONVERTIDO; nas edições, um estado em branco mantém o anterior.
