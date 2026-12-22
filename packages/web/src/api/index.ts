import type { RouterClient } from "@orpc/server";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_UPLOAD_BODY } from "./shared/crm-assistant-files";
import { createApp } from "./__core/app";
import { auth } from "./auth";
import { ping } from "./routes/ping";
import { me, users } from "./routes/users";
import { hr } from "./routes/hr";
import { employeeDocumentsRoute } from "./routes/employee-documents";
import { MAX_EMPLOYEE_DOCUMENT_BYTES } from "./shared/employee-documents";
import { recruitment } from "./routes/recruitment";
import { commissionTablesRoute } from "./routes/commission-tables";
import { chiefTablesRoute } from "./routes/chief-tables";
import { paymentsRoute } from "./routes/payments";
import { iberdrolaRoute, iberdrolaRoutes } from "./routes/iberdrola";
import { rulesRoute } from "./routes/rules";
import { advancesRoute } from "./routes/advances";
import { filtragemRoute, goldFiltragem } from "./routes/filtragem";
import { operatorStaff } from "./routes/operator-staff";
import { commercialAreas } from "./routes/commercial-areas";
import { necessidades } from "./routes/necessidades";
import { sales, goldSales } from "./routes/sales";
import { crmAssistant } from "./routes/crm-assistant";
import { reports, goldReports } from "./routes/reports";
import { campaigns } from "./routes/campaigns";
import { suppliersRoute } from "./routes/suppliers";
import { agenda } from "./routes/agenda";
import { d2d } from "./routes/d2d";
import { fleet } from "./routes/fleet";
import { territories } from "./routes/territories";
import { simulador } from "./routes/simulador";
import { incentivesRoutes } from "./routes/incentives";
import { notificationsRoute } from "./routes/notifications";
import { simuladorStore } from "./lib/simulador-store";
import { simuladorCatalogo } from "./routes/simulador-catalogo";
import { propostas } from "./routes/propostas";
import { companyRoute } from "./routes/company";
import { assinaturas, assinaturasRoutes } from "./routes/assinaturas";
import { syncCatalog } from "./routes/campaigns";
import { handle as aiHandle } from "./lib/simulador-ai.mjs";
import { handle as campanhasHandle } from "./lib/simulador-campanhas.mjs";

export const router = {
  ping,
  me,
  users,
  hr,
  employeeDocuments: employeeDocumentsRoute,
  recruitment,
  commissionTables: commissionTablesRoute,
  chiefTables: chiefTablesRoute,
  payments: paymentsRoute,
  iberdrola: iberdrolaRoute,
  rules: rulesRoute,
  advances: advancesRoute,
  filtragem: filtragemRoute,
  gold: { sales: goldSales, reports: goldReports, filtragem: goldFiltragem },
  commercialAreas,
  operatorStaff,
  sales,
  necessidades,
  crmAssistant,
  reports,
  campaigns,
  suppliersRoute,
  agenda,
  incentives: incentivesRoutes,
  notifications: notificationsRoute,
  simuladorCatalogo,
  propostas,
  fleet,
  territories,
  company: companyRoute,
  assinaturas,
};

export type AppRouter = typeof router;
/** Typed client for the router — used by the web and mobile api clients. */
export type AppRouterClient = RouterClient<AppRouter>;

const app = createApp(router);
d2d(app);
simulador(app);
iberdrolaRoutes(app);
assinaturasRoutes(app);
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

// Simulador RES/NEG — backend routes
app.all("/api/ai", (c) => aiHandle(c.req.raw, process.env));
app.all("/api/campanhas", async (c) => {
  const res = await campanhasHandle(c.req.raw, process.env, simuladorStore);
  // Nao usar fire-and-forget: a resposta fecha e a promise e abortada a meio,
  // deixando a sincronizacao por concluir. Esperamos por ela.
  if (c.req.method === "POST" && res.ok) await syncCatalog();
  return res;
});

// Alinhar o catalogo com o CRM no arranque. Uma instalacao nova (ou uma BD
// restaurada) semeia o catalogo a partir de public/campanhas.json, que tem
// planos historicos sem campanha no CRM. Sem isto, esses planos ficavam
// visiveis ate alguem criar ou editar uma campanha.
syncCatalog()
  .then(({ created, removed }) => {
    if (created.length || removed.length) {
      console.log(`[simulador] catalogo alinhado com o CRM: +${created.length} -${removed.length}`);
    }
  })
  .catch((e) => console.error("[simulador] falha ao alinhar o catalogo:", e));

// Limitar o multipart antes de o codec RPC o ler para memória.
export default new Hono()
  .use("/api/rpc/crmAssistant/attachments", bodyLimit({
    maxSize: MAX_UPLOAD_BODY,
    onError: (c) => c.json({ code: "PAYLOAD_TOO_LARGE", status: 413, message: "O limite total é de 8 MB por mensagem." }, 413),
  }))
  .use("/api/rpc/employeeDocuments/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "private, no-store");
  })
  .use("/api/rpc/employeeDocuments/upload", bodyLimit({
    maxSize: MAX_EMPLOYEE_DOCUMENT_BYTES + 128 * 1024,
    onError: (c) => c.json({ code: "PAYLOAD_TOO_LARGE", status: 413, message: "O limite é de 6 MB por ficheiro." }, 413),
  }))
  .route("/", app);
