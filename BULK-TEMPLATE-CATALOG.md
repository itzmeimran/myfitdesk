# Bulk message template catalog — competitor reference (source app appears to be "DGYMBOOK")

Working doc, not app code. The user is sending screenshots of another gym-management app's
**"Select Template"** screen (the picker shown when composing a bulk WhatsApp/SMS reminder) so we
have a real reference to compare against / draw from for MyFitDesk's own Bulk Reminders feature
(`src/features/communications/`, `/dashboard/communications`, migration `0059`). MyFitDesk's
current bulk feature only has three built-in categories — Due / Expiring Soon / Expired — with an
owner-editable message per category (`bulk_message_templates`). This competitor screen instead
offers a **library of purpose-built templates** the owner picks from, each with its own credit
cost. Capturing each template's name, category, credit cost, and body text here as it's supplied so
nothing has to be re-read from screenshots later.

**Source app identity**: not stated on screen, but the "B_sales_feature" template body says
*"...Now Active On Your **DGYMBOOK** Account."* — so the reference app is (most likely) DGYMBOOK.

**Status**: 8 screenshots received and cataloged below (batch 1: 5 screenshots, batch 2: 3 more).
More incoming — this file will be updated as they arrive. Nothing has been built into MyFitDesk
from this yet; this is capture only.

---

## Templates captured so far

### General (implied top-level list, batch 1 screenshot 1 — no category header visible, likely still under "General" or an "All" view)

#### New Facility/Equipment Alert
- **Credits**: 5 / person
- **Description shown**: "A positive and exciting message template used to inform gym members
  about a newly introduced equipment, feature, or service at the gym."
- **Body**:
  ```
  Hi <Member Name>,
  Good news!

  OG Gym has introduced new <Facility> to improve your workouts.

  Team OG Gym
  Visit the gym and try it out now!
  ```
- **Placeholders**: `<Member Name>`, `<Facility>` (gym name "OG Gym" appears hardcoded in the
  preview — likely a stand-in for the connected gym's own name, same as MyFitDesk's `{gymName}`)

#### Fitness Challenge Announcement
- **Credits**: 5 / person
- **Description shown**: "A motivating and energetic message template used to invite gym members
  to participate in an upcoming challenge or competition."
- **Body**:
  ```
  Hi <Member Name>,

  Join our <Challenge> starting <Date>.
  Register at the reception.

  Team OG Gym,
  Exciting rewards await the winners!
  ```
- **Placeholders**: `<Member Name>`, `<Challenge>`, `<Date>`

#### Community Event
- **Credits**: 5 / person
- **Description shown**: "A warm and inviting message template used to inform gym members about
  an upcoming hosted event or special session at the gym."
- **Body** (full text from screenshot 3):
  ```
  Hi <Member Name>,

  We are hosting <Event> at OG Gym.
  Date: <Date>

  Join us for a fun and energetic session!
  ```
- **Placeholders**: `<Member Name>`, `<Event>`, `<Date>`

---

### "General" category (explicit header, screenshot 2)

#### New Class Announcement
- **Credits**: 5 / person
- **Description shown**: "A clean and informative message template used to notify gym members
  about the launch of a new fitness class."
- **Body**:
  ```
  Hi <Member Name>,

  We are introducing a new class at OG Gym

  Class: <Class>
  Time: <Time>

  Book your spot today.
  ```
- **Placeholders**: `<Member Name>`, `<Class>`, `<Time>`

#### Festival Wishes
- **Credits**: 5 / person
- **Description shown**: "Send personalized festival greetings to your gym members — celebrating
  every occasion with warmth, using their name, gym brand, and festival automatically filled in."
- **Body**:
  ```
  Hi <Member Name>,

  Team OG Gym wishes you and your family a very Happy <Festival Name>.
  May this occasion bring happiness, health, and positivity to your life.

  Team OG Gym
  Stay fit, stay healthy!
  ```
- **Placeholders**: `<Member Name>`, `<Festival Name>`

*(New Facility/Equipment Alert reappears at the bottom of this screenshot — same template as
above, list is evidently scrollable/repeating across sections, not a duplicate entry.)*

---

### "Alerts" category (explicit header, screenshot 3)

