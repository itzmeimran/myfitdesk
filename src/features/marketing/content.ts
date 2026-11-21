import { LEGAL_CONTACT_EMAIL } from "@/app/(legal)/LegalPage";

/**
 * Everything the landing page says and the numbers its demos animate.
 * Plain data, no JSX, so copy changes never touch a component. None of it
 * is real tenant data: the demos are an illustration of the product, which
 * is why they live here and not behind a query.
 */

export const BOOK_DEMO_HREF = `mailto:${LEGAL_CONTACT_EMAIL}?subject=${encodeURIComponent("MyFitDesk demo request")}`;
export const CONTACT_HREF = `mailto:${LEGAL_CONTACT_EMAIL}`;
export { LEGAL_CONTACT_EMAIL };

export const NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Biometric", href: "#access" },
  { label: "Finance", href: "#finance" },
  { label: "Inventory", href: "#inventory" },
  { label: "Leads", href: "#leads" },
  { label: "WhatsApp", href: "#whatsapp" },
] as const;

export const FOOTER_LINKS = [
  { label: "Features", href: "#features" },
  { label: "Access control", href: "#access" },
  { label: "Enrolment", href: "#devices" },
  { label: "Finance", href: "#finance" },
  { label: "Inventory", href: "#inventory" },
  { label: "Leads", href: "#leads" },
  { label: "WhatsApp", href: "#whatsapp" },
  { label: "Book a demo", href: BOOK_DEMO_HREF },
  { label: LEGAL_CONTACT_EMAIL, href: CONTACT_HREF },
  { label: "Privacy policy", href: "/privacy" },
  { label: "Terms & conditions", href: "/terms" },
] as const;

/* ------------------------------ Hero preview ------------------------------ */

export const DASH_STATS = [
  { label: "Active memberships", value: 32, sub: "", tone: "ink" },
  { label: "Total members", value: 37, sub: "", tone: "ink" },
  { label: "Expiring soon", value: 5, sub: "Next 7 days", tone: "accent" },
  { label: "Expired", value: 5, sub: "Last 30 days", tone: "accent" },
] as const;

export const DASH_ATTENTION = [
  { count: "1", title: "lead needs a follow-up", sub: "Due today or overdue." },
  { count: "1", title: "new lead hasn't been contacted", sub: "First contact matters most in the first day or two." },
] as const;

export const DASH_LEADS = [
  { label: "New", value: 1, tone: "accent" },
  { label: "Contacted", value: 0, tone: "ink" },
  { label: "Follow-up", value: 1, tone: "accent" },
  { label: "Trial visit", value: 1, tone: "ink" },
] as const;

/* -------------------------------- Features -------------------------------- */

export const FEATURES = [
  {
    title: "Members & plans",
    body: "Add members in under a minute. Packages, renewals, freezes and expiry watch in one place.",
    card: { head: "New member", rows: [["Name", "Emily Carter"], ["Plan", "Gold · 6 months"], ["Valid till", "12 Apr 2027"]], foot: "Added in 48 seconds" },
  },
  {
    title: "Biometric access",
    body: "Face, fingerprint and RFID devices control your entrance and log attendance automatically.",
    card: { head: "Main entrance", rows: [["Device", "eSSL AIFace Orcus"], ["Last scan", "Face · 7:42 AM"], ["Result", "Access granted"]], foot: "Attendance marked" },
  },
  {
    title: "Billing & invoices",
    body: "Collect payments, issue GST invoices and see what is due before it is overdue.",
    card: { head: "Invoice INV-0412", rows: [["Member", "Emily Carter"], ["Amount", "₹12,000 · GST incl."], ["Paid via", "UPI"]], foot: "Automatic WhatsApp receipt available" },
  },
  {
    title: "WhatsApp Business",
    body: "Renewal reminders, receipts, broadcasts and message history through your connected WhatsApp setup.",
    card: { head: "Broadcast", rows: [["Template", "Renewal reminder"], ["Sent to", "38 members"], ["Read", "31 of 38"]], foot: "Delivery status tracked" },
  },
  {
    title: "Leads & sales",
    body: "Track walk-ins and enquiries from first visit to paid membership.",
    card: { head: "Lead", rows: [["Name", "Chris Walker"], ["Source", "Walk-in"], ["Stage", "Trial booked"]], foot: "Follow-up tomorrow, 6 PM" },
  },
  {
    title: "Inventory & expenses",
    body: "Sell supplements and merchandise, log expenses, and keep stock honest.",
    card: { head: "Store", rows: [["Sold", "Whey Protein 1 kg"], ["Stock", "3 left"], ["Expense", "Electricity · ₹8,400"]], foot: "Reorder level reached" },
  },
  {
    title: "Reports & branches",
    body: "Revenue, attendance and retention for one gym or every branch, from one account.",
    card: { head: "October report", rows: [["Revenue", "₹4.65L"], ["Visits", "3,912"], ["Branches", "3"]], foot: "Shared with owner" },
  },
  {
    title: "Team access",
    body: "Give trainers and front-desk staff exactly the access they need.",
    card: { head: "Role · Front desk", rows: [["Can", "Add members, collect payments"], ["Cannot", "Delete invoices"], ["Staff", "4 people"]], foot: "Changes apply instantly" },
  },
] as const;

