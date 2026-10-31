/**
 * A tiny in-memory stand-in for the PostgREST query builder, enough for the
 * payment/renewal server modules to run against.
 *
 * Not a Postgres emulator, and not pretending to be one: it supports the
 * exact operations those modules use (eq / in / is / lte / gte / not /
 * select / insert / update / delete / single / maybeSingle, plus rpc), and
 * it enforces the one database constraint whose behaviour the code actually
 * depends on — `no_overlapping_terms`, returned as a real 23P01 error. Every
 * other constraint stays a database concern this cannot re-implement.
 *
 * It exists because the environment these tests run in has no egress to
 * Supabase. It proves the *logic* — ordering, compensation, idempotency,
 * what gets written and what deliberately does not — never the SQL.
 */

const LIVE = ["active", "frozen"];

/** The id this stand-in uses for a gym's auto-created "General" plan group.
 * Deterministic rather than generated, so a fixture written before Groups
 * existed and a freshly resolved group agree without the test having to
 * thread an id through. */
function defaultGroupId(organizationId) {
  return `general-${organizationId ?? "unknown"}`;
}

function overlaps(a, b) {
  return a.start_date <= b.end_date && b.start_date <= a.end_date;
}

class Result {
  constructor(rows, error = null, count = null) {
    this.rows = rows;
    this.error = error;
    this.count = count;
  }
}

