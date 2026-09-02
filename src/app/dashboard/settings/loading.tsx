import { SkelForm } from "@/features/dashboard/components/Skeleton";

export default function SettingsLoading() {
  return (
    <div className="flex flex-col gap-5 px-4 py-5" aria-busy="true">
      <SkelForm fields={5} />
      <SkelForm fields={3} />
      <SkelForm fields={2} />
    </div>
  );
}
