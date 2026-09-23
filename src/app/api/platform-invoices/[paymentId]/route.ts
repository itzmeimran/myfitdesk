import { jsPDF } from "jspdf";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";

function dateLabel(iso: string | null, timeZone: string): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone,
  }).format(date);
}

function amountLabel(minor: number, currency: string): string {
  return `${currency} ${new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100)}`;
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ paymentId: string }> },
) {
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return new Response("Not found", { status: 404 });

  const { paymentId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("platform_payments")
    .select(
      "id, amount_minor, currency, status, invoice_number, paid_at, period_start, period_end, platform_packages(name)",
    )
    .eq("id", paymentId)
    .eq("organization_id", ctx.organization.id)
    .eq("status", "succeeded")
    .maybeSingle();

  if (error || !data?.invoice_number) return new Response("Invoice not found", { status: 404 });

  const row = data as typeof data & { platform_packages: { name: string } | null };
  const invoiceNumber = data.invoice_number;
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  const paper: [number, number, number] = [247, 242, 234];
  const ink: [number, number, number] = [27, 21, 18];
  const mute: [number, number, number] = [111, 98, 89];
  const gold: [number, number, number] = [242, 193, 78];

  doc.setFillColor(...paper);
  doc.rect(0, 0, 595.28, 841.89, "F");
  doc.setFillColor(...ink);
  doc.rect(0, 0, 595.28, 118, "F");
  doc.setTextColor(...gold);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("MYFITDESK", 42, 44, { charSpace: 1.5 });
  doc.setTextColor(...paper);
  doc.setFontSize(24);
  doc.text("Subscription invoice", 42, 76);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text(invoiceNumber, 42, 96);

  doc.setTextColor(...ink);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("Billed to", 42, 158);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.text(ctx.organization.name, 42, 178);

  doc.setFont("helvetica", "bold");
  doc.text("Invoice date", 376, 158);
  doc.setFont("helvetica", "normal");
  doc.text(dateLabel(row.paid_at, ctx.organization.default_timezone), 376, 178);

  doc.setDrawColor(228, 218, 203);
  doc.setLineWidth(1);
  doc.line(42, 214, 553, 214);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...mute);
  doc.text("DESCRIPTION", 42, 238);
  doc.text("SERVICE PERIOD", 248, 238);
  doc.text("AMOUNT", 470, 238);
  doc.setTextColor(...ink);
  doc.setFontSize(11);
  doc.text(row.platform_packages?.name ?? "MyFitDesk subscription", 42, 267);
  doc.setFont("helvetica", "normal");
  doc.text(
    `${dateLabel(row.period_start, ctx.organization.default_timezone)} - ${dateLabel(row.period_end, ctx.organization.default_timezone)}`,
    248,
    267,
  );
  doc.setFont("helvetica", "bold");
  doc.text(amountLabel(row.amount_minor, row.currency), 470, 267);
  doc.line(42, 288, 553, 288);

  doc.setFontSize(13);
  doc.text("Total paid", 376, 328);
  doc.text(amountLabel(row.amount_minor, row.currency), 470, 328);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...mute);
  doc.text("Payment status: Paid", 42, 328);
  doc.text("Thank you for using MyFitDesk.", 42, 790);

  const pdf = doc.output("arraybuffer");
  const safeInvoice = invoiceNumber.replace(/[^a-z0-9-]+/gi, "-");
  return new Response(pdf, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${safeInvoice}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
