/**
 * Maps a Nodemailer/SMTP failure to a message safe to show a user. Never
 * surface a raw SMTP response or error object — it can echo back
 * credentials-adjacent details (e.g. auth failure responses sometimes
 * include the attempted username) that aren't this app's to expose.
 */
export function describeEmailError(err: unknown): string {
  const code = hasStringProp(err, "code") ? err.code : undefined;
  const responseCode = hasNumberProp(err, "responseCode") ? err.responseCode : undefined;

  switch (code) {
    case "EAUTH":
      return "Email sending isn't configured correctly on the server.";
    case "ECONNECTION":
    case "ETIMEDOUT":
    case "ESOCKET":
    case "EDNS":
      return "Couldn't reach the email server. Try again shortly.";
    case "EENVELOPE":
      return "That email address couldn't be delivered to.";
    case "EMESSAGE":
      return "This email couldn't be sent as written.";
  }

  if (responseCode === 421 || responseCode === 450 || responseCode === 429) {
    return "Too many emails sent right now — try again shortly.";
  }
  if (responseCode === 550 || responseCode === 551 || responseCode === 553) {
    return "That email address couldn't be delivered to.";
  }

  return "Couldn't send this email right now. Try again shortly.";
}

function hasStringProp<K extends string>(value: unknown, key: K): value is Record<K, string> {
  return typeof value === "object" && value !== null && key in value && typeof (value as Record<K, unknown>)[key] === "string";
}

function hasNumberProp<K extends string>(value: unknown, key: K): value is Record<K, number> {
  return typeof value === "object" && value !== null && key in value && typeof (value as Record<K, unknown>)[key] === "number";
}
