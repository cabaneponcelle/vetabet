// ─────────────────────────────────────────────────────────────────────────────
//  Remet les congés approuvés en place dans le brouillon : repose les blocs
//  « Congé » manquants et libère les créneaux posés sur des journées de congé.
//
//  À lancer après une écriture en masse qui aurait écrasé les congés
//  (application de semaines types ou duplication faite avant le correctif).
//  Idempotent : relancer ne change rien si tout est déjà en ordre.
//
//    npx tsx scripts/reparer-conges.ts
//    DATABASE_URL=… npx tsx scripts/reparer-conges.ts          (prod)
//    … npx tsx scripts/reparer-conges.ts --simuler             (aperçu seul)
// ─────────────────────────────────────────────────────────────────────────────
import { prisma } from "../lib/db";
import { appliquerCongesSurPeriode, congeActivityId } from "../lib/leaves";

const simuler = process.argv.includes("--simuler");

function jour(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function main() {
  const activityId = await congeActivityId();
  const leaves = await prisma.leaveRequest.findMany({
    where: { status: "APPROUVE" },
    include: { worker: { include: { user: true } } },
    orderBy: { dateDebut: "asc" },
  });
  console.log(`${leaves.length} congé(s) approuvé(s).`);

  let manquants = 0;
  let aLiberer = 0;
  for (const l of leaves) {
    const jours =
      Math.round((l.dateFin.getTime() - l.dateDebut.getTime()) / 86_400_000) + 1;
    const [blocs, planifies] = await Promise.all([
      prisma.scheduleItem.count({
        where: {
          workerId: l.workerId,
          activityId,
          status: "DRAFT",
          date: { gte: l.dateDebut, lte: l.dateFin },
        },
      }),
      prisma.scheduleItem.count({
        where: {
          workerId: l.workerId,
          status: "DRAFT",
          aReprendre: false,
          date: { gte: l.dateDebut, lte: l.dateFin },
          OR: [{ activityId: null }, { activityId: { not: activityId } }],
        },
      }),
    ]);
    if (blocs < jours || planifies > 0) {
      console.log(
        `  ${l.worker.user.prenom.padEnd(12)} ${jour(l.dateDebut)} → ${jour(l.dateFin)} : ` +
          `${blocs}/${jours} bloc(s) Congé, ${planifies} créneau(x) encore planifié(s)`,
      );
      manquants += jours - blocs;
      aLiberer += planifies;
    }
  }
  console.log(`\nÀ rétablir : ${manquants} bloc(s) Congé, ${aLiberer} créneau(x) à libérer.`);

  if (simuler) {
    console.log("Mode simulation : rien n'a été écrit.");
    return;
  }

  const res = await appliquerCongesSurPeriode(
    new Date("2020-01-01T00:00:00.000Z"),
    new Date("2035-12-31T00:00:00.000Z"),
  );
  console.log(`Fait : ${res.blocs} bloc(s) Congé reposé(s), ${res.liberes} créneau(x) libéré(s).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
