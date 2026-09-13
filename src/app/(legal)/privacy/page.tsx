import type { Metadata } from "next";
import { LEGAL_CONTACT_EMAIL, LegalList, LegalPage, LegalSection } from "../LegalPage";

export const metadata: Metadata = {
  title: "Privacy Policy · MyFitDesk",
  description: "How MyFitDesk collects, uses and protects data.",
};

export default function PrivacyPolicyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      intro="MyFitDesk is gym management software. This policy explains what information we handle, why, who we share it with, and the choices you have."
    >
      <LegalSection heading="Who we are">
        <p>
          MyFitDesk (&ldquo;we&rdquo;, &ldquo;us&rdquo;) provides software that gyms and fitness centres
          (&ldquo;gyms&rdquo;) use to manage their members, memberships, payments and communication. Questions about
          this policy can be sent to <a className="underline" href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>.
        </p>
        <p>
          <strong>Gym owners and staff</strong> are our customers. <strong>Gym members</strong> are the gym&apos;s own
          customers: the gym decides what member information to record and how to use it, and MyFitDesk processes it on
          the gym&apos;s behalf. If you are a member, please contact your gym first about your data; we will help the gym
          respond.
        </p>
      </LegalSection>

      <LegalSection heading="Information we collect">
        <p>About gym owners and staff (account holders):</p>
        <LegalList
          items={[
            "Name, email address, phone number, username and password (passwords are handled by our authentication provider and never stored by us in readable form).",
            "Your gym's details: business name, address, contact details, logo, timezone and settings.",
            "Your MyFitDesk subscription and payment records for it.",
            "Basic usage and technical information needed to run and secure the service (for example, sign-in activity and an audit trail of changes made in the app).",
          ]}
        />
        <p>About gym members, entered by the gym:</p>
        <LegalList
          items={[
            "Name, mobile number, email address, gender, profile photo and, if the gym chooses, an ID document photo.",
            "Memberships, plans, attendance-related dates, payments, refunds, product purchases and invoices.",
            "Records of reminders and messages the gym sends to members (delivery status, not the content of replies).",
          ]}
        />
        <p>
          Leads (prospective members) the gym records, such as name and contact details, are treated the same way as
          member information.
        </p>
      </LegalSection>

      <LegalSection heading="WhatsApp Business and Meta data">
        <p>
          A gym can connect its own WhatsApp Business Account to MyFitDesk through Meta&apos;s Embedded Signup. When it
          does, we receive and store:
        </p>
        <LegalList
          items={[
            "The WhatsApp Business Account ID, phone number ID, display phone number, verified business name and the owning Meta business ID.",
            "An access token that lets MyFitDesk send messages from that number on the gym's behalf. Tokens are encrypted before storage and are never shown in the app.",
            "Delivery status updates for messages sent (sent, delivered, read, failed) and, for incoming messages, only the sender's phone number and message ID — not the message text.",
          ]}
        />
        <p>
          We use this information only to send the messages the gym asks us to send (such as membership and payment
          reminders) and to show the gym whether they were delivered. We do not use WhatsApp or Meta data for
          advertising, do not sell it, and do not share it with anyone except as needed to provide the service. A gym
          can disconnect WhatsApp at any time from its settings, after which we stop sending messages for it. Use of
          WhatsApp is also subject to Meta&apos;s own terms and policies.
        </p>
      </LegalSection>

      <LegalSection heading="How we use information">
        <LegalList
          items={[
            "To provide the service: managing members, memberships, payments, inventory, expenses and reports.",
            "To send transactional messages by email, SMS or WhatsApp on the gym's instruction — for example receipts, welcome messages and renewal reminders.",
            "To process payments, issue invoices and manage subscriptions.",
            "To keep the service secure, prevent abuse, fix problems and comply with legal obligations.",
          ]}
        />
        <p>We do not sell personal information and do not use member information for our own marketing.</p>
      </LegalSection>

      <LegalSection heading="Service providers we share information with">
        <p>We share information only with providers that help us run MyFitDesk, and only as much as they need:</p>
        <LegalList
          items={[
            "Supabase — database hosting and authentication.",
            "Vercel — application hosting.",
            "Cloudflare R2 and Supabase Storage — storage of images such as photos and logos.",
            "Resend — delivery of emails.",
            "MSG91 — delivery of SMS messages.",
            "Meta (WhatsApp Business Platform) — delivery of WhatsApp messages for gyms that connect it.",
            "Razorpay — payment processing. Card and bank details are entered with Razorpay and are not stored by MyFitDesk.",
          ]}
        />
        <p>We may also disclose information if required by law or to protect the rights and safety of users.</p>
      </LegalSection>

      <LegalSection heading="Security">
        <p>
          Data is sent over encrypted connections. Each gym&apos;s data is isolated from every other gym&apos;s by
          database access rules, access within a gym is limited by role (owner, staff, trainer), and secrets such as
          access tokens and payment keys are encrypted at rest. No system is perfectly secure, but we work to protect
          information against unauthorised access.
        </p>
      </LegalSection>

      <LegalSection heading="Retention">
        <p>
          We keep information for as long as the gym&apos;s account is active or as needed to provide the service.
          Some records, such as payments and invoices, may be kept longer where the law requires. Technical logs are
          kept for a limited period and then deleted. When information is no longer needed it is deleted or
          anonymised.
        </p>
      </LegalSection>

      <LegalSection heading="Your choices and rights">
        <p>
          Depending on where you live, including under India&apos;s Digital Personal Data Protection Act, 2023, you may
          have the right to access, correct or delete your personal information, and to withdraw consent. Gym owners
          can edit most information directly in the app. For anything else, or if you are a member, see our{" "}
          <a className="underline" href="/data-deletion">data deletion instructions</a> or email{" "}
          <a className="underline" href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>.
        </p>
      </LegalSection>

      <LegalSection heading="Children">
        <p>
          MyFitDesk accounts are for gym businesses and are not intended for children. A gym is responsible for
          obtaining any consent required before recording a minor as a member.
        </p>
      </LegalSection>

      <LegalSection heading="Changes to this policy">
        <p>
          We may update this policy from time to time. The &ldquo;last updated&rdquo; date above shows when it last
          changed, and we will notify gym owners of significant changes.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
