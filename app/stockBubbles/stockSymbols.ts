/**
 * Shared stock list for Alpha Bubbles (`stockBubbles`).
 * Both the UI (`app/stockBubbles/page.tsx`) and the news/earnings/insider API route
 * (`app/api/stock-ticker-feed/route.ts`) import from here so they always stay in sync.
 */

/**
 * Sector ETF mappings for sector performance tracking.
 * These are included in the main stock list so they use the same timeframe-dependent
 * calculations as the bubbles in the canvas.
 */
export const SECTOR_ETFS: readonly { sector: string; symbol: string }[] = [
  { sector: 'Semiconductor', symbol: 'SMH' },
  { sector: 'Space', symbol: 'ARKX' },
  { sector: 'Memory', symbol: 'DRAM' },
  { sector: 'Cybersecurity', symbol: 'CIBR' },
  { sector: 'Database', symbol: 'SKYY' },
  { sector: 'Software', symbol: 'IGV' },
  { sector: 'Artificial Intelligence', symbol: 'BAI' }, // AI sector ETF
  { sector: 'Blockchain', symbol: 'BITQ' }, // Blockchain sector ETF
  { sector: 'Information Technology', symbol: 'VGT' },
  { sector: 'S&P500', symbol: 'SPY' },
  { sector: 'Nasdaq 100', symbol: 'QQQ' },
  { sector: 'Industrials', symbol: 'XLI' },
  { sector: 'Consumer Discretionary', symbol: 'XLY' },
  { sector: 'Energy', symbol: 'XLE' },
  { sector: 'Health Care', symbol: 'XLV' },
  { sector: 'Utilities', symbol: 'XLU' },
  { sector: 'Materials', symbol: 'XLB' },
  { sector: 'Real Estate', symbol: 'XLRE' },
  { sector: 'Financials', symbol: 'XLF' },
  { sector: 'Consumer Staples', symbol: 'XLP' },
  { sector: 'Quantum', symbol: 'WQTM' },
];

/**
 * Extract just the symbols from SECTOR_ETFS for easy inclusion in symbol lists
 */
export const SECTOR_ETF_SYMBOLS = SECTOR_ETFS.map((etf) => etf.symbol);

