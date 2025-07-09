import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { 
  Heart, 
  Shield, 
  Users, 
  Lightbulb, 
  Target, 
  Award,
  Linkedin,
  Twitter
} from 'lucide-react';

const About = () => {
  const values = [
    {
      icon: Shield,
      title: "Trust",
      description: "We prioritize security and transparency in everything we do. Your group's financial data is protected with bank-level security."
    },
    {
      icon: Users,
      title: "Community",
      description: "We believe in the power of collective action. Together, groups can achieve more than individuals working alone."
    },
    {
      icon: Heart,
      title: "Empowerment",
      description: "We're committed to empowering communities through accessible financial tools and education."
    },
    {
      icon: Lightbulb,
      title: "Innovation",
      description: "We continuously innovate to provide the best possible experience for our users and their financial goals."
    },
    {
      icon: Target,
      title: "Simplicity",
      description: "Complex financial processes made simple. We design intuitive solutions that anyone can use."
    },
    {
      icon: Award,
      title: "Excellence",
      description: "We strive for excellence in product development, customer service, and community impact."
    }
  ];

  const team = [
    {
      name: "Sarah Johnson",
      role: "CEO & Co-Founder",
      bio: "Former fintech executive with 15+ years experience building financial products for underserved communities.",
      image: "https://images.unsplash.com/photo-1494790108755-2616b2e7c5c6?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "Michael Chen",
      role: "CTO & Co-Founder",
      bio: "Tech leader with expertise in secure payment systems and scalable financial infrastructure.",
      image: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "Amara Okafor",
      role: "Head of Product",
      bio: "Product strategist focused on user experience and financial inclusion in emerging markets.",
      image: "https://images.unsplash.com/photo-1580489944761-15a19d654956?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "David Rodriguez",
      role: "Head of Security",
      bio: "Cybersecurity expert with a background in banking and financial services security.",
      image: "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=400&h=400&fit=crop&crop=face"
    }
  ];

  return (
    <section className="py-20 bg-gradient-feature">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl font-bold text-primary mb-6">
            About WalletPro
          </h2>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            We're on a mission to democratize financial services for groups, chamas, and communities worldwide.
          </p>
        </div>

        {/* Mission Statement */}
        <div className="bg-gradient-hero rounded-2xl p-8 md:p-12 text-center mb-16 shadow-large">
          <div className="max-w-4xl mx-auto">
            <h3 className="text-3xl font-bold text-primary-foreground mb-6">
              Our Mission
            </h3>
            <p className="text-lg text-primary-foreground/90 mb-8 leading-relaxed">
              To empower communities through accessible, secure, and innovative financial tools that enable 
              groups to save, invest, and grow together. We believe that when people come together with a 
              shared financial goal, they can achieve extraordinary things.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 text-primary-foreground/80">
              <div className="text-center">
                <div className="text-4xl font-bold mb-2">10,000+</div>
                <div className="text-sm">Active Groups</div>
              </div>
              <div className="text-center">
                <div className="text-4xl font-bold mb-2">$50M+</div>
                <div className="text-sm">Total Savings</div>
              </div>
              <div className="text-center">
                <div className="text-4xl font-bold mb-2">25</div>
                <div className="text-sm">Countries</div>
              </div>
            </div>
          </div>
        </div>

        {/* Core Values */}
        <div className="mb-16">
          <h3 className="text-3xl font-bold text-primary text-center mb-12">
            Our Core Values
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {values.map((value, index) => (
              <Card key={index} className="bg-gradient-card shadow-medium border-0 text-center group hover:shadow-large transition-all">
                <CardHeader>
                  <div className="w-16 h-16 bg-gradient-hero rounded-full flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform">
                    <value.icon className="h-8 w-8 text-primary-foreground" />
                  </div>
                  <CardTitle className="text-xl font-semibold text-primary">
                    {value.title}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <CardDescription className="text-muted-foreground">
                    {value.description}
                  </CardDescription>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* Team Section */}
        <div className="mb-16">
          <h3 className="text-3xl font-bold text-primary text-center mb-12">
            Meet Our Team
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8">
            {team.map((member, index) => (
              <Card key={index} className="bg-gradient-card shadow-medium border-0 text-center group hover:shadow-large transition-all">
                <CardHeader>
                  <div className="w-24 h-24 mx-auto mb-4 rounded-full overflow-hidden group-hover:scale-105 transition-transform">
                    <img 
                      src={member.image} 
                      alt={member.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <CardTitle className="text-lg font-semibold text-primary">
                    {member.name}
                  </CardTitle>
                  <CardDescription className="text-primary font-medium">
                    {member.role}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground mb-4">
                    {member.bio}
                  </p>
                  <div className="flex justify-center space-x-2">
                    <Button size="sm" variant="outline" className="p-2">
                      <Linkedin className="h-4 w-4" />
                    </Button>
                    <Button size="sm" variant="outline" className="p-2">
                      <Twitter className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>

        {/* CTA Section */}
        <div className="text-center">
          <h3 className="text-3xl font-bold text-primary mb-4">
            Ready to Join Our Community?
          </h3>
          <p className="text-lg text-muted-foreground mb-8 max-w-2xl mx-auto">
            Start your group's financial journey today and be part of a growing community 
            of savers and investors worldwide.
          </p>
          <Button size="lg" className="bg-gradient-hero shadow-medium hover:shadow-large transition-all">
            Get Started with WalletPro
          </Button>
        </div>
      </div>
    </section>
  );
};

export default About;