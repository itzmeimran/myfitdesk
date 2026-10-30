"use client";

import { createElement } from "react";
import { IconBase, type IconType } from "react-icons";

/**
 * The application's single icon vocabulary.
 *
 * Every icon in the app comes from **one** react-icons family — Lucide
 * (`react-icons/lu`) — chosen because its 24px stroke geometry matches the
 * "Clay & Rust" design's thin-line, squared-off look, and because it covers
 * every concept this app needs (see the aliases below) without reaching for
 * a second family. Do not import from `react-icons/fa`, `/md`, `/bs` etc.
 * anywhere else: mixing families is exactly the inconsistency this module
 * exists to prevent. If a concept is missing, add an alias here rather than
 * importing a one-off icon at the call site.
 *
 * Aliases are named for the *action or destination*, never for the picture,
 * so "the icon for deleting things" is one edit in one place and similar
 * actions can't drift apart across screens.
 *
 * **Why "use client":** the shared button primitives (`SubmitButton`,
 * `AsyncButton`, `ButtonLabel`) are Client Components that take the icon as
 * an `icon={SomeIcon}` prop, and plenty of the call sites passing that prop
 * are Server Components (the Plans/Branches/Roles/Settings pages, the
 * sign-out forms, …). React refuses to serialize a plain function across
 * that boundary — "Functions cannot be passed directly to Client Components"
 * — at *request time only*: `tsc`, `eslint` and `next build` are all silent
 * about it. Marking this module "use client" makes every icon a client
 * reference, which is serializable, so one uniform `icon={SomeIcon}` API
 * works from a Server and a Client Component alike.
 *
 * The cost of that directive is that *every* export here becomes a client
 * reference, including non-component ones — which is why `ICON_SIZE` lives
 * in its own plain module, `@/core/ui/icon-size`, rather than here. Keep it
 * that way: add components to this file, values to that one.
 */
export type { IconType } from "react-icons";

export {
  // Navigation destinations
  LuLayoutDashboard as OverviewIcon,
  LuBell as NotificationsIcon,
  LuUsers as MembersIcon,
  LuWallet as PaymentsIcon,
  LuIdCard as PlansIcon,
  LuLayers as GroupsIcon,
  LuFolder as FolderIcon,
  LuFolderPlus as FolderPlusIcon,
  LuArrowUpDown as SortIcon,
  LuBuilding2 as BranchesIcon,
  LuShieldCheck as RolesIcon,
  LuChartNoAxesCombined as ReportsIcon,
  LuCrown as SubscriptionIcon,
  LuHistory as AuditLogIcon,
  LuSettings as SettingsIcon,
  LuMenu as MenuIcon,
  LuEllipsis as MoreIcon,
  LuChevronDown as ChevronIcon,
  LuBriefcaseBusiness as OperationsIcon,
  LuLayoutTemplate as TemplateIcon,
  LuPackage as InventoryIcon,
  LuCircleDollarSign as ExpensesIcon,
  LuUserSearch as LeadsIcon,
  LuTruck as PurchaseIcon,
  LuShoppingCart as SaleIcon,
  LuBoxes as AdjustmentIcon,
  LuTriangleAlert as WarningIcon,
  LuClipboardList as HistoryIcon,
  LuCalendarClock as RecurringIcon,
  LuCalendar as CalendarIcon,

  // Create / edit / destroy
  LuPlus as AddIcon,
  LuUserPlus as AddMemberIcon,
  LuUserMinus as RemoveMemberIcon,
  LuPencil as EditIcon,
  LuTrash2 as DeleteIcon,
  LuArchive as ArchiveIcon,
  LuArchiveRestore as UnarchiveIcon,
  LuRotateCcw as RestoreIcon,
  LuPause as PauseIcon,
  LuPlay as PlayIcon,

  // Confirm / dismiss / submit
  LuCheck as ConfirmIcon,
  LuX as CancelIcon,
  LuSave as SaveIcon,
  LuLogIn as SignInIcon,
  LuLogOut as SignOutIcon,
  LuMonitorSmartphone as DevicesIcon,
  LuBan as RejectIcon,

  // Movement
  LuArrowLeft as BackIcon,
  LuArrowRight as NextIcon,
  LuChevronLeft as PrevPageIcon,
  LuChevronRight as NextPageIcon,

  // Data in / out
  // Download = a file coming to the device (arrow into a tray); Export = data
  // leaving the app as a file (arrow out of a document). Two verbs, two icons.
  LuDownload as DownloadIcon,
  LuFileOutput as ExportIcon,
  LuUpload as ImportIcon,
  LuSearch as SearchIcon,
  LuListFilter as FilterIcon,
  LuRefreshCw as RefreshIcon,
  LuCopy as CopyIcon,
  LuShare2 as ShareIcon,
  LuPrinter as PrintIcon,
  LuZoomIn as ZoomInIcon,
  LuZoomOut as ZoomOutIcon,
  LuImagePlus as UploadImageIcon,
  LuCamera as CameraIcon,

  // Messaging
  LuSend as SendIcon,
  LuMail as EmailIcon,
  LuMessageCircle as WhatsAppIcon,
  LuMessageSquare as SmsIcon,
  LuPhone as CallIcon,

  // Money / membership
  LuCreditCard as CardIcon,
  LuPaperclip as PaperclipIcon,
  LuReceipt as ReceiptIcon,
  LuUndo2 as ReturnIcon,
  LuList as ListViewIcon,
  LuLayoutGrid as CardViewIcon,
  LuBanknote as CashIcon,
  LuCalendarPlus as RenewIcon,
  LuLink as PaymentLinkIcon,
  LuLink as LinkIcon,
  LuPlug as ConnectIcon,
  LuUnplug as DisconnectIcon,

  // Reporting
  LuTrendingUp as TrendUpIcon,
  LuTrendingDown as TrendDownIcon,
  LuMinus as TrendFlatIcon,
  LuLightbulb as InsightIcon,

  // Status / affordances
  LuEye as ShowIcon,
  LuEyeOff as HideIcon,
  LuKeyRound as PasswordIcon,
  LuLoaderCircle as SpinnerIcon,
  LuClock as PendingIcon,
  LuCheck as SingleCheckIcon,
  LuCheckCheck as DoubleCheckIcon,
  LuCircleAlert as FailedIcon,
  LuInfo as InfoIcon,

  // Smart Access (biometric)
  LuFingerprint as BiometricIcon,
  LuScanFace as FaceScanIcon,
  LuNfc as CardTapIcon,
  LuUnlink as UnlinkIcon,
} from "react-icons/lu";

// Gender symbols use the same 24px, rounded 2px strokes as the Lucide icons.
// The bundled Lucide family does not expose Mars or Venus icons yet.
export const MaleIcon: IconType = (props) => createElement(
  IconBase,
  { ...props, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
  createElement("circle", { cx: 10, cy: 14, r: 5 }),
  createElement("path", { d: "M13.5 10.5 21 3M15 3h6v6" }),
);

export const FemaleIcon: IconType = (props) => createElement(
  IconBase,
  { ...props, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" },
  createElement("circle", { cx: 12, cy: 8, r: 5 }),
  createElement("path", { d: "M12 13v8M9 18h6" }),
);
