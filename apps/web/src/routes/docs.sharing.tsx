import { createFileRoute } from "@tanstack/react-router";
import { SharingDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/sharing")({ component: SharingDocsPage });
