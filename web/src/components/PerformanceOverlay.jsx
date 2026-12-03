import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  Gauge,
  Layers,
  Pin,
  PinOff,
  RotateCcw,
  Sliders,
  Sparkles,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { DEFAULT_GRAPHICS, GRAPHICS_PRESETS } from '../lib/config.js';

const PRESET_KEYS = ['scale4', 'tagLite', 'tagFlat', 'frameSkip', 'fxOff', 'smoothMotion', 'smooth2d', 'glow', 'glare', 'sharpBlur', 'hudLayout'];

const RESOLUTION_OPTIONS = [
  { q: 4, label: '1x', sub: '512×448' },
  { q: 5, label: '1.25x', sub: '640×560' },
  { q: 6, label: '1.5x', sub: '768×672' },
  { q: 7, label: '1.75x', sub: '896×784' },
  { q: 8, label: '2x', sub: '1024×896' },
  { q: 12, label: '3x', sub: '1536×1344' },
];

const QUICK_RESOLUTION_OPTIONS = [
  { q: 4, label: '1x', sub: '512×448' },
  { q: 6, label: '1.5x', sub: '768×672' },
  { q: 8, label: '2x', sub: '1024×896' },
];

const EFFECT_FLAGS = [
  { bit: 1, label: 'Outlines' },
  { bit: 2, label: 'See-Through' },
  { bit: 4, label: 'Depth Haze' },
  { bit: 8, label: 'Bloom & Glare' },
  { bit: 16, label: 'Distance Blur' },
  { bit: 32, label: 'Motion Blur' },
  { bit: 64, label: 'Stage Weather' },
];

function getHealthBadge(speedPct, started) {
  if (!started) {
    return {
      label: 'Starting',
      cls: 'border-[#F59E0B]/35 bg-[#F59E0B]/15 text-[#FCD34D]',
    };
  }
  if (speedPct >= 95) {
    return {
      label: 'Optimal',
      cls: 'border-[#10B981]/35 bg-[#10B981]/15 text-[#34D399]',
    };
  }
  if (speedPct >= 75) {
    return {
      label: 'Fair',
      cls: 'border-[#F59E0B]/35 bg-[#F59E0B]/15 text-[#FCD34D]',
    };
  }
  return {
    label: 'Heavy Load',
    cls: 'border-[#EF4444]/35 bg-[#EF4444]/15 text-[#FCA5A5]',
  };
}

function getSpeedColor(speedPct) {
  if (speedPct >= 95) return 'text-[#34D399]';
  if (speedPct >= 75) return 'text-[#FBBF24]';
  return 'text-[#F87171]';
}

function getFpsColor(fps) {
  if (fps >= 45) return 'text-[#34D399]';
  if (fps >= 24) return 'text-[#F8FAFC]';
  if (fps >= 15) return 'text-[#FBBF24]';
  return 'text-[#F87171]';
}

function detectActivePreset(graphics) {
  for (const [key, preset] of Object.entries(GRAPHICS_PRESETS)) {
    const matches = PRESET_KEYS.every((field) => graphics[field] === preset[field]);
    if (matches) return key;
  }
  return 'custom';
}

function formatScale(scale4) {
  return scale4 % 4 === 0 ? `${scale4 / 4}x` : `${Number((scale4 / 4).toFixed(2))}x`;
}

