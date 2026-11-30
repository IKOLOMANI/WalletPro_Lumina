import { Link, useLocation } from 'react-router-dom';
import { Home } from 'lucide-react';
import Navigation from '@/components/Navigation';
import Footer from '@/components/Footer';
import { Button } from '@/components/ui/button';

const NotFound = () => {
  const location = useLocation();

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navigation />
      <main className="flex-1 flex items-center justify-center px-4 py-24">
        <div className="text-center max-w-md">
          <p className="text-7xl font-bold text-primary mb-4">404</p>
          <h1 className="text-2xl font-semibold text-primary mb-3">Page not found</h1>
          <p className="text-muted-foreground mb-8 break-words">
            We couldn't find <span className="font-mono">{location.pathname}</span>. It may have
            moved or never existed.
          </p>
          <Button asChild size="lg" className="bg-gradient-hero shadow-medium">
            <Link to="/">
              <Home className="h-4 w-4 mr-2" />
              Back to Home
            </Link>
          </Button>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default NotFound;
