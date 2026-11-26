import {
  BarChart3,
  Building2,
  LayoutDashboard,
  type LucideIcon,
  Pill,
  Settings,
  ShoppingBasket,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';

export interface NavChild {
  path: string;
  /** Full i18n key. */
  labelKey: string;
}

export interface NavItem extends NavChild {
  icon: LucideIcon;
  /** Sub-menu. The parent's own path opens the first child. */
  children?: NavChild[];
}

export const NAV_ITEMS: NavItem[] = [
  { path: '/', labelKey: 'nav.dashboard', icon: LayoutDashboard },
  {
    path: '/sales',
    labelKey: 'nav.sales',
    icon: ShoppingCart,
    children: [
      { path: '/sales/new', labelKey: 'nav.salesNew' },
      { path: '/sales/list', labelKey: 'nav.salesList' },
    ],
  },
  { path: '/medicine', labelKey: 'nav.medicine', icon: Pill },
  { path: '/variety', labelKey: 'nav.variety', icon: ShoppingBasket },
  {
    path: '/purchases',
    labelKey: 'nav.purchases',
    icon: Truck,
    children: [
      { path: '/purchases/new', labelKey: 'nav.purchasesNew' },
      { path: '/purchases/list', labelKey: 'nav.purchasesList' },
      { path: '/purchases/returns', labelKey: 'nav.purchasesReturns' },
    ],
  },
  {
    path: '/customers',
    labelKey: 'nav.customers',
    icon: Users,
    children: [
      { path: '/customers', labelKey: 'nav.customersAll' },
      { path: '/customers/dues', labelKey: 'nav.customersDue' },
      { path: '/customers/vip', labelKey: 'nav.customersVip' },
    ],
  },
  {
    path: '/companies',
    labelKey: 'nav.companies',
    icon: Building2,
    children: [
      { path: '/companies/medicine', labelKey: 'nav.medicine' },
      { path: '/companies/variety', labelKey: 'nav.variety' },
    ],
  },
  { path: '/cash', labelKey: 'nav.cash', icon: Wallet },
  { path: '/reports', labelKey: 'nav.reports', icon: BarChart3 },
  { path: '/settings', labelKey: 'nav.settings', icon: Settings },
];

/** Every screen, sub-menus included. */
export const NAV_PAGES: NavChild[] = NAV_ITEMS.flatMap((item) => item.children ?? [item]);
