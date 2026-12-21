import { createFileRoute } from "@tanstack/react-router";
import { MemoryPage } from "../personal/memory/MemoryPage";

export const Route = createFileRoute("/_chat/memory")({
  component: MemoryPage,
});
