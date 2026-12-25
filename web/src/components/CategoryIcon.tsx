import {
  ArrowLeftRight,
  Baby,
  Banknote,
  Car,
  Coffee,
  CreditCard,
  Gamepad2,
  Gift,
  Guitar,
  HeartHandshake,
  HeartPulse,
  Home,
  Landmark,
  Music,
  Package,
  Receipt,
  ShoppingBag,
  ShoppingBasket,
  Stethoscope,
  Tag,
  Tent,
  Undo2,
  Utensils,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Record<string, LucideIcon> = {
  receipt: Receipt,
  car: Car,
  wrench: Wrench,
  'heart-handshake': HeartHandshake,
  utensils: Utensils,
  baby: Baby,
  gift: Gift,
  'shopping-basket': ShoppingBasket,
  'heart-pulse': HeartPulse,
  home: Home,
  package: Package,
  landmark: Landmark,
  stethoscope: Stethoscope,
  tent: Tent,
  'shopping-bag': ShoppingBag,
  'gamepad-2': Gamepad2,
  guitar: Guitar,
  coffee: Coffee,
  music: Music,
  banknote: Banknote,
  tag: Tag,
  'arrow-left-right': ArrowLeftRight,
  'credit-card': CreditCard,
  'undo-2': Undo2,
};

export const CATEGORY_ICONS = ICONS;
export const ICON_CHOICES = Object.keys(ICONS);

export function CategoryIcon({
  icon,
  color,
  size = 40,
}: {
  icon?: string | null;
  color?: string | null;
  size?: number;
}) {
  const Icon = (icon && ICONS[icon]) || Tag;
  const tint = color ?? 'var(--muted)';
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: 10,
        flexShrink: 0,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: `color-mix(in srgb, ${tint} 20%, transparent)`,
        color: tint,
      }}
    >
      <Icon size={size * 0.55} />
    </span>
  );
}
