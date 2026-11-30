import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Star, Quote } from 'lucide-react';
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";

const Testimonials = () => {
  const testimonials = [
    {
      name: "Mary Wanjiku",
      role: "Chama Chairperson",
      organization: "Umoja Women's Group",
      content: "WalletPro has transformed how our chama manages savings. The transparency and ease of use have increased member participation by 40%. We've reached our investment goals faster than ever before.",
      rating: 5,
      image: "https://images.unsplash.com/photo-1494790108755-2616b2e7c5c6?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "James Kiprotich",
      role: "Treasurer",
      organization: "Farmers Cooperative Society",
      content: "The security features give our members peace of mind. Real-time tracking and automated reminders have reduced our administrative burden significantly. Highly recommended for any group.",
      rating: 5,
      image: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "Sarah Mutindi",
      role: "Group Leader",
      organization: "Teachers' Savings Group",
      content: "From setup to achieving our first major goal, WalletPro made everything seamless. The investment options helped us grow our savings by 25% in just six months.",
      rating: 5,
      image: "https://images.unsplash.com/photo-1580489944761-15a19d654956?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "Peter Mwangi",
      role: "Secretary",
      organization: "Youth Entrepreneurs Circle",
      content: "The analytics and reporting features are incredible. We can track our progress in real-time and make data-driven decisions. It's like having a financial advisor in our pocket.",
      rating: 5,
      image: "https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "Grace Achieng",
      role: "Coordinator",
      organization: "Small Business Network",
      content: "WalletPro's customer support is outstanding. When we had questions during setup, they were there every step of the way. The platform is intuitive and powerful.",
      rating: 5,
      image: "https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=400&h=400&fit=crop&crop=face"
    },
    {
      name: "David Ochieng",
      role: "President",
      organization: "Community Welfare Association",
      content: "We've been using WalletPro for over a year now. The platform has helped us save over $100,000 collectively and invest in community projects. It's been transformational.",
      rating: 5,
      image: "https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=400&h=400&fit=crop&crop=face"
    }
  ];

  return (
    <section className="py-20 bg-background">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl font-bold text-primary mb-6">
            Trusted by Communities Worldwide
          </h2>
          <p className="text-xl text-muted-foreground max-w-3xl mx-auto">
            Don't just take our word for it. See what group leaders and members are saying 
            about their experience with WalletPro Lumina.
          </p>
        </div>

        {/* Testimonials Carousel */}
        <div className="mb-16">
          <Carousel
            opts={{
              align: "start",
              loop: true,
            }}
            className="w-full"
          >
            <CarouselContent className="-ml-2 md:-ml-4">
              {testimonials.map((testimonial, index) => (
                <CarouselItem key={index} className="pl-2 md:pl-4 md:basis-1/2 lg:basis-1/3">
                  <Card className="bg-gradient-card shadow-medium border-0 group hover:shadow-large transition-all h-full">
                    <CardHeader className="pb-4">
                      <div className="flex items-center space-x-4">
                        <div className="w-12 h-12 rounded-full overflow-hidden">
                          <img 
                            src={testimonial.image} 
                            alt={testimonial.name}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="flex-1">
                          <CardTitle className="text-lg font-semibold text-primary">
                            {testimonial.name}
                          </CardTitle>
                          <CardDescription className="text-sm text-muted-foreground">
                            {testimonial.role}
                          </CardDescription>
                          <CardDescription className="text-sm text-primary font-medium">
                            {testimonial.organization}
                          </CardDescription>
                        </div>
                      </div>
                      <div className="flex items-center space-x-1 mt-3">
                        {[...Array(testimonial.rating)].map((_, i) => (
                          <Star key={i} className="h-4 w-4 fill-yellow-400 text-yellow-400" />
                        ))}
                      </div>
                    </CardHeader>
                    <CardContent>
                      <div className="relative">
                        <Quote className="h-8 w-8 text-primary/20 absolute -top-2 -left-2" />
                        <p className="text-muted-foreground italic leading-relaxed pl-6">
                          "{testimonial.content}"
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                </CarouselItem>
              ))}
            </CarouselContent>
            <CarouselPrevious className="left-0" />
            <CarouselNext className="right-0" />
          </Carousel>
        </div>

        {/* Stats Section */}
        <div className="bg-gradient-hero rounded-2xl p-8 md:p-12 text-center shadow-large">
          <div className="max-w-4xl mx-auto">
            <h3 className="text-3xl font-bold text-primary-foreground mb-8">
              Join Thousands of Successful Groups
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
              <div className="text-center">
                <div className="text-4xl font-bold text-primary-foreground mb-2">10,000+</div>
                <div className="text-primary-foreground/80">Active Groups</div>
              </div>
              <div className="text-center">
                <div className="text-4xl font-bold text-primary-foreground mb-2">98%</div>
                <div className="text-primary-foreground/80">Satisfaction Rate</div>
              </div>
              <div className="text-center">
                <div className="text-4xl font-bold text-primary-foreground mb-2">$50M+</div>
                <div className="text-primary-foreground/80">Total Savings</div>
              </div>
              <div className="text-center">
                <div className="text-4xl font-bold text-primary-foreground mb-2">25</div>
                <div className="text-primary-foreground/80">Countries</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default Testimonials;