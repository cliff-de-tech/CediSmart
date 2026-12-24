import React from 'react';
import { Tag, Utensils, Bus, Smartphone, Home, Zap, HeartPulse, Shirt, GraduationCap,
  Gamepad2, ShoppingBasket, CreditCard, HeartHandshake, Users, Wallet, Briefcase,
  MoreHorizontal, Banknote, Laptop, TrendingUp, Gift } from 'lucide-react-native';
import { categoryGlyph, type CategoryGlyph } from '../../utils/categoryPresentation';

const icons: Record<CategoryGlyph, typeof Tag> = {
  tag: Tag, food: Utensils, transport: Bus, phone: Smartphone, home: Home, utilities: Zap,
  health: HeartPulse, clothing: Shirt, education: GraduationCap, entertainment: Gamepad2,
  groceries: ShoppingBasket, fees: CreditCard, giving: HeartHandshake, family: Users,
  savings: Wallet, business: Briefcase, other: MoreHorizontal, salary: Banknote, freelance: Laptop,
  growth: TrendingUp, gift: Gift,
};
export function CategoryIcon({ name, icon, dark, size = 20 }: { name?: string | null; icon?: string | null; dark: boolean; size?: number }) {
  const Icon = icons[categoryGlyph(name, icon)];
  return <Icon size={size} color={dark ? '#a4f3b9' : '#086143'} />;
}
