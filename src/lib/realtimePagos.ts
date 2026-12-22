import { supabase } from "./supabase";

export interface PagoAlertaRow {
  id: string;
  evento_key: string;
  billetera: string;
  monto: number | null;
  remitente: string | null;
  texto_raw: string | null;
  creado_en: string | null;
}

export function suscribirPagosEntrantes(
  onPagoInsertado: (pago: PagoAlertaRow) => void,
) {
  const canal = supabase
    .channel("pagos-digitales-realtime")
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "pagos_digitales_alertas",
      },
      (payload) => {
        const nuevo = payload.new as PagoAlertaRow;
        if (!nuevo?.id) return;
        window.dispatchEvent(new CustomEvent("pos:pago-entrante", { detail: nuevo }));
        onPagoInsertado(nuevo);
      },
    )
    .subscribe();

  return () => {
    supabase.removeChannel(canal);
  };
}