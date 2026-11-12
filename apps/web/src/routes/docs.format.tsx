import { createFileRoute } from "@tanstack/react-router";
import { FormatDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/format")({ component: FormatDocsPage });
