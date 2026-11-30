export type FaqCategory = {
  id: string;
  label: string;
  items: { q: string; a: string }[];
};

export const faqCategories: FaqCategory[] = [
  {
    id: 'getting-started',
    label: 'Getting Started',
    items: [
      {
        q: 'What is WalletPro Lumina?',
        a: 'WalletPro Lumina is a social finance app for groups. Chamas, SACCOs, welfare groups, friends and families use it to pool money in shared wallets, save towards goals together and keep every contribution transparent to all members.',
      },
      {
        q: 'Who can use WalletPro Lumina?',
        a: 'Any group that saves or spends money together: chamas, investment clubs, SACCOs, welfare and burial committees, church and community groups, or friends planning an event. You can also belong to several groups from one account.',
      },
      {
        q: 'How do I sign up?',
        a: 'Download the app, register with your phone number or email, and complete the quick identity check. Once your account is verified you can create a new group or join one you have been invited to.',
      },
      {
        q: 'Why do I need to verify my identity?',
        a: 'Verification protects your group. It makes sure every member is who they say they are, helps prevent fraud, and is part of keeping the platform safe for handling money.',
      },
    ],
  },
  {
    id: 'groups',
    label: 'Groups & Contributions',
    items: [
      {
        q: 'How do I create a group?',
        a: 'Tap "Create Group", give it a name, and set your rules: contribution amount, how often members pay, and your savings goal. Then invite members by sharing a link or picking them from your contacts.',
      },
      {
        q: 'How do I join an existing group?',
        a: 'Open the invite link a group admin sent you, or ask them to add you from their contacts. Once you accept, you will see the group wallet, its rules and its full contribution history.',
      },
      {
        q: 'Can everyone see who has contributed?',
        a: 'Yes. Every contribution is recorded in the group wallet, and all members can see the balance and transaction history in real time. This transparency is at the heart of how WalletPro Lumina works.',
      },
      {
        q: 'Can I set up automatic contributions?',
        a: 'Yes. You can schedule recurring contributions so you never miss a payment, and the app sends reminders before each one is due.',
      },
      {
        q: 'What roles can group members have?',
        a: 'Groups have role-based permissions. Admins manage members and group settings, while other roles can be given view-only or contribution access, so each group can mirror how it is already organised.',
      },
    ],
  },
  {
    id: 'payments',
    label: 'Payments & Withdrawals',
    items: [
      {
        q: 'How can I pay into my group wallet?',
        a: 'You can contribute from mobile money, a linked bank account or a supported digital wallet. Every payment shows up in the group history straight away.',
      },
      {
        q: 'How are withdrawals approved?',
        a: 'Withdrawals follow the rules your group sets when it is created, for example requiring approval from one or more admins. This means no single member can move group money without the agreement the group has chosen.',
      },
      {
        q: 'Are there any fees?',
        a: 'Contact our team for current pricing. Any fee that applies to a transaction is always shown before you confirm it.',
      },
    ],
  },
  {
    id: 'security',
    label: 'Security & Privacy',
    items: [
      {
        q: 'Is my money safe?',
        a: 'We use bank-level security, including 256-bit encryption, multi-factor authentication, secure payment processing and fraud monitoring. Group approval rules add a further layer of protection for withdrawals.',
      },
      {
        q: 'What happens to my personal data?',
        a: 'Your data is used only to run your account and keep it secure. We protect it with strong security measures and do not sell it. See our Privacy Policy for full details.',
      },
      {
        q: 'What should I do if I lose my phone?',
        a: 'Contact our support team right away so we can help secure your account. Because sign-in uses multi-factor authentication, someone holding your phone still cannot easily get into your account.',
      },
    ],
  },
  {
    id: 'investments',
    label: 'Investments & Marketplace',
    items: [
      {
        q: 'How do group investments work?',
        a: 'Groups can choose from curated investment opportunities and track their portfolio in the app. Like all investments, their value can go down as well as up, so we provide risk information to help your group decide together.',
      },
      {
        q: 'What is the Marketplace?',
        a: 'The Marketplace lets groups spend their savings on goods and services, from spa and wellness treatments to vehicles, with access to bulk-buying discounts and member-exclusive deals.',
      },
      {
        q: 'What is Friends Corner?',
        a: 'Friends Corner helps you plan parties and events together. Create a shared wallet for the event, track who has paid, manage RSVPs and keep the budget on track.',
      },
    ],
  },
];
