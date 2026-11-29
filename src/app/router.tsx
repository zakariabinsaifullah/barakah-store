import { lazy, type ReactNode } from 'react';
import { createHashRouter, Navigate } from 'react-router-dom';
import { CompaniesPage } from '@/features/companies/CompaniesPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { CustomerDetailPage } from '@/features/customers/CustomerDetailPage';
import { CustomersPage } from '@/features/customers/CustomersPage';
import { PlaceholderPage } from '@/features/PlaceholderPage';
import { ProductDetailPage } from '@/features/products/ProductDetailPage';
import { ProductsPage } from '@/features/products/ProductsPage';
import { PurchaseDetailPage, PurchasesListPage } from '@/features/purchases/PurchasePages';
import { PosPage } from '@/features/sales/PosPage';
import { SaleDetailPage } from '@/features/sales/SaleDetailPage';
import { SalesListPage } from '@/features/sales/SalesListPage';
import { MfsCashPage, TotalCashPage } from '@/features/cash/MfsCashPage';
import { Layout } from './Layout';
import { NAV_PAGES } from './nav';
import { RouteError } from './RouteError';

// Screens used every minute (sales, products, customers) load with the app. The rest are
// fetched the first time they are opened, so the app starts faster on a slow PC.
const CashPage = lazy(() =>
  import('@/features/cash/CashPage').then((m) => ({ default: m.CashPage })),
);
const CompanyDetailPage = lazy(() =>
  import('@/features/companies/CompanyDetailPage').then((m) => ({ default: m.CompanyDetailPage })),
);
const StockCountPage = lazy(() =>
  import('@/features/products/StockCountPage').then((m) => ({ default: m.StockCountPage })),
);
const MonthlyCostsPage = lazy(() =>
  import('@/features/costs/CostsPage').then((m) => ({ default: m.MonthlyCostsPage })),
);
const FixedCostsPage = lazy(() =>
  import('@/features/costs/CostsPage').then((m) => ({ default: m.FixedCostsPage })),
);
const ReportsPage = lazy(() =>
  import('@/features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const PurchaseFormPage = lazy(() =>
  import('@/features/purchases/PurchaseFormPage').then((m) => ({ default: m.PurchaseFormPage })),
);
const ReturnsListPage = lazy(() =>
  import('@/features/purchases/ReturnsListPage').then((m) => ({ default: m.ReturnsListPage })),
);
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const MfsAgentsPage = lazy(() =>
  import('@/features/mfs/MfsAgentsPage').then((m) => ({ default: m.MfsAgentsPage })),
);
const MfsListPage = lazy(() =>
  import('@/features/mfs/MfsListPage').then((m) => ({ default: m.MfsListPage })),
);
const MfsTxnPage = lazy(() =>
  import('@/features/mfs/MfsTxnPage').then((m) => ({ default: m.MfsTxnPage })),
);
const MfsWalletsPage = lazy(() =>
  import('@/features/mfs/MfsWalletsPage').then((m) => ({ default: m.MfsWalletsPage })),
);
const RechargeBalancePage = lazy(() =>
  import('@/features/recharge/RechargeBalancePage').then((m) => ({
    default: m.RechargeBalancePage,
  })),
);
const RechargeListPage = lazy(() =>
  import('@/features/recharge/RechargeListPage').then((m) => ({ default: m.RechargeListPage })),
);
const RechargeNewPage = lazy(() =>
  import('@/features/recharge/RechargeNewPage').then((m) => ({ default: m.RechargeNewPage })),
);
const InboxPage = lazy(() => import('@/bridge/InboxPage').then((m) => ({ default: m.InboxPage })));

/** Screens that are built. Every other menu item shows the placeholder page. */
const PAGES: Record<string, ReactNode> = {
  '/': <DashboardPage />,
  '/sales/new': <PosPage />,
  '/sales/list': <SalesListPage />,
  '/purchases/new': <PurchaseFormPage />,
  '/purchases/list': <PurchasesListPage />,
  '/purchases/returns': <ReturnsListPage />,
  '/medicine': <ProductsPage key="medicine" kind="medicine" />,
  '/variety': <ProductsPage key="variety" kind="variety" />,
  '/customers': <CustomersPage key="all" view="all" />,
  '/customers/dues': <CustomersPage key="dues" view="dues" />,
  '/customers/vip': <CustomersPage key="vip" view="vip" />,
  '/companies/medicine': <CompaniesPage key="medicine" group="medicine" />,
  '/companies/variety': <CompaniesPage key="variety" group="variety" />,
  '/cash/shop': <CashPage />,
  '/cash/mfs': <MfsCashPage />,
  '/cash/total': <TotalCashPage />,
  '/mfs/new': <MfsTxnPage />,
  '/mfs/list': <MfsListPage />,
  '/mfs/wallets': <MfsWalletsPage />,
  '/inbox': <InboxPage />,
  '/mfs/agents': <MfsAgentsPage />,
  '/companies/mfs': <CompaniesPage key="mfs" group="mfs" />,
  '/companies/recharge': <CompaniesPage key="recharge" group="recharge" />,
  '/recharge/new': <RechargeNewPage />,
  '/recharge/list': <RechargeListPage />,
  '/recharge/balance': <RechargeBalancePage />,
  '/costs/monthly': <MonthlyCostsPage />,
  '/costs/fixed': <FixedCostsPage />,
  '/reports': <ReportsPage />,
  '/settings': <SettingsPage />,
};

export const router = createHashRouter([
  {
    path: '/',
    element: <Layout />,
    errorElement: <RouteError />,
    children: [
      ...NAV_PAGES.map(({ path, labelKey }) => ({
        path: path === '/' ? undefined : path.slice(1),
        index: path === '/' ? true : undefined,
        element: PAGES[path] ?? <PlaceholderPage titleKey={labelKey} />,
        errorElement: <RouteError />,
      })),
      { path: 'medicine/:id', element: <ProductDetailPage key="medicine" kind="medicine" /> },
      { path: 'variety/:id', element: <ProductDetailPage key="variety" kind="variety" /> },
      { path: 'stock-count', element: <StockCountPage /> },
      { path: 'sales', element: <Navigate to="/sales/new" replace /> },
      { path: 'sales/:id', element: <SaleDetailPage /> },
      { path: 'customers/:id', element: <CustomerDetailPage /> },
      { path: 'purchases', element: <Navigate to="/purchases/new" replace /> },
      { path: 'purchases/:id', element: <PurchaseDetailPage /> },
      { path: 'companies', element: <Navigate to="/companies/medicine" replace /> },
      { path: 'cash', element: <Navigate to="/cash/shop" replace /> },
      { path: 'costs', element: <Navigate to="/costs/monthly" replace /> },
      { path: 'mfs', element: <Navigate to="/mfs/new" replace /> },
      // The inbox used to be a sub-menu of mobile banking.
      { path: 'mfs/inbox', element: <Navigate to="/inbox" replace /> },
      { path: 'recharge', element: <Navigate to="/recharge/new" replace /> },
      { path: 'companies/:id', element: <CompanyDetailPage /> },
    ],
  },
]);
