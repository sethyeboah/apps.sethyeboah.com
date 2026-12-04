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
 * arranged so that the ENTIRE heat map fits inside the canvas with no scrolling.
 *
 * Layout strategy (no scrolling needed):
 *  1. Get the total number of stock tickers.
 *  2. Compute each cell's desired size proportional to its |percentage change|:
 *       bigger |change| => bigger cell.
 *  3. Lay out cells left-to-right, wrapping to new rows when a cell would exceed
 *     the canvas width. Each row's height is the tallest cell in that row.
 *  4. Measure the total height needed. If it exceeds the canvas height, scale ALL
 *     cells down uniformly until the whole heat map fits vertically.
 *     (Width already fits because each cell is capped and rows wrap.)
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

    // Usable drawing area (respects the bottom-right exclusion zone so cells never render behind it)
    const zone = exclusionZoneRef.current;
    const hasZone = !!(zone && zone.width > 0 && zone.height > 0);
    const usableWidth = hasZone ? logicalWidth - zone!.width : logicalWidth;
    const usableHeight = hasZone ? logicalHeight - zone!.height : logicalHeight;

    // ==================================================================
    // STEP 2: Compute each cell's desired size proportional to |change|
    // ==================================================================
    // Base size so even zero-change stocks remain visible.
    // Extra size scales with the absolute percentage change.
    const absChanges = stocks.map((stock) => Math.abs(stock.change));
    const maxAbsChange = Math.max(...absChanges, 0.1);

    // Configuration constants (grouped at the top for easy debugging / tuning)
    const MIN_CELL_SIZE = 24;   // smallest possible cell (px) - keeps zero-change stocks visible
    const MAX_CELL_SIZE = Math.min(140, usableWidth * 0.9); // largest cell, capped so no single cell exceeds canvas width
    const CELL_GAP = 6;         // gap between adjacent cells (px)

    // Each cell's desired size:
    //   size = MIN_CELL_SIZE + (|change| / maxAbsChange) * (MAX_CELL_SIZE - MIN_CELL_SIZE)
    // So a stock with the biggest |change| gets the biggest cell, and a stock with
    // zero change gets the smallest cell.
    const desiredCellSizes = stocks.map((stock) => {
      const ratio = maxAbsChange > 0 ? Math.abs(stock.change) / maxAbsChange : 0;
      return MIN_CELL_SIZE + ratio * (MAX_CELL_SIZE - MIN_CELL_SIZE);
    });

    // ==================================================================
    // STEP 3: Lay out cells row by row so none go off screen
    // ==================================================================
    // Cells wrap left-to-right. Each row's height equals its tallest cell.
    // After measuring the total height needed at scale 1.0, we compute a
    // uniform scale factor so the whole heat map fits within usableHeight.
    //
    // interface describing a placed cell
    interface PlacedCell {
      x: number;
      y: number;
      size: number;
      stock: Stock;
      index: number;
    }

    // Lay out cells at a given uniform scale and return placed cells + total height needed
    const placeCells = (scale: number): { cells: PlacedCell[]; totalHeight: number } => {
      const cells: PlacedCell[] = [];
      let rowX = 0;
      let rowY = 0;
      let rowMaxHeight = 0;

      for (let i = 0; i < totalTickers; i++) {
        let size = desiredCellSizes[i] * scale;

        // If this cell would exceed the canvas width, wrap to the next row
        if (rowX + size > usableWidth && rowX > 0) {
          rowY += rowMaxHeight + CELL_GAP * scale;
          rowX = 0;
          rowMaxHeight = 0;
        }

        // Safety: never let a single cell exceed the canvas width
        size = Math.min(size, usableWidth);

        cells.push({
          x: rowX,
          y: rowY,
          size,
          stock: stocks[i],
          index: i,
        });

        rowX += size + CELL_GAP * scale;
        rowMaxHeight = Math.max(rowMaxHeight, size);
      }

      const totalHeight = rowY + rowMaxHeight;
      return { cells, totalHeight };
    };

    // Measure total height needed at scale 1.0
    const { totalHeight: neededHeight } = placeCells(1.0);

    // Compute a uniform scale so the whole heat map fits vertically
    let layoutScale = 1.0;
    if (neededHeight > usableHeight && neededHeight > 0) {
      layoutScale = usableHeight / neededHeight;
    }

    // Apply the final scale (width is already guaranteed to fit by the wrap logic + MAX_CELL_SIZE cap)
    const { cells } = placeCells(layoutScale);

    // ==================================================================
    // STEP 4: Color by percentage change (darker = bigger change)
    // ==================================================================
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

    // ==================================================================
    // STEP 5: Draw text inside a cell (ticker symbol + percentage change)
    // ==================================================================
    /**
     * Draws two lines of text inside a heat map cell:
     *   - Line 1: the stock ticker symbol
     *   - Line 2: the percentage change value
     * Font sizes are shrunk until both lines fit inside the cell.
     */
    const drawCellText = (cellX: number, cellY: number, cellSize: number, stock: Stock) => {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffffff';

      const symbolText = stock.symbol;
      const changeText = stock.change >= 0 ? `+${stock.change.toFixed(2)}%` : `${stock.change.toFixed(2)}%`;

      // Start fonts scaled to cell size, then shrink to fit
      let symbolFontSize = cellSize * 0.30;
      let changeFontSize = cellSize * 0.22;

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
      while (symbolWidth > cellSize * 0.9 && symbolFontSize > 4) {
        symbolFontSize--;
        symbolWidth = getTextWidth(symbolText, symbolFontSize);
      }

      // Shrink change font until it fits horizontally inside the cell
      let changeWidth = getTextWidth(changeText, changeFontSize);
      while (changeWidth > cellSize * 0.9 && changeFontSize > 4) {
        changeFontSize--;
        changeWidth = getTextWidth(changeText, changeFontSize);
      }

      // If both lines together are too tall for the cell, scale both fonts down proportionally
      const symbolHeight = getTextHeight(symbolText, symbolFontSize);
      const changeHeight = getTextHeight(changeText, changeFontSize);
      const lineGap = cellSize * 0.05;
      let totalTextHeight = symbolHeight + lineGap + changeHeight;
      const maxTextHeight = cellSize * 0.85;
      if (totalTextHeight > maxTextHeight && totalTextHeight > 0) {
        const scaleRatio = maxTextHeight / totalTextHeight;
        symbolFontSize *= scaleRatio;
        changeFontSize *= scaleRatio;
      }

      // Recompute heights with final font sizes for accurate vertical centering
      const finalSymbolHeight = getTextHeight(symbolText, symbolFontSize);
      const finalChangeHeight = getTextHeight(changeText, changeFontSize);
      const finalTotalHeight = finalSymbolHeight + lineGap + finalChangeHeight;

      const centerY = cellY + cellSize / 2;
      const startY = centerY - finalTotalHeight / 2;

      // Draw line 1: stock ticker symbol
      ctx.font = `normal ${symbolFontSize}px Montserrat`;
      ctx.fillText(symbolText, cellX + cellSize / 2, startY + finalSymbolHeight / 2);

      // Draw line 2: percentage change value
      ctx.font = `normal ${changeFontSize}px Montserrat`;
      ctx.fillText(
        changeText,
        cellX + cellSize / 2,
        startY + finalSymbolHeight + lineGap + finalChangeHeight / 2
      );

      ctx.restore();
    };

    // ==================================================================
    // STEP 6: Draw all heat map cells (static redraw, no animation loop needed)
    // ==================================================================
    const drawHeatMap = () => {
      ctx.clearRect(0, 0, logicalWidth, logicalHeight);

      cells.forEach((cell) => {
        const { x, y, size, stock } = cell;
        const cellColor = getBoxColor(stock.change);

        // Check if mouse is hovering over this cell
        const isHovered =
          mousePosRef.current.x >= x &&
          mousePosRef.current.x < x + size &&
          mousePosRef.current.y >= y &&
          mousePosRef.current.y < y + size;

        // Check if this cell matches the search term
        const isSearchHit =
          searchTermRef.current &&
          stock.symbol.toLowerCase() === searchTermRef.current.trim().toLowerCase();

        // Draw hover highlight border around the cell
        if (isHovered && !isSearchHit) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, size, size);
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
          ctx.rect(x, y, size, size);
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
        ctx.rect(x, y, size, size);
        ctx.fillStyle = cellColor;
        ctx.fill();
        ctx.restore();

        // Thin border between cells so they are visually separated
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, size, size);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();

        // Draw text inside the cell: stock ticker symbol + percentage change
        drawCellText(x, y, size, stock);
      });
    };

    drawHeatMap();

    // ==================================================================
    // STEP 7: Mouse interaction (hover highlight + click to select stock)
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
          clickX >= c.x && clickX < c.x + c.size && clickY >= c.y && clickY < c.y + c.size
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
