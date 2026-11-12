import { createFileRoute } from "@tanstack/react-router";
import { McpDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/mcp")({ component: McpDocsPage });
