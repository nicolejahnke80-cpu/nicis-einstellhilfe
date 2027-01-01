import type { Config } from "@netlify/functions";
import { checkAuth, getDraft, getJSON, getSettings, saveDraft } from "../shared/store.mts";
import { analysiere, anpassen, fehlendeAngaben } from "../shared/ki.mts";
import { einstellen } from "../shared/einstellen.mts";
import { db } from "../shared/store.mts";
import { videoHochladen } from "../shared/ebay.mts";

async function videoZuEbay(id: string) {
  const d: any = await getDraft(id);
  if (!d?.video || !d.shop) return;
  d.videoStatus = "HOCHLADEN"; d.videoFehler = "";
  await saveDraft(d);
  try {
    const teile: Uint8Array[] = [];
    for (let n = 0; n < (d.video.teile || 0); n++) {
      const b = (await db().get(`vid/${id}/${n}`, { type: "arrayBuffer" })) as ArrayBuffer | null;
      if (!b) throw new Error(`Video-Teil ${n + 1} fehlt – bitte Video neu hinzufügen.`);
      teile.push(new Uint8Array(b));
    }
    const gesamt = new Uint8Array(teile.reduce((a, t) => a + t.byteLength, 0));
    let o = 0; for (const t of teile) { gesamt.set(t, o); o += t.byteLength; }
    const r = await videoHochladen(d.shop, gesamt, d.titel || d.video.name);
    const akt: any = (await getDraft(id)) || d;
    Object.assign(akt, { ebayVideoId: r.id, videoStatus: r.status, videoShop: d.shop, videoFehler: r.status === "LIVE" ? "" : r.status === "PROCESSING" ? "" : `eBay meldet: ${r.status}` });
    await saveDraft(akt);
  } catch (e: any) {
    const akt: any = (await getDraft(id)) || d;
    akt.videoStatus = "FEHLER"; akt.videoFehler = e?.message || String(e);
    await saveDraft(akt);
  }
}

// Hintergrund-Funktion: darf bis zu 15 Minuten laufen, Ergebnis landet im Entwurf.
export default async (req: Request) => {
  if ((await checkAuth(req)) !== "ok") return;
  const { id, modus, wunsch } = await req.json().catch(() => ({}));
  if (!id) return;
  const d: any = await getDraft(id);
  if (!d) return;
  if (modus === "video") return videoZuEbay(id);

  d.status = "analysiere";
  d.fehler = "";
  d.analyseStart = Date.now();
  await saveDraft(d);

  if (modus === "anpassen" && wunsch) {
    try {
      const r = await anpassen(d, String(wunsch).slice(0, 2000));
      const aktuell: any = (await getDraft(id)) || d;
      Object.assign(aktuell, r, {
        status: "fertig",
        hinweis: [aktuell.hinweis, String(wunsch)].filter(Boolean).join("\n").slice(0, 4000),
        geprueft: null,
      });
      // Nicole hat Infos gegeben → alte Rückfrage der KI ist erledigt
      aktuell.ki = { ...(aktuell.ki || {}), hinweise: "" };
      await saveDraft(aktuell);
    } catch (e: any) {
      const aktuell: any = (await getDraft(id)) || d;
      aktuell.status = "fertig";
      aktuell.fehler = `Anpassen hat nicht geklappt: ${e?.message || e}`;
      await saveDraft(aktuell);
    }
    return;
  }

  try {
    const r = await analysiere(d);
    const aktuell: any = (await getDraft(id)) || d; // falls inzwischen bearbeitet
    Object.assign(aktuell, r, { status: "fertig", analysiert: Date.now(), ebayBilder: [], itemId: null });
    await saveDraft(aktuell);
    if (aktuell.video && (!aktuell.ebayVideoId || aktuell.videoShop !== aktuell.shop)) {
      await videoZuEbay(id);
      Object.assign(aktuell, await getDraft(id));
    }

    const s = await getSettings();
    if (s.autoEinstellen && r.ki.sicherheit === "hoch" && !(r.preisCheck?.besonders?.length && r.preisCheck.farbe === "rot") && !fehlendeAngaben(aktuell, s, { [aktuell.shop]: await getJSON(`shopdaten/${aktuell.shop}`) }).length) {
      try {
        aktuell.status = "einstellen";
        await saveDraft(aktuell);
        await einstellen(aktuell, false);
        await saveDraft(aktuell);
      } catch (e: any) {
        aktuell.status = "fertig";
        aktuell.fehler = `Automatisches Einstellen hat nicht geklappt: ${e.message}`;
        aktuell.fehlerDetails = e.details?.fehler || null;
        await saveDraft(aktuell);
      }
    }
  } catch (e: any) {
    console.error(e);
    const aktuell: any = (await getDraft(id)) || d;
    aktuell.status = "fehler";
    aktuell.fehler = e?.message || "Analyse fehlgeschlagen";
    await saveDraft(aktuell);
  }
};

export const config: Config = { path: "/api/analyse", background: true };
