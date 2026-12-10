import { AReprendreClient } from "@/components/admin/a-reprendre-client";
import { getReferenceData } from "@/lib/reference";

export const dynamic = "force-dynamic";

export default async function AReprendrePage() {
  const ref = await getReferenceData();
  return <AReprendreClient reference={ref} />;
}
