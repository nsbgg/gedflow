import { createFileRoute } from "@tanstack/react-router";
import FamilyTreePage from "../pages/family-tree";

export const Route = createFileRoute("/editor")({
  component: FamilyTreePage,
});
