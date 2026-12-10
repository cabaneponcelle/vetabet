import { NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/api";
import { classeurAReprendre } from "@/lib/export-a-reprendre";

// GET /api/a-reprendre/export — classeur Excel à deux feuilles : ce qui reste
// à reprendre, et ce qui a déjà été repris. ?tout=1 inclut les dates passées.
export async function GET(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard.error) return guard.error;

  const tout = req.nextUrl.searchParams.get("tout") === "1";
  const buffer = await classeurAReprendre(tout);
  const jour = new Date().toISOString().slice(0, 10);

  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="deiereklinik-a-reprendre-${jour}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
