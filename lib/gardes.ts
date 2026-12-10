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

export interface Reprise {
  id: string;
  date: string; // "YYYY-MM-DD"
  heureDebut: string;
  heureFin: string;
  titre: string | null;
  activityNom: string | null;
  roomNom: string | null;
  repreneurNom: string | null; // qui tient le créneau désormais
  titulaireNom: string | null; // qui le tenait avant (null = créneau ouvert)
  repriseLe: string; // ISO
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

// Créneaux déjà repris : la trace laissée par /api/gardes/:id/take. Même
// périmètre que la bourse (brouillon, à partir d'une date), pour que l'export
// montre les deux moitiés de la même histoire.
export async function loadReprises(opts: Options = {}): Promise<Reprise[]> {
  const from = opts.from ?? new Date().toISOString().slice(0, 10);

  const items = await prisma.scheduleItem.findMany({
    where: {
      status: "DRAFT",
      repriseLe: { not: null },
      date: {
        gte: new Date(`${from}T00:00:00.000Z`),
        ...(opts.to ? { lte: new Date(`${opts.to}T00:00:00.000Z`) } : {}),
      },
    },
    include: { worker: { include: { user: true } }, room: true, activity: true },
    orderBy: [{ date: "asc" }, { heureDebut: "asc" }],
  });
  if (items.length === 0) return [];

  // Le titulaire d'origine n'est qu'un id : on va chercher les noms d'un coup.
  const ids = [...new Set(items.map((i) => i.repriseDe).filter(Boolean) as string[])];
  const anciens = ids.length
    ? await prisma.worker.findMany({ where: { id: { in: ids } }, include: { user: true } })
    : [];
  const nomParId = new Map(
    anciens.map((w) => [w.id, `${w.user.prenom} ${w.user.nom}`.trim()] as const),
  );

  return items.map((it) => ({
    id: it.id,
    date: dateStr(it.date),
    heureDebut: it.heureDebut,
    heureFin: it.heureFin,
    titre: it.titre,
    activityNom: it.activity?.nom ?? null,
    roomNom: it.room?.nom ?? null,
    repreneurNom: it.worker ? `${it.worker.user.prenom} ${it.worker.user.nom}`.trim() : null,
    titulaireNom: it.repriseDe ? (nomParId.get(it.repriseDe) ?? null) : null,
    repriseLe: it.repriseLe!.toISOString(),
  }));
}
