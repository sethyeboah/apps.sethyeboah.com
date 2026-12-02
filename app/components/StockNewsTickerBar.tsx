'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { TickerFeedCategory, TickerFeedItem } from '@/app/api/stock-ticker-feed/route';

/**
 * Props accepted by the StockNewsTickerBar component.
 */
interface StockNewsTickerBarProps {
  /**
   * Optional callback invoked when the user clicks a stock ticker rectangle in the bar
   * so the parent page can highlight or open that stock's detail modal.
   */
  onSelectSymbol?: (symbol: string) => void;
}

/**
 * Human-readable labels for each alternating news type shown inside the white rectangle badge.
 */
const CATEGORY_DISPLAY_LABELS: Record<TickerFeedCategory, string> = {
  news: 'NEWS',
  earnings: 'EARNINGS',
  insider: 'INSIDER',
};

/**
 * Badge label for upcoming (future-dated) earnings events.
 */
const UPCOMING_BADGE_LABEL = 'UPCOMING';

/**
 * Color scheme for the upcoming badge - distinct amber/orange to stand out from category badges.
 */
const UPCOMING_BADGE_STYLE = 'bg-amber-500 text-black border-amber-500';

// Scrolling speed in pixels per second (from right to left)
const SCROLL_SPEED_PIXELS_PER_SECOND = 50;

// How often (in milliseconds) to fetch fresh financial information for the stocks list
const FEED_REFRESH_INTERVAL_MS = 60_000;

/**
 * StockNewsTickerBar
 *
 * Single-line horizontal ticker bar rendered between the page header and the bubble canvas.
 * - Fetches live news, earnings reports, and insider trading news for stocks in the stocks list.
 * - Strictly alternates items across: News -> Earnings -> Insider -> News -> Earnings -> Insider.
 * - Uses white text across all elements, white rectangle borders around news types and stock tickers,
 *   and generous spacing between each news item for easy reading.
 * - Endlessly scrolls text from right to left using requestAnimationFrame and a duplicated track.
 * - Pauses smoothly on mouse hover so users can read or click any ticker or headline.
 */
