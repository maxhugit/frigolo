import { mondayInParis, shiftWeek } from "@/lib/domain";
import { defaultMenuPortions } from "@/lib/application-settings";
import { tabFromUrl } from "@/lib/navigation";
import { version } from "../package.json";
import { Frigolo } from "./frigolo";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ onglet?: string | string[] }> }) {
  const thisWeek = mondayInParis();
  const { onglet } = await searchParams;
  const revision = process.env.FRIGOLO_REVISION ?? "";
  const release = /^[a-f0-9]{7,40}$/i.test(revision) ? `${version} · ${revision.slice(0, 7)}` : version;
  return <Frigolo thisWeek={thisWeek} initialWeek={shiftWeek(thisWeek, 7)} initialTab={tabFromUrl(onglet)} release={release}
    defaultPortions={defaultMenuPortions()} />;
}
