import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/api";
import { loadReprises } from "@/lib/gardes";

// GET /api/a-reprendre/reprises — l'historique : qui a repris quoi, et quand.
// Par défaut à partir d'aujourd'hui ; ?tout=1 remonte aussi les dates passées.
export async function GET(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard.error) return guard.error;

  const sp = req.nextUrl.searchParams;
  const reprises = await loadReprises({
    from: sp.get("tout") === "1" ? "2000-01-01" : (sp.get("from") ?? undefined),
    to: sp.get("to") ?? undefined,
  });
  return NextResponse.json(reprises);
}
