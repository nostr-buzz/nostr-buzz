import { QRCodeCanvas } from '@/components/ui/qrcode';

export function PaymentQRCode({ invoice }: { invoice: string }) {
  // Uppercase Bech32 fits QR alphanumeric mode. Leave mixed-case inputs invalid.
  const encoded = invoice === invoice.toLowerCase() ? invoice.toUpperCase() : invoice;
  return (
    <QRCodeCanvas key={encoded} value={`LIGHTNING:${encoded}`} level="L" scale={8} margin={4}
      className="w-full! max-w-88 [image-rendering:pixelated]" />
  );
}
