import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/app/appContext';
import { PrintJob } from '@/app/print';
import { useSettings } from '@/app/settingsContext';
import { useSaleSettings, useShop } from '@/app/useShopData';
import { getCustomer } from '@/db/repos/customersRepo';
import { getSale, returnValue, type SaleItemDetail } from '@/db/repos/salesRepo';
import { dhakaDateOf, formatDate, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { formatTaka } from '@/domain/money';
import { formatQty } from '@/domain/qty';

/** One memo row per product: a line split across batches is shown as one. */
function mergeItems(items: SaleItemDetail[]) {
  const rows = new Map<string, SaleItemDetail & { gross: number }>();
  for (const item of items) {
    const key = `${item.product_id}|${item.mrp_per_pack}|${item.units_per_pack}`;
    const gross = item.line_total + item.line_discount;
    const row = rows.get(key);
    if (row) {
      row.qty += item.qty;
      row.line_total += item.line_total;
      row.gross += gross;
    } else {
      rows.set(key, { ...item, gross });
    }
  }
  return [...rows.values()];
}

/** Prints the memo of one sale, then calls `onDone`. */
export function MemoPrint({ saleId, onDone }: { saleId: string; onDone: () => void }) {
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const sale = useSaleSettings();
  const shop = useShop();

  const { data } = useQuery({
    queryKey: ['memo', saleId],
    queryFn: async () => {
      const detail = await getSale(ctx.db, saleId);
      const customer = detail?.sale.customer_id
        ? await getCustomer(ctx.db, detail.sale.customer_id)
        : null;
      return { detail, customer };
    },
  });
  const detail = data?.detail;

  const returned = detail
    ? detail.items.reduce((n, i) => n + returnValue(detail.sale, i, i.returned_qty), 0)
    : 0;
  const d = settings.digits;
  const money = (p: number) => formatTaka(p, d, { symbol: false });
  const unit = (u: string | null) => (u ? t(`units.${u}`, { defaultValue: u }) : '');

  return (
    <PrintJob size={sale.memoSize} ready={!!detail} onDone={onDone}>
      {detail && (
        <div style={{ lineHeight: 1.5 }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '1.35em', fontWeight: 700 }}>{shop.name}</div>
            {shop.address && <div>{shop.address}</div>}
            {shop.phone && <div>{withDigits(shop.phone, d)}</div>}
            {shop.drug_license_no && (
              <div>
                {t('memo.drugLicense')}: {shop.drug_license_no}
              </div>
            )}
          </div>
          <hr style={{ margin: '6px 0', border: 0, borderTop: '1px dashed #000' }} />
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <span>
              {t('term.memo')}: {withDigits(detail.sale.invoice_no, d)}
            </span>
            <span>{formatDate(dhakaDateOf(detail.sale.sold_at), settings.language, d)}</span>
          </div>
          <div>
            {t('term.customer')}: {detail.sale.customer_name ?? t('term.walkIn')}
          </div>
          {detail.sale.status === 'void' && (
            <div style={{ fontWeight: 700 }}>*** {t('sales.statusVoid')} ***</div>
          )}
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: 6 }}>
            <thead>
              <tr style={{ borderTop: '1px solid #000', borderBottom: '1px solid #000' }}>
                <th style={{ textAlign: 'left', padding: '2px 0' }}>{t('term.products')}</th>
                <th style={{ textAlign: 'right' }}>{t('stock.qty')}</th>
                <th style={{ textAlign: 'right' }}>{t('term.total')}</th>
              </tr>
            </thead>
            <tbody>
              {mergeItems(detail.items).map((item) => (
                <tr key={item.id}>
                  <td style={{ padding: '2px 0' }}>
                    {item.product_name}
                    {item.strength ? ` ${item.strength}` : ''}
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap', paddingLeft: 6 }}>
                    {formatQty(
                      item.qty,
                      {
                        unitsPerPack: item.units_per_pack,
                        baseLabel: unit(item.base_unit),
                        packLabel: unit(item.pack_unit),
                      },
                      d,
                    )}
                  </td>
                  <td style={{ textAlign: 'right', paddingLeft: 6 }}>{money(item.gross)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <hr style={{ margin: '6px 0', border: 0, borderTop: '1px dashed #000' }} />
          <table style={{ width: '100%' }}>
            <tbody>
              {(
                [
                  // The rows above show prices before any discount, so the discount line has
                  // to hold both the per-item discounts and the discount on the whole memo.
                  [
                    t('term.discount'),
                    detail.items.reduce((n, i) => n + i.line_total + i.line_discount, 0) -
                      detail.sale.total +
                      detail.sale.round_off,
                    false,
                  ],
                  [t('memo.roundOff'), detail.sale.round_off, false],
                  [t('term.total'), detail.sale.total, true],
                  [t('sales.returnedValue'), -returned, false],
                  [t('sales.netTotal'), returned > 0 ? detail.sale.total - returned : 0, true],
                  [t('term.paid'), detail.sale.paid, false],
                  [t('term.due'), detail.sale.due, false],
                ] as [string, number, boolean][]
              )
                .filter(([label, amount]) => amount !== 0 || label === t('term.total'))
                .map(([label, amount, bold]) => (
                  <tr key={label} style={bold ? { fontWeight: 700, fontSize: '1.1em' } : undefined}>
                    <td>{label}</td>
                    <td style={{ textAlign: 'right' }}>{money(amount)}</td>
                  </tr>
                ))}
              {data?.customer && data.customer.balance !== 0 && (
                <>
                  {/* Only right for a memo printed the day it was made: later the balance
                      has moved on and "balance minus this due" means nothing. */}
                  {detail.sale.status === 'completed' &&
                    dhakaDateOf(detail.sale.sold_at) === todayDhaka() &&
                    data.customer.balance - detail.sale.due !== 0 && (
                      <tr>
                        <td>{t('memo.previousDue')}</td>
                        <td style={{ textAlign: 'right' }}>
                          {money(data.customer.balance - detail.sale.due)}
                        </td>
                      </tr>
                    )}
                  <tr style={{ fontWeight: 700 }}>
                    <td>{t('memo.totalDue')}</td>
                    <td style={{ textAlign: 'right' }}>{money(data.customer.balance)}</td>
                  </tr>
                </>
              )}
            </tbody>
          </table>
          {shop.memo_footer && (
            <div style={{ textAlign: 'center', marginTop: 8 }}>{shop.memo_footer}</div>
          )}
        </div>
      )}
    </PrintJob>
  );
}
