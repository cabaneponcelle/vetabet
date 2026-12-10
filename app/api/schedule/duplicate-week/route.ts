import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAdminApi, badRequest } from "@/lib/api";
import { congeActivityId, appliquerCongesSurPeriode } from "@/lib/leaves";

const schema = z.object({
  sourceMonday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  count: z.number().int().min(1).max(12), // nombre de semaines suivantes à remplir
  replace: z.boolean().optional(), // remplacer les créneaux existants des semaines cibles
});

const DAY = 86_400_000;
function toMs(d: string): number {
  const [y, m, j] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, j);
}
function dateStr(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

// POST /api/schedule/duplicate-week — duplique une semaine BROUILLON vers les N
// semaines suivantes (décalage de 7 jours × i). Sert au roulement manuel.
export async function POST(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard.error) return guard.error;

  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return badRequest("Données invalides", parsed.error.flatten());
  const { sourceMonday, count, replace } = parsed.data;

  const srcStart = toMs(sourceMonday);
  const srcEnd = srcStart + 6 * DAY;

  const congeId = await congeActivityId();
  const sourceItems = await prisma.scheduleItem.findMany({
    where: {
      status: "DRAFT",
      date: { gte: new Date(srcStart), lte: new Date(srcEnd) },
      // Un congé vaut pour ses dates : le recopier d'une semaine sur l'autre
      // inventerait des absences.
      OR: [{ activityId: null }, { activityId: { not: congeId } }],
    },
  });
  if (sourceItems.length === 0) {
    return badRequest("Aucun créneau brouillon dans la semaine source.");
  }

  let created = 0;
  await prisma.$transaction(async (tx) => {
    for (let i = 1; i <= count; i++) {
      const offset = i * 7 * DAY;
      const tStart = srcStart + offset;
      const tEnd = srcEnd + offset;

      if (replace) {
        await tx.scheduleItem.deleteMany({
          where: {
            status: "DRAFT",
            date: { gte: new Date(tStart), lte: new Date(tEnd) },
            // On ne touche pas aux blocs « Congé » des congés approuvés.
            OR: [{ activityId: null }, { activityId: { not: congeId } }],
          },
        });
      }

      for (const it of sourceItems) {
        await tx.scheduleItem.create({
          data: {
            titre: it.titre,
            description: it.description,
            date: new Date(it.date.getTime() + offset),
            heureDebut: it.heureDebut,
            heureFin: it.heureFin,
            status: "DRAFT",
            workerId: it.workerId,
            roomId: it.roomId,
            activityId: it.activityId,
            createdBy: "duplicate",
          },
        });
        created++;
      }
    }
  });

  // Les semaines copiées peuvent recouvrir des congés accordés.
  const conges = await appliquerCongesSurPeriode(
    new Date(srcStart + 7 * DAY),
    new Date(srcEnd + count * 7 * DAY),
  );

  return NextResponse.json({ ok: true, created, weeks: count, conges });
}
