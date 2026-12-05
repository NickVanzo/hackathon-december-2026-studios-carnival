import { AgentLookup } from "@/components/agent-lookup";

interface Props {
  readonly params: Promise<{ name: string }>;
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export async function generateMetadata({ params }: Props) {
  return { title: `${decode((await params).name)} · Carnival Security` };
}

/** One agent's public page, read live from its ENS name in the visitor's browser. */
export default async function Page({ params }: Props) {
  return <AgentLookup name={decode((await params).name)} />;
}
