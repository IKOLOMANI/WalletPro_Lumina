import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { 
  UserPlus, 
  Users, 
  PiggyBank, 
  BarChart3, 
  ArrowRight,
  CheckCircle,
  Wallet
} from 'lucide-react';

const HowItWorks = () => {
  const steps = [
    {
      number: "01",
      icon: UserPlus,
      title: "Sign Up",
      description: "Create your WalletPro Lumina account in minutes. Verify your identity with our secure onboarding process.",
      details: [
        "Quick registration with email or phone",
        "Identity verification for security",
        "Account setup and customization",
        "Choose your preferred payment methods"
      ]
    },
    {
      number: "02",
      icon: Wallet,
      title: "Create Group Wallets",
      description: "Set up shared digital wallets for your group, chama, or organization with customizable access controls.",
      details: [
        "Multiple wallet types for different purposes",
        "Role-based access permissions",
        "Transparent transaction history",
        "Real-time balance updates"
      ]
    },
    {
      number: "03",
      icon: Users,
      title: "Create or Join Group",
      description: "Start a new savings group or join an existing one. Invite members and set up group rules.",
      details: [
        "Create group with custom name and rules",
        "Invite members via link or contact",
        "Set contribution amounts and schedules",
        "Define group goals and objectives"
      ]
    },
    {
      number: "04",
      icon: PiggyBank,
      title: "Start Saving",
      description: "Begin making regular contributions to your group wallet. Set up automatic transfers for consistency.",
      details: [
        "Make initial contributions to group wallet",
        "Set up automatic recurring payments",
        "Track individual and group progress",
        "Receive notifications and reminders"
      ]
    },
    {
      number: "05",
      icon: BarChart3,
      title: "Track Progress",
      description: "Monitor your group's savings growth with detailed analytics and real-time updates.",
      details: [
        "View real-time savings progress",
        "Generate detailed financial reports",
        "Track member contributions",
        "Monitor goal achievement milestones"
      ]
    }
  ];

  return (
    <section className="py-20 bg-background">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl font-bold text-primary mb-6">
            How WalletPro Lumina Works
          </h2>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            Get started with WalletPro Lumina in four simple steps. From registration to achieving your 
            group's financial goals, we've made the process straightforward and secure.
          </p>
        </div>

        {/* Steps */}
        <div className="space-y-8 mb-16">
          {steps.map((step, index) => (
            <div key={index} className="relative">
              {/* Connecting Line */}
              {index < steps.length - 1 && (
                <div className="absolute left-12 top-24 w-0.5 h-20 bg-border hidden md:block"></div>
              )}
              
              <div className={`flex flex-col md:flex-row items-start gap-8 ${
                index % 2 === 1 ? 'md:flex-row-reverse' : ''
              }`}>
                {/* Step Number and Icon */}
                <div className="flex-shrink-0 flex items-center space-x-4">
                  <div className="w-24 h-24 bg-gradient-hero rounded-full flex items-center justify-center shadow-medium">
                    <step.icon className="h-10 w-10 text-primary-foreground" />
                  </div>
                  <div className="text-6xl font-bold text-primary/20">
                    {step.number}
                  </div>
                </div>

                {/* Step Content */}
                <Card className="flex-1 bg-gradient-card shadow-medium border-0 max-w-2xl">
                  <CardHeader>
                    <CardTitle className="text-2xl font-bold text-primary mb-2">
                      {step.title}
                    </CardTitle>
                    <CardDescription className="text-lg text-muted-foreground">
                      {step.description}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-3">
                      {step.details.map((detail, idx) => (
                        <li key={idx} className="flex items-start space-x-3">
                          <CheckCircle className="h-5 w-5 text-primary mt-0.5 flex-shrink-0" />
                          <span className="text-muted-foreground">{detail}</span>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>
              </div>
            </div>
          ))}
        </div>

        {/* CTA Section */}
        <div className="bg-gradient-hero rounded-2xl p-8 md:p-12 text-center shadow-large">
          <div className="max-w-3xl mx-auto">
            <h3 className="text-3xl font-bold text-primary-foreground mb-4">
              Ready to Start Your Journey?
            </h3>
            <p className="text-lg text-primary-foreground/90 mb-8">
              Join thousands of groups already using WalletPro Lumina to achieve their financial goals. 
              Start your group savings journey today.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button size="lg" className="bg-primary-foreground text-primary hover:bg-primary-foreground/90 shadow-medium">
                Get Started Now
                <ArrowRight className="ml-2 h-5 w-5" />
              </Button>
              <Button size="lg" variant="outline" className="border-primary-foreground text-primary-foreground hover:bg-primary-foreground/10">
                Watch Demo
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default HowItWorks;