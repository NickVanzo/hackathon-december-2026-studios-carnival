"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { agentPagePath, parseAgentName } from "@/lib/agent-lookup";
import { getEnsParent } from "@/lib/ens";

interface AgentSearchProps {
  readonly initial?: string;
  readonly className?: string | undefined;
}

/** A search field for an agent's ENS name. A valid name opens its public agent page. */
export function AgentSearch({ initial = "", className = "" }: AgentSearchProps) {
  const router = useRouter();
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent): void {
    event.preventDefault();
    const parsed = parseAgentName(value);
    setError(parsed.error);
    if (parsed.name !== null) {
      router.push(agentPagePath(parsed.name));
    }
  }

  return (
    <form className={`agent-search ${className}`} role="search" onSubmit={submit}>
      <input
        type="search"
        value={value}
        aria-label="Agent name"
        aria-invalid={error !== null}
        aria-describedby={error === null ? undefined : "agent-search-error"}
        placeholder={`Search an agent: name.${getEnsParent()}`}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => setValue(e.target.value)}
      />
      <button type="submit">Search</button>
      {error !== null && (
        <small id="agent-search-error" className="error">
          {error}
        </small>
      )}
    </form>
  );
}
