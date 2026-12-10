import { prisma } from "@/lib/db";
import { dateStr } from "@/lib/schedule";

// ─────────────────────────────────────────────────────────────────────────────
//  « Bourse aux gardes » : un créneau marqué « à reprendre » a quitté le
//  planning de son titulaire — parce qu'un congé approuvé a été posé sur la
//  journée, ou parce que la RH l'a libéré à la main. Il reste visible ici
//  jusqu'à ce qu'un collègue le reprenne (ou que la RH le retire).
// ─────────────────────────────────────────────────────────────────────────────

export interface GardeReprenable {
  id: string;
  date: string; // "YYYY-MM-DD"
  heureDebut: string;
  heureFin: string;
  titre: string | null;
  activityId: string | null;
  activityNom: string | null;
  activityCouleur: string | null;
  roomNom: string | null;
  workerId: string | null;
  workerNom: string | null; // titulaire libéré ; null = créneau ouvert (renfort, départ)
  enConge: boolean; // libéré par un congé (sinon : libéré à la main ou créé ouvert)
}

interface Options {
  from?: string; // "YYYY-MM-DD" — par défaut : aujourd'hui
  to?: string;
}

// Liste des créneaux (brouillon = source de vérité) à reprendre.
export async function loadGardesReprenables(opts: Options = {}): Promise<GardeReprenable[]> {
  const from = opts.from ?? new Date().toISOString().slice(0, 10);

  const items = await prisma.scheduleItem.findMany({
    where: {
      status: "DRAFT",
      aReprendre: true,
      date: {
        gte: new Date(`${from}T00:00:00.000Z`),
        ...(opts.to ? { lte: new Date(`${opts.to}T00:00:00.000Z`) } : {}),
      },
    },
    include: { worker: { include: { user: true } }, room: true, activity: true },
    orderBy: [{ date: "asc" }, { heureDebut: "asc" }],
  });
  if (items.length === 0) return [];

  const leaves = await prisma.leaveRequest.findMany({
    where: {
      status: "APPROUVE",
      workerId: { in: [...new Set(items.map((i) => i.workerId).filter(Boolean) as string[])] },
    },
    select: { workerId: true, dateDebut: true, dateFin: true },
  });

  const out: GardeReprenable[] = [];
  for (const it of items) {
    const d = dateStr(it.date);
    out.push({
      id: it.id,
      date: d,
      heureDebut: it.heureDebut,
      heureFin: it.heureFin,
      titre: it.titre,
      activityId: it.activityId,
      activityNom: it.activity?.nom ?? null,
      activityCouleur: it.activity?.couleur ?? null,
      roomNom: it.room?.nom ?? null,
      workerId: it.workerId,
      workerNom: it.worker ? `${it.worker.user.prenom} ${it.worker.user.nom}`.trim() : null,
      enConge: !!it.workerId && leaves.some(
        (l) => l.workerId === it.workerId && dateStr(l.dateDebut) <= d && dateStr(l.dateFin) >= d,
      ),
    });
  }
  return out;
}
