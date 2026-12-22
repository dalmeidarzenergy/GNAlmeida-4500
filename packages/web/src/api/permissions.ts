import { isCommercialPath } from "../shared/commercial-areas";
import { GOLD_ROOT, navItems, permissionKey } from "../shared/navigation";

/**
 * Modelo de permissões por utilizador.
 *
 * Cada módulo (item de menu / página) tem três interruptores independentes:
 *  - `view`: o utilizador vê a página e pode ler os dados
 *  - `edit`: o utilizador pode criar/alterar/eliminar nessa área
 *  - `readOnly` ("Visualizar"): cadeado explícito de só-leitura. Não alarga o que a
 *    pessoa vê; bloqueia a escrita. Ganha sempre ao `edit` (ver `effectivePermissions`).
 *
 * Os perfis (roles) continuam a existir como ponto de partida: escolher um perfil
 * preenche as permissões por defeito, e o administrador ajusta cada interruptor.
 * As permissões efetivas ficam gravadas por utilizador em `user_roles.permissions`
 * (JSON); quando nulas, usam-se as do perfil.
 */

export type Role = "admin" | "diretor" | "rh" | "backoffice" | "coordenador" | "chefe" | "vendedor";

export const ROLE_KEYS: Role[] = ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"];

export type ModuleKey = keyof typeof ACCESS | `page:/${string}`;
export type Permission = { view: boolean; edit: boolean; readOnly?: boolean };
export type Permissions = Record<ModuleKey, Permission>;

/** Que perfis veem / editam cada módulo por defeito. */
type ModuleAccess = { view: Role[]; edit: Role[] };

const ALL: Role[] = [...ROLE_KEYS];

