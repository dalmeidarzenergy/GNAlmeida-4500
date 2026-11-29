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

## Seletor de áreas
- A entrada autenticada abre «Onde vamos trabalhar?», com sete opções na ordem pedida e um atalho separado para o Painel geral, sujeito a permissão. O ecrã usa Sora, Poppins e as cores atuais do CRM, em ambos os temas, sem menu lateral.
- A grelha tem três colunas em ecrãs largos, duas em ecrãs médios e uma no telemóvel. As áreas acessíveis têm seta e foco visível; «Em breve» e «Sem acesso» distinguem estados indisponíveis sem depender só da cor.
- O menu lateral das páginas acompanha a área da rota e mostra apenas módulos permitidos; «Mudar de área» regressa ao seletor, também na gaveta móvel.

## Áreas e tipos de venda
- Em Definições, um atalho fixo para administradores abre um editor em quatro secções: Áreas e menus, Comercializadores, Tipos de venda e Formulários. Usar os cartões, controlos, tipos e cores atuais, com uma ação explícita para guardar o conjunto de alterações.
- As subáreas usam a grelha do seletor; «Todas as vendas» é um atalho permanente para a vista geral. Nas vendas, o filtro e a coluna de tipo distinguem registos sem classificação; as colunas personalizadas ficam disponíveis na lista e no Excel.

## Painel geral de subárea
- Uma subárea com comercializador abre o seu «Painel geral» quando o utilizador tem acesso a Painel e Vendas. O mesmo atalho aparece no menu lateral, também na gaveta móvel. O Painel geral do CRM continua no seletor principal, sem contexto de subárea.
- O cabeçalho mostra mês, saudação, comercializador, filtros de serviço, chefe de equipa, funcionário e mês/ano, e a ação contextual «Nova venda». Quatro cartões: em fornecimento e variação mensal, meta mensal do comercializador, vendas registadas e em fornecimento no intervalo. O gráfico usa janelas de 3, 6, 12 meses ou todo o histórico até ao mês escolhido.
- Ranking de vendedores e chefes de equipa (membros + chefe na data da venda) e grelha de vendas por estado; sempre limitados ao comercializador, permissões e filtros. A meta mensal é independente das metas globais e o progresso usa as vendas visíveis do mês da meta. Os totais são por data da venda e os estados são os atuais.
- Reutilizar controlos, cartões e gráficos do CRM, com leitura em coluna no telemóvel. Sem RH, metas globais ou atalhos para Definições. Contextos inválidos têm um estado indisponível explícito, sem mostrar dados globais.

## Comercializadores e operadores
- Nas Definições, classificar empresas como Comercializador (Energia) ou Operador (Telecomunicações). Os operadores conhecidos MEO, NOS e Vodafone têm classificação inicial editável.
- Em Formulários, criar, nomear e arquivar botões de serviço de telecomunicações e escolher os operadores onde aparecem. O identificador não muda quando o botão é renomeado; as vendas anteriores permanecem acessíveis.
- O formulário Nova venda e os filtros usam a configuração da empresa. O painel global separa Energia e Telecomunicações e não usa metas globais de energia na vista de telecomunicações.
