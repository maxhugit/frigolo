import { mondayInParis, shiftWeek } from "@/lib/domain";
import { tabFromUrl } from "@/lib/navigation";
import { Frigolo } from "./frigolo";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ onglet?: string | string[] }> }) {
  const thisWeek = mondayInParis();
  const { onglet } = await searchParams;
  return <Frigolo thisWeek={thisWeek} initialWeek={shiftWeek(thisWeek, 7)} initialTab={tabFromUrl(onglet)} />;
}
