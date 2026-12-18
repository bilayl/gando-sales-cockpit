import { TransactionsBoard } from "@/components/transactions-board";
import { getCockpitAccess } from "@/lib/cockpit-access";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  // Le rôle Commercial n'a pas accès à la Deal Room : le kanban ouvre alors la fiche HubSpot.
  const access = await getCockpitAccess();

  return (
    <div className="h-[calc(100svh-3rem)] min-h-0 min-w-0">
      <TransactionsBoard canAccessDealRoom={Boolean(access?.canAccessDealRoom)} />
    </div>
  );
}