#### B_sales_feature — ⚠️ looks like a dev/test artifact, not a real member-facing template
- **Credits**: 1 / person (notably cheaper than every other template, another sign this isn't a
  normal content template)
- **Description shown**: "Dear User, the Sales Feature is now active on your **DGYMBOOK** account."
  — this reads like an internal product-announcement string (about DGYMBOOK itself, to the *gym
  owner*, not to gym *members*), not a template description.
- **Body**: empty/blank gray box — no preview text rendered at all.
- **Note**: this is the one entry that confirms the source app's name (DGYMBOOK) and is almost
  certainly a leftover internal/system template that leaked into the member-facing picker — worth
  flagging as "don't replicate this one" when this catalog is used as a build reference.

#### Gym Closed
- **Credits**: 5 / person
- **Description shown**: "Notify members instantly when your gym is closed, with the reason and
  gym name filled in automatically."
- **Body**:
  ```
  Hi <Member Name>,

  Due to <Reason>, OG Gym will remain closed today.
  We will inform you once the gym reopens.

  Team OG Gym.
  Thank you for your cooperation.
  ```
- **Placeholders**: `<Member Name>`, `<Reason>`

---

### (category header not yet seen — screenshot 4 continues mid-list)

#### Gym Closed With Reopening Date
- **Credits**: 5 / person
- **Description shown**: "A simple, professional email/message template used to notify gym members
  about a temporary closure with reopening date."
- **Body**:
  ```
  Hi <Member Name>,
  Please note that OG Gym will remain closed on <Close Date> due to <Reason>.
  We will resume regular operations from <Open Date>.
  Team OG Gym,
  Thank you for your understanding.
  ```
- **Placeholders**: `<Member Name>`, `<Close Date>`, `<Reason>`, `<Open Date>`
- **Note**: overlaps heavily with "Gym Closed" above — this is the version with a known reopening
  date, that one is same-day/indefinite.

#### Gym Timing Change
- **Credits**: 5 / person
- **Description shown**: "A short, professional message template used to inform gym members about
  updated operating hours."
- **Body**:
  ```
  Hi <Member Name>,

  Please note that the gym timings have changed.

  New Timings: <Start Time> to <End Time>
  Effective From: <Date>

  Team OG Gym
  Thank you for your understanding.
  ```
- **Placeholders**: `<Member Name>`, `<Start Time>`, `<End Time>`, `<Date>`

#### Gym Timing Change Due To Event
- **Credits**: 2 / person (cheaper than the plain timing-change template above)
- **Description shown**: "A brief, professional message template used to inform gym members about
  temporary changes to operating hours due to a specific event or occasion."
- **Body** (full text, screenshot 5):
  ```
  Hi <Member Name>,

  Due to <Event Name>, OG Gym will operate with special timings.

  New Timings: <Timings>

  Team OG Gym,
  Thank you for your understanding.
  ```
- **Placeholders**: `<Member Name>`, `<Event Name>`, `<Timings>`

---

### Continuing list (screenshot 5)

#### Important Notice — ⚠️ description text looks like a leaked prompt/spec, not real copy
- **Credits**: 5 / person
- **Description shown** (verbatim, truncated on screen with "..."): *"Here's a description for
  this template: Gym general important notice template. A flexible, professional message template
  used to communicate any important announcement or up…"* — the "Here's a description for this
  template:" prefix and the template's own generic name repeated inside its own description reads
  like an AI-generation prompt/response that was saved directly as the shown description, i.e. a
  content-authoring bug in the source app, not intentional copy.
- **Body**:
  ```
  Hi <Member Name>,

  Important notice from OG Gym:

  <Notice>

  Thank you,
  Team OG Gym,
  Please stay updated with further announcements.
  ```
- **Placeholders**: `<Member Name>`, `<Notice>`

#### PAR-Q Form Share SMS
- **Credits**: 5 / person
- **Description shown**: "WhatsApp/SMS template for sharing a member's PAR-Q form link"
- **Body** (full text, batch 2 screenshot 1):
  ```
  Hello <Member Name>,

  Please fill and sign your PAR-Q form for OG Gym using this link: <Link>

  Thank you!
  ```
- **Placeholders**: `<Member Name>`, `<Link>`
- **Note**: PAR-Q (Physical Activity Readiness Questionnaire) is a health-screening form concept
  MyFitDesk doesn't currently have any equivalent of at all (no forms/questionnaire feature exists
  in this app today).