export const SYMBOL_NAMES: Record<string, string> = {
  'AAPL': 'Apple Inc.',
  'MSFT': 'Microsoft Corporation',
  'AMZN': 'Amazon.com, Inc.',
  'GOOGL': 'Alphabet Inc.',
  'NVDA': 'NVIDIA Corporation',
  'META': 'Meta Platforms, Inc.',
  'TSLA': 'Tesla, Inc.',
  'BRK.B': 'Berkshire Hathaway Inc.',
  'UNH': 'UnitedHealth Group Incorporated',
  'JNJ': 'Johnson & Johnson',
  'V': 'Visa Inc.',
  'JPM': 'JPMorgan Chase & Co.',
  'PG': 'The Procter & Gamble Company',
  'MA': 'Mastercard Incorporated',
  'AVGO': 'Broadcom Inc.',
  'HD': 'The Home Depot, Inc.',
  'KO': 'The Coca-Cola Company',
  'PEP': 'PepsiCo, Inc.',
  'MRK': 'Merck & Co., Inc.',
  'ADBE': 'Adobe Inc.',
  'NFLX': 'Netflix, Inc.',
  'NKE': 'NIKE, Inc.',
  'INTC': 'Intel Corporation',
  'CSCO': 'Cisco Systems, Inc.',
  'ORCL': 'Oracle Corporation',
  'WMT': 'Walmart Inc.',
  'LLY': 'Eli Lilly and Company',
  'CRM': 'Salesforce, Inc.',
  'ACN': 'Accenture plc',
  'COST': 'Costco Wholesale Corporation',
  'MCD': 'McDonald\'s Corporation',
  'WFC': 'Wells Fargo & Company',
  'QCOM': 'QUALCOMM Incorporated',
  'NEE': 'NextEra Energy, Inc.',
  'TXN': 'Texas Instruments Incorporated',
  'UPS': 'United Parcel Service, Inc.',
  'INTU': 'Intuit Inc.',
  'RTX': 'Raytheon Technologies Corporation',
  'LOW': 'Lowe\'s Companies, Inc.',
  'UNP': 'Union Pacific Corporation',
  'MS': 'Morgan Stanley',
  'IBM': 'International Business Machines Corporation',
  'BIDU': 'Baidu, Inc.',
  'SBUX': 'Starbucks Corporation',
  'AXP': 'American Express Company',
  'AMD': 'Advanced Micro Devices, Inc.',
  'LMT': 'Lockheed Martin Corporation',
  'BA': 'The Boeing Company',
  'GS': 'Goldman Sachs Group, Inc.',
  'AMT': 'American Tower Corporation',
  'BLK': 'BlackRock, Inc.',
  'ADP': 'Automatic Data Processing, Inc.',
  'SPGI': 'S&P Global Inc.',
  'PYPL': 'PayPal Holdings, Inc.',
  'TGT': 'Target Corporation',
  'ADSK': 'Adobe Inc.',
  'SCHW': 'The Charles Schwab Corporation',
  'LRCX': 'Lam Research Corporation',
  'DUK': 'Duke Energy Corporation',
  'SYF': 'Synchrony Financial',
  'SMCI': 'Super Micro Computer, Inc.',
  'XPEV': 'XPeng Inc.',
  'UUUU': 'Energy Fuels Inc.',
  'MSTR': 'MicroStrategy Incorporated',
  'RGTI': 'Rigetti Computing, Inc.',
  'QUBT': 'Quantum Computing Inc.',
  'QBTS': 'D-Wave Quantum Inc.',
  'CRCL': 'Carbon Revolution Public Limited Company',
  'IONQ': 'IonQ, Inc.',
  'BABA': 'Alibaba Group Holding Limited',
  'COIN': 'Coinbase Global, Inc.',
  'DDOG': 'Datadog, Inc.',
  'MP': 'MP Materials Corp.',
  'FBTC': 'Fidelity Wise Origin Bitcoin Fund',
  'CRWV': 'Crown Electrokinetics Corp.',
  'PLTR': 'Palantir Technologies Inc.',
  'NXPI': 'NXP Semiconductors N.V.',
  'CRWD': 'CrowdStrike Holdings, Inc.',
  'ARM': 'Arm Holdings plc',
  'LITE': 'Lumentum Holdings Inc.',
  'ODFL': 'Old Dominion Freight Line, Inc.',
  'BAC': 'Bank of America Corporation',
  'GOOG': 'Alphabet Inc.',
  'TSM': 'Taiwan Semiconductor Manufacturing Company Limited',
  'ASML': 'ASML Holding N.V.',
  'COHR': 'Coherent Corp.',
  'QQQ': 'Invesco QQQ Trust',
  'VOO': 'Vanguard S&P 500 ETF',
  'FN': 'Fabrinet',
  'MRVL': 'Marvell Technology, Inc.',
  'MU': 'Micron Technology, Inc.',
  'SNDK': 'SanDisk Corporation',
  'RKLB': 'Rocket Lab USA, Inc.',
  'PL': 'Planet Labs PBC',
  'LUNR': 'Intuitive Machines, Inc.',
  'RDW': 'Redwire Corporation',
  'NOW': 'ServiceNow, Inc.',
  'NBIS': 'Nebius Group N.V.',
  'CBRS': 'Cerebras Systems',
  'GLW': 'Corning Incorporated',
  'IREN': 'IREN Ltd',
  'GFS': 'GlobalFoundries Inc.',
  'INFQ': 'Infleqtion', // Assuming this is a placeholder or specific to your context
  'NOK': 'Nokia',
  'ECHO': 'EchoStar Corporation',
  'BKSY': 'BlackSky Technology Inc.',
  'FLY': 'Firefly Aerospace', // Note: Firefly is private, ticker is illustrative
  'SPCX': 'SpaceX', // Note: SpaceX is private, ticker is illustrative
  'SKHY': 'SK Hynix Inc.',
  'ANT': 'Anthropic',
  // Sector ETFs
  'SMH': 'VanEck Semiconductor ETF',
  'ARKX': 'ARK Space Exploration & Innovation ETF',
  'DRAM': 'The DRAM ETF',
  'CIBR': 'First Trust NASDAQ Cybersecurity ETF',
  'SKYY': 'First Trust Cloud Computing ETF',
  'IGV': 'iShares Expanded Tech-Software Sector ETF',
  'BAI': 'Artificial Intelligence ETF', // AI sector ETF
  'BITQ': 'Bitwise Crypto Industry Innovators ETF', // Blockchain sector ETF
  'VGT': 'Vanguard Information Technology ETF',
  'SPY': 'SPDR S&P 500 ETF Trust',
  'XLI': 'Industrial Select Sector SPDR Fund',
  'XLY': 'Consumer Discretionary Select Sector SPDR Fund',
  'XLE': 'Energy Select Sector SPDR Fund',
  'XLV': 'Health Care Select Sector SPDR Fund',
  'XLU': 'Utilities Select Sector SPDR Fund',
  'XLB': 'Materials Select Sector SPDR Fund',
  'XLRE': 'Real Estate Select Sector SPDR Fund',
  'XLF': 'Financial Select Sector SPDR Fund',
  'XLP': 'Consumer Staples Select Sector SPDR Fund',
  'WQTM': 'Quantum eMotion Corp.',
};

/**
 * Array of all stock ticker symbols tracked in the Alpha Bubbles stocks list.
 * Includes both S&P 500 stocks and sector ETFs for unified timeframe-dependent calculations.
 */
export const ALL_SYMBOLS = [...Object.keys(SYMBOL_NAMES), ...SECTOR_ETF_SYMBOLS];

// Backward compatibility: SP500_SYMBOLS now includes sector ETFs
export const SP500_SYMBOLS = ALL_SYMBOLS;
