import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { HelpCircle, MessageCircle, Search, X } from 'lucide-react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { faqCategories } from '@/data/faqs';

const ALL = 'all';

const Faq = () => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL);
  const [open, setOpen] = useState<string[]>([]);

  const q = query.trim().toLowerCase();

  const visible = useMemo(
    () =>
      faqCategories
        .filter((c) => category === ALL || c.id === category)
        .map((c) => ({
          ...c,
          items: c.items
            .map((item, i) => ({ ...item, key: `${c.id}-${i}` }))
            .filter((item) => !q || `${item.q} ${item.a}`.toLowerCase().includes(q)),
        }))
        .filter((c) => c.items.length > 0),
    [category, q],
  );

  const matchCount = visible.reduce((n, c) => n + c.items.length, 0);

  // While searching, expand every match so answers are visible at a glance.
  useEffect(() => {
    setOpen(q ? visible.flatMap((c) => c.items.map((i) => i.key)) : []);
  }, [q, visible]);

  // FAQ structured data, so search engines can show answers in results.
  useEffect(() => {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.text = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faqCategories.flatMap((c) =>
        c.items.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      ),
    });
    document.head.appendChild(script);
    return () => script.remove();
  }, []);

  return (
    <section className="py-20 bg-gradient-feature">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-12">
          <div className="w-14 h-14 bg-gradient-hero rounded-2xl flex items-center justify-center mx-auto mb-6 shadow-medium">
            <HelpCircle className="h-7 w-7 text-primary-foreground" />
          </div>
          <h1 className="text-4xl md:text-5xl font-bold text-primary mb-6">
            Frequently Asked Questions
          </h1>
          <p className="text-xl text-muted-foreground max-w-2xl mx-auto">
            Everything you need to know about saving, investing and spending together with
            WalletPro Lumina.
          </p>
        </div>

        {/* Search */}
        <div className="relative mb-6">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground pointer-events-none" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search questions, e.g. withdrawals"
            aria-label="Search frequently asked questions"
            className="h-14 pl-12 pr-12 text-base bg-background shadow-soft [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-md text-muted-foreground hover:text-primary hover:bg-accent"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Category filter */}
        <div className="flex flex-wrap gap-2 justify-center mb-10" role="group" aria-label="Filter by topic">
          {[{ id: ALL, label: 'All topics' }, ...faqCategories].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              aria-pressed={category === c.id}
              className={`px-4 py-2 rounded-full text-sm font-medium transition-colors border ${
                category === c.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background text-muted-foreground border-border hover:text-primary hover:border-primary'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        {q && (
          <p className="text-sm text-muted-foreground mb-6" aria-live="polite">
            {matchCount === 0
              ? 'No questions match your search.'
              : `${matchCount} ${matchCount === 1 ? 'question matches' : 'questions match'} your search.`}
          </p>
        )}

        {/* Questions */}
        {visible.length > 0 ? (
          <Accordion type="multiple" value={open} onValueChange={setOpen} className="space-y-10">
            {visible.map((c) => (
              <div key={c.id} id={c.id} className="scroll-mt-24">
                <h2 className="text-2xl font-bold text-primary mb-4">{c.label}</h2>
                <div className="bg-background rounded-xl shadow-soft px-6">
                  {c.items.map((item, i) => (
                    <AccordionItem
                      key={item.key}
                      value={item.key}
                      className={i === c.items.length - 1 ? 'border-b-0' : ''}
                    >
                      <AccordionTrigger className="text-left text-base font-semibold text-primary hover:no-underline hover:text-primary/80 gap-4">
                        {item.q}
                      </AccordionTrigger>
                      <AccordionContent className="text-base text-muted-foreground leading-relaxed">
                        {item.a}
                      </AccordionContent>
                    </AccordionItem>
                  ))}
                </div>
              </div>
            ))}
          </Accordion>
        ) : (
          <div className="text-center bg-background rounded-xl shadow-soft p-10">
            <p className="text-lg text-primary font-semibold mb-2">No matching questions</p>
            <p className="text-muted-foreground mb-6">
              Try a different word, or ask our team directly.
            </p>
            <Button
              variant="outline"
              onClick={() => {
                setQuery('');
                setCategory(ALL);
              }}
            >
              Show all questions
            </Button>
          </div>
        )}

        {/* Still need help */}
        <div className="mt-16 bg-gradient-hero rounded-2xl p-8 md:p-10 text-center shadow-large">
          <h2 className="text-2xl md:text-3xl font-bold text-primary-foreground mb-3">
            Still have questions?
          </h2>
          <p className="text-primary-foreground/80 mb-8 max-w-xl mx-auto">
            Our team is happy to help. Send us a message and we'll get back to you within 24 hours.
          </p>
          <Button
            asChild
            size="lg"
            className="bg-primary-foreground text-primary hover:bg-primary-foreground/90 shadow-medium"
          >
            <Link to="/contact">
              <MessageCircle className="h-5 w-5 mr-2" />
              Contact Us
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
};

export default Faq;
