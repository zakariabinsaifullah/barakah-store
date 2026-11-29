import { MessageCircle, Phone, QrCode } from 'lucide-react';
import { Popover } from 'radix-ui';
import qrcode from 'qrcode-generator';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { telLink, whatsappLink } from '@/domain/phone';
import { cn } from '@/lib/cn';

type Mode = 'call' | 'whatsapp';

/** The QR picture, drawn here on the computer (no internet): one SVG path for all dark squares. */
export function QrImage({
  text,
  label,
  className,
}: {
  text: string;
  label: string;
  /** Size and corners; a large square by default. */
  className?: string;
}) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let y = 0; y < count; y++)
      for (let x = 0; x < count; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
    return { size: count, path: d };
  }, [text]);
  const quiet = 3; // white border the phone camera needs around the code
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`}
      shapeRendering="crispEdges"
      // Always black on white, in the dark theme too, or cameras cannot read it.
      className={cn('bg-white', className ?? 'size-56 rounded-lg')}
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

/**
 * A small QR button for a mobile number. Scanning the code with a phone's camera opens the
 * dialler with the number filled in (or a WhatsApp chat), so nobody has to type it.
 */
export function PhoneQr({
  phone,
  name,
  className,
}: {
  phone: string;
  name?: string | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>('call');
  const tel = telLink(phone);
  const wa = whatsappLink(phone);
  // A number the app cannot understand (old data) is still shown as typed.
  const text = mode === 'whatsapp' && wa ? wa : (tel ?? `tel:${phone}`);
  // A mobile number is always in English digits.
  const shown = phone;

  return (
    <Popover.Root onOpenChange={(open) => !open && setMode('call')}>
      <Popover.Trigger
        title={t('phoneQr.open')}
        aria-label={`${t('phoneQr.open')}: ${shown}`}
        // Inside a table row, the click must not also open the row.
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-line text-muted transition-colors hover:bg-raised hover:text-ink data-[state=open]:border-accent data-[state=open]:text-accent',
          className,
        )}
      >
        <QrCode className="size-4" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={8}
          collisionPadding={12}
          onClick={(e) => e.stopPropagation()}
          className="popup-fade z-50 w-72 rounded-xl border border-line bg-surface p-4 text-center shadow-xl"
        >
          {name && <p className="truncate font-semibold">{name}</p>}
          <p className="text-lg font-semibold tracking-wide tabular-nums">{shown}</p>
          <div className="mt-3 flex justify-center">
            <QrImage text={text} label={`${t('phoneQr.open')}: ${shown}`} />
          </div>
          {wa && (
            <div role="group" className="mt-3 flex rounded-lg border border-line bg-raised p-0.5">
              {(
                [
                  ['call', Phone, 'phoneQr.call'],
                  ['whatsapp', MessageCircle, 'phoneQr.whatsapp'],
                ] as const
              ).map(([value, Icon, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                  className={cn(
                    'flex min-h-9 flex-1 items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors',
                    mode === value ? 'bg-primary text-primary-fg' : 'text-muted hover:text-ink',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {t(label)}
                </button>
              ))}
            </div>
          )}
          <p className="mt-3 text-sm text-muted">
            {t(mode === 'whatsapp' ? 'phoneQr.hintWhatsapp' : 'phoneQr.hintCall')}
          </p>
          <Popover.Arrow className="fill-(--surface)" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** A mobile number with its QR button beside it. */
export function PhoneNumber({
  phone,
  name,
  className,
}: {
  phone: string;
  name?: string | null;
  className?: string;
}) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {/* A mobile number is always in English digits: as typed, as printed, as dialled. */}
      <span className="tabular-nums">{phone}</span>
      <PhoneQr phone={phone} name={name} />
    </span>
  );
}
