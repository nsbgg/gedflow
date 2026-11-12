import { createFileRoute } from "@tanstack/react-router";
import GedFlowHomePage from "../pages/home";

export const Route = createFileRoute("/")({
  component: GedFlowHomePage,
});
