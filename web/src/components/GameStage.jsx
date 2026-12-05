import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Gamepad2,
  LogOut,
  Maximize2,
  Minimize2,
  Smartphone,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BTRuntime } from '@runtime/bt-runtime.js';
import TouchControls from './TouchControls.jsx';
import { PerformanceMiniHud, PerformancePopover } from './PerformanceOverlay.jsx';
import { resolveTouchEnabled } from '../lib/config.js';

function getFullscreenElement() {
  return (
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement ||
    null
  );
}

async function enterMonitorFullscreen(el) {
  if (!el) return;
  if (el.requestFullscreen) {
    try {
      await el.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      await el.requestFullscreen();
    }
    return;
  }
  const vendor =
    el.webkitRequestFullscreen ||
    el.mozRequestFullScreen ||
    el.msRequestFullscreen;
  if (vendor) {
    await vendor.call(el);
  }
}

async function exitMonitorFullscreen() {
  if (document.exitFullscreen) {
    await document.exitFullscreen();
    return;
  }
  const vendor =
    document.webkitExitFullscreen ||
    document.mozCancelFullScreen ||
    document.msExitFullscreen;
  if (vendor) {
    await vendor.call(document);
  }
}

export default function GameStage({
  launchRequest,
  config,
  playerName,
  inputProfile,
  audio,
  onChangeAudio,
  graphics,
  onChangeGraphics,
  touchMode,
  onCycleTouchMode,
  modalOpen,
  onOpenControls,
  onExitLobby,
}) {
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const runtimeRef = useRef(null);

  const [telemetry, setTelemetry] = useState({
    started: false,
    frames: 0,
    fps: 0,
    speedPct: 0,
    scale4: graphics?.scale4 || 8,
    draws: 0,
    textures: 0,
    tagLite: graphics?.tagLite ? 1 : 0,
    tagFlat: graphics?.tagFlat ? 1 : 0,
    frameSkip: graphics?.frameSkip !== false ? 1 : 0,
    fxOff: graphics?.fxOff ?? 0,
    smoothMotion: graphics?.smoothMotion ? 1 : 0,
    pingMs: -1,
    netActive: false,
    inMatch: false,
    roomCode: launchRequest.roomCode || '',
    status: 'Preparing match...',
    peers: [],
  });
  const [fpsHistory, setFpsHistory] = useState([]);
  const [pingHistory, setPingHistory] = useState([]);
  const [bootState, setBootState] = useState({
    phase: launchRequest.mode === 'solo' ? 'Preparing Arena...' : 'Connecting to Room...',
    progress: 0.1,
    error: '',
  });
  const [audioPopover, setAudioPopover] = useState(false);
  const [perfPopover, setPerfPopover] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(getFullscreenElement()));
  const [touchVisible, setTouchVisible] = useState(() => resolveTouchEnabled(touchMode));

  // Keep resolved touch visibility responsive to viewport resize & preference
  useEffect(() => {
    const sync = () => setTouchVisible(resolveTouchEnabled(touchMode));
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [touchMode]);

  // Apply live input profile changes to active runtime
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    rt.setKeyMap(inputProfile.keyMap);
    rt.setGamepadMap(inputProfile.gamepadMap);
    rt.setDeadzone(inputProfile.deadzone);
  }, [inputProfile]);

  // Pause gameplay keyboard capture when modal is open
  useEffect(() => {
    runtimeRef.current?.setKeyboardCapture(!modalOpen);
  }, [modalOpen]);

  // Apply live audio settings
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt) return;
    const master = audio.muted ? 0 : audio.master;
    rt.setVolume(master, audio.bgm, audio.sfx);
  }, [audio]);

  // Apply live graphics & performance preferences
  useEffect(() => {
    const rt = runtimeRef.current;
    if (!rt || !graphics) return;
    rt.setGraphics({
      scale4: graphics.scale4,
      tagLite: Boolean(graphics.tagLite),
      tagFlat: Boolean(graphics.tagFlat),
      frameSkip: graphics.frameSkip !== false,
      fxOff: graphics.fxOff ?? 0,
      smoothMotion: graphics.smoothMotion ? 1 : 0,
      smooth2d: graphics.smooth2d !== false,
      glow: graphics.glow ?? 25,
      glare: graphics.glare ?? 15,
      sharpBlur: graphics.sharpBlur !== false,
      hudLayout: graphics.hudLayout ?? 0,
      wide: graphics.wide !== false,
    });
  }, [graphics]);

  // Track browser + OS fullscreen state cleanly across standard & webkit events
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(getFullscreenElement()));
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
    };
  }, []);

  // Boot BTRuntime cleanly once <canvas> mounts
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let cancelled = false;
    const rt = new BTRuntime({
      canvas,
      wasmJsUrl: '/build/web/bt3.js',
      datUrl: '/build/web/bt3.wasm.dat',
      memUrl: '/build/web/bt3.wasm.mem',
      cdnBaseUrl: config.cdnBaseUrl,
      netServiceUrl: config.netServiceUrl,
      playerName: playerName || 'Warrior',
      touchOverlay: false,
    });

    rt.setKeyMap(inputProfile.keyMap);
    rt.setGamepadMap(inputProfile.gamepadMap);
    rt.setDeadzone(inputProfile.deadzone);
    runtimeRef.current = rt;

    const onTelemetry = (e) => {
      if (cancelled) return;
      const d = e.detail || {};
      const nextFps = Number(d.fps || 0);
      setTelemetry((prev) => ({
        ...prev,
        ...d,
        started: Boolean(d.started || (d.frames ?? 0) > 0 || (d.vblanks ?? 0) > 0),
        netActive: Boolean(d.netActive),
        inMatch: Boolean(d.inMatch),
      }));
      if (Number.isFinite(nextFps)) {
        setFpsHistory((prev) => [...prev.slice(-39), nextFps]);
      }
      if (typeof d.pingMs === 'number' && d.pingMs >= 0) {
        setPingHistory((prev) => [...prev.slice(-19), d.pingMs]);
      }
    };
    const onProgress = (e) => {
      if (cancelled) return;
      const d = e.detail || {};
      const p = typeof d.progress === 'number' ? d.progress : 0;
      setBootState((prev) => ({
        ...prev,
        phase: d.phase === 'done' ? 'Entering Arena...' : 'Loading Game Assets...',
        progress: Math.max(0.15, p),
      }));
    };
    const onError = (e) => {
      if (cancelled) return;
      setBootState((prev) => ({
        ...prev,
        error: e.detail?.message || 'Unable to start the game session',
      }));
    };

    rt.addEventListener('bt:telemetry', onTelemetry);
    rt.addEventListener('bt:asset-progress', onProgress);
    rt.addEventListener('bt:error', onError);

    (async () => {
      try {
        setBootState({
          phase: 'Initializing Game Engine...',
          progress: 0.12,
          error: '',
        });

        await rt.init({ cdnBaseUrl: config.cdnBaseUrl });
        if (cancelled) return;

        const master = audio.muted ? 0 : audio.master;
        rt.setVolume(master, audio.bgm, audio.sfx);
        if (graphics) {
          rt.setGraphics({
            scale4: graphics.scale4,
            tagLite: Boolean(graphics.tagLite),
            tagFlat: Boolean(graphics.tagFlat),
            frameSkip: graphics.frameSkip !== false,
            fxOff: graphics.fxOff ?? 0,
            smoothMotion: graphics.smoothMotion ? 1 : 0,
            smooth2d: graphics.smooth2d !== false,
            glow: graphics.glow ?? 25,
            glare: graphics.glare ?? 15,
            sharpBlur: graphics.sharpBlur !== false,
            hudLayout: graphics.hudLayout ?? 0,
            wide: graphics.wide !== false,
          });
        }

        setBootState({
          phase: launchRequest.mode === 'solo' ? 'Loading Fighters & Arena...' : 'Joining Match Room...',
          progress: 0.35,
          error: '',
        });

        if (launchRequest.mode === 'solo') {
          await rt.startSolo();
        } else if (launchRequest.netMode === 'classic') {
          if (launchRequest.mode === 'host') {
            await rt.hostClassicRoom(playerName || 'Host', {
              battleType: launchRequest.battleType ?? 1,
              dp: launchRequest.dp ?? 0,
              timeLimit: launchRequest.timeLimit ?? 3,
            });
          } else if (launchRequest.mode === 'join') {
            await rt.joinClassicRoom(launchRequest.roomCode, playerName || 'Guest', Boolean(launchRequest.watch));
          }
        } else if (launchRequest.mode === 'host') {
          await rt.hostRoom(playerName || 'Host');
        } else if (launchRequest.mode === 'join') {
          await rt.joinRoom(launchRequest.roomCode, playerName || 'Guest', Boolean(launchRequest.watch));
        }
      } catch (err) {
        if (cancelled) return;
        setBootState((prev) => ({
          ...prev,
          error: err instanceof Error ? err.message : String(err),
        }));
      }
    })();

    return () => {
      cancelled = true;
      rt.removeEventListener('bt:telemetry', onTelemetry);
      rt.removeEventListener('bt:asset-progress', onProgress);
      rt.removeEventListener('bt:error', onError);
      rt.dispose();
      runtimeRef.current = null;
    };
    // Intentionally boot once per launchRequest session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [launchRequest]);

  const handleTouchInput = useCallback((state) => {
    runtimeRef.current?.setVirtualInput(state);
  }, []);

  const handleCopyRoom = async () => {
    if (!telemetry.roomCode) return;
    try {
      await navigator.clipboard.writeText(telemetry.roomCode);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard restrictions
    }
  };

  const toggleFullscreen = async () => {
    try {
      if (!getFullscreenElement()) {
        // Put the root document element fullscreen so the entire screen & modals scale edge-to-edge
        await enterMonitorFullscreen(document.documentElement);
      } else {
        await exitMonitorFullscreen();
      }
    } catch {
      // Fallback to container fullscreen if documentElement was restricted
      try {
        if (!getFullscreenElement() && stageRef.current) {
          await enterMonitorFullscreen(stageRef.current);
        }
      } catch {
        // Ignore browser block
      }
    }
  };

  const handleExit = async () => {
    try {
      if (getFullscreenElement()) {
        await exitMonitorFullscreen();
      }
    } catch {
      // Ignore
    }
    try {
      runtimeRef.current?.leaveRoom?.();
    } catch {
      // Ignore
    }
    onExitLobby();
  };

  const peers = telemetry.peers || [];
  const activePeers = peers.filter((p) => p.connected !== false).length;
  const hasP2P = peers.some((p) => p.transport === 'p2p-webrtc');

  return (
    <div
      ref={stageRef}
      className="relative flex h-[100dvh] w-screen items-center justify-center overflow-hidden bg-black select-none"
    >
      {/* Top Floating HUD Bar */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 z-30 flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-5"
        style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}
      >
        {/* Left: Minimal Performance / Room Pill */}
        <div className="pointer-events-auto flex items-center gap-2 rounded-md border border-white/15 bg-[#07090F]/80 px-2.5 py-1.5 text-xs backdrop-blur-xs">
          <span
            className={`h-2 w-2 rounded-full ${
              bootState.error
                ? 'bg-[#EF4444]'
                : telemetry.started
                ? 'bg-[#10B981]'
                : 'bg-[#F59E0B] animate-pulse'
            }`}
          />
          <span className="font-mono tabular-nums text-[#F8FAFC]">
            {telemetry.started ? `${Math.round(telemetry.fps || 0)} FPS` : 'LOADING'}
          </span>

          {(Boolean(telemetry.netActive) || Boolean(telemetry.roomCode)) && (
            <>
              <span className="h-3 w-px bg-white/15" />
              <span className="font-mono tabular-nums text-[#38BDF8]">
                {telemetry.pingMs >= 0 ? `${Math.round(telemetry.pingMs)} ms` : '-- ms'}
              </span>
              {telemetry.roomCode && (
                <button
                  type="button"
                  onClick={handleCopyRoom}
                  title="Copy Room Code"
                  className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/40 bg-[#38BDF8]/15 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#7DD3FC] hover:bg-[#38BDF8]/25"
                >
                  <span>{telemetry.roomCode}</span>
                  {copiedCode ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                </button>
              )}
              {hasP2P && (
                <span className="rounded bg-[#10B981]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#34D399]">
                  P2P
                </span>
              )}
              <span className="hidden sm:inline text-[11px] text-[#94A3B8]">
                {activePeers} Peers
              </span>
            </>
          )}
        </div>

        {/* Right: Quick Action Controls */}
        <div className="pointer-events-auto relative flex items-center gap-1.5 rounded-md border border-white/15 bg-[#07090F]/80 p-1 backdrop-blur-xs">
          <button
            type="button"
            onClick={() => {
              setPerfPopover(false);
              setAudioPopover((v) => !v);
            }}
            aria-label="Audio Mixer"
            title="Audio Mixer"
            className={`inline-flex h-8 w-8 items-center justify-center rounded transition-colors ${
              audioPopover ? 'bg-[#F97316] text-white' : 'text-[#CBD5E1] hover:bg-white/10 hover:text-white'
            }`}
          >
            {audio.muted || audio.master === 0 ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onCycleTouchMode}
            title={`On-Screen Touchpad: ${touchMode.toUpperCase()}`}
            aria-label="Toggle Virtual Touchpad"
            className={`inline-flex h-8 items-center gap-1 rounded px-2 text-[11px] font-tactical uppercase transition-colors ${
              touchVisible ? 'bg-[#38BDF8]/20 text-[#7DD3FC]' : 'text-[#CBD5E1] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{touchMode}</span>
          </button>

          <button
            type="button"
            onClick={onOpenControls}
            aria-label="Controller Settings"
            title="Controller Configurator"
            className="inline-flex h-8 w-8 items-center justify-center rounded text-[#CBD5E1] hover:bg-white/10 hover:text-[#FBBF24]"
          >
            <Gamepad2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              setAudioPopover(false);
              setPerfPopover((v) => !v);
            }}
            aria-label="Toggle Performance Stats"
            title="Performance Overlay"
            className={`inline-flex h-8 w-8 items-center justify-center rounded transition-colors ${
              perfPopover
                ? 'bg-[#F97316] text-white'
                : graphics?.miniHud
                ? 'bg-[#38BDF8]/20 text-[#7DD3FC]'
                : 'text-[#CBD5E1] hover:bg-white/10 hover:text-white'
            }`}
          >
            <Activity className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label="Toggle Fullscreen"
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            className={`inline-flex h-8 w-8 items-center justify-center rounded transition-colors ${
              isFullscreen ? 'bg-[#FBBF24]/20 text-[#FBBF24]' : 'text-[#CBD5E1] hover:bg-white/10 hover:text-white'
            }`}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          <span className="mx-0.5 h-5 w-px bg-white/15" />

          <button
            type="button"
            onClick={handleExit}
            className="inline-flex h-8 items-center gap-1.5 rounded border border-[#EF4444]/40 bg-[#EF4444]/15 px-2.5 text-[11px] font-tactical uppercase tracking-wider text-[#FCA5A5] hover:bg-[#EF4444]/25"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Exit</span>
          </button>

          {/* Audio Mixer Popover */}
          {audioPopover && (
            <div className="absolute right-0 top-11 z-40 w-64 rounded-lg border border-[#283247] bg-[#0E131F] p-4 shadow-2xl">
              <div className="mb-3 flex items-center justify-between">
                <span className="font-tactical text-xs uppercase tracking-wider text-white">
                  Audio Volume
                </span>
                <button
                  type="button"
                  onClick={() => onChangeAudio({ ...audio, muted: !audio.muted })}
                  className={`rounded px-2 py-0.5 text-[10px] font-tactical uppercase ${
                    audio.muted ? 'bg-[#EF4444]/20 text-[#FCA5A5]' : 'bg-[#283247] text-[#CBD5E1]'
                  }`}
                >
                  {audio.muted ? 'Muted' : 'Mute'}
                </button>
              </div>
              <div className="space-y-3 text-xs">
                {[
                  { key: 'master', label: 'Master' },
                  { key: 'bgm', label: 'Music' },
                  { key: 'sfx', label: 'Sound Effects' },
                ].map((ch) => (
                  <div key={ch.key}>
                    <div className="mb-1 flex justify-between text-[#94A3B8]">
                      <span>{ch.label}</span>
                      <span className="font-mono text-white">{Math.round(audio[ch.key] * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={audio[ch.key]}
                      onChange={(e) => onChangeAudio({ ...audio, [ch.key]: Number(e.target.value), muted: false })}
                      className="bt-slider w-full"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Pinned Translucent Mini Performance HUD */}
      {graphics?.miniHud && telemetry.started && !perfPopover && (
        <PerformanceMiniHud telemetry={telemetry} fpsHistory={fpsHistory} graphics={graphics} />
      )}

      {/* Interactive Performance & Graphics Popover */}
      {perfPopover && (
        <PerformancePopover
          telemetry={telemetry}
          fpsHistory={fpsHistory}
          pingHistory={pingHistory}
          graphics={graphics}
          onChangeGraphics={onChangeGraphics}
          onClose={() => setPerfPopover(false)}
        />
      )}

      {/* Full-Scale Aspect-Preserving Game Screen */}
      <canvas
        ref={canvasRef}
        width={960}
        height={544}
        className="h-full w-full bg-black object-contain"
      />

      {/* Clean Game Loading / Error Overlay */}
      {(!telemetry.started || bootState.error) && (
        <div className="pointer-events-auto fixed inset-0 z-20 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md border-l-4 border-[#F97316] bg-[#0E131F] p-5 sm:p-6 shadow-2xl">
            {bootState.error ? (
              <>
                <div className="flex items-center gap-2.5 text-[#F87171]">
                  <AlertTriangle className="h-5 w-5 shrink-0" />
                  <h2 className="font-display text-lg uppercase tracking-wide">
                    Unable to Start Match
                  </h2>
                </div>
                <p className="mt-2 border border-[#EF4444]/30 bg-[#07090F] p-3 font-mono text-xs text-[#FECACA] break-words">
                  {bootState.error}
                </p>
                <div className="mt-4 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={handleExit}
                    className="border border-[#283247] bg-[#07090F] px-4 py-2 font-tactical text-xs uppercase tracking-wider text-white hover:border-[#FBBF24]"
                  >
                    Return to Menu
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-tactical text-xs uppercase tracking-widest text-[#FBBF24]">
                    Budokai Tenkaichi 3
                  </span>
                  <span className="font-mono text-xs text-[#94A3B8]">
                    {Math.round((bootState.progress || 0) * 100)}%
                  </span>
                </div>
                <h2 className="mt-2 font-display text-xl uppercase tracking-wide text-white">
                  {bootState.phase}
                </h2>
                <div className="mt-4 h-2 w-full overflow-hidden bg-[#07090F]">
                  <div
                    className="h-full bg-gradient-to-r from-[#EA580C] to-[#FBBF24] transition-all duration-200"
                    style={{ width: `${Math.max(10, Math.round((bootState.progress || 0) * 100))}%` }}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Virtual Touch Controls Overlay */}
      <TouchControls visible={touchVisible && !modalOpen} onInputChange={handleTouchInput} />
    </div>
  );
}
