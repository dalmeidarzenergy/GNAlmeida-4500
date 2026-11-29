import { SETTINGS_PATH } from "../../api/shared/workspace-config";
import type { ReactNode } from "react";
import { Redirect, useLocation } from "wouter";
import { Loader2 } from "lucide-react";
import { authClient } from "../lib/auth";
import { useMe } from "../queries/me";
import { AppShell } from "./app-shell";
import { canAccess } from "../lib/work-areas";

function Loading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Loader2 className="animate-spin text-volt" />
    </div>
  );
}

export function Protected({ children }: { children: ReactNode }) {
  const { data: session, isPending } = authClient.useSession();
  const me = useMe(!!session);
  const [loc] = useLocation();
  if (isPending) return <Loading />;
  if (!session) return <Redirect to="/entrar" />;
  if (me.isLoading) return <Loading />;
  if (loc.replace(/\/$/, "") === SETTINGS_PATH && me.data?.role !== "admin") return <Redirect to="/" replace />;
  if (!canAccess(loc, me.data?.permissions)) return <Redirect to="/" replace />;
  return <AppShell>{children}</AppShell>;
}
