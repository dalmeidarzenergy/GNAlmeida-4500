import { not, sql, type SQLWrapper } from "drizzle-orm";

/** Registos MEDEM antigos da Gold são preservados, mas ficam fora do CRM ativo. */
export const legacyMedem = (service: SQLWrapper) => sql`coalesce(upper(trim(${service})), '') = 'MEDEM'`;
export const crmServiceScope = (gold: boolean, service: SQLWrapper) => gold ? not(legacyMedem(service)) : undefined;
