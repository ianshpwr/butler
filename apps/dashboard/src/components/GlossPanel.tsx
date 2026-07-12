"use client";

import { useState } from "react";

type GlossTurn = { role: "user" | "agent"; text: string };
type GlossResult = { summary: string; englishGloss: GlossTurn[] };

export function GlossPanel({ sessionId }: { sessionId: string }) {
  const [result, setResult] = useState<GlossResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function generate() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/sessions/${sessionId}/gloss`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Request failed");
      const data = await res.json();
      setResult(data);
    } catch {
      setError("Couldn't generate summary/gloss. Try again.");
    } finally {
      setLoading(false);
    }
  }

  if (!result) {
    return (
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <button
          onClick={generate}
          disabled={loading}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {loading ? "Generating…" : "Generate summary + English gloss"}
        </button>
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-neutral-500">
          Summary
        </h2>
        <p className="text-sm text-neutral-800">{result.summary}</p>
      </div>
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">
          English gloss
        </h2>
        <div className="space-y-2">
          {result.englishGloss.map((t, i) => (
            <p key={i} className="text-sm">
              <span className="font-medium text-neutral-500">
                {t.role === "user" ? "You: " : "Agent: "}
              </span>
              <span className="text-neutral-800">{t.text}</span>
            </p>
          ))}
        </div>
      </div>
    </div>
  );
}
