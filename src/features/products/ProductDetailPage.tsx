import { useQuery } from '@tanstack/react-query';
import { Boxes, Pencil, Plus, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApp } from '@/app/appContext';
import { useSettings } from '@/app/settingsContext';
import { useSave } from '@/app/useSave';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { EmptyState } from '@/components/EmptyState';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateText, MoneyText, QtyText } from '@/components/values';
import {
  getProduct,
  listAlternatives,
  listBatches,
  listMovements,
  setProductActive,
  writeOffExpired,
} from '@/db/repos/productsRepo';
import type { BatchStockRow, ProductKind } from '@/db/schema';
import { dhakaDateOf, todayDhaka } from '@/domain/dates';
import { withDigits } from '@/domain/digits';
import { cn } from '@/lib/cn';
import { ExpiryBadge } from './ExpiryBadge';
import { ProductFormDialog } from './ProductForm';
import { ProductQrButton } from './ProductQr';
import { AdjustStockDialog, OpeningStockDialog, ReturnToCompanyDialog } from './StockDialogs';
import { DeleteDialog } from '@/components/DeleteDialog';
import { deleteProduct } from '@/db/repos/deleteRepo';

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-5 overflow-hidden rounded-xl border border-line bg-surface shadow-card">
      <div className="flex min-h-14 items-center gap-3 border-b border-line px-6 py-2">
        <h2 className="flex-1 text-lg font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const th = 'px-4 py-2 text-left text-sm font-medium text-muted first:pl-6 last:pr-6';
const td = 'px-4 py-2.5 first:pl-6 last:pr-6';

