/** Contact details and links used across the site. Change them here only. */
export const SITE = {
  name: "WalletPro Lumina",
  tagline: "Your chama's money, safe and visible to every member.",
  email: "support@walletpro.com",
  phone: "+254 718 209 018",
  phoneHref: "tel:+254718209018",
  address: "Delta, Westlands, Nairobi, Kenya",
  hours: "Monday to Friday, 8am to 6pm EAT",
  /** Where "Get started" goes. Set VITE_APP_URL at build time once the app is public. */
  appUrl: (import.meta.env.VITE_APP_URL as string | undefined) || "/contact?topic=early-access",
};

export const NAV = [
  { to: "/products", label: "Products" },
  { to: "/resources", label: "Resource hub" },
  { to: "/about", label: "About us" },
  { to: "/contact", label: "Contact us" },
];
