'use client';

import { useEffect, useRef } from 'react';

interface Stock {
  symbol: string;
  name: string;
  price: number;
  change: number;
  marketCap: number;
  lastUpdated?: Date; // Timestamp when this stock's data was last updated
}

interface HeatMapCanvasProps {
  stocks: Stock[];
  onStockSelect?: (stock: Stock) => void;
  searchTerm?: string;
  /**
   * Optional exclusion zone (e.g. bottom-right timestamp box) in logical pixels { width, height }
   * where heat map boxes are prevented from entering or rendering behind.
   */
  exclusionZone?: { width: number; height: number };
}

/**
 * HeatMapCanvas renders every stock ticker as a colored box (heat map cell)
 * arranged in a grid that always fits entirely inside the canvas.
 *
 * Layout strategy (no scrolling needed):
 *  1. Get the total number of stock tickers.
 *  2. Compute a grid of rows x columns big enough to hold every ticker.
 *  3. Calculate the box size needed so all boxes fit within the canvas width and height.
 *  4. Draw one box per stock ticker, centered in the canvas.
 *
 * Color strategy:
 *  - Positive % change: green (darker green = bigger gain).
 *  - Negative % change: red   (darker red   = bigger loss).
 *  - Zero change:       neutral gray.
 *  - The darker the box, the larger the absolute percentage change.
 *
 * Text inside each box:
 *  - Line 1: stock ticker symbol (e.g. "AAPL")
 *  - Line 2: percentage change value (e.g. "+2.34%" or "-1.50%")
 */
