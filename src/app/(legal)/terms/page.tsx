import type { Metadata } from "next";
import { LEGAL_CONTACT_EMAIL, LegalList, LegalPage, LegalSection } from "../LegalPage";

export const metadata: Metadata = {
  title: "Terms of Service · MyFitDesk",
  description: "The terms for using MyFitDesk.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      intro="These terms apply to gyms and their staff who use MyFitDesk. By creating an account or using the service, you agree to them."
    >
      <LegalSection heading="The service">
        <p>
          MyFitDesk is software for running a gym: members, memberships, payments, communication, inventory, expenses
          and reports. Features may change as we improve the product.
        </p>
      </LegalSection>

      <LegalSection heading="Your account">
        <LegalList
          items={[
            "You must give accurate information and keep your login details secure.",
            "The gym owner is responsible for the people they invite as staff or trainers and for what those accounts do.",
            "You must be authorised to act for the gym business you register.",
          ]}
        />
      </LegalSection>

      <LegalSection heading="Your data and your members">
        <p>
          The gym owns the member information it enters. The gym is responsible for having a lawful basis and any
          required consent to record members&apos; details and to contact them by email, SMS or WhatsApp. MyFitDesk
          processes that information on the gym&apos;s behalf as described in our{" "}
          <a className="underline" href="/privacy">Privacy Policy</a>.
        </p>
      </LegalSection>

      <LegalSection heading="Messaging and WhatsApp">
        <LegalList
          items={[
            "If you connect a WhatsApp Business Account, you authorise MyFitDesk to send messages from your number on your instruction, and you agree to Meta's WhatsApp Business terms and policies.",
            "Only message people who have agreed to hear from your gym, and honour requests to stop.",
            "WhatsApp messages use prepaid credits. Credits are consumed when a message is sent and are not refundable except where the law requires.",
            "Delivery depends on third parties (Meta, SMS and email providers) and is not guaranteed.",
          ]}
        />
      </LegalSection>

      <LegalSection heading="Subscription and payments">
        <LegalList
          items={[
            "Paid plans are billed in advance for the period you choose. Prices are shown before you pay.",
            "If a subscription lapses, the account may become read-only until it is renewed; your data is not deleted because of a lapse alone.",
            "Payments to MyFitDesk and payments your gym collects from its members through a connected gateway are processed by Razorpay under its terms. Money a gym collects goes to the gym's own account.",
          ]}
        />
      </LegalSection>

      <LegalSection heading="Acceptable use">
        <p>You agree not to:</p>
        <LegalList
          items={[
            "use MyFitDesk for spam, unlawful messaging or anything illegal;",
            "try to access another gym's data or break the service's security;",
            "upload content you do not have the right to use.",
          ]}
        />
        <p>We may suspend accounts that break these rules or put the service or other users at risk.</p>
      </LegalSection>

      <LegalSection heading="Availability and liability">
        <p>
          We work to keep MyFitDesk available and accurate, but the service is provided &ldquo;as is&rdquo;. To the
          extent the law allows, MyFitDesk is not liable for indirect or consequential losses, and our total liability
          is limited to the amount you paid us in the three months before the claim. Nothing in these terms limits
          liability that cannot be limited by law.
        </p>
      </LegalSection>

      <LegalSection heading="Ending your use">
        <p>
          You can stop using MyFitDesk at any time. To close your account and have your data deleted, follow the{" "}
          <a className="underline" href="/data-deletion">data deletion instructions</a>.
        </p>
      </LegalSection>

      <LegalSection heading="Changes and contact">
        <p>
          We may update these terms; continued use after a change means you accept it. These terms are governed by the
          laws of India. Questions: <a className="underline" href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
