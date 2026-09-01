// Creates exactly one demo login: one organization, one gym, one branch,
// one owner account. No members, no plans, no payments — the dashboard
// should show real empty states, not fake business data.
//
// Run once, after applying supabase/migrations/0001_init.sql:
//   node --env-file=.env.local scripts/seed-demo.mjs
//
// Safe to re-run: it upserts on the organization slug and reuses the auth
// user if the email already exists.

import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const secretKey = process.env.SUPABASE_SECRET_KEY;

if (!url || !secretKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local");
  process.exit(1);
}

const DEMO_EMAIL = process.env.SEED_DEMO_EMAIL || "owner@fitdesk.demo";
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || "FitDesk-Demo-2026!";

const supabase = createClient(url, secretKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function findUserByEmail(email) {
  // Admin API has no direct "get by email" — page through until found.
  let page = 1;
  for (;;) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = data.users.find((u) => u.email === email);
    if (found) return found;
    if (data.users.length < 200) return null;
    page += 1;
  }
}

async function main() {
  let user = await findUserByEmail(DEMO_EMAIL);

  if (!user) {
    const { data, error } = await supabase.auth.admin.createUser({
      email: DEMO_EMAIL,
      password: DEMO_PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    user = data.user;
    console.log("Created demo auth user:", DEMO_EMAIL);
  } else {
    console.log("Demo auth user already exists:", DEMO_EMAIL);
  }

  const { data: org, error: orgErr } = await supabase
    .from("organizations")
    .upsert({ slug: "demo", name: "Demo Gym" }, { onConflict: "slug" })
    .select()
    .single();
  if (orgErr) throw orgErr;

  const { data: gym, error: gymErr } = await supabase
    .from("gyms")
    .upsert(
      { organization_id: org.id, slug: "main", name: "Demo Gym" },
      { onConflict: "organization_id,slug" },
    )
    .select()
    .single();
  if (gymErr) throw gymErr;

  const { data: existingBranch } = await supabase
    .from("branches")
    .select("id")
    .eq("organization_id", org.id)
    .eq("gym_id", gym.id)
    .maybeSingle();

  let branch = existingBranch;
  if (!branch) {
    const { data, error } = await supabase
      .from("branches")
      .insert({ organization_id: org.id, gym_id: gym.id, name: "Main Branch" })
      .select()
      .single();
    if (error) throw error;
    branch = data;
  }

  const { error: staffErr } = await supabase.from("staff_memberships").upsert(
    {
      organization_id: org.id,
      user_id: user.id,
      branch_id: null, // org-wide — owner
      role: "owner",
    },
    { onConflict: "user_id,organization_id" },
  );
  if (staffErr) throw staffErr;

  console.log("\nDemo login ready:");
  console.log("  email:   ", DEMO_EMAIL);
  console.log("  password:", DEMO_PASSWORD);
  console.log("  org:     ", org.name, `(${org.id})`);
  console.log("  branch:  ", branch.name, `(${branch.id})`);
  console.log("\nNo members, plans, or payments were seeded — the dashboard will start empty.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
