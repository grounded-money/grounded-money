import {
  Home,
  Receipt,
  ChartPie,
  ArrowLeftRight,
  Menu,
  type LucideIcon,
} from 'lucide-react';

export type Tab = 'home' | 'bills' | 'spending' | 'activity' | 'more';

const tabs: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'bills', label: 'Bills', icon: Receipt },
  { id: 'spending', label: 'Spending', icon: ChartPie },
  { id: 'activity', label: 'Activity', icon: ArrowLeftRight },
  { id: 'more', label: 'More', icon: Menu },
];

export function TabBar({
  active,
  onChange,
}: {
  active: Tab;
  onChange: (tab: Tab) => void;
}) {
  return (
    <nav className="tabbar" aria-label="Main">
      {tabs.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          className={active === id ? 'active' : ''}
          aria-current={active === id ? 'page' : undefined}
          onClick={() => onChange(id)}
        >
          <Icon size={22} aria-hidden />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
