import { createFileRoute } from "@tanstack/react-router";
import { SelfHostingDocsPage } from "../pages/docs";

export const Route = createFileRoute("/docs/self-hosting")({ component: SelfHostingDocsPage });