/* ------------------------- Biometric access section ------------------------ */

export const ACCESS_POINTS = [
  { tag: "Access", title: "Plan-aware entry", body: "The door or turnstile opens only for members with an active plan. Expired or frozen? Entry is denied with the reason." },
  { tag: "Access", title: "Time windows", body: "Limit entry to the hours a plan allows: morning batches, off-peak passes, ladies-only slots." },
  { tag: "Attendance", title: "Automatic check-ins", body: "Every granted scan becomes attendance. No registers, no manual marking at the desk." },
  { tag: "Attendance", title: "Staff attendance", body: "Trainers and staff clock in on the same device. Shifts and late marks show up in reports." },
] as const;

export const LIFECYCLE = [
  { label: "Joins", body: "Added at the desk with a plan and payment.", live: "Gold · 6 months · ₹12,000 paid", status: "New member", tone: "ink" },
  { label: "Enrols", body: "Face, fingerprint or RFID card captured on the device.", live: "Face enrolled · Device ID 1042", status: "Enrolled", tone: "ink" },
  { label: "Scans in", body: "Walks up to the entrance and scans.", live: "Face matched in 0.4 s", status: "At the door", tone: "accent" },
  { label: "Plan checked", body: "Active plan and allowed time slot verified.", live: "Valid till 12 Apr 2027 · 6–10 AM slot", status: "Verified", tone: "ok" },
  { label: "Door opens", body: "Entry granted and attendance marked.", live: "Checked in 7:42 AM · Visit #84", status: "Inside", tone: "ok" },
  { label: "Gets reminded", body: "WhatsApp reminder before the plan runs out.", live: "Sent 7 days before expiry", status: "Expiring soon", tone: "accent" },
  { label: "Renews", body: "Pays online or at the desk, and access stays on.", live: "Renewed · Gold · 6 months", status: "Renewed", tone: "ok" },
] as const;

export const ENROL_METHODS = [
  { id: "face", label: "Face", sub: "Ask the member to look at the device" },
  { id: "finger", label: "Fingerprint", sub: "Place the same finger three times" },
  { id: "card", label: "RFID card", sub: "Tap the card on the reader" },
] as const;

/* ------------------------------ Door scanner ------------------------------ */

export type ScanMethod = "face" | "finger" | "card";
export const SCAN_LABEL: Record<ScanMethod, string> = { face: "Face", finger: "Fingerprint", card: "RFID card" };

/** [name, method, granted, note, kind] */
export const SCAN_SEQUENCE: readonly (readonly [string, ScanMethod, boolean, string, "member" | "staff"])[] = [
  ["Emily Carter", "face", true, "Gold · 42 days left", "member"],
  ["Jake Miller", "card", false, "Plan expired 3 days ago", "member"],
  ["Sarah Johnson", "finger", true, "Trainer · clocked in", "staff"],
  ["Ryan Brooks", "finger", true, "Monthly · 12 days left", "member"],
  ["Megan Lee", "face", false, "Outside 6–10 AM slot", "member"],
  ["Tyler Scott", "card", true, "Quarterly · 60 days left", "member"],
];

/* --------------------------------- Finance -------------------------------- */

/** Daily earnings for October, in rupees. */
export const EARNINGS = [
  28400, 24100, 21800, 19200, 16500, 14200, 13800, 15100, 12900, 13400, 14800, 12600, 11900, 13100, 17600, 15200,
  13300, 12800, 12100, 14600, 13900, 12400, 11800, 13700, 16900, 14100, 13200, 12700, 15300, 18900, 21400,
];
export const EXPENSES_TOTAL = 136400;
export const REVENUE_SEGMENTS = [
  { label: "Memberships", share: 0.68, color: "#1b1512" },
  { label: "Personal training", share: 0.14, color: "#bf3b15" },
  { label: "Store sales", share: 0.12, color: "#f2c14e" },
  { label: "Other", share: 0.06, color: "#c9bfb3" },
] as const;

/* -------------------------------- Inventory ------------------------------- */

export type DemoProduct = {
  name: string; brand: string; unit: string; mrp: number; expiry: string; batch: string; cat: string;
  qty: number; max: number; price: number; cost: number; sku: string; supplier: string; month: number;
  reorder: number; week: number[];
};

