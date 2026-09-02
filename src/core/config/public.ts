import { z } from "zod";

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  // Optional: WhatsApp Business Embedded Signup isn't configured until a
  // developer sets these up in the Meta App dashboard (see CLAUDE.md). Not
  // secret — the App ID and signup config id are meant to be visible to the
  // client-side Facebook JS SDK, same as any OAuth client id.
  NEXT_PUBLIC_META_APP_ID: z.string().min(1).optional(),
  NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID: z.string().min(1).optional(),
});

const parsed = publicEnvSchema.safeParse({
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  NEXT_PUBLIC_META_APP_ID: process.env.NEXT_PUBLIC_META_APP_ID,
  NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID: process.env.NEXT_PUBLIC_META_WHATSAPP_CONFIG_ID,
});

if (!parsed.success) {
  throw new Error(
    `Invalid public environment variables:\n${parsed.error.issues
      .map((i) => `  ${i.path.join(".")}: ${i.message}`)
      .join("\n")}`,
  );
}

/** Safe to import from client components. Never add a non-public value here. */
export const publicEnv = parsed.data;
