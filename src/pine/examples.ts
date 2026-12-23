import type { ScriptLanguage } from './scripts';

export interface ExampleScript {
    key: string;
    name: string;
    description: string;
    category: string;
    language: ScriptLanguage;
    source: string;
}

export const EXAMPLES: ExampleScript[] = [
    {
        key: 'demo',
        name: 'Tradingspot Demo · Trend & Signals',
        description: 'Trend-colored EMA ribbon, ATR bands, sample buy/sell signals and summary panel.',
        category: 'Signals',
        language: 'pine',
        source: `//@version=5
indicator("Tradingspot Demo · Trend & Signals", shorttitle="TS Demo", overlay=true)
// Original sample script for Tradingspot by TPFX. Signals are technical examples, not financial advice.
fastLen = input.int(21, "Fast EMA", minval=1, group="Moving Averages")
slowLen = input.int(55, "Slow EMA", minval=1, group="Moving Averages")
trendLen = input.int(200, "Trend EMA", minval=1, group="Moving Averages")
atrLen = input.int(14, "ATR Period", minval=1, group="Bands")
atrMult = input.float(2.0, "ATR Multiplier", minval=0.1, step=0.1, group="Bands")
showSignals = input.bool(true, "Show sample signals", group="Signals")

fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
trend = ta.ema(close, trendLen)
atr = ta.atr(atrLen)
upper = slow + atr * atrMult
lower = slow - atr * atrMult

bull = fast > slow and close > trend
bear = fast < slow and close < trend
ribbonColor = bull ? color.new(#22c55e, 70) : bear ? color.new(#ef4444, 70) : color.new(#a78bfa, 80)

pFast = plot(fast, "Fast EMA", color=#22d3ee, linewidth=2)
pSlow = plot(slow, "Slow EMA", color=#a78bfa, linewidth=2)
plot(trend, "Trend EMA", color=#f59e0b, linewidth=3)
fill(pFast, pSlow, color=ribbonColor, title="Trend ribbon")
pUp = plot(upper, "Upper band", color=color.new(#22d3ee, 60))
pLo = plot(lower, "Lower band", color=color.new(#22d3ee, 60))
fill(pUp, pLo, color=color.new(#22d3ee, 94), title="ATR Band")

crossUp = ta.crossover(fast, slow)
crossDn = ta.crossunder(fast, slow)
buy = showSignals and crossUp and close > trend
sell = showSignals and crossDn and close < trend
plotshape(buy, "Buy (sample)", shape.labelup, location.belowbar, color=#22c55e, text="BUY", textcolor=color.white, size=size.small)
plotshape(sell, "Sell (sample)", shape.labeldown, location.abovebar, color=#ef4444, text="SELL", textcolor=color.white, size=size.small)
alertcondition(buy, "Buy (sample)", "Sample technical signal: bullish cross with trend")
alertcondition(sell, "Sell (sample)", "Sample technical signal: bearish cross with trend")

var table panel = table.new(position.top_right, 2, 3, bgcolor=color.new(#041111, 10), border_width=1, border_color=color.new(#25a091, 40))
if barstate.islast
    table.cell(panel, 0, 0, "Tradingspot Demo", text_color=#51dfc5)
    table.cell(panel, 1, 0, "sample", text_color=color.gray)
    table.cell(panel, 0, 1, "Trend", text_color=color.white)
    table.cell(panel, 1, 1, bull ? "Bullish" : bear ? "Bearish" : "Neutral", text_color=bull ? #22c55e : bear ? #ef4444 : #a78bfa)
    table.cell(panel, 0, 2, "ATR", text_color=color.white)
    table.cell(panel, 1, 2, str.tostring(atr, "#.##"), text_color=color.white)
`,
    },
    {
        key: 'ema-ribbon',
        name: 'EMA 20/50/200',
        description: 'Three configurable exponential moving averages on price.',
        category: 'Trend',
        language: 'pine',
        source: `//@version=5
indicator("EMA 20/50/200", overlay=true)
src = input.source(close, "Source")
len1 = input.int(20, "Fast EMA", minval=1)
len2 = input.int(50, "Mid EMA", minval=1)
len3 = input.int(200, "Slow EMA", minval=1)
plot(ta.ema(src, len1), "EMA 20", color=#22d3ee, linewidth=1)
plot(ta.ema(src, len2), "EMA 50", color=#a78bfa, linewidth=2)
plot(ta.ema(src, len3), "EMA 200", color=#f59e0b, linewidth=3)
`,
    },
    {
        key: 'ma-cross',
        name: 'MA Cross',
        description: 'Fast and slow moving average crossover (EMA or SMA) with markers and alerts.',
        category: 'Signals',
        language: 'pine',
        source: `//@version=5
indicator("MA Cross", overlay=true)
fastLen = input.int(9, "Fast MA", minval=1)
slowLen = input.int(21, "Slow MA", minval=1)
useEma = input.bool(true, "Use EMA (else SMA)")
fast = useEma ? ta.ema(close, fastLen) : ta.sma(close, fastLen)
slow = useEma ? ta.ema(close, slowLen) : ta.sma(close, slowLen)
up = ta.crossover(fast, slow)
down = ta.crossunder(fast, slow)
plot(fast, "Fast", color=#22c55e, linewidth=2)
plot(slow, "Slow", color=#ef4444, linewidth=2)
plotshape(up, "Bullish cross", shape.triangleup, location.belowbar, color=#22c55e, size=size.small)
plotshape(down, "Bearish cross", shape.triangledown, location.abovebar, color=#ef4444, size=size.small)
alertcondition(up, "Bullish cross", "Fast MA crossed above slow MA")
alertcondition(down, "Bearish cross", "Fast MA crossed below slow MA")
`,
    },
    {
        key: 'rsi',
        name: 'Custom RSI',
        description: 'RSI with colored overbought/oversold zones.',
        category: 'Momentum',
        language: 'pine',
        source: `//@version=5
indicator("Custom RSI", overlay=false)
len = input.int(14, "Length", minval=1)
src = input.source(close, "Source")
ob = input.int(70, "Overbought")
os = input.int(30, "Oversold")
r = ta.rsi(src, len)
col = r > ob ? #ef4444 : r < os ? #22c55e : #a78bfa
plot(r, "RSI", color=col, linewidth=2)
hline(ob, "Overbought", color=#ef4444, linestyle=hline.style_dashed)
hline(os, "Oversold", color=#22c55e, linestyle=hline.style_dashed)
hline(50, "Midline", color=color.gray, linestyle=hline.style_dotted)
bgcolor(r > ob ? color.new(#ef4444, 88) : r < os ? color.new(#22c55e, 88) : na)
`,
    },
    {
        key: 'macd',
        name: 'Custom MACD (v6)',
        description: 'MACD with four-color histogram. Written in Pine Script v6.',
        category: 'Momentum',
        language: 'pine',
        source: `//@version=6
indicator("Custom MACD", overlay=false)
fastLen = input.int(12, "Fast", minval=1)
slowLen = input.int(26, "Slow", minval=1)
sigLen = input.int(9, "Signal", minval=1)
[macdLine, signalLine, hist] = ta.macd(close, fastLen, slowLen, sigLen)
histColor = hist >= 0 ? (hist > hist[1] ? #22c55e : #86efac) : (hist < hist[1] ? #ef4444 : #fca5a5)
plot(hist, "Histogram", color=histColor, style=plot.style_columns)
plot(macdLine, "MACD", color=#22d3ee, linewidth=2)
plot(signalLine, "Signal", color=#f59e0b, linewidth=2)
hline(0, "Zero", color=color.gray)
`,
    },
    {
        key: 'bb',
        name: 'Bollinger Bands',
        description: 'Bollinger Bands with background fill.',
        category: 'Volatility',
        language: 'pine',
        source: `//@version=5
indicator("Bollinger Bands", shorttitle="BB", overlay=true)
len = input.int(20, "Length", minval=1)
mult = input.float(2.0, "StdDev", minval=0.1, step=0.1)
src = input.source(close, "Source")
[mid, upper, lower] = ta.bb(src, len, mult)
p1 = plot(upper, "Upper", color=#22d3ee)
p2 = plot(lower, "Lower", color=#22d3ee)
plot(mid, "Basis", color=#f59e0b)
fill(p1, p2, color=color.new(#22d3ee, 90), title="Background")
`,
    },
    {
        key: 'breakout',
        name: 'Breakout Signals',
        description: 'High/low breakout of the last N bars with markers and alerts.',
        category: 'Signals',
        language: 'pine',
        source: `//@version=5
indicator("Breakout Signals", overlay=true)
len = input.int(20, "Range bars", minval=2)
hiNow = ta.highest(high, len)
loNow = ta.lowest(low, len)
hi = hiNow[1]
lo = loNow[1]
breakUp = ta.crossover(close, hi)
breakDn = ta.crossunder(close, lo)
plot(hi, "Range High", color=color.new(#22c55e, 30), style=plot.style_stepline)
plot(lo, "Range Low", color=color.new(#ef4444, 30), style=plot.style_stepline)
plotshape(breakUp, "Bullish breakout", shape.labelup, location.belowbar, color=#22c55e, text="Breakout", textcolor=color.white, size=size.small)
plotshape(breakDn, "Bearish breakout", shape.labeldown, location.abovebar, color=#ef4444, text="Breakout", textcolor=color.white, size=size.small)
alertcondition(breakUp, "Bullish breakout", "Close broke above range high")
alertcondition(breakDn, "Bearish breakout", "Close broke below range low")
`,
    },
    {
        key: 'trend',
        name: 'Trend Indicator',
        description: 'SuperTrend-based trend with bar colors and flip markers.',
        category: 'Trend',
        language: 'pine',
        source: `//@version=5
indicator("Trend Indicator", overlay=true)
atrLen = input.int(10, "ATR Period", minval=1)
factor = input.float(3.0, "Multiplier", minval=0.1, step=0.1)
[st, dir] = ta.supertrend(factor, atrLen)
upTrend = dir < 0
plot(upTrend ? st : na, "Support", color=#22c55e, linewidth=2, style=plot.style_linebr)
plot(upTrend ? na : st, "Resistance", color=#ef4444, linewidth=2, style=plot.style_linebr)
barcolor(upTrend ? #22c55e : #ef4444)
plotshape(upTrend and not upTrend[1], "Flip bullish", shape.circle, location.belowbar, color=#22c55e, size=size.tiny)
plotshape(not upTrend and upTrend[1], "Flip bearish", shape.circle, location.abovebar, color=#ef4444, size=size.tiny)
`,
    },
    {
        key: 'mtf',
        name: 'Multi-timeframe (request.security)',
        description: 'Higher timeframe EMA and trend plotted on current chart.',
        category: 'Multi-timeframe',
        language: 'pine',
        source: `//@version=5
indicator("Multi-timeframe", overlay=true)
tf = input.timeframe("D", "Higher timeframe")
len = input.int(20, "EMA", minval=1)
htfEma = request.security(syminfo.tickerid, tf, ta.ema(close, len))
htfClose = request.security(syminfo.tickerid, tf, close)
plot(htfEma, "HTF EMA", color=#f59e0b, linewidth=2, style=plot.style_stepline)
bgcolor(htfClose > htfEma ? color.new(#22c55e, 92) : color.new(#ef4444, 92))
`,
    },
    {
        key: 'strategy',
        name: 'Sample Strategy · EMA Cross',
        description: 'Simple strategy for the Strategy Tester (0.1% commission).',
        category: 'Strategies',
        language: 'pine',
        source: `//@version=5
strategy("Sample Strategy · EMA Cross", overlay=true, initial_capital=10000, default_qty_type=strategy.percent_of_equity, default_qty_value=10, commission_type=strategy.commission.percent, commission_value=0.1)
fastLen = input.int(12, "Fast EMA", minval=1)
slowLen = input.int(26, "Slow EMA", minval=1)
fast = ta.ema(close, fastLen)
slow = ta.ema(close, slowLen)
plot(fast, "Fast EMA", color=#22d3ee)
plot(slow, "Slow EMA", color=#f59e0b)
goLong = ta.crossover(fast, slow)
goFlat = ta.crossunder(fast, slow)
if goLong
    strategy.entry("Long", strategy.long)
if goFlat
    strategy.close("Long")
`,
    },
    {
        key: 'js-ema',
        name: 'Double EMA (PineTS JavaScript)',
        description: 'Same indicator style written in PineTS JavaScript syntax. Requires explicit permission.',
        category: 'Trend',
        language: 'pinets-js',
        source: `// PineTS (JavaScript) · Tradingspot by TPFX sample.
// Runs in "PineTS (JavaScript)" mode inside the isolated sandbox.
($) => {
    const { close } = $.data;
    const { ta, plot, indicator } = $.pine;
    indicator('Double EMA (PineTS JS)', { overlay: true });
    const fast = ta.ema(close, 20);
    const slow = ta.ema(close, 50);
    plot(fast, 'EMA 20', { color: '#22d3ee', linewidth: 2 });
    plot(slow, 'EMA 50', { color: '#f59e0b', linewidth: 2 });
}
`,
    },
];

export const BLANK_PINE = `//@version=6
indicator("My indicator", overlay=true)
len = input.int(20, "Length", minval=1)
plot(ta.sma(close, len), "SMA", color=#7b61ff, linewidth=2)
`;

export const BLANK_JS = `// PineTS (JavaScript)
($) => {
    const { close } = $.data;
    const { ta, plot, indicator } = $.pine;
    indicator('My JS indicator', { overlay: true });
    plot(ta.sma(close, 20), 'SMA', { color: '#7b61ff', linewidth: 2 });
}
`;
