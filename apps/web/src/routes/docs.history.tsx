import { createFileRoute } from "@tanstack/react-router";
import { HistoryDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/history")({ component: HistoryDocsPage });
