import { useLocation } from "react-router-dom";
import { Compass } from "lucide-react";
import Layout from "@/site/Layout";
import { ButtonLink, useSeo } from "@/site/ui";

export default function NotFound() {
  const { pathname } = useLocation();
  useSeo("Page not found", "This page doesn't exist on the WalletPro website.");
  return (
    <Layout>
      <div className="container flex flex-col items-center py-24 text-center">
        <span className="grid h-16 w-16 place-items-center rounded-full bg-brand-50 text-brand-600"><Compass className="h-8 w-8" /></span>
        <h1 className="mt-6 text-h1">We couldn't find that page</h1>
        <p className="mt-3 max-w-md break-words text-lead text-ink-2">Nothing lives at <span className="font-mono text-ink">{pathname}</span>. It may have moved.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <ButtonLink to="/">Go home</ButtonLink>
          <ButtonLink to="/resources" variant="secondary">Visit the resource hub</ButtonLink>
        </div>
      </div>
    </Layout>
  );
}
