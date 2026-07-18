import { getSettings } from "@/lib/settings";
import { SettingsForm } from "@/components/SettingsForm";
import { DataControls } from "@/components/DataControls";
import { Shell } from "@/components/Shell";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const settings = await getSettings();

  return (
    <Shell>
      <h1 className="mb-6 text-xl font-semibold tracking-tight">Settings</h1>
      <SettingsForm initial={settings} />
      <h2 className="mb-3 mt-10 text-sm font-medium uppercase tracking-wide text-neutral-500">
        Your data
      </h2>
      <DataControls />
    </Shell>
  );
}
