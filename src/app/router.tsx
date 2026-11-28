import type { ReactNode } from 'react';
import { createHashRouter, Navigate } from 'react-router-dom';
import { CashPage } from '@/features/cash/CashPage';
import { CompaniesPage } from '@/features/companies/CompaniesPage';
import { CompanyDetailPage } from '@/features/companies/CompanyDetailPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { CustomerDetailPage } from '@/features/customers/CustomerDetailPage';
import { CustomersPage } from '@/features/customers/CustomersPage';
import { PlaceholderPage } from '@/features/PlaceholderPage';
import { ProductDetailPage } from '@/features/products/ProductDetailPage';
import { ProductsPage } from '@/features/products/ProductsPage';
import { StockCountPage } from '@/features/products/StockCountPage';
import { ReportsPage } from '@/features/reports/ReportsPage';
import { PurchaseFormPage } from '@/features/purchases/PurchaseFormPage';
import { PurchaseDetailPage, PurchasesListPage } from '@/features/purchases/PurchasePages';
import { ReturnsListPage } from '@/features/purchases/ReturnsListPage';
import { PosPage } from '@/features/sales/PosPage';
import { SaleDetailPage } from '@/features/sales/SaleDetailPage';
import { SalesListPage } from '@/features/sales/SalesListPage';
import { SettingsPage } from '@/features/settings/SettingsPage';
import { MfsCashPage, TotalCashPage } from '@/features/cash/MfsCashPage';
import { MfsAgentsPage } from '@/features/mfs/MfsAgentsPage';
import { MfsListPage } from '@/features/mfs/MfsListPage';
import { MfsTxnPage } from '@/features/mfs/MfsTxnPage';
import { MfsWalletsPage } from '@/features/mfs/MfsWalletsPage';
import { RechargeBalancePage } from '@/features/recharge/RechargeBalancePage';
import { RechargeListPage } from '@/features/recharge/RechargeListPage';
import { RechargeNewPage } from '@/features/recharge/RechargeNewPage';
import { InboxPage } from '@/bridge/InboxPage';
import { Layout } from './Layout';
import { NAV_PAGES } from './nav';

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
  '/mfs/inbox': <InboxPage />,
  '/mfs/agents': <MfsAgentsPage />,
  '/companies/mfs': <CompaniesPage key="mfs" group="mfs" />,
  '/companies/recharge': <CompaniesPage key="recharge" group="recharge" />,
  '/recharge/new': <RechargeNewPage />,
  '/recharge/list': <RechargeListPage />,
  '/recharge/balance': <RechargeBalancePage />,
  '/reports': <ReportsPage />,
  '/settings': <SettingsPage />,
};

export const router = createHashRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      ...NAV_PAGES.map(({ path, labelKey }) => ({
        path: path === '/' ? undefined : path.slice(1),
        index: path === '/' ? true : undefined,
        element: PAGES[path] ?? <PlaceholderPage titleKey={labelKey} />,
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
      { path: 'mfs', element: <Navigate to="/mfs/new" replace /> },
      { path: 'recharge', element: <Navigate to="/recharge/new" replace /> },
      { path: 'companies/:id', element: <CompanyDetailPage /> },
    ],
  },
]);