export default function StockNewsTickerBar({ onSelectSymbol }: StockNewsTickerBarProps) {
  // Alternating list of financial feed items shown in the bar
  const [tickerFeedItems, setTickerFeedItems] = useState<TickerFeedItem[]>([]);
  const [isLoadingFeed, setIsLoadingFeed] = useState<boolean>(true);
  const [feedErrorMessage, setFeedErrorMessage] = useState<string | null>(null);
  const [isHoverPaused, setIsHoverPaused] = useState<boolean>(false);

  // Batch counter incremented on each auto-refresh to cycle through all stocks in the list
  const refreshBatchIndexRef = useRef<number>(0);
  const hasLoadedItemsRef = useRef<boolean>(false);

  // DOM and animation refs for smooth, endless right-to-left scrolling
  const scrollTrackRef = useRef<HTMLDivElement>(null);
  const primarySequenceRef = useRef<HTMLDivElement>(null);
  const scrollOffsetPxRef = useRef<number>(0);
  const isTickerPausedRef = useRef<boolean>(false);

  // Keep pause ref synced with hover state without resetting the animation loop
  useEffect(() => {
    isTickerPausedRef.current = isHoverPaused;
  }, [isHoverPaused]);

  /**
   * Fetch alternating news, earnings reports, and insider trading items from our API route.
   */
  const fetchTickerFeed = useCallback(async (signal?: AbortSignal) => {
    try {
      const currentBatch = refreshBatchIndexRef.current;
      const response = await fetch(`/api/stock-ticker-feed?batch=${currentBatch}`, {
        cache: 'no-store',
        signal,
      });

      if (!response.ok) {
        throw new Error(`Ticker feed request failed with HTTP ${response.status}`);
      }

      const data = await response.json();
      if (signal?.aborted) return;

      const receivedItems: TickerFeedItem[] = Array.isArray(data?.items) ? data.items : [];
      if (receivedItems.length > 0) {
        hasLoadedItemsRef.current = true;
        setTickerFeedItems(receivedItems);
        setFeedErrorMessage(null);
      } else if (!hasLoadedItemsRef.current) {
        setFeedErrorMessage('No recent financial feeds available right now.');
      }

      // Advance batch index so the next refresh pulls financial updates for the next group of stocks
      refreshBatchIndexRef.current += 1;
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') return;
      console.error('[StockNewsTickerBar] Failed to load ticker feed:', error);
      setFeedErrorMessage((prev) => prev || 'Unable to load live stock news feed.');
    } finally {
      if (!signal?.aborted) {
        setIsLoadingFeed(false);
      }
    }
  }, []);

  /**
   * Initial fetch on mount + recurring 60-second refresh for new financial information.
   */
  useEffect(() => {
    const abortController = new AbortController();

    fetchTickerFeed(abortController.signal);

    const refreshIntervalId = setInterval(() => {
      fetchTickerFeed(abortController.signal);
    }, FEED_REFRESH_INTERVAL_MS);

    return () => {
      abortController.abort();
      clearInterval(refreshIntervalId);
    };
  }, [fetchTickerFeed]);

  /**
   * Endless right-to-left scroll animation loop.
   * Translates the track left by `SCROLL_SPEED_PIXELS_PER_SECOND` and wraps seamlessly
   * whenever the scroll offset reaches the exact width of the primary item sequence.
   */
  useEffect(() => {
    if (tickerFeedItems.length === 0) return;

    let animationFrameId = 0;
    let previousFrameTime = performance.now();

    const stepTickerScroll = (currentFrameTime: number) => {
      // Cap delta time to 0.1s so switching browser tabs never causes a sudden jump
      const deltaSeconds = Math.min((currentFrameTime - previousFrameTime) / 1000, 0.1);
      previousFrameTime = currentFrameTime;

      const trackElement = scrollTrackRef.current;
      const primarySequenceElement = primarySequenceRef.current;

      if (trackElement && primarySequenceElement && !isTickerPausedRef.current) {
        const singleSequenceWidth = primarySequenceElement.offsetWidth;

        if (singleSequenceWidth > 0) {
          scrollOffsetPxRef.current += SCROLL_SPEED_PIXELS_PER_SECOND * deltaSeconds;

          // Wrap back by one full sequence width for a seamless endless loop
          if (scrollOffsetPxRef.current >= singleSequenceWidth) {
            scrollOffsetPxRef.current %= singleSequenceWidth;
          }

          trackElement.style.transform = `translate3d(${-scrollOffsetPxRef.current}px, 0, 0)`;
        }
      }

      animationFrameId = window.requestAnimationFrame(stepTickerScroll);
    };

    animationFrameId = window.requestAnimationFrame(stepTickerScroll);

    return () => {
      window.cancelAnimationFrame(animationFrameId);
    };
  }, [tickerFeedItems]);

  /**
   * Renders one complete ticker news entry:
   * [NEWS TYPE] [TICKER] Headline text (Date) + generous right margin spacer before next news item.
   */
  const renderTickerFeedItem = (item: TickerFeedItem, copyKeyPrefix: string) => {
    const newsTypeLabel = CATEGORY_DISPLAY_LABELS[item.category];
    const showUpcomingBadge = item.isUpcoming === true;

    return (
      <article
        key={`${copyKeyPrefix}-${item.id}`}
        data-feed-category={item.category}
        data-stock-symbol={item.symbol}
        data-is-upcoming={showUpcomingBadge ? 'true' : 'false'}
        // `mr-12` adds clear horizontal space between each news item (including across the loop seam)
        className="inline-flex items-center gap-3 mr-12 text-[13px] leading-none text-white shrink-0"
      >
        {/* News Type Box: Crisp white rectangle border around NEWS / EARNINGS / INSIDER */}
        <span
          data-element="news-type-box"
          className="px-2 py-1 border border-white rounded-none text-[11px] font-semibold tracking-wider uppercase text-white bg-black"
        >
          {newsTypeLabel}
        </span>

        {/* Upcoming Badge: Amber badge for future-dated earnings events (only shown when isUpcoming=true) */}
        {showUpcomingBadge && (
          <span
            data-element="upcoming-badge"
            className={`px-2 py-1 border rounded-none text-[11px] font-semibold tracking-wider uppercase ${UPCOMING_BADGE_STYLE}`}
            title="Upcoming earnings event"
          >
            {UPCOMING_BADGE_LABEL}
          </span>
        )}

        {/* Stock Ticker Box: Crisp white rectangle border around the stock ticker symbol */}
        <button
          type="button"
          data-element="stock-ticker-box"
          onClick={() => onSelectSymbol?.(item.symbol)}
          className="px-2 py-1 border border-white rounded-none font-mono text-xs font-bold tracking-wider text-white bg-black hover:bg-white hover:text-black transition-colors cursor-pointer"
          title={`View ${item.companyName} (${item.symbol}) details`}
        >
          {item.symbol}
        </button>

        {/* Financial Headline or Report Summary (all text rendered in white for high contrast) */}
        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            data-element="news-headline-link"
            className="text-white tracking-wide hover:underline"
            title={`${item.source}${item.dateLabel ? ` • ${item.dateLabel}` : ''}`}
          >
            {item.headline}
          </a>
        ) : (
          <span data-element="news-headline-text" className="text-white tracking-wide">
            {item.headline}
          </span>
        )}

        {/* Publication or Filing Date Label (rendered in white) */}
        {item.dateLabel && (
          <span
            data-element="news-date-label"
            className="text-xs font-mono text-white tracking-normal"
          >
            ({item.dateLabel})
          </span>
        )}
      </article>
    );
  };

  return (
    <section
      id="stock-news-ticker-bar"
      aria-label="Live stocks news, earnings reports, and insider trading feed"
      onMouseEnter={() => setIsHoverPaused(true)}
      onMouseLeave={() => setIsHoverPaused(false)}
      className="w-full h-10 bg-black border-b border-gray-800 flex items-center overflow-hidden shrink-0 select-none z-10"
    >
      {/* Left-hand Fixed Status Label (all text in white) */}
      <div
        id="ticker-bar-status-badge"
        className="h-full px-3.5 bg-black border-r border-gray-800 flex items-center gap-2 shrink-0 z-10"
        title="Alternating live feed: News • Earnings Reports • Insider Trading (hover bar to pause)"
      >
        <span
          className={`w-2 h-2 rounded-full ${
            isHoverPaused ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
          }`}
          aria-hidden="true"
        />
        <span className="text-[11px] font-semibold uppercase tracking-widest text-white whitespace-nowrap">
          {isHoverPaused ? 'Paused' : 'Live Feed'}
        </span>
      </div>

      {/* Single-Line Scrolling Viewport */}
      <div
        id="ticker-scroll-viewport"
        className="relative flex-1 h-full overflow-hidden flex items-center"
      >
        {/* Loading State (white text) */}
        {isLoadingFeed && tickerFeedItems.length === 0 && (
          <div
            id="ticker-loading-message"
            className="px-4 text-sm text-white whitespace-nowrap animate-pulse"
          >
            Loading stock news, earnings reports, and insider trading feeds...
          </div>
        )}

        {/* Error / Empty State (white text) */}
        {!isLoadingFeed && tickerFeedItems.length === 0 && feedErrorMessage && (
          <div
            id="ticker-error-message"
            className="px-4 text-sm text-white whitespace-nowrap"
          >
            {feedErrorMessage}
          </div>
        )}

        {/* Endless Right-to-Left Scrolling Track (Primary + Duplicate Sequence) */}
        {tickerFeedItems.length > 0 && (
          <div
            id="ticker-scroll-track"
            ref={scrollTrackRef}
            className="flex items-center whitespace-nowrap will-change-transform"
          >
            {/* Primary Feed Sequence */}
            <div
              id="ticker-feed-sequence-primary"
              ref={primarySequenceRef}
              className="flex items-center shrink-0"
            >
              {tickerFeedItems.map((item) => renderTickerFeedItem(item, 'primary'))}
            </div>

            {/* Duplicate Feed Sequence for Seamless Infinite Loop */}
            <div
              id="ticker-feed-sequence-duplicate"
              aria-hidden="true"
              className="flex items-center shrink-0"
            >
              {tickerFeedItems.map((item) => renderTickerFeedItem(item, 'duplicate'))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
