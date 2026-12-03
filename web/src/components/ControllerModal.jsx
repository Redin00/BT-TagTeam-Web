import React, { useEffect, useMemo, useState } from 'react';
import { Gamepad2, Keyboard, RotateCcw, X } from 'lucide-react';
import { readNormalizedGamepad } from '@runtime/bt-runtime.js';
import {
  DS2_BUTTONS,
  KEYBOARD_PRESETS,
  assignGamepadButtonToBit,
  assignKeyToBit,
  createDefaultInputProfile,
  formatGamepadButton,
  formatKeyCode,
  getGamepadButtonsForBit,
  getKeysForBit,
} from '../lib/inputConfig.js';

const GROUPS = [
  { id: 'face', title: 'Combat Face Buttons' },
  { id: 'shoulders', title: 'Ki, Lock-On & Triggers' },
  { id: 'dpad', title: 'Directional Pad' },
  { id: 'system', title: 'System & Sticks' },
];

export default function ControllerModal({
  open,
  onClose,
  profile,
  onChangeProfile,
  onListeningChange,
}) {
  const [tab, setTab] = useState('keyboard'); // 'keyboard' | 'gamepad'
  const [listening, setListening] = useState(null); // { mode: 'key'|'pad', bit, slotIndex }
  const [hoveredBit, setHoveredBit] = useState(null);
  const [liveMask, setLiveMask] = useState(0);
  const [gamepadInfo, setGamepadInfo] = useState({ count: 0, name: 'No hardware controller detected', isXbox: false });
  const [axes, setAxes] = useState([0, 0, 0, 0]);

  // Pause gameplay keyboard capture while listening for new bind
  useEffect(() => {
    onListeningChange?.(Boolean(open && listening));
    return () => onListeningChange?.(false);
  }, [open, listening, onListeningChange]);

  // Capture keyboard press while listening
  useEffect(() => {
    if (!open || !listening || listening.mode !== 'key') return;
    const onKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setListening(null);
        return;
      }
      const nextKeyMap = assignKeyToBit(profile.keyMap, listening.bit, e.code, listening.slotIndex);
      onChangeProfile({ ...profile, keyMap: nextKeyMap });
      setListening(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, listening, profile, onChangeProfile]);

  // Live hardware gamepad polling inside modal (live indicator + rebind listener)
  useEffect(() => {
    if (!open) return;
    let rafId = 0;
    const tick = () => {
      const pads = navigator.getGamepads ? Array.from(navigator.getGamepads()).filter(Boolean) : [];
      const first = pads[0];
      if (first) {
        const norm = readNormalizedGamepad(first);
        const isXbox = /xbox|xinput|x-box|045e/i.test(first.id || '');
        setGamepadInfo({
          count: pads.length,
          name: first.id.replace(/\s*\(.*?\)\s*/g, '').slice(0, 42) || 'USB / Bluetooth Gamepad',
          isXbox,
        });
        setAxes(norm.axes);

        let mask = 0;
        for (const [idxStr, bit] of Object.entries(profile.gamepadMap || {})) {
          const idx = Number(idxStr);
          const btn = norm.buttons[idx];
          const threshold = idx === 6 || idx === 7 ? 0.25 : 0.35;
          if (btn && (btn.pressed || btn.value > threshold)) {
            mask |= bit;
          }
        }
        setLiveMask(mask);

        if (listening && listening.mode === 'pad') {
          const pressedIdx = norm.buttons.findIndex((b) => b.pressed || b.value > 0.65);
          if (pressedIdx >= 0) {
            const nextGamepadMap = assignGamepadButtonToBit(profile.gamepadMap, listening.bit, pressedIdx);
            onChangeProfile({ ...profile, gamepadMap: nextGamepadMap });
            setListening(null);
          }
        }
      } else {
        setGamepadInfo({ count: 0, name: 'No hardware controller detected', isXbox: false });
        setAxes([0, 0, 0, 0]);
        setLiveMask(0);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [open, profile, listening, onChangeProfile]);

  const activeBit = listening?.bit || hoveredBit;
  const activeMeta = useMemo(
    () => DS2_BUTTONS.find((b) => b.bit === activeBit) || null,
    [activeBit]
  );

  if (!open) return null;

  const isHighlighted = (bit) => activeBit === bit || (liveMask & bit) !== 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-6 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="DualShock 2 Input Configurator"
    >
      <div className="flex max-h-[92dvh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-[#262E3F] bg-[#131722] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#262E3F] bg-[#0B0D12] px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 text-[#F59E0B]">
              <Gamepad2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg sm:text-xl tracking-wide uppercase text-[#F1F4F9]">
                Controller & Input Matrix
              </h2>
              <p className="text-xs text-[#94A3B8]">
                DualShock 2 Slot 1 Mapping · Remap Keyboard or Gamepad
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setListening(null);
                onChangeProfile(createDefaultInputProfile());
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#262E3F] bg-[#1A202E] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:border-[#F59E0B]/50 hover:text-[#F1F4F9]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Defaults
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close controller configurator"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#262E3F] bg-[#1A202E] text-[#94A3B8] hover:border-[#F1F4F9]/40 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12">
          {/* Left column: DualShock 2 Interactive SVG + Analog Calibration */}
          <div className="flex flex-col gap-4 border-b border-[#262E3F] bg-[#0E121B] p-4 sm:p-5 lg:col-span-5 lg:border-b-0 lg:border-r">
            <div>
              {/* Mode Switcher */}
              <div className="mb-4 grid grid-cols-2 rounded-lg border border-[#262E3F] bg-[#0B0D12] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setListening(null);
                    setTab('keyboard');
                  }}
                  className={`flex items-center justify-center gap-2 rounded-md py-2 text-xs font-tactical tracking-wider uppercase transition-colors ${
                    tab === 'keyboard'
                      ? 'bg-[#F59E0B] text-[#0B0D12]'
                      : 'text-[#94A3B8] hover:text-[#F1F4F9]'
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  Keyboard
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setListening(null);
                    setTab('gamepad');
                  }}
                  className={`flex items-center justify-center gap-2 rounded-md py-2 text-xs font-tactical tracking-wider uppercase transition-colors ${
                    tab === 'gamepad'
                      ? 'bg-[#0EA5E9] text-[#0B0D12]'
                      : 'text-[#94A3B8] hover:text-[#F1F4F9]'
                  }`}
                >
                  <Gamepad2 className="h-3.5 w-3.5" />
                  Gamepad
                </button>
              </div>

              {/* DualShock 2 Clean Blueprint SVG */}
              <div className="relative rounded-xl border border-[#262E3F] bg-[#0B0D12] p-3">
                <svg
                  viewBox="0 0 360 220"
                  className="mx-auto h-auto w-full max-w-[340px]"
                  role="img"
                  aria-label="DualShock 2 Schematic"
                >
                  {/* Shoulder Bumpers / Triggers */}
                  <rect
                    x="44" y="16" width="54" height="14" rx="4"
                    className="cursor-pointer transition-colors"
                    fill={isHighlighted(0x0100) ? '#0EA5E9' : '#1A202E'}
                    stroke="#334155"
                    onMouseEnter={() => setHoveredBit(0x0100)}
                    onClick={() => setListening({ mode: tab === 'pad' ? 'pad' : tab === 'gamepad' ? 'pad' : 'key', bit: 0x0100, slotIndex: 0 })}
                  />
                  <text x="71" y="26" textAnchor="middle" fill="#F1F4F9" fontSize="9" fontWeight="700">L2</text>

                  <rect
                    x="44" y="34" width="54" height="15" rx="4"
                    className="cursor-pointer"
                    fill={isHighlighted(0x0400) ? '#F59E0B' : '#1A202E'}
                    stroke="#334155"
                    onMouseEnter={() => setHoveredBit(0x0400)}
                    onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0400, slotIndex: 0 })}
                  />
                  <text x="71" y="45" textAnchor="middle" fill="#F1F4F9" fontSize="9" fontWeight="700">L1</text>

                  <rect
                    x="262" y="16" width="54" height="14" rx="4"
                    className="cursor-pointer"
                    fill={isHighlighted(0x0200) ? '#0EA5E9' : '#1A202E'}
                    stroke="#334155"
                    onMouseEnter={() => setHoveredBit(0x0200)}
                    onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0200, slotIndex: 0 })}
                  />
                  <text x="289" y="26" textAnchor="middle" fill="#F1F4F9" fontSize="9" fontWeight="700">R2</text>

                  <rect
                    x="262" y="34" width="54" height="15" rx="4"
                    className="cursor-pointer"
                    fill={isHighlighted(0x0800) ? '#F59E0B' : '#1A202E'}
                    stroke="#334155"
                    onMouseEnter={() => setHoveredBit(0x0800)}
                    onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0800, slotIndex: 0 })}
                  />
                  <text x="289" y="45" textAnchor="middle" fill="#F1F4F9" fontSize="9" fontWeight="700">R1</text>

                  {/* Controller Chassis Silhouette */}
                  <path
                    d="M 42 56 L 318 56 C 336 56 346 72 346 92 L 350 166 C 350 188 332 204 314 204 C 296 204 282 184 268 158 L 244 148 L 116 148 L 92 158 C 78 184 64 204 46 204 C 28 204 10 188 10 166 L 14 92 C 14 72 24 56 42 56 Z"
                    fill="#131722"
                    stroke="#262E3F"
                    strokeWidth="2"
                  />

                  {/* D-Pad Cross */}
                  <g onMouseLeave={() => setHoveredBit(null)}>
                    <rect x="64" y="72" width="18" height="18" rx="3" className="cursor-pointer" fill={isHighlighted(0x0010) ? '#F59E0B' : '#1E2638'} onMouseEnter={() => setHoveredBit(0x0010)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0010, slotIndex: 0 })} />
                    <rect x="64" y="108" width="18" height="18" rx="3" className="cursor-pointer" fill={isHighlighted(0x0040) ? '#F59E0B' : '#1E2638'} onMouseEnter={() => setHoveredBit(0x0040)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0040, slotIndex: 0 })} />
                    <rect x="46" y="90" width="18" height="18" rx="3" className="cursor-pointer" fill={isHighlighted(0x0080) ? '#F59E0B' : '#1E2638'} onMouseEnter={() => setHoveredBit(0x0080)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0080, slotIndex: 0 })} />
                    <rect x="82" y="90" width="18" height="18" rx="3" className="cursor-pointer" fill={isHighlighted(0x0020) ? '#F59E0B' : '#1E2638'} onMouseEnter={() => setHoveredBit(0x0020)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0020, slotIndex: 0 })} />
                    <rect x="64" y="90" width="18" height="18" fill="#1A202E" />
                  </g>

                  {/* Select & Start */}
                  <rect x="140" y="96" width="24" height="10" rx="3" className="cursor-pointer" fill={isHighlighted(0x0001) ? '#0EA5E9' : '#262E3F'} onMouseEnter={() => setHoveredBit(0x0001)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0001, slotIndex: 0 })} />
                  <text x="152" y="117" textAnchor="middle" fill="#64748B" fontSize="8">SELECT</text>
                  <polygon points="196,95 218,101 196,107" className="cursor-pointer" fill={isHighlighted(0x0008) ? '#F59E0B' : '#262E3F'} onMouseEnter={() => setHoveredBit(0x0008)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0008, slotIndex: 0 })} />
                  <text x="206" y="117" textAnchor="middle" fill="#64748B" fontSize="8">START</text>

                  {/* Face Diamond */}
                  <g onMouseLeave={() => setHoveredBit(null)}>
                    <circle cx="288" cy="76" r="11" className="cursor-pointer" fill={isHighlighted(0x1000) ? '#10B981' : '#1E2638'} stroke="#10B981" strokeWidth="1.5" onMouseEnter={() => setHoveredBit(0x1000)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x1000, slotIndex: 0 })} />
                    <text x="288" y="80" textAnchor="middle" fill="#F1F4F9" fontSize="11">△</text>

                    <circle cx="312" cy="99" r="11" className="cursor-pointer" fill={isHighlighted(0x2000) ? '#EF4444' : '#1E2638'} stroke="#EF4444" strokeWidth="1.5" onMouseEnter={() => setHoveredBit(0x2000)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x2000, slotIndex: 0 })} />
                    <text x="312" y="103" textAnchor="middle" fill="#F1F4F9" fontSize="11">○</text>

                    <circle cx="288" cy="122" r="11" className="cursor-pointer" fill={isHighlighted(0x4000) ? '#38BDF8' : '#1E2638'} stroke="#38BDF8" strokeWidth="1.5" onMouseEnter={() => setHoveredBit(0x4000)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x4000, slotIndex: 0 })} />
                    <text x="288" y="126" textAnchor="middle" fill="#F1F4F9" fontSize="10">✕</text>

                    <circle cx="264" cy="99" r="11" className="cursor-pointer" fill={isHighlighted(0x8000) ? '#EC4899' : '#1E2638'} stroke="#EC4899" strokeWidth="1.5" onMouseEnter={() => setHoveredBit(0x8000)} onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x8000, slotIndex: 0 })} />
                    <text x="264" y="103" textAnchor="middle" fill="#F1F4F9" fontSize="10">□</text>
                  </g>

                  {/* Analog Sticks (L3 / R3 + live deflection dot) */}
                  <circle cx="128" cy="144" r="20" fill="#0B0D12" stroke="#262E3F" strokeWidth="2" />
                  <circle
                    cx={128 + axes[0] * 10}
                    cy={144 + axes[1] * 10}
                    r="11"
                    className="cursor-pointer"
                    fill={isHighlighted(0x0002) ? '#F59E0B' : '#1E2638'}
                    stroke="#475569"
                    onMouseEnter={() => setHoveredBit(0x0002)}
                    onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0002, slotIndex: 0 })}
                  />

                  <circle cx="232" cy="144" r="20" fill="#0B0D12" stroke="#262E3F" strokeWidth="2" />
                  <circle
                    cx={232 + axes[2] * 10}
                    cy={144 + axes[3] * 10}
                    r="11"
                    className="cursor-pointer"
                    fill={isHighlighted(0x0004) ? '#F59E0B' : '#1E2638'}
                    stroke="#475569"
                    onMouseEnter={() => setHoveredBit(0x0004)}
                    onClick={() => setListening({ mode: tab === 'gamepad' ? 'pad' : 'key', bit: 0x0004, slotIndex: 0 })}
                  />
                </svg>

                <div className="mt-2 flex items-center justify-between border-t border-[#1E2638] pt-2 text-xs">
                  <span className="text-[#94A3B8]">
                    {activeMeta ? `${activeMeta.label} — ${activeMeta.action}` : 'Hover or click any control to rebind'}
                  </span>
                  {listening && (
                    <span className="font-tactical text-[#F59E0B] uppercase">
                      {listening.mode === 'key' ? 'Press any key (Esc cancel)' : 'Press gamepad button'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Hardware Status + Deadzone + Presets */}
            <div className="mt-4 space-y-3">
              {tab === 'keyboard' ? (
                <div className="rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3">
                  <div className="mb-2 text-[11px] font-tactical uppercase tracking-wider text-[#94A3B8]">
                    Quick Keyboard Presets
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {Object.entries(KEYBOARD_PRESETS).map(([id, preset]) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setListening(null);
                          onChangeProfile({ ...profile, keyMap: { ...preset.keyMap } });
                        }}
                        className="rounded-md border border-[#262E3F] bg-[#131722] px-2.5 py-2 text-left text-xs text-[#F1F4F9] hover:border-[#F59E0B]/60"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#F1F4F9] truncate">{gamepadInfo.name}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {gamepadInfo.isXbox && (
                        <span className="rounded bg-[#10B981]/15 px-2 py-0.5 text-[10px] font-tactical uppercase text-[#34D399]">
                          Xbox Ready
                        </span>
                      )}
                      <span className={`rounded px-2 py-0.5 text-[10px] font-tactical uppercase ${
                        gamepadInfo.count > 0 ? 'bg-[#10B981]/20 text-[#34D399]' : 'bg-[#262E3F] text-[#94A3B8]'
                      }`}>
                        {gamepadInfo.count > 0 ? `${gamepadInfo.count} Active` : 'Standby'}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between text-xs text-[#94A3B8]">
                      <span>Analog Stick Deadzone</span>
                      <span className="font-mono text-[#F1F4F9]">{Math.round((profile.deadzone ?? 0.1) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.04"
                      max="0.35"
                      step="0.01"
                      value={profile.deadzone ?? 0.1}
                      onChange={(e) => onChangeProfile({ ...profile, deadzone: Number(e.target.value) })}
                      className="bt-slider w-full"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right column: Mapping Rows */}
          <div className="p-4 sm:p-5 lg:col-span-7 space-y-5">
            {GROUPS.map((group) => {
              const items = DS2_BUTTONS.filter((b) => b.group === group.id);
              return (
                <section key={group.id}>
                  <h3 className="mb-2 text-[11px] font-tactical uppercase tracking-widest text-[#94A3B8]">
                    {group.title}
                  </h3>
                  <div className="divide-y divide-[#1E2638] overflow-hidden rounded-lg border border-[#262E3F] bg-[#0B0D12]">
                    {items.map((btn) => {
                      const active = isHighlighted(btn.bit);
                      const keys = getKeysForBit(profile.keyMap, btn.bit);
                      const padBtns = getGamepadButtonsForBit(profile.gamepadMap, btn.bit);
                      const isListeningSlot0 = listening?.bit === btn.bit && listening?.slotIndex === 0;
                      const isListeningSlot1 = listening?.bit === btn.bit && listening?.slotIndex === 1;

                      return (
                        <div
                          key={btn.id}
                          onMouseEnter={() => setHoveredBit(btn.bit)}
                          onMouseLeave={() => setHoveredBit(null)}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 transition-colors ${
                            active ? 'bg-[#1A202E]' : 'hover:bg-[#131722]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded border text-xs font-bold"
                              style={{
                                borderColor: `${btn.accent}66`,
                                color: btn.accent,
                                backgroundColor: active ? `${btn.accent}22` : '#131722',
                              }}
                            >
                              {btn.symbol}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#F1F4F9]">{btn.label}</div>
                              <div className="text-[11px] text-[#94A3B8] truncate">{btn.action}</div>
                            </div>
                          </div>

                          {tab === 'keyboard' ? (
                            <div className="flex items-center gap-1.5">
                              {[0, 1].map((slotIdx) => {
                                const code = keys[slotIdx];
                                const wait = slotIdx === 0 ? isListeningSlot0 : isListeningSlot1;
                                return (
                                  <button
                                    key={slotIdx}
                                    type="button"
                                    onClick={() => setListening({ mode: 'key', bit: btn.bit, slotIndex: slotIdx })}
                                    className={`min-w-[76px] rounded border px-2.5 py-1 text-xs font-mono transition-colors ${
                                      wait
                                        ? 'border-[#F59E0B] bg-[#F59E0B]/20 text-[#FCD34D] animate-pulse'
                                        : code
                                        ? 'border-[#262E3F] bg-[#131722] text-[#F1F4F9] hover:border-[#F59E0B]/60'
                                        : 'border-dashed border-[#262E3F] bg-transparent text-[#64748B] hover:border-[#94A3B8]'
                                    }`}
                                  >
                                    {wait ? 'Press Key...' : formatKeyCode(code)}
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setListening({ mode: 'pad', bit: btn.bit, slotIndex: 0 })}
                              className={`min-w-[118px] rounded border px-3 py-1 text-xs font-mono transition-colors ${
                                isListeningSlot0
                                  ? 'border-[#0EA5E9] bg-[#0EA5E9]/20 text-[#38BDF8] animate-pulse'
                                  : 'border-[#262E3F] bg-[#131722] text-[#F1F4F9] hover:border-[#0EA5E9]/60'
                              }`}
                            >
                              {isListeningSlot0
                                ? 'Press Pad...'
                                : padBtns.length > 0
                                ? formatGamepadButton(padBtns[0])
                                : 'Unbound'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
