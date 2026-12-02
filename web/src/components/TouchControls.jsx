import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PS2_PAD } from '@runtime/bt3-runtime.js';

const FACE_BTNS = [
  { bit: PS2_PAD.TRIANGLE, symbol: '△', label: 'Blast', pos: 'top-0 left-1/2 -translate-x-1/2', ring: 'border-[#10B981]/60 text-[#34D399]' },
  { bit: PS2_PAD.SQUARE, symbol: '□', label: 'Melee', pos: 'top-1/2 left-0 -translate-y-1/2', ring: 'border-[#EC4899]/60 text-[#F472B6]' },
  { bit: PS2_PAD.CIRCLE, symbol: '○', label: 'Guard', pos: 'top-1/2 right-0 -translate-y-1/2', ring: 'border-[#EF4444]/60 text-[#F87171]' },
  { bit: PS2_PAD.CROSS, symbol: '✕', label: 'Dash', pos: 'bottom-0 left-1/2 -translate-x-1/2', ring: 'border-[#38BDF8]/60 text-[#38BDF8]' },
];

export default function TouchControls({ visible, onInputChange }) {
  const activeButtonsRef = useRef(new Map()); // pointerId -> Set<bit>
  const stickRef = useRef({ pointerId: null, dx: 0, dy: 0 });
  const stickBaseRef = useRef(null);
  const [pressedBits, setPressedBits] = useState(0);
  const [knobOffset, setKnobOffset] = useState({ x: 0, y: 0 });

  const emitCombined = useCallback(() => {
    let mask = 0;
    for (const bitSet of activeButtonsRef.current.values()) {
      for (const b of bitSet) mask |= b;
    }

    const { dx, dy } = stickRef.current;
    // Also map strong stick deflection to D-Pad so menus work naturally with the thumbpad
    if (dy < -0.45) mask |= PS2_PAD.UP;
    if (dy > 0.45) mask |= PS2_PAD.DOWN;
    if (dx < -0.45) mask |= PS2_PAD.LEFT;
    if (dx > 0.45) mask |= PS2_PAD.RIGHT;

    const lx = Math.max(0, Math.min(255, Math.round((dx + 1) * 127.5)));
    const ly = Math.max(0, Math.min(255, Math.round((dy + 1) * 127.5)));
    setPressedBits(mask);
    onInputChange?.({ mask, lx, ly, rx: 128, ry: 128 });
  }, [onInputChange]);

  useEffect(() => {
    if (!visible) {
      activeButtonsRef.current.clear();
      stickRef.current = { pointerId: null, dx: 0, dy: 0 };
      setPressedBits(0);
      setKnobOffset({ x: 0, y: 0 });
      onInputChange?.({ mask: 0, lx: 128, ly: 128, rx: 128, ry: 128 });
    }
  }, [visible, onInputChange]);

  if (!visible) return null;

  const handleBtnDown = (bit, e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    let set = activeButtonsRef.current.get(e.pointerId);
    if (!set) {
      set = new Set();
      activeButtonsRef.current.set(e.pointerId, set);
    }
    set.add(bit);
    emitCombined();
  };

  const handleBtnUp = (bit, e) => {
    e.preventDefault();
    const set = activeButtonsRef.current.get(e.pointerId);
    if (set) {
      set.delete(bit);
      if (set.size === 0) activeButtonsRef.current.delete(e.pointerId);
    }
    emitCombined();
  };

  const updateStickFromEvent = (e) => {
    const el = stickBaseRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.38;
    let vx = (e.clientX - cx) / maxR;
    let vy = (e.clientY - cy) / maxR;
    const mag = Math.hypot(vx, vy);
    if (mag > 1) {
      vx /= mag;
      vy /= mag;
    }
    stickRef.current.dx = Math.abs(vx) < 0.08 ? 0 : vx;
    stickRef.current.dy = Math.abs(vy) < 0.08 ? 0 : vy;
    setKnobOffset({ x: vx * maxR, y: vy * maxR });
    emitCombined();
  };

  const handleStickDown = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    stickRef.current.pointerId = e.pointerId;
    updateStickFromEvent(e);
  };

  const handleStickMove = (e) => {
    if (stickRef.current.pointerId !== e.pointerId) return;
    e.preventDefault();
    updateStickFromEvent(e);
  };

  const handleStickUp = (e) => {
    if (stickRef.current.pointerId !== e.pointerId) return;
    e.preventDefault();
    stickRef.current = { pointerId: null, dx: 0, dy: 0 };
    setKnobOffset({ x: 0, y: 0 });
    emitCombined();
  };

  const shoulderClass = (bit) =>
    `px-3.5 py-1.5 rounded-md border text-[11px] font-tactical tracking-wider uppercase touch-none select-none transition-transform active:scale-95 ${
      (pressedBits & bit) !== 0
        ? 'bg-[#F59E0B] text-[#0B0D12] border-[#FCD34D]'
        : 'bg-[#131722]/85 text-[#F1F4F9] border-[#262E3F]'
    }`;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex items-end justify-between px-3 pb-3 sm:px-6 sm:pb-5"
      style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      aria-label="Virtual Touch Controller"
    >
      {/* Left Cluster: L1/L2 + Thumbpad */}
      <div className="pointer-events-auto flex flex-col items-start gap-2.5 select-none touch-none">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={shoulderClass(PS2_PAD.L2)}
            onPointerDown={(e) => handleBtnDown(PS2_PAD.L2, e)}
            onPointerUp={(e) => handleBtnUp(PS2_PAD.L2, e)}
            onPointerCancel={(e) => handleBtnUp(PS2_PAD.L2, e)}
          >
            L2 Ki
          </button>
          <button
            type="button"
            className={shoulderClass(PS2_PAD.L1)}
            onPointerDown={(e) => handleBtnDown(PS2_PAD.L1, e)}
            onPointerUp={(e) => handleBtnUp(PS2_PAD.L1, e)}
            onPointerCancel={(e) => handleBtnUp(PS2_PAD.L1, e)}
          >
            L1 Lock
          </button>
        </div>

        <div
          ref={stickBaseRef}
          onPointerDown={handleStickDown}
          onPointerMove={handleStickMove}
          onPointerUp={handleStickUp}
          onPointerCancel={handleStickUp}
          className="relative flex h-28 w-28 sm:h-32 sm:w-32 items-center justify-center rounded-full border-2 border-[#262E3F] bg-[#0B0D12]/75 backdrop-blur-xs touch-none select-none"
        >
          {/* Crosshair ticks */}
          <div className="pointer-events-none absolute inset-3 rounded-full border border-dashed border-[#262E3F]/80" />
          <div
            className="pointer-events-none h-11 w-11 sm:h-12 sm:w-12 rounded-full border-2 border-[#F59E0B] bg-[#1A202E]/90 shadow-md transition-transform duration-75"
            style={{ transform: `translate(${knobOffset.x}px, ${knobOffset.y}px)` }}
          />
        </div>
      </div>

      {/* Center Micro Utility Pills: Select / Start */}
      <div className="pointer-events-auto mb-1 flex items-center gap-2 select-none touch-none">
        <button
          type="button"
          className={`rounded-full border px-2.5 py-1 text-[10px] font-tactical tracking-widest uppercase touch-none ${
            (pressedBits & PS2_PAD.SELECT) !== 0
              ? 'bg-[#0EA5E9] text-[#0B0D12] border-[#38BDF8]'
              : 'bg-[#131722]/85 text-[#94A3B8] border-[#262E3F]'
          }`}
          onPointerDown={(e) => handleBtnDown(PS2_PAD.SELECT, e)}
          onPointerUp={(e) => handleBtnUp(PS2_PAD.SELECT, e)}
          onPointerCancel={(e) => handleBtnUp(PS2_PAD.SELECT, e)}
        >
          Select
        </button>
        <button
          type="button"
          className={`rounded-full border px-2.5 py-1 text-[10px] font-tactical tracking-widest uppercase touch-none ${
            (pressedBits & PS2_PAD.START) !== 0
              ? 'bg-[#F59E0B] text-[#0B0D12] border-[#FCD34D]'
              : 'bg-[#131722]/85 text-[#F1F4F9] border-[#262E3F]'
          }`}
          onPointerDown={(e) => handleBtnDown(PS2_PAD.START, e)}
          onPointerUp={(e) => handleBtnUp(PS2_PAD.START, e)}
          onPointerCancel={(e) => handleBtnUp(PS2_PAD.START, e)}
        >
          Start
        </button>
      </div>

      {/* Right Cluster: R1/R2 + Face Diamond */}
      <div className="pointer-events-auto flex flex-col items-end gap-2.5 select-none touch-none">
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={shoulderClass(PS2_PAD.R1)}
            onPointerDown={(e) => handleBtnDown(PS2_PAD.R1, e)}
            onPointerUp={(e) => handleBtnUp(PS2_PAD.R1, e)}
            onPointerCancel={(e) => handleBtnUp(PS2_PAD.R1, e)}
          >
            R1 Step
          </button>
          <button
            type="button"
            className={shoulderClass(PS2_PAD.R2)}
            onPointerDown={(e) => handleBtnDown(PS2_PAD.R2, e)}
            onPointerUp={(e) => handleBtnUp(PS2_PAD.R2, e)}
            onPointerCancel={(e) => handleBtnUp(PS2_PAD.R2, e)}
          >
            R2 Mod
          </button>
        </div>

        <div className="relative h-32 w-32 sm:h-36 sm:w-36">
          {FACE_BTNS.map((btn) => {
            const active = (pressedBits & btn.bit) !== 0;
            return (
              <button
                key={btn.bit}
                type="button"
                aria-label={btn.label}
                onPointerDown={(e) => handleBtnDown(btn.bit, e)}
                onPointerUp={(e) => handleBtnUp(btn.bit, e)}
                onPointerCancel={(e) => handleBtnUp(btn.bit, e)}
                className={`absolute ${btn.pos} flex h-11 w-11 sm:h-12 sm:w-12 flex-col items-center justify-center rounded-full border-2 font-bold touch-none select-none transition-transform active:scale-95 ${
                  active
                    ? 'bg-[#F59E0B] text-[#0B0D12] border-[#FCD34D] scale-95'
                    : `bg-[#131722]/85 ${btn.ring}`
                }`}
              >
                <span className="text-sm leading-none">{btn.symbol}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
