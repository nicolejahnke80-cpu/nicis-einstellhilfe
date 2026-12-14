import type { Config } from "@netlify/functions";
import { checkAuth, internesGeheimnis } from "../shared/store.mts";
import { pruefen } from "../shared/nachrichten.mts";

// Hintergrund-Funktion (darf bis zu 15 Minuten laufen):
// holt neue Käufer-Nachrichten beider Shops und lässt die Antworten vorschlagen.
export default async (req: Request) => {
  const intern = req.headers.get("x-intern");
  const ok = (intern && intern === (await internesGeheimnis())) || (await checkAuth(req)) === "ok";
  if (!ok) return;
  const { anlass } = (await req.json().catch(() => ({}))) as any;
  await pruefen(anlass === "zeitplan" ? "zeitplan" : "von Hand");
};

export const config: Config = { path: "/api/nachrichten-check", background: true };
