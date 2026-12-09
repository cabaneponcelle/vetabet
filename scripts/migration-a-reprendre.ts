// ─────────────────────────────────────────────────────────────────────────────
//  Ajoute ScheduleItem.aReprendre : le créneau d'une personne en congé quitte
//  son planning et part dans la bourse aux gardes au lieu de rester affiché
//  comme une incohérence.
//
//  Purement additif, idempotent.
//
//    npx tsx scripts/migration-a-reprendre.ts
//    npx tsx scripts/migration-a-reprendre.ts --liberer   (+ rattrapage)
//
//  --liberer : marque « à reprendre » les créneaux déjà planifiés qui tombent
//  sur un congé approuvé. C'est ce qui solde les incohérences « Planifié
//  pendant un congé » accumulées avant cette migration.
// ─────────────────────────────────────────────────────────────────────────────
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const liberer = process.argv.includes("--liberer");

function jour(d: Date): string {
  return d.toISOString().slice(0, 10);
}

async function main() {
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "ScheduleItem" ADD COLUMN IF NOT EXISTS "aReprendre" BOOLEAN NOT NULL DEFAULT false`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ScheduleItem_aReprendre_idx" ON "ScheduleItem"("aReprendre")`,
  );
  console.log("Colonne aReprendre + index en place.");

  if (!liberer) {
    console.log("Rattrapage non demandé (ajouter --liberer pour libérer les créneaux en congé).");
    return;
  }

  const conge = await prisma.activity.findFirst({ where: { nom: "Congé" } });
  const leaves = await prisma.leaveRequest.findMany({
    where: { status: "APPROUVE" },
    select: { workerId: true, dateDebut: true, dateFin: true },
  });
  console.log(`${leaves.length} congé(s) approuvé(s) à passer en revue.`);

  let total = 0;
  for (const l of leaves) {
    const res = await prisma.scheduleItem.updateMany({
      where: {
        workerId: l.workerId,
        date: { gte: l.dateDebut, lte: l.dateFin },
        aReprendre: false,
        ...(conge ? { activityId: { not: conge.id } } : {}),
      },
      data: { aReprendre: true },
    });
    if (res.count > 0) {
      console.log(`  ${jour(l.dateDebut)} → ${jour(l.dateFin)} : ${res.count} créneau(x) libéré(s)`);
      total += res.count;
    }
  }
  console.log(`Total : ${total} créneau(x) passés « à reprendre ».`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
