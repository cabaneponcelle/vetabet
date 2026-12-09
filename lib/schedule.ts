import { prisma } from "@/lib/db";
import {
  conflictKey,
  detectConflicts,
  type Conflict,
  type ConflictItem,
  type WorkerInfo,
  type RoomInfo,
} from "@/lib/conflicts";
import { getIgnoredConflictKeys } from "@/lib/settings";
import { lireCacheConflits, ecrireCacheConflits } from "@/lib/cache-conflits";
import type { ItemStatus, Prisma } from "@prisma/client";

// Inclusions communes pour récupérer les libellés (travailleur, salle, activité).
const itemInclude = {
  worker: { include: { user: true } },
  room: true,
  activity: true,
} satisfies Prisma.ScheduleItemInclude;

type ItemWithRelations = Prisma.ScheduleItemGetPayload<{ include: typeof itemInclude }>;

export interface SerializedItem {
  id: string;
  titre: string | null;
  description: string | null;
  date: string; // "YYYY-MM-DD"
  heureDebut: string;
  heureFin: string;
  status: ItemStatus;
  workerId: string | null;
  workerNom: string | null;
  roomId: string | null;
  roomNom: string | null;
  roomCouleur: string | null;
  activityId: string | null;
  activityNom: string | null;
  activityCouleur: string | null;
  // Créneau libéré : le titulaire est en congé (ou la RH l'a libéré), il est
  // dans la bourse aux gardes et masqué du planning de la personne.
  aReprendre: boolean;
  updatedAt: string; // ISO — sert à détecter les modifications non publiées
}

export function dateStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function workerName(it: ItemWithRelations): string | null {
  if (!it.worker) return null;
  return `${it.worker.user.prenom} ${it.worker.user.nom}`.trim();
}

export function serializeItem(it: ItemWithRelations): SerializedItem {
  return {
    id: it.id,
    titre: it.titre,
    description: it.description,
    date: dateStr(it.date),
    heureDebut: it.heureDebut,
    heureFin: it.heureFin,
    status: it.status,
    workerId: it.workerId,
    workerNom: workerName(it),
    roomId: it.roomId,
    roomNom: it.room?.nom ?? null,
    roomCouleur: it.room?.couleur ?? null,
    activityId: it.activityId,
    activityNom: it.activity?.nom ?? null,
    activityCouleur: it.activity?.couleur ?? null,
    aReprendre: it.aReprendre,
    updatedAt: it.updatedAt.toISOString(),
  };
}

interface LoadFilter {
  status?: ItemStatus;
  from?: string; // "YYYY-MM-DD"
  to?: string;
  workerId?: string;
  roomId?: string;
  aReprendre?: boolean; // true : seulement les libérés ; false : seulement les autres
}

export async function loadItems(filter: LoadFilter = {}): Promise<SerializedItem[]> {
  const where: Prisma.ScheduleItemWhereInput = {};
  if (filter.status) where.status = filter.status;
  if (filter.workerId) where.workerId = filter.workerId;
  if (filter.roomId) where.roomId = filter.roomId;
  if (filter.aReprendre !== undefined) where.aReprendre = filter.aReprendre;
  if (filter.from || filter.to) {
    where.date = {};
    if (filter.from) where.date.gte = new Date(`${filter.from}T00:00:00.000Z`);
    if (filter.to) where.date.lte = new Date(`${filter.to}T00:00:00.000Z`);
  }
  const items = await prisma.scheduleItem.findMany({
    where,
    include: itemInclude,
    orderBy: [{ date: "asc" }, { heureDebut: "asc" }],
  });
  return items.map(serializeItem);
}

// Version mise en cache quelques secondes, pour les écrans qui redemandent la
// liste souvent. Toute écriture en base invalide le cache (voir lib/db.ts) ;
// la publication, elle, appelle loadConflicts() et vérifie donc toujours sur
// des données fraîches.
export async function loadConflictsCached(status: ItemStatus = "DRAFT"): Promise<Conflict[]> {
  const enCache = lireCacheConflits(status);
  if (enCache) return enCache;
  const valeur = await loadConflicts(status);
  ecrireCacheConflits(status, valeur);
  return valeur;
}

// Calcule les conflits sur un périmètre de statut donné (par défaut : brouillon).
// Les avertissements mis de côté par la RH sont marqués `ignored: true` (jamais
// supprimés : c'est l'affichage qui décide de les masquer).
export async function loadConflicts(status: ItemStatus = "DRAFT"): Promise<Conflict[]> {
  const [items, workers, rooms, ignoredKeys] = await Promise.all([
    // Les créneaux « à reprendre » attendent un volontaire : ils ne sont plus
    // imputés à leur titulaire, donc ils ne produisent plus d'incohérence.
    prisma.scheduleItem.findMany({ where: { status, aReprendre: false }, include: itemInclude }),
    prisma.worker.findMany({ include: { user: true } }),
    prisma.room.findMany(),
    getIgnoredConflictKeys(),
  ]);

  const ci: ConflictItem[] = items.map((it) => ({
    id: it.id,
    date: dateStr(it.date),
    heureDebut: it.heureDebut,
    heureFin: it.heureFin,
    workerId: it.workerId,
    workerNom: workerName(it),
    roomId: it.roomId,
    roomNom: it.room?.nom ?? null,
    activityNom: it.activity?.nom ?? null,
  }));

  const wi: WorkerInfo[] = workers.map((w) => ({
    id: w.id,
    nom: `${w.user.prenom} ${w.user.nom}`.trim(),
    actif: w.actif && w.user.actif,
  }));

  const ri: RoomInfo[] = rooms.map((r) => ({ id: r.id, nom: r.nom, actif: r.actif }));

  const ignored = new Set(ignoredKeys);
  return detectConflicts(ci, wi, ri).map((c) =>
    c.severite === "AVERTISSEMENT" && ignored.has(conflictKey(c)) ? { ...c, ignored: true } : c,
  );
}
