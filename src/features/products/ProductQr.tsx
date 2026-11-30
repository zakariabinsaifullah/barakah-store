import { Printer, QrCode } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PrintJob } from '@/app/print';
import { useSettings } from '@/app/settingsContext';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { QrImage } from '@/components/PhoneQr';
import { Button } from '@/components/ui/button';
import { FormActions, FormDialog } from '@/components/ui/dialog';
import type { ProductRow } from '@/db/schema';
import { withDigits } from '@/domain/digits';
import { formatTaka } from '@/domain/money';
import { productQrText } from '@/domain/productCode';
import { cn } from '@/lib/cn';

type LabelProduct = Pick<
  ProductRow,
  'id' | 'name' | 'name_bn' | 'strength' | 'mrp_per_pack' | 'pack_unit' | 'base_unit'
>;

/** Labels on one A4 sheet: 4 across, 7 down. */
export const LABELS_PER_PAGE = 28;

/** One sticker: the QR code with the name and MRP under it, so a person can read it too. */
function Label({ product }: { product: LabelProduct }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const unit = product.pack_unit ?? product.base_unit;
  return (
    <div className="qr-label">
      <QrImage
        text={productQrText(product.id)}
        label={product.name}
        className="qr-label-code bg-white"
      />
      <p className="qr-label-name">
        {product.name}
        {product.strength ? ` ${withDigits(product.strength, settings.digits)}` : ''}
      </p>
      {product.name_bn && <p className="qr-label-sub">{product.name_bn}</p>}
      <p className="qr-label-sub">
        {t('term.mrp')} {formatTaka(product.mrp_per_pack, settings.digits)} /{' '}
        {t(`units.${unit}`, { defaultValue: unit })}
      </p>
    </div>
  );
}

/** Prints QR labels on A4 paper, then calls `onDone`. */
export function QrLabelsPrint({
  products,
  copies = 1,
  onDone,
}: {
  products: LabelProduct[];
  /** Labels for each product (a full sheet of one product is LABELS_PER_PAGE). */
  copies?: number;
  onDone: () => void;
}) {
  const labels = products.flatMap((p) =>
    Array.from({ length: copies }, (_, i) => <Label key={`${p.id}-${i}`} product={p} />),
  );
  return (
    <PrintJob size="a4" ready onDone={onDone}>
      <div className="qr-sheet">{labels}</div>
    </PrintJob>
  );
}

/** "QR code" button on a product's page: shows the code and prints labels of it. */
export function ProductQrButton({ product }: { product: LabelProduct }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [open, setOpen] = useState(false);
  const [copies, setCopies] = useState(0);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <QrCode className="size-4" aria-hidden />
        {t('productQr.button')}
      </Button>
      <FormDialog
        open={open}
        onOpenChange={setOpen}
        title={t('productQr.title', { name: product.name })}
      >
        <div className="flex flex-col items-center gap-3 text-center">
          <QrImage text={productQrText(product.id)} label={product.name} />
          <p className="text-muted">{t('productQr.hint')}</p>
        </div>
        <FormActions>
          <Button variant="outline" onClick={() => setCopies(1)}>
            <Printer className="size-4" aria-hidden />
            {t('productQr.printOne')}
          </Button>
          <Button onClick={() => setCopies(LABELS_PER_PAGE)}>
            <Printer className="size-4" aria-hidden />
            {t('productQr.printPage', {
              count: withDigits(String(LABELS_PER_PAGE), settings.digits),
            })}
          </Button>
        </FormActions>
      </FormDialog>
      {copies > 0 && (
        <QrLabelsPrint products={[product]} copies={copies} onDone={() => setCopies(0)} />
      )}
    </>
  );
}

/** "Print QR labels" on a product list: one label for each product the list shows. */
export function PrintListQrButton({ products }: { products: LabelProduct[] }) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [asking, setAsking] = useState(false);
  const [printing, setPrinting] = useState<LabelProduct[] | null>(null);
  const d = (n: number) => withDigits(String(n), settings.digits);
  return (
    <>
      <Button variant="outline" onClick={() => setAsking(true)} disabled={products.length === 0}>
        <QrCode className="size-4" aria-hidden />
        {t('productQr.printList')}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('productQr.printList')}
        description={t('productQr.printListBody', {
          count: d(products.length),
          pages: d(Math.ceil(products.length / LABELS_PER_PAGE)),
        })}
        confirmLabel={t('common.print')}
        onConfirm={() => {
          setAsking(false);
          setPrinting(products);
        }}
      />
      {printing && <QrLabelsPrint products={printing} onDone={() => setPrinting(null)} />}
    </>
  );
}

/**
 * A small QR button for a row of the product table: the code opens over the list, big enough
 * to scan from the screen with the helper app, and can be printed as one label.
 */
export function ProductQrPopover({
  product,
  className,
}: {
  product: LabelProduct;
  className?: string;
}) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const [printing, setPrinting] = useState(false);
  const title = `${t('productQr.button')}: ${product.name}`;
  return (
    <>
      <Popover.Root>
        <Popover.Trigger
          title={title}
          aria-label={title}
          // Inside a table row, the click must not also open the product.
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:bg-raised hover:text-ink data-[state=open]:border-accent data-[state=open]:text-accent',
            className,
          )}
        >
          <QrCode className="size-5" aria-hidden />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            side="left"
            sideOffset={8}
            collisionPadding={12}
            onClick={(e) => e.stopPropagation()}
            className="popup-fade z-50 w-80 rounded-xl border border-line bg-surface p-4 text-center shadow-xl"
          >
            <p className="truncate font-semibold">
              {product.name}
              {product.strength && (
                <span className="ml-1.5 font-normal text-muted">
                  {withDigits(product.strength, settings.digits)}
                </span>
              )}
            </p>
            {product.name_bn && <p className="truncate text-sm text-muted">{product.name_bn}</p>}
            <div className="mt-3 flex justify-center">
              <QrImage
                text={productQrText(product.id)}
                label={title}
                className="size-60 rounded-lg"
              />
            </div>
            <p className="mt-3 text-sm text-muted">{t('productQr.scanHint')}</p>
            <Button variant="outline" className="mt-3 w-full" onClick={() => setPrinting(true)}>
              <Printer className="size-4" aria-hidden />
              {t('productQr.printOne')}
            </Button>
            <Popover.Arrow className="fill-(--surface)" />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {printing && <QrLabelsPrint products={[product]} onDone={() => setPrinting(false)} />}
    </>
  );
}
