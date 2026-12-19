/** A bitcoin price in the chosen currency, as `useBitcoinPrice` gives it. */
interface Quote {
  rate: number;
  currency: string;
}

const formats = new Map<string, Intl.NumberFormat>();
/** Money in a currency, written the same way everywhere ("$1.23", "€1.23", "¥123"). */
export function fiatFormat(currency: string): Intl.NumberFormat {
  let format = formats.get(currency);
  if (!format) formats.set(currency, (format = new Intl.NumberFormat('en-US', { style: 'currency', currency })));
  return format;
}

/** Sats in the quote's currency at the current price, or undefined while either is unknown. */
export function satsToFiat(sats: number | undefined, quote: Quote | undefined): number | undefined {
  return sats !== undefined && quote ? sats / 100_000_000 * quote.rate : undefined;
}

/** "≈ $1.23 USD", with tiny amounts shown as "< $0.01 USD". */
export function approxFiat(amount: number, currency: string): string {
  const format = fiatFormat(currency);
  const least = 10 ** -(format.resolvedOptions().maximumFractionDigits ?? 2);
  return `${amount > 0 && amount < least ? `< ${format.format(least)}` : `≈ ${format.format(amount)}`} ${currency}`;
}
