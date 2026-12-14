// Käufer-Nachrichten: holt neue Nachrichten über die eBay Message API, lässt Claude eine Antwort
// in Nicis Stil vorschlagen und schickt sie erst ab, wenn Nici sie freigibt.
import { SHOPS, db, getJSON, setJSON, type Shop } from "./store.mts";
import { MSG_SCOPE, rest, userToken } from "./ebay.mts";
import { claude } from "./ki.mts";
import { pushAnAlle } from "./push.mts";

const MSG = "/commerce/message/v1";

export async function hatNachrichtenRecht(shop: Shop) {
  const t: any = await getJSON(`token/${shop}`);
  return !!t?.refresh_token && String(t.scopes || "").includes(MSG_SCOPE);
}

const nKey = (shop: Shop, conv: string) => `nachr/${shop}/${conv}`;
const strip = (s: string) =>
  String(s || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

async function eigenerName(shop: Shop) {
  const d: any = await getJSON(`shopdaten/${shop}`);
  return String(d?.user || "").toLowerCase();
}

const STIL = `Du schreibst Antworten auf eBay-Käufernachrichten im Namen von Nici (Händlerin, zwei Shops: „Nicideen“ = Videospiele/Retro-Gaming/Sammelkarten, „Nicis.Wonderland“ = Haushalt/Spielzeug/Retro-Technik).

So schreibt Nici:
- herzlich, locker, kurz – meist 1 bis 3 Sätze, keine Floskeln, kein Behördendeutsch
- Anrede „Hallo <Vorname>,“ wenn der Käufer mit Vornamen unterschreibt, sonst nur „Hallo,“
- Du-Form, außer der Käufer siezt ausdrücklich – dann freundlich mit „Sie“
- Schluss immer: „Liebe Grüße, Nici“ (eigene Zeile nicht nötig)
- höchstens ein passendes Emoji, wenn der Ton des Käufers locker ist; sonst keins
- Beispiel: „Hallo Mark, vielen Dank für die Adresse! Die Spiele gehen heute wieder auf den Weg. Liebe Grüße, Nici“

Fakten:
- Versand mit DHL. Versendet wird in der Regel montags, mittwochs und freitags.
- Erfinde NIE Sendungsnummern, Termine, Preise, Zusagen zu Rabatten, Zustände oder Eigenschaften eines Artikels, die nicht im Verlauf stehen. Wenn die Antwort eine Info braucht, die nur Nici kennt, setze eine Lücke in eckigen Klammern, z. B. „[Sendungsnummer]“, und trage die Frage bei "frage" ein.
- Keine Zusage zu Rückerstattungen oder Rücknahmen ohne Nicis Entscheidung – dann Lücke + Frage.
- Preisvorschläge/Verhandeln: freundlich, aber nichts zusagen – Lücke + Frage.

Wenn die letzte Nachricht nur ein Dank/Abschluss ist („Danke!“, „super, vielen Dank“), ist keine Antwort nötig.`;

const TOOL = {
  name: "antwort",
  description: "Antwortvorschlag für Nici",
  input_schema: {
    type: "object",
    properties: {
      noetig: { type: "boolean", description: "Braucht die Nachricht überhaupt eine Antwort?" },
      zusammenfassung: { type: "string", description: "In einem kurzen Satz: was will der Käufer?" },
      antwort: { type: "string", description: "Fertiger Antworttext (leer, wenn keine Antwort nötig)" },
      frage: { type: "string", description: "Was Nici noch ergänzen/entscheiden muss (leer, wenn nichts)" },
    },
    required: ["noetig", "zusammenfassung", "antwort"],
  },
};

async function vorschlag(shop: Shop, titel: string, verlauf: any[], wunsch = "") {
  const text = verlauf
    .map((m) => `${m.vonMir ? "Nici" : m.von} (${new Date(m.zeit).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}):\n${m.text}`)
    .join("\n\n");
  const r: any = await claude().messages.create({
    model: Netlify.env.get("KI_MODELL_NACHRICHTEN") || "claude-sonnet-5-5",
    max_tokens: 800,
    system: STIL,
    tools: [TOOL],
    tool_choice: { type: "tool", name: "antwort" },
    messages: [
      {
        role: "user",
        content: `Shop: ${shop === "nicideen" ? "Nicideen" : "Nicis.Wonderland"}\nBetreff/Artikel: ${titel}\n\nVerlauf (älteste zuerst):\n\n${text}${
          wunsch ? `\n\nNici möchte die Antwort so haben: ${wunsch}` : ""
        }\n\nSchreib Nicis Antwort auf die letzte Nachricht.`,
      },
    ],
  });
  const t = r.content?.find((c: any) => c.type === "tool_use")?.input || {};
  return {
    noetig: t.noetig !== false,
    zusammenfassung: String(t.zusammenfassung || ""),
    antwort: String(t.antwort || ""),
    frage: String(t.frage || ""),
  };
}

async function verlaufLaden(shop: Shop, token: string, convId: string, ich: string) {
  const j: any = (await rest(`${MSG}/conversation/${encodeURIComponent(convId)}?conversation_type=FROM_MEMBERS&limit=50`, { token })).data;
  const msgs = (j.messages || [])
    .map((m: any) => ({
      id: m.messageId,
      von: m.senderUsername,
      vonMir: String(m.senderUsername || "").toLowerCase() === ich,
      zeit: m.createdDate,
      text: strip(m.messageBody),
      bilder: (m.messageMedia || []).map((x: any) => x.mediaUrl).filter(Boolean),
    }))
    .sort((a: any, b: any) => String(a.zeit).localeCompare(String(b.zeit)));
  return msgs.slice(-12);
}

/** Holt neue Käufer-Nachrichten beider Shops und legt Vorschläge an. Gibt die neuen Einträge zurück. */
export async function pruefen(anlass = "zeitplan") {
  const neu: any[] = [];
  const fehler: string[] = [];
  for (const shop of SHOPS) {
    if (!(await hatNachrichtenRecht(shop))) continue;
    try {
      const token = await userToken(shop);
      const ich = await eigenerName(shop);
      const merk: any = (await getJSON(`nachrstand/${shop}`)) || { erster: true, gesehen: {} };
      const j: any = (await rest(`${MSG}/conversation?conversation_type=FROM_MEMBERS&conversation_status=ACTIVE&limit=50`, { token })).data;
      for (const c of j.conversations || []) {
        const lm = c.latestMessage || {};
        if (!lm.messageId) continue;
        const vonMir = String(lm.senderUsername || "").toLowerCase() === ich;
        if (vonMir) {
          merk.gesehen[c.conversationId] = lm.messageId;
          continue;
        }
        if (merk.gesehen[c.conversationId] === lm.messageId) continue;
        // Beim allerersten Lauf nur Nachrichten der letzten 2 Tage, die noch offen sind – sonst Flut
        if (merk.erster && Date.parse(lm.createdDate) < Date.now() - 2 * 864e5) {
          merk.gesehen[c.conversationId] = lm.messageId;
          continue;
        }
        const verlauf = await verlaufLaden(shop, token, c.conversationId, ich);
        const titel = c.conversationTitle || lm.subject || "";
        let v;
        try {
          v = await vorschlag(shop, titel, verlauf);
        } catch (e: any) {
          v = { noetig: true, zusammenfassung: "", antwort: "", frage: `KI-Vorschlag ging nicht: ${e.message}` };
        }
        const eintrag = {
          shop,
          conv: c.conversationId,
          messageId: lm.messageId,
          von: lm.senderUsername,
          titel,
          artikel: c.referenceType === "LISTING" ? c.referenceId : "",
          zeit: lm.createdDate,
          verlauf,
          ...v,
          status: v.noetig ? "offen" : "info",
          angelegt: Date.now(),
        };
        await setJSON(nKey(shop, c.conversationId), eintrag);
        merk.gesehen[c.conversationId] = lm.messageId;
        neu.push(eintrag);
      }
      merk.erster = false;
      merk.zuletzt = Date.now();
      await setJSON(`nachrstand/${shop}`, merk);
    } catch (e: any) {
      fehler.push(`${shop}: ${e.message}`);
    }
  }
  await setJSON("nachrlauf", { zeit: Date.now(), anlass, neu: neu.length, fehler });
  const offen = neu.filter((n) => n.status === "offen");
  if (offen.length) {
    const t =
      offen.length === 1
        ? `${offen[0].von}: ${offen[0].zusammenfassung || offen[0].titel}`
        : `${offen.length} neue Käufer-Nachrichten – Antworten liegen bereit.`;
    await pushAnAlle({ title: "Neue eBay-Nachricht", body: t, url: "/?tab=nachr" }).catch(() => {});
  }
  return { neu, fehler };
}

export async function liste() {
  const out: any[] = [];
  for (const shop of SHOPS) {
    const { blobs } = await db().list({ prefix: `nachr/${shop}/` });
    for (const b of blobs) {
      const e: any = await getJSON(b.key);
      if (e && (e.status === "offen" || e.status === "info" || e.status === "fehler" || (e.status === "gesendet" && e.gesendet > Date.now() - 3 * 864e5)))
        out.push({ ...e, key: b.key });
    }
  }
  return out.sort((a, b) => String(b.zeit).localeCompare(String(a.zeit)));
}

export async function senden(shop: Shop, conv: string, text: string) {
  const e: any = await getJSON(nKey(shop, conv));
  if (!e) throw new Error("Nachricht nicht gefunden.");
  const t = String(text || "").trim();
  if (!t) throw new Error("Die Antwort ist leer.");
  if (/\[[^\]]+\]/.test(t)) throw new Error("In der Antwort ist noch eine Lücke in [eckigen Klammern] – bitte erst ausfüllen.");
  if (t.length > 2000) throw new Error("Die Antwort ist zu lang (max. 2000 Zeichen).");
  const token = await userToken(shop);
  await rest(`${MSG}/send_message`, { token, method: "POST", body: { conversationId: conv, messageText: t } });
  rest(`${MSG}/update_conversation`, { token, method: "POST", body: { conversationId: conv, conversationType: "FROM_MEMBERS", read: true } }).catch(() => {});
  e.status = "gesendet";
  e.antwort = t;
  e.gesendet = Date.now();
  await setJSON(nKey(shop, conv), e);
  return e;
}

export async function erledigt(shop: Shop, conv: string) {
  const e: any = await getJSON(nKey(shop, conv));
  if (!e) return;
  e.status = "erledigt";
  await setJSON(nKey(shop, conv), e);
}

export async function neuVorschlagen(shop: Shop, conv: string, wunsch: string) {
  const e: any = await getJSON(nKey(shop, conv));
  if (!e) throw new Error("Nachricht nicht gefunden.");
  const v = await vorschlag(shop, e.titel, e.verlauf, wunsch);
  Object.assign(e, v, { status: "offen" });
  await setJSON(nKey(shop, conv), e);
  return e;
}

/** Zeitplan in Berliner Zeit (13 und 19 Uhr), unabhängig von Sommer-/Winterzeit */
export function istPruefzeit(d = new Date()) {
  const teile = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: "Europe/Berlin" }).formatToParts(d);
  const h = Number(teile.find((t) => t.type === "hour")?.value);
  return h === 13 || h === 19;
}
