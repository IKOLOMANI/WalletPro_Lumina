import Layout from "@/site/Layout";
import { useSeo } from "@/site/ui";
import { SITE } from "@/site/config";

/*
 * Plain-language summaries. They are drafts for legal review and say so on the page;
 * the full documents replace them once approved.
 */
const DOCS = {
  privacy: {
    title: "Privacy notice",
    intro: "How WalletPro collects, uses and protects your personal information, in plain English.",
    sections: [
      ["What we collect", "Your phone number, name, national ID number, date of birth and, if you give it, your email address; ID and selfie photos for identity checks; and the records of your contributions, payouts, loans and savings."],
      ["Why we collect it", "To verify who you are, to run your groups and accounts, to send you SMS and notifications about your money, to prevent fraud, and to meet our legal duties."],
      ["How we protect it", "National ID numbers are stored encrypted. You sign in with a PIN and are signed out after 15 minutes of inactivity. Access by our staff is limited by role and recorded in an audit log."],
      ["Who sees your information", "Members of your group see your name and the group activity you're part of. We share information with partners only to provide the service (for example M-Pesa to move money, an SMS provider to send messages, and an identity-check partner), or when the law requires it."],
      ["Your rights", "You can ask for a copy of your data, ask us to correct it, or ask us to erase what the law allows us to erase. Financial records are kept for the period the law requires."],
      ["Contact", `Write to ${SITE.email} with any privacy question or request.`],
    ],
  },
  terms: {
    title: "Terms of service",
    intro: "The main rules for using WalletPro, in plain English.",
    sections: [
      ["Your account", "You must use your own phone number and national ID, keep your PIN secret, and tell us straight away if you think someone else has used your account."],
      ["Groups", "Each group sets its own contribution and loan rules within the limits WalletPro sets. Money leaves a group only when all three officials approve. Members can see all group activity."],
      ["Payments", "Contributions count once M-Pesa confirms them. Any charge is shown before you confirm a payment. Payout requests expire after 72 hours if not fully approved."],
      ["Loans", "Group loans are agreements between a member and their group. WalletPro applies the group's rules and records repayments, but the group decides who borrows."],
      ["Fair use", "Don't use WalletPro for fraud, money laundering or anything illegal. We may suspend accounts to protect members and meet our legal duties."],
      ["Contact", `Questions about these terms: ${SITE.email}.`],
    ],
  },
} as const;

export default function Legal({ doc }: { doc: keyof typeof DOCS }) {
  const d = DOCS[doc];
  useSeo(d.title, d.intro);
  return (
    <Layout>
      <div className="container max-w-3xl py-14">
        <h1 className="text-h1">{d.title}</h1>
        <p className="mt-3 text-lead text-ink-2">{d.intro}</p>
        <p className="mt-6 rounded-md bg-gold-50 px-4 py-3 text-small text-gold-800">This is a plain-language summary, pending legal review. The full document will be published here.</p>
        <div className="prose-lumina">
          {d.sections.map(([h, p]) => (
            <section key={h}><h2>{h}</h2><p>{p}</p></section>
          ))}
        </div>
      </div>
    </Layout>
  );
}
