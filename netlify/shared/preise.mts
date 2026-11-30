import { getJSON, setJSON, type Shop } from "./store.mts";
import { eigeneVerkaeufeLaden } from "./ebay.mts";

/**
 * Preisfindung – nur mit eBay-Daten:
 * 1. Nicis eigene eBay-Verkäufe (wirklich verkauft, werden gesammelt, damit die Historie wächst)
 * 2. aktuelle eBay-Angebote, gefiltert auf wirklich Vergleichbares → Median
 * 3. Ampel: wie sicher ist der Preis? + Link zur eBay-Produktrecherche (verkaufte Preise)
 */

const STOP = new Set([
  "und", "mit", "für", "der", "die", "das", "den", "dem", "ein", "eine", "von", "zum", "zur", "aus", "auf", "neu", "neuwertig",
  "gebraucht", "top", "zustand", "sehr", "gut", "ovp", "original", "inkl", "set", "stück", "the", "and", "for", "with", "rar",
  "selten", "vintage", "retro", "sammler", "konvolut", "fur", "stuck",
]);
export function woerter(t: string) {
  return [
    ...new Set(
      String(t || "")
        .toLowerCase()
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
        .replace(/ß/g, "ss")
        .replace(/[^\p{L}\p{N}\s-]/gu, " ")
        .split(/[\s-]+/)
        .filter((w) => w.length >= 3 || /\d/.test(w))
        .filter((w) => !STOP.has(w))
        // einfache Grundform: „karten“ → „karte“, „spiele“ → „spiel“
        .map((w) => (/\d/.test(w) || w.length < 6 ? w : w.replace(/(en|er|e|n|s)$/, "")))
    ),
  ];
}
/** Ähnlichkeit 0..1: Anteil der Suchwörter, die im Titel vorkommen; Zahlen/Modellnummern zählen doppelt */
export function aehnlichkeit(such: string[], titel: string) {
  if (!such.length) return 0;
  const t = new Set(woerter(titel));
  let treffer = 0, gesamt = 0;
  for (const w of such) {
    const g = /\d/.test(w) ? 2 : 1;
    gesamt += g;
    if (t.has(w)) treffer += g;
  }
  return treffer / gesamt;
}

const AUSSCHLUSS = /\b(defekt|bastler|ersatzteil|ersatzteile|für teile|teilespender|konvolut|sammlung|paket|bundle|lot|nur (die |das |der )?(ovp|anleitung|hülle|box|karton|verpackung)|leerkarton|leerverpackung|attrappe|reparatur)\b/i;

export function median(z: number[]) {
  const a = [...z].sort((x, y) => x - y);
  if (!a.length) return 0;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
const quantil = (z: number[], q: number) => {
  const a = [...z].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.max(0, Math.round(q * (a.length - 1))))] : 0;
};
const r2 = (x: number) => Math.round(x * 100) / 100;

/** Eigene Verkäufe beider Shops (gesammelt in Blobs, alle 12 Std. mit den letzten 60 Tagen von eBay ergänzt) */
export async function eigeneVerkaeufe(shop: Shop) {
  const key = `verkauft/${shop}`;
  const alt: any = (await getJSON(key)) || { items: [], geladen: 0 };
  const kaputt = (alt.items || []).some((i: any) => !i.titel);
  alt.items = (alt.items || []).filter((i: any) => i.titel);
  if (!kaputt && Date.now() - (alt.geladen || 0) < 12 * 3600e3) return alt.items as any[];
  try {
    const neu = await eigeneVerkaeufeLaden(shop);
    const map = new Map<string, any>();
    for (const i of [...(alt.items || []), ...neu.filter((x: any) => x.titel)]) map.set(`${i.itemId}|${i.datum}|${i.preis}`, i);
    const items = [...map.values()].sort((a, b) => String(b.datum).localeCompare(String(a.datum))).slice(0, 5000);
    await setJSON(key, { geladen: Date.now(), items });
    return items;
  } catch {
    return (alt.items || []) as any[];
  }
}

export async function alleEigenenVerkaeufe() {
  const [n, w] = await Promise.all([eigeneVerkaeufe("nicideen"), eigeneVerkaeufe("wonderland")]);
  return [...n.map((i) => ({ ...i, shop: "nicideen" })), ...w.map((i) => ({ ...i, shop: "wonderland" }))];
}

