// Turn on break alerts on this device: the same subscription the attendance
// screen makes on Break In. The person in charge and the back office need it
// too, and they may never press Break In on the OS (Over Break control,
// owner 2026-12-08).
import { getAuth, getAuthHeaders } from "@/lib/auth";

export async function subscribeBreakPush(): Promise<"on" | "unsupported" | "denied" | "failed"> {
  try {
    if (typeof window === "undefined" || !("serviceWorker" in navigator) || !("PushManager" in window)) {
      return "unsupported";
    }
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      await Notification.requestPermission().catch(() => {});
    }
    if (typeof Notification !== "undefined" && Notification.permission === "denied") return "denied";
    const reg = await navigator.serviceWorker.register("/sw-push.js");
    await navigator.serviceWorker.ready;
    const a = getAuth();
    if (!a) return "failed";
    const keyRes = await fetch(`/api/attendance/vapid-public-key`, {
      credentials: "same-origin", headers: getAuthHeaders(a),
    });
    if (!keyRes.ok) return "failed";
    const { public_key: vapidKey } = (await keyRes.json()) as { public_key: string };
    if (!vapidKey) return "failed";
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKey });
    const j = sub.toJSON();
    const res = await fetch(`/api/attendance/break-push-subscribe`, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...getAuthHeaders(a) },
      body: JSON.stringify({ endpoint: j.endpoint, p256dh: j.keys?.p256dh ?? "", auth: j.keys?.auth ?? "" }),
    });
    return res.ok ? "on" : "failed";
  } catch {
    return "failed";
  }
}
