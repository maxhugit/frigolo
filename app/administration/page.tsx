import { frigoloTabs, tabFromUrl } from "@/lib/navigation";
import { Administration } from "./administration";

export const metadata = { title: "Administration — Frigolo" };

export default async function Page({ searchParams }: { searchParams: Promise<{ retour?: string }> }) {
  const { retour } = await searchParams;
  const tab = tabFromUrl(retour);
  return <Administration back={tab === "Menus" ? "/" : `/?onglet=${frigoloTabs[tab]}`} />;
}