class Query {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.filters = [];
    this.mode = "select";
    this.payload = null;
  }

  #push(fn) {
    this.filters.push(fn);
    return this;
  }

  eq(column, value) {
    return this.#push((row) => row[column] === value);
  }
  neq(column, value) {
    return this.#push((row) => row[column] !== value);
  }
  in(column, values) {
    return this.#push((row) => values.includes(row[column]));
  }
  is(column, value) {
    return this.#push((row) => (value === null ? row[column] == null : row[column] === value));
  }
  not(column, operator, value) {
    if (operator === "is" && value === null) return this.#push((row) => row[column] != null);
    if (operator === "in" && typeof value === "string" && /^\([^()]*\)$/.test(value)) {
      const excluded = value.slice(1, -1).split(",").map((item) => item.trim().replace(/^"|"$/g, ""));
      return this.#push((row) => row[column] != null && !excluded.includes(String(row[column])));
    }
    throw new Error(`fake-supabase: unsupported not(${operator})`);
  }
  /** PostgREST's `.or("a.is.null,b.lte.<iso>")` — matches a row if ANY of
   * the comma-separated `column.op.value` clauses is true. Enough for the
   * WhatsApp queue worker's claimable-rows scan (is/lte). */
  or(filterString) {
    const clauses = filterString.split(",").map((clause) => {
      const [column, op, ...rest] = clause.split(".");
      return { column, op, value: rest.join(".") };
    });
    return this.#push((row) =>
      clauses.some(({ column, op, value }) => {
        if (op === "is") return value === "null" ? row[column] == null : row[column] === value;
        if (op === "lte") return row[column] != null && row[column] <= value;
        if (op === "eq") return row[column] === value;
        throw new Error(`fake-supabase: unsupported or() op "${op}"`);
      }),
    );
  }
  lte(column, value) {
    return this.#push((row) => row[column] <= value);
  }
  gte(column, value) {
    return this.#push((row) => row[column] >= value);
  }
  gt(column, value) {
    return this.#push((row) => row[column] != null && row[column] > value);
  }
  lt(column, value) {
    return this.#push((row) => row[column] != null && row[column] < value);
  }
  /** Real ordering (stable, nulls last). It was a no-op, which made any
   * "the latest row wins" assertion pass or fail on insertion order alone. */
  order(column, options) {
    (this.orderBy ??= []).push({ column, ascending: options?.ascending !== false });
    return this;
  }
  limit(n) {
    this.limitCount = n;
    return this;
  }
  range(from, to) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }
  select(_columns, options) {
    // PostgREST's `{ count: "exact", head: true }` — used by the reminder
    // budget to ask "how many messages are already queued for this gym?"
    // without pulling the rows. Modelled here so that budget arithmetic is
    // actually exercised rather than silently reading undefined.
    if (options?.count) this.countMode = options.count;
    if (options?.head) this.headOnly = true;
    return this;
  }

  insert(values) {
    this.mode = "insert";
    this.payload = values;
    return this;
  }
  update(values) {
    this.mode = "update";
    this.payload = values;
    return this;
  }
  delete() {
    this.mode = "delete";
    return this;
  }

  #matching() {
    const rows = this.db.tables[this.table] ?? [];
    return rows.filter((row) => this.filters.every((f) => f(row)));
  }

  #run() {
    const table = (this.db.tables[this.table] ??= []);

    if (this.mode === "insert") {
      const failure = this.db.failNextInsert[this.table];
      if (failure) {
        delete this.db.failNextInsert[this.table];
        return new Result(null, failure);
      }
      const row = {
        id: this.db.nextId(this.table),
        created_at: new Date().toISOString(),
        ...this.payload,
      };
      if (this.table === "payments") {
        // A real payments row always has this column; the insert in
        // record-payment-core.ts deliberately omits it (audit M-1 — a
        // number is attached only after the row exists, never at insert
        // time), and Postgres reads an omitted nullable column back as
        // null, not undefined. Match that here rather than in app code.
        row.invoice_number ??= null;
      }
      if (this.table === "whatsapp_messages") {
        // Column defaults the real table declares (migrations 0006/0062).
        // Without these an inserted row reads `attempts: undefined`, and the
        // queue worker's `attempts === 0` first-attempt check — the one that
        // decides whether to charge a credit — silently never matches.
        row.direction ??= "outbound";
        row.message_type ??= "template";
        row.status ??= "queued";
        row.category ??= "utility";
        row.origin ??= "single";
        row.attempts ??= 0;
        row.max_attempts ??= 5;
        row.credits_used ??= 0;
      }
      if (
        this.table === "whatsapp_messages" &&
        row.origin === "cron_reminder" &&
        row.reminder_due_date != null &&
        row.subscription_id != null
      ) {
        // Mirrors whatsapp_messages_reminder_dedupe_uq (migration 0069):
        // (organization_id, subscription_id, template_name,
        //  reminder_due_date, reminder_offset_days)
        // where origin='cron_reminder' and status <> 'skipped'.
        // This is the entire "a duplicate cron run must not double-send"
        // guarantee. The offset is part of it so the 3-day ladder is three
        // distinct messages; the status exclusion is what lets a reminder
        // skipped for want of credits be legitimately re-created later.
        const clash = table.find(
          (existing) =>
            existing.origin === "cron_reminder" &&
            existing.status !== "skipped" &&
            existing.organization_id === row.organization_id &&
            existing.subscription_id === row.subscription_id &&
            existing.template_name === row.template_name &&
            existing.reminder_due_date === row.reminder_due_date &&
            existing.reminder_offset_days === row.reminder_offset_days,
        );
        if (clash) {
          return new Result(null, {
            code: "23505",
            message: 'duplicate key value violates unique constraint "whatsapp_messages_reminder_dedupe_uq"',
          });
        }
      }
      if (this.table === "whatsapp_messages" && row.origin === "auto_receipt" && row.payment_id != null) {
        // Mirrors whatsapp_messages_auto_receipt_uq (migration 0069):
        // one automatic receipt per payment, whatever combination of
        // recordPayment / confirmPayment / the gateway webhook / a Razorpay
        // double event / a post-deploy retry tries to create one.
        const clash = table.find(
          (existing) =>
            existing.origin === "auto_receipt" &&
            existing.status !== "skipped" &&
            existing.organization_id === row.organization_id &&
            existing.payment_id === row.payment_id,
        );
        if (clash) {
          return new Result(null, {
            code: "23505",
            message: 'duplicate key value violates unique constraint "whatsapp_messages_auto_receipt_uq"',
          });
        }
      }
      if (this.table === "whatsapp_messages" && row.origin === "auto_invoice" && row.invoice_id != null) {
        // Mirrors whatsapp_messages_auto_invoice_uq (migration 0111): one
        // automatic WhatsApp invoice per product-sale invoice, however many
        // times the sale path or a retry tries to create one.
        const clash = table.find(
          (existing) =>
            existing.origin === "auto_invoice" &&
            existing.status !== "skipped" &&
            existing.organization_id === row.organization_id &&
            existing.invoice_id === row.invoice_id,
        );
        if (clash) {
          return new Result(null, {
            code: "23505",
            message: 'duplicate key value violates unique constraint "whatsapp_messages_auto_invoice_uq"',
          });
        }
      }
      if (this.table === "whatsapp_messages" && row.origin === "auto_welcome" && row.member_id != null) {
        // Mirrors whatsapp_messages_auto_welcome_uq (migration 0158): a
        // member can receive this lifecycle message once, full stop. Unlike
        // reminders, a skipped welcome is not re-created by a renewal.
        const clash = table.find(
          (existing) =>
            existing.origin === "auto_welcome" &&
            existing.organization_id === row.organization_id &&
            existing.member_id === row.member_id,
        );
        if (clash) {
          return new Result(null, {
            code: "23505",
            message: 'duplicate key value violates unique constraint "whatsapp_messages_auto_welcome_uq"',
          });
        }
      }
      if (this.table === "member_subscriptions") {
        row.status ??= "active";
        // Since migration 0067 a term belongs to a plan group, and
        // `no_overlapping_terms` is scoped to (member_id, group_id) — that
        // scoping is the entire "hold Main Gym and Zumba at once" unlock, so
        // a member-wide check here would reject perfectly legal concurrent
        // enrolments. Fixtures that predate Groups get the org's own default
        // group, matching what resolve_plan_group_id below hands out, so both
        // sides agree on which group a term is in.
        row.group_id ??= defaultGroupId(row.organization_id);
        const clash = table.find(
          (existing) =>
            existing.member_id === row.member_id &&
            (existing.group_id ?? defaultGroupId(existing.organization_id)) === row.group_id &&
            existing.deleted_at == null &&
            LIVE.includes(existing.status) &&
            LIVE.includes(row.status) &&
            overlaps(existing, row),
        );
        if (clash) {
          return new Result(null, {
            code: "23P01",
            message: 'conflicting key value violates exclusion constraint "no_overlapping_terms"',
          });
        }
      }
      table.push(row);
      this.db.log.push({ op: "insert", table: this.table, row });
      return new Result([row]);
    }

    if (this.mode === "update") {
      const failure = this.db.failNextUpdate[this.table];
      if (failure) {
        delete this.db.failNextUpdate[this.table];
        return new Result(null, failure);
      }
      // **Real PostgREST IGNORES `limit` on an UPDATE.** Measured on this
      // project: a claim asking for 2 of 5 rows updated all 5, with and
      // without an `order` (see migration 0063's header, and 0072's).
      //
      // This used to slice by `limitCount` here, with a comment asserting the
      // opposite — so the harness modelled a PostgREST that doesn't exist and
      // would have certified a bounded-claim UPDATE as correct. That is
      // precisely the bug 0072 fixed in the bulk-reminder sender, and the
      // reason no test caught it for as long as it shipped. A bounded claim
      // needs a Postgres function with FOR UPDATE SKIP LOCKED; if you find
      // yourself wanting this slice back, you are about to write that bug.
      //
      // `limit` is still honoured on the returned representation, which is the
      // other half of why the real bug was invisible: the caller's array looks
      // correctly bounded while far more rows were actually written.
      const affected = this.#matching();
      for (const row of affected) Object.assign(row, this.payload);
      this.db.log.push({ op: "update", table: this.table, count: affected.length, values: this.payload });
      const returned = this.limitCount != null ? affected.slice(0, this.limitCount) : affected;
      return new Result(returned);
    }

    if (this.mode === "delete") {
      const rows = this.#matching();
      this.db.tables[this.table] = table.filter((row) => !rows.includes(row));
      this.db.log.push({ op: "delete", table: this.table, count: rows.length });
      return new Result(rows);
    }

    let rows = this.#matching();
    if (this.orderBy?.length) {
      rows = [...rows].sort((a, b) => {
        for (const { column, ascending } of this.orderBy) {
          const x = a[column];
          const y = b[column];
          if (x === y) continue;
          if (x == null) return 1;
          if (y == null) return -1;
          return (x < y ? -1 : 1) * (ascending ? 1 : -1);
        }
        return 0;
      });
    }
    const count = rows.length;
    if (this.limitCount != null) rows = rows.slice(0, this.limitCount);
    if (this.rangeFrom != null) rows = rows.slice(this.rangeFrom, this.rangeTo + 1);
    return new Result(rows, null, count);
  }

  maybeSingle() {
    const result = this.#run();
    if (result.error) return Promise.resolve({ data: null, error: result.error });
    return Promise.resolve({ data: result.rows[0] ?? null, error: null });
  }

  single() {
    const result = this.#run();
    if (result.error) return Promise.resolve({ data: null, error: result.error });
    if (result.rows.length !== 1) {
      return Promise.resolve({
        data: null,
        error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
      });
    }
    return Promise.resolve({ data: result.rows[0], error: null });
  }

  then(onFulfilled, onRejected) {
    const result = this.#run();
    const settled = result.error
      ? { data: null, error: result.error, count: null }
      : {
          data: this.headOnly ? null : result.rows,
          error: null,
          count: this.countMode ? (result.count ?? result.rows?.length ?? 0) : null,
        };
    return Promise.resolve(settled).then(onFulfilled, onRejected);
  }
}

