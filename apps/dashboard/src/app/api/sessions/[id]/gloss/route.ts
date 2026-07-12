import { NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { getSession } from "@/lib/sessions";
import { auth } from "@/auth";

const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const { id } = await params;
  const record = await getSession(id);
  if (!record) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const transcriptText = record.transcript
    .map((t) => `${t.role === "user" ? "User" : "Agent"}: ${t.text}`)
    .join("\n");

  if (!transcriptText.trim()) {
    return NextResponse.json({ summary: "", englishGloss: [] });
  }

  const result = await client.models.generateContent({
    model: "gemini-3.1-flash-lite",
    contents: [
      {
        role: "user",
        parts: [
          {
            text:
              "Given this voice journal conversation transcript (may be in English, Hindi, or Hinglish), " +
              "produce: (1) a one or two sentence plain-English summary of what the session was about, " +
              "and (2) an English translation/gloss of every line, preserving the same turn order and roles.\n\n" +
              `Transcript:\n${transcriptText}`,
          },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          englishGloss: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                role: { type: Type.STRING, enum: ["user", "agent"] },
                text: { type: Type.STRING },
              },
              required: ["role", "text"],
            },
          },
        },
        required: ["summary", "englishGloss"],
      },
    },
  });

  const parsed = JSON.parse(result.text ?? "{}");
  return NextResponse.json(parsed);
}
