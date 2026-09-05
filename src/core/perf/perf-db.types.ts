/**
 * A one-table Database type for query_perf_events, kept separate from
 * src/core/db/database.types.ts on purpose.
 *
 * This table is operational telemetry and no feature should ever be able
 * to reach it through the app's ordinary clients — adding it to the shared
 * Database type would put it on the autocomplete of every `.from()` call
 * in the codebase. The perf writer is the only client that knows about it.
 *
 * The empty Views/Functions/Enums/CompositeTypes members and the
 * Relationships array are required, not decorative: without them
 * postgrest-js's generic resolution silently collapses every row type to
 * `never` (see CLAUDE.md, "Known gotchas").
 */
export type PerfDatabase = {
  public: {
    Tables: {
      query_perf_events: {
        Row: {
          id: number;
          span_id: string;
          request_id: string | null;
          route: string | null;
          seq: number;
          client: string;
          api: string;
          operation: string;
          resource: string;
          signature: string;
          started_at: string;
          duration_ms: number;
          ok: boolean;
          status: number | null;
          error_code: string | null;
          error_message: string | null;
          row_count: number | null;
          total_count: number | null;
          bytes: number | null;
          columns: string | null;
          embeds: string[];
          filters: string[];
          captured_at: string;
        };
        Insert: {
          id?: number;
          span_id: string;
          request_id?: string | null;
          route?: string | null;
          seq?: number;
          client: string;
          api: string;
          operation: string;
          resource: string;
          signature: string;
          started_at: string;
          duration_ms: number;
          ok: boolean;
          status?: number | null;
          error_code?: string | null;
          error_message?: string | null;
          row_count?: number | null;
          total_count?: number | null;
          bytes?: number | null;
          columns?: string | null;
          embeds?: string[];
          filters?: string[];
          captured_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: Record<string, never>;
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
