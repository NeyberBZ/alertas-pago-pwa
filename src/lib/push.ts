import { supabase } from "./supabase";

export interface ResultadoPush {
  ok: boolean;
  error?: string;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);

  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function validarClaveVapid(vapidKey: string): Uint8Array<ArrayBuffer> | null {
  try {
    const bytes = urlBase64ToUint8Array(vapidKey);
    if (bytes.length !== 65 || bytes[0] !== 0x04) {
      return null;
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function activarPushVendedora(
  usuarioId: string,
): Promise<ResultadoPush> {
  if (typeof window === "undefined") {
    return { ok: false, error: "Entorno sin ventana del navegador." };
  }

  if (!("serviceWorker" in navigator)) {
    return {
      ok: false,
      error: "Sin Service Worker (verifica HTTPS o contexto seguro).",
    };
  }

  if (!("PushManager" in window)) {
    return {
      ok: false,
      error:
        "PushManager no disponible (en iOS instala la PWA en inicio; en Android revisa servicios/permisos).",
    };
  }

  if (!("Notification" in window)) {
    return { ok: false, error: "Este navegador no soporta Notification API." };
  }

  const cleanUsuarioId = (usuarioId || "").trim();
  if (!cleanUsuarioId) {
    return { ok: false, error: "Selecciona una vendedora antes de activar." };
  }

  const vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY || "").trim();
  if (!vapidPublicKey) {
    return { ok: false, error: "Falta VITE_VAPID_PUBLIC_KEY en el entorno." };
  }

  const vapidBytes = validarClaveVapid(vapidPublicKey);
  if (!vapidBytes) {
    return {
      ok: false,
      error: "VITE_VAPID_PUBLIC_KEY no es una clave P-256 válida.",
    };
  }

  let permiso = Notification.permission;
  if (permiso === "default") {
    permiso = await Notification.requestPermission();
  }
  if (permiso !== "granted") {
    return {
      ok: false,
      error: "Permiso de notificaciones denegado en el navegador.",
    };
  }

  let registration: ServiceWorkerRegistration;
  try {
    registration =
      (await navigator.serviceWorker.getRegistration()) ??
      (await navigator.serviceWorker.ready);
    if (!registration.active) {
      registration = await navigator.serviceWorker.ready;
    }
  } catch (err) {
    console.error("[push] Error obteniendo Service Worker:", err);
    return {
      ok: false,
      error: "No se pudo inicializar el Service Worker.",
    };
  }

  let subscription: PushSubscription | null = null;
  try {
    subscription = await registration.pushManager.getSubscription();
  } catch (err) {
    console.warn("[push] getSubscription falló, se intentará subscribe():", err);
  }

  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: vapidBytes,
      });
    } catch (err) {
      const domErr = err as DOMException;
      console.error("[push] subscribe falló:", {
        name: domErr?.name,
        message: domErr?.message,
        err,
      });
      return {
        ok: false,
        error: `${domErr?.name || "PushError"}: ${
          domErr?.message || "El servicio push rechazó la suscripción."
        }`,
      };
    }
  }

  const json = subscription.toJSON();
  const endpoint = (json.endpoint ?? subscription.endpoint ?? "").trim();
  const p256dh = (
    json.keys?.p256dh ?? arrayBufferToBase64Url(subscription.getKey("p256dh"))
  ).trim();
  const auth = (
    json.keys?.auth ?? arrayBufferToBase64Url(subscription.getKey("auth"))
  ).trim();

  if (!endpoint || !p256dh || !auth) {
    return {
      ok: false,
      error: "La suscripción Push llegó incompleta (faltan endpoint o claves).",
    };
  }

  const { error } = await supabase.from("push_suscripciones").upsert(
    {
      usuario_id: cleanUsuarioId,
      endpoint,
      p256dh,
      auth,
      activo: true,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "endpoint" },
  );

  if (error) {
    console.error("[push] Error guardando en push_suscripciones:", error);
    return { ok: false, error: error.message };
  }

  return { ok: true };
}

export async function desactivarPushVendedora(): Promise<ResultadoPush> {
  if (!("serviceWorker" in navigator)) {
    return { ok: true };
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return { ok: true };

    const endpoint = subscription.endpoint;
    await subscription.unsubscribe().catch(() => {});

    const { error } = await supabase
      .from("push_suscripciones")
      .update({ activo: false, updated_at: new Date().toISOString() })
      .eq("endpoint", endpoint);

    if (error) {
      return { ok: false, error: error.message };
    }

    return { ok: true };
  } catch (err) {
    console.error("[push] Error desactivando suscripción:", err);
    return { ok: false, error: "No se pudo desactivar la suscripción." };
  }
}