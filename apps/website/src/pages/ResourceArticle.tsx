import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, BookOpen, Clock } from "lucide-react";
import Layout from "@/site/Layout";
import { GUIDES } from "@/site/content";
import { ButtonLink, useSeo } from "@/site/ui";
import NotFound from "./NotFound";

export default function ResourceArticle() {
  const { slug } = useParams();
  const guide = GUIDES.find((g) => g.slug === slug);
  useSeo(guide?.title ?? "Guide not found", guide?.summary ?? "");
  if (!guide) return <NotFound />;
  const others = GUIDES.filter((g) => g.slug !== guide.slug).slice(0, 2);

  return (
    <Layout>
      <article>
        <header className="bg-brand-900 text-white">
          <div className="container max-w-3xl py-14">
            <Link to="/resources#guides" className="inline-flex h-11 items-center gap-2 text-small font-semibold text-brand-200 hover:text-white"><ArrowLeft className="h-4 w-4" />Resource hub</Link>
            <p className="mt-4 flex items-center gap-3 text-small text-gold-300"><span className="flex items-center gap-1.5"><BookOpen className="h-4 w-4" />{guide.category}</span><span className="flex items-center gap-1.5"><Clock className="h-4 w-4" />{guide.minutes} min read</span></p>
            <h1 className="mt-3 text-h1">{guide.title}</h1>
            <p className="mt-4 text-lead text-brand-200">{guide.summary}</p>
          </div>
        </header>
        <div className="container max-w-3xl py-12">
          {/* Static content written by the WalletPro team (src/site/content.ts), not user input. */}
          <div className="prose-lumina" dangerouslySetInnerHTML={{ __html: guide.body }} />
          <div className="mt-12 rounded-lg bg-surface p-6 shadow-e1">
            <p className="font-bold">Still have a question?</p>
            <p className="mt-1 text-small text-ink-2">We reply Monday to Friday, 8am to 6pm EAT.</p>
            <ButtonLink to="/contact?topic=support" className="mt-4">Contact us</ButtonLink>
          </div>
        </div>
      </article>
      <section className="bg-sunken py-14">
        <div className="container max-w-3xl">
          <h2 className="text-title">More guides</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {others.map((g) => (
              <Link key={g.slug} to={`/resources/${g.slug}`} className="rounded-lg bg-surface p-5 shadow-e1 hover:shadow-e2">
                <p className="text-caption text-brand-600">{g.category}</p>
                <p className="mt-2 font-bold">{g.title}</p>
                <p className="mt-3 flex items-center gap-1 text-small font-bold text-brand-600">Read <ArrowRight className="h-4 w-4" /></p>
              </Link>
            ))}
          </div>
        </div>
      </section>
    </Layout>
  );
}