---

### "Promotions" category (explicit header, batch 2 screenshot 1)

#### Gym Experience Feedback Survey
- **Credits**: 5 / person
- **Description shown** (truncated on screen with "..."): "Sends a personalized survey invitation
  to gym members, asking them to complete a 1-minute feedback form. Includes the member's name, a
  brief message prompt, and two link/CTA placeholders dir…"
- **Body** (the one template seen so far with emoji baked into the copy):
  ```
  🏆 Dear <Member Name>,
  We're improving your gym experience 💪
  Please take 1-minute survey and share your feedback 🙌
  👉 <Tagline>
  🔗 Fill here: <Link>
  Thank you
  ```
- **Placeholders**: `<Member Name>`, `<Tagline>`, `<Link>`
- **Note**: the description promises "two link/CTA placeholders" but the body only has one
  `<Link>` (plus `<Tagline>`, which isn't a link/CTA) — either the description is slightly wrong,
  or there's a second link placeholder the on-screen truncation is hiding.

#### Referral Discount
- **Credits**: 5 / person
- **Description shown**: "A friendly and motivating message template used to encourage existing
  gym members to refer or invite their friends, benefiting both parties."
- **Body** (full text, batch 2 screenshot 2):
  ```
  Hi <Member Name>,

  Invite your friends to OG Gym and both of you can enjoy <Offer Details>.

  Bring your workout partner today!
  ```
- **Placeholders**: `<Member Name>`, `<Offer Details>`

#### Discount On Item
- **Credits**: 5 / person
- **Description shown**: "A sharp, urgency-driven message template used to promote a limited-time
  discount on a specific product or service offered at the gym."
- **Body**:
  ```
  Hi <Member Name>,

  Special discount on <Item Name> at OG Gym.

  Offer: <Offer Details>

  Limited time only. Contact us now!
  ```
- **Placeholders**: `<Member Name>`, `<Item Name>`, `<Offer Details>`
- **Note**: this is where the "Discount On Item" template would map onto MyFitDesk's Inventory
  module (`src/features/inventory/`) if this ever gets built — it's the one promotional template
  that references a sellable product/service rather than a gym-wide offer.

#### Discount For Special Occasion
- **Credits**: 5 / person
- **Description shown**: "A vibrant, engaging message template used to promote special offers or
  deals tied to a specific occasion or celebration at the gym."
- **Body** (full text, batch 2 screenshot 3):
  ```
  Hi <Member Name>,

  Celebrate <Occasion> with a special offer at OG Gym.

  <Offer Details>

  Limited time only! Contact us to know more.
  ```
- **Placeholders**: `<Member Name>`, `<Occasion>`, `<Offer Details>`
- **Note**: near-duplicate shape of "Discount On Item" and "Referral Discount" — three separate
  promotional templates all built around the same `<Offer Details>` placeholder, differing mainly
  in what triggers the discount (an item, a referral, an occasion).

---

### "Other" category (explicit header, batch 2 screenshot 3)

#### Server Maintenance Notice — ⚠️ second dev/test-artifact-looking template
- **Credits**: 1 / person (same low cost as `B_sales_feature`, another sign this isn't real
  member-facing content)
- **Description shown**: "Server Maintenance Notice" — identical to the title, i.e. no real
  description was ever written for it, same pattern as `B_sales_feature`.
- **Body**: empty/blank gray box — no preview text rendered, same as `B_sales_feature`.
- **Note**: this is the second template with an empty body + 1-credit cost + a description that's
  just its own title restated. Between this and `B_sales_feature`, "Other"/"Alerts" category
  entries with an empty preview + 1 credit look like a recognizable pattern for internal/system
  templates that leaked into the member-facing picker — worth treating any future entry matching
  that shape (empty body, 1 credit, description = title) the same way: don't replicate it.

---

## Running observations (for whoever eventually uses this to extend MyFitDesk's Bulk Reminders)

- **Credit cost varies per template** (1 / 2 / 5 seen so far) — not a flat rate. MyFitDesk's own
  WhatsApp credit system (migration `0062`) already has a configurable per-*category* cost
  (`whatsapp_credit_rates`: utility/marketing/authentication), so a per-*template* cost would be a
  finer grain than what exists today.
- **Every template follows the same shape**: `Hi <Member Name>,` opener → body with 1–4
  placeholders → `Team OG Gym` sign-off → one closing line. A shared layout function (mirroring how
  `src/features/email/templates.ts`'s `layout()` is one shared shell) would be the natural way to
  port this pattern rather than hand-writing each one.
  - **"OG Gym" is the specific demo gym's own name baked into the preview text** — in a real send
    this is presumably substituted with the connected gym's real name, the same way MyFitDesk's
    own `gymInfo`/`{gymName}` substitution already works in its email templates.
- **Categories seen so far**: (unlabeled/General), General, Alerts, (unlabeled section covering
  Gym Closed/Timing templates), Promotions, Other. Six sections total; full list still not
  confirmed as complete — there could be more past "Other".
- **Three likely bugs/artifacts in the source app**, noted so we don't copy them by accident. All
  three share a fingerprint — **empty body preview + 1 credit/person + a thin/self-referential
  description** — which is now a reliable enough pattern to flag any future entry matching it the
  same way without needing a new note each time:
  1. `B_sales_feature` (Alerts) — an internal-sounding announcement about "the Sales Feature," 1
     credit, empty body preview, description is a product-announcement string to the gym *owner*
     about DGYMBOOK itself, not member copy.
  2. `Server Maintenance Notice` (Other) — same 1-credit/empty-body shape, description is just the
     template's own title restated.
  3. `Important Notice` (unlabeled section) — 5 credits with real body content, but its
     description field contains what looks like a raw prompt-and-response string rather than
     authored marketing copy. Doesn't match the empty-body pattern, but same "content-authoring
     bug leaked into the picker" family.
- **Promotions is the first category that's explicitly commercial** (referrals, item discounts,
  occasion discounts, a feedback survey) rather than operational/informational — worth keeping
  distinct from Alerts/General if this is ever built into MyFitDesk, since a gym owner may want
  promotional sends gated differently (e.g. marketing-category credit cost, per `0062`'s
  `whatsapp_credit_rates`) from operational notices like Gym Closed.
- **One template uses emoji directly in the body copy** (`Gym Experience Feedback Survey`:
  🏆💪🙌👉🔗) — every other template so far is plain text. Worth deciding deliberately, not
  accidentally, whether MyFitDesk's own templates should ever include emoji.

## Templates not yet captured

- Anything past "Other" / `Server Maintenance Notice` in the list (screen cut off there).
- Full category list/headers — six sections confirmed (General ×2 views, Alerts, unlabeled
  Gym-Closed/Timing section, Promotions, Other); unconfirmed whether this is the complete set.

**Screenshot capture is done — the user has confirmed no more are coming.** Everything below is
the build plan for turning this catalog into a real MyFitDesk feature.

---

## Build plan — a Bulk Message Template Library

### Where this sits relative to what exists today
MyFitDesk's Bulk Reminders (`src/features/communications/`, `/dashboard/communications`, migration
`0059`) is **status-driven**: 3 fixed categories (Due / Expiring Soon / Expired), one message per
category, audience = members computed from membership status. This catalog's 13 usable templates
are **content-driven**: pick a template from a library, audience isn't tied to membership status at
all (a Festival Wishes or Gym Closed message goes to everyone; a Referral Discount might go to a
manually chosen list). This is a new, broader feature built *alongside* Bulk Reminders, reusing its
plumbing (credit consumption, the `whatsapp_messages` queue, `bulk_communication_runs`/`_recipients`
as the audit trail) rather than replacing it.

