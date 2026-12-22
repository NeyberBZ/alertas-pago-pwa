import { supabase } from "./supabase";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const b64 = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);

  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }

  return output;
}

export async function activarPushVendedora(
  usuarioId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!("serviceWorker" in navigator)) {
  return { ok: false, error: "Sin Service Worker (revisa HTTPS o contexto seguro)." };
}
if (!("PushManager" in window)) {
  return { ok: false, error: "PushManager no disponible (en iOS instala la PWA en inicio)." };
}

  const vapidKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY || "").trim();
  if (!vapidKey) {
    return { ok: false, error: "Falta VITE_VAPID_PUBLIC_KEY." };
  }

  const permiso =
    Notification.permission === "default"
      ? await Notification.requestPermission()
      : Notification.permission;

  if (permiso !== "granted") {
    return { ok: false, error: "Permiso de notificaciones denegado." };
  }

  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey),
    }));

  const json = sub.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
    return { ok: false, error: "Suscripción incompleta." };
  }

  const { error } = await supabase.from("push_suscripciones").upsert(
    {
      usuario_id: usuarioId,
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      activo: true,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}