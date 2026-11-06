import { createServiceClient } from "@/core/db/service-client";
import { handleTrackRequest } from "@/features/visitor-tracking/track-handler";

// Writes go through the service client: the visitor tables have no browser access.
export async function POST(request: Request) {
  return handleTrackRequest(request, {
    track: async ({ eventId, visitorId, gymId, path }) => {
      const { data, error } = await createServiceClient().rpc("track_pageview", {
        p_event: eventId,
        p_visitor: visitorId,
        p_gym: gymId,
        p_path: path,
      });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      return { recorded: !!row?.recorded, is_new: !!row?.is_new };
    },
    // Log the code only; the client never sees database detail.
    onError: (error) => console.error("track_pageview failed", (error as { code?: string })?.code ?? "unknown"),
  });
}
