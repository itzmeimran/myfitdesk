# Settings audit — 3 October 2026

The web Settings page is the reference for Android. Gym-wide controls are owner-only; personal preferences and account security belong to the signed-in user.

| Area | Result |
| --- | --- |
| Gym profile | Keep logo, contact number, opening hours and onboarding details. Add logo removal and a support link for locked details. Show IST and the configured currency as fixed values. Use the owner's sign-in email. |
| Sign-in phone | Explain that the contact number also updates the owner's WhatsApp sign-in number. Require the current password before changing that identity. |
| Membership and tax | Keep grace days, week start and default GST. Correct their descriptions: grace does not extend membership validity, and disabling the default GST rate does not remove an item's explicit rate. |
| Communication | Show plain-language WhatsApp connection and credit status with a link to its workspace. Remove duplicated legacy reminder/activity controls from Android and the unsaved weekly digest switch. |
| Personal preferences | Keep member page size, notification attention lists, plan usage and hidden Overview amounts. Add the same controls to Android and connect their consumers. Hide controls that the user's role cannot use. |
| Account security | Keep name editing, password change and sign-out. Require the current password for password changes; add sign-out of other devices. Place account deletion in a separate danger area. |
| Data and support | Identify the selected branch and the columns included in the basic member CSV. Keep support, correction requests and test-email troubleshooting together. |
| Payment confirmations | Move unresolved payment confirmation controls to Payments and replace technical errors with actionable owner-facing messages. |

All date, time and dropdown inputs use the reusable design-system controls. Web uses `DatePicker`, `TimePicker`, `Select` and `SearchableSelect`; Android uses `DateField`, `TimeField` and `SelectField`. Calendars and lists float above scrolling forms. Settings use responsive columns with minimum usable field widths; Android also accounts for the system font scale. Android calendar defaults use IST, including the midnight boundary.

Possible later additions: MFA setup and recovery, a full gym data export, and a receipt preview. These require complete backend workflows and are not presented as inactive settings.

Validation: web and Android type checks, focused credential-verification and mobile password API tests, browser checks for form validation/submission/reset and nested calendar selection, and web layouts at 390, 768 and 1024 CSS pixels. Android native device and system-font rendering still need a device check.
