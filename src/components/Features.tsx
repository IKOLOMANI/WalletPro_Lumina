import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { 
  Users, 
  Wallet, 
  Target, 
  Shield, 
  TrendingUp, 
  CreditCard, 
  BarChart3, 
  Lock, 
  Smartphone,
  ArrowRight,
  Store,
  PartyPopper
} from 'lucide-react';
import { Button } from '@/components/ui/button';

const Features = () => {
  const features = [
    {
      icon: Users,
      title: "Group Wallets",
      description: "Create shared wallets for your group, chama, or organization. All members can contribute and track progress together.",
      benefits: ["Shared contributions", "Real-time updates", "Member management", "Transparent tracking"]
    },
    {
      icon: Target,
      title: "Savings Goals",
      description: "Set and track collective savings goals. Whether it's for investment, emergency funds, or group projects.",
      benefits: ["Goal tracking", "Progress visualization", "Milestone celebrations", "Automated contributions"]
    },
    {
      icon: Shield,
      title: "Secure Transactions",
      description: "Bank-level security with end-to-end encryption, two-factor authentication, and secure payment processing.",
      benefits: ["256-bit encryption", "Multi-factor auth", "Secure payments", "Fraud protection"]
    },
    {
      icon: TrendingUp,
      title: "Investment Tools",
      description: "Grow your group's savings through carefully curated investment opportunities and financial products.",
      benefits: ["Curated investments", "Risk assessment", "Portfolio tracking", "Expert guidance"]
    },
    {
      icon: CreditCard,
      title: "Payment Integration",
      description: "Connect with mobile money, bank accounts, and digital wallets for seamless contributions.",
      benefits: ["Multiple payment options", "Automatic transfers", "Payment reminders", "Transaction history"]
    },
    {
      icon: BarChart3,
      title: "Analytics & Reports",
      description: "Comprehensive financial reports and analytics to help your group make informed decisions.",
      benefits: ["Financial insights", "Custom reports", "Trend analysis", "Export capabilities"]
    },
    {
      icon: Store,
      title: "Marketplace",
      description: "Access marketplace for goods and services like spa treatments, cars, and more using your group savings.",
      benefits: ["Spa & wellness services", "Vehicle purchases", "Bulk buying discounts", "Member-exclusive deals"]
    },
    {
      icon: PartyPopper,
      title: "Friends Corner",
      description: "Plan parties and events together using shared wallets for seamless group expense management.",
      benefits: ["Event planning tools", "Shared expense tracking", "RSVP management", "Group budgeting"]
    }
  ];

  return (
    <section className="py-20 bg-gradient-feature">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl font-bold text-primary mb-6">
            Powerful Features for Group Success
          </h2>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            Everything your group needs to save, track, and grow together. Built with security, 
            transparency, and collaboration at the core.
          </p>
        </div>

        {/* Features Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 mb-16">
          {features.map((feature, index) => (
            <Card key={index} className="bg-gradient-card shadow-medium hover:shadow-large transition-all duration-300 border-0 group">
              <CardHeader className="pb-4">
                <div className="w-12 h-12 bg-gradient-hero rounded-lg flex items-center justify-center mb-4 group-hover:scale-110 transition-transform">
                  <feature.icon className="h-6 w-6 text-primary-foreground" />
                </div>
                <CardTitle className="text-xl font-semibold text-primary mb-2">
                  {feature.title}
                </CardTitle>
                <CardDescription className="text-muted-foreground">
                  {feature.description}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-2">
                  {feature.benefits.map((benefit, idx) => (
                    <li key={idx} className="flex items-center text-sm text-muted-foreground">
                      <ArrowRight className="h-4 w-4 text-primary mr-2" />
                      {benefit}
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>

        {/* Security Emphasis */}
        <div className="bg-gradient-hero rounded-2xl p-8 md:p-12 text-center shadow-large">
          <div className="max-w-3xl mx-auto">
            <Lock className="h-16 w-16 text-primary-foreground mx-auto mb-6" />
            <h3 className="text-3xl font-bold text-primary-foreground mb-4">
              Bank-Level Security You Can Trust
            </h3>
            <p className="text-lg text-primary-foreground/90 mb-8">
              Your group's financial data is protected with the same security standards used by major banks. 
              Multi-factor authentication, encryption, and regular security audits ensure your money stays safe.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-primary-foreground/80">
              <div className="flex items-center justify-center space-x-2">
                <Shield className="h-5 w-5" />
                <span className="font-medium">256-bit Encryption</span>
              </div>
              <div className="flex items-center justify-center space-x-2">
                <Smartphone className="h-5 w-5" />
                <span className="font-medium">Multi-Factor Auth</span>
              </div>
              <div className="flex items-center justify-center space-x-2">
                <Lock className="h-5 w-5" />
                <span className="font-medium">Secure Storage</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default Features;