import { NextRequest, NextResponse } from 'next/server';
import { SP500_SYMBOLS, SYMBOL_NAMES } from '@/app/stockBubbles/stockSymbols';

// Force dynamic execution so every client refresh fetches fresh financial feeds
export const dynamic = 'force-dynamic';

/**
 * Supported financial feed categories that alternate in the ticker bar.
 */
export type TickerFeedCategory = 'news' | 'earnings' | 'insider';

/**
 * Normalized item returned to the StockNewsTickerBar UI component.
 * Keeping every field explicit makes debugging API responses straightforward.
 * Added isUpcoming flag to identify future-dated earnings events for "Upcoming" badge display.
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
  isUpcoming: boolean; // True for future-dated earnings (upcoming week)
}

/**
 * Calculate the date range boundaries for filtering feed items.
 * Returns [pastWeekStartMs, upcomingWeekEndMs] in epoch milliseconds.
 * - Past week: 7 days ago from now
 * - Upcoming week: 7 days from now
 */
function getFeedDateRange(): [number, number] {
  const now = new Date();
  const pastWeekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const upcomingWeekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  return [pastWeekStart.getTime(), upcomingWeekEnd.getTime()];
}

/**
 * Check if a timestamp falls within the allowed feed date range (past week to upcoming week).
 */
function isWithinFeedDateRange(timestampMs: number): boolean {
  const [rangeStart, rangeEnd] = getFeedDateRange();
  return timestampMs >= rangeStart && timestampMs <= rangeEnd;
}

/**
 * Check if a timestamp represents a future date (upcoming event).
 * Used to flag earnings calendar items for the "Upcoming" badge.
 */
function isUpcomingEvent(timestampMs: number): boolean {
  const now = Date.now();
  return timestampMs > now;
}

const STOCK_SYMBOL_SET = new Set<string>(SP500_SYMBOLS);

// High-activity stocks from SP500_SYMBOLS used as a fallback pool if a rotating batch yields few results
const CORE_ACTIVE_SYMBOLS = [
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META',
  'TSLA', 'CRM', 'AVGO', 'AMD', 'JPM', 'LLY',
];

const NASDAQ_HEADERS: HeadersInit = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  'Accept': 'application/json, text/plain, */*',
};

/**
 * Helper to format a Date as YYYY-MM-DD in UTC for Nasdaq calendar queries.
 */
function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Helper to parse MM/DD/YYYY or ISO date strings into epoch milliseconds for sorting.
 */
