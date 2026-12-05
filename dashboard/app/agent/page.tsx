import { AgentLookup } from "@/components/agent-lookup";

export const metadata = { title: "Look up an agent · Carnival Security" };

/** The public lookup page: no wallet needed. */
export default function Page() {
  return <AgentLookup name={null} />;
}
