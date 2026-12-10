import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdminApi, badRequest } from "@/lib/api";
import { loadGardesReprenables, attribuerCreneaux } from "@/lib/gardes";

// GET /api/a-reprendre — tous les créneaux libérés (RH), pour arbitrer ce qui
// doit vraiment être repris. ?from=&to= pour la période, ?tout=1 pour inclure
// les dates passées.
export async function GET(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard.error) return guard.error;

  const sp = req.nextUrl.searchParams;
  const gardes = await loadGardesReprenables({
    from: sp.get("tout") === "1" ? "2000-01-01" : (sp.get("from") ?? undefined),
    to: sp.get("to") ?? undefined,
  });
  return NextResponse.json(gardes);
}

// POST /api/a-reprendre — action en masse sur des créneaux libérés (RH).
//   { ids: string[], action: "supprimer" | "rendre" }
//   { ids: string[], action: "attribuer", workerId }
//   supprimer : le créneau n'a pas lieu d'être pendant l'absence (consultation,
//               formation…) et disparaît du planning.
//   rendre    : le créneau retourne à son titulaire (sort de la bourse).
//   attribuer : la RH désigne qui reprend, sans attendre de volontaire.
export async function POST(req: NextRequest) {
  const guard = await requireAdminApi();
  if (guard.error) return guard.error;

  const body = (await req.json().catch(() => null)) as {
    ids?: unknown;
    action?: unknown;
    workerId?: unknown;
  } | null;
  const ids = Array.isArray(body?.ids) ? body!.ids.filter((i): i is string => typeof i === "string") : [];
  const action = body?.action;
  if (ids.length === 0) return badRequest("Aucun créneau sélectionné.");
  if (action !== "supprimer" && action !== "rendre" && action !== "attribuer") {
    return badRequest("Action inconnue.");
  }

  if (action === "attribuer") {
    const workerId = typeof body?.workerId === "string" ? body.workerId : "";
    if (!workerId) return badRequest("Choisissez la personne qui reprend le créneau.");
    const worker = await prisma.worker.findUnique({
      where: { id: workerId },
      include: { user: true },
    });
    if (!worker) return badRequest("Personne introuvable.");
    const res = await attribuerCreneaux(ids, workerId);
    return NextResponse.json({
      ok: true,
      traites: res.attribues,
      refus: res.refus,
      nom: `${worker.user.prenom} ${worker.user.nom}`.trim(),
    });
  }

  // On ne touche qu'à des créneaux réellement libérés.
  const cibles = await prisma.scheduleItem.findMany({
    where: { id: { in: ids }, aReprendre: true },
    select: { id: true },
  });
  const cibleIds = cibles.map((c) => c.id);
  if (cibleIds.length === 0) return NextResponse.json({ ok: true, traites: 0 });

  if (action === "supprimer") {
    // Le brouillon et sa copie publiée partent ensemble.
    await prisma.$transaction([
      prisma.scheduleItem.deleteMany({
        where: { sourceId: { in: cibleIds }, status: "PUBLISHED" },
      }),
      prisma.scheduleItem.deleteMany({ where: { id: { in: cibleIds } } }),
    ]);
  } else {
    await prisma.$transaction([
      prisma.scheduleItem.updateMany({
        where: { id: { in: cibleIds } },
        data: { aReprendre: false },
      }),
      prisma.scheduleItem.updateMany({
        where: { sourceId: { in: cibleIds }, status: "PUBLISHED" },
        data: { aReprendre: false },
      }),
    ]);
  }

  return NextResponse.json({ ok: true, traites: cibleIds.length });
}
