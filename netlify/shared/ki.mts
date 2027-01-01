import { db, getJSON, getSettings, imgKey, type Shop } from "./store.mts";
import { bildSuche, herstellerGueltig, kategorieVorschlaege, mailSauber, merkmaleFuer, webSauber, zustaendeFuer } from "./ebay.mts";
import { alleEigenenVerkaeufe, PREISREGEL, preisAmpel, preisDaten, preisText, vergleichSuchen, wertAusText, wertGruppen } from "./preise.mts";

const MODELL = () => Netlify.env.get("KI_MODELL") || "claude-sonnet-5-5";
const MAX_KI_BILDER = 8;

/** Schlanker Claude-Client (Netlify AI Gateway setzt ANTHROPIC_API_KEY/ANTHROPIC_BASE_URL automatisch) */
export function claude() {
  // Schlüssel säubern: beim Einfügen rutschen gern „Anführungszeichen“, Leerzeichen oder Zeilenumbrüche mit hinein
  const key = String(Netlify.env.get("ANTHROPIC_API_KEY") || process.env.ANTHROPIC_API_KEY || "")
    .replace(/[^\x21-\x7e]/g, "")
    .replace(/^["']+|["']+$/g, "");
  const base = (Netlify.env.get("ANTHROPIC_BASE_URL") || process.env.ANTHROPIC_BASE_URL || "https://api.anthropic.com").replace(/\/$/, "");
  if (!key) throw new Error("Kein KI-Zugang: ANTHROPIC_API_KEY fehlt (AI Gateway noch nicht aktiv?).");
  return {
    messages: {
      async create(body: any) {
        for (let versuch = 0; versuch < 3; versuch++) {
          const r = await fetch(`${base}/v1/messages`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
            body: JSON.stringify(body),
          });
          const j: any = await r.json().catch(() => ({}));
          if (r.ok) return j;
          if ((r.status === 429 || r.status >= 500) && versuch < 2) {
            await new Promise((ok) => setTimeout(ok, 4000 * (versuch + 1)));
            continue;
          }
          throw new Error(`KI-Fehler ${r.status}: ${j?.error?.message || "unbekannt"}`);
        }
      },
    },
  };
}

const STANDARD_VORLAGE: Record<Shop, string> = {
  nicideen: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:800px;margin:0 auto;background:#f2f2f2;padding:24px;border-radius:12px;color:#333">
<h2 style="margin-top:0">[Artikelname]</h2>
<p>[Kurze Beschreibung]</p>
<h3>Zustand</h3><p>[Zustand]</p>
<h3>Lieferumfang</h3><ul><li>[…]</li></ul>
<p style="font-size:13px;color:#666">Privatverkauf aus Sammlung · Versand versichert</p>
</div>`,
  wonderland: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:800px;margin:0 auto;padding:24px;color:#333">
<h2 style="margin-top:0">[Artikelname]</h2>
<p>[Kurze Beschreibung]</p>
<h3>Zustand</h3><p>[Zustand]</p>
<h3>Lieferumfang</h3><ul><li>[…]</li></ul>
</div>`,
};

/** Nur Unterkategorien ohne weitere Unterkategorien – eBay nimmt Artikel nur dort auf */
export const blattKategorien = (daten: any) => (daten?.storeKategorien || []).filter((k: any) => k.blatt !== false);
export const shopKatListe = (daten: any) => blattKategorien(daten).map((k: any) => `${k.id} = ${k.pfad}`).join("\n") || "(noch keine Shop-Kategorien geladen)";

function shopBlock(shop: Shop, s: any, daten: any) {
  const cfg = s.shops[shop];
  const vorlage = cfg.vorlageHtml?.trim() || daten?.beispiele?.[0]?.html || STANDARD_VORLAGE[shop];
  const kats = shopKatListe(daten);
  const beispiele = (daten?.beispiele || [])
    .map((b: any) => {
      const sk = daten.storeKategorien?.find((k: any) => k.id === b.shopKategorieId);
      return `- „${b.titel}“ → Shop-Kategorie: ${sk ? sk.pfad : b.shopKategorieId || "–"} · eBay-Kategorie: ${b.kategorie?.name || "–"} · ${b.preis} €`;
    })
    .join("\n");
  const titel = (daten?.titel || []).slice(0, 60).map((t: string) => `- ${t}`).join("\n");
  return `## Shop „${cfg.name}“ (Kürzel: ${shop})
Was gehört hierher: ${cfg.fokus}
Stilregeln: ${cfg.stil}

### Eigene Shop-Kategorien (ID = Pfad)
${kats}

### Beispiele aus ihren aktuellen Angeboten
${beispiele || "(keine)"}

### Weitere echte Titel von ihr (Stil, Aufbau, Schreibweise übernehmen)
${titel || "(keine)"}

### Beschreibungsvorlage (HTML) für diesen Shop
<vorlage shop="${shop}">
${vorlage}
</vorlage>`;
}

/** Nicis feste Regel für Discs (Spiele, CDs, DVDs, Blu-rays) */
export const DISCREGEL = `- DISCS (Videospiel-Discs, CDs, DVDs, Blu-rays, Hörspiel-CDs): NIE schreiben, dass die Disc getestet wurde, läuft, funktioniert oder „einwandfrei“ ist – weder in Titel, Zustand noch Beschreibung, auch nicht, wenn es im alten Angebot oder im Hinweis steht. Nur den sichtbaren Zustand beschreiben (z. B. „leichte Gebrauchsspuren“, „wenige feine Kratzer“, „Disc ohne sichtbare Kratzer“). Bei Discs auch NICHT nachfragen, ob sie funktionieren.`;

/** Nicis Abmachung: Was sie nicht als defekt meldet, funktioniert */
export const FUNKTIONSREGEL = `- FUNKTION: Nicole prüft ihre Artikel. Schreibt sie nichts anderes, FUNKTIONIERT der Artikel – dann bei Geräten, Elektronik, Spielzeug mit Funktion usw. klar „funktioniert einwandfrei“ bzw. „voll funktionsfähig“ schreiben (in Zustand und Beschreibung). Sätze wie „Funktion nicht geprüft“, „ungetestet“ oder Rückfragen zur Funktion sind verboten. Nur wenn Nicole sagt, dass etwas NICHT geht (z. B. „Taste A klemmt“, „Ton geht nicht“, „defekt“), genau das ehrlich in Titel, Zustand und Beschreibung nennen. „Getestet“ nur schreiben, wenn Nicole es sagt. Ausnahme Discs: siehe Disc-Regel (keine Funktionsaussagen).`;

/** So klingt der Zustand: wie eine Händlerin, die den Artikel in der Hand hatte – nicht wie jemand, der Fotos rät */
export const ZUSTANDREGEL = `- ZUSTAND (Zustandsbeschreibung und Zustand in der Beschreibung): Schreibe wie Nicole, die den Artikel selbst geprüft hat – kurz, klar, sicher.
  VERBOTEN: „auf den Fotos erkennbar/sichtbar/zu sehen“, „soweit erkennbar“, „keine groben Beschädigungen erkennbar“, „Gebrauchsspuren sind möglich“, „vermutlich“, „scheint“, „wirkt“, „laut Nicole“ / „laut Verkäuferin“ (Nicoles Infos einfach als Tatsache schreiben, z. B. „getestet“) und jede Andeutung, dass man den Artikel nur von Fotos kennt.
  STATTDESSEN: Zustand in einem Wort einordnen (Sehr guter / Guter / Gebrauchter Zustand), dann nur konkrete Mängel nennen, die man sieht oder die Nicole nennt (z. B. „feine Kratzer am Gehäuse“, „Ecke leicht bestoßen“). Gibt es keine erkennbaren Mängel, einfach: „Sehr guter gebrauchter Zustand.“ Abschluss höchstens „Siehe Fotos.“
  Beispiele: „Guter gebrauchter Zustand mit leichten Gebrauchsspuren am Gehäuse. Siehe Fotos.“ · „Sehr guter gebrauchter Zustand.“ · „Gebrauchter Zustand: Kratzer auf dem Display, Batteriefach sauber. Siehe Fotos.“`;

/** eBay-Fehler 240: Standard-Zubehör im Titel einer Kamera gilt als Zubehör-Angebot */
const KAMERAREGEL = `Kameras und Camcorder: NIE mitgeliefertes Standard-Zubehör wie „Akku“, „mit Akku“, Akku-Typen (z. B. „NP-80“), Ladegerät, Speicher-/SD-Karte oder Tasche in den Titel schreiben – eBay hält die Kamera sonst für Zubehör und lehnt das Angebot ab. Das gehört in Zustand und Beschreibung. Fehlt der Akku, ist „ohne Akku“ im Titel erlaubt und erwünscht. Stattdessen im Titel: Megapixel, Zoom, Farbe, Zustand.`;

const TITELREGELN = `- Titel: höchstens 74 Zeichen (das Emoji zählt wie 2 Zeichen; hinten kommt automatisch noch der Lagerplatz wie „ #12“ dazu, eBay erlaubt insgesamt 80). Emoji-Regeln des Shops beibehalten (höchstens ein Emoji, ganz vorn). Die folgenden Titelregeln haben Vorrang vor dem Stil ihrer alten Titel:
  - Aufbau: Marke → Serie/Modell → exakte Modell-, Set- oder Artikelnummer (wenn auf den Fotos lesbar oder im Hinweis genannt) → was es ist → Größe/Farbe/Plattform → Zustand und Extras (z. B. OVP, komplett, mit Anleitung, getestet – nur wenn belegt). Die Suchbegriffe, die ein Käufer eintippen würde, nach vorn.
  - Videospiele: Spielname + Konsole ausgeschrieben + Kürzel (z. B. „Super Nintendo SNES“, „Nintendo 64 N64“) + PAL + Modul/Disc + OVP/komplett/Anleitung + Erscheinungsjahr, wenn bekannt.
  - Sammelkarten: Name + Set + Kartennummer + Seltenheit + Sprache + Zustand (z. B. NM).
  - LEGO: LEGO + Themenwelt + Setnummer + Setname + Vollständigkeit.
  - Tupperware und Haushalt: Marke + Serienname (z. B. UltraPro, MicroFix, Eidgenossen, Reis-Meister) + Größe in L/ml + Art des Teils + Farbe.
  - Telefone, Technik, Ersatzteile: Marke + exakte Modellbezeichnung (z. B. „Gigaset C430HX“, „Braun K3000 3210“) + was es ist + Zubehör/Zustand.
  - ${KAMERAREGEL}
  - Mängel im Titel konkret und kurz benennen, z. B. „ohne Anleitung“, „2 Figuren fehlen“, „Defekt“, „Akku schwach“. NIE „LESEN“, „!!!“, Fragezeichen oder andere unklare Warnungen – auch wenn alte Titel so etwas enthalten.
  - Keine Füllwörter („für“, „super“, „toll“, „schön“), keine Wörter wie „TOP“, „L@@K“, keine Großbuchstaben-Orgien. Wörter nicht doppelt.
  - Keinen Lagerplatz (#-Nummer) in den Titel schreiben – der wird automatisch angehängt.`;

const ANGEBOT_TOOL: any = {
  name: "angebot_entwurf",
  description: "Gibt den fertigen Angebotsentwurf zurück.",
  input_schema: {
    type: "object",
    properties: {
      artikel: { type: "string", description: "Was genau ist das? Marke, Modell, Plattform, Edition, Region, Anzahl – so präzise wie auf den Fotos erkennbar." },
      shop: { type: "string", enum: ["nicideen", "wonderland"] },
      suchbegriff: { type: "string", description: "Kurzer eBay-Suchbegriff (2–6 Wörter) zum Finden der eBay-Kategorie und vergleichbarer Angebote, ohne Emojis und Füllwörter." },
      wertmerkmale: {
        type: "array",
        description: "Nur Ausführungen, die den Preis gegenüber dem normalen Modell STARK verändern (z. B. PS3 „abwärtskompatibel“, Erstauflage, seltene Farbe, Sonderedition, Prototyp). Höchstens 2, das wertvollste zuerst. Je Merkmal eine Liste aller Schreibweisen, wie Verkäufer sie in den Titel schreiben (deutsch, englisch, Modellcodes). Was Nicole dazu schreibt, gilt. Nicht für Zustand, Zubehör, OVP oder Farbe ohne Sammlerwert. Sonst leere Liste.",
        items: { type: "array", items: { type: "string" } },
      },
      titel: { type: "string", description: "eBay-Titel, höchstens 74 Zeichen (Emoji zählt wie 2; Lagerplatz kommt später dazu), im Stil ihrer Titel." },
      shop_kategorie_id: { type: "string", description: "ID aus der Liste der Shop-Kategorien des gewählten Shops. Immer die genaueste passende Unterkategorie wählen (z. B. Nintendo > Game Boy statt nur Nintendo). Nur leer lassen, wenn wirklich keine passt." },
      zustand_stufe: { type: "string", enum: ["neu", "neu_sonstige", "wie_neu", "sehr_gut", "gut", "akzeptabel", "defekt"] },
      zustand_text: { type: "string", description: "Ehrliche, kurze Zustandsbeschreibung (max. 1000 Zeichen) – nur was auf den Fotos sichtbar ist oder im Hinweis steht." },
      ean: { type: "string", description: "EAN/Barcode-Nummer, falls auf einem Foto lesbar, sonst leer." },
      merkmale: {
        type: "object",
        description: "Artikelmerkmale als Name → Wert (deutsch, eBay-üblich: z. B. Marke, Plattform, Modell, Produktart, Farbe, Material, Altersempfehlung, Spielname, Region, Erscheinungsjahr …).",
        additionalProperties: { type: "string" },
      },
      beschreibung_html: { type: "string", description: "Komplette Artikelbeschreibung als HTML nach der Vorlage des gewählten Shops." },
      preis_idee: { type: "number", description: "Grobe eigene Preis-Idee in Euro (wird später mit echten eBay-Angeboten abgeglichen)." },
      batterie: { type: "boolean", description: "true, wenn der Artikel Batterien oder Akkus enthält oder damit betrieben wird (auch Knopfzellen, Spielmodule mit Speicherbatterie, Controller/Telefone mit Akku, elektronisches Spielzeug). Sonst false." },
      unter3: { type: "boolean", description: "true, wenn Spielzeug oder Sammelartikel mit Kleinteilen, der nicht für Kinder unter 3 Jahren geeignet ist (z. B. LEGO, Figuren, Spielmodule, Karten, Brettspiele mit Kleinteilen). Sonst false." },
      sicherheit: { type: "string", enum: ["hoch", "mittel", "niedrig"], description: "Wie sicher ist die Erkennung insgesamt?" },
      hinweise: { type: "string", description: "Höchstens EINE kurze Rückfrage an Nicole (max. 15 Wörter), nur wenn sie für Käufer wirklich wichtig ist und auf den Fotos nicht erkennbar ist (z. B. „Ist die Anleitung dabei?“). NIE nach der Funktion fragen – Nicole sagt selbst, wenn etwas nicht geht. Bei Discs (Spiele, CDs, DVDs, Blu-rays) NIE nach der Funktion fragen. Sonst leer." },
    },
    required: ["artikel", "shop", "suchbegriff", "titel", "zustand_stufe", "zustand_text", "merkmale", "beschreibung_html", "sicherheit", "batterie", "unter3"],
  },
};

const DETAILS_TOOL: any = {
  name: "ebay_details",
  description: "Gibt eBay-Kategorie, Zustand, Merkmale und Preis zurück.",
  input_schema: {
    type: "object",
    properties: {
      kategorie_id: { type: "string" },
      zustand_id: { type: "string" },
      merkmale: {
        type: "object",
        description: "Name → Liste von Werten. Namen exakt wie in der Merkmalsliste der gewählten Kategorie.",
        additionalProperties: { type: "array", items: { type: "string" } },
      },
      preis: { type: "number", description: "Empfohlener Sofort-Kaufen-Preis in Euro, z. B. 24.99" },
      preis_begruendung: { type: "string", description: "1–2 Sätze, wie der Preis zustande kommt." },
    },
    required: ["kategorie_id", "zustand_id", "merkmale", "preis", "preis_begruendung"],
  },
};

function toolInput(msg: any, name: string) {
  const b = (msg.content || []).find((c: any) => c.type === "tool_use" && c.name === name);
  if (b) return b.input;
  // Rückfall: JSON aus dem Text lesen
  const text = (msg.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n");
  const start = text.indexOf("{"), ende = text.lastIndexOf("}");
  if (start >= 0 && ende > start) {
    try { return JSON.parse(text.slice(start, ende + 1)); } catch {}
  }
  throw new Error("Die KI hat keinen Entwurf geliefert.");
}

/** LEGO-Minifigur per Brickognize erkennen (kostenlos) – liefert die 3 besten Treffer */
async function brickognize(b64: string) {
  try {
    const fd = new FormData();
    fd.append("query_image", new Blob([Buffer.from(b64, "base64")], { type: "image/jpeg" }), "figur.jpg");
    const r = await fetch("https://api.brickognize.com/predict/figs/", { method: "POST", body: fd });
    if (!r.ok) return [];
    const j: any = await r.json();
    return (j.items || []).slice(0, 3).map((i: any) => ({ id: i.id, name: i.name, score: Math.round((i.score || 0) * 100) }));
  } catch {
    return [];
  }
}

/**
 * Artikel genau bestimmen, bevor das Angebot geschrieben wird:
 * 1. eBay-Bildersuche mit dem Titelfoto (ähnliche Angebote → wie heißt das Ding?)
 * 2. Websuche (z. B. „für welches Thermomix-Modell?“, „wie heißen die Monster-High-Haustiere?“)
 * Gibt einen kurzen Text zurück; bei Fehlern leer (Analyse läuft trotzdem weiter).
 */
/** „Hersteller-EU: …“-Zeile aus der Erkennung lesen; nur vollständige Angaben */
export function herstellerAus(text: string) {
  const m = String(text || "").match(/Hersteller-EU:\s*„?([^“\n]+)/i);
  if (!m || /unbekannt/i.test(m[1])) return null;
  const [name, strasse, plz, ort, land, email, web] = m[1].split("|").map((x) => x.replace(/[*_`]/g, "").trim());
  const h = { name, strasse, plz, ort, land: String(land || "").toUpperCase(), email: mailSauber(email), web: webSauber(web) || (mailSauber(email) ? "" : webSauber(email)) };
  return herstellerGueltig(h) ? h : null;
}

async function erkennen(client: any, bilder: any[], hinweis: string) {
  const treffer = await bildSuche(bilder[0].source.data).catch(() => [] as any[]);
  const zweit = bilder[1] ? await bildSuche(bilder[1].source.data).catch(() => [] as any[]) : [];
  const ebayText = [...treffer, ...zweit].slice(0, 20).map((t: any) => `- ${t.titel} (${t.preis.toFixed(2)} €, ${t.kategorie})`).join("\n");
  const frage = `Bestimme den Artikel auf den Fotos so GENAU wie möglich – wie ein Profi-Händler:
- Hersteller, Produktlinie, exaktes Modell / Typnummer / Setnummer / Jahr
- bei Ersatzteilen und Zubehör: für WELCHES Gerät/Modell es passt (z. B. Thermomix TM5 oder TM6 oder TM31 – anhand sichtbarer Merkmale unterscheiden)
- bei Figuren/Puppen/Zubehör: offizielle Namen der Figuren, Haustiere, Teile und zu welcher Puppe/Serie sie gehören
- woran man es erkennt (sichtbare Merkmale)
${hinweis ? `Hinweis von Nicole (sie hat den Artikel in der Hand – VERBINDLICH, auch wenn man es auf den Fotos nicht sieht; gehört in den Suchbegriff): ${hinweis}\n` : ""}
Ähnliche eBay-Angebote laut eBay-Bildersuche (können auch falsch sein):
${ebayText || "(keine)"}

Nutze die Websuche, um die Bestimmung zu prüfen (gezielt, höchstens 3 Suchen). Antworte danach in höchstens 8 kurzen Zeilen auf Deutsch: was es genau ist, Modell/Kompatibilität, Namen, und wie sicher (sicher / wahrscheinlich / unsicher). Keine Preise.
Vorletzte Zeile (Produktsicherheit/GPSR): Wenn eine Marke/ein Hersteller sicher erkennbar ist UND du die offizielle Herstelleranschrift in der EU aus einer verlässlichen Quelle (Impressum/Kontaktseite des Herstellers) per Websuche gefunden hast, genau so:
„Hersteller-EU: Firmenname | Straße Hausnummer | PLZ | Ort | Ländercode (2 Buchstaben) | E-Mail | Website“ (E-Mail oder Website darf leer bleiben, aber nicht beides).
Sonst – unsicher, nicht gefunden, kein Hersteller erkennbar – genau: „Hersteller-EU: unbekannt“. NIE raten oder erfinden.
Danach eine Zeile „Wertmerkmale: …“: nur Ausführungen, die den Preis gegenüber dem normalen Modell stark verändern (z. B. bei der PS3 „abwärtskompatibel / backwards compatible / CECHA“), Schreibweisen mit „ / “ und verschiedene Merkmale mit „; “ getrennt. Sonst „Wertmerkmale: keine“.
Letzte Zeile genau so: „Suchbegriff: <bester eBay-Suchbegriff für genau diesen Artikel, 3–7 Wörter>“`;
  const basis = { model: MODELL(), max_tokens: 2000, messages: [{ role: "user", content: [...bilder.slice(0, 4), { type: "text", text: frage }] }] };
  let m: any;
  try {
    m = await client.messages.create({ ...basis, tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3, user_location: { type: "approximate", country: "DE" } }] });
  } catch {
    // Websuche nicht verfügbar → nur mit eBay-Bildersuche bestimmen
    m = await client.messages.create({ ...basis, messages: [{ role: "user", content: [...bilder.slice(0, 4), { type: "text", text: frage.replace("Nutze die Websuche, um die Bestimmung zu prüfen (gezielt, höchstens 3 Suchen). ", "") }] }] });
  }
  const text = (m.content || []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("").trim();
  return text.slice(-1500);
}

export async function analysiere(draft: any) {
  const s = await getSettings();
  const [dN, dW] = await Promise.all([getJSON("shopdaten/nicideen"), getJSON("shopdaten/wonderland")]);
  const client = claude();

  // --- Bilder laden ---
  const n = Math.min(draft.bilder, MAX_KI_BILDER);
  const bilder: any[] = [];
  for (let i = 0; i < n; i++) {
    const buf = (await db().get(imgKey(draft.id, i, "ki"), { type: "arrayBuffer" })) as ArrayBuffer | null;
    if (buf) bilder.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: Buffer.from(buf).toString("base64") } });
  }
  if (!bilder.length) throw new Error("Keine Fotos gefunden.");

  const system = `Du bist die Einstellhilfe von Nicole, einer eBay-Händlerin aus Deutschland mit zwei Shops. Du bekommst Fotos EINES Artikels und erstellst daraus ein komplettes, verkaufsfertiges eBay-Angebot – exakt in ihrem Stil.

Grundregeln:
- Alles auf Deutsch.
- Wähle den passenden Shop anhand von „Was gehört hierher“ und ihrer Shop-Kategorien.
${TITELREGELN}
${DISCREGEL}
${ZUSTANDREGEL}
${FUNKTIONSREGEL}
- Batterie-Entsorgungshinweis und „Nicht für Kinder unter 3 Jahren“ NICHT selbst in die Beschreibung schreiben (auch nicht aus alten Angeboten übernehmen) – die werden automatisch angehängt, wenn das Kreuzchen gesetzt ist.
- Beschreibung: Übernimm die Vorlage des gewählten Shops 1:1 in Aufbau, HTML, CSS, Farben, Überschriften und festen Textbausteinen (z. B. Versand-, Rechts- oder Grußtexte). Ersetze nur die artikelbezogenen Inhalte. Kein JavaScript, keine externen Bilder einfügen.
- Ehrlich bleiben: Nichts erfinden (z. B. „vollständig“, „mit OVP“), was nicht zu sehen ist oder von Nicole kommt. Sichtbare Mängel nennen.
- Sie zahlt den Versand selbst (für Käufer versandkostenfrei) – das darf in Titel/Beschreibung nur stehen, wenn es in ihrer Vorlage so steht.
- Wenn die Fotos mehrere verschiedene Artikel zeigen, behandle sie als ein Konvolut/Set.

${shopBlock("nicideen", s, dN)}

${shopBlock("wonderland", s, dW)}`;

  const nutzer: string[] = [];
  if (draft.hinweis) nutzer.push(`Hinweis von Nicole (VERBINDLICH – hat Vorrang vor Fotos und Erkennung; Modell, Ausführung, Region usw. in Titel, Merkmale, Suchbegriff und wertmerkmale übernehmen, nicht noch einmal danach fragen): ${draft.hinweis}`);
  if (draft.shopWunsch && draft.shopWunsch !== "auto") nutzer.push(`Shop ist vorgegeben: ${draft.shopWunsch}`);
  if (draft.preisWunsch) nutzer.push(`Preiswunsch von Nicole: ${draft.preisWunsch} €`);
  if ((draft.menge || 1) > 1) nutzer.push(`Nicole hat ${draft.menge} gleiche Exemplare. Das Angebot gilt pro Stück (Mehrfachangebot) – Titel und Beschreibung für EIN Exemplar schreiben, kein „Konvolut“.`);
  if (draft.lego) {
    const treffer = await brickognize(bilder[0].source.data);
    draft.legoTreffer = treffer;
    nutzer.push(`Es ist eine LEGO-Minifigur (Shop: Nicis.Wonderland, Emoji 🔥 bzw. 🌸 nach ihren Regeln).
Automatische Bilderkennung (Brickognize) – beste Treffer:
${treffer.length ? treffer.map((t: any) => `- ${t.id}: ${t.name} (${t.score} % sicher)`).join("\n") : "- keine Treffer"}
Wenn ein Treffer zu den Fotos passt: Figurnummer (z. B. sw0001) und offiziellen Namen in Titel, Merkmale und Beschreibung übernehmen. Passt keiner sicher, nur beschreiben, was zu sehen ist, und in „hinweise“ kurz nachfragen. Fehlende oder fremde Teile (Beine, Haare, Zubehör) ehrlich nennen.`);
  }
  // --- Genau erkennen: eBay-Bildersuche + Websuche (Modell, Kompatibilität, Namen) ---
  const erkannt = await erkennen(client, bilder, draft.hinweis || "").catch(() => "");
  draft.erkennung = erkannt;
  if (erkannt) nutzer.push(`## Erkennung (eBay-Bildersuche + Websuche) – nutze das für exakte Modell-/Typbezeichnung, Kompatibilität und Namen in Titel, Merkmalen und Beschreibung. Nur übernehmen, was zu den Fotos passt:\n${erkannt}`);
  nutzer.push("Erstelle das Angebot und gib es AUSSCHLIESSLICH über das Werkzeug angebot_entwurf zurück (kein weiterer Text).");

  const m1 = await client.messages.create({
    model: MODELL(),
    max_tokens: 10000,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    tools: [ANGEBOT_TOOL],
    tool_choice: { type: "auto" },
    messages: [{ role: "user", content: [...bilder, { type: "text", text: nutzer.join("\n") }] }],
  });
  const a = toolInput(m1, "angebot_entwurf");
  const shop: Shop = draft.shopWunsch && draft.shopWunsch !== "auto" ? draft.shopWunsch : a.shop === "nicideen" ? "nicideen" : "wonderland";

  // --- eBay: Kategorien, Vergleich, Merkmale, Zustände ---
  const gruppen = wertGruppen([draft.hinweis, a.titel, a.artikel, a.suchbegriff].filter(Boolean).join(" · "), [...(a.wertmerkmale || []), ...wertAusText(erkannt)]);
  const [vorschlaege, vergleich, eigeneAlle] = await Promise.all([
    kategorieVorschlaege(a.suchbegriff).catch(() => [] as any[]),
    vergleichSuchen(a.suchbegriff, gruppen).catch(() => [] as any[]),
    alleEigenenVerkaeufe().catch(() => [] as any[]),
  ]);
  const pd = preisDaten({ suchbegriff: a.suchbegriff, titel: a.titel, vergleich, eigene: eigeneAlle, gruppen });
  const zaehler: Record<string, { n: number; name: string }> = {};
  for (const v of vergleich)
    for (const id of v.kategorieIds.slice(0, 1)) {
      zaehler[id] = zaehler[id] || { n: 0, name: v.kategorieName || "" };
      zaehler[id].n++;
    }
  const ausVergleich = Object.entries(zaehler)
    .sort((x, y) => y[1].n - x[1].n)
    .slice(0, 2)
    .map(([id, v]) => ({ id, name: v.name, pfad: `${v.name} (bei ${v.n} ähnlichen Angeboten genutzt)` }));
  const kandidaten: any[] = [];
  for (const k of [...ausVergleich, ...vorschlaege]) if (!kandidaten.find((x) => x.id === k.id)) kandidaten.push(k);
  const top = kandidaten.slice(0, 4);
  // Pfade für Vergleichs-Kategorien aus den Vorschlägen übernehmen, wenn vorhanden
  for (const k of top) {
    const v = vorschlaege.find((x: any) => x.id === k.id);
    if (v) k.pfad = v.pfad;
  }
  const [zustaende, ...aspekteListe] = await Promise.all([
    zustaendeFuer(top.map((k) => k.id)),
    ...top.map((k) => merkmaleFuer(k.id).catch(() => [])),
  ]);
  top.forEach((k, i) => {
    k.aspekte = aspekteListe[i];
    k.zustaende = zustaende[k.id];
  });

  let d: any = null;
  if (top.length) {
    const kandText = top
      .map(
        (k) => `### Kategorie ${k.id}: ${k.pfad}
Zustände: ${k.zustaende.map((z: any) => `${z.id}=${z.name}`).join(", ")}
Merkmale:
${k.aspekte
  .filter((x: any) => x.pflicht || x.empfohlen)
  .slice(0, 35)
  .map((x: any) => `- ${x.name}${x.pflicht ? " (PFLICHT)" : ""}${x.mehrfach ? " (mehrere Werte möglich)" : ""}${x.nurAuswahl ? " (nur Werte aus Liste)" : ""}${x.werte.length ? `: ${x.werte.slice(0, 25).join(" | ")}` : ""}`)
  .join("\n")}`
      )
      .join("\n\n");
    const vergText = vergleich
      .slice(0, 25)
      .map((v: any) => `- ${v.gesamt.toFixed(2)} € gesamt (${v.preis.toFixed(2)} + ${v.versand.toFixed(2)} Versand) · ${v.zustand || "?"} · ${v.titel}`)
      .join("\n");

    const m2 = await client.messages.create({
      model: MODELL(),
      max_tokens: 3000,
      tools: [DETAILS_TOOL],
      tool_choice: { type: "auto" },
      messages: [
        {
          role: "user",
          content: `${draft.hinweis ? `Hinweis von Nicole (verbindlich): ${draft.hinweis}\n` : ""}Artikel: ${a.artikel}
Titel: ${a.titel}
Zustand laut Fotos: ${a.zustand_stufe} – ${a.zustand_text}
Erkannte Merkmale: ${JSON.stringify(a.merkmale)}
${a.ean ? `EAN: ${a.ean}` : ""}
Preis-Idee: ${a.preis_idee ?? "–"} €${draft.preisWunsch ? `\nPreiswunsch von Nicole: ${draft.preisWunsch} € (dann diesen nehmen)` : ""}

Antworte ausschließlich über das Werkzeug ebay_details (kein weiterer Text).

Wähle die passendste eBay-Kategorie, den passenden Zustand (ID aus der Liste dieser Kategorie) und fülle die Merkmale dieser Kategorie aus (alle PFLICHT-Merkmale unbedingt; bei „nur Werte aus Liste“ exakt einen Listenwert; sonst sinnvolle Werte, unbekanntes weglassen). Steht ein Wert im Titel, im Artikel oder im Hinweis (z. B. das Modell), MUSS er eingetragen werden – „Nicht zutreffend“ nur, wenn das Merkmal wirklich nicht passt (beim Modell fast nie).

${PREISREGEL}

${kandText}

${preisText(pd)}

## Alle gefundenen eBay-Angebote (Sofort-Kaufen, ungefiltert – nur zur Orientierung${gruppen.length ? "; normale Modelle ohne das besondere Merkmal beim Preis IGNORIEREN" : ""})
${vergText || "(keine gefunden)"}`,
        },
      ],
    });
    d = toolInput(m2, "ebay_details");
  }

  const kat = top.find((k) => k.id === String(d?.kategorie_id)) || top[0];
  const endPreis = Number(draft.preisWunsch) || Number(d?.preis) || Number(a.preis_idee) || 0;
  const daten: any = shop === "nicideen" ? dN : dW;
  const shopKatOk = blattKategorien(daten).some((k: any) => k.id === String(a.shop_kategorie_id));

  const merkmale: any = d?.merkmale || {};
  // im ersten Schritt Erkanntes nicht verlieren
  for (const [k, v] of Object.entries(a.merkmale || {})) if (!merkmale[k]?.length && String(v).trim() && (!d || kat?.aspekte?.some((x: any) => x.name === k && x.pflicht))) merkmale[k] = [String(v)];

  const ergebnis: any = {
    shop,
    titel: String(a.titel || "").slice(0, 80),
    beschreibung: a.beschreibung_html,
    zustandText: a.zustand_text,
    ean: a.ean || "",
    // Nicideen: beide Hinweise gehören laut Nicole immer dazu
    batterie: shop === "nicideen" ? true : !!a.batterie,
    u3: shop === "nicideen" ? true : !!a.unter3,
    shopKategorieId: shopKatOk ? String(a.shop_kategorie_id) : "",
    kategorieId: kat?.id || "",
    kategorien: top.map((k) => ({ id: k.id, pfad: k.pfad, aspekte: k.aspekte, zustaende: k.zustaende })),
    zustandId: d?.zustand_id ? String(d.zustand_id) : kat?.zustaende?.[0]?.id || "3000",
    merkmale,
    preis: endPreis,
    preisVonHand: !!Number(draft.preisWunsch),
    preisCheck: preisAmpel(pd, endPreis),
    erkennung: erkannt,
    hersteller: herstellerAus(erkannt),
    ki: {
      artikel: a.artikel,
      suchbegriff: a.suchbegriff,
      sicherheit: a.sicherheit,
      hinweise: a.hinweise || "",
      preisBegruendung: d?.preis_begruendung || "",
      vergleich: vergleich.slice(0, 12),
    },
  };
  Object.assign(ergebnis, await pflichtErgaenzen({ ...ergebnis, hinweis: draft.hinweis }).catch((e) => (console.error("Pflichtmerkmale", e), {})));
  return ergebnis;
}

/** Pflichtmerkmale, die noch leer sind */
export function offenePflicht(d: any) {
  const kat = d.kategorien?.find((k: any) => k.id === d.kategorieId);
  return (kat?.aspekte || []).filter((a: any) => a.pflicht && !(d.merkmale?.[a.name] || []).filter(Boolean).length);
}

/** Leere Pflichtmerkmale (z. B. „Modell“) selbst aus Titel, Beschreibung und Hinweis füllen, statt Nicole zu fragen */
export async function pflichtErgaenzen(d: any) {
  let offen = offenePflicht(d);
  if (!offen.length) return {};
  const merkmale: any = { ...(d.merkmale || {}) };
  const neu: string[] = [];
  const setze = (a: any, wert: any) => {
    let v = String(wert ?? "").trim().slice(0, 65);
    if (!v || /^(unbekannt|unknown|n\/?a|-|–|\?)$/i.test(v)) return;
    if (a.nurAuswahl && a.werte?.length) {
      const treffer = a.werte.find((w: string) => w.toLowerCase() === v.toLowerCase());
      if (treffer) v = treffer;
      else if (a.werte.length < 60) return; // Liste vollständig → Wert ist nicht erlaubt
    }
    merkmale[a.name] = [v];
    neu.push(a.name);
  };
  // gleicher Name, nur anders geschrieben
  for (const a of offen) {
    const k = Object.keys(merkmale).find((x) => x.toLowerCase() === a.name.toLowerCase() && merkmale[x]?.length);
    if (k) setze(a, [merkmale[k]].flat()[0]);
  }
  offen = offen.filter((a: any) => !neu.includes(a.name));
  if (offen.length) {
    const m = await claude().messages.create({
      model: MODELL(),
      max_tokens: 3000,
      tools: [{
        name: "pflichtmerkmale",
        description: "Gibt die Werte der fehlenden Pflichtmerkmale zurück.",
        input_schema: { type: "object", properties: { merkmale: { type: "object", description: "Merkmalsname (exakt wie in der Liste) → Wert", additionalProperties: { type: "string" } } }, required: ["merkmale"] },
      }],
      tool_choice: { type: "auto" },
      messages: [{
        role: "user",
        content: `Bei diesem eBay-Angebot sind Pflichtmerkmale leer. Lies die Werte aus den Angaben heraus.

Regeln:
- Steht der Wert irgendwo in den Angaben (auch anders formuliert), eintragen. „Modell“ = Modell- oder Typbezeichnung, z. B. „RMT-D300“; gibt es keine Nummer, der Modellname des Artikels bzw. des Geräts, zu dem er gehört.
- „Kompatible Marke/Modell“ = das Gerät, zu dem das Zubehör passt.
- Passt ein Merkmal auf diesen Artikel gar nicht: „Nicht zutreffend“. Keine Marke vorhanden: „Markenlos“.
- Steht es nirgends und ist es nicht sicher: weglassen. Nichts erfinden.
- Bei „nur aus Liste“ exakt einen Listenwert.

Fehlende Pflichtmerkmale:
${offen.map((a: any) => `- ${a.name}${a.nurAuswahl ? " (nur aus Liste)" : ""}${a.werte?.length ? `: ${a.werte.slice(0, 60).join(" | ")}` : ""}`).join("\n")}

Titel: ${d.titel || ""}
Hinweis von Nicole: ${d.hinweis || "–"}
Artikel: ${d.ki?.artikel || "–"}
Zustand: ${d.zustandText || "–"}
Andere Merkmale: ${JSON.stringify(d.merkmale || {})}
Erkennung: ${d.erkennung || "–"}
Beschreibung:
${alsText(d.beschreibung).slice(0, 3000)}

Antworte ausschließlich über das Werkzeug pflichtmerkmale.`,
      }],
    });
    const w = toolInput(m, "pflichtmerkmale")?.merkmale || {};
    for (const a of offen) setze(a, w[a.name]);
  }
  return neu.length ? { merkmale, autoMerkmale: [...new Set([...(d.autoMerkmale || []), ...neu])] } : {};
}

/** Preis mit neuen Infos noch einmal bei eBay suchen */
async function preisNeu(d: any, such: string, infos: string, kiGruppen: any) {
  const gruppen = wertGruppen([infos, d.titel, d.ki?.artikel, such].filter(Boolean).join(" · "), kiGruppen);
  const [vergleich, eigene] = await Promise.all([vergleichSuchen(such, gruppen), alleEigenenVerkaeufe().catch(() => [] as any[])]);
  const pd = preisDaten({ suchbegriff: such, titel: d.titel, vergleich, eigene, gruppen });
  const m = await claude().messages.create({
    model: MODELL(),
    max_tokens: 3000,
    tools: [{
      name: "preis",
      description: "Gibt den Preis zurück.",
      input_schema: { type: "object", properties: { preis: { type: "number" }, begruendung: { type: "string", description: "1–2 Sätze, wie der Preis zustande kommt." } }, required: ["preis", "begruendung"] },
    }],
    tool_choice: { type: "auto" },
    messages: [{
      role: "user",
      content: `Bestimme den Sofort-Kaufen-Preis für dieses eBay-Angebot neu.

Titel: ${d.titel}
Infos von Nicole (verbindlich): ${infos || "–"}
Zustand: ${d.zustandText || "–"}
Bisheriger Preis: ${d.preis} € (kann falsch sein, weil die Infos noch fehlten)

${PREISREGEL}

${preisText(pd)}

## Vergleichbare Angebote im Einzelnen
${pd.angebote.beispiele.map((v: any) => `- ${v.gesamt.toFixed(2)} € · ${v.zustand} · ${v.titel}`).join("\n") || "(keine)"}

Antworte ausschließlich über das Werkzeug preis.`,
    }],
  });
  const p = toolInput(m, "preis");
  const preis = Math.round(Number(p.preis) * 100) / 100;
  if (!(preis > 0)) throw new Error("kein Preis");
  return { preis, preisCheck: preisAmpel(pd, preis), suchbegriff: such, vergleich: vergleich.slice(0, 12), preisBegruendung: String(p.begruendung || "") };
}

const ANPASSEN_TOOL: any = {
  name: "angebot_anpassen",
  description: "Gibt die angepassten Texte zurück.",
  input_schema: {
    type: "object",
    properties: {
      titel: { type: "string", description: "Titel (max. 74 Zeichen, Emoji zählt wie 2). Unverändert lassen, wenn der Wunsch ihn nicht betrifft." },
      zustand_text: { type: "string", description: "Zustandsbeschreibung (max. 1000 Zeichen)." },
      beschreibung_html: { type: "string", description: "Komplette Beschreibung als HTML – Aufbau, Design, Farben und feste Textbausteine exakt beibehalten." },
      merkmale: { type: "object", description: "Nur Merkmale, die sich durch die neuen Infos ändern (Name → Wert). Sonst leer.", additionalProperties: { type: "string" } },
      preis: { type: "number", description: "Neuer Preis in Euro – NUR angeben, wenn Nicole einen Preis nennt oder ändern will (z. B. „Preis 15 Euro“, „5 Euro runter“, „auf 19,99“). Sonst weglassen." },
      preis_neu_pruefen: { type: "boolean", description: "true, wenn Nicole etwas sagt, das bestimmt, WELCHER Artikel es ist oder wie wertvoll er ist (Modell, Ausführung, Region, Edition, abwärtskompatibel, selten …) oder wenn sie den Preis falsch findet, ohne einen zu nennen. Bei reinen Textänderungen false." },
      suchbegriff: { type: "string", description: "eBay-Suchbegriff für genau diesen Artikel mit den neuen Infos (2–6 Wörter), nur wenn preis_neu_pruefen." },
      wertmerkmale: {
        type: "array",
        description: "Nur Ausführungen, die den Preis gegenüber dem normalen Modell STARK verändern (z. B. PS3 „abwärtskompatibel“, Erstauflage, seltene Farbe, Sonderedition, Prototyp). Höchstens 2, das wertvollste zuerst. Je Merkmal eine Liste aller Schreibweisen, wie Verkäufer sie in den Titel schreiben (deutsch, englisch, Modellcodes). Was Nicole dazu schreibt, gilt. Nicht für Zustand, Zubehör, OVP oder Farbe ohne Sammlerwert. Sonst leere Liste.",
        items: { type: "array", items: { type: "string" } },
      },
    },
    required: ["titel", "zustand_text", "beschreibung_html", "preis_neu_pruefen"],
  },
};

/** Texte eines fertigen Entwurfs nach Nicoles Infos/Wunsch anpassen (ohne Fotos, günstig) */
export async function anpassen(d: any, wunsch: string) {
  const client = claude();
  const m = await client.messages.create({
    model: MODELL(),
    max_tokens: 8000,
    tools: [ANPASSEN_TOOL],
    tool_choice: { type: "auto" },
    messages: [{
      role: "user",
      content: `Du bist die Einstellhilfe von Nicole (eBay-Händlerin). Hier ist ein fertiger Angebotsentwurf. Nicole hat neue Infos bzw. einen Änderungswunsch. Passe die Texte entsprechend an.

Regeln:
- Alles auf Deutsch, in ihrem Stil.
- Beschreibung: HTML-Aufbau, CSS, Farben, Überschriften und feste Textbausteine exakt beibehalten; nur Inhalte ändern/ergänzen.
- Was Nicole sagt, gilt (z. B. „getestet, funktioniert“, „vollständig“, „mit Anleitung“). Widersprüchliche alte Aussagen (z. B. „kann nicht beurteilt werden“) entfernen.
- Sonst nichts erfinden.
${DISCREGEL}
${ZUSTANDREGEL}
${FUNKTIONSREGEL}
- ${KAMERAREGEL}
- Titel nur ändern, wenn der Wunsch ihn betrifft oder eine neue Info für Käufer wichtig ist (max. 74 Zeichen, Emoji zählt wie 2, Emoji-Stil beibehalten).

Nicoles Infos / Wunsch:
${wunsch}

Artikel: ${d.ki?.artikel || ""}
${d.hinweis ? `Frühere Infos von Nicole (gelten weiter): ${d.hinweis}\n` : ""}${offenePflicht(d).length ? `Noch leere Pflichtmerkmale (Namen exakt so verwenden und füllen, wenn die Infos es hergeben): ${offenePflicht(d).map((x: any) => x.name).join(", ")}\n` : ""}Aktueller Titel: ${d.titel}
Aktueller Preis: ${d.preis} € (nur ändern, wenn Nicole es sagt; „X Euro runter/rauf“ vom aktuellen Preis rechnen)
Aktuelle Zustandsbeschreibung: ${d.zustandText || ""}
Aktuelle Merkmale: ${JSON.stringify(d.merkmale || {})}

Aktuelle Beschreibung (HTML):
${d.beschreibung || ""}

Antworte ausschließlich über das Werkzeug angebot_anpassen.`,
    }],
  });
  const a = toolInput(m, "angebot_anpassen");
  const merkmale = { ...(d.merkmale || {}) };
  for (const [k, v] of Object.entries(a.merkmale || {})) if (String(v).trim()) merkmale[k] = [String(v)];
  const r: any = {
    titel: String(a.titel || d.titel).slice(0, 80),
    zustandText: a.zustand_text || d.zustandText,
    beschreibung: a.beschreibung_html || d.beschreibung,
    merkmale,
  };
  const infos = [d.hinweis, wunsch].filter(Boolean).join("\n");
  if (Number(a.preis) > 0) {
    r.preis = Math.round(Number(a.preis) * 100) / 100;
    r.preisVonHand = true;
  } else if (!d.preisVonHand) {
    // Neue Info zur Ausführung → Preis wirklich neu suchen, nicht den alten stehen lassen
    const besonders = wertGruppen([infos, r.titel].join(" · "), a.wertmerkmale);
    if (a.preis_neu_pruefen || (besonders.length && !d.preisCheck?.besonders?.length)) {
      const such = String(a.suchbegriff || "").trim() || suchbegriffAusTitel(r.titel);
      const p = await preisNeu({ ...d, ...r }, such, infos, a.wertmerkmale).catch((e) => (console.error("Preis neu", e), null));
      if (p) Object.assign(r, { preis: p.preis, preisCheck: p.preisCheck, ki: { ...(d.ki || {}), suchbegriff: p.suchbegriff, vergleich: p.vergleich, preisBegruendung: p.preisBegruendung } });
      else r.fehler = "Der Preis konnte gerade nicht neu gesucht werden – es steht noch der alte drin. Bitte noch mal „Anpassen“.";
    }
  }
  Object.assign(r, await pflichtErgaenzen({ ...d, ...r, hinweis: infos }).catch((e) => (console.error("Pflichtmerkmale", e), {})));
  return r;
}

/** Fehlende Pflichtangaben für das Einstellen (daten = Shop-Daten beider Shops, für die Shop-Kategorie) */
export function fehlendeAngaben(d: any, s: any, daten?: any) {
  const f: string[] = [];
  const blaetter = blattKategorien(daten?.[d.shop]);
  if (blaetter.length && !blaetter.some((k: any) => k.id === String(d.shopKategorieId || ""))) f.push(d.shopKategorieId ? "Shop-Kategorie (bitte eine Unterkategorie wählen)" : "Shop-Kategorie");
  if (!d.titel) f.push("Titel");
  if (!d.preis || d.preis <= 0) f.push("Preis");
  if (!d.kategorieId) f.push("eBay-Kategorie");
  const kat = d.kategorien?.find((k: any) => k.id === d.kategorieId);
  for (const a of kat?.aspekte || []) if (a.pflicht && !(d.merkmale?.[a.name] || []).filter(Boolean).length) f.push(`Merkmal „${a.name}“`);
  const p = s.shops[d.shop]?.profile || {};
  if (!p.shipping || !p.payment || !p.return) f.push("Versand-/Zahlungs-/Rückgabe-Profil (Einstellungen)");
  if (!s.standort?.plz) f.push("Artikelstandort-PLZ (Einstellungen)");
  return f;
}

// ---------- Alte Angebote überarbeiten ----------
const ALT_TOOL: any = {
  name: "angebot_ueberarbeitet",
  description: "Gibt das überarbeitete Angebot zurück.",
  input_schema: {
    type: "object",
    properties: {
      titel: { type: "string", description: "Neuer Titel nach den Titelregeln (max. 74 Zeichen, Emoji zählt wie 2, ohne #-Lagerplatz)." },
      zustand_text: { type: "string", description: "Ehrliche Zustandsbeschreibung (max. 1000 Zeichen), aus dem alten Angebot übernommen und verbessert." },
      beschreibung_html: { type: "string", description: "Komplette neue Beschreibung als HTML nach der Vorlage des Shops." },
      preis: { type: "number", description: "Empfohlener neuer Sofort-Kaufen-Preis in Euro (darf gleich bleiben)." },
      preis_begruendung: { type: "string", description: "1–2 Sätze, warum dieser Preis." },
      aenderungen: { type: "string", description: "Stichpunktartig in einem Satz: was wurde geändert (z. B. „Modellnummer in den Titel, ‚LESEN‘ entfernt, Preis 5 € runter“)." },
      rueckfrage: { type: "string", description: "Höchstens EINE kurze Rückfrage an Nicole (max. 15 Wörter), nur wenn für Käufer wirklich wichtig. NIE nach der Funktion fragen. Bei Discs (Spiele, CDs, DVDs, Blu-rays) NIE nach der Funktion fragen. Sonst leer." },
      shop_kategorie_id: { type: "string", description: "ID der passendsten Shop-Kategorie aus der Liste (genaueste Unterkategorie). Wenn die bisherige passt, dieselbe ID." },
      batterie: { type: "boolean", description: "true, wenn der Artikel Batterien oder Akkus enthält oder damit betrieben wird (auch Knopfzellen, Spielmodule mit Speicherbatterie, Akku-Geräte). Sonst false." },
      unter3: { type: "boolean", description: "true, wenn Spielzeug/Sammelartikel mit Kleinteilen, nicht für Kinder unter 3 Jahren geeignet. Sonst false." },
    },
    required: ["titel", "zustand_text", "beschreibung_html", "preis", "preis_begruendung", "aenderungen", "batterie", "unter3"],
  },
};

/** HTML grob in Text umwandeln (für die KI) */
function alsText(html: string) {
  return String(html || "")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** Suchbegriff aus einem alten Titel: Emojis, #-Lagerplatz und Warnwörter weg */
export function suchbegriffAusTitel(t: string) {
  return String(t || "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ")
    .replace(/#\S+/g, " ")
    .replace(/\b(LESEN|NEU|OVP|TOP|L@@K|geprüft|getestet)\b|!+|\?+/gi, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 7)
    .join(" ");
}

export async function altVorschlag(shop: Shop, o: any, stats: any, wunsch: string) {
  const s = await getSettings();
  const daten: any = await getJSON(`shopdaten/${shop}`);
  const cfg = s.shops[shop];
  const vorlage = cfg.vorlageHtml?.trim() || daten?.beispiele?.[0]?.html || STANDARD_VORLAGE[shop];
  // Artikel genau bestimmen (eBay-Bildersuche + Websuche) – mit den eBay-Fotos des Angebots
  const fotos = (
    await Promise.all(
      (o.bilder || []).slice(0, 3).map((u: string) =>
        fetch(String(u).replace(/\$_\d+\.JPG/i, "$_57.JPG"))
          .then((r) => (r.ok ? r.arrayBuffer() : null))
          .catch(() => null)
      )
    )
  )
    .filter((b): b is ArrayBuffer => !!b && b.byteLength < 4_500_000)
    .map((buf) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: Buffer.from(buf).toString("base64") } }));
  const erkannt = fotos.length ? await erkennen(claude(), fotos, wunsch).catch(() => "") : "";
  const suchbegriff = erkannt.match(/Suchbegriff:\s*„?([^“\n]+)/i)?.[1]?.trim() || suchbegriffAusTitel(o.titel);
  const gruppen = wertGruppen([wunsch, o.titel].filter(Boolean).join(" · "), wertAusText(erkannt));
  const [vergleich, eigeneAlle] = await Promise.all([
    vergleichSuchen(suchbegriff, gruppen).catch(() => [] as any[]),
    alleEigenenVerkaeufe().catch(() => [] as any[]),
  ]);
  const pd = preisDaten({ suchbegriff, titel: o.titel, vergleich: vergleich.filter((v: any) => v.itemId !== o.itemId), eigene: eigeneAlle, ohneItemId: o.itemId, gruppen });
  const tageOnline = o.start ? Math.round((Date.now() - new Date(o.start).getTime()) / 864e5) : null;

  const bilder = (o.bilder || []).slice(0, 4).map((u: string) => ({ type: "image", source: { type: "url", url: u } }));
  const text = `Du bist die Einstellhilfe von Nicole, einer eBay-Händlerin aus Deutschland. Dieses Angebot läuft schon länger und verkauft sich nicht. Überarbeite es, damit es in der eBay-Suche öfter angeklickt wird – OHNE es neu einzustellen.

Shop: ${cfg.name}
Was gehört hierher: ${cfg.fokus}
Stilregeln: ${cfg.stil}

Regeln:
- Alles auf Deutsch.
${TITELREGELN}
${DISCREGEL}
${ZUSTANDREGEL}
${FUNKTIONSREGEL}
- Batterie-Entsorgungshinweis und „Nicht für Kinder unter 3 Jahren“ NICHT selbst in die Beschreibung schreiben (auch nicht aus alten Angeboten übernehmen) – die werden automatisch angehängt, wenn das Kreuzchen gesetzt ist.
- Beschreibung: Übernimm die Vorlage des Shops 1:1 in Aufbau, HTML, CSS, Farben, Überschriften und festen Textbausteinen (z. B. Versand-, Rechts- oder Grußtexte, Hinweise). Fülle sie mit den Inhalten aus dem alten Angebot. Alle wichtigen Infos aus der alten Beschreibung behalten (Lieferumfang, Mängel, Funktion, Maße). Kein JavaScript, keine externen Bilder.
- Ehrlich bleiben: Nichts behaupten, was nicht im alten Angebot steht, auf den Fotos zu sehen ist oder von Nicole kommt.
- ${PREISREGEL.replace(/\n/g, "\n  ")}
- Das Angebot ist schon ${tageOnline ?? "?"} Tage online${stats ? ` und hatte in den letzten 30 Tagen ${stats.impressionen} Impressionen und ${stats.aufrufe} Aufrufe` : ""}, ${o.beobachter} Beobachter. Wenn der Preis über wirklich vergleichbaren Angeboten liegt, moderat senken; liegt er bei einer besonderen Ausführung darunter, anheben (auf ,99 / ,95 / ,00 enden). Wenn er schon passt, gleich lassen. Nicht verschenken.
${wunsch ? `\n## Infos von Nicole – VERBINDLICH, haben Vorrang vor allem anderen
${wunsch}

Diese Infos MÜSSEN im Ergebnis stehen:
- Fehlende Teile, Mängel oder Einschränkungen: im Titel kurz und konkret (z. B. „Fisch und weißes Tier fehlen“ bzw. „2 Tiere fehlen“), in der Zustandsbeschreibung und in der Beschreibung (z. B. im Lieferumfang).
- Positive Infos (getestet, vollständig, mit Anleitung …) ebenso übernehmen.
- Widersprechende alte Aussagen entfernen.
- Eine Rückfrage zu etwas, das hier schon beantwortet ist, NICHT noch einmal stellen.
` : ""}
${erkannt ? `## Erkennung (eBay-Bildersuche + Websuche) – für exakte Bezeichnung, Kompatibilität und Namen (z. B. zu welcher Puppe/Serie etwas gehört) in Titel und Beschreibung nutzen, nur was zu den Fotos passt:\n${erkannt}\n\n` : ""}## Altes Angebot
Titel: ${o.titel}
Preis: ${o.preis} €
Zustand: ${o.zustandName}${o.zustandText ? ` – ${o.zustandText}` : ""}
eBay-Kategorie: ${o.kategorie?.name || "–"}
Merkmale: ${JSON.stringify(o.merkmale || {})}
Alte Beschreibung (als Text):
${alsText(o.beschreibung).slice(0, 6000)}

## Shop-Kategorien (ID = Pfad) – bisher: ${blattKategorien(daten).find((k: any) => k.id === o.shopKategorieId)?.pfad || "keine / unpassend"}
${shopKatListe(daten)}

## Beschreibungsvorlage (HTML) des Shops
<vorlage>
${vorlage}
</vorlage>

${preisText(pd)}

## Alle gefundenen eBay-Angebote (ungefiltert, nur zur Orientierung; das eigene Angebot ist nicht dabei)
${vergleich.filter((v: any) => v.itemId !== o.itemId).slice(0, 20).map((v: any) => `- ${v.gesamt.toFixed(2)} € gesamt (${v.preis.toFixed(2)} + ${v.versand.toFixed(2)} Versand) · ${v.zustand || "?"} · ${v.titel}`).join("\n") || "(keine gefunden)"}

Antworte ausschließlich über das Werkzeug angebot_ueberarbeitet.`;

  const client = claude();
  const anfrage = (mitBildern: boolean) =>
    client.messages.create({
      model: MODELL(),
      max_tokens: 10000,
      tools: [ALT_TOOL],
      tool_choice: { type: "auto" },
      messages: [{ role: "user", content: [...(mitBildern ? bilder : []), { type: "text", text }] }],
    });
  // Falls eBay-Bilder nicht geladen werden können: ohne Bilder noch einmal
  const m = await anfrage(true).catch(() => anfrage(false));
  const a = toolInput(m, "angebot_ueberarbeitet");
  return {
    titel: String(a.titel || o.titel).replace(/\s*#\S+\s*$/, "").slice(0, 80),
    zustandText: a.zustand_text ?? o.zustandText,
    beschreibung: a.beschreibung_html || o.beschreibung,
    preis: Number(a.preis) || o.preis,
    preisCheck: preisAmpel(pd, Number(a.preis) || o.preis),
    erkennung: erkannt,
    hersteller: herstellerAus(erkannt),
    preisBegruendung: a.preis_begruendung || "",
    aenderungen: a.aenderungen || "",
    rueckfrage: a.rueckfrage || "",
    vergleich: vergleich.slice(0, 12),
    batterie: shop === "nicideen" ? true : !!a.batterie,
    u3: shop === "nicideen" ? true : !!a.unter3,
    shopKategorieId: blattKategorien(daten).some((k: any) => k.id === String(a.shop_kategorie_id))
      ? String(a.shop_kategorie_id)
      : blattKategorien(daten).some((k: any) => k.id === o.shopKategorieId) ? o.shopKategorieId : "",
  };
}