export default function HeatMapCanvas({
  stocks,
  onStockSelect,
  searchTerm = '',
  exclusionZone,
}: HeatMapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const searchTermRef = useRef(searchTerm);
  const exclusionZoneRef = useRef(exclusionZone);
  const mousePosRef = useRef({ x: -1000, y: -1000 });

  // Keep the exclusion zone reference in sync without re-running the draw effect
  useEffect(() => {
    exclusionZoneRef.current = exclusionZone;
  }, [exclusionZone]);

  // Keep the search term reference in sync without re-running the draw effect
  useEffect(() => {
    searchTermRef.current = searchTerm;
  }, [searchTerm]);

  // Main effect: draw the heat map whenever the stock list changes
  useEffect(() => {
    if (!canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // When there are no stocks (e.g. timeframe change or initial clear), clear the canvas immediately
    if (stocks.length === 0) {
      const dpr = window.devicePixelRatio || 1;
      ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
      return;
    }

    let logicalWidth = 0;
    let logicalHeight = 0;

    // Size the canvas to fill its container at the device pixel ratio for crisp rendering
    const resizeCanvas = () => {
      const container = canvas.parentElement;
      if (container) {
        const dpr = window.devicePixelRatio || 1;
        logicalWidth = container.clientWidth;
        logicalHeight = container.clientHeight;
        canvas.width = logicalWidth * dpr;
        canvas.height = logicalHeight * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    };
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    // ------------------------------------------------------------------
    // Step 1: Get the total number of stock tickers
    // ------------------------------------------------------------------
    const totalTickers = stocks.length;

    // Usable drawing area (respects the bottom-right exclusion zone so boxes never render behind it)
    const zone = exclusionZoneRef.current;
    const hasZone = !!(zone && zone.width > 0 && zone.height > 0);
    const usableWidth = hasZone ? logicalWidth - zone!.width : logicalWidth;
    const usableHeight = hasZone ? logicalHeight - zone!.height : logicalHeight;

    // ------------------------------------------------------------------
    // Step 2: Calculate grid dimensions (rows x columns) for all tickers
    // ------------------------------------------------------------------
    // We want roughly square cells, so choose column count based on canvas aspect ratio
    const containerAspectRatio = usableWidth / Math.max(usableHeight, 1);
    const columnCount = Math.ceil(Math.sqrt(totalTickers * containerAspectRatio));
    const rowCount = Math.ceil(totalTickers / Math.max(columnCount, 1));

    // ------------------------------------------------------------------
    // Step 3: Calculate box size so every box fits on screen (no scrolling)
    // ------------------------------------------------------------------
    const boxWidth = usableWidth / columnCount;
    const boxHeight = usableHeight / rowCount;
    // Use the smaller dimension so every cell is square and nothing overflows
    const boxSize = Math.min(boxWidth, boxHeight);

    // Center the grid in the usable canvas area
    const gridOffsetX = hasZone ? 0 : (usableWidth - columnCount * boxSize) / 2;
    const gridOffsetY = hasZone ? 0 : (usableHeight - rowCount * boxSize) / 2;

    // ------------------------------------------------------------------
    // Step 4: Determine color intensity bounds from percentage changes
    // ------------------------------------------------------------------
    const absChanges = stocks.map((stock) => Math.abs(stock.change));
    const maxAbsChange = Math.max(...absChanges, 0.1);
    const minAbsChange = Math.min(...absChanges);
    const changeRange = maxAbsChange - minAbsChange;

    /**
     * Returns a fill color for a given percentage change.
     * Bigger absolute change => darker color. Zero change => neutral gray.
     */
    const getBoxColor = (change: number): string => {
      const absChange = Math.abs(change);
      // Normalize intensity to 0..1 where 1 is the largest absolute change in the set
      const intensity = changeRange > 0 ? (absChange - minAbsChange) / changeRange : 0.5;
      // Lightness drops as intensity rises: 50% (light) down to 10% (dark)
      const lightness = 50 - intensity * 40;

      if (change > 0) {
        // Green family: light green for small gains, dark green for big gains
        return `hsl(120, 80%, ${lightness}%)`;
      }
      if (change < 0) {
        // Red family: light red for small losses, dark red for big losses
        return `hsl(0, 80%, ${lightness}%)`;
      }
      // No change: neutral gray
      return 'rgb(100, 100, 100)';
    };

    /**
     * Returns the grid cell index (row, col) that contains a given canvas point.
     * Used to detect which box the user clicked on.
     */
    const getCellAtPoint = (x: number, y: number): { row: number; col: number } | null => {
      if (
        x < gridOffsetX ||
        x > gridOffsetX + columnCount * boxSize ||
        y < gridOffsetY ||
        y > gridOffsetY + rowCount * boxSize
      ) {
        return null;
      }
      const col = Math.floor((x - gridOffsetX) / boxSize);
      const row = Math.floor((y - gridOffsetY) / boxSize);
      return { row, col };
    };

    /**
     * Draws two lines of text inside a heat map box:
     *   - Line 1: the stock ticker symbol
     *   - Line 2: the percentage change value
     * Font sizes are shrunk until both lines fit inside the box.
     */
    const drawBoxText = (
      boxX: number,
      boxY: number,
      stock: Stock
    ) => {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';

      const symbolText = stock.symbol;
      const changeText =
        stock.change >= 0 ? `+${stock.change.toFixed(2)}%` : `${stock.change.toFixed(2)}%`;

      // Start with a font size based on box size, then shrink to fit
      let symbolFontSize = boxSize * 0.35;
      let changeFontSize = boxSize * 0.25;

      const getTextWidth = (text: string, fontSize: number) => {
        ctx.font = `normal ${fontSize}px Montserrat`;
        return ctx.measureText(text).width;
      };

      const getTextHeight = (text: string, fontSize: number) => {
        ctx.font = `normal ${fontSize}px Montserrat`;
        const metrics = ctx.measureText(text);
        return metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
      };

      // Shrink symbol font until it fits horizontally inside the box
      let symbolWidth = getTextWidth(symbolText, symbolFontSize);
      while (symbolWidth > boxSize * 0.9 && symbolFontSize > 4) {
        symbolFontSize--;
        symbolWidth = getTextWidth(symbolText, symbolFontSize);
      }

      // Shrink change font until it fits horizontally inside the box
      let changeWidth = getTextWidth(changeText, changeFontSize);
      while (changeWidth > boxSize * 0.9 && changeFontSize > 4) {
        changeFontSize--;
        changeWidth = getTextWidth(changeText, changeFontSize);
      }

      // Calculate total height of both text lines plus a small gap between them
      const symbolHeight = getTextHeight(symbolText, symbolFontSize);
      const changeHeight = getTextHeight(changeText, changeFontSize);
      const lineGap = boxSize * 0.05;
      let totalTextHeight = symbolHeight + lineGap + changeHeight;

      // If both lines together are too tall for the box, scale both fonts down proportionally
      const maxTextHeight = boxSize * 0.85;
      if (totalTextHeight > maxTextHeight && totalTextHeight > 0) {
        const scaleRatio = maxTextHeight / totalTextHeight;
        symbolFontSize *= scaleRatio;
        changeFontSize *= scaleRatio;
      }

      // Recompute heights after scaling for accurate vertical centering
      const scaledSymbolHeight = getTextHeight(symbolText, symbolFontSize);
      const scaledChangeHeight = getTextHeight(changeText, changeFontSize);
      const scaledTotalHeight = scaledSymbolHeight + lineGap + scaledChangeHeight;

      // Center the two-line text block vertically inside the box
      const centerY = boxY + boxSize / 2;
      const startY = centerY - scaledTotalHeight / 2;

      // Draw line 1: stock ticker symbol
      ctx.font = `normal ${symbolFontSize}px Montserrat`;
      ctx.fillText(symbolText, boxX + boxSize / 2, startY + scaledSymbolHeight / 2);

      // Draw line 2: percentage change value
      ctx.font = `normal ${changeFontSize}px Montserrat`;
      ctx.fillText(
        changeText,
        boxX + boxSize / 2,
        startY + scaledSymbolHeight + lineGap + scaledChangeHeight / 2
      );

      ctx.restore();
    };

    // Draw all heat map boxes (static redraw, no animation loop needed)
    const drawHeatMap = () => {
      ctx.clearRect(0, 0, logicalWidth, logicalHeight);

      stocks.forEach((stock, index) => {
        const row = Math.floor(index / columnCount);
        const col = index % columnCount;
        const boxX = gridOffsetX + col * boxSize;
        const boxY = gridOffsetY + row * boxSize;
        const boxColor = getBoxColor(stock.change);

        // Check if mouse is hovering over this box
        const isHovered =
          mousePosRef.current.x >= boxX &&
          mousePosRef.current.x < boxX + boxSize &&
          mousePosRef.current.y >= boxY &&
          mousePosRef.current.y < boxY + boxSize;

        // Check if this box matches the search term
        const isSearchHit =
          searchTermRef.current &&
          stock.symbol.toLowerCase() === searchTermRef.current.trim().toLowerCase();

        // Draw hover highlight border around the box
        if (isHovered && !isSearchHit) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(boxX, boxY, boxSize, boxSize);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = Math.max(1, 2);
          ctx.shadowBlur = 10;
          ctx.shadowColor = '#ffffff';
          ctx.stroke();
          ctx.restore();
        }

        if (isSearchHit) {
          ctx.save();
          const pulse = (Math.sin(Date.now() / 300) + 1) / 2;
          const glowBlur = 15 + pulse * 15;
          ctx.beginPath();
          ctx.rect(boxX, boxY, boxSize, boxSize);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 + pulse * 2;
          ctx.shadowBlur = glowBlur;
          ctx.shadowColor = '#ffffff';
          ctx.stroke();
          ctx.restore();
        }

        // Main heat map box body (colored by percentage change)
        ctx.save();
        ctx.beginPath();
        ctx.rect(boxX, boxY, boxSize, boxSize);
        ctx.fillStyle = boxColor;
        ctx.fill();
        ctx.restore();

        // Thin border between boxes so cells are visually separated
        ctx.save();
        ctx.beginPath();
        ctx.rect(boxX, boxY, boxSize, boxSize);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();

        // Draw text inside the box: stock ticker symbol + percentage change
        drawBoxText(boxX, boxY, stock);
      });
    };

    drawHeatMap();

    // Mouse move tracking for hover highlighting
    const handleMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      mousePosRef.current = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      drawHeatMap();
    };

    const handleMouseLeave = () => {
      mousePosRef.current = { x: -1000, y: -1000 };
      drawHeatMap();
    };

    const handleClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;

      const cell = getCellAtPoint(clickX, clickY);
      if (!cell || !onStockSelect) return;

      const index = cell.row * columnCount + cell.col;
      const stock = stocks[index];
      if (stock) {
        onStockSelect(stock);
      }
    };

    // Add event listeners
    canvas.addEventListener('mousemove', handleMouseMove);
    canvas.addEventListener('mouseleave', handleMouseLeave);
    canvas.addEventListener('click', handleClick);

    return () => {
      window.removeEventListener('resize', resizeCanvas);
      canvas.removeEventListener('mousemove', handleMouseMove);
      canvas.removeEventListener('mouseleave', handleMouseLeave);
      canvas.removeEventListener('click', handleClick);
    };
  }, [stocks, onStockSelect]);

  return (
    <canvas
      ref={canvasRef}
      className="absolute inset-0 w-full h-full"
    />
  );
}
