import type { Metadata } from "next";
import { LEGAL_CONTACT_EMAIL, LegalList, LegalPage, LegalSection } from "../LegalPage";

export const metadata: Metadata = {
  title: "Data Deletion · MyFitDesk",
  description: "How to request deletion of your data from MyFitDesk.",
};

export default function DataDeletionPage() {
  return (
    <LegalPage
      title="Data Deletion"
      intro="How to remove data from MyFitDesk, including data received from Facebook, Meta or WhatsApp."
    >
      <LegalSection heading="Disconnect WhatsApp (gym owners)">
        <p>To stop MyFitDesk using your WhatsApp Business Account:</p>
        <LegalList
          items={[
            "Sign in to MyFitDesk as the gym owner.",
            "Go to Settings → WhatsApp.",
            "Click Disconnect. MyFitDesk stops sending messages from your number and unsubscribes from your account's webhooks.",
          ]}
        />
        <p>
          You can also remove MyFitDesk&apos;s access from Meta&apos;s side in Meta Business Settings, under your
          WhatsApp account&apos;s partners or connected apps.
        </p>
      </LegalSection>

      <LegalSection heading="Delete your account and data">
        <p>
          Email <a className="underline" href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a> from the email
          address on your account with the subject <strong>&ldquo;Delete my data&rdquo;</strong>, and include your gym
          name. We will confirm the request and, within 30 days, delete your account, your gym&apos;s data and any
          WhatsApp/Meta data we hold for it (account IDs, access tokens and message records), except records we must
          keep by law, such as invoices.
        </p>
      </LegalSection>

      <LegalSection heading="If you are a gym member">
        <p>
          Your details are recorded and controlled by your gym. Ask your gym to delete them. If you can&apos;t reach
          your gym, email <a className="underline" href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a> with
          your name, mobile number and the gym&apos;s name, and we will pass the request to the gym and help it
          respond.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
