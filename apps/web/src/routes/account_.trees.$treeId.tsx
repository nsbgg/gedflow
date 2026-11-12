import { createFileRoute } from "@tanstack/react-router";
import AccountTreeDetailsPage from "../pages/account-tree-details";

export const Route = createFileRoute("/account_/trees/$treeId")({
  component: AccountTreeDetailsPage,
});
