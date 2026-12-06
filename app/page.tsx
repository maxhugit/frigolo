import { mondayInParis, shiftWeek } from "@/lib/domain";
import { Frigolo } from "./frigolo";

export const dynamic = "force-dynamic";

export default function Page() {
  const thisWeek = mondayInParis();
  return <Frigolo thisWeek={thisWeek} initialWeek={shiftWeek(thisWeek, 7)} />;
}
