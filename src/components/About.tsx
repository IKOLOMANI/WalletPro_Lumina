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
import melvinImage from '@/assets/melvin-atieno.jpg';
import brianImage from '@/assets/brian-muriithi.jpg';
import eugeneImage from '@/assets/eugene-lumala.jpg';

const About = () => {
  const values = [
    {
      icon: Users,
      title: "User-Centricity",
      description: "Prioritizing a seamless and intuitive user experience in everything we design and build."
    },
    {
      icon: Shield,
      title: "Security and Privacy",
      description: "Safeguarding user data with robust security measures and strict compliance standards."
    },
    {
      icon: Heart,
      title: "Financial Empowerment",
      description: "Providing tools, resources, and knowledge for informed financial decisions and growth."
    }
  ];

  const team = [
    {
      name: "Erick Makatiani",
      role: "Founder & CEO",
      bio: "Visionary leader passionate about democratizing financial services and empowering communities through innovative technology solutions.",
      image: "/lovable-uploads/de053bc9-58f1-42c6-93cf-71f82bfce5b5.png"
    },
    {
      name: "Melvin Atieno",
      role: "Co-founder & CTO",
      bio: "Technology expert leading product development and innovation, ensuring WalletPro Lumina delivers cutting-edge financial solutions.",
      image: melvinImage
    },
    {
      name: "Brian Muriithi",
      role: "Chief Design UI/UX",
      bio: "Creative designer focused on delivering intuitive user experiences that make financial management simple and accessible for everyone.",
      image: brianImage
    },
    {
      name: "Eugene Lumala",
      role: "CIO - DevOps & Security",
      bio: "Cloud infrastructure specialist ensuring robust security measures and seamless DevOps operations for scalable financial solutions.",
      image: eugeneImage
    }
  ];

  return (
    <section className="py-16 bg-gradient-feature">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-12">
          <h2 className="text-4xl md:text-5xl font-bold text-primary mb-6">
            About WalletPro Lumina
          </h2>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            Empowering Financial Freedom for All
          </p>
        </div>

        {/* Mission Statement */}
        <div className="bg-gradient-hero rounded-2xl p-6 md:p-10 text-center mb-12 shadow-large">
          <div className="max-w-4xl mx-auto">
            <h3 className="text-3xl font-bold text-primary-foreground mb-6">
              Our Mission
            </h3>
            <p className="text-lg text-primary-foreground/90 mb-8 leading-relaxed">
              WalletPro Lumina aims to empower individuals and groups with comprehensive financial management tools, 
              offering features for savings, expense tracking, group/welfare management, and credit functionalities 
              in a secure and user-friendly environment. Our mission is to simplify financial management, helping 
              users achieve their financial goals efficiently and effectively.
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

        {/* Vision Statement */}
        <div className="text-center mb-12">
          <h3 className="text-3xl font-bold text-primary mb-6">Our Vision</h3>
          <p className="text-lg text-muted-foreground max-w-4xl mx-auto leading-relaxed">
            To become the go-to financial management platform that simplifies personal and group finances, 
            making financial management accessible, intuitive, and secure for everyone.
          </p>
        </div>

        {/* Core Values */}
        <div className="mb-12">
          <h3 className="text-3xl font-bold text-primary text-center mb-10">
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
        <div className="mb-12">
          <h3 className="text-3xl font-bold text-primary text-center mb-10">
            Meet Our Team
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {team.map((member, index) => (
              <Card key={index} className="bg-gradient-card shadow-medium border-0 text-center group hover:shadow-large transition-all">
                <CardHeader>
                  <div className="w-32 h-32 mx-auto mb-4 rounded-full overflow-hidden group-hover:scale-105 transition-transform">
                    <img 
                      src={member.image} 
                      alt={member.name}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <CardTitle className="text-xl font-semibold text-primary">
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
                    <Button size="sm" variant="outline" className="p-2" aria-label={`${member.name} on LinkedIn`}>
                      <Linkedin className="h-4 w-4" />
                    </Button>
                    <Button size="sm" variant="outline" className="p-2" aria-label={`${member.name} on Twitter`}>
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
            Get Started with WalletPro Lumina
          </Button>
        </div>
      </div>
    </section>
  );
};

export default About;