// Small list of common crawlers and link-preview fetchers. Not exhaustive:
// the goal is to keep obvious non-humans out of the counts, not to detect fraud.
const BOT_UA =
  /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|whatsapp|telegram|slackbot|discord|linkedinembed|pinterest|embedly|quora link|headlesschrome|lighthouse|pingdom|uptimerobot|vercel-screenshot/i;

export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  return !!userAgent && BOT_UA.test(userAgent);
}
