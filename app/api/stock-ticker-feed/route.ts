import { NextRequest, NextResponse } from 'next/server';
import { SP500_SYMBOLS, SYMBOL_NAMES } from '@/app/stockBubbles/stockSymbols';

// Force dynamic execution so every client refresh fetches fresh financial feeds
export const dynamic = 'force-dynamic';

/**
 * Supported financial feed categories fetched sequentially:
 * Phase 1: 'news'     -> 1 news item per ticker
 * Phase 2: 'earnings' -> 1 upcoming earnings report (today through +7 days) per ticker
 * Phase 3: 'insider'  -> 1 insider trading item per ticker
 */
export type TickerFeedCategory = 'news' | 'earnings' | 'insider';

/**
 * Normalized item returned to StockNewsTickerBar and the Side Navigation News panel.
 */
export interface TickerFeedItem {
  id: string;
  category: TickerFeedCategory;
  symbol: string;
  companyName: string;
  headline: string;
  dateLabel: string;
  source: string;
  url: string;
  sortTimestamp: number;
  isUpcoming: boolean; // True for upcoming earnings calendar events (today through +7 days)
}

// Number of stock tickers queried per batch (10 tickers every 5 seconds)
const TICKER_BATCH_SIZE = 10;

// Minimum insider trade dollar value (shares * price) to include in the feed
const MIN_INSIDER_TRADE_VALUE = 1_000_000;

// Cache Nasdaq earnings calendar day responses briefly (5 minutes) so Phase 2 batches
// stay fast and avoid hitting Nasdaq rate limits across consecutive 5-second requests.
const EARNINGS_CALENDAR_CACHE_TTL_MS = 5 * 60 * 1000;
const earningsCalendarCache = new Map<string, { fetchedAt: number; rows: Record<string, unknown>[] }>();

const NASDAQ_HEADERS: HeadersInit = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  'Accept': 'application/json, text/plain, */*',
};

/**
 * Format a Date object as YYYY-MM-DD in UTC for Nasdaq calendar API queries.
 */
function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Parse MM/DD/YYYY or ISO date strings into epoch milliseconds (0 if invalid).
 */
