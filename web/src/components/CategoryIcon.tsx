import {
  ArrowLeftRight,
  Baby,
  Banknote,
  BookOpen,
  Car,
  Coffee,
  CreditCard,
  Dumbbell,
  Fuel,
  Gamepad2,
  Gift,
  GraduationCap,
  Guitar,
  HeartHandshake,
  HeartPulse,
  Home,
  Landmark,
  Music,
  Package,
  PawPrint,
  Plane,
  Receipt,
  ShoppingBag,
  ShoppingBasket,
  Stethoscope,
  Tag,
  Tent,
  Undo2,
  Utensils,
  Wrench,
  createLucideIcon,
  type LucideIcon,
} from 'lucide-react';

const SplitIcon = createLucideIcon('SplitArrows', [
  ['path', { d: 'M10 21V12Q10 9 7 9H3', key: 'split-left' }],
  ['path', { d: 'M6 6 3 9l3 3', key: 'split-left-head' }],
  ['path', { d: 'M14 21V12Q14 9 17 9H21', key: 'split-right' }],
  ['path', { d: 'M18 6l3 3-3 3', key: 'split-right-head' }],
]);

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
  'graduation-cap': GraduationCap,
  plane: Plane,
  'paw-print': PawPrint,
  dumbbell: Dumbbell,
  'book-open': BookOpen,
  fuel: Fuel,
  split: SplitIcon,
};

export const CATEGORY_ICONS = ICONS;
export const ICON_CHOICES = Object.keys(ICONS).filter((k) => k !== 'gamepad-2');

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
