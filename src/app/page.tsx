import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";

export default async function RootPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  redirect(user ? "/dashboard" : "/login");
}
