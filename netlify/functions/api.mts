import type { Config, Context } from "@netlify/functions";
import {
  SHOPS, checkAuth, db, draftKey, getDraft, getJSON, getSettings, imgKey, json, saveDraft, setJSON, sha, type Shop,
} from "../shared/store.mts";
import {
  angebotAendern, angebotAnBeobachter, angebotBeenden, bildHochladen, consentUrl, exchangeCode, hasCreds, hatTrafficRecht, herstellerNachFehler,
  kategorieVorschlaege, merkmaleFuer, SCOPES_NACHR, sicherheitsLabels, syncShop, zustaendeFuer,
} from "../shared/ebay.mts";
import { einstellen, mitPflichthinweisen, sicherheitFuer, titelMitLager } from "../shared/einstellen.mts";
import { itemKey, lagerAus, listeKey, standKey } from "../shared/alt.mts";
import { fehlendeAngaben, offenePflicht, pflichtErgaenzen } from "../shared/ki.mts";
import { alleEigenenVerkaeufe, preisAmpel, preisDaten, vergleichSuchen, wertGruppen } from "../shared/preise.mts";
import { erledigt as nachrErledigt, hatNachrichtenRecht, liste as nachrListe, neuVorschlagen, senden as nachrSenden } from "../shared/nachrichten.mts";
import { abonnieren, oeffentlicherSchluessel, pushAnAlle } from "../shared/push.mts";