function SparklineSvg({ samples, width = 280, height = 54, compact = false }) {
  const { linePath, areaPath, maxY, minFps, avgFps, peakFps } = useMemo(() => {
    const clean = samples.length > 0 ? samples : [0];
    const peak = Math.max(...clean, 0);
    const min = Math.min(...clean);
    const avg = clean.reduce((sum, v) => sum + v, 0) / clean.length;
    const ceil = Math.max(60, Math.ceil(peak / 10) * 10);
    const count = clean.length;
    const pts = clean.map((val, i) => {
      const x = count === 1 ? width : (i / (count - 1)) * width;
      const clamped = Math.max(0, Math.min(ceil, val));
      const y = height - (clamped / ceil) * (height - 4) - 2;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });
    const lp = pts.map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
    const ap = `${lp} L${pts[pts.length - 1][0]},${height} L${pts[0][0]},${height} Z`;
    return {
      linePath: lp,
      areaPath: ap,
      maxY: ceil,
      minFps: Math.round(min),
      avgFps: Math.round(avg),
      peakFps: Math.round(peak),
    };
  }, [samples, width, height]);

  const y30 = height - (30 / maxY) * (height - 4) - 2;
  const y60 = height - (60 / maxY) * (height - 4) - 2;

  return (
    <div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full overflow-visible"
        style={{ height: `${height}px` }}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={compact ? 'bt-spark-mini' : 'bt-spark-full'} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {!compact && (
          <>
            <line
              x1="0"
              y1={y60}
              x2={width}
              y2={y60}
              stroke="rgba(148,163,184,0.18)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
            <line
              x1="0"
              y1={y30}
              x2={width}
              y2={y30}
              stroke="rgba(251,191,36,0.22)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          </>
        )}
        <path d={areaPath} fill={`url(#${compact ? 'bt-spark-mini' : 'bt-spark-full'})`} />
        <path
          d={linePath}
          fill="none"
          stroke="#38BDF8"
          strokeWidth={compact ? '1.6' : '2'}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      {!compact && (
        <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#94A3B8]">
          <span>MIN {minFps}</span>
          <span>AVG {avgFps}</span>
          <span>PEAK {peakFps}</span>
        </div>
      )}
    </div>
  );
}

