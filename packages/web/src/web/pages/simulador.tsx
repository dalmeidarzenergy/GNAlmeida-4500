/**
 * Simulador RES/NEG — carrega a página standalone (public/simulador-res-neg.html)
 * num iframe em ecrã inteiro. Passa os dados do utilizador autenticado via postMessage
 * para que o simulador os use como dados do comercial e para o histórico centralizado.
 */
import { useEffect, useRef } from "react";
import { useSearch } from "wouter";
import { takeInvoiceDraft } from "../lib/invoice-draft";
import { useMe } from "../queries/me";

export default function SimuladorPage() {
  const { data: me } = useMe();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const params = new URLSearchParams(useSearch());
  // Uma proposta guardada e um rascunho de fatura nunca partilham o iframe.
  const proposal = params.get("proposta");
  const invoice = proposal ? null : params.get("fatura");
  const src = `/simulador-res-neg.html${proposal ? `?proposta=${encodeURIComponent(proposal)}` : invoice ? "?rascunho=1" : ""}`;

  // Envia dados do user e tema quando o iframe carrega e quando me muda
  useEffect(() => {
    const frame = iframeRef.current;
    if (!me || !frame) return;
    const sendUser = () => {
      const theme = document.documentElement.getAttribute("data-theme") || "dark";
      frame.contentWindow?.postMessage(
        {
          type: "rz-user",
          user: {
            name: me.name ?? "",
            email: me.email ?? "",
            phone: me.employee?.phone ?? me.phone ?? "",
            role: me.role,
            employeeId: me.employeeId,
          },
        },
        location.origin,
      );
      frame.contentWindow?.postMessage({ type: "theme", theme }, location.origin);
    };
    // iframe pode já estar loaded — tenta já
    sendUser();
    frame.addEventListener("load", sendUser);
    return () => frame.removeEventListener("load", sendUser);
  }, [me, src, invoice]);

  // Escuta mudanças de tema e propaga ao iframe
  useEffect(() => {
    const sendTheme = () => {
      const theme = document.documentElement.getAttribute("data-theme") || "dark";
      iframeRef.current?.contentWindow?.postMessage({ type: "theme", theme }, location.origin);
    };
    const observer = new MutationObserver(sendTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="-mx-4 -my-8 h-[100dvh] overflow-x-hidden lg:-mx-8">
      <iframe
        key={invoice ?? src}
        ref={iframeRef}
        src={src}
        onLoad={(e) => {
          if (!invoice || !me?.permissions["simulador-iberdrola"]?.view) return;
          const data = takeInvoiceDraft(me.id, invoice);
          e.currentTarget.contentWindow?.postMessage({ type: "rz-invoice-draft", data }, location.origin);
        }}
        title="Simulador RES/NEG"
        className="h-full w-full border-0"
        allow="geolocation"
      />
    </div>
  );
}