const isShop = (s: any): s is Shop => SHOPS.includes(s);
/** „17“, „#17“, „# 17“ → „#17“ */
const lagerTag = (v: any) => {
  const t = String(v ?? "").trim().replace(/^#+\s*/, "").slice(0, 20);
  return t ? `#${t}` : "";
};
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/** Textstand, aus dem Pflichtmerkmale ergänzt werden – ändert er sich, wird neu versucht */
const ergaenzStand = (d: any) => sha([d.titel, d.hinweis, d.zustandText, d.beschreibung, d.kategorieId].join("|"));

const EDITIERBAR = [
  "shop", "titel", "preis", "kategorieId", "shopKategorieId", "zustandId", "zustandText", "merkmale", "ean",
  "beschreibung", "hinweis", "shopWunsch", "preisWunsch", "kategorien", "status", "abgehakt", "lagerplatz", "menge", "gewicht", "groesse", "batterie", "u3", "kartenzustand", "video",
];

function seite(titel: string, text: string) {
  return new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${titel}</title>
<body style="font-family:-apple-system,system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;background:#f6f4f1;color:#2b2b2b">
<div style="text-align:center;max-width:460px"><h2>${titel}</h2><p>${text}</p><p><a href="/" style="color:#7a4fd6">Zurück zur Einstellhilfe</a></p></div>
<script>setTimeout(()=>location.href="/",2500)</script>`,
    { headers: { "content-type": "text/html; charset=utf-8" } }
  );
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "");
  const m = req.method;
  const seg = path.split("/").filter(Boolean);

  try {
    // ---------- ohne Login ----------
    if (m === "POST" && path === "/auth/setup") {
      const { key } = await req.json();
      if (!key || String(key).length < 20) return json({ fehler: "Ungültig" }, 400);
      const salt = crypto.randomUUID();
      const { modified } = await db().setJSON("auth", { salt, hash: await sha(salt + key) }, { onlyIfNew: true });
      if (!modified) return json({ fehler: "Passwort ist schon festgelegt." }, 409);
      return json({ ok: true });
    }
    // eBay-Pflicht: Benachrichtigung über gelöschte eBay-Konten (wir speichern keine Daten fremder Nutzer)
    if (path === "/ebay/loeschung") {
      if (m === "GET") {
        const code = url.searchParams.get("challenge_code") || "";
        const token = Netlify.env.get("EBAY_LOESCH_TOKEN") || "nicis_einstellhilfe_1acc000b8f6f29169214c5c5f923d2d4";
        const endpoint = `${url.origin}/api/ebay/loeschung`;
        return json({ challengeResponse: await sha(code + token + endpoint) });
      }
      return new Response(null, { status: 200 });
    }
    if (m === "GET" && path === "/ebay/callback") {
      const code = url.searchParams.get("code");
      if (url.searchParams.get("error"))
        return seite("Nicht freigegeben", `eBay hat die Verbindung nicht erlaubt (${String(url.searchParams.get("error_description") || url.searchParams.get("error")).replace(/[<>&]/g, "")}). Die bisherige Verbindung bleibt bestehen.`);
      const state = url.searchParams.get("state") || "";
      const st: any = await getJSON(`oauthstate/${state.replace(/[^a-z0-9-]/gi, "")}`);
      if (!code || !st || st.zeit < Date.now() - 15 * 60e3)
        return seite("Verbindung abgebrochen", "Die eBay-Anmeldung wurde abgebrochen oder ist abgelaufen. Bitte noch einmal auf „Mit eBay verbinden“ klicken.");
      await db().delete(`oauthstate/${state}`);
      await exchangeCode(st.shop, code, st.nachr ? SCOPES_NACHR : undefined);
      let name = "";
      try {
        const d = await syncShop(st.shop);
        name = d.user;
      } catch {}
      return seite("Verbunden ✓", `Der Shop ist jetzt mit eBay verbunden${name ? ` (Konto: ${name})` : ""}.`);
    }

    // ---------- Login prüfen ----------
    const auth = await checkAuth(req);
    if (auth !== "ok") return json({ fehler: auth === "setup" ? "setup" : "login" }, 401);

    if (m === "GET" && path === "/auth/check") return json({ ok: true });

    if (m === "GET" && path === "/state") {
      const settings = await getSettings();
      const shops: any = {};
      for (const s of SHOPS) {
        const [t, d]: any = await Promise.all([getJSON(`token/${s}`), getJSON(`shopdaten/${s}`)]);
        shops[s] = {
          verbunden: !!t?.refresh_token,
          traffic: await hatTrafficRecht(s),
          nachrichten: await hatNachrichtenRecht(s),
          ablauf: t?.refresh_expires || 0,
          daten: d
            ? { ...d, beispiele: (d.beispiele || []).map((b: any) => ({ ...b, html: undefined, hatHtml: !!b.html })) }
            : null,
        };
      }
      return json({
        settings,
        shops,
        konfig: { ebay: hasCreds(), ki: true },
      });
    }

    if (m === "PUT" && path === "/settings") {
      const neu = await req.json();
      const alt = await getSettings();
      await setJSON("settings", { ...alt, ...neu });
      return json(await getSettings());
    }

    if (m === "POST" && path === "/ebay/connect") {
      const { shop, nachr } = await req.json();
      if (!isShop(shop)) return json({ fehler: "Unbekannter Shop" }, 400);
      const state = crypto.randomUUID();
      // Hat der Shop die Nachrichten schon freigeschaltet, bleibt das beim Neu-Verbinden erhalten
      const mitNachr = !!nachr || (await hatNachrichtenRecht(shop));
      await setJSON(`oauthstate/${state}`, { shop, zeit: Date.now(), nachr: mitNachr });
      return json({ url: consentUrl(state, mitNachr ? SCOPES_NACHR : undefined) });
    }

    if (m === "POST" && path === "/ebay/sync") {
      const { shop } = await req.json();
      if (!isShop(shop)) return json({ fehler: "Unbekannter Shop" }, 400);
      const d = await syncShop(shop);
      return json({ ok: true, hinweise: d.hinweise });
    }

    if (m === "GET" && seg[0] === "shopdaten" && isShop(seg[1])) {
      return json(await getJSON(`shopdaten/${seg[1]}`));
    }

    if (m === "GET" && seg[0] === "kategorie" && seg[1]) {
      const [aspekte, z] = await Promise.all([merkmaleFuer(seg[1]), zustaendeFuer([seg[1]])]);
      return json({ aspekte, zustaende: z[seg[1]] });
    }
    if (m === "GET" && path === "/kategorie-suche") {
      return json(await kategorieVorschlaege(url.searchParams.get("q") || ""));
    }

    // ---------- Käufer-Nachrichten ----------
    if (m === "GET" && path === "/nachrichten") {
      const recht: any = {};
      for (const sh of SHOPS) recht[sh] = await hatNachrichtenRecht(sh);
      return json({ liste: await nachrListe(), lauf: await getJSON("nachrlauf"), recht });
    }
    if (m === "POST" && seg[0] === "nachrichten" && ["senden", "erledigt", "neu"].includes(seg[1])) {
      const b = await req.json();
      if (!isShop(b.shop) || !b.conv) return json({ fehler: "Unbekannte Nachricht" }, 400);
      if (seg[1] === "senden") return json(await nachrSenden(b.shop, String(b.conv), b.text));
      if (seg[1] === "erledigt") return json((await nachrErledigt(b.shop, String(b.conv))) || { ok: true });
      return json(await neuVorschlagen(b.shop, String(b.conv), String(b.wunsch || "")));
    }
    if (m === "GET" && path === "/push/key") return json({ key: await oeffentlicherSchluessel() });
    if (m === "POST" && path === "/push/abo") {
      const b = await req.json();
      return json({ anzahl: await abonnieren(b.abo, b.geraet) });
    }
    if (m === "POST" && path === "/push/test")
      return json({ ok: await pushAnAlle({ title: "Einstellhilfe", body: "Mitteilungen funktionieren ✓", url: "/?tab=nachr" }) });

    // ---------- Entwürfe ----------
    if (m === "GET" && path === "/drafts") {
      const { blobs } = await db().list({ prefix: "drafts/" });
      const s = await getSettings();
      const list = (await Promise.all(blobs.map((b) => getJSON(b.key)))).filter(Boolean);
      list.sort((a: any, b: any) => b.erstellt - a.erstellt);
      const daten = { nicideen: await getJSON("shopdaten/nicideen"), wonderland: await getJSON("shopdaten/wonderland") };
      return json(await Promise.all(list.map(async (d: any) => ({
        ...d,
        fehlt: d.status === "fertig" ? fehlendeAngaben(d, s, daten) : [],
        // leere Pflichtmerkmale: einmal je Textstand selbst ergänzen lassen
        ergaenzbar: d.status === "fertig" && offenePflicht(d).length > 0 && d.ergaenztFuer !== (await ergaenzStand(d)),
      }))));
    }
    if (m === "POST" && path === "/drafts") {
      const b = await req.json();
      const d = {
        id: rid(),
        erstellt: Date.now(),
        status: "neu",
        bilder: Math.min(Number(b.bilder) || 0, 24),
        hochgeladen: 0,
        name: String(b.name || "").slice(0, 120),
        hinweis: String(b.hinweis || "").slice(0, 2000),
        shopWunsch: b.lego ? "wonderland" : b.shopWunsch || "auto",
        lego: !!b.lego,
        preisWunsch: b.preisWunsch ? Number(String(b.preisWunsch).replace(",", ".")) : null,
        lagerplatz: lagerTag(b.lagerplatz),
        menge: Math.min(Math.max(parseInt(b.menge) || 1, 1), 999),
        gewicht: Math.min(Math.max(parseInt(String(b.gewicht ?? "").replace(/[^0-9]/g, "")) || 0, 0), 31500),
        groesse: ["brief", "klein", "paket"].includes(b.groesse) ? b.groesse : "",
      };
      await saveDraft(d);
      return json(d);
    }
    if (seg[0] === "drafts" && seg[1]) {
      const d: any = await getDraft(seg[1]);
      if (!d) return json({ fehler: "Entwurf nicht gefunden" }, 404);

      if (m === "GET" && seg.length === 2) return json(d);

      // leere Pflichtmerkmale (z. B. Modell) aus Titel/Beschreibung/Hinweis füllen
      if (m === "POST" && seg[2] === "ergaenzen") {
        const stand = await ergaenzStand(d);
        const r: any = await pflichtErgaenzen(d);
        const akt: any = await getDraft(d.id); // inzwischen bearbeitet?
        if (!akt) return json({ fehler: "Entwurf nicht gefunden" }, 404);
        akt.ergaenztFuer = stand;
        if (akt.kategorieId === d.kategorieId)
          for (const k of r.autoMerkmale || [])
            if (!(akt.merkmale?.[k] || []).filter(Boolean).length && r.merkmale[k]) {
              akt.merkmale = { ...(akt.merkmale || {}), [k]: r.merkmale[k] };
              akt.autoMerkmale = [...new Set([...(akt.autoMerkmale || []), k])];
            }
        await saveDraft(akt);
        return json({ ok: true });
      }

      if (m === "PUT" && seg.length === 2) {
        const b = await req.json();
        // Preis von Nici geändert → die KI rechnet ihn beim Anpassen nicht mehr um
        if ("preis" in b && (Number(String(b.preis).replace(",", ".")) || 0) !== Number(d.preis || 0)) d.preisVonHand = true;
        // automatisch ergänzte Pflichtmerkmale gehen durch ein noch offenes Formular nicht verloren
        if (b.merkmale) for (const k of d.autoMerkmale || []) if (!b.merkmale[k] && d.merkmale?.[k]) b.merkmale[k] = d.merkmale[k];
        for (const k of EDITIERBAR) if (k in b) d[k] = b[k];
        if ("preis" in b) d.preis = Number(String(b.preis).replace(",", ".")) || 0;
        if ("lagerplatz" in b) d.lagerplatz = lagerTag(b.lagerplatz);
        if ("menge" in b) d.menge = Math.min(Math.max(parseInt(b.menge) || 1, 1), 999);
        if ("groesse" in b) d.groesse = ["brief", "klein", "paket"].includes(b.groesse) ? b.groesse : "";
        if ("gewicht" in b) d.gewicht = Math.min(Math.max(parseInt(String(b.gewicht ?? "").replace(/[^0-9]/g, "")) || 0, 0), 31500);
        // Fotoanzahl nur verkleinern (wenn einzelne Fotos nicht lesbar waren)
        if (b.frageErledigt) d.ki = { ...(d.ki || {}), hinweise: "" };
        if (b.herstellerWeg) d.hersteller = null;
        if ("bilder" in b) d.bilder = Math.min(Number(d.bilder) || 0, Math.max(1, parseInt(b.bilder) || 1));
        await saveDraft(d);
        return json(d);
      }
      if (m === "DELETE" && seg.length === 2) {
        const { blobs } = await db().list({ prefix: `img/${d.id}/` });
        const v = await db().list({ prefix: `vid/${d.id}/` });
        await Promise.all([...blobs, ...v.blobs].map((x) => db().delete(x.key)));
        await db().delete(draftKey(d.id));
        return json({ ok: true });
      }
      // Video-Teil hochladen: PUT /drafts/:id/video/:n  (je max. 4 MB)
      if (m === "PUT" && seg[2] === "video") {
        const n = Number(seg[3]);
        if (!(n >= 0 && n < 40)) return json({ fehler: "Ungültig" }, 400);
        const buf = await req.arrayBuffer();
        if (buf.byteLength > 4_400_000) return json({ fehler: "Teil zu groß" }, 413);
        await db().set(`vid/${d.id}/${n}`, buf);
        return json({ ok: true });
      }
      // Foto hochladen: PUT /drafts/:id/bild/:n/:art  (art = voll | ki)
      if (m === "PUT" && seg[2] === "bild") {
        const n = Number(seg[3]);
        const art = seg[4] === "voll" ? "voll" : "ki";
        if (!(n >= 0 && n < 24)) return json({ fehler: "Ungültig" }, 400);
        const buf = await req.arrayBuffer();
        if (buf.byteLength > 4_400_000) return json({ fehler: "Foto zu groß" }, 413);
        await db().set(imgKey(d.id, n, art), buf);
        // zusätzliches Foto für einen fertigen Entwurf: Anzahl erhöhen
        if (url.searchParams.get("dazu") && art === "voll" && n >= (Number(d.bilder) || 0)) {
          if (n > (Number(d.bilder) || 0)) return json({ fehler: "Bitte Fotos der Reihe nach hinzufügen" }, 400);
          d.bilder = n + 1;
          d.geprueft = null;
          d.bildV = Date.now();
          await saveDraft(d);
          return json({ ok: true, bilder: d.bilder, bildV: d.bildV });
        }
        // Foto nachträglich geändert (z. B. zugeschnitten): bei eBay neu hochladen, Vorschau neu laden
        if (url.searchParams.get("ersetzt") && art === "voll") {
          if (Array.isArray(d.ebayBilder) && d.ebayBilder[n]) d.ebayBilder[n] = null;
          d.geprueft = null;
          d.bildV = Date.now();
          await saveDraft(d);
          return json({ ok: true, bildV: d.bildV });
        }
        return json({ ok: true });
      }
      // Fotos umsortieren: POST /drafts/:id/reihenfolge {reihenfolge: [alte Positionen in neuer Reihenfolge]}
      if (m === "POST" && seg[2] === "reihenfolge") {
        if (d.status === "eingestellt") return json({ fehler: "Schon eingestellt" }, 409);
        const anz = Math.min(Number(d.bilder) || 0, 24);
        const r = ((await req.json().catch(() => ({}))) as any).reihenfolge;
        const ok = Array.isArray(r) && r.length === anz && [...r].map(Number).sort((a, b) => a - b).every((x, i) => x === i);
        if (!ok) return json({ fehler: "Ungültige Reihenfolge" }, 400);
        const alt = await Promise.all(r.map(async (q: number) => ({
          voll: await db().get(imgKey(d.id, Number(q), "voll"), { type: "arrayBuffer" }),
          ki: await db().get(imgKey(d.id, Number(q), "ki"), { type: "arrayBuffer" }),
        })));
        for (let i = 0; i < anz; i++) {
          for (const art of ["voll", "ki"] as const) {
            const b = alt[i][art];
            if (b) await db().set(imgKey(d.id, i, art), b as ArrayBuffer);
            else await db().delete(imgKey(d.id, i, art)).catch(() => {});
          }
        }
        if (Array.isArray(d.ebayBilder) && d.ebayBilder.length) d.ebayBilder = r.map((q: number) => d.ebayBilder[Number(q)] || null);
        d.geprueft = null;
        d.bildV = Date.now();
        await saveDraft(d);
        return json({ ok: true, bildV: d.bildV });
      }
      // Foto ansehen: GET /drafts/:id/bild/:n?t=...  (&art=voll für das große Foto, z. B. zum Zuschneiden)
      if (m === "GET" && seg[2] === "bild") {
        const n = Number(seg[3]);
        const gross = url.searchParams.get("art") === "voll" ? await db().get(imgKey(d.id, n, "voll"), { type: "arrayBuffer" }) : null;
        const buf = gross || (await db().get(imgKey(d.id, n, "ki"), { type: "arrayBuffer" }));
        if (!buf) return new Response("", { status: 404 });
        return new Response(buf as ArrayBuffer, { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" } });
      }
      if (m === "POST" && seg[2] === "einstellen") {
        const { pruefen } = await req.json().catch(() => ({ pruefen: false }));
        if (d.status === "eingestellt") return json({ fehler: "Schon eingestellt" }, 409);
        // Sperre gegen Doppelklicks: läuft schon ein Einstellen für diesen Entwurf?
        const sperre = `sperre/einstellen/${d.id}`;
        if (!pruefen) {
          const { modified } = await db().setJSON(sperre, { t: Date.now() }, { onlyIfNew: true });
          if (!modified) {
            const laeuft: any = await getJSON(sperre);
            if (laeuft && Date.now() - laeuft.t < 90_000) return json({ fehler: "Wird gerade schon eingestellt – bitte kurz warten." }, 409);
            await setJSON(sperre, { t: Date.now() });
          }
        }
        try {
          const r = await einstellen(d, !!pruefen);
          await saveDraft(r);
          return json(r);
        } catch (e: any) {
          d.fehler = e.message;
          d.fehlerDetails = e.details?.fehler || null;
          await saveDraft(d);
          return json({ ...d }, 422);
        } finally {
          if (!pruefen) await db().delete(sperre).catch(() => {});
        }
      }
    }

    // ---------- Alte Angebote bearbeiten ----------
    // Preis prüfen (nur eBay-Daten): GET /preischeck?q=Suchbegriff&preis=19.99
    if (m === "GET" && path === "/preischeck") {
      const q = (url.searchParams.get("q") || "").slice(0, 100);
      if (!q) return json({ fehler: "q fehlt" }, 400);
      const gruppen = wertGruppen(q);
      const [vergleich, eigene] = await Promise.all([vergleichSuchen(q, gruppen).catch(() => []), alleEigenenVerkaeufe()]);
      const pd = preisDaten({ suchbegriff: q, titel: "", vergleich, eigene, gruppen });
      return json({ ...preisAmpel(pd, Number(url.searchParams.get("preis")) || pd.eigene.median || pd.angebote.median), verkaeufeGesamt: eigene.length, ...(url.searchParams.get("debug") ? { probe: eigene.slice(0, 5) } : {}) });
    }
    // eBay-Foto durchreichen (zum Zuschneiden im Browser): GET /alt-bild?u=...
    if (m === "GET" && path === "/alt-bild") {
      const u = url.searchParams.get("u") || "";
      let host = "";
      try { host = new URL(u).hostname; } catch {}
      if (!/(^|\.)ebayimg\.com$/.test(host)) return json({ fehler: "Nur eBay-Fotos" }, 400);
      const r = await fetch(u);
      if (!r.ok) return new Response("", { status: 404 });
      return new Response(await r.arrayBuffer(), { headers: { "content-type": r.headers.get("content-type") || "image/jpeg", "cache-control": "private, max-age=3600" } });
    }
    // eBay-Sicherheitshinweise (Produktsicherheit) zur Auswahl in den Einstellungen
    if (m === "GET" && path === "/sicherheitslabels") {
      try { return json(await sicherheitsLabels()); } catch (e: any) { return json({ fehler: e.message }, 502); }
    }
    // Entsorgen-Liste (beendete Angebote, beide Shops)
    // Stand der Sammel-Preisvorschläge: GET /angebote/:shop
    if (m === "GET" && seg[0] === "angebote" && isShop(seg[1])) return json((await getJSON(`angebote/${seg[1]}`)) || {});
    if (path === "/entsorgen") {
      if (m === "GET") return json((await getJSON("entsorgen")) || []);
      if (m === "DELETE") {
        // ?itemId=… entfernt nur einen Eintrag (z. B. beendet, aber nicht zum Entsorgen)
        const nur = url.searchParams.get("itemId");
        const ent: any[] = (await getJSON("entsorgen")) || [];
        await setJSON("entsorgen", nur ? ent.filter((x) => x.itemId !== nur) : []);
        return json({ ok: true });
      }
    }
    if (seg[0] === "alt" && isShop(seg[1])) {
      const shop = seg[1];
      // Liste mit Bearbeitungsstand
      if (m === "GET" && seg.length === 2) {
        const [liste, stand]: any = await Promise.all([getJSON(listeKey(shop)), getJSON(standKey(shop))]);
        return json({ liste: liste || { status: "leer", items: [] }, stand: stand || {} });
      }
      // Kurzfassung der Vorschläge für mehrere Angebote: GET /alt/:shop/vorschlaege?ids=1,2,3
      if (m === "GET" && seg[2] === "vorschlaege") {
        const ids = (url.searchParams.get("ids") || "").split(",").filter((x) => /^\d+$/.test(x)).slice(0, 80);
        const out: any = {};
        await Promise.all(ids.map(async (id) => {
          const v: any = await getJSON(itemKey(shop, id));
          if (!v?.status) return;
          out[id] = {
            status: v.status, fehler: v.fehler || "", abgehakt: !!v.abgehakt, uebernommen: v.uebernommen || 0,
            titel: v.neu?.titel || "", preis: v.neu?.preis ?? null, preisAlt: v.original?.preis ?? null,
            lager: v.lager || "", aenderungen: v.ki?.aenderungen || "", rueckfrage: v.ki?.rueckfrage || "",
            shopKat: v.neu?.shopKategorieId || "", shopKatAlt: v.original?.shopKategorieId || "",
            preisCheck: v.ki?.preisCheck || null,
          };
        }));
        return json(out);
      }
      if (seg[2] === "item" && /^\d+$/.test(seg[3] || "")) {
        const itemId = seg[3], key = itemKey(shop, itemId);
        const v: any = (await getJSON(key)) || {};
        if (m === "GET" && seg.length === 4) return json(v);
        // eigene Änderungen speichern
        if (m === "PUT" && seg.length === 4) {
          const b = await req.json();
          v.neu = { ...(v.neu || {}) };
          for (const k of ["titel", "zustandText", "beschreibung"]) if (k in b) v.neu[k] = String(b[k] ?? "");
          if ("preis" in b) v.neu.preis = Number(String(b.preis).replace(",", ".")) || 0;
          if (Array.isArray(b.bilder)) v.neu.bilder = b.bilder.map(String).filter((x: string) => /^https:\/\//.test(x)).slice(0, 24);
          if ("abgehakt" in b) v.abgehakt = !!b.abgehakt;
          if (b.herstellerWeg && v.ki) v.ki.hersteller = null;
          // nach einer Änderung ist eine alte eBay-Fehlermeldung nicht mehr aktuell
          if (["titel", "preis", "zustandText", "beschreibung", "bilder"].some((k) => k in b)) v.fehler = "";
          // Kreuzchen: einmal von Hand gesetzt, überschreibt die KI sie nicht mehr
          if ("batterie" in b) { v.neu.batterie = !!b.batterie; v.neu.batterieGesetzt = true; }
          if ("u3" in b) { v.neu.u3 = !!b.u3; v.neu.u3Gesetzt = true; }
          if ("shopKategorieId" in b) { v.neu.shopKategorieId = String(b.shopKategorieId || ""); v.neu.shopKatGesetzt = true; }
          await setJSON(key, v);
          return json(v);
        }
        // neues / zugeschnittenes Foto zu eBay hochladen → Adresse zurück
        if (m === "PUT" && seg[4] === "bild") {
          const buf = await req.arrayBuffer();
          if (buf.byteLength > 6_000_000) return json({ fehler: "Foto zu groß" }, 413);
          const u = await bildHochladen(shop, buf, `${itemId}-${Date.now()}.jpg`);
          return json({ url: u });
        }
        // bei eBay übernehmen – Angebot wird geändert, NICHT beendet
        if (m === "POST" && seg[4] === "uebernehmen") {
          if (!v.neu || !v.original) return json({ fehler: "Erst den Vorschlag laden." }, 400);
          const o = v.original, n = v.neu;
          const s = await getSettings();
          const titel = titelMitLager(n.titel, v.lager || "");
          const flags = { batterie: !!n.batterie, u3: !!n.u3 };
          const beschrNeu = mitPflichthinweisen(n.beschreibung, flags, s);
          const bilderNeu = (n.bilder || []).join("|") !== (o.bilder || []).join("|");
          try {
            const aendern = () => angebotAendern(shop, itemId, {
              titel: titel !== o.titel ? titel : undefined,
              beschreibung: beschrNeu !== o.beschreibung ? beschrNeu : undefined,
              preis: Number(n.preis) !== Number(o.preis) ? Number(n.preis) : undefined,
              zustandText: (n.zustandText || "") !== (o.zustandText || "") ? n.zustandText : undefined,
              zustandId: o.zustandId,
              bilder: bilderNeu ? n.bilder : undefined,
              sicherheitXml: sicherheitFuer(flags, s, v.ki?.hersteller) || undefined,
              shopKategorieId: n.shopKategorieId && n.shopKategorieId !== o.shopKategorieId ? n.shopKategorieId : undefined,
            });
            // Herstellerangaben machen Ärger → mit weniger bzw. ohne sie noch einmal
            let warnungen: any[];
            for (;;) {
              try {
                warnungen = await aendern();
                break;
              } catch (e: any) {
                const weniger = herstellerNachFehler(v.ki?.hersteller, String(e.message));
                if (weniger === undefined) throw e;
                v.ki.hersteller = weniger;
              }
            }
            const stand: any = (await getJSON(standKey(shop))) || {};
            stand[itemId] = { status: "bearbeitet", zeit: Date.now(), preisAlt: o.preis, preisNeu: Number(n.preis) };
            await setJSON(standKey(shop), stand);
            // Original auf den neuen Stand bringen, damit ein zweites Übernehmen nur echte Änderungen schickt
            v.original = { ...o, shopKategorieId: n.shopKategorieId || o.shopKategorieId, titel, beschreibung: beschrNeu, preis: Number(n.preis), zustandText: n.zustandText, bilder: n.bilder };
            n.beschreibung = beschrNeu;
            v.uebernommen = Date.now();
            v.abgehakt = false;
            v.fehler = "";
            v.warnungen = warnungen;
            await setJSON(key, v);
            return json({ ok: true, warnungen });
          } catch (e: any) {
            v.fehler = `eBay sagt: ${e.message}`;
            v.abgehakt = false;
            await setJSON(key, v);
            return json({ fehler: e.message, details: e.details?.fehler || null }, 422);
          }
        }
        // Angebot bei eBay beenden
        if (m === "POST" && seg[4] === "beenden") {
          try {
            await angebotBeenden(shop, itemId);
          } catch (e: any) {
            return json({ fehler: e.message }, 422);
          }
          const stand: any = (await getJSON(standKey(shop))) || {};
          stand[itemId] = { status: "beendet", zeit: Date.now() };
          await setJSON(standKey(shop), stand);
          // für die Entsorgen-Liste merken (zum Ausdrucken, mit Lagerplatz)
          const liste: any = await getJSON(listeKey(shop));
          const it = liste?.items?.find((x: any) => x.itemId === itemId) || {};
          const ent: any[] = (await getJSON("entsorgen")) || [];
          if (!ent.some((x) => x.itemId === itemId)) {
            ent.push({ shop, itemId, titel: it.titel || "", lager: lagerAus(it.titel || "", it.sku || ""), preis: it.preis || 0, bild: it.bild || "", zeit: Date.now() });
            await setJSON("entsorgen", ent);
          }
          return json({ ok: true });
        }
        // überspringen / wieder aufnehmen
        if (m === "POST" && seg[4] === "status") {
          const { status } = await req.json();
          const stand: any = (await getJSON(standKey(shop))) || {};
          if (status === "uebersprungen") stand[itemId] = { status, zeit: Date.now() };
          else delete stand[itemId];
          await setJSON(standKey(shop), stand);
          return json({ ok: true });
        }
        // Preisvorschlag an alle Beobachter
        if (m === "POST" && seg[4] === "angebot") {
          const { prozent, nachricht } = await req.json();
          const p = Number(prozent);
          if (!(p >= 5 && p <= 80)) return json({ fehler: "Rabatt bitte zwischen 5 und 80 %." }, 400);
          try {
            await angebotAnBeobachter(shop, itemId, p, String(nachricht || ""));
            const stand: any = (await getJSON(standKey(shop))) || {};
            stand[itemId] = { ...(stand[itemId] || { status: "bearbeitet" }), angebot: { prozent: p, zeit: Date.now() } };
            await setJSON(standKey(shop), stand);
            return json({ ok: true });
          } catch (e: any) {
            return json({ fehler: e.message }, 422);
          }
        }
      }
    }

    return json({ fehler: "Nicht gefunden" }, 404);
  } catch (e: any) {
    console.error(e);
    return json({ fehler: e.message || "Unbekannter Fehler" }, 500);
  }
};

export const config: Config = {
  path: "/api/*",
  excludedPath: ["/api/analyse", "/api/alt-ki"],
};
