import { useEffect, useRef, useState } from "react";
import { Bell, BellRing, Volume2 } from "lucide-react";
import { supabase } from "./lib/supabase";
import { activarPushVendedora } from "./lib/push";

interface Vendedora {
  id: string;
  nombre: string;
  email: string;
}

interface AlertaPago {
  id: string;
  billetera: string;
  monto: number | null;
  remitente: string | null;
  texto_raw: string | null;
  creado_en: string;
}

function sonarCampana() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === "suspended") {
      void ctx.resume();
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.22);
  } catch {}
}

export default function App() {
  const [vendedoras, setVendedoras] = useState<Vendedora[]>([]);
  const [vendedoraId, setVendedoraId] = useState<string>(
    () => localStorage.getItem("alerta_vendedora_id") || "",
  );
  const [alertas, setAlertas] = useState<AlertaPago[]>([]);
  const [banner, setBanner] = useState<AlertaPago | null>(null);
  const [estadoPush, setEstadoPush] = useState<string>("");
  const [pushActivo, setPushActivo] = useState<boolean>(false);
  const [cargando, setCargando] = useState<boolean>(false);
  const audioHabilitado = useRef(false);

  async function cargarAlertas() {
    const { data } = await supabase
      .from("pagos_digitales_alertas")
      .select("id, billetera, monto, remitente, texto_raw, creado_en")
      .order("creado_en", { ascending: false })
      .limit(30);
    if (data) setAlertas(data);
  }

  useEffect(() => {
    supabase
      .from("usuarios_pos")
      .select("id, nombre, email")
      .eq("rol", "cajero")
      .eq("activo", true)
      .order("nombre")
      .then(({ data }) => {
        if (data && data.length > 0) {
          setVendedoras(data);
          setVendedoraId((actual) => actual || data[0].id);
        }
      });

    void cargarAlertas();

    const canal = supabase
      .channel("alertas-pagos-vivo")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "pagos_digitales_alertas" },
        (payload) => {
          const nueva = payload.new as AlertaPago;
          setAlertas((prev) =>
            [nueva, ...prev.filter((x) => x.id !== nueva.id)].slice(0, 30),
          );
          setBanner(nueva);
          if (audioHabilitado.current) sonarCampana();
        },
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void cargarAlertas();
        }
      });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void cargarAlertas();
      }
    };

    window.addEventListener("online", cargarAlertas);
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      window.removeEventListener("online", cargarAlertas);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(canal);
    };
  }, []);

  useEffect(() => {
    let cancelado = false;
    async function checkSub() {
      if (!vendedoraId || !("serviceWorker" in navigator)) return;
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub?.endpoint || cancelado) {
        if (!cancelado) setPushActivo(false);
        return;
      }
      const { data } = await supabase
        .from("push_suscripciones")
        .select("id")
        .eq("usuario_id", vendedoraId)
        .eq("endpoint", sub.endpoint)
        .eq("activo", true)
        .maybeSingle();
      if (!cancelado) setPushActivo(Boolean(data));
    }
    void checkSub();
    return () => {
      cancelado = true;
    };
  }, [vendedoraId]);

  async function onActivar() {
    audioHabilitado.current = true;
    if (!vendedoraId || cargando) return;
    setCargando(true);
    localStorage.setItem("alerta_vendedora_id", vendedoraId);
    setEstadoPush("Vinculando dispositivo...");

    try {
      const res = await activarPushVendedora(vendedoraId);
      if (res.ok) {
        setPushActivo(true);
        setEstadoPush("Notificaciones activas en este celular.");
      } else {
        setEstadoPush(res.error || "No se pudo activar.");
      }
    } catch (err) {
      console.error("[push] onActivar error:", err);
      const msg =
        err instanceof DOMException
          ? `${err.name}: ${err.message}`
          : "Error inesperado al activar notificaciones.";
      setEstadoPush(msg);
    } finally {
      setCargando(false);
    }
  }

  return (
    <main className="min-h-dvh bg-slate-950 text-slate-100 p-4 max-w-md mx-auto space-y-4">
      <header className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold">Pagos Digitales</h1>
          <p className="text-xs text-slate-400">Avisos en vivo para vendedoras</p>
        </div>
        <button
          type="button"
          onClick={() => {
            audioHabilitado.current = true;
            sonarCampana();
          }}
          className="px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-xs inline-flex items-center gap-1.5"
        >
          <Volume2 className="w-3.5 h-3.5" />
          Sonido
        </button>
      </header>

      <section className="rounded-3xl bg-slate-900 border border-slate-800 p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-full bg-slate-800 text-emerald-400 flex items-center justify-center shrink-0">
            {pushActivo ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
          </div>
          <div>
            <p className="text-sm font-semibold">Vincular celular</p>
            <p className="text-xs text-slate-400">
              {pushActivo ? "Activo para este cajero" : "Pendiente de activar"}
            </p>
          </div>
        </div>

        <select
          value={vendedoraId}
          onChange={(e) => setVendedoraId(e.target.value)}
          className="w-full rounded-2xl bg-slate-800 border border-slate-700 px-3.5 py-2.5 text-sm"
        >
          {vendedoras.map((v) => (
            <option key={v.id} value={v.id}>
              {v.nombre}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={cargando || !vendedoraId}
          onClick={onActivar}
          className="w-full rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold py-3 text-sm disabled:opacity-50"
        >
          {cargando ? "Activando..." : pushActivo ? "Revalidar notificación" : "Activar notificación"}
        </button>

        {estadoPush && <p className="text-xs text-emerald-300">{estadoPush}</p>}
      </section>

      {banner && (
        <section className="rounded-3xl bg-emerald-500/15 border border-emerald-400/40 p-4">
          <div className="text-[11px] uppercase tracking-wide text-emerald-300 font-semibold">
            Nuevo pago · {banner.billetera}
          </div>
          <div className="text-2xl font-bold mt-1">
            {banner.monto != null ? `S/ ${Number(banner.monto).toFixed(2)}` : "Abono recibido"}
          </div>
          <p className="text-xs text-slate-300 mt-1">
            {banner.texto_raw || banner.remitente || "Confirmado por billetera"}
          </p>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="text-xs font-semibold text-slate-400 uppercase px-1">
          Últimos pagos
        </h2>
        {alertas.map((a) => (
          <div
            key={a.id}
            className="rounded-2xl bg-slate-900 border border-slate-800 p-3 flex items-center justify-between gap-3"
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{a.billetera}</div>
              <div className="text-xs text-slate-400 truncate">
                {a.texto_raw || a.remitente || "—"}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-sm font-bold text-emerald-400">
                {a.monto != null ? `S/ ${Number(a.monto).toFixed(2)}` : "—"}
              </div>
              <div className="text-[11px] text-slate-500">
                {new Date(a.creado_en).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </div>
            </div>
          </div>
        ))}
      </section>
    </main>
  );
}