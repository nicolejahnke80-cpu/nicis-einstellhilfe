import type { Config } from "@netlify/functions";
import { istPruefzeit } from "../shared/nachrichten.mts";
import { internesGeheimnis } from "../shared/store.mts";

// Läuft jede volle Stunde; um 13 und 19 Uhr (Berliner Zeit) wird der Nachrichten-Check gestartet.
// Die eigentliche Arbeit macht die Hintergrund-Funktion (darf länger als 30 Sekunden laufen).
export default async (req: Request) => {
  if (!istPruefzeit()) return;
  const { next_run } = (await req.json().catch(() => ({}))) as any;
  const origin = process.env.URL || "https://nicis-einstellhilfe.netlify.app";
  await fetch(`${origin}/api/nachrichten-check`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-intern": await internesGeheimnis() },
    body: JSON.stringify({ anlass: "zeitplan", next_run }),
  });
};

export const config: Config = { schedule: "0 * * * *" };
