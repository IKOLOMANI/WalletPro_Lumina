import { Button } from '@/components/ui/button';
import { ArrowRight, Users, Shield, TrendingUp } from 'lucide-react';
import heroImage from '@/assets/hero-image.jpg';

const Hero = () => {
  return (
    <section className="relative min-h-screen flex items-center justify-center overflow-hidden">
      {/* Background Image with Animation */}
      <div className="absolute inset-0 z-0">
        <div className="absolute inset-0 animate-[slide-bg_20s_ease-in-out_infinite]">
          <img 
            src={heroImage} 
            alt="WalletPro Lumina - Social Finance for Groups"
            fetchPriority="high"
            className="w-full h-full object-cover scale-110"
          />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-primary/90 to-primary/70"></div>
      </div>
      
      {/* Content */}
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
        <div className="max-w-4xl mx-auto">
          {/* Badge */}
          <div className="inline-flex items-center px-4 py-2 rounded-full bg-primary-foreground/10 backdrop-blur-sm border border-primary-foreground/20 mb-8">
            <Shield className="h-4 w-4 text-primary-foreground mr-2" />
            <span className="text-sm font-medium text-primary-foreground">
              Secure & Trusted by 10,000+ Groups
            </span>
          </div>

          {/* Main Heading */}
          <h1 className="text-4xl md:text-6xl lg:text-7xl font-bold text-primary-foreground mb-6 leading-tight">
            Together We Save,<br />
            <span className="text-primary-light">Together We Rise</span>
          </h1>

          {/* Subheading */}
          <p className="text-xl md:text-2xl text-primary-foreground/90 mb-8 max-w-3xl mx-auto leading-relaxed">
            Join thousands of groups, chamas, and welfare organizations using WalletPro Lumina to achieve their financial goals through collaborative savings and smart investments.
          </p>

          {/* Feature Highlights */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-10">
            <div className="flex items-center justify-center space-x-3 bg-primary-foreground/10 backdrop-blur-sm rounded-lg p-4">
              <Users className="h-6 w-6 text-primary-light" />
              <span className="text-primary-foreground font-medium">Group Savings</span>
            </div>
            <div className="flex items-center justify-center space-x-3 bg-primary-foreground/10 backdrop-blur-sm rounded-lg p-4">
              <Shield className="h-6 w-6 text-primary-light" />
              <span className="text-primary-foreground font-medium">Bank-Level Security</span>
            </div>
            <div className="flex items-center justify-center space-x-3 bg-primary-foreground/10 backdrop-blur-sm rounded-lg p-4">
              <TrendingUp className="h-6 w-6 text-primary-light" />
              <span className="text-primary-foreground font-medium">Smart Investments</span>
            </div>
          </div>

          {/* CTA Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
            <Button size="lg" className="bg-primary-foreground text-primary hover:bg-primary-foreground/90 shadow-large px-8 py-4 text-lg font-semibold">
              Download App
              <ArrowRight className="ml-2 h-5 w-5" />
            </Button>
            <Button size="lg" variant="outline" className="border-primary-foreground text-primary-foreground hover:bg-primary-foreground/10 px-8 py-4 text-lg font-semibold">
              Join Now
            </Button>
          </div>

          {/* Trust Indicators */}
          <div className="mt-12 text-primary-foreground/80">
            <p className="text-sm mb-4">Trusted by leading organizations</p>
            <div className="flex flex-wrap justify-center items-center gap-8 opacity-60">
              <div className="text-2xl font-bold">CHAMA+</div>
              <div className="text-2xl font-bold">SACCO</div>
              <div className="text-2xl font-bold">WELFARE</div>
              <div className="text-2xl font-bold">GROUPS</div>
            </div>
          </div>
        </div>
      </div>

      {/* Scroll indicator */}
      <div className="absolute bottom-8 left-1/2 transform -translate-x-1/2 animate-bounce">
        <div className="w-6 h-10 border-2 border-primary-foreground/30 rounded-full flex justify-center">
          <div className="w-1 h-3 bg-primary-foreground/50 rounded-full mt-2 animate-pulse"></div>
        </div>
      </div>
    </section>
  );
};

export default Hero;