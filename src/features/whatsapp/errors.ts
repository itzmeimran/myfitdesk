/**
 * Maps a Meta WhatsApp Cloud API error code to a message safe to show a gym
 * owner. Never surface a raw Meta error payload directly — it can include
 * internal request/trace details that aren't this app's to expose.
 * Codes per Meta's WhatsApp Cloud API error reference.
 */
export function describeMetaError(code?: number, fallback?: string): string {
  switch (code) {
    case 190:
      return "WhatsApp's authorization has expired. Reconnect WhatsApp in Settings.";
    case 100:
      return "WhatsApp rejected this request — check the recipient's number and try again.";
    case 131030:
      return "This number can't receive messages yet — it isn't on the allowed recipient list for this WhatsApp account.";
    case 131031:
      return "This WhatsApp Business account has been restricted by Meta.";
    case 131047:
      return "This member hasn't messaged your WhatsApp number recently, so only template messages can be sent to them.";
    case 131051:
      return "This message type isn't supported.";
    case 131053:
      return "The recipient's phone number couldn't be reached on WhatsApp.";
    case 132000:
      return "This message doesn't match the approved template's required variables.";
    case 132001:
      return "This message template isn't approved for the configured name and language.";
    case 132005:
      return "This message is too long for the approved template translation.";
    case 132012:
      return "This message's variables use a different format from the approved template.";
    case 132015:
      return "This message template has been paused by Meta because of low quality.";
    case 132016:
      return "This message template has been disabled by Meta because of repeated low quality.";
    case 132018:
      return "This message doesn't match the approved template's component parameters.";
    case 33:
      return "This WhatsApp phone number is no longer available. Reconnect WhatsApp in Settings.";
    case 4:
    case 80007:
      return "WhatsApp is rate-limiting messages right now — try again shortly.";
    default:
      return fallback ?? "WhatsApp couldn't complete this request right now. Try again shortly.";
  }
}
