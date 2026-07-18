import type { Metadata } from "next";
import { TalkClient } from "@/components/TalkClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Talk",
};

// Deliberately outside the dashboard Shell: this page is the conversation and
// nothing else, whether it's opened in a tab or in the extension's popup window.
export default function TalkPage() {
  return <TalkClient />;
}
