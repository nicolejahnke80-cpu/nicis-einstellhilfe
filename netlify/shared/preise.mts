import { getJSON, setJSON, type Shop } from "./store.mts";
import { eigeneVerkaeufeLaden, vergleichsAngebote } from "./ebay.mts";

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
        .replace(/\bps\s?([1-5])\b/g, "playstation $1")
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

// ---------- Wertmerkmale: Ausführungen, die den Preis stark verändern ----------
/** Jede Gruppe = ein Merkmal mit allen Schreibweisen; das wichtigste zuerst */
export type Gruppen = string[][];

/** Sicher bekannte Fälle – greifen auch, wenn die KI sie übersieht */
const BEKANNTE_WERTMERKMALE: { artikel: RegExp; merkmal: RegExp; kern: string; namen: string[] }[] = [
  {
    artikel: /\bps ?3\b|playstation ?3\b/,
    merkmal: /abwa?e?rts ?kompat|backwards? ?compat|\bcech ?[abce]/,
    kern: "PS3",
    namen: ["abwärtskompatibel", "abwärts kompatibel", "backwards compatible", "backward compatible", "CECHA", "CECHB", "CECHC", "CECHE"],
  },
];
const flach = (t: string) =>
  String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const ohneVerneinung = (t: string) => flach(t).replace(/\b(nicht|not|non|kein|keine|no) (abwa?e?rts ?kompat\w*|backwards? ?compat\w*)/g, " ");

function hatGruppe(titel: string, gruppe: string[]) {
  const t = ` ${ohneVerneinung(titel)} `;
  return gruppe.some((n) => {
    const v = flach(n);
    return v && (v.length <= 3 ? t.includes(` ${v} `) : t.includes(` ${v}`));
  });
}

/** Wertmerkmale aus der KI-Antwort + den bekannten Fällen (höchstens 2 Gruppen) */
export function wertGruppen(text: string, ki?: any): Gruppen {
  const aus: Gruppen = [];
  const t = ohneVerneinung(text);
  for (const b of BEKANNTE_WERTMERKMALE) if (b.artikel.test(t) && b.merkmal.test(t)) aus.push(b.namen);
  for (const g of Array.isArray(ki) ? ki : []) {
    const namen = (Array.isArray(g) ? g : [g]).map((x: any) => String(x || "").trim()).filter((x: string) => flach(x).length >= 2).slice(0, 8);
    if (!namen.length) continue;
    // schon durch einen bekannten Fall abgedeckt?
    if (aus.some((a) => namen.some((n) => hatGruppe(n, a)))) continue;
    aus.push(namen);
  }
  return aus.slice(0, 2);
}

