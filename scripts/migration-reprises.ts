// ─────────────────────────────────────────────────────────────────────────────
//  Ajoute ScheduleItem.repriseDe / repriseLe : garder la trace de qui tenait
//  un créneau avant sa reprise, et de la date de reprise. Sans cela, une fois
//  le créneau réassigné, plus rien ne distinguait une reprise d'un créneau
//  ordinaire — l'export Excel n'aurait rien eu à montrer.
//
//  Purement additif, idempotent.
//
//    npx tsx scripts/migration-reprises.ts
//    DATABASE_URL=… npx tsx scripts/migration-reprises.ts   (prod)
// ─────────────────────────────────────────────────────────────────────────────
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "ScheduleItem" ADD COLUMN IF NOT EXISTS "repriseDe" TEXT`,
  );
  await prisma.$executeRawUnsafe(
    `ALTER TABLE "ScheduleItem" ADD COLUMN IF NOT EXISTS "repriseLe" TIMESTAMP(3)`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ScheduleItem_repriseLe_idx" ON "ScheduleItem"("repriseLe")`,
  );
  const cols = await prisma.$queryRawUnsafe<{ column_name: string }[]>(
    `SELECT column_name FROM information_schema.columns
     WHERE table_name = 'ScheduleItem' AND column_name IN ('repriseDe', 'repriseLe')`,
  );
  console.log(`Colonnes en place : ${cols.map((c) => c.column_name).join(", ") || "aucune !"}`);
  const reprises = await prisma.scheduleItem.count({ where: { repriseLe: { not: null } } });
  console.log(`Reprises déjà tracées : ${reprises}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