### Phase 1 — Template library data model (pure code, no external dependency)
- New migration (next number: **`0071`**): `message_templates` table — `id`, `category`, `name`,
  `description`, `body` (with `{{placeholder}}` syntax matching `renderBulkMessage()`), `channel`
  (`sms` | `whatsapp` | `both`), `credit_cost`, `is_active`. Org-scoped like everything else, with a
  seed of the 13 usable templates below as system defaults an owner can view (edit, if we allow it —
  open question).
- Extend `renderBulkMessage()`'s placeholder set: today it only knows `member_name`/`gym_name`/
  `branch_name`/`expiry_date`/`plan_name`. These templates need `link`, `offer_details`, `occasion`,
  `item_name`, `tagline`, `event_name`/`event`, `date`/`close_date`/`open_date`, `reason`,
  `start_time`/`end_time`, `timings`, `class`, `time`, `challenge`, `festival_name`, `notice`. Most
  of these have no real data source in this schema yet (e.g. `<Offer Details>`, `<Notice>`) — they'd
  be free-text fields the owner fills in at send time, not auto-populated like `expiry_date` is.
- New picker UI (e.g. `/dashboard/communications/templates`): browse by category, preview with
  placeholders filled from sample data, select → hands off into the existing send flow.

### Phase 2 — Audience selection beyond membership status
The harder, genuinely new piece: today's audience is always "members whose status is X." A template
like Festival Wishes or Gym Closed needs "everyone," and Referral Discount/Discount On Item plausibly
need a manual pick. Needs a new audience-selection step (All active members / by branch / manual
multi-select reusing the existing member search), independent of `deriveBulkReminderCategory()`.

