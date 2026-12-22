import { PageHeader } from "../components/ui/kit";
import { TELECOM_SECTION } from "../../shared/navigation";

export function EnergyIberdrolaPage() {
  return <PageHeader eyebrow="Energia" title="Iberdrola" />;
}

export function TelecomProviderPage({ title }: { title: string }) {
  return <PageHeader eyebrow={TELECOM_SECTION} title={title} />;
}

export function SecurityPage() {
  return <PageHeader title="Segurança" />;
}

export function ProsegurPage() {
  return <PageHeader eyebrow="Segurança" title="Prosegur" />;
}