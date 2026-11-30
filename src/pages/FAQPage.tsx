import { useEffect } from 'react';
import Navigation from '@/components/Navigation';
import FAQ from '@/components/FAQ';
import Footer from '@/components/Footer';

const FAQPage = () => {
  useEffect(() => {
    const previous = document.title;
    document.title = 'FAQ - WalletPro Lumina';
    return () => {
      document.title = previous;
    };
  }, []);

  return (
    <div className="min-h-screen bg-background">
      <Navigation />
      <FAQ />
      <Footer />
    </div>
  );
};

export default FAQPage;