/** Bereitet die eBay-Preisdaten für einen Artikel auf */
export function preisDaten(opts: { suchbegriff: string; titel: string; vergleich: any[]; eigene: any[]; ohneItemId?: string }) {
  const such = woerter(`${opts.suchbegriff} ${opts.titel}`).slice(0, 14);
  const suchKern = woerter(opts.suchbegriff);
  const eigenerText = `${opts.suchbegriff} ${opts.titel}`;
  const erlaubtAusschluss = AUSSCHLUSS.test(eigenerText); // z. B. selbst „defekt“ → dann auch defekte vergleichen

  const vergleichbar = (opts.vergleich || [])
    .filter((v) => v.gesamt > 0 && v.itemId !== opts.ohneItemId)
    .filter((v) => erlaubtAusschluss || !AUSSCHLUSS.test(v.titel))
    .map((v) => ({ ...v, score: aehnlichkeit(suchKern.length ? suchKern : such, v.titel) }))
    .filter((v) => v.score >= 0.6);
  // Ausreißer (Faktor 3 vom Median) entfernen
  const m0 = median(vergleichbar.map((v) => v.gesamt));
  const gefiltert = vergleichbar.filter((v) => !m0 || (v.gesamt <= m0 * 3 && v.gesamt >= m0 / 3));
  const preise = gefiltert.map((v) => v.gesamt);

  const eigene = (opts.eigene || [])
    .map((i) => ({ ...i, score: aehnlichkeit(suchKern.length ? suchKern : such, i.titel) }))
    .filter((i) => i.score >= 0.6)
    .sort((a, b) => b.score - a.score || String(b.datum).localeCompare(String(a.datum)))
    .slice(0, 10);

  return {
    suchbegriff: opts.suchbegriff,
    angebote: {
      anzahl: gefiltert.length,
      median: r2(median(preise)),
      von: r2(quantil(preise, 0.25)),
      bis: r2(quantil(preise, 0.75)),
      beispiele: gefiltert
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map((v) => ({ titel: v.titel, gesamt: v.gesamt, zustand: v.zustand || "", url: v.url || "" })),
    },
    eigene: {
      anzahl: eigene.length,
      median: r2(median(eigene.map((i) => i.preis))),
      beispiele: eigene.slice(0, 6).map((i) => ({ titel: i.titel, preis: i.preis, datum: String(i.datum).slice(0, 10), shop: i.shop })),
    },
  };
}

/** Text für die KI */
export function preisText(p: ReturnType<typeof preisDaten>) {
  const z: string[] = [];
  z.push(`## Nicis EIGENE Verkäufe auf eBay (wirklich verkauft, versandkostenfrei) – wichtigster Maßstab`);
  z.push(
    p.eigene.anzahl
      ? `Mittel: ${p.eigene.median.toFixed(2)} € aus ${p.eigene.anzahl} ähnlichen Verkäufen\n` +
          p.eigene.beispiele.map((i) => `- ${i.preis.toFixed(2)} € · ${i.datum} · ${i.titel}`).join("\n")
      : "(keine ähnlichen eigenen Verkäufe)"
  );
  z.push(`\n## Wirklich vergleichbare aktuelle eBay-Angebote (gefiltert, Gesamtpreis inkl. Versand)`);
  z.push(
    p.angebote.anzahl
      ? `Mittelwert (Median): ${p.angebote.median.toFixed(2)} € aus ${p.angebote.anzahl} Angeboten, mittlere Spanne ${p.angebote.von.toFixed(2)}–${p.angebote.bis.toFixed(2)} €`
      : "(keine wirklich vergleichbaren Angebote gefunden)"
  );
  return z.join("\n");
}

export const PREISREGEL = `Preis (nur eBay-Daten zählen):
1. Gibt es ähnliche EIGENE Verkäufe von Nicole: daran orientieren (gleicher Artikel/ähnlicher Zustand → ähnlicher Preis).
2. Sonst: knapp unter dem Median der wirklich vergleichbaren Angebote (Gesamtpreis, Nicole versendet kostenlos).
3. Angebote sind nur Wunschpreise anderer Verkäufer – liegen eigene Verkäufe deutlich darunter, gelten die eigenen Verkäufe.
4. Mängel/fehlende Teile → deutlich niedriger als komplette Artikel.
5. Auf ,99 / ,95 / ,00 enden lassen. Nicht verschenken.`;

/** Ampel: wie sicher ist der Preis? */
export function preisAmpel(p: ReturnType<typeof preisDaten>, preis: number) {
  const nah = (ref: number, toleranz = 0.35) => ref > 0 && preis > 0 && Math.abs(preis - ref) / ref <= toleranz;
  const spanneOk = p.angebote.von > 0 && p.angebote.bis / p.angebote.von <= 2.2;
  let farbe: "gruen" | "gelb" | "rot" = "rot";
  let grund = "Kaum Vergleichbares auf eBay – bitte in der Produktrecherche nachsehen.";
  if (p.eigene.anzahl >= 2 && nah(p.eigene.median)) {
    farbe = "gruen";
    grund = `Passt zu ${p.eigene.anzahl} eigenen Verkäufen (Mittel ${p.eigene.median.toFixed(2).replace(".", ",")} €).`;
  } else if (p.angebote.anzahl >= 6 && spanneOk && nah(p.angebote.median)) {
    farbe = "gruen";
    grund = `${p.angebote.anzahl} vergleichbare Angebote, Mittel ${p.angebote.median.toFixed(2).replace(".", ",")} €.`;
  } else if (p.eigene.anzahl >= 1 || p.angebote.anzahl >= 3) {
    farbe = "gelb";
    const teile = [];
    if (p.eigene.anzahl) teile.push(`${p.eigene.anzahl} eigene${p.eigene.anzahl === 1 ? "r" : ""} Verkauf${p.eigene.anzahl === 1 ? "" : "e"} (${p.eigene.median.toFixed(2).replace(".", ",")} €)`);
    if (p.angebote.anzahl) teile.push(`${p.angebote.anzahl} Angebote (Mittel ${p.angebote.median.toFixed(2).replace(".", ",")} €, ${p.angebote.von.toFixed(2).replace(".", ",")}–${p.angebote.bis.toFixed(2).replace(".", ",")} €)`);
    grund = `Nur ungefähr: ${teile.join(", ")}.`;
  }
  return {
    farbe,
    grund,
    recherche: `https://www.ebay.de/sh/research?marketplace=EBAY-DE&keywords=${encodeURIComponent(p.suchbegriff)}&dayRange=365&tabName=SOLD`,
    eigene: p.eigene,
    angebote: p.angebote,
    zeit: Date.now(),
  };
}