/** „Wertmerkmale: abwärtskompatibel / CECHA; NTSC“ aus der Erkennung lesen */
export function wertAusText(text: string): Gruppen {
  const z = String(text || "").match(/Wertmerkmale:\s*„?([^“\n]+)/i)?.[1] || "";
  if (!z || /^\W*(keine?|-|–)\b/i.test(z)) return [];
  return z.replace(/[*_`]/g, "").split(";").map((g) => g.split(/\s*\/\s*/).map((x) => x.trim()).filter(Boolean)).filter((g) => g.length);
}

/** Suchbegriff ohne die Wertmerkmale (die werden extra geprüft) */
function kernOhne(such: string, gruppen: Gruppen) {
  const weg = new Set(gruppen.flat().flatMap((n) => flach(n).split(" ")));
  return such.split(/\s+/).filter((w) => w && !flach(w).split(" ").some((x) => weg.has(x))).join(" ") || such;
}

/** Vergleichsangebote suchen – bei Wertmerkmalen gezielt mit allen Schreibweisen, notfalls auch aus dem Ausland */
export async function vergleichSuchen(such: string, gruppen: Gruppen = []) {
  const normal = vergleichsAngebote(such).catch(() => [] as any[]);
  if (!gruppen.length) return normal;
  const kerne = [kernOhne(such, gruppen).split(/\s+/).slice(0, 3).join(" ")];
  const bekannt = BEKANNTE_WERTMERKMALE.find((b) => b.namen === gruppen[0]);
  if (bekannt) kerne.push(bekannt.kern);
  const fragen = [...new Set(kerne.flatMap((k) => gruppen[0].slice(0, 7).map((n) => `${k} ${n}`)))];
  const map = new Map<string, any>();
  const dazu = (l: any[]) => l.forEach((v) => map.has(v.itemId) || map.set(v.itemId, v));
  const alle = async (weltweit: boolean) =>
    (await Promise.all(fragen.map((q) => vergleichsAngebote(q, weltweit).catch(() => [] as any[])))).forEach(dazu);
  await alle(false);
  if ([...map.values()].filter((v) => hatGruppe(v.titel, gruppen[0])).length < 4) await alle(true);
  // passende zuerst, danach die normale Suche (für die eBay-Kategorie)
  const passend = [...map.values()].filter((v) => hatGruppe(v.titel, gruppen[0]));
  const ids = new Set(passend.map((v) => v.itemId));
  return [...passend, ...(await normal).filter((v: any) => !ids.has(v.itemId))];
}

const AUSSCHLUSS = /\b(defekt|ylod|bastler|ersatzteil|ersatzteile|für teile|teilespender|konvolut|sammlung|paket|bundle|lot|nur (die |das |der )?(ovp|anleitung|hülle|box|karton|verpackung)|leerkarton|leerverpackung|attrappe|reparatur)\b/i;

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
export function preisDaten(opts: { suchbegriff: string; titel: string; vergleich: any[]; eigene: any[]; ohneItemId?: string; gruppen?: Gruppen }) {
  const gruppen = opts.gruppen || [];
  const kern = gruppen.length ? kernOhne(opts.suchbegriff, gruppen) : opts.suchbegriff;
  const such = woerter(`${opts.suchbegriff} ${opts.titel}`).slice(0, 14);
  const suchKern = woerter(kern);
  const eigenerText = `${opts.suchbegriff} ${opts.titel}`;
  const erlaubtAusschluss = AUSSCHLUSS.test(eigenerText); // z. B. selbst „defekt“ → dann auch defekte vergleichen

  // Nur Artikel mit denselben Wertmerkmalen zählen – das normale Modell ist KEIN Vergleich.
  // Gibt es mit allen Merkmalen zu wenig, zählt nur das wichtigste.
  const nurPassende = (l: any[], name: (x: any) => string) => {
    if (!gruppen.length) return l;
    const alle = l.filter((x) => gruppen.every((g) => hatGruppe(name(x), g)));
    return alle.length >= 3 ? alle : l.filter((x) => hatGruppe(name(x), gruppen[0]));
  };

  const vergleichbar0 = (opts.vergleich || [])
    .filter((v) => v.gesamt > 0 && v.itemId !== opts.ohneItemId)
    .filter((v) => erlaubtAusschluss || (!AUSSCHLUSS.test(v.titel) && !/ersatzteil|defekt/i.test(v.zustand || "")))
    .map((v) => ({ ...v, score: aehnlichkeit(suchKern.length ? suchKern : such, v.titel) }))
    .filter((v) => v.score >= 0.6);
  const vergleichbar = nurPassende(vergleichbar0, (v) => v.titel);
  // Ausreißer (Faktor 3 vom Median) entfernen
  const m0 = median(vergleichbar.map((v) => v.gesamt));
  const gefiltert = vergleichbar.filter((v) => !m0 || (v.gesamt <= m0 * 3 && v.gesamt >= m0 / 3));
  const preise = gefiltert.map((v) => v.gesamt);

  const eigene = nurPassende(opts.eigene || [], (i) => i.titel)
    .map((i) => ({ ...i, score: aehnlichkeit(suchKern.length ? suchKern : such, i.titel) }))
    .filter((i) => i.score >= 0.6)
    .sort((a, b) => b.score - a.score || String(b.datum).localeCompare(String(a.datum)))
    .slice(0, 10);

  return {
    suchbegriff: gruppen.length ? `${kern.split(/\s+/).slice(0, 4).join(" ")} ${gruppen[0][0]}` : opts.suchbegriff,
    besonders: gruppen.map((g) => g[0]),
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
  if (p.besonders.length)
    z.push(`## ACHTUNG – besondere Ausführung: ${p.besonders.join(" + ")}
Dieses Merkmal bestimmt den Wert. Unten sind nur Artikel MIT diesem Merkmal gezählt. Preise normaler Modelle sind KEIN Maßstab und dürfen den Preis nicht drücken.\n`);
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
5. Besondere Ausführung (steht dann oben als ACHTUNG, z. B. PlayStation 3 abwärtskompatibel): NUR mit Artikeln derselben Ausführung vergleichen. Gibt es davon keine, den Preis nach deinem Wissen über den Sammlerwert ansetzen – lieber zu hoch als zu niedrig – und das in der Begründung sagen.
6. Auf ,99 / ,95 / ,00 enden lassen. Nicht verschenken.`;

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
  if (p.besonders.length) {
    const was = `Besondere Ausführung (${p.besonders.join(", ")})`;
    const ref = p.eigene.anzahl >= 2 ? p.eigene.median : p.angebote.median;
    if (p.eigene.anzahl + p.angebote.anzahl < 3) {
      farbe = "rot";
      grund = `${was}: kaum gleiche Artikel auf eBay – Preis bitte selbst prüfen. Normale Modelle sind nicht mitgerechnet.`;
    } else if (ref > 0 && preis < ref * 0.65) {
      farbe = "rot";
      grund = `${was}: Preis ist zu niedrig – gleiche Artikel liegen bei ${ref.toFixed(2).replace(".", ",")} €.`;
    } else grund = `${was}: ${grund}`;
  }
  return {
    farbe,
    grund,
    besonders: p.besonders,
    recherche: `https://www.ebay.de/sh/research?marketplace=EBAY-DE&keywords=${encodeURIComponent(p.suchbegriff)}&dayRange=365&tabName=SOLD`,
    eigene: p.eigene,
    angebote: p.angebote,
    zeit: Date.now(),
  };
}
