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

function overlaps(a, b) {
  return a.start_date <= b.end_date && b.start_date <= a.end_date;
}

class Result {
  constructor(rows, error = null) {
    this.rows = rows;
    this.error = error;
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
  order() {
    return this;
  }
  limit(n) {
    this.limitCount = n;
    return this;
  }
  select() {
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
      if (this.table === "whatsapp_messages" && row.origin === "cron_reminder" && row.reminder_due_date != null) {
        // Mirrors whatsapp_messages_reminder_dedupe_uq (migration 0062):
        // (organization_id, member_id, template_name, reminder_due_date)
        // where origin='cron_reminder'. This is the entire "a duplicate
        // cron run must not double-send" guarantee.
        const clash = table.find(
          (existing) =>
            existing.origin === "cron_reminder" &&
            existing.organization_id === row.organization_id &&
            existing.member_id === row.member_id &&
            existing.template_name === row.template_name &&
            existing.reminder_due_date === row.reminder_due_date,
        );
        if (clash) {
          return new Result(null, {
            code: "23505",
            message: 'duplicate key value violates unique constraint "whatsapp_messages_reminder_dedupe_uq"',
          });
        }
      }
      if (this.table === "member_subscriptions") {
        row.status ??= "active";
        const clash = table.find(
          (existing) =>
            existing.member_id === row.member_id &&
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
      // Real PostgREST applies LIMIT to an UPDATE too — this is what makes
      // an atomic "claim a bounded batch" UPDATE (e.g. the WhatsApp queue
      // worker) actually bounded rather than touching every matching row.
      let rows = this.#matching();
      if (this.limitCount != null) rows = rows.slice(0, this.limitCount);
      for (const row of rows) Object.assign(row, this.payload);
      this.db.log.push({ op: "update", table: this.table, count: rows.length, values: this.payload });
      return new Result(rows);
    }

    if (this.mode === "delete") {
      const rows = this.#matching();
      this.db.tables[this.table] = table.filter((row) => !rows.includes(row));
      this.db.log.push({ op: "delete", table: this.table, count: rows.length });
      return new Result(rows);
    }

    let rows = this.#matching();
    if (this.limitCount != null) rows = rows.slice(0, this.limitCount);
    return new Result(rows);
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
      ? { data: null, error: result.error }
      : { data: result.rows, error: null };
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
        };

        const clash = table.find(
          (existing) =>
            existing.member_id === newRow.member_id &&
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
      // Mirrors migration 0062's consume_whatsapp_credits: race-safe (this
      // mock is single-threaded, so "race-safe" here means "idempotent
      // regardless of call order/count") and replay-safe — a second
      // consumption attempt for the same message_id is a no-op, matching
      // the real function's unique_violation-catch behaviour.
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
        const already = txns.find((t) => t.message_id === args.p_message_id && t.reason === "consumption");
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