export function createFakeSupabase(seed = {}) {
  const db = {
    tables: {
      organizations: [],
      branches: [],
      members: [],
      membership_plans: [],
      member_subscriptions: [],
      payments: [],
      notifications: [],
      email_log: [],
      ...structuredClone(seed),
    },
    counters: {},
    log: [],
    failNextInsert: {},
    failNextUpdate: {},
    rpcResults: {},
    nextId(table) {
      db.counters[table] = (db.counters[table] ?? 0) + 1;
      return `${table}-${db.counters[table]}`;
    },
  };

  // Seeded rows bypass the insert path, so apply the one default that path
  // would have given them. Membership terms written before Groups (0067)
  // existed carry no group_id, and both the renewal placement and the
  // exclusion constraint are group-scoped now — without this a seeded term
  // is invisible to the very placement logic meant to chain onto it.
  for (const sub of db.tables.member_subscriptions ?? []) {
    sub.group_id ??= defaultGroupId(sub.organization_id);
  }

  return {
    db,
    from(table) {
      return new Query(db, table);
    },
    async rpc(name, args) {
      db.log.push({ op: "rpc", name, args });
      if (name in db.rpcResults) {
        const value = db.rpcResults[name];
        return typeof value === "function" ? { data: value(args), error: null } : { data: value, error: null };
      }
      if (name === "recent_duplicate_payment_exists") return { data: false, error: null };
      if (name === "next_invoice_number") {
        db.counters.invoice = (db.counters.invoice ?? 0) + 1;
        return {
          data: `${args.p_prefix}-2026-${String(db.counters.invoice).padStart(4, "0")}`,
          error: null,
        };
      }
      // Mirrors migration 0047's attach_invoice_number(p_payment_id, p_prefix):
      // allocate-and-write in one call, idempotent, and null for a payment
      // that is not succeeded — same contract as the real SECURITY DEFINER
      // function, so a test exercising the real code path (audit M-1) gets
      // the same behaviour a live database would give it.
      if (name === "attach_invoice_number") {
        const payment = (db.tables.payments ?? []).find((p) => p.id === args.p_payment_id);
        if (!payment) return { data: null, error: null };
        if (payment.status !== "succeeded") return { data: null, error: null };
        if (payment.invoice_number) return { data: payment.invoice_number, error: null };
        db.counters.invoice = (db.counters.invoice ?? 0) + 1;
        const invoiceNumber = `${args.p_prefix}-2026-${String(db.counters.invoice).padStart(4, "0")}`;
        payment.invoice_number = invoiceNumber;
        return { data: invoiceNumber, error: null };
      }
      // Mirrors migration 0056's sell_membership_write(...): cancel the
      // superseded terms and insert the new one as one call, so a caller
      // whose insert would violate no_overlapping_terms sees the cancel
      // rolled back too — real Postgres does this automatically because
      // both statements run inside the one function call; this mock has to
      // reproduce that by hand since it has no real transaction to rely on.
      if (name === "sell_membership_write") {
        const table = (db.tables.member_subscriptions ??= []);
        const supersededIds = args.p_superseded_ids ?? [];
        let restore = [];

        if (supersededIds.length > 0) {
          const matched = table.filter(
            (row) =>
              supersededIds.includes(row.id) &&
              row.organization_id === args.p_organization_id &&
              row.member_id === args.p_member_id &&
              LIVE.includes(row.status),
          );
          if (matched.length !== supersededIds.length) {
            return {
              data: null,
              error: { code: "P0002", message: "membership changed since it was last checked" },
            };
          }
          restore = matched.map((row) => ({ row, priorStatus: row.status }));
          for (const row of matched) row.status = "cancelled";
        }

        const newRow = {
          organization_id: args.p_organization_id,
          member_id: args.p_member_id,
          branch_id: args.p_branch_id,
          plan_id: args.p_plan_id,
          plan_name_snapshot: args.p_plan_name_snapshot,
          start_date: args.p_start_date,
          end_date: args.p_end_date,
          status: "active",
          agreed_price_minor: args.p_agreed_price_minor,
          list_price_minor: args.p_list_price_minor,
          currency: args.p_currency,
          price_override_reason: args.p_price_override_reason,
          trainer_id: args.p_trainer_id,
          // 0067 added p_group_id to this function and group_id to the row.
          // Dropping it here left every term written through the RPC
          // group-less, so the next renewal's (group-scoped) placement could
          // not see it and chained from today instead — straight into an
          // overlap with the term it should have followed.
          group_id: args.p_group_id ?? defaultGroupId(args.p_organization_id),
        };

        const clash = table.find(
          (existing) =>
            existing.member_id === newRow.member_id &&
            (existing.group_id ?? defaultGroupId(existing.organization_id)) === newRow.group_id &&
            existing.deleted_at == null &&
            LIVE.includes(existing.status) &&
            overlaps(existing, newRow),
        );
        if (clash) {
          for (const { row, priorStatus } of restore) row.status = priorStatus;
          return {
            data: null,
            error: {
              code: "23P01",
              message: 'conflicting key value violates exclusion constraint "no_overlapping_terms"',
            },
          };
        }

        const row = { id: db.nextId("member_subscriptions"), created_at: new Date().toISOString(), ...newRow };
        table.push(row);
        db.log.push({ op: "insert", table: "member_subscriptions", row });
        return { data: row.id, error: null };
      }
      // Mirrors migration 0099's consume_whatsapp_credits: race-safe (this
      // mock is single-threaded, so "race-safe" here means "idempotent
      // regardless of call order/count") and replay-safe — a second
      // consumption attempt for a message with an outstanding debit is a
      // no-op. A refunded message can reserve credits again on manual retry.
      if (name === "consume_whatsapp_credits") {
        const RATES = { utility: 1, marketing: 3, authentication: 1 };
        const cost = RATES[args.p_category] ?? 1;
        const balances = (db.tables.whatsapp_credit_balances ??= []);
        let balance = balances.find((b) => b.organization_id === args.p_organization_id);
        if (!balance) {
          balance = { organization_id: args.p_organization_id, balance: 0, purchased_total: 0, used_total: 0 };
          balances.push(balance);
        }
        const txns = (db.tables.whatsapp_credit_transactions ??= []);
        const already = txns.find((t) => t.message_id === args.p_message_id && t.reason === "consumption"
          && !txns.some((refund) => refund.refunded_transaction_id === t.id));
        if (already) return { data: balance.balance, error: null };

        if (balance.balance < cost) {
          return { data: null, error: { code: "P0001", message: "Insufficient WhatsApp credits." } };
        }
        balance.balance -= cost;
        balance.used_total += cost;
        txns.push({
          id: db.nextId("whatsapp_credit_transactions"),
          organization_id: args.p_organization_id,
          delta: -cost,
          reason: "consumption",
          message_id: args.p_message_id,
          balance_after: balance.balance,
          created_at: new Date().toISOString(),
        });
        return { data: balance.balance, error: null };
      }
      // Mirrors public.resolve_plan_group_id (migration 0067): return the
      // plan's own group when it has one, otherwise get-or-create the gym's
      // "General" default. Without this the whole sell/renew path fails with
      // "Couldn't resolve this plan's group." — which is what left this
      // suite red after 0067 landed, since a missing RPC here returns
      // undefined rather than raising.
      if (name === "resolve_plan_group_id") {
        if (args.p_group_id) return { data: args.p_group_id, error: null };
        const groups = (db.tables.plan_groups ??= []);
        const id = defaultGroupId(args.p_organization_id);
        if (!groups.some((g) => g.id === id)) {
          groups.push({ id, organization_id: args.p_organization_id, gym_id: args.p_gym_id, name: "General" });
        }
        return { data: id, error: null };
      }
      if (name === "purchase_whatsapp_credits") {
        if (!args.p_amount || args.p_amount <= 0) {
          return { data: null, error: { code: "22023", message: "Amount must be a positive number of credits." } };
        }
        const balances = (db.tables.whatsapp_credit_balances ??= []);
        let balance = balances.find((b) => b.organization_id === args.p_organization_id);
        if (!balance) {
          balance = { organization_id: args.p_organization_id, balance: 0, purchased_total: 0, used_total: 0 };
          balances.push(balance);
        }
        balance.balance += args.p_amount;
        balance.purchased_total += args.p_amount;
        return { data: balance.balance, error: null };
      }
      // Mirrors migration 0063's claim_whatsapp_queue_batch. This exists as
      // an RPC precisely because the query-level claim it replaced did NOT
      // work in production: PostgREST ignores `limit` on an UPDATE, so the
      // old claim took the entire backlog every time. This mock's own
      // UPDATE builder *does* honour limit, which is why the suite passed
      // against it while the real API failed — so the claim is modelled
      // here as its own operation rather than left to that builder.
      if (name === "claim_whatsapp_queue_batch") {
        const batchSize = args.p_batch_size ?? 20;
        const staleMinutes = args.p_stale_lock_minutes ?? 15;
        if (batchSize <= 0 || batchSize > 500) {
          return { data: null, error: { code: "22023", message: "Batch size must be between 1 and 500." } };
        }
        const now = Date.now();
        const staleBefore = now - staleMinutes * 60 * 1000;
        const rows = (db.tables.whatsapp_messages ?? [])
          .filter((m) => m.direction !== "inbound")
          .filter((m) => {
            if (m.status === "queued") {
              return !m.next_attempt_at || Date.parse(m.next_attempt_at) <= now;
            }
            // Recover rows abandoned in 'processing' by a crashed run.
            return m.status === "processing" && m.locked_at && Date.parse(m.locked_at) < staleBefore;
          })
          .sort((a, b) => {
            const an = a.next_attempt_at ? Date.parse(a.next_attempt_at) : -Infinity;
            const bn = b.next_attempt_at ? Date.parse(b.next_attempt_at) : -Infinity;
            if (an !== bn) return an - bn;
            return Date.parse(a.created_at ?? 0) - Date.parse(b.created_at ?? 0);
          })
          .slice(0, batchSize);

        const lockedAt = new Date().toISOString();
        for (const row of rows) {
          row.status = "processing";
          row.locked_at = lockedAt;
        }
        db.log.push({ op: "rpc.claim", count: rows.length });
        return { data: rows.map((r) => ({ ...r })), error: null };
      }
      if (name === "subscription_paid_minor") {
        const total = (db.tables.payments ?? [])
          .filter((p) => p.subscription_id === args.p_subscription_id && p.status === "succeeded")
          .reduce((sum, p) => sum + p.amount_minor, 0);
        return { data: total, error: null };
      }
      return { data: null, error: { code: "42883", message: `unknown function ${name}` } };
    },
  };
}
