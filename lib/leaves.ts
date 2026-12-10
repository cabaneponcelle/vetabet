import { prisma } from "@/lib/db";

// Congés : un congé approuvé pose des créneaux « Congé » sur toute la période
// ET libère les créneaux déjà planifiés de la personne sur ces journées — ils
// passent « à reprendre » (bourse aux gardes) et disparaissent de son planning.

const JOUR_MS = 86_400_000;

export async function congeActivityId(): Promise<string> {
  const existante = await prisma.activity.findFirst({ where: { nom: "Congé" } });
  if (existante) return existante.id;
  const creee = await prisma.activity.create({
    data: { nom: "Congé", categorie: "Congés", couleur: "#BFBFBF" },
  });
  return creee.id;
}

export interface EffetConge {
  joursConge: number; // créneaux « Congé » posés
  liberes: number; // créneaux passés « à reprendre »
  rendus: number; // créneaux rendus au titulaire (congé annulé/refusé)
}

/**
 * Met le planning en accord avec la décision prise sur un congé.
 *
 * Approuvé : pose un bloc « Congé » par journée et libère tous les autres
 * créneaux de la personne sur la période (brouillon + copies publiées).
 * Refusé / supprimé : retire les blocs « Congé » et rend à la personne les
 * créneaux qu'elle n'a pas déjà vus repris par un collègue — sauf si un autre
 * congé approuvé couvre encore la journée.
 */
export async function appliquerConge(
  leave: { workerId: string; dateDebut: Date; dateFin: Date; id?: string },
  approuve: boolean,
): Promise<EffetConge> {
  const activityId = await congeActivityId();
  const debut = new Date(leave.dateDebut);
  const fin = new Date(leave.dateFin);
  const periode = { gte: debut, lte: fin };

  await prisma.scheduleItem.deleteMany({
    where: { workerId: leave.workerId, activityId, date: periode },
  });

  if (approuve) {
    const jours = [];
    for (let ms = debut.getTime(); ms <= fin.getTime(); ms += JOUR_MS) {
      jours.push({
        titre: "Congé",
        date: new Date(ms),
        heureDebut: "07:00",
        heureFin: "23:00",
        status: "DRAFT" as const,
        workerId: leave.workerId,
        activityId,
        createdBy: "leave",
      });
    }
    const poses = await prisma.scheduleItem.createMany({ data: jours });
    const libres = await prisma.scheduleItem.updateMany({
      where: {
        workerId: leave.workerId,
        date: periode,
        aReprendre: false,
        OR: [{ activityId: null }, { activityId: { not: activityId } }],
      },
      data: { aReprendre: true },
    });
    return { joursConge: poses.count, liberes: libres.count, rendus: 0 };
  }

  // Congé refusé ou supprimé : on rend ses créneaux au titulaire, journée par
  // journée, en sautant celles qu'un autre congé approuvé couvre encore.
  const autres = await prisma.leaveRequest.findMany({
    where: {
      workerId: leave.workerId,
      status: "APPROUVE",
      ...(leave.id ? { id: { not: leave.id } } : {}),
      dateDebut: { lte: fin },
      dateFin: { gte: debut },
    },
    select: { dateDebut: true, dateFin: true },
  });

  let rendus = 0;
  for (let ms = debut.getTime(); ms <= fin.getTime(); ms += JOUR_MS) {
    const jour = new Date(ms);
    const encoreEnConge = autres.some(
      (a) => a.dateDebut.getTime() <= ms && a.dateFin.getTime() >= ms,
    );
    if (encoreEnConge) continue;
    const res = await prisma.scheduleItem.updateMany({
      where: { workerId: leave.workerId, date: jour, aReprendre: true },
      data: { aReprendre: false },
    });
    rendus += res.count;
  }
  return { joursConge: 0, liberes: 0, rendus };
}

/**
 * Remet les congés approuvés en place sur une période du brouillon, après une
 * écriture en masse (semaines types, duplication) qui a pu les écraser :
 * repose les blocs « Congé » manquants et libère les créneaux fraîchement
 * posés sur des journées de congé.
 *
 * Sans cela, dupliquer une semaine ou appliquer une semaine type effaçait les
 * congés déjà accordés : la personne redevenait planifiée, et l'absence
 * disparaissait du planning sans que personne ne soit prévenu.
 */
export async function appliquerCongesSurPeriode(
  debut: Date,
  fin: Date,
  workerId?: string,
): Promise<{ blocs: number; liberes: number }> {
  const activityId = await congeActivityId();
  const leaves = await prisma.leaveRequest.findMany({
    where: {
      status: "APPROUVE",
      dateDebut: { lte: fin },
      dateFin: { gte: debut },
      ...(workerId ? { workerId } : {}),
    },
  });

  let blocs = 0;
  let liberes = 0;
  for (const leave of leaves) {
    const from = new Date(Math.max(leave.dateDebut.getTime(), debut.getTime()));
    const to = new Date(Math.min(leave.dateFin.getTime(), fin.getTime()));

    const existants = await prisma.scheduleItem.findMany({
      where: {
        workerId: leave.workerId,
        activityId,
        status: "DRAFT",
        date: { gte: from, lte: to },
      },
      select: { date: true },
    });
    const deja = new Set(existants.map((e) => e.date.getTime()));

    const manquants = [];
    for (let ms = from.getTime(); ms <= to.getTime(); ms += JOUR_MS) {
      if (deja.has(ms)) continue;
      manquants.push({
        titre: "Congé",
        date: new Date(ms),
        heureDebut: "07:00",
        heureFin: "23:00",
        status: "DRAFT" as const,
        workerId: leave.workerId,
        activityId,
        createdBy: "leave",
      });
    }
    if (manquants.length > 0) {
      blocs += (await prisma.scheduleItem.createMany({ data: manquants })).count;
    }

    const res = await prisma.scheduleItem.updateMany({
      where: {
        workerId: leave.workerId,
        date: { gte: from, lte: to },
        aReprendre: false,
        // « activityId not X » laisse de côté les créneaux sans activité
        // (NULL != X vaut NULL en SQL) : il faut les nommer explicitement.
        OR: [{ activityId: null }, { activityId: { not: activityId } }],
      },
      data: { aReprendre: true },
    });
    liberes += res.count;
  }

  return { blocs, liberes };
}
