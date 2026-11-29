import { SETTINGS_PATH } from "../api/shared/workspace-config";
import { Suspense, lazy } from "react";
import { Redirect, Route, Switch, useSearch } from "wouter";
import { Provider } from "./components/provider";
import { Protected } from "./components/protected";
import SignInPage from "./pages/sign-in";
import WorkAreaSelector from "./pages/work-area-selector";
import { PANEL_PATH } from "./lib/work-areas";

/** Páginas carregadas só quando abertas (code-splitting), para o bundle inicial ficar leve. */
const Dashboard = lazy(() => import("./pages/index"));
const SupplierPanel = lazy(() => import("./pages/supplier-panel"));

function PanelPage() {
  const areaId = new URLSearchParams(useSearch()).get("area");
  return areaId === null ? <Dashboard /> : <SupplierPanel areaId={areaId} />;
}
const EmployeesPage = lazy(() => import("./pages/employees"));
const DepartmentsPage = lazy(() => import("./pages/departments"));
const TeamsPage = lazy(() => import("./pages/teams"));
const AbsencesPage = lazy(() => import("./pages/absences"));
const RecruitmentPage = lazy(() => import("./pages/recruitment"));
const ClientsPage = lazy(() => import("./pages/clients"));
const ClientesATratarPage = lazy(() => import("./pages/clientes-a-tratar"));
const ReportsVendaPage = lazy(() => import("./pages/reports-venda"));
const SalesPage = lazy(() => import("./pages/sales"));
const CriticalSalesPage = lazy(() => import("./pages/critical-sales"));
const VtvStatusPage = lazy(() => import("./pages/vtv-status"));
const W2lPage = lazy(() => import("./pages/w2l"));
const SaleSummaryPage = lazy(() => import("./pages/sale-summary"));
const SalesImportPage = lazy(() => import("./pages/sales-import"));
const TargetsPage = lazy(() => import("./pages/targets"));
const CampaignsPage = lazy(() => import("./pages/campaigns"));
const CatalogoSimuladorPage = lazy(() => import("./pages/catalogo-simulador"));
const SuppliersPage = lazy(() => import("./pages/comercializadores"));
const ReportsPage = lazy(() => import("./pages/reports"));
const EvolutionPage = lazy(() => import("./pages/evolution"));
const ComparisonPage = lazy(() => import("./pages/comparison"));
const MedemPage = lazy(() => import("./pages/medem"));
const FiltragemPage = lazy(() => import("./pages/filtragem"));
const CommissionTablesPage = lazy(() => import("./pages/commission-tables"));
const PaymentsPage = lazy(() => import("./pages/payments"));
const IberdrolaPage = lazy(() => import("./pages/iberdrola"));
const AutosPage = lazy(() => import("./pages/iberdrola-autos"));
const AdiantamentosPage = lazy(() => import("./pages/adiantamentos"));
const RegrasPage = lazy(() => import("./pages/regras"));
const IncentivosPage = lazy(() => import("./pages/incentivos"));
const UsersPage = lazy(() => import("./pages/users"));
const AgendaPage = lazy(() => import("./pages/agenda"));
const D2DPage = lazy(() => import("./pages/d2d"));
const HistoricoGpsPage = lazy(() => import("./pages/historico-gps"));
const SimuladorPage = lazy(() => import("./pages/simulador"));
const SimuladorMedemPage = lazy(() => import("./pages/simulador-medem"));
const SimuladorPotenciaPage = lazy(() => import("./pages/simulador-potencia"));
const AssinaturasPage = lazy(() => import("./pages/assinaturas"));
const CompletarIbanPage = lazy(() => import("./pages/completar-iban"));
const PropostasPage = lazy(() => import("./pages/propostas"));
const EmpresaPage = lazy(() => import("./pages/empresa"));
const CentroCustosPage = lazy(() => import("./pages/centro-custos"));
const FrotaPage = lazy(() => import("./pages/frota"));
const PlanoMensalPage = lazy(() => import("./pages/plano-mensal"));
const GestaoTerritoriosPage = lazy(() => import("./pages/gestao-territorios"));

const WorkspaceSettings = lazy(() => import("./pages/workspace-settings"));

const routes: [string, React.ComponentType][] = [
  ["/agenda", AgendaPage],
  ["/funcionarios", EmployeesPage],
  ["/departamentos", DepartmentsPage],
  ["/equipas", TeamsPage],
  ["/ausencias", AbsencesPage],
  ["/recrutamento", RecruitmentPage],
  ["/tabelas-comissionais", CommissionTablesPage],
  ["/pagamentos", PaymentsPage],
  ["/auto-iberdrola", IberdrolaPage],
  ["/autos", AutosPage],
  ["/adiantamentos", AdiantamentosPage],
  ["/regras", RegrasPage],
  ["/incentivos", IncentivosPage],
  ["/empresa", EmpresaPage],
  ["/centro-custos", CentroCustosPage],
  ["/frota", FrotaPage],
  ["/plano-mensal", PlanoMensalPage],
  ["/gestao-territorios", GestaoTerritoriosPage],
  ["/clientes", ClientsPage],
  ["/clientes-a-tratar", ClientesATratarPage],
  ["/reports-venda", ReportsVendaPage],
  ["/vendas/importar", SalesImportPage],
  ["/vendas", SalesPage],
  ["/vendas-criticas", CriticalSalesPage],
  ["/estado-vtv", VtvStatusPage],
  ["/w2l", W2lPage],
  ["/venda/:id", SaleSummaryPage],
  ["/campanhas", CampaignsPage],
  ["/comercializadores", SuppliersPage],
  ["/catalogo-simulador", CatalogoSimuladorPage],
  ["/metas", TargetsPage],
  ["/relatorios", ReportsPage],
  ["/evolucao", EvolutionPage],
  ["/comparativo", ComparisonPage],
  ["/medem", MedemPage],
  ["/filtragem", FiltragemPage],
  ["/utilizadores", UsersPage],
  [SETTINGS_PATH, WorkspaceSettings],
  ["/terreno-d2d", D2DPage],
  ["/historico-gps", HistoricoGpsPage],
  ["/simulador-res-neg", SimuladorPage],
  ["/simulador-medem", SimuladorMedemPage],
  ["/simulador-potencia", SimuladorPotenciaPage],
  ["/assinaturas", AssinaturasPage],
  ["/propostas", PropostasPage],
  ["/completar-iban", CompletarIbanPage],
  [PANEL_PATH, PanelPage],
  ["/", WorkAreaSelector],
];

function App() {
  return (
    <Provider>
      <Switch>
        <Route path="/entrar" component={SignInPage} />
        {routes.map(([path, C]) => (
          <Route key={path} path={path}>
            <Protected>
              <Suspense fallback={null}>
                <C />
              </Suspense>
            </Protected>
          </Route>
        ))}
        <Route>
          <Redirect to="/" replace />
        </Route>
      </Switch>
    </Provider>
  );
}

export default App;
