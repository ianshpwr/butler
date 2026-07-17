"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function RetryExtraction({
  sessionId,
  label = "Re-run extraction",
}: {
  sessionId: string;
  label?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | "started" | "error">("idle");

  async function run() {
    if (
      label !== "Retry" &&
      !confirm("Re-run extraction? Records previously extracted from this session will be replaced.")
    )
      return;
    setState("busy");
    const res = await fetch(`/api/sessions/${sessionId}/extract`, { method: "POST" });
    if (res.ok) {
      setState("started");
      setTimeout(() => router.refresh(), 4000);
    } else {
      setState("error");
    }
  }

  if (state === "started")
    return <span className="text-xs text-neutral-500">Sorting… this page will update.</span>;
  if (state === "error")
    return (
      <span className="text-xs text-rose-600">
        Couldn&apos;t reach the agent server.{" "}
        <button onClick={run} className="underline">
          Try again
        </button>
      </span>
    );

  return (
    <button
      onClick={run}
      disabled={state === "busy"}
      className="rounded-lg border border-neutral-200 px-2.5 py-1 text-xs text-neutral-600 hover:border-neutral-300 disabled:opacity-50"
    >
      {state === "busy" ? "Starting…" : label}
    </button>
  );
}
