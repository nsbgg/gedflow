import { createFileRoute } from "@tanstack/react-router";
import { AccountsDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/accounts")({ component: AccountsDocsPage });