function ToggleRow({ label, hint, checked, onChange }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-3 rounded-md border border-white/10 bg-[#07090F]/80 px-2.5 py-2 text-left transition-colors hover:border-white/20"
    >
      <div className="min-w-0">
        <div className="font-tactical text-[11px] font-semibold uppercase tracking-wide text-[#F8FAFC]">
          {label}
        </div>
        <div className="truncate text-[10px] text-[#94A3B8]">{hint}</div>
      </div>
      <span
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
          checked ? 'bg-[#F97316]' : 'bg-[#283247]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4.5' : 'translate-x-1'
          }`}
        />
      </span>
    </button>
  );
}

/**
 * Interactive floating Performance & Graphics control popover with Overview & Advanced tabs.
 */
export function PerformancePopover({
  telemetry,
  fpsHistory,
  pingHistory,
  graphics,
  onChangeGraphics,
  onClose,
}) {
  const [tab, setTab] = useState('overview');

  const fps = Math.round(telemetry.fps || 0);
  const frameMs = telemetry.fps > 0.5 ? (1000 / telemetry.fps).toFixed(1) : '--';
  const speedPct = Math.round(
    telemetry.speedPct ?? (telemetry.started && telemetry.fps > 0 ? Math.min(100, (telemetry.fps / 30) * 100) : 0)
  );
  const scale4 = telemetry.scale4 || graphics.scale4 || 8;
  const activeResW = 128 * scale4;
  const activeResH = 112 * scale4;
  const scaleLabel = formatScale(scale4);
  const draws = telemetry.draws ?? 0;
  const textures = telemetry.textures ?? 0;
  const health = getHealthBadge(speedPct, telemetry.started);
  const activePreset = detectActivePreset(graphics);

  const peers = telemetry.peers || [];
  const activePeers = peers.filter((p) => p.connected !== false).length;
  const hasP2P = peers.some((p) => p.transport === 'p2p-webrtc');
  const jitterMs = useMemo(() => {
    if (pingHistory.length < 2) return null;
    let totalDiff = 0;
    for (let i = 1; i < pingHistory.length; i++) {
      totalDiff += Math.abs(pingHistory[i] - pingHistory[i - 1]);
    }
    return Math.round(totalDiff / (pingHistory.length - 1));
  }, [pingHistory]);

  const applyPreset = (key) => {
    const preset = GRAPHICS_PRESETS[key];
    if (!preset) return;
    onChangeGraphics({ ...graphics, ...preset });
  };

  const toggleFxBit = (bit) => {
    const curOff = graphics.fxOff ?? 0;
    onChangeGraphics({ ...graphics, fxOff: curOff ^ bit });
  };

  const resetDefaults = () => {
    onChangeGraphics({ ...DEFAULT_GRAPHICS, miniHud: graphics.miniHud });
  };

  return (
    <div
      role="dialog"
      aria-label="Performance Overlay"
      className="fixed right-3 top-14 z-40 w-[min(92vw,368px)] max-h-[calc(100dvh-4.5rem)] overflow-y-auto rounded-lg border border-[#283247] bg-[#0E131F]/95 p-3.5 shadow-2xl backdrop-blur-md sm:right-5"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2">
          <Gauge className="h-4 w-4 text-[#F97316]" />
          <span className="font-tactical text-xs font-bold uppercase tracking-wider text-white">
            Performance
          </span>
          <span className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${health.cls}`}>
            {health.label}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onChangeGraphics({ ...graphics, miniHud: !graphics.miniHud })}
            title={graphics.miniHud ? 'Unpin Mini HUD' : 'Pin Mini HUD'}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-tactical uppercase tracking-wider transition-colors ${
              graphics.miniHud
                ? 'border-[#38BDF8]/40 bg-[#38BDF8]/15 text-[#7DD3FC]'
                : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:text-white'
            }`}
          >
            {graphics.miniHud ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
            <span>{graphics.miniHud ? 'Pinned' : 'Pin HUD'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Performance Panel"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-[#94A3B8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Overview / Advanced Tab Bar */}
      <div className="mt-2.5 grid grid-cols-2 gap-1 rounded-md border border-white/10 bg-[#07090F] p-1">
        <button
          type="button"
          onClick={() => setTab('overview')}
          className={`rounded px-2.5 py-1 text-[11px] font-tactical font-semibold uppercase tracking-wider transition-colors ${
            tab === 'overview' ? 'bg-[#F97316] text-white' : 'text-[#94A3B8] hover:text-white'
          }`}
        >
          Overview
        </button>
        <button
          type="button"
          onClick={() => setTab('advanced')}
          className={`rounded px-2.5 py-1 text-[11px] font-tactical font-semibold uppercase tracking-wider transition-colors ${
            tab === 'advanced' ? 'bg-[#F97316] text-white' : 'text-[#94A3B8] hover:text-white'
          }`}
        >
          Advanced
        </button>
      </div>

      {tab === 'overview' ? (
        <>
          {/* 3 Primary Stat Tiles */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-md border border-white/10 bg-[#07090F]/90 p-2">
              <div className="text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">Frame Rate</div>
              <div className={`mt-0.5 font-mono text-base font-bold tabular-nums ${getFpsColor(fps)}`}>
                {fps} <span className="text-[10px] font-normal text-[#94A3B8]">FPS</span>
              </div>
              <div className="font-mono text-[10px] text-[#64748B]">{frameMs} ms/frame</div>
            </div>

            <div className="rounded-md border border-white/10 bg-[#07090F]/90 p-2">
              <div className="text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">Game Speed</div>
              <div className={`mt-0.5 font-mono text-base font-bold tabular-nums ${getSpeedColor(speedPct)}`}>
                {speedPct}%
              </div>
              <div className="font-mono text-[10px] text-[#64748B]">Target 100%</div>
            </div>

            {telemetry.netActive ? (
              <div className="rounded-md border border-white/10 bg-[#07090F]/90 p-2">
                <div className="flex items-center justify-between text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">
                  <span>Ping</span>
                  <Wifi className="h-3 w-3 text-[#38BDF8]" />
                </div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#38BDF8]">
                  {telemetry.pingMs >= 0 ? Math.round(telemetry.pingMs) : '--'}
                  <span className="ml-0.5 text-[10px] font-normal text-[#94A3B8]">ms</span>
                </div>
                <div className="font-mono text-[10px] text-[#64748B]">
                  {hasP2P ? 'Direct P2P' : 'Relay'}
                </div>
              </div>
            ) : (
              <div className="rounded-md border border-white/10 bg-[#07090F]/90 p-2">
                <div className="flex items-center justify-between text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">
                  <span>Scene Load</span>
                  <Layers className="h-3 w-3 text-[#FBBF24]" />
                </div>
                <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-[#F8FAFC]">
                  {draws}
                </div>
                <div className="font-mono text-[10px] text-[#64748B]">{textures} tex</div>
              </div>
            )}
          </div>

          {/* Live Sparkline */}
          <div className="mt-2.5 rounded-md border border-white/10 bg-[#07090F]/90 px-2.5 py-2">
            <div className="mb-1 flex items-center justify-between text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">
              <span>FPS History</span>
              <span className="font-mono text-[#CBD5E1]">
                {activeResW}×{activeResH} ({scaleLabel})
              </span>
            </div>
            <SparklineSvg samples={fpsHistory} />
          </div>

          {/* Detailed Metrics Strip */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-white/5 bg-[#07090F]/60 px-2.5 py-1.5 font-mono text-[10px] text-[#94A3B8]">
            <span>Draws {draws} · Tex {textures}</span>
            {telemetry.netActive && (
              <span>
                {activePeers} Peers{jitterMs !== null ? ` · Jitter ${jitterMs}ms` : ''}
              </span>
            )}
          </div>

          {/* Quick Presets */}
          <div className="mt-3 border-t border-white/10 pt-3">
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
              <span className="inline-flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-[#FBBF24]" />
                Speed Preset
              </span>
              {activePreset === 'custom' && (
                <span className="font-mono text-[10px] text-[#38BDF8]">CUSTOM</span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'performance', label: 'Performance' },
                { id: 'balanced', label: 'Balanced' },
                { id: 'quality', label: 'Quality' },
              ].map((item) => {
                const active = activePreset === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => applyPreset(item.id)}
                    className={`rounded border px-2 py-1.5 text-[11px] font-tactical font-semibold uppercase tracking-wide transition-colors ${
                      active
                        ? 'border-[#F97316] bg-[#F97316]/20 text-white'
                        : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:border-white/25 hover:text-white'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quick Resolution & Battle Frame Rate */}
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <div>
              <div className="mb-1 text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">
                Resolution
              </div>
              <div className="grid grid-cols-3 gap-1">
                {QUICK_RESOLUTION_OPTIONS.map((opt) => {
                  const active = graphics.scale4 === opt.q;
                  return (
                    <button
                      key={opt.q}
                      type="button"
                      onClick={() => onChangeGraphics({ ...graphics, scale4: opt.q })}
                      className={`rounded border py-1 font-mono text-[11px] font-semibold transition-colors ${
                        active
                          ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white'
                          : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-tactical uppercase tracking-wider text-[#94A3B8]">
                Battle Output
              </div>
              <div className="grid grid-cols-2 gap-1">
                {[
                  { v: 0, label: '30 FPS' },
                  { v: 1, label: '60 FPS' },
                ].map((opt) => {
                  const active = (graphics.smoothMotion ? 1 : 0) === opt.v;
                  return (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => onChangeGraphics({ ...graphics, smoothMotion: opt.v })}
                      className={`rounded border py-1 font-mono text-[11px] font-semibold transition-colors ${
                        active
                          ? 'border-[#10B981] bg-[#10B981]/15 text-[#34D399]'
                          : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Light Battle Switch + Advanced Link */}
          <div className="mt-2.5 space-y-1.5">
            <ToggleRow
              label="Light Battle Mode"
              hint="Cuts heavy effects in Tag Team fights"
              checked={Boolean(graphics.tagLite)}
              onChange={(val) => onChangeGraphics({ ...graphics, tagLite: val })}
            />
            <button
              type="button"
              onClick={() => setTab('advanced')}
              className="flex w-full items-center justify-between rounded-md border border-[#38BDF8]/30 bg-[#38BDF8]/10 px-2.5 py-2 text-[11px] font-tactical font-semibold uppercase tracking-wider text-[#7DD3FC] transition-colors hover:bg-[#38BDF8]/20"
            >
              <span className="inline-flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5" />
                Advanced Configuration
              </span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </>
      ) : (
        <div className="mt-3 space-y-3">
          {/* Smooth Motion */}
          <div className="rounded-md border border-white/10 bg-[#07090F]/80 p-2.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="font-tactical text-[11px] font-semibold uppercase tracking-wide text-white">
                Smooth Motion
              </span>
              <span className="font-mono text-[10px] text-[#34D399]">
                {graphics.smoothMotion ? '60 FPS' : '30 FPS Native'}
              </span>
            </div>
            <p className="mb-2 text-[10px] leading-snug text-[#94A3B8]">
              Battles simulate natively at 30 FPS (menus at 60 FPS). Smooth Motion adds visual intermediate frames cleanly even online.
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              {[
                { v: 0, label: '30 FPS (Native)' },
                { v: 1, label: '60 FPS (Smooth)' },
              ].map((opt) => {
                const active = (graphics.smoothMotion ? 1 : 0) === opt.v;
                return (
                  <button
                    key={opt.v}
                    type="button"
                    onClick={() => onChangeGraphics({ ...graphics, smoothMotion: opt.v })}
                    className={`rounded border px-2 py-1.5 text-[11px] font-tactical font-semibold uppercase tracking-wide transition-colors ${
                      active
                        ? 'border-[#10B981] bg-[#10B981]/20 text-[#34D399]'
                        : 'border-white/10 bg-[#0E131F] text-[#94A3B8] hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 6-step Internal Resolution Grid */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
              <span className="inline-flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-[#38BDF8]" />
                Internal Resolution
              </span>
              <span className="font-mono text-[#94A3B8]">Lower = Higher FPS</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {RESOLUTION_OPTIONS.map((opt) => {
                const active = graphics.scale4 === opt.q;
                return (
                  <button
                    key={opt.q}
                    type="button"
                    onClick={() => onChangeGraphics({ ...graphics, scale4: opt.q })}
                    className={`rounded border px-1.5 py-1.5 text-center transition-colors ${
                      active
                        ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-white'
                        : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:border-white/25 hover:text-white'
                    }`}
                  >
                    <div className="font-mono text-xs font-bold">{opt.label}</div>
                    <div className="font-mono text-[9px] text-[#64748B]">{opt.sub}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2D Filtering & Battle HUD Layout */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="mb-1 text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
                2D Filtering
              </div>
              <div className="grid grid-cols-2 gap-1">
                {[
                  { v: true, label: 'Smooth' },
                  { v: false, label: 'Sharp' },
                ].map((opt) => {
                  const active = Boolean(graphics.smooth2d) === opt.v;
                  return (
                    <button
                      key={String(opt.v)}
                      type="button"
                      onClick={() => onChangeGraphics({ ...graphics, smooth2d: opt.v })}
                      className={`rounded border py-1 text-[11px] font-tactical font-semibold uppercase transition-colors ${
                        active
                          ? 'border-[#F97316] bg-[#F97316]/20 text-white'
                          : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-1 text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
                HUD Layout
              </div>
              <div className="grid grid-cols-3 gap-1">
                {[
                  { v: 0, label: 'Edges' },
                  { v: 1, label: 'Wide' },
                  { v: 2, label: '4:3' },
                ].map((opt) => {
                  const active = (graphics.hudLayout ?? 0) === opt.v;
                  return (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => onChangeGraphics({ ...graphics, hudLayout: opt.v })}
                      className={`rounded border py-1 text-[10px] font-tactical font-semibold uppercase transition-colors ${
                        active
                          ? 'border-[#F97316] bg-[#F97316]/20 text-white'
                          : 'border-white/10 bg-[#07090F] text-[#94A3B8] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Lighting Sliders */}
          <div className="space-y-2 rounded-md border border-white/10 bg-[#07090F]/80 p-2.5">
            <div>
              <div className="mb-1 flex justify-between text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
                <span>Glow Intensity</span>
                <span className="font-mono text-white">{graphics.glow ?? 60}%</span>
              </div>
              <input
                type="range"
                aria-label="Glow Intensity"
                min="0"
                max="200"
                step="10"
                value={graphics.glow ?? 60}
                onChange={(e) => onChangeGraphics({ ...graphics, glow: Number(e.target.value) })}
                className="bt-slider w-full"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
                <span>Sky Glare</span>
                <span className="font-mono text-white">{graphics.glare ?? 60}%</span>
              </div>
              <input
                type="range"
                aria-label="Sky Glare"
                min="0"
                max="200"
                step="10"
                value={graphics.glare ?? 60}
                onChange={(e) => onChangeGraphics({ ...graphics, glare: Number(e.target.value) })}
                className="bt-slider w-full"
              />
            </div>
          </div>

          {/* Core Toggles */}
          <div className="space-y-1.5">
            <ToggleRow
              label="Widescreen (16:9)"
              hint="Expands 3D camera view; off uses classic 4:3"
              checked={graphics.wide !== false}
              onChange={(val) => onChangeGraphics({ ...graphics, wide: val })}
            />
            <ToggleRow
              label="Light Battle Mode"
              hint="Cuts heavy effects in Tag Team fights"
              checked={Boolean(graphics.tagLite)}
              onChange={(val) => onChangeGraphics({ ...graphics, tagLite: val })}
            />
            <ToggleRow
              label="Flat Fighters"
              hint="Removes close-up cel-shading pass in Tag Team for max FPS"
              checked={Boolean(graphics.tagFlat)}
              onChange={(val) => onChangeGraphics({ ...graphics, tagFlat: val })}
            />
            <ToggleRow
              label="Frame Skip"
              hint="Keeps game speed steady under load"
              checked={graphics.frameSkip !== false}
              onChange={(val) => onChangeGraphics({ ...graphics, frameSkip: val })}
            />
            <ToggleRow
              label="Sharp Stage Blur"
              hint="Crisp distance blur matching resolution"
              checked={graphics.sharpBlur !== false}
              onChange={(val) => onChangeGraphics({ ...graphics, sharpBlur: val })}
            />
          </div>

          {/* 7 Individual Effect Toggles (fxOff bit clear = ON) */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-tactical uppercase tracking-wider text-[#CBD5E1]">
              <Sparkles className="h-3.5 w-3.5 text-[#FBBF24]" />
              <span>Visual Effects</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {EFFECT_FLAGS.map((fx) => {
                const enabled = ((graphics.fxOff ?? 0) & fx.bit) === 0;
                return (
                  <button
                    key={fx.bit}
                    type="button"
                    aria-pressed={enabled}
                    onClick={() => toggleFxBit(fx.bit)}
                    className={`flex items-center justify-between rounded border px-2 py-1.5 text-[11px] font-tactical uppercase tracking-wide transition-colors ${
                      enabled
                        ? 'border-[#10B981]/40 bg-[#10B981]/15 text-[#E2E8F0]'
                        : 'border-white/10 bg-[#07090F] text-[#64748B] line-through hover:text-[#CBD5E1]'
                    }`}
                  >
                    <span className="truncate">{fx.label}</span>
                    <span className={`font-mono text-[9px] ${enabled ? 'text-[#34D399]' : 'text-[#64748B]'}`}>
                      {enabled ? 'ON' : 'OFF'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Reset Footer */}
          <button
            type="button"
            onClick={resetDefaults}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-white/15 bg-[#07090F] px-3 py-2 text-[11px] font-tactical font-semibold uppercase tracking-wider text-[#CBD5E1] transition-colors hover:border-[#FBBF24]/50 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Defaults</span>
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Compact, translucent pinned corner HUD showing live FPS sparkline and game speed.
 */
export function PerformanceMiniHud({ telemetry, fpsHistory, graphics }) {
  const fps = Math.round(telemetry.fps || 0);
  const frameMs = telemetry.fps > 0.5 ? (1000 / telemetry.fps).toFixed(0) : '--';
  const speedPct = Math.round(
    telemetry.speedPct ?? (telemetry.started && telemetry.fps > 0 ? Math.min(100, (telemetry.fps / 30) * 100) : 0)
  );
  const scale4 = telemetry.scale4 || graphics.scale4 || 8;
  const scaleLabel = formatScale(scale4);
  const hasP2P = (telemetry.peers || []).some((p) => p.transport === 'p2p-webrtc');

  return (
    <div
      data-testid="perf-mini-hud"
      className="pointer-events-none fixed left-3 top-14 z-20 flex items-center gap-2.5 rounded-md border border-white/15 bg-[#07090F]/80 px-2.5 py-1.5 backdrop-blur-xs sm:left-5"
    >
      <div className="w-16">
        <SparklineSvg samples={fpsHistory} width={64} height={20} compact />
      </div>
      <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
        <span className={`font-semibold ${getFpsColor(fps)}`}>{fps} FPS</span>
        <span className="h-3 w-px bg-white/15" />
        <span className={getSpeedColor(speedPct)}>{speedPct}%</span>
        <span className="hidden sm:inline text-[#64748B]">{frameMs}ms</span>
        <span className="rounded bg-white/10 px-1 py-0.5 text-[10px] text-[#CBD5E1]">{scaleLabel}</span>
        {Boolean(graphics.smoothMotion) && (
          <span className="rounded bg-[#10B981]/20 px-1 py-0.5 text-[10px] text-[#34D399]">60Hz</span>
        )}
        {telemetry.netActive && (
          <span className="text-[#38BDF8]">
            {telemetry.pingMs >= 0 ? `${Math.round(telemetry.pingMs)}ms` : '--'} · {hasP2P ? 'P2P' : 'Relay'}
          </span>
        )}
      </div>
    </div>
  );
}
