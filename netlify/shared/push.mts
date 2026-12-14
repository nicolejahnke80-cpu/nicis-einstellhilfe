// Mitteilungen aufs Handy/den Mac (Web Push). Schlüssel werden beim ersten Mal selbst erzeugt
// und in den Blobs gespeichert – nichts in Netlify einzutragen.
import webpush from "web-push";
import { getJSON, setJSON } from "./store.mts";

async function schluessel() {
  let k: any = await getJSON("push/vapid");
  if (!k) {
    k = webpush.generateVAPIDKeys();
    await setJSON("push/vapid", k);
  }
  webpush.setVapidDetails("mailto:nicolejahnke80@gmail.com", k.publicKey, k.privateKey);
  return k.publicKey as string;
}

export const oeffentlicherSchluessel = schluessel;

export async function abonnieren(abo: any, geraet: string) {
  if (!abo?.endpoint) throw new Error("Ungültiges Abo");
  const alle: any[] = (await getJSON("push/abos")) || [];
  const rest = alle.filter((a) => a.abo.endpoint !== abo.endpoint);
  rest.push({ abo, geraet: String(geraet || "").slice(0, 80), seit: Date.now() });
  await setJSON("push/abos", rest);
  return rest.length;
}

export async function pushAnAlle(nachricht: { title: string; body: string; url?: string }) {
  const alle: any[] = (await getJSON("push/abos")) || [];
  if (!alle.length) return 0;
  await schluessel();
  const bleiben: any[] = [];
  let ok = 0;
  for (const a of alle) {
    try {
      await webpush.sendNotification(a.abo, JSON.stringify(nachricht), { TTL: 6 * 3600 });
      ok++;
      bleiben.push(a);
    } catch (e: any) {
      // 404/410 = Abo gibt es nicht mehr (z. B. App gelöscht) → entfernen
      if (e?.statusCode !== 404 && e?.statusCode !== 410) bleiben.push(a);
    }
  }
  if (bleiben.length !== alle.length) await setJSON("push/abos", bleiben);
  return ok;
}