export const INVENTORY_ITEMS: readonly DemoProduct[] = [
  { name: "Whey Protein 1 kg", brand: "MuscleCo", unit: "1 kg tub · Chocolate", mrp: 2800, expiry: "Aug 2027", batch: "WP-2610", cat: "Supplements", qty: 4, max: 40, price: 2400, cost: 1750, sku: "SUP-WP1", supplier: "MuscleCo Distributors", month: 46, reorder: 8, week: [6, 4, 7, 5, 9, 8, 7] },
  { name: "Shaker bottle", brand: "FitGear", unit: "700 ml · Black", mrp: 450, expiry: "—", batch: "SK-2609", cat: "Accessories", qty: 32, max: 50, price: 350, cost: 160, sku: "ACC-SHK", supplier: "FitGear Supplies", month: 38, reorder: 10, week: [3, 5, 4, 6, 5, 7, 8] },
  { name: "BCAA 300 g", brand: "MuscleCo", unit: "300 g jar · Watermelon", mrp: 1750, expiry: "Mar 2027", batch: "BC-2608", cat: "Supplements", qty: 3, max: 30, price: 1500, cost: 1020, sku: "SUP-BC3", supplier: "MuscleCo Distributors", month: 22, reorder: 6, week: [2, 4, 3, 3, 5, 2, 4] },
  { name: "Pre-workout 250 g", brand: "PeakNutri", unit: "250 g jar · Blue raspberry", mrp: 2100, expiry: "Jan 2027", batch: "PW-2607", cat: "Supplements", qty: 18, max: 30, price: 1800, cost: 1240, sku: "SUP-PW2", supplier: "PeakNutri", month: 27, reorder: 6, week: [4, 3, 5, 4, 3, 6, 4] },
  { name: "Gym gloves", brand: "FitGear", unit: "Pair · Size M", mrp: 799, expiry: "—", batch: "GL-2605", cat: "Accessories", qty: 11, max: 40, price: 600, cost: 280, sku: "ACC-GLV", supplier: "FitGear Supplies", month: 19, reorder: 8, week: [2, 3, 2, 4, 3, 2, 3] },
];
/** Which product each simulated sale takes off the shelf. */
export const SALE_ORDER = [1, 0, 4, 3, 1, 2] as const;
export const INVENTORY_POINTS = [
  { title: "Bill at the desk", body: "Add products to a member's bill or sell to walk-ins. GST invoices are created for you." },
  { title: "Low-stock alerts", body: "Set a minimum for each product and see what needs reordering before the shelf runs out." },
  { title: "Stock history", body: "Every sale, restock and adjustment is logged with who did it and when." },
] as const;

/* ---------------------------------- Leads --------------------------------- */

export const LEAD_MOVERS = [
  { name: "Chris Walker", source: "Walk-in" },
  { name: "Lauren Hill", source: "Referral" },
  { name: "Matt Cooper", source: "Instagram" },
] as const;
export const LEAD_NOTES = ["Asked about Gold plan", "Trial · Thu 6 PM", "Called · interested", "Joined · Gold · ₹12,000"] as const;
export const LEAD_COLUMNS = [
  { label: "Enquiry", count: 12, cards: [["Megan Lee", "Instagram · today"], ["Brandon Hayes", "Website form"]] },
  { label: "Trial booked", count: 7, cards: [["Olivia Reed", "Tue · 7 AM"], ["Kevin Ross", "Wed · 6 PM"]] },
  { label: "Follow-up", count: 5, cards: [["Hannah Clark", "Call due today"], ["Derek Adams", "WhatsApp sent"]] },
  { label: "Joined", count: 9, cards: [["Sarah Johnson", "Monthly"], ["Ryan Brooks", "Quarterly"]] },
] as const;

/* -------------------------------- WhatsApp -------------------------------- */

export const WHATSAPP_RULES = [
  { title: "Expiry reminder", rule: "Before a plan ends", trigger: "Gold plan expires · 12 Apr 2027", message: "Hi Emily, your Gold plan at MyFitDesk Fitness expires on 12 Apr 2027. Please contact the gym for assistance.", kind: "expiry" },
  { title: "Payment receipt", rule: "After a successful payment", trigger: "Payment received · ₹12,000", message: "Hi Emily, we've received your payment of ₹12,000 at MyFitDesk Fitness. Thank you!", kind: "receipt" },
  { title: "Member welcome", rule: "After the first membership is confirmed", trigger: "First membership confirmed", message: "Hi Emily, welcome to MyFitDesk Fitness! Your Gold plan is confirmed through 12 Apr 2027.", kind: "welcome" },
  { title: "Product invoice", rule: "After a product sale", trigger: "Sale completed · INV-0413", message: "Hi, your invoice INV-0413 is attached. Thank you for purchasing from MyFitDesk Fitness.", kind: "invoice" },
] as const;
export const RECEIPT_ROWS = [["Member", "Emily Carter"], ["Plan", "Gold · 6 months"], ["Period", "12 Oct – 12 Apr"], ["Paid via", "UPI · 29 Oct"]] as const;
export const WHATSAPP_FUTURE = ["Birthday messages", "Missed-workout follow-ups", "Inbound reply agent", "Booking automation"] as const;
