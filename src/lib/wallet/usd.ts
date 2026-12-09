/** A BTC/USD quote, as `useBitcoinPrice` gives it. */
interface Quote {
  USD: number;
}

export const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Sats in US dollars at the current price, or undefined while either is unknown. */
export function satsToUsd(sats: number | undefined, quote: Quote | undefined): number | undefined {
  return sats !== undefined && quote ? sats / 100_000_000 * quote.USD : undefined;
}

/** "≈ $1.23 USD", with tiny amounts shown as "< $0.01". */
export function approxUsd(dollars: number): string {
  return `${dollars > 0 && dollars < 0.01 ? '< $0.01' : `≈ ${usd.format(dollars)}`} USD`;
}
