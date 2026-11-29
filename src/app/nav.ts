import {
  BarChart3,
  Building2,
  Inbox,
  LayoutDashboard,
  type LucideIcon,
  Pill,
  Receipt,
  Settings,
  Smartphone,
  SmartphoneCharging,
  ShoppingBasket,
  ShoppingCart,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';

/** The SMS inbox: a main menu of its own, with a count of new messages. */
export const INBOX_PATH = '/inbox';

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
      { path: '/companies/mfs', labelKey: 'nav.mfs' },
      { path: '/companies/recharge', labelKey: 'nav.recharge' },
    ],
  },
  {
    path: '/mfs',
    labelKey: 'nav.mfs',
    icon: Smartphone,
    children: [
      { path: '/mfs/new', labelKey: 'nav.mfsNew' },
      { path: '/mfs/list', labelKey: 'nav.mfsList' },
      { path: '/mfs/agents', labelKey: 'nav.mfsAgents' },
      { path: '/mfs/wallets', labelKey: 'nav.mfsWallets' },
    ],
  },
  // SMS texts from the phone (mobile banking and recharge), waiting to be looked at.
  { path: INBOX_PATH, labelKey: 'nav.inbox', icon: Inbox },
  {
    path: '/recharge',
    labelKey: 'nav.recharge',
    icon: SmartphoneCharging,
    children: [
      { path: '/recharge/new', labelKey: 'nav.rechargeNew' },
      { path: '/recharge/list', labelKey: 'nav.rechargeList' },
      { path: '/recharge/balance', labelKey: 'nav.rechargeBalance' },
    ],
  },
  {
    path: '/cash',
    labelKey: 'nav.cash',
    icon: Wallet,
    children: [
      { path: '/cash/shop', labelKey: 'nav.cashShop' },
      { path: '/cash/mfs', labelKey: 'nav.cashMfs' },
      { path: '/cash/total', labelKey: 'nav.cashTotal' },
    ],
  },
  {
    path: '/costs',
    labelKey: 'nav.costs',
    icon: Receipt,
    children: [
      { path: '/costs/monthly', labelKey: 'nav.costsMonthly' },
      { path: '/costs/fixed', labelKey: 'nav.costsFixed' },
    ],
  },
  { path: '/reports', labelKey: 'nav.reports', icon: BarChart3 },
  { path: '/settings', labelKey: 'nav.settings', icon: Settings },
];

/** Every screen, sub-menus included. */
export const NAV_PAGES: NavChild[] = NAV_ITEMS.flatMap((item) => item.children ?? [item]);