### Phase 3 — Real delivery (blocked on external approvals, not code)
- **WhatsApp**: every template needs its own **Meta-approved WhatsApp template** in the connected
  gym's own WABA before it can send outside the 24h session window — same rule already documented
  for `membership_expiry` etc. (`src/features/whatsapp/templates.ts`). This is a per-gym, per-
  template approval process in Meta's WhatsApp Manager; no code can do it. Until approved, a
  library template shows "hasn't been approved yet," same as today's unapproved-template error path.
- **SMS (MSG91)**: same shape — each template needs a DLT-approved MSG91 template id. Currently only
  3 template-id env vars exist (renewal/expiring/expired); this would need one per library template
  or a generic free-text-not-allowed workaround.
- Realistically: ship Phase 1+2 first (library browsing, audience picking, in-app preview), and gate
  actual sending per-template on whether that template has an approved provider mapping — same
  "not configured" degrade-gracefully pattern used everywhere else in this app (WhatsApp/email/SMS
  all already do this).

### Credit cost
Store `credit_cost` directly on `message_templates` (matches what the reference screen shows: 1/2/5
vary per template) rather than trying to force it through the existing category-level
`whatsapp_credit_rates` (utility/marketing/authentication) — that's a coarser grouping for
Meta's own three categories, not a per-template price list.

### Templates to seed (13 of 15 captured; excludes the 2 dev artifacts)
General/Alerts/unlabeled: New Facility/Equipment Alert, Fitness Challenge Announcement, Community
Event, New Class Announcement, Festival Wishes, Gym Closed, Gym Closed With Reopening Date, Gym
Timing Change, Gym Timing Change Due To Event, Important Notice, PAR-Q Form Share SMS.
Promotions: Gym Experience Feedback Survey, Referral Discount, Discount On Item, Discount For
Special Occasion.
**Excluded**: `B_sales_feature`, `Server Maintenance Notice` — both fit the dev-artifact fingerprint
documented above (empty body, 1 credit, self-referential/internal description).

### Open decisions for the owner (before writing any code)
1. **Which phase to build first** — Phase 1+2 (library + audience picker, no real sends) is fully
   buildable now; Phase 3 needs Meta/MSG91 template approval started in parallel, which takes days.
2. **PAR-Q Form Share SMS has no real feature behind it** — MyFitDesk has no health-screening form
   builder today, so `<Link>` would need to point at an external form (Google Form?) with nothing
   in-app generating or storing it. Build it as "paste your own link" only, or skip it for now?
3. **Should templates be owner-editable**, like the existing `bulk_message_templates` category
   overrides, or fixed system content?
4. **Emoji in body copy** (`Gym Experience Feedback Survey`) — match MyFitDesk's plainer tone, or
   allow it per-template?
5. **Real credit pricing** — copy the reference app's 1/2/5 numbers, or set MyFitDesk's own?

### Not started
Nothing from this plan has been built yet — this section is a spec, not a status tracker for
in-progress work. Update it (or split it into its own migration/feature section once work begins,
mirroring how `MEMBERSHIP-PAYMENT-RENEWAL.md` and `WHATSAPP-INTEGRATION.md` are separate working
docs) rather than treating this catalog file as the permanent home for build progress.