const ACCESS = {
  painel: { view: ALL, edit: ["admin", "diretor"] },
  funcionarios: { view: ["admin", "diretor", "rh"], edit: ["admin", "diretor", "rh"] },
  departamentos: { view: ["admin", "diretor", "rh"], edit: ["admin", "diretor", "rh"] },
  equipas: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor", "rh"] },
  ausencias: { view: ["admin", "diretor", "rh", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  recrutamento: { view: ["admin", "diretor", "rh"], edit: ["admin", "diretor", "rh"] },
  "tabelas-comissionais": { view: ["admin", "diretor", "rh"], edit: ["admin", "diretor", "rh"] },
  "chefes-equipa": { view: ["admin", "diretor", "rh"], edit: ["admin", "diretor", "rh"] },
  "pagamentos": { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor", "rh"] },
  "auto-iberdrola": { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor", "rh"] },
  adiantamentos: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor", "rh"] },
  regras: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor", "rh"] },
  incentivos: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor", "rh"] },
  clientes: { view: ["admin", "diretor", "rh", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  "clientes-a-tratar": { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "rh", "chefe", "vendedor"] },
  vendas: { view: ["admin", "diretor", "rh", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  "vendas-criticas": { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  "estado-vtv": { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  w2l: { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  campanhas: { view: ["admin", "diretor", "rh", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  comercializadores: { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "rh"] },
  agenda: { view: ALL, edit: ALL },
  metas: { view: ["admin", "diretor", "rh", "chefe", "vendedor"], edit: ["admin", "diretor"] },
  "terreno-d2d": { view: ALL, edit: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe"] },
  "simulador-iberdrola": { view: ALL, edit: ["admin", "diretor", "rh"] },
  "simulador-medem": { view: ALL, edit: ["admin", "diretor", "rh"] },
  "simulador-potencia": { view: ALL, edit: ["admin", "diretor", "rh"] },
  propostas: { view: ALL, edit: ["admin", "diretor", "rh"] },
  "catalogo-simulador": { view: ["admin", "diretor", "rh", "backoffice"], edit: ["admin", "diretor"] },
  assinaturas: { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"] },
  "completar-iban": { view: ALL, edit: ALL },
  relatorios: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor"] },
  evolucao: { view: ["admin", "diretor", "rh", "chefe", "vendedor"], edit: ["admin", "diretor"] },
  comparativo: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor"] },
  medem: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor"] },
  filtragem: { view: ["admin", "diretor", "rh", "chefe"], edit: ["admin", "diretor"] },
  utilizadores: { view: ["admin", "diretor", "backoffice"], edit: ["admin", "diretor"] },
  empresa: { view: ["admin", "diretor", "rh", "backoffice"], edit: ["admin", "diretor"] },
  frota: { view: ["admin", "diretor", "rh", "backoffice", "coordenador", "chefe", "vendedor"], edit: ["admin", "diretor", "backoffice"] },
  "plano-mensal": { view: ["admin", "diretor", "rh", "backoffice"], edit: ["admin", "diretor", "rh", "backoffice"] },
  necessidades: { view: ["admin", "diretor", "rh", "backoffice"], edit: ["admin", "diretor", "rh", "backoffice"] },
  "gestao-territorios": { view: ["admin", "diretor", "rh", "backoffice"], edit: ["admin", "diretor", "backoffice"] },
} satisfies Record<string, ModuleAccess>;

const navigationPermissions = new Map([...navItems()].map((item) => [permissionKey(item), item]));
export const MODULE_KEYS: ModuleKey[] = [...new Set([...Object.keys(ACCESS) as (keyof typeof ACCESS)[], ...navigationPermissions.keys()])];

/** Módulos funcionais que não têm uma entrada própria no menu lateral. */
export const NON_NAV_LABELS: Partial<Record<ModuleKey, string>> = {
  "chefes-equipa": "Escalões de Chefe de Equipa",
};

function buildDefaults(): Record<Role, Permissions> {
  const map = {} as Record<Role, Permissions>;
  for (const role of ROLE_KEYS) {
    const perms = {} as Permissions;
    for (const key of MODULE_KEYS) {
      const a = (ACCESS as Partial<Record<ModuleKey, ModuleAccess>>)[key];
      const item = navigationPermissions.get(key);
      perms[key] = a
        ? { view: a.view.includes(role), edit: a.edit.includes(role) }
        : item?.tabOnly ? { view: ["admin", "diretor", "rh"].includes(role), edit: ["admin", "diretor", "rh"].includes(role) }
        : { view: role === "admin" || item?.defaultView === "all", edit: role === "admin" && !!item && (item.to.startsWith(`${GOLD_ROOT}/`) || isCommercialPath(item.to)) && item.viewOnly !== true };
    }
    map[role] = perms;
  }
  return map;
}

/** Permissões por defeito de cada perfil (ponto de partida, não um limite). */
export const ROLE_DEFAULTS: Record<Role, Permissions> = buildDefaults();

/** Clone profundo das permissões por defeito de um perfil. */
export function defaultsForRole(role: Role): Permissions {
  const src = ROLE_DEFAULTS[role];
  const out = {} as Permissions;
  for (const key of MODULE_KEYS) out[key] = { ...src[key] };
  return out;
}

/**
 * Permissões efetivas: sobrepõe o JSON gravado por utilizador às do perfil.
 * Com "Visualizar" ligado a escrita fica bloqueada, mesmo que "Editar" esteja ligado.
 */
export function effectivePermissions(role: Role, override: Partial<Permissions> | null | undefined): Permissions {
  const base = ROLE_DEFAULTS[role];
  const out = {} as Permissions;
  for (const key of MODULE_KEYS) {
    const o = override?.[key];
    const viewOnly = navigationPermissions.get(key)?.viewOnly === true;
    const readOnly = !viewOnly && !!o?.readOnly;
    out[key] = {
      view: o ? !!o.view : base[key].view,
      edit: !viewOnly && !readOnly && (o ? !!o.edit : base[key].edit),
      readOnly,
    };
  }
  return out;
}
