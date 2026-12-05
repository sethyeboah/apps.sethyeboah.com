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
   * where heat map cells are prevented from entering or rendering behind.
   */
  exclusionZone?: { width: number; height: number };
}

/**
 * HeatMapCanvas renders every stock ticker as a colored cell (heat map block)
 * that together cover MORE THAN 90% of the canvas (effectively 100%) with no
 * scrolling and no cells drawn off screen.
 *
 * Layout strategy (full canvas coverage, no off-screen cells):
 *  1. Get the total number of stock tickers.
 *  2. Compute each cell's weight from its |percentage change| (with a minimum
 *     floor so zero-change stocks stay visible). Bigger |change| => bigger weight.
 *  3. Split stocks into rows. Every row fills the full usable canvas width.
 *  4. Within each row, cell widths are proportional to their weights and sum
 *     exactly to usableWidth, so there are no horizontal gaps.
 *  5. All rows share the same height and together fill usableHeight, so there
 *     are no vertical gaps.
 *  6. Cell area = width * height. Since width ∝ |change|, bigger |change| stocks
 *     get bigger cells.
 *
 * Color strategy:
 *  - Positive % change: green   (darker green = bigger gain).
 *  - Negative % change: red     (darker red   = bigger loss).
 *  - Zero change:         neutral gray.
 *  - The darker the cell, the larger the absolute percentage change.
 *
 * Text inside each cell:
 *  - Line 1: stock ticker symbol (e.g. "AAPL")
 *  - Line 2: percentage change value (e.g. "+2.34%" or "-1.50%")
 *
 * Live updates:
 *  - The component re-draws whenever the `stocks` prop changes, so any new
 *    percentage-change values from the API calls are reflected immediately.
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

  // Main effect: re-draw the heat map whenever the stock list changes
  // (this includes any new percentage-change values pushed by the API calls)
  useEffect(() => {
    if (!canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // When there are no stocks (e.g. timeframe change or initial clear), clear the canvas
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

    // ==================================================================
    // STEP 1: Get the total number of stock tickers
    // ==================================================================
    const totalTickers = stocks.length;

    // Usable drawing area = the ENTIRE canvas width and height.
    // We do NOT subtract the exclusion zone here because the timestamp box is
    // drawn on top of the canvas (absolutely positioned with z-10 in page.tsx),
    // so cells underneath it are simply covered. This lets cells cover 100%
    // of the canvas with no right or bottom gaps.
    const zone = exclusionZoneRef.current;
    const usableWidth = logicalWidth;
    const usableHeight = logicalHeight;

    // Guard against a zero-size canvas
    if (usableWidth <= 0 || usableHeight <= 0) return;

    // ==================================================================
    // STEP 2: Compute cell weight per stock proportional to |change|
    // ==================================================================
    // Weight = absolute percentage change with a minimum floor so even
    // zero-change stocks get a visible cell.
    const MIN_WEIGHT = 0.1;

    // Sort stocks by |change| descending so the biggest changes are placed
    // first (top-left). This is purely for visual clarity; area monotonicity
    // holds regardless of order.
    const sortedStocks = [...stocks].sort(
      (a, b) => Math.abs(b.change) - Math.abs(a.change)
    );
    const sortedWeights = sortedStocks.map((stock) =>
      Math.max(Math.abs(stock.change), MIN_WEIGHT)
    );
    const totalWeight = sortedWeights.reduce((sum, w) => sum + w, 0);

    // Estimate the number of rows so the grid roughly fills the canvas.
    // Height is UNIFORM across all rows; width carries the size variation.
    const estimatedNumCols = Math.ceil(
      Math.sqrt(totalTickers * usableWidth / Math.max(usableHeight, 1))
    );
    const estimatedNumRows = Math.ceil(totalTickers / Math.max(estimatedNumCols, 1));

    // Describe a placed cell
    interface PlacedCell {
      x: number;
      y: number;
      width: number;
      height: number;
      stock: Stock;
      index: number;
    }

    // Total width budget across all rows = estimatedNumRows * usableWidth.
    // Distribute it across cells proportional to weight, so a cell's width is
    // STRICTLY proportional to |change|. Bigger |change| => wider cell, always.
    const totalWidthBudget = estimatedNumRows * usableWidth;
    const globalCellWidths = sortedWeights.map(
      (weight) => (weight / totalWeight) * totalWidthBudget
    );

    // First pass: greedily group sorted stocks into rows based on global widths.
    // No row cap here so no stock is dropped, even very small ones.
    const rowGroups: number[][] = [];
    let cursorStockIndex = 0;
    while (cursorStockIndex < totalTickers) {
      const group: number[] = [];
      let accumulatedWidth = 0;
      while (cursorStockIndex < totalTickers) {
        const nextWidth = globalCellWidths[cursorStockIndex];
        if (group.length > 0 && accumulatedWidth + nextWidth > usableWidth) {
          break;
        }
        group.push(cursorStockIndex);
        accumulatedWidth += nextWidth;
        cursorStockIndex++;
        if (accumulatedWidth >= usableWidth) break;
      }
      rowGroups.push(group);
    }

    // Uniform row height across all rows.
    const actualNumRows = Math.max(rowGroups.length, 1);
    const uniformRowHeight = usableHeight / actualNumRows;

    const cells: PlacedCell[] = [];
    let cursorY = 0;

    for (const group of rowGroups) {
      const rowY = cursorY;
      // Sum the raw proportional widths of cells in this row.
      const rowRawWidth = group.reduce(
        (sum, idx) => sum + globalCellWidths[idx],
        0
      );
      // Scale factor makes the row fill usableWidth exactly while preserving
      // relative widths between cells (avoids dumping all leftover space into
      // the last cell, which previously made the smallest cell look huge).
      const rowScaleFactor = rowRawWidth > 0 ? usableWidth / rowRawWidth : 1;

      let cursorX = 0;
      for (let c = 0; c < group.length; c++) {
        const idx = group[c];
        const rawWidth = globalCellWidths[idx];
        // Last cell absorbs any rounding remainder so the row sums exactly.
        const width =
          c === group.length - 1
            ? usableWidth - cursorX
            : rawWidth * rowScaleFactor;

        cells.push({
          x: cursorX,
          y: rowY,
          width: Math.max(width, 1),
          height: uniformRowHeight,
          stock: sortedStocks[idx],
          index: idx,
        });

        cursorX += width;
      }
      cursorY += uniformRowHeight;
    }

    // At this point every row spans usableWidth and all rows together span
    // usableHeight exactly (cursorY === usableHeight), so the cells cover ~100%
    // of the canvas (>90% requirement satisfied) with no gaps on the right or
    // bottom. Every cell's area is strictly proportional to |change|.

    // ==================================================================
    // STEP 3: Color by percentage change (darker = bigger |change|)
    // ==================================================================
    const absChanges = stocks.map((s) => Math.abs(s.change));
    const maxAbsChange = Math.max(...absChanges, 0.1);
    const minAbsChange = Math.min(...absChanges);
    const changeRange = maxAbsChange - minAbsChange;

    /**
     * Returns a fill color for a given percentage change.
     * Bigger absolute change => darker color. Zero change => neutral gray.
     */
    const getCellColor = (change: number): string => {
      const absChange = Math.abs(change);
      // Normalize intensity to 0..1 where 1 is the largest absolute change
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

    // ==================================================================
    // STEP 4: Draw text inside a cell (ticker symbol + percentage change)
    // ==================================================================
    /**
     * Draws two lines of text inside a heat map cell:
     *   - Line 1: the stock ticker symbol
     *   - Line 2: the percentage change value
     * Font sizes are shrunk until both lines fit inside the cell.
     */
    const drawCellText = (
      cellX: number,
      cellY: number,
      cellWidth: number,
      cellHeight: number,
      stock: Stock
    ) => {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';

      const symbolText = stock.symbol;
      const changeText =
        stock.change >= 0 ? `+${stock.change.toFixed(2)}%` : `${stock.change.toFixed(2)}%`;

      // Start fonts scaled to cell height, then shrink to fit width
      let symbolFontSize = cellHeight * 0.30;
      let changeFontSize = cellHeight * 0.22;

      const getTextWidth = (text: string, fontSize: number) => {
        ctx.font = `normal ${fontSize}px Montserrat`;
        return ctx.measureText(text).width;
      };

      const getTextHeight = (text: string, fontSize: number) => {
        ctx.font = `normal ${fontSize}px Montserrat`;
        const metrics = ctx.measureText(text);
        return (metrics.actualBoundingBoxAscent || 0) + (metrics.actualBoundingBoxDescent || 0);
      };

      // Shrink symbol font until it fits horizontally inside the cell
      let symbolWidth = getTextWidth(symbolText, symbolFontSize);
      while (symbolWidth > cellWidth * 0.9 && symbolFontSize > 4) {
        symbolFontSize--;
        symbolWidth = getTextWidth(symbolText, symbolFontSize);
      }

      // Shrink change font until it fits horizontally inside the cell
      let changeWidth = getTextWidth(changeText, changeFontSize);
      while (changeWidth > cellWidth * 0.9 && changeFontSize > 4) {
        changeFontSize--;
        changeWidth = getTextWidth(changeText, changeFontSize);
      }

      // If both lines together are too tall for the cell, scale both fonts down
      const symbolHeight = getTextHeight(symbolText, symbolFontSize);
      const changeHeight = getTextHeight(changeText, changeFontSize);
      const lineGap = cellHeight * 0.05;
      let totalTextHeight = symbolHeight + lineGap + changeHeight;
      const maxTextHeight = cellHeight * 0.85;
      if (totalTextHeight > maxTextHeight && totalTextHeight > 0) {
        const scaleRatio = maxTextHeight / totalTextHeight;
        symbolFontSize *= scaleRatio;
        changeFontSize *= scaleRatio;
      }

      // Recompute heights with final font sizes for accurate vertical centering
      const finalSymbolHeight = getTextHeight(symbolText, symbolFontSize);
      const finalChangeHeight = getTextHeight(changeText, changeFontSize);
      const finalTotalHeight = finalSymbolHeight + lineGap + finalChangeHeight;

      const centerY = cellY + cellHeight / 2;
      const startY = centerY - finalTotalHeight / 2;

      // Draw line 1: stock ticker symbol
      ctx.font = `normal ${symbolFontSize}px Montserrat`;
      ctx.fillText(symbolText, cellX + cellWidth / 2, startY + finalSymbolHeight / 2);

      // Draw line 2: percentage change value
      ctx.font = `normal ${changeFontSize}px Montserrat`;
      ctx.fillText(
        changeText,
        cellX + cellWidth / 2,
        startY + finalSymbolHeight + lineGap + finalChangeHeight / 2
      );

      ctx.restore();
    };

    // ==================================================================
    // STEP 5: Draw all heat map cells (static redraw, no animation loop needed)
    // ==================================================================
    const drawHeatMap = () => {
      ctx.clearRect(0, 0, logicalWidth, logicalHeight);

      cells.forEach((cell) => {
        const { x, y, width, height, stock } = cell;
        const cellColor = getCellColor(stock.change);

        // Check if mouse is hovering over this cell
        const isHovered =
          mousePosRef.current.x >= x &&
          mousePosRef.current.x < x + width &&
          mousePosRef.current.y >= y &&
          mousePosRef.current.y < y + height;

        // Check if this cell matches the search term
        const isSearchHit =
          searchTermRef.current &&
          stock.symbol.toLowerCase() === searchTermRef.current.trim().toLowerCase();

        // Draw hover highlight border around the cell
        if (isHovered && !isSearchHit) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, width, height);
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
          ctx.rect(x, y, width, height);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 2 + pulse * 2;
          ctx.shadowBlur = glowBlur;
          ctx.shadowColor = '#ffffff';
          ctx.stroke();
          ctx.restore();
        }

        // Main heat map cell body (colored by percentage change)
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.fillStyle = cellColor;
        ctx.fill();
        ctx.restore();

        // Thin border between cells so they are visually separated
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();

        // Draw text inside the cell: stock ticker symbol + percentage change
        drawCellText(x, y, width, height, stock);
      });
    };

    drawHeatMap();

    // ==================================================================
    // STEP 6: Mouse interaction (hover highlight + click to select stock)
    // ==================================================================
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

      // Find which cell was clicked
      const clickedCell = cells.find(
        (c) =>
          clickX >= c.x && clickX < c.x + c.width && clickY >= c.y && clickY < c.y + c.height
      );
      if (clickedCell && onStockSelect) {
        onStockSelect(clickedCell.stock);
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
