import { createFileRoute } from "@tanstack/react-router";
import FamilyTreePage from "../pages/family-tree";

export const Route = createFileRoute("/editor")({
  validateSearch: (search: Record<string, unknown>): { treeId?: string; personId?: string } => ({
    treeId: typeof search.treeId === 'string' ? search.treeId : undefined,
    personId: typeof search.personId === 'string' ? search.personId : undefined,
  }),
  component: FamilyTreePage,
});