function parseFlexibleDate(dateValue?: string): number {
  if (!dateValue) return 0;
  const parsed = Date.parse(dateValue);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Format an ISO timestamp into a short readable label (e.g. "Dec 30").
 */
function formatShortTimestamp(dateValue?: string): string {
  if (!dateValue) return '';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return dateValue;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Check if a historical timestamp falls within the past 7 days through the next 7 days.
 */
function isWithinFeedDateRange(timestampMs: number): boolean {
  const nowMs = Date.now();
  const pastWeekStartMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const upcomingWeekEndMs = nowMs + 7 * 24 * 60 * 60 * 1000;
  return timestampMs >= pastWeekStartMs && timestampMs <= upcomingWeekEndMs;
}

/**
 * Return the exact slice of stock tickers from SP500_SYMBOLS for the requested batch index.
 * Does NOT wrap around so the client knows when a phase has completed all stocks.
 */
function getStockSymbolBatch(batchIndex: number, batchSize = TICKER_BATCH_SIZE): {
  batchSymbols: string[];
  startIndex: number;
  endIndex: number;
  totalStocks: number;
  totalBatches: number;
  isComplete: boolean;
} {
  const totalStocks = SP500_SYMBOLS.length;
  const totalBatches = Math.ceil(totalStocks / batchSize);
  const startIndex = batchIndex * batchSize;

  if (totalStocks === 0 || startIndex >= totalStocks) {
    return {
      batchSymbols: [],
      startIndex,
      endIndex: totalStocks,
      totalStocks,
      totalBatches,
      isComplete: true,
    };
  }

  const endIndex = Math.min(startIndex + batchSize, totalStocks);
  const batchSymbols = SP500_SYMBOLS.slice(startIndex, endIndex);

  return {
    batchSymbols,
    startIndex,
    endIndex,
    totalStocks,
    totalBatches,
    isComplete: endIndex >= totalStocks,
  };
}

/**
 * PHASE 1: Fetch at most 1 latest news item for EACH stock ticker in the 10-ticker batch.
 * Requests per-symbol in parallel so high-volume stocks (e.g., AAPL) do not crowd out other tickers.
 */
async function fetchOneNewsPerTicker(batchSymbols: string[]): Promise<TickerFeedItem[]> {
  if (batchSymbols.length === 0) return [];

  const apiKey = process.env.NEXT_PUBLIC_ALPACA_API_KEY;
  const secretKey = process.env.NEXT_PUBLIC_ALPACA_SECRET_KEY;

  if (!apiKey || !secretKey) {
    console.warn('[stock-ticker-feed] Alpaca API keys missing; skipping news fetch.');
    return [];
  }

  const perTickerResults = await Promise.allSettled(
    batchSymbols.map(async (symbol): Promise<TickerFeedItem | null> => {
      const encodedSymbol = encodeURIComponent(symbol);
      const url = `https://data.alpaca.markets/v1beta1/news?symbols=${encodedSymbol}&limit=5&sort=desc`;

      const response = await fetch(url, {
        headers: {
          'APCA-API-KEY-ID': apiKey,
          'APCA-API-SECRET-KEY': secretKey,
        },
        cache: 'no-store',
      });

      if (!response.ok) {
        console.warn(`[stock-ticker-feed] Alpaca news HTTP ${response.status} for ${symbol}`);
        return null;
      }

      const payload = await response.json();
      const rawArticles = Array.isArray(payload?.news) ? payload.news : [];

      for (const article of rawArticles) {
        if (!article?.headline) continue;
        const articleTimestamp = parseFlexibleDate(article.created_at);
        if (!isWithinFeedDateRange(articleTimestamp)) continue;

        return {
          id: `news-${article.id ?? `${symbol}-${articleTimestamp}`}`,
          category: 'news',
          symbol,
          companyName: SYMBOL_NAMES[symbol] || symbol,
          headline: String(article.headline).trim(),
          dateLabel: formatShortTimestamp(article.created_at),
          source: article.source || 'Alpaca News',
          url: article.url || '',
          sortTimestamp: articleTimestamp,
          isUpcoming: false, // News articles are already published
        };
      }

      return null;
    })
  );

  return perTickerResults
    .filter((res): res is PromiseFulfilledResult<TickerFeedItem | null> => res.status === 'fulfilled')
    .map((res) => res.value)
    .filter((item): item is TickerFeedItem => item !== null);
}

/**
 * Helper: Fetch Nasdaq earnings calendar rows for a single YYYY-MM-DD date string with caching.
 */
async function getNasdaqEarningsCalendarRows(dateStr: string): Promise<Record<string, unknown>[]> {
  const cached = earningsCalendarCache.get(dateStr);
  if (cached && Date.now() - cached.fetchedAt < EARNINGS_CALENDAR_CACHE_TTL_MS) {
    return cached.rows;
  }

  const response = await fetch(
    `https://api.nasdaq.com/api/calendar/earnings?date=${dateStr}`,
    { headers: NASDAQ_HEADERS, cache: 'no-store' }
  );

  if (!response.ok) {
    return [];
  }

  const json = await response.json();
  const rows = Array.isArray(json?.data?.rows) ? json.data.rows : [];
  earningsCalendarCache.set(dateStr, { fetchedAt: Date.now(), rows });
  return rows;
}

/**
 * PHASE 2: Fetch at most 1 UPCOMING earnings report (today through the coming 7 days)
 * for EACH stock ticker in the 10-ticker batch. Picks the soonest upcoming report per ticker.
 */
async function fetchOneUpcomingEarningsPerTicker(
  batchSymbols: string[]
): Promise<TickerFeedItem[]> {
  if (batchSymbols.length === 0) return [];

  const batchSymbolSet = new Set<string>(batchSymbols);
  const now = new Date();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  // Build upcoming date strings: today through +7 days (coming week)
  const upcomingDates: string[] = [];
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    const checkDate = new Date(todayUtc.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    upcomingDates.push(formatIsoDate(checkDate));
  }

  // Track the soonest upcoming earnings item found for each ticker in this batch
  const soonestBySymbol = new Map<string, TickerFeedItem>();

  const calendarResults = await Promise.allSettled(
    upcomingDates.map(async (dateStr) => ({
      dateStr,
      rows: await getNasdaqEarningsCalendarRows(dateStr),
    }))
  );

  for (const result of calendarResults) {
    if (result.status !== 'fulfilled') continue;
    const { dateStr, rows } = result.value;
    const earningsTimestamp = parseFlexibleDate(dateStr);

    for (const row of rows) {
      const symbol = String(row.symbol || '').trim().toUpperCase();
      if (!batchSymbolSet.has(symbol)) continue;

      const existing = soonestBySymbol.get(symbol);
      if (existing && existing.sortTimestamp <= earningsTimestamp) {
        continue;
      }

      const timeLabel =
        row.time === 'time-after-hours'
          ? 'After Hours'
          : row.time === 'time-pre-market'
            ? 'Pre-Market'
            : 'Scheduled';
      const forecastText = row.epsForecast ? `Est. EPS ${String(row.epsForecast)}` : 'Earnings Scheduled';
      const quarterText = row.fiscalQuarterEnding ? ` (${String(row.fiscalQuarterEnding)})` : '';

      soonestBySymbol.set(symbol, {
        id: `earnings-upcoming-${symbol}-${dateStr}`,
        category: 'earnings',
        symbol,
        companyName: SYMBOL_NAMES[symbol] || String(row.name || symbol),
        headline: `Upcoming Earnings${quarterText}: ${forecastText} • ${timeLabel}`,
        dateLabel: dateStr,
        source: 'Nasdaq Earnings',
        url: `https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/earnings`,
        sortTimestamp: earningsTimestamp,
        isUpcoming: true, // Always upcoming (today through coming week)
      });
    }
  }

  // Preserve the order of tickers in batchSymbols
  return batchSymbols
    .map((symbol) => soonestBySymbol.get(symbol))
    .filter((item): item is TickerFeedItem => item !== undefined);
}

/**
 * PHASE 3: Fetch at most 1 recent insider trading item for EACH stock ticker in the 10-ticker batch.
 * Filters to filings within the past 7 days and trades exceeding $1,000,000 in total value.
 */
async function fetchOneInsiderTradePerTicker(batchSymbols: string[]): Promise<TickerFeedItem[]> {
  if (batchSymbols.length === 0) return [];

  const perTickerResults = await Promise.allSettled(
    batchSymbols.map(async (symbol): Promise<TickerFeedItem | null> => {
      const response = await fetch(
        `https://api.nasdaq.com/api/company/${encodeURIComponent(symbol)}/insider-trades`,
        { headers: NASDAQ_HEADERS, cache: 'no-store' }
      );
      if (!response.ok) return null;

      const json = await response.json();
      const rows = json?.data?.transactionTable?.table?.rows;
      if (!Array.isArray(rows) || rows.length === 0) return null;

      // Prefer transactions with an explicit share price, falling back to the latest rows
      const pricedRows = rows.filter((row) => row.lastPrice && row.lastPrice !== '$0.00');
      const candidateRows = pricedRows.length > 0 ? pricedRows : rows;

      for (const row of candidateRows) {
        const sharesStr = row.sharesTraded ? String(row.sharesTraded).replace(/,/g, '') : '';
        const shares = sharesStr ? parseFloat(sharesStr) : 0;
        const priceStr =
          row.lastPrice && row.lastPrice !== '$0.00'
            ? String(row.lastPrice).replace('$', '').replace(/,/g, '')
            : '';
        const price = priceStr ? parseFloat(priceStr) : 0;
        const transactionValue = shares * price;

        if (transactionValue < MIN_INSIDER_TRADE_VALUE) continue;

        const filingTimestamp = parseFlexibleDate(row.lastDate);
        if (!isWithinFeedDateRange(filingTimestamp)) continue;

        const insiderName = String(row.insider || 'Insider').trim();
        const relation = row.relation ? ` (${row.relation})` : '';
        const action = String(row.transactionType || 'Trade').trim();
        const sharesDisplay = row.sharesTraded ? `${row.sharesTraded} shares` : '';
        const pricePart = row.lastPrice && row.lastPrice !== '$0.00' ? ` @ ${row.lastPrice}` : '';

        return {
          id: `insider-${symbol}-${row.lastDate || 'recent'}-${insiderName.replace(/\s+/g, '-').toLowerCase()}`,
          category: 'insider',
          symbol,
          companyName: SYMBOL_NAMES[symbol] || symbol,
          headline: `${insiderName}${relation}: ${action} ${sharesDisplay}${pricePart}`
            .replace(/\s+/g, ' ')
            .trim(),
          dateLabel: row.lastDate || '',
          source: 'Insider Filing',
          url: row.url
            ? `https://www.nasdaq.com${row.url}`
            : `https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/insider-activity`,
          sortTimestamp: filingTimestamp,
          isUpcoming: false, // Insider filings are historical disclosures
        };
      }

      return null;
    })
  );

  return perTickerResults
    .filter((res): res is PromiseFulfilledResult<TickerFeedItem | null> => res.status === 'fulfilled')
    .map((res) => res.value)
    .filter((item): item is TickerFeedItem => item !== null);
}

/**
 * Parse the requested phase category query parameter safely (defaults to 'news').
 */
function parseRequestedCategory(categoryParam: string | null): TickerFeedCategory {
  if (categoryParam === 'earnings') return 'earnings';
  if (categoryParam === 'insider') return 'insider';
  return 'news';
}

export async function GET(request: NextRequest) {
  const category = parseRequestedCategory(request.nextUrl.searchParams.get('category'));
  const batchParam = request.nextUrl.searchParams.get('batch');
  const parsedBatch = Number.parseInt(batchParam || '0', 10);
  const batchIndex = Number.isNaN(parsedBatch) || parsedBatch < 0 ? 0 : parsedBatch;

  // Select the exact 10-ticker slice from SP500_SYMBOLS (no wrap-around)
  const {
    batchSymbols,
    startIndex,
    endIndex,
    totalStocks,
    totalBatches,
    isComplete,
  } = getStockSymbolBatch(batchIndex, TICKER_BATCH_SIZE);

  if (batchSymbols.length === 0) {
    return NextResponse.json({
      items: [],
      category,
      counts: { returned: 0 },
      batchIndex,
      batchSize: TICKER_BATCH_SIZE,
      totalBatches,
      totalStocks,
      startIndex,
      endIndex,
      queriedSymbols: [],
      isComplete: true,
      fetchedAt: new Date().toISOString(),
    });
  }

  // Fetch 1 item per ticker strictly for the active phase category
  let items: TickerFeedItem[] = [];
  if (category === 'news') {
    items = await fetchOneNewsPerTicker(batchSymbols);
  } else if (category === 'earnings') {
    items = await fetchOneUpcomingEarningsPerTicker(batchSymbols);
  } else {
    items = await fetchOneInsiderTradePerTicker(batchSymbols);
  }

  return NextResponse.json({
    items,
    category,
    counts: { returned: items.length },
    batchIndex,
    batchSize: TICKER_BATCH_SIZE,
    totalBatches,
    totalStocks,
    startIndex,
    endIndex,
    queriedSymbols: batchSymbols,
    isComplete,
    fetchedAt: new Date().toISOString(),
  });
}
