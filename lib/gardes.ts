import { prisma } from "@/lib/db";
import { dateStr } from "@/lib/schedule";
import { overlaps } from "@/lib/conflicts";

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
  activityCouleur: string | null;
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
    activityCouleur: it.activity?.couleur ?? null,
    roomNom: it.room?.nom ?? null,
    repreneurNom: it.worker ? `${it.worker.user.prenom} ${it.worker.user.nom}`.trim() : null,
    titulaireNom: it.repriseDe ? (nomParId.get(it.repriseDe) ?? null) : null,
    repriseLe: it.repriseLe!.toISOString(),
  }));
}

// ─────────────────────────────────────────────────────────────────────────────
//  Attribution d'un créneau de la bourse
// ─────────────────────────────────────────────────────────────────────────────

// Le client Prisma du projet est étendu (journalisation) : son type de
// transaction ne correspond pas à Prisma.TransactionClient, on le dérive.
type Tx = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends" | "$use">;

type ItemReprenable = {
  id: string;
  titre: string | null;
  description: string | null;
  date: Date;
  heureDebut: string;
  heureFin: string;
  roomId: string | null;
  activityId: string | null;
  createdBy: string | null;
  workerId: string | null;
};

/**
 * Pose le créneau sur les épaules de `workerId` : brouillon, copie publiée, et
 * trace de la reprise. La copie publiée est créée si elle n'existe pas — une
 * plage née dans la bourse n'a jamais été publiée, et le créneau repris doit
 * apparaître tout de suite dans le planning de l'équipe.
 */
export async function reassigner(
  tx: Tx,
  item: ItemReprenable,
  workerId: string,
): Promise<void> {
  const trace = { repriseDe: item.workerId, repriseLe: new Date() };
  await tx.scheduleItem.update({
    where: { id: item.id },
    data: { workerId, aReprendre: false, ...trace },
  });
  const maj = await tx.scheduleItem.updateMany({
    where: { sourceId: item.id, status: "PUBLISHED" },
    data: { workerId, aReprendre: false, ...trace },
  });
  if (maj.count === 0) {
    await tx.scheduleItem.create({
      data: {
        titre: item.titre,
        description: item.description,
        date: item.date,
        heureDebut: item.heureDebut,
        heureFin: item.heureFin,
        status: "PUBLISHED",
        sourceId: item.id,
        workerId,
        roomId: item.roomId,
        activityId: item.activityId,
        createdBy: item.createdBy,
        ...trace,
      },
    });
  }
}

export interface ResultatAttribution {
  attribues: number;
  refus: { date: string; heure: string; motif: string }[];
}

/**
 * Attribution par la RH : elle désigne elle-même qui reprend, sans attendre un
 * volontaire. Les garde-fous sont ceux de la reprise côté vétérinaire —
 * personne n'est posé sur son propre congé, ni sur un créneau qu'il tient
 * déjà — sinon on recréerait les incohérences que la bourse sert à éviter.
 */
export async function attribuerCreneaux(
  ids: string[],
  workerId: string,
): Promise<ResultatAttribution> {
  const items = await prisma.scheduleItem.findMany({
    where: { id: { in: ids }, status: "DRAFT", aReprendre: true },
    orderBy: [{ date: "asc" }, { heureDebut: "asc" }],
  });
  if (items.length === 0) return { attribues: 0, refus: [] };

  const dates = [...new Set(items.map((i) => i.date.getTime()))].map((ms) => new Date(ms));
  const [conges, occupes] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: {
        workerId,
        status: "APPROUVE",
        dateDebut: { lte: items[items.length - 1].date },
        dateFin: { gte: items[0].date },
      },
      select: { dateDebut: true, dateFin: true },
    }),
    // Ce que la personne tient déjà ces jours-là : on y ajoutera au fur et à
    // mesure les créneaux attribués dans le même lot.
    prisma.scheduleItem.findMany({
      where: { status: "DRAFT", workerId, date: { in: dates }, aReprendre: false },
      select: { date: true, heureDebut: true, heureFin: true },
    }),
  ]);

  const pris = occupes.map((o) => ({
    jour: dateStr(o.date),
    debut: o.heureDebut,
    fin: o.heureFin,
  }));

  const refus: ResultatAttribution["refus"] = [];
  let attribues = 0;

  for (const item of items) {
    const jour = dateStr(item.date);
    const heure = `${item.heureDebut}–${item.heureFin}`;

    if (item.workerId === workerId) {
      refus.push({ date: jour, heure, motif: "ce créneau est déjà le sien" });
      continue;
    }
    if (conges.some((c) => c.dateDebut <= item.date && c.dateFin >= item.date)) {
      refus.push({ date: jour, heure, motif: "en congé ce jour-là" });
      continue;
    }
    const clash = pris.find(
      (p) => p.jour === jour && overlaps(item.heureDebut, item.heureFin, p.debut, p.fin),
    );
    if (clash) {
      refus.push({ date: jour, heure, motif: `déjà occupé de ${clash.debut} à ${clash.fin}` });
      continue;
    }

    await prisma.$transaction((tx) => reassigner(tx, item, workerId));
    pris.push({ jour, debut: item.heureDebut, fin: item.heureFin });
    attribues++;
  }

  return { attribues, refus };
}