export function ProductDetailPage({ kind }: { kind: ProductKind }) {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { ctx } = useApp();
  const { settings } = useSettings();
  const { save } = useSave();
  const today = todayDhaka();
  const [editing, setEditing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [confirmActive, setConfirmActive] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const [adjusting, setAdjusting] = useState<BatchStockRow | null>(null);
  const [returning, setReturning] = useState<BatchStockRow | null>(null);
  const [writingOff, setWritingOff] = useState<BatchStockRow | null>(null);

  const { data: product, isPending } = useQuery({
    queryKey: ['product', id],
    queryFn: () => getProduct(ctx.db, id),
  });
  const { data: batches = [] } = useQuery({
    queryKey: ['product', id, 'batches'],
    queryFn: () => listBatches(ctx.db, id),
  });
  const { data: movements = [] } = useQuery({
    queryKey: ['product', id, 'movements'],
    queryFn: () => listMovements(ctx.db, id),
  });
  const { data: alternatives = [] } = useQuery({
    queryKey: ['product', id, 'alternatives', product?.updated_at],
    queryFn: () => (product ? listAlternatives(ctx.db, product) : []),
    enabled: !!product && product.kind === 'medicine',
  });

  if (isPending) return null;
  if (!product) return <PageHeader title={t('errors.notFound')} backTo={`/${kind}`} />;

  const qtyProps = {
    unitsPerPack: product.units_per_pack,
    baseUnit: product.base_unit,
    packUnit: product.pack_unit,
  };
  const low = product.reorder_level > 0 && product.stock_qty <= product.reorder_level;
  const subtitle = [
    product.name_bn,
    product.generic_name,
    product.dosage_form && t(`forms.${product.dosage_form}`, { defaultValue: product.dosage_form }),
    product.category,
    product.company_name,
  ]
    .filter(Boolean)
    .join(' · ');

  const stats: [string, ReactNode][] = [
    [
      t('term.stock'),
      <QtyText
        key="s"
        qty={product.stock_qty}
        {...qtyProps}
        className={cn(
          'text-xl font-semibold',
          product.stock_qty <= 0 ? 'text-danger' : low && 'text-warning',
        )}
      />,
    ],
    [t('term.expiry'), <ExpiryBadge key="e" date={product.nearest_expiry} today={today} />],
    [t('term.mrp'), <MoneyText key="m" paisa={product.mrp_per_pack} />],
    ...(product.loose_price
      ? ([[t('products.loosePrice'), <MoneyText key="lp" paisa={product.loose_price} />]] as [
          string,
          ReactNode,
        ][])
      : []),
    [
      t('term.purchasePrice'),
      product.purchase_price_per_pack != null ? (
        <MoneyText key="c" paisa={product.purchase_price_per_pack} />
      ) : (
        '—'
      ),
    ],
    [
      t('term.reorderLevel'),
      product.reorder_level > 0 ? (
        <QtyText key="r" qty={product.reorder_level} {...qtyProps} />
      ) : (
        '—'
      ),
    ],
    [t('term.rack'), product.rack ? withDigits(product.rack, settings.digits) : '—'],
  ];

  return (
    <div className="pb-6">
      <PageHeader
        backTo={`/${product.kind}`}
        title={
          <>
            {product.name}
            {product.strength && (
              <span className="ml-2 font-normal text-muted">{product.strength}</span>
            )}
            {!!product.rx_required && (
              <Badge tone="accent" className="ml-3 align-middle">
                {t('term.rxRequired')}
              </Badge>
            )}
            {!product.is_active && (
              <Badge className="ml-3 align-middle">{t('common.inactive')}</Badge>
            )}
          </>
        }
        subtitle={
          <>
            {subtitle}
            {product.indication && (
              <span className="mt-1 block text-ink">
                <span className="text-muted">{t('products.useFor')}:</span> {product.indication}
              </span>
            )}
          </>
        }
        actions={
          <>
            <ProductQrButton product={product} />
            <Button variant="outline" onClick={() => setConfirmActive(true)}>
              {t(product.is_active ? 'common.deactivate' : 'common.activate')}
            </Button>
            <Button variant="outline" className="text-danger" onClick={() => setDeleting(true)}>
              <Trash2 className="size-4" aria-hidden />
              {t('common.delete')}
            </Button>
            <Button variant="outline" onClick={() => setEditing(true)}>
              <Pencil className="size-4" aria-hidden />
              {t('common.edit')}
            </Button>
          </>
        }
      />

      <section className="grid grid-cols-6 gap-px overflow-hidden rounded-xl border border-line bg-line shadow-card">
        {stats.map(([label, value]) => (
          <div key={label} className="bg-surface px-4 py-3">
            <p className="text-sm text-muted">{label}</p>
            <div className="mt-0.5">{value}</div>
          </div>
        ))}
      </section>

      <Section
        title={t('products.batches')}
        action={
          <Button onClick={() => setOpening(true)}>
            <Plus className="size-5" aria-hidden />
            {t('stock.addOpening')}
          </Button>
        }
      >
        {batches.length === 0 ? (
          <EmptyState
            icon={Boxes}
            title={t('products.noBatches')}
            help={t('products.noBatchesHelp')}
          />
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-line bg-raised">
                <th className={th}>{t('term.batch')}</th>
                <th className={th}>{t('term.expiry')}</th>
                <th className={cn(th, 'text-right')}>{t('term.stock')}</th>
                <th className={cn(th, 'text-right')}>{t('term.mrp')}</th>
                <th className={cn(th, 'text-right')}>{t('term.purchasePrice')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => {
                const expired = !!b.expiry_date && b.expiry_date < today;
                return (
                  <tr key={b.batch_id} className="border-b border-line last:border-b-0">
                    <td className={td}>{b.batch_no ?? '—'}</td>
                    <td className={td}>
                      <ExpiryBadge date={b.expiry_date} today={today} />
                    </td>
                    <td className={cn(td, 'text-right font-medium')}>
                      <QtyText
                        qty={b.qty}
                        unitsPerPack={b.units_per_pack}
                        baseUnit={product.base_unit}
                        packUnit={product.pack_unit}
                      />
                    </td>
                    <td className={cn(td, 'text-right')}>
                      <MoneyText paisa={b.mrp_per_pack} />
                    </td>
                    <td className={cn(td, 'text-right')}>
                      <MoneyText paisa={b.purchase_price_per_pack} />
                    </td>
                    <td className={cn(td, 'text-right whitespace-nowrap')}>
                      {expired && b.qty > 0 && (
                        <Button variant="danger" className="mr-2" onClick={() => setWritingOff(b)}>
                          {t('stock.writeOff')}
                        </Button>
                      )}
                      {b.qty > 0 && product.company_id && (
                        <Button variant="outline" className="mr-2" onClick={() => setReturning(b)}>
                          {t('stock.returnToCompany')}
                        </Button>
                      )}
                      <Button variant="outline" onClick={() => setAdjusting(b)}>
                        {t('term.adjustment')}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>

      {product.kind === 'medicine' && (
        <Section title={t('term.alternatives')}>
          {alternatives.length === 0 ? (
            <p className="px-6 py-4 text-muted">{t('products.noAlternatives')}</p>
          ) : (
            <ul>
              {alternatives.map((a) => (
                <li key={a.id} className="border-b border-line last:border-b-0">
                  <Link
                    to={`/medicine/${a.id}`}
                    className="flex items-center gap-4 px-6 py-3 hover:bg-raised"
                  >
                    <span className="flex-1 font-medium">
                      {a.name} <span className="font-normal text-muted">{a.company_name}</span>
                    </span>
                    <QtyText
                      qty={a.stock_qty}
                      unitsPerPack={a.units_per_pack}
                      baseUnit={a.base_unit}
                      packUnit={a.pack_unit}
                    />
                    <MoneyText paisa={a.mrp_per_pack} className="w-24 text-right" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Section title={t('products.movements')}>
        {movements.length === 0 ? (
          <p className="px-6 py-4 text-muted">{t('products.noMovements')}</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-line bg-raised">
                <th className={th}>{t('common.date')}</th>
                <th className={th}>{t('products.movementType')}</th>
                <th className={th}>{t('term.batch')}</th>
                <th className={cn(th, 'text-right')}>{t('stock.qty')}</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id} className="border-b border-line last:border-b-0">
                  <td className={td}>
                    <DateText date={dhakaDateOf(m.moved_at)} />
                  </td>
                  <td className={td}>{t(`movement.${m.type}`)}</td>
                  <td className={td}>{m.batch_no ?? '—'}</td>
                  <td
                    className={cn(
                      td,
                      'text-right font-medium',
                      m.qty < 0 ? 'text-danger' : 'text-success',
                    )}
                  >
                    {m.qty > 0 && '+'}
                    <QtyText qty={m.qty} {...qtyProps} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <ProductFormDialog
        open={editing}
        onOpenChange={setEditing}
        kind={product.kind}
        product={product}
      />
      <OpeningStockDialog open={opening} onOpenChange={setOpening} product={product} />
      <AdjustStockDialog
        open={!!adjusting}
        onOpenChange={(open) => !open && setAdjusting(null)}
        product={product}
        batch={adjusting}
      />
      <ReturnToCompanyDialog
        open={!!returning}
        onOpenChange={(open) => !open && setReturning(null)}
        product={product}
        batch={returning}
      />
      <ConfirmDialog
        open={confirmActive}
        onOpenChange={setConfirmActive}
        title={t(product.is_active ? 'products.deactivateTitle' : 'products.activateTitle', {
          name: product.name,
        })}
        description={t(product.is_active ? 'products.deactivateBody' : 'products.activateBody')}
        danger={!!product.is_active}
        onConfirm={() => void save(() => setProductActive(ctx, product.id, !product.is_active))}
      />
      <DeleteDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('delete.productTitle')}
        name={product.name}
        description={t('delete.productBody')}
        onConfirm={() =>
          void save(() => deleteProduct(ctx, product.id), 'common.deleted').then(
            (ok) => ok && navigate(`/${kind}`),
          )
        }
      />
      <ConfirmDialog
        open={!!writingOff}
        onOpenChange={(open) => !open && setWritingOff(null)}
        title={t('stock.writeOffTitle')}
        description={t('stock.writeOffBody', { batch: writingOff?.batch_no ?? '—' })}
        danger
        onConfirm={() => {
          if (writingOff) {
            void save(() => writeOffExpired(ctx, writingOff.batch_id, today), 'stock.writtenOff');
          }
        }}
      />
    </div>
  );
}
