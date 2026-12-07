import type { Config } from "@netlify/functions";
import { SHOPS, checkAuth, type Shop } from "../shared/store.mts";
import { listeLaden, vorschlagErstellen } from "../shared/alt.mts";
import { angebotFaehig, angebotAnBeobachter } from "../shared/ebay.mts";
import { getJSON, setJSON } from "../shared/store.mts";

// Hintergrund-Funktion für alte Angebote: Liste laden (viele eBay-Abfragen) und KI-Vorschläge.
export default async (req: Request) => {
  if ((await checkAuth(req)) !== "ok") return;
  const { job, shop, itemId, wunsch } = await req.json().catch(() => ({}));
  if (!SHOPS.includes(shop)) return;
  if (job === "liste") return listeLaden(shop as Shop);
  // Preisvorschläge an alle Beobachter, bei denen eBay das gerade erlaubt
  if (job === "angebote") {
    const prozent = Math.max(5, Math.min(80, Number(wunsch) || 5));
    const key = `angebote/${shop}`;
    await setJSON(key, { status: "laeuft", start: Date.now(), prozent, gesendet: [], fehler: [] });
    const ergebnis: any = { status: "fertig", start: Date.now(), prozent, gesendet: [], fehler: [] };
    try {
      const ids = await angebotFaehig(shop as Shop);
      ergebnis.moeglich = ids.length;
      const text = "Hallo! Du beobachtest diesen Artikel – hier ein persönliches Angebot für dich. Viele Grüße, Nici";
      for (const id of ids) {
        try {
          await angebotAnBeobachter(shop as Shop, id, prozent, text);
          ergebnis.gesendet.push(id);
        } catch (e: any) {
          ergebnis.fehler.push({ id, text: e.message });
        }
      }
      const liste: any = await getJSON(`alt/${shop}/liste`);
      ergebnis.titel = Object.fromEntries((liste?.items || []).filter((i: any) => ids.includes(i.itemId)).map((i: any) => [i.itemId, i.titel]));
    } catch (e: any) {
      ergebnis.status = "fehler";
      ergebnis.meldung = e.message;
    }
    ergebnis.ende = Date.now();
    await setJSON(key, ergebnis);
    return;
  }
  if (job === "vorschlag" && itemId) return vorschlagErstellen(shop as Shop, String(itemId), String(wunsch || "").slice(0, 2000));
};

export const config: Config = { path: "/api/alt-ki", background: true };
