import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdminApi, badRequest } from "@/lib/api";
import { congeActivityId } from "@/lib/leaves";

const dateRe = /^\d{4}-\d{2}-\d{2}$/;

// POST /api/schedule/jour-ferie — vide une journée du brouillon (RH).
//   { date: "AAAA-MM-JJ" }
// Tous les créneaux de la journée sont supprimés d'un coup, sauf les blocs
// « Congé » : ils appartiennent aux demandes de congé approuvées et doivent
// rester en place.
export async function POST(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard.error) return guard.error;

  const body = (await req.json().catch(() => null)) as { date?: unknown } | null;
  const date = typeof body?.date === "string" ? body.date : "";
  if (!dateRe.test(date)) return badRequest("Date attendue au format AAAA-MM-JJ.");

  const jour = new Date(`${date}T00:00:00.000Z`);
  const activityId = await congeActivityId();

  const aSupprimer = await prisma.scheduleItem.findMany({
    where: { status: "DRAFT", date: jour, activityId: { not: activityId } },
    select: { id: true },
  });
  const ids = aSupprimer.map((i) => i.id);
  const conges = await prisma.scheduleItem.count({
    where: { status: "DRAFT", date: jour, activityId },
  });

  if (ids.length > 0) {
    await prisma.$transaction([
      prisma.scheduleItem.deleteMany({ where: { sourceId: { in: ids }, status: "PUBLISHED" } }),
      prisma.scheduleItem.deleteMany({ where: { id: { in: ids } } }),
    ]);
  }

  return NextResponse.json({ ok: true, supprimes: ids.length, congesConserves: conges });
}