function parseFlexibleDate(dateValue?: string): number {
  if (!dateValue) return 0;
  const parsed = Date.parse(dateValue);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Helper to format an ISO timestamp into a short readable date/time label (e.g. "Dec 2, 01:01").
 */
function formatShortTimestamp(dateValue?: string): string {
  if (!dateValue) return '';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return dateValue;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * Selects a rotating slice of symbols from SP500_SYMBOLS for the given batch index.
 * Over successive refreshes, this cycles through the entire stocks list.
 */
function getRotatingSymbolBatch(batchIndex: number, batchSize = 12): string[] {
  const total = SP500_SYMBOLS.length;
  if (total === 0) return [];

  const startOffset = ((batchIndex % Math.ceil(total / batchSize)) * batchSize) % total;
  const batch: string[] = [];

  for (let i = 0; i < Math.min(batchSize, total); i++) {
    batch.push(SP500_SYMBOLS[(startOffset + i) % total]);
  }

  return batch;
}

/**
 * 1. Fetch latest stock news from Alpaca News API for symbols in SP500_SYMBOLS.
 * Filters results to only include articles from the past week to upcoming week.
 */
async function fetchAlpacaNewsForStocks(): Promise<TickerFeedItem[]> {
  const apiKey = process.env.NEXT_PUBLIC_ALPACA_API_KEY;
  const secretKey = process.env.NEXT_PUBLIC_ALPACA_SECRET_KEY;

  if (!apiKey || !secretKey) {
    console.warn('[stock-ticker-feed] Alpaca API keys missing; skipping Alpaca news fetch.');
    return [];
  }

  try {
    const symbolsQuery = encodeURIComponent(SP500_SYMBOLS.join(','));
    const url = `https://data.alpaca.markets/v1beta1/news?symbols=${symbolsQuery}&limit=30&sort=desc`;

    const response = await fetch(url, {
      headers: {
        'APCA-API-KEY-ID': apiKey,
        'APCA-API-SECRET-KEY': secretKey,
      },
      cache: 'no-store',
    });

    if (!response.ok) {
      console.warn(`[stock-ticker-feed] Alpaca news HTTP ${response.status}`);
      return [];
    }

    const payload = await response.json();
    const rawArticles = Array.isArray(payload?.news) ? payload.news : [];

    const newsItems: TickerFeedItem[] = [];

    for (const article of rawArticles) {
      const articleSymbols: string[] = Array.isArray(article.symbols) ? article.symbols : [];
      // Pick the first symbol on this article that belongs to our stocks list
      const matchedSymbol = articleSymbols.find((sym) => STOCK_SYMBOL_SET.has(sym));
      if (!matchedSymbol || !article.headline) continue;

      const articleTimestamp = parseFlexibleDate(article.created_at);
      
      // Filter: only include news within the past week to upcoming week range
      if (!isWithinFeedDateRange(articleTimestamp)) continue;

      newsItems.push({
        id: `news-${article.id ?? matchedSymbol}-${newsItems.length}`,
        category: 'news',
        symbol: matchedSymbol,
        companyName: SYMBOL_NAMES[matchedSymbol] || matchedSymbol,
        headline: String(article.headline).trim(),
        dateLabel: formatShortTimestamp(article.created_at),
        source: article.source || 'Alpaca News',
        url: article.url || '',
        sortTimestamp: articleTimestamp,
        isUpcoming: false, // News articles are never "upcoming" - they're already published
      });
    }

    return newsItems.sort((a, b) => b.sortTimestamp - a.sortTimestamp);
  } catch (error) {
    console.error('[stock-ticker-feed] Failed to fetch Alpaca news:', error);
    return [];
  }
}

/**
 * 2a. Fetch Nasdaq Earnings Calendar for the past week through upcoming week,
 * filtered to SP500_SYMBOLS. Includes both historical and upcoming earnings.
 */
async function fetchNasdaqEarningsCalendar(): Promise<TickerFeedItem[]> {
  const now = new Date();
  const pastWeekStart = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const upcomingWeekEnd = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  
  // Generate date strings for each day in the range (past week to upcoming week)
  const datesToCheck: string[] = [];
  const currentCheckDate = new Date(pastWeekStart);
  while (currentCheckDate <= upcomingWeekEnd) {
    datesToCheck.push(formatIsoDate(currentCheckDate));
    currentCheckDate.setDate(currentCheckDate.getDate() + 1);
  }

  const calendarResults = await Promise.allSettled(
    datesToCheck.map(async (dateStr) => {
      const response = await fetch(
        `https://api.nasdaq.com/api/calendar/earnings?date=${dateStr}`,
        { headers: NASDAQ_HEADERS, cache: 'no-store' }
      );
      if (!response.ok) return [];

      const json = await response.json();
      const rows = Array.isArray(json?.data?.rows) ? json.data.rows : [];
      const matchedItems: TickerFeedItem[] = [];

      for (const row of rows) {
        const symbol = String(row.symbol || '').trim().toUpperCase();
        if (!STOCK_SYMBOL_SET.has(symbol)) continue;

        const timeLabel =
          row.time === 'time-after-hours'
            ? 'After Hours'
            : row.time === 'time-pre-market'
              ? 'Pre-Market'
              : 'Scheduled';
        const forecastText = row.epsForecast ? `Est. EPS ${row.epsForecast}` : 'Earnings Scheduled';
        const quarterText = row.fiscalQuarterEnding ? ` (${row.fiscalQuarterEnding})` : '';

        const earningsTimestamp = parseFlexibleDate(dateStr);
        
        // Filter: only include earnings within the past week to upcoming week range
        if (!isWithinFeedDateRange(earningsTimestamp)) continue;
        
        // Flag as upcoming if the earnings date is in the future
        const isUpcoming = isUpcomingEvent(earningsTimestamp);

        matchedItems.push({
          id: `earnings-cal-${symbol}-${dateStr}`,
          category: 'earnings',
          symbol,
          companyName: SYMBOL_NAMES[symbol] || row.name || symbol,
          headline: `Earnings Report${quarterText}: ${forecastText} • ${timeLabel}`,
          dateLabel: dateStr,
          source: 'Nasdaq Earnings',
          url: `https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/earnings`,
          sortTimestamp: earningsTimestamp,
          isUpcoming,
        });
      }

      return matchedItems;
    })
  );

  return calendarResults.flatMap((res) => (res.status === 'fulfilled' ? res.value : []));
}

/**
 * 2b. Fetch recent Earnings Surprise reports for a set of symbols from Nasdaq.
 * Filters results to only include reports from the past week to upcoming week.
 * These are always historical (reported) earnings, so isUpcoming is always false.
 */
async function fetchNasdaqEarningsSurprises(symbols: string[]): Promise<TickerFeedItem[]> {
  const results = await Promise.allSettled(
    symbols.map(async (symbol): Promise<TickerFeedItem | null> => {
      const response = await fetch(
        `https://api.nasdaq.com/api/company/${encodeURIComponent(symbol)}/earnings-surprise`,
        { headers: NASDAQ_HEADERS, cache: 'no-store' }
      );
      if (!response.ok) return null;

      const json = await response.json();
      const latestRow = json?.data?.earningsSurpriseTable?.rows?.[0];
      if (!latestRow) return null;

      const surpriseNum = Number(latestRow.percentageSurprise);
      const surpriseLabel = Number.isFinite(surpriseNum)
        ? `${surpriseNum >= 0 ? '+' : ''}${surpriseNum.toFixed(1)}% surprise`
        : '';

      const epsActual = latestRow.eps !== undefined && latestRow.eps !== null ? `$${latestRow.eps}` : 'N/A';
      const epsEstimate = latestRow.consensusForecast ? `$${latestRow.consensusForecast}` : 'N/A';
      const quarter = latestRow.fiscalQtrEnd ? `${latestRow.fiscalQtrEnd} ` : '';

      const reportedTimestamp = parseFlexibleDate(latestRow.dateReported);
      
      // Filter: only include earnings surprises within the past week to upcoming week range
      if (!isWithinFeedDateRange(reportedTimestamp)) return null;

      return {
        id: `earnings-rep-${symbol}-${latestRow.dateReported || 'latest'}`,
        category: 'earnings',
        symbol,
        companyName: SYMBOL_NAMES[symbol] || symbol,
        headline: `${quarter}Earnings: EPS ${epsActual} vs ${epsEstimate} est${surpriseLabel ? ` (${surpriseLabel})` : ''}`,
        dateLabel: latestRow.dateReported || '',
        source: 'Nasdaq Earnings',
        url: `https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/earnings`,
        sortTimestamp: reportedTimestamp,
        isUpcoming: false, // Reported earnings are never upcoming
      };
    })
  );

  return results
    .filter((res): res is PromiseFulfilledResult<TickerFeedItem | null> => res.status === 'fulfilled')
    .map((res) => res.value)
    .filter((item): item is TickerFeedItem => item !== null);
}

/**
 * 3. Fetch recent Insider Trading filings for a set of symbols from Nasdaq.
 * Filters results to only include filings from the past week to upcoming week.
 * These are always historical filings, so isUpcoming is always false.
 * Only includes trades with a total value (shares * price) exceeding $1,000,000.
 */
async function fetchNasdaqInsiderTrades(symbols: string[]): Promise<TickerFeedItem[]> {
  const results = await Promise.allSettled(
    symbols.map(async (symbol): Promise<TickerFeedItem[]> => {
      const response = await fetch(
        `https://api.nasdaq.com/api/company/${encodeURIComponent(symbol)}/insider-trades`,
        { headers: NASDAQ_HEADERS, cache: 'no-store' }
      );
      if (!response.ok) return [];

      const json = await response.json();
      const rows = json?.data?.transactionTable?.table?.rows;
      if (!Array.isArray(rows) || rows.length === 0) return [];

      // Prefer transactions with an explicit share price, falling back to top rows
      const pricedRows = rows.filter((r) => r.lastPrice && r.lastPrice !== '$0.00');
      const selectedRows = (pricedRows.length > 0 ? pricedRows : rows).slice(0, 2);

      const insiderItems: TickerFeedItem[] = [];
      for (const row of selectedRows) {
        const insiderName = String(row.insider || 'Insider').trim();
        const relation = row.relation ? ` (${row.relation})` : '';
        const action = String(row.transactionType || 'Trade').trim();
        const sharesStr = row.sharesTraded ? String(row.sharesTraded).replace(/,/g, '') : '';
        const shares = sharesStr ? parseFloat(sharesStr) : 0;
        const priceStr = row.lastPrice && row.lastPrice !== '$0.00' ? String(row.lastPrice).replace('$', '').replace(/,/g, '') : '';
        const price = priceStr ? parseFloat(priceStr) : 0;
        
        // Calculate total transaction value (shares * price)
        const transactionValue = shares * price;
        
        // Filter: Only include insider trades exceeding $1,000,000 in total value
        // This filters out small trades and focuses on significant insider activity
        const MIN_INSIDER_TRADE_VALUE = 1_000_000; // $1 million
        if (transactionValue < MIN_INSIDER_TRADE_VALUE) continue;

        const sharesDisplay = row.sharesTraded ? `${row.sharesTraded} shares` : '';
        const pricePart = row.lastPrice && row.lastPrice !== '$0.00' ? ` @ ${row.lastPrice}` : '';

        const filingTimestamp = parseFlexibleDate(row.lastDate);
        
        // Filter: only include insider trades within the past week to upcoming week range
        if (!isWithinFeedDateRange(filingTimestamp)) continue;

        insiderItems.push({
          id: `insider-${symbol}-${row.lastDate || 'recent'}-${insiderItems.length}`,
          category: 'insider',
          symbol,
          companyName: SYMBOL_NAMES[symbol] || symbol,
          headline: `${insiderName}${relation}: ${action} ${sharesDisplay}${pricePart}`.replace(/\s+/g, ' ').trim(),
          dateLabel: row.lastDate || '',
          source: 'Insider Filing',
          url: row.url
            ? `https://www.nasdaq.com${row.url}`
            : `https://www.nasdaq.com/market-activity/stocks/${symbol.toLowerCase()}/insider-activity`,
          sortTimestamp: filingTimestamp,
          isUpcoming: false, // Insider filings are never upcoming
        });
      }
      return insiderItems;
    })
  );

  return results
    .filter((res): res is PromiseFulfilledResult<TickerFeedItem[]> => res.status === 'fulfilled')
    .flatMap((res) => res.value);
}

/**
 * Interleaves items from the three pools so the ticker bar strictly alternates:
 * News -> Earnings -> Insider -> News -> Earnings -> Insider -> ...
 */
function buildAlternatingTickerItems(
  newsItems: TickerFeedItem[],
  earningsItems: TickerFeedItem[],
  insiderItems: TickerFeedItem[],
  maxItems = 36
): TickerFeedItem[] {
  const pools: TickerFeedItem[][] = [newsItems, earningsItems, insiderItems].filter(
    (pool) => pool.length > 0
  );

  if (pools.length === 0) return [];

  const maxPoolLength = Math.max(...pools.map((pool) => pool.length));
  const targetCount = Math.min(maxItems, maxPoolLength * pools.length);
  const alternatingList: TickerFeedItem[] = [];
  const cursors = pools.map(() => 0);

  while (alternatingList.length < targetCount) {
    for (let poolIdx = 0; poolIdx < pools.length; poolIdx++) {
      if (alternatingList.length >= targetCount) break;
      const pool = pools[poolIdx];
      const itemIndex = cursors[poolIdx] % pool.length;
      const sourceItem = pool[itemIndex];
      const cyclePass = Math.floor(cursors[poolIdx] / pool.length);

      // Keep unique React keys if a smaller pool wraps around to sustain strict alternation
      alternatingList.push({
        ...sourceItem,
        id: cyclePass === 0 ? sourceItem.id : `${sourceItem.id}-pass${cyclePass}`,
      });

      cursors[poolIdx] += 1;
    }
  }

  return alternatingList;
}

export async function GET(request: NextRequest) {
  const batchParam = request.nextUrl.searchParams.get('batch');
  const parsedBatch = Number.parseInt(batchParam || '0', 10);
  const batchIndex = Number.isNaN(parsedBatch) || parsedBatch < 0 ? 0 : parsedBatch;

  // Pick a rotating batch of symbols from the stocks list, plus a small slice of core active symbols
  const rotatingBatch = getRotatingSymbolBatch(batchIndex, 10);
  const coreSliceStart = (batchIndex * 4) % CORE_ACTIVE_SYMBOLS.length;
  const coreSlice = [
    CORE_ACTIVE_SYMBOLS[coreSliceStart % CORE_ACTIVE_SYMBOLS.length],
    CORE_ACTIVE_SYMBOLS[(coreSliceStart + 1) % CORE_ACTIVE_SYMBOLS.length],
    CORE_ACTIVE_SYMBOLS[(coreSliceStart + 2) % CORE_ACTIVE_SYMBOLS.length],
    CORE_ACTIVE_SYMBOLS[(coreSliceStart + 3) % CORE_ACTIVE_SYMBOLS.length],
  ];
  const symbolsForNasdaq = Array.from(new Set([...rotatingBatch, ...coreSlice]));

  // Fetch all three financial streams in parallel
  const [newsItems, calendarEarnings, surpriseEarnings, insiderItems] = await Promise.all([
    fetchAlpacaNewsForStocks(),
    fetchNasdaqEarningsCalendar(),
    fetchNasdaqEarningsSurprises(symbolsForNasdaq),
    fetchNasdaqInsiderTrades(symbolsForNasdaq),
  ]);

  // Combine calendar + reported earnings and sort newest first
  const seenEarningsIds = new Set<string>();
  const mergedEarnings = [...calendarEarnings, ...surpriseEarnings]
    .filter((item) => {
      if (seenEarningsIds.has(item.id)) return false;
      seenEarningsIds.add(item.id);
      return true;
    })
    .sort((a, b) => b.sortTimestamp - a.sortTimestamp);

  // Sort insider trades newest first and deduplicate
  const seenInsiderIds = new Set<string>();
  const sortedInsiders = insiderItems
    .filter((item) => {
      if (seenInsiderIds.has(item.id)) return false;
      seenInsiderIds.add(item.id);
      return true;
    })
    .sort((a, b) => b.sortTimestamp - a.sortTimestamp);

  // Build the strictly alternating feed: News -> Earnings -> Insider
  const alternatingItems = buildAlternatingTickerItems(
    newsItems,
    mergedEarnings,
    sortedInsiders,
    36
  );

  return NextResponse.json({
    items: alternatingItems,
    counts: {
      news: newsItems.length,
      earnings: mergedEarnings.length,
      insider: sortedInsiders.length,
      total: alternatingItems.length,
    },
    batchIndex,
    queriedSymbols: symbolsForNasdaq,
    fetchedAt: new Date().toISOString(),
  });
}
