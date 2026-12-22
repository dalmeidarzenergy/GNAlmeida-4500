import type { ReactNode } from "react";
import { Redirect, useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { canAccess, firstAccessiblePage } from "../../shared/navigation";
import { authClient } from "../lib/auth";
import { useMe } from "../queries/me";
import { AppShell } from "./app-shell";

function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Loader2 className="animate-spin text-volt" />
    </div>
  );
}

export function Protected({ children, permissionPath }: { children: ReactNode; permissionPath?: string }) {
  const { data: session, isPending } = authClient.useSession();
  const me = useMe(!!session);
  const [loc] = useLocation();
  if (isPending) return <Loading />;
  if (!session) return <Redirect to="/entrar" />;
  if (me.isLoading) return <Loading />;
  if (!me.data) return <AppShell><p role="alert">Não foi possível carregar as permissões.</p></AppShell>;
  if (!canAccess(permissionPath ?? loc, me.data.permissions)) {
    const fallback = firstAccessiblePage(me.data.permissions);
    return fallback && fallback !== loc
      ? <Redirect to={fallback} replace />
      : <AppShell><p role="alert">Não tem acesso a nenhuma página.</p></AppShell>;
  }
  return <AppShell>{children}</AppShell>;
}
