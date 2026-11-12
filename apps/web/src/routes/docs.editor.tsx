import { createFileRoute } from "@tanstack/react-router";
import { EditorDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/editor")({ component: EditorDocsPage });
