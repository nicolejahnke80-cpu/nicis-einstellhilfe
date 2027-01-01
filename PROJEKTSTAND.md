# Nicis Einstellhilfe – Projektstand (18.11.2026)

Mac-Web-App: Fotos rein → KI (Claude über Netlify AI Gateway oder eigener ANTHROPIC_API_KEY) erstellt komplettes eBay-Angebot im Stil der Nutzerin → Einstellen per eBay Trading API (AddFixedPriceItem), Bilder per Media API.

## Netlify
- Projekt: nicis-einstellhilfe (Site-ID 9cff05b0-4124-4d4c-80bd-14539ecab6ef), Team nicole-jahnke (Free-Plan)
- URL: https://nicis-einstellhilfe.netlify.app
- Noch NICHT deployed (Netlify war im Sandbox-Netz gesperrt). Deploy: Netlify-MCP deploy-site → Befehl im entpackten Ordner ausführen (Remote-Build, package.json vorhanden).

## Aufbau
- public/index.html – komplette Oberfläche (Login, Neue Artikel, Entwürfe, Eingestellt, Einstellungen)
- netlify/functions/api.mts – Router /api/* (Auth, State, Settings, eBay-OAuth, Sync, Entwürfe, Fotos, Einstellen, Kategorien)
- netlify/functions/analyse.mts – Hintergrundfunktion /api/analyse (KI-Analyse, ggf. Auto-Einstellen)
- netlify/shared/{store,ebay,ki,einstellen}.mts
- Daten in Netlify Blobs (Store "einstellhilfe")

## Noch offen
1. Deploy
2. Env-Variablen in Netlify: EBAY_CLIENT_ID, EBAY_CLIENT_SECRET, EBAY_RUNAME (Production-Keyset); optional ANTHROPIC_API_KEY (empfohlen, sonst Netlify-Credits), optional KI_MODELL, EBAY_COMPAT_LEVEL (Standard 1451)
3. eBay-Entwicklerportal: RuName „Auth accepted URL“ = https://nicis-einstellhilfe.netlify.app/api/ebay/callback, Privacy-URL = https://nicis-einstellhilfe.netlify.app/datenschutz.html
4. In der App: Passwort festlegen, beide Shops verbinden (jeweils eigenes eBay-Konto), Shop-Daten laden, Profile/Kampagne/PLZ wählen
5. Erster echter Test mit „Nur prüfen“ (eBay- und KI-Teil sind ungetestet, nur UI mit Mock getestet)

## Änderung 24.11.2026
- Titelregeln im KI-Prompt (netlify/shared/ki.mts, analysiere) verschärft: Marke → Serie/Modell → Modell-/Setnummer → Artikelart → Größe/Farbe/Plattform → Zustand; eigene Muster für Videospiele, Sammelkarten, LEGO, Tupperware/Haushalt, Telefone/Technik/Ersatzteile; Mängel konkret statt „LESEN!!!“; keine Füllwörter. Diese Regeln haben Vorrang vor dem Stil der alten Titel.

## Änderung 26.11.2026
- **Fotos zuschneiden** (✂): bei neuen Artikeln (vor dem Hochladen), in den Entwurfs-Details (Foto anklicken; lädt voll+ki neu, eBay-Bild wird beim Einstellen neu hochgeladen) und bei alten Angeboten. Seitenverhältnis frei / Quadrat / 4:3.
- **Neuer Tab „Alte Angebote“**: laufende Angebote bearbeiten OHNE Beenden (ReviseFixedPriceItem) – Beobachter und Verlauf bleiben.
  - Liste lädt im Hintergrund (`/api/alt-ki`, job=liste): alle aktiven Angebote + Traffic 30 Tage (Analytics-API). Sortierung: wenigste Aufrufe zuerst (Standard), viel gesehen/kaum geklickt, am längsten online, teuerste. Grinch-Titel gelten als schon erledigt.
  - Beim Öffnen erstellt die KI einen Vorschlag (Titel nach Titelregeln, Beschreibung in der Shop-Vorlage, Preis mit Vergleichsangeboten); das nächste Angebot wird schon vorbereitet.
  - Fotos: zuschneiden, als Titelbild setzen, entfernen, neues Titelbild hochladen (über Media-API).
  - Preisvorschlag an Beobachter (Negotiation-API, 2 Tage gültig).
  - Lagerplatz (#…) aus altem Titel/SKU bleibt am Titelende.
  - Daten: `alt/{shop}/liste`, `alt/{shop}/stand`, `alt/{shop}/item/{id}`.
- **eBay-Berechtigung**: neuer Scope `sell.analytics.readonly`. Token speichert jetzt seine Scopes; alte Tokens werden weiter mit den alten Scopes erneuert. Für Traffic-Zahlen beide Shops einmal „Neu verbinden“.
- **Mehrere alte Angebote auf einmal** (26.11.2026): „✨ Nächste 10 vorbereiten“ startet die KI für die nächsten 10 offenen Angebote (gestaffelt). In der Liste erscheinen neuer Titel und Preis direkt zum Ändern, „✓ Passt“ hakt ab, „Abgehakte übernehmen“ ändert alle nacheinander bei eBay. Endpunkt `GET /api/alt/:shop/vorschlaege?ids=…` (Kurzfassung), Feld `abgehakt` im Vorschlag.
- **Angebot beenden** (26.11.2026): Knopf „Beenden“ in jeder Zeile und „Angebot beenden“ in den Details (EndFixedPriceItem, Grund NotAvailable), mit Sicherheitsabfrage. Stand `beendet`.
- **Entsorgen-Liste** (26.11.2026): beim Beenden wird der Artikel (Titel, Lagerplatz, Shop) in `entsorgen` gemerkt (beide Shops zusammen). Knopf „🗑 Entsorgen-Liste“ unter Alte Angebote: Tabelle nach Lagerplatz, „Drucken“ (eigene Druckseite mit Abhak-Kästchen), „Liste löschen“ (nur App-Liste, eBay bleibt unverändert). Endpunkte `GET/DELETE /api/entsorgen`.
- **Lagerleichen** (26.11.2026): Umschalter „🪦 Lagerleichen“ unter Alte Angebote. Regeln einstellbar (Standard: mind. 180 Tage online, höchstens 2 Aufrufe in 30 Tagen, keine Beobachter; im Browser gespeichert). Auswählen / alle auswählen, „Ausgewählte beenden“ → kommen auf die Entsorgen-Liste.
- **Fix „Neu vorschlagen“** (26.11.2026): App zeigte sofort den alten Vorschlag, weil die Hintergrund-KI noch nicht gestartet war, und lud den neuen nicht nach. Jetzt wartet die App, bis `zeit` des Vorschlags sich ändert (max. 3 Min.). Infos von Nicole sind im Prompt verbindlich (Mängel in Titel, Zustand, Beschreibung) und werden ohne Doppelungen gesammelt und im Editor angezeigt.
- **Pflicht-Hinweise** (26.11.2026): Kreuzchen „🔋 Enthält Batterien“ und „🚫 Nicht für Kinder unter 3 Jahren“ in Entwürfen und alten Angeboten (Nicideen: standardmäßig beide an, Wonderland: KI schlägt vor). Beim Einstellen/Übernehmen: Text unten in die Beschreibung (innerhalb des Designs, nicht doppelt) und eBay-Produktsicherheit (`Item.Regulatory.ProductSafety` Statements/Pictograms). Texte und eBay-Hinweis-IDs unter Einstellungen → „Pflicht-Hinweise“ (Liste über Metadata-API `get_product_safety_labels`, Vorauswahl per Textsuche). Die KI schreibt diese Hinweise nicht mehr selbst in die Beschreibung.
- **Fix Fotogröße** (26.11.2026): eBay lehnt Fotos unter 500 px (längste Seite) ab – zugeschnittene Fotos werden jetzt auf mind. 1000 px gebracht (`skaliere(img, max, q, min)`), eBay-Fotos werden zum Zuschneiden in der größten Variante (s-l1600 / $_57) geholt. Fehler beim Übernehmen stehen jetzt direkt über dem Knopf, bei Bildfehlern mit „Fotos zurücksetzen“.
- **Fix Merkmale mit nur einem Wert** (26.11.2026): eBay-Fehler „Farbe darf nur einen Wert enthalten“. Beim Einstellen/Prüfen werden mehrere Werte bei Merkmalen ohne MULTI-Kardinalität zusammengefasst (`merkmalWerte`): Farbe → „Mehrfarbig“ falls angeboten, sonst „A / B“, bei reinen Auswahllisten der erste Wert.
- **Shop-Kategorien** (26.11.2026): KI wählt nur noch Unterkategorien ohne weitere Unterkategorien (eBay nimmt Artikel nur dort auf). Fehlt die Shop-Kategorie, steht sie bei „Fehlt noch“ (fehlendeAngaben mit Shop-Daten). Alte Angebote: Shop-Kategorie wird geladen (Storefront.StoreCategoryID), die KI schlägt die passende vor, Auswahl im Editor + Anzeige in der Kurzansicht, Übernehmen setzt Storefront.

## 29.11.2026 – Fotos umsortieren
- Neue Artikel (Entwürfe): auf jedem Foto ◀ ▶ (verschieben) und ★ (als Titelbild). Neue Route POST /api/drafts/:id/reihenfolge sortiert die gespeicherten Fotos (voll + ki) und schon hochgeladene eBay-Bilder mit um.
- Alte Angebote: zusätzlich zu ★ jetzt auch ◀ ▶.

## 29.11.2026 – Fotos, die sich nicht lesen lassen
- Beim Analysieren werden erst alle Fotos gelesen; nicht lesbare werden übersprungen (Hinweis mit Dateinamen), statt den ganzen Artikel halb hochgeladen hängen zu lassen. Fotoanzahl wird per PUT {bilder} verkleinert (nur verkleinern erlaubt).
- HEIC-Fotos (iPhone) werden bei Bedarf mit heic2any (cdnjs) in JPG umgewandelt, auch für die Vorschau.
- Bei Fehler wird der halbe Entwurf gelöscht; der Artikel bleibt unter „Neue Artikel“ für einen neuen Versuch.
- Entwurf-Details: „＋ Fotos hinzufügen“ – neue Fotos werden hochgeladen (PUT bild/:n/voll?dazu=1 erhöht die Anzahl) und direkt hinter das Titelbild sortiert.
- 30.11.2026: „Neue Artikel“ zeigt den zuletzt angelegten Artikel oben (Reihenfolge beim Analysieren unverändert); „zusammenführen“ geht jetzt nach unten (↓).
- 30.11.2026: „Neue Artikel“ werden im Browser (IndexedDB) gemerkt und überleben ein Neuladen.

## 30.11.2026 – Preisfindung nur mit eBay-Daten (netlify/shared/preise.mts)
- Eigene Verkäufe beider Shops: GetMyeBaySelling SoldList (60 Tage), gesammelt in Blob `verkauft/{shop}` (alle 12 Std. ergänzt → Historie wächst).
- Vergleichsangebote gefiltert (defekt/Konvolut/Bundle … raus, Ähnlichkeit ≥ 60 %, Ausreißer Faktor 3) → Median + Spanne. Eigenes Angebot wird bei alten Angeboten ausgeschlossen.
- KI-Prompt (neu + alt): PREISREGEL – eigene Verkäufe zuerst, sonst knapp unter Median.
- Ampel `preisCheck` (grün/gelb/rot) mit Begründung, Beispielen und Link zur eBay-Produktrecherche (verkaufte Preise, 365 Tage). Anzeige in Entwürfen (Karte + Details) und alten Angeboten (Zeile + Editor).
- GET /api/preischeck?q=…&preis=… zum Testen.
- Offen: Antrag eBay Marketplace Insights API (verkaufte Preise aller Händler) – Text an Nici gegeben.

## 30.11.2026 – Reiter „Bereit“
- Entwürfe = KI-Arbeitsbereich. „✓ Passt“ verschiebt den Artikel nach „Bereit“ (abgehakt && status fertig).
- „Bereit“: ankreuzen (nur im Browser, Set AUSWAHL), „Alle auswählen“, „Ausgewählte einstellen“, „↩ Zurück“ setzt abgehakt=false. eBay-Fehler bleiben am Artikel sichtbar.

## 30.11.2026 – KI startet automatisch
- „Neue Artikel“: Artikel, in die keine Fotos mehr kommen (nicht der aktive), werden nach 15 s ohne Änderung automatisch hochgeladen und analysiert (artikelStarten). Abschaltbar per Kästchen (localStorage autoKi). Tippen/Klicken in der Karte setzt den Zähler zurück; nach Fehler kein Auto-Neuversuch.
- renderNeu behält den Fokus (z. B. beim Lagerplatz-Tippen).

## 30.11.2026 – Sprechen statt tippen
- 🎤-Knopf an allen Feldern „Infos/Hinweis für die KI“ (Neue Artikel, Entwürfe-Zeile, Entwurf-Details, alte Angebote). Web Speech API (de-DE, fortlaufend, Zwischenergebnisse), hängt an vorhandenen Text an; findet das Feld wieder, wenn die Liste neu gezeichnet wird.
- 30.11.2026: DISCREGEL – bei Discs nie „getestet/läuft/funktioniert/einwandfrei“ schreiben und nicht nach der Funktion fragen (Analyse, Anpassen, alte Angebote).
- 30.11.2026: „Info für die KI“ + Anpassen kann jetzt auch den Preis ändern (ANPASSEN_TOOL.preis, z. B. „Preis 15 Euro“, „5 Euro runter“).
- 30.11.2026: „Bereit“: „Bearbeiten ▾“ öffnet den vollen Editor (wie in Entwürfen) direkt in der Karte; Liste wird nicht neu gezeichnet, solange er offen ist.
- 30.11.2026: Foto-Fenster (✂) kann jetzt auch drehen (↺/↻ 90°); Rahmen startet über das ganze Bild, damit reines Drehen nichts abschneidet. Gilt überall (neue Artikel, Entwürfe/Bereit, alte Angebote).

## 05.12.2026 – Fehler: Tigerbox 4× eingestellt
- Ursache: Im Reiter „Bereit“ bleibt das Editor-Element stehen; jedes Öffnen hängte einen weiteren Klick-Handler an → ein Klick auf „Einstellen“ schickte 4 Anfragen gleichzeitig.
- Fix 1 (Browser): oeffne() ersetzt das Editor-Element durch ein frisches (keine doppelten Handler). Alt-Editor: change-Handler per onchange.
- Fix 2 (eBay): Jeder Entwurf schickt eine feste <UUID> (md5 der Entwurfs-ID) mit – eBay lehnt ein zweites Angebot ab (Fehler 488), das wird als „schon eingestellt“ übernommen.
- Fix 3 (Server): Sperre `sperre/einstellen/{id}` (onlyIfNew, 90 s) gegen gleichzeitige Anfragen.

## 05.12.2026 – Sammelkarten: Kartenzustand (eBay-Pflicht)
- Bei Zustand „Nicht bewertet“ (4000) in Kategorien mit „Bewertet“ (2750), z. B. 183454 Einzelkarten, wird <ConditionDescriptors> 40001 mitgeschickt: 400010 NM oder besser, 400011 Excellent, 400012 Very Good, 400013 Poor.
- Wert: Feld kartenzustand (Auswahl im Editor), sonst aus Titel/Zustandstext erkannt (NM/Near Mint → 400010 usw.), Standard 400010.

## 06.12.2026 – Genauer erkennen (eBay-Bildersuche + Websuche)
- Vor dem Schreiben des Angebots: erkennen() – eBay Browse search_by_image mit Foto 1+2 (ähnliche Angebote) + Claude mit web_search (max 3 Suchen) bestimmt Modell/Kompatibilität/Namen (z. B. Thermomix TM5/TM6, Monster-High-Haustiere). Ergebnis geht in den Prompt und wird als d.erkennung gespeichert (Anzeige „🔎 So hat die KI den Artikel erkannt“ im Editor). Fällt die Websuche aus, nur mit eBay-Bildersuche.
- 06.12.2026: Erkennung auch bei alten Angeboten (eBay-Fotos → base64 → erkennen()); erkannter „Suchbegriff:“ wird für Vergleichspreise genutzt.
- 07.12.2026: Job „angebote“ (alt-ki): Preisvorschlag an alle Beobachter, bei denen eBay es erlaubt (find_eligible_items), Stand unter GET /api/angebote/:shop. DELETE /entsorgen?itemId= entfernt einen Eintrag.
- 07.12.2026: Listen laden automatisch neu, wenn das Fenster wieder nach vorne kommt (visibilitychange/focus, max. 1×/Min.).
- 08.12.2026: ZUSTANDREGEL – Zustand wie eine Händlerin schreiben, die den Artikel geprüft hat; verboten: „auf den Fotos erkennbar“, „Gebrauchsspuren möglich“, „scheint“ usw. (Analyse, Anpassen, alte Angebote).
- 08.12.2026: FUNKTIONSREGEL – Abmachung mit Nici: Was sie nicht als defekt meldet, funktioniert („funktioniert einwandfrei“); keine Funktions-Rückfragen, kein „ungetestet“. Defekte nennt sie selbst. Discs weiter ohne Funktionsaussage.

## 10.12.2026 – Herstellerangaben (GPSR), kein CE-Piktogramm
- erkennen() liefert zusätzlich „Hersteller-EU: Name | Straße | PLZ | Ort | Land | E-Mail | Web“ nur bei per Websuche gefundener offizieller Anschrift, sonst „unbekannt“ (nie raten). herstellerAus() → d.hersteller / v.ki.hersteller, nur wenn vollständig (herstellerGueltig).
- produktsicherheitXml schickt <Regulatory><Manufacturer> mit; Anzeige „🏭 Hersteller (geht an eBay)“ mit „entfernen“ (PUT herstellerWeg).
- CE-Piktogramm EBPSP201 wird bewusst NICHT gesetzt (Händlerbund: Abmahnrisiko, Werbung mit Selbstverständlichkeit).

## 12.12.2026 – Gewicht
- Neues Feld „Gewicht in Gramm“ (mit Verpackung) bei Neue Artikel, in der Entwurfsliste (neben Stückzahl) und in den Entwurf-Details. Gespeichert als `gewicht` (0–31500), beim Einstellen als `ShippingPackageDetails` (WeightMajor kg / WeightMinor gm) an eBay. Das Rechnungs-/Versandprogramm in „Buchhaltung Neu“ soll dieses Gewicht später für den Paketvorschlag lesen.
- 12.12.2026: Auswahl „Größe beim Versand“ (passt in Brief / passt ins Kleinpaket / nur Paket) neben dem Gewicht, Feld `groesse` (brief|klein|paket). Wird als Paketmaße an eBay geschickt (Brief 23×16×2, Kleinpaket 35×25×8, Paket 40×30×15 cm, `paketAngaben()` in einstellen.mts); das Versandprogramm erkennt daran die Größe.

## 13.12.2026 – Titellänge wie eBay zählt
- eBay zählt wie JS .length (Emoji = 2). titelMitLager (Server + Browser) misst jetzt so, kürzt ganze Wörter und lässt kein „mit/und/+“ am Ende stehen. Zähler im Editor inkl. Lagerplatz. KI-Prompts: Titel max. 74 Zeichen (Platz für „ #Lager“).
- 13.12.2026: KI-Schlüssel wird gesäubert (Anführungszeichen „“/Leerzeichen beim Einfügen) – Fehler „Cannot convert argument to a ByteString … 8220“.

## 14.12.2026 – Käufer-Nachrichten (läuft online, ohne Mac und ohne Claude-Chat)
- Neuer Reiter **„Nachrichten“**: neue Käufer-Nachrichten beider Shops über die eBay **Message API** (`commerce/message/v1`), Claude schlägt die Antwort in Nicis Stil vor (`netlify/shared/nachrichten.mts`, Prompt `STIL`), Nici sendet per Knopf. Lücken in [eckigen Klammern] blockieren das Senden. „Neu vorschlagen“ mit Wunsch, „Erledigt“, „Keine Antwort nötig“ bei reinen Danke-Nachrichten.
- Zeitplan: `nachrichten-zeitplan.mts` stündlich, startet um 13 und 19 Uhr Berliner Zeit die Hintergrundfunktion `/api/nachrichten-check` (auch Knopf „Jetzt prüfen“). Merkt sich gesehene Nachrichten (`nachrstand/{shop}`), meldet nur neue; erster Lauf nur die letzten 2 Tage.
- Mitteilungen: Web Push (`netlify/shared/push.mts`, `public/sw.js`), VAPID-Schlüssel werden automatisch in den Blobs erzeugt. Am iPhone geht das nur, wenn die Einstellhilfe als App auf dem Home-Bildschirm liegt.
- eBay-Berechtigung `commerce.message` wird extra angefragt („Nachrichten freischalten“ im Reiter), damit „Neu verbinden“ nicht kaputtgeht, falls eBay sie dem Keyset nicht erlaubt. Einmal je Shop freischalten.
- Modell: `KI_MODELL_NACHRICHTEN` (Standard claude-sonnet-5-5), läuft über den eigenen ANTHROPIC_API_KEY.

## 29.12.2026 – eBay-Fehler 240: echten Grund anzeigen
- „Der Artikel kann weder eingestellt noch bearbeitet werden … unzulässige Begriffe“ ist nur ein Sammeltext. Der genaue Grund steht in `Errors.ErrorParameters` bzw. `Message` und wird jetzt angezeigt (`grund240()` in ebay.mts).
- Kameras: eBay lehnt „Akku“ & anderes Standard-Zubehör im Titel ab („Es hat den Anschein, dass Sie Zubehör … anbieten“). „ohne Akku“ ist erlaubt. Neue KAMERAREGEL in ki.mts (Analyse, Anpassen, alte Angebote).

## 01.01.2027 – eBay-Fehler „Die Kontakt-URL ist falsch formatiert“
- Ursache: Website des Herstellers (GPSR, `ContactURL`) kam mit Anhängseln aus der Websuche. `webSauber()`/`mailSauber()` in ebay.mts putzen Adresse und E-Mail direkt vor dem Senden (wirkt auch bei schon gespeicherten Entwürfen).
- Lehnt eBay trotzdem ab: `herstellerNachFehler()` versucht es ohne Website, dann ohne Hersteller – beim Einstellen und beim Übernehmen alter Angebote.

## 01.01.2027 – Pflichtmerkmale selbst füllen, Wertmerkmale beim Preis
- `pflichtErgaenzen()` (ki.mts): leere Pflichtmerkmale (z. B. „Modell“ bei Fernbedienungen) werden aus Titel, Beschreibung, Hinweis und Erkennung gefüllt – nach Analyse und Anpassen, beim Einstellen und im Hintergrund für vorhandene Entwürfe (POST /drafts/:id/ergaenzen, je Textstand einmal, `ergaenztFuer`). Nur wenn es nirgends steht, erscheint noch „Fehlt“.
- Wertmerkmale (preise.mts): Ausführungen mit anderem Wert (PS3 abwärtskompatibel, CECHA …) werden mit allen Schreibweisen gesucht (notfalls weltweit); normale Modelle zählen nicht als Vergleich. PS3 ist fest hinterlegt (`BEKANNTE_WERTMERKMALE`), andere liefert die KI. Kaum Vergleichbares → Ampel rot, kein automatisches Einstellen.
- „Anpassen“ sucht den Preis jetzt neu, wenn Nicis Info Modell/Ausführung/Wert betrifft (vorher blieb der alte Preis). Von Hand gesetzte Preise (`preisVonHand`) bleiben.
