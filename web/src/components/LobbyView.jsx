import React, { useState } from 'react';
import {
  ExternalLink,
  Eye,
  Gamepad2,
  Play,
  Radio,
  Settings2,
  ShieldAlert,
  Swords,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { sanitizeRoomCode } from '../lib/config.js';
import { DS2_BUTTONS, formatKeyCode, getKeysForBit } from '../lib/inputConfig.js';
import { GITHUB_URL } from './InfoPages.jsx';

export default function LobbyView({
  config,
  playerName,
  onChangePlayerName,
  touchMode,
  onCycleTouchMode,
  inputProfile,
  onOpenControls,
  onStartMode,
  cacheCount,
  onClearCache,
  onNavigate,
}) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [roomInput, setRoomInput] = useState('');
  const [netMode, setNetMode] = useState('tag'); // 'tag' | 'classic'

  const isolated = typeof window !== 'undefined' ? Boolean(window.crossOriginIsolated) : true;
  const cleanRoomCode = sanitizeRoomCode(roomInput);

  const openSettings = () => {
    setSettingsOpen(true);
  };

  const quickLegendBits = DS2_BUTTONS.filter((b) =>
    ['SQUARE', 'TRIANGLE', 'CIRCLE', 'CROSS', 'L1', 'R1', 'L2', 'START'].includes(b.id)
  );

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden flex flex-col bg-[#0B0D12]">
      {/* Subtle Tenkaichi Arena Atmospheric Backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <img
          src="/build/web/tbo/ui/db_arena.png"
          alt=""
          className="h-full w-full object-cover object-center opacity-30 saturate-90 scale-105"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 35%, rgba(11,13,18,0.62) 0%, rgba(11,13,18,0.88) 65%, rgba(11,13,18,0.97) 100%)',
          }}
        />
      </div>

      {/* Top Bar */}
      <header className="relative z-10 border-b border-[#262E3F] bg-[#0B0D12]/85 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#F59E0B]/50 bg-[#131722]">
              <svg viewBox="0 0 32 32" className="h-6 w-6" aria-hidden="true">
                <circle cx="16" cy="16" r="12" fill="none" stroke="#F59E0B" strokeWidth="2" />
                <path d="M16 4v5M16 23v5M4 16h5M23 16h5" stroke="#0EA5E9" strokeWidth="2" strokeLinecap="round" />
                <polygon points="16,10 21,16 16,22 11,16" fill="#F59E0B" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-lg sm:text-2xl tracking-wider uppercase text-[#F1F4F9] leading-none">
                  BT TagTeam Web
                </h1>
              </div>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Budokai Tenkaichi · Tag Team Edition
              </p>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Callsign Input */}
            <label className="flex items-center gap-1.5 rounded-lg border border-[#262E3F] bg-[#131722] px-2.5 py-1 text-xs focus-within:border-[#F59E0B]">
              <span className="font-tactical uppercase tracking-wider text-[10px] text-[#94A3B8]">Tag</span>
              <input
                type="text"
                maxLength={16}
                value={playerName}
                onChange={(e) => onChangePlayerName(e.target.value)}
                placeholder="Warrior"
                aria-label="Player Name"
                className="w-24 sm:w-28 bg-transparent font-medium text-[#F1F4F9] outline-none placeholder:text-[#64748B]"
              />
            </label>

            <button
              type="button"
              onClick={onOpenControls}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#262E3F] bg-[#131722] px-3 py-1.5 text-xs font-medium text-[#F1F4F9] transition-colors hover:border-[#F59E0B]/60 hover:bg-[#1A202E]"
            >
              <Gamepad2 className="h-4 w-4 text-[#F59E0B]" />
              <span>Controls</span>
            </button>

            <button
              type="button"
              onClick={openSettings}
              aria-label="Settings"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#262E3F] bg-[#131722] px-3 py-1.5 text-xs font-medium text-[#94A3B8] transition-colors hover:border-[#0EA5E9]/60 hover:text-[#F1F4F9]"
            >
              <Settings2 className="h-4 w-4" />
              <span className="hidden sm:inline">Settings</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-5 px-4 py-5 sm:px-6 sm:py-8">
        {!isolated && (
          <div className="flex items-center gap-2.5 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-xs sm:text-sm text-[#FECACA]">
            <ShieldAlert className="h-4 w-4 shrink-0 text-[#EF4444]" />
            <span>
              Your browser blocked required game features. Open this page in a standalone Chrome, Edge, or Firefox tab.
            </span>
          </div>
        )}

        {/* Primary Mode Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* SOLO / ARCADE CARD */}
          <section className="relative flex flex-col justify-between overflow-hidden rounded-xl border border-[#262E3F] bg-[#131722]/90 backdrop-blur-xs p-5 sm:p-7 lg:col-span-7">
            <div className="absolute inset-x-0 top-0 h-1 bg-[#F59E0B]" />

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-2.5 py-0.5 text-[11px] font-tactical uppercase tracking-widest text-[#F59E0B]">
                  <Swords className="h-3.5 w-3.5" />
                  Offline &amp; Local Play
                </span>
                <span className="text-xs text-[#94A3B8]">
                  Instant Browser Play
                </span>
              </div>

              <h2 className="mt-4 font-display text-2xl sm:text-4xl tracking-wide uppercase text-[#F1F4F9]">
                Play Solo
              </h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#94A3B8]">
                Jump straight into single-player battles, Arcade tournaments, CPU fights, or Training mode
                directly in your browser with automatic saves.
              </p>

              {/* Player-friendly Info Strip */}
              <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3">
                  <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">Modes</div>
                  <div className="mt-0.5 text-sm font-semibold text-[#F1F4F9]">Story · Arcade · Versus</div>
                </div>
                <div className="rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3">
                  <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">Controls</div>
                  <div className="mt-0.5 text-sm font-semibold text-[#F1F4F9]">Xbox · Pad · Keys</div>
                </div>
                <div className="col-span-2 sm:col-span-1 rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3">
                  <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">Format</div>
                  <div className="mt-0.5 text-sm font-semibold text-[#F1F4F9]">1v1 · Tag · 5v5</div>
                </div>
              </div>

              {/* Offline Highlights */}
              <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="rounded-lg border border-[#262E3F]/80 bg-[#0B0D12]/70 px-3.5 py-2.5">
                  <div className="text-[11px] font-tactical uppercase tracking-wider text-[#F59E0B]">
                    Classic &amp; Tag Battles
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                    Play traditional 1v1 / Team battles or multi-fighter Tag Team matches against CPU or local 2P.
                  </p>
                </div>
                <div className="rounded-lg border border-[#262E3F]/80 bg-[#0B0D12]/70 px-3.5 py-2.5">
                  <div className="text-[11px] font-tactical uppercase tracking-wider text-[#F59E0B]">
                    Saves &amp; Practice
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#94A3B8]">
                    Progress and unlocked characters are stored locally in your browser with instant Training mode.
                  </p>
                </div>
              </div>
            </div>

            {/* Action Button & Footer */}
            <div className="mt-6 space-y-3">
              <button
                type="button"
                disabled={!config.cdnBaseUrl || !isolated}
                onClick={() => onStartMode({ mode: 'solo' })}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-lg bg-[#F59E0B] px-5 py-3 font-tactical text-sm sm:text-base uppercase tracking-wider text-[#0B0D12] transition-colors hover:bg-[#FBBF24] active:bg-[#D97706] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Play className="h-4 w-4 fill-current" />
                Play Solo
              </button>
              <div className="border-t border-[#262E3F] pt-3 flex items-center justify-between text-[11px] text-[#64748B]">
                <span>No room code required</span>
                <span>{cacheCount > 0 ? `${cacheCount} cached assets ready` : 'Streaming assets on demand'}</span>
              </div>
            </div>
          </section>

          {/* TAG TEAM MULTIPLAYER CARD */}
          <section className="relative flex flex-col justify-between overflow-hidden rounded-xl border border-[#262E3F] bg-[#131722]/90 backdrop-blur-xs p-5 sm:p-6 lg:col-span-5">
            <div className="absolute inset-x-0 top-0 h-1 bg-[#0EA5E9]" />

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded border border-[#0EA5E9]/35 bg-[#0EA5E9]/10 px-2.5 py-0.5 text-[11px] font-tactical uppercase tracking-widest text-[#38BDF8]">
                  <Radio className="h-3.5 w-3.5" />
                  {netMode === 'tag' ? 'Online Tag Team' : 'Online Classic'}
                </span>
                <span className="text-[11px] text-[#64748B]">
                  {netMode === 'tag' ? '2–4 Players' : '2 Players + Watch'}
                </span>
              </div>

              <div>
                <h2 className="font-display text-2xl tracking-wide uppercase text-[#F1F4F9]">
                  Online Room
                </h2>
                <p className="mt-1 text-xs sm:text-sm text-[#94A3B8]">
                  Create a private room and share the code with friends, or enter a code to join or watch a match.
                </p>
              </div>

              {/* Online Mode Selector */}
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#262E3F] bg-[#0B0D12] p-1">
                  <button
                    type="button"
                    onClick={() => setNetMode('tag')}
                    className={`rounded-md px-3 py-2 text-left transition-colors ${
                      netMode === 'tag'
                        ? 'bg-[#0EA5E9]/20 text-[#38BDF8] border border-[#0EA5E9]/50'
                        : 'text-[#94A3B8] hover:text-[#F1F4F9] border border-transparent'
                    }`}
                  >
                    <div className="font-tactical text-xs uppercase tracking-wider">Tag Team</div>
                    <div className="text-[10px] opacity-80">2+ Players at Once</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNetMode('classic')}
                    className={`rounded-md px-3 py-2 text-left transition-colors ${
                      netMode === 'classic'
                        ? 'bg-[#F59E0B]/20 text-[#FBBF24] border border-[#F59E0B]/50'
                        : 'text-[#94A3B8] hover:text-[#F1F4F9] border border-transparent'
                    }`}
                  >
                    <div className="font-tactical text-xs uppercase tracking-wider">Classic Team</div>
                    <div className="text-[10px] opacity-80">1v1 · Bench up to 5</div>
                  </button>
                </div>

                <p className="rounded-md border border-[#262E3F] bg-[#0B0D12]/80 px-3 py-2 text-[11px] leading-relaxed text-[#94A3B8]">
                  {netMode === 'tag' ? (
                    <>
                      <span className="font-semibold text-[#38BDF8]">Tag Team</span> lets{' '}
                      <span className="font-semibold text-[#F1F4F9]">more than 2 players play at the same time</span>{' '}
                      (up to 4 simultaneous fighters in the arena).
                    </>
                  ) : (
                    <>
                      <span className="font-semibold text-[#FBBF24]">Classic Team Battle</span> is traditional 1v1 in the arena
                      with up to 5 characters per team switching in on KO (2 players; for{' '}
                      <span className="font-semibold text-[#F1F4F9]">more than 2 players at once</span>, use Tag Team).
                    </>
                  )}
                </p>
              </div>

              {/* Host Button */}
              <button
                type="button"
                disabled={!config.cdnBaseUrl || !isolated}
                onClick={() =>
                  onStartMode({
                    mode: 'host',
                    netMode,
                    battleType: 1,
                  })
                }
                className={`flex min-h-[46px] w-full items-center justify-between rounded-lg border px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  netMode === 'classic'
                    ? 'border-[#F59E0B]/50 bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20'
                    : 'border-[#0EA5E9]/50 bg-[#0EA5E9]/12 hover:bg-[#0EA5E9]/20'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Users className={`h-4 w-4 ${netMode === 'classic' ? 'text-[#FBBF24]' : 'text-[#38BDF8]'}`} />
                  <span className="font-tactical text-sm uppercase tracking-wider text-[#F1F4F9]">
                    {netMode === 'classic' ? 'Host Classic Room' : 'Host Tag Room'}
                  </span>
                </span>
                <span className={`text-[11px] font-mono ${netMode === 'classic' ? 'text-[#FBBF24]' : 'text-[#38BDF8]'}`}>
                  Create Code →
                </span>
              </button>

              {/* Divider */}
              <div className="flex items-center gap-3 text-[10px] font-tactical uppercase tracking-widest text-[#64748B]">
                <span className="h-px flex-1 bg-[#262E3F]" />
                <span>Or Enter Room Code</span>
                <span className="h-px flex-1 bg-[#262E3F]" />
              </div>

              {/* Join / Watch Form */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (cleanRoomCode.length === 6) {
                    onStartMode({ mode: 'join', netMode, roomCode: cleanRoomCode, watch: false });
                  }
                }}
                className="space-y-2.5"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={roomInput}
                  onChange={(e) => setRoomInput(sanitizeRoomCode(e.target.value))}
                  placeholder="6-DIGIT CODE"
                  maxLength={6}
                  aria-label="Room Code"
                  className="w-full rounded-lg border border-[#262E3F] bg-[#0B0D12] px-3.5 py-2.5 text-center font-mono text-base tracking-[0.28em] uppercase text-[#F1F4F9] outline-none placeholder:tracking-normal placeholder:text-xs placeholder:text-[#64748B] focus:border-[#0EA5E9]"
                />
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="submit"
                    disabled={!config.cdnBaseUrl || !isolated || cleanRoomCode.length !== 6}
                    className={`col-span-2 min-h-[44px] rounded-lg px-4 py-2 font-tactical text-sm uppercase tracking-wider text-[#0B0D12] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                      netMode === 'classic' ? 'bg-[#F59E0B] hover:bg-[#FBBF24]' : 'bg-[#0EA5E9] hover:bg-[#38BDF8]'
                    }`}
                  >
                    Join Match
                  </button>
                  <button
                    type="button"
                    disabled={!config.cdnBaseUrl || !isolated || cleanRoomCode.length !== 6}
                    onClick={() => onStartMode({ mode: 'join', netMode, roomCode: cleanRoomCode, watch: true })}
                    className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#262E3F] bg-[#0B0D12] px-3 py-2 font-tactical text-xs uppercase tracking-wider text-[#94A3B8] hover:border-[#0EA5E9]/50 hover:text-[#F1F4F9] disabled:cursor-not-allowed disabled:opacity-40"
                    title="Join as Spectator"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    Watch
                  </button>
                </div>
              </form>
            </div>

            <div className="mt-4 border-t border-[#262E3F] pt-3 flex items-center justify-between text-[11px] text-[#64748B]">
              <span>Invite friends with a code</span>
              <span>{netMode === 'tag' ? 'Co-op & 2–4P Versus' : '1v1 · Bench up to 5'}</span>
            </div>
          </section>
        </div>

        {/* Compact Keybind Strip */}
        <section className="rounded-xl border border-[#262E3F] bg-[#0E121B]/90 backdrop-blur-xs px-4 py-3 sm:px-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-tactical uppercase tracking-widest text-[#94A3B8]">
              Quick Controls (Player 1)
            </span>
            <button
              type="button"
              onClick={onOpenControls}
              className="text-xs font-medium text-[#F59E0B] hover:underline"
            >
              Remap Controls →
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            {quickLegendBits.map((btn) => {
              const keys = getKeysForBit(inputProfile.keyMap, btn.bit);
              return (
                <div
                  key={btn.id}
                  className="flex items-center justify-between gap-1.5 rounded-md border border-[#262E3F] bg-[#131722] px-2.5 py-1.5 text-xs"
                >
                  <span className="text-sm font-bold leading-none" style={{ color: btn.accent }}>
                    {btn.symbol}
                  </span>
                  <span className="font-mono text-[11px] text-[#F1F4F9] truncate">
                    {keys.length > 0 ? formatKeyCode(keys[0]) : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        </section>

        {/* System Requirements Strip */}
        <section className="rounded-xl border border-[#262E3F] bg-[#0E121B]/90 backdrop-blur-xs px-4 py-3 sm:px-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-tactical uppercase tracking-widest text-[#94A3B8]">
              System Requirements (Recommended)
            </span>
            <button
              type="button"
              onClick={() => onNavigate('/faq')}
              className="text-xs font-medium text-[#38BDF8] hover:underline"
            >
              Performance Tips →
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-md border border-[#262E3F] bg-[#131722] px-3 py-2">
              <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">Browser</div>
              <div className="mt-0.5 text-xs font-semibold text-[#F1F4F9]">Chrome, Edge, or Firefox</div>
              <div className="text-[11px] text-[#94A3B8]">Latest version with hardware acceleration</div>
            </div>
            <div className="rounded-md border border-[#262E3F] bg-[#131722] px-3 py-2">
              <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">Memory &amp; Storage</div>
              <div className="mt-0.5 text-xs font-semibold text-[#F1F4F9]">8 GB+ RAM (16 GB for 5v5)</div>
              <div className="text-[11px] text-[#94A3B8]">~1 GB free disk space for cached arenas</div>
            </div>
            <div className="rounded-md border border-[#262E3F] bg-[#131722] px-3 py-2">
              <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">CPU &amp; Graphics</div>
              <div className="mt-0.5 text-xs font-semibold text-[#F1F4F9]">4+ Core CPU · GTX 960/980+</div>
              <div className="text-[11px] text-[#94A3B8]">Or modern iGPU with Performance preset</div>
            </div>
            <div className="rounded-md border border-[#262E3F] bg-[#131722] px-3 py-2">
              <div className="text-[10px] font-tactical uppercase tracking-wider text-[#64748B]">Online Network</div>
              <div className="mt-0.5 text-xs font-semibold text-[#F1F4F9]">Stable Broadband</div>
              <div className="text-[11px] text-[#94A3B8]">Direct connection preferred (avoid VPNs)</div>
            </div>
          </div>
        </section>

      </main>

      {/* Clean Page Footer Linking Separate Pages */}
      <footer className="relative z-10 border-t border-[#262E3F]/80 bg-[#0B0D12]/85 backdrop-blur-xs">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-4 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('/faq')}
              className="font-medium text-[#94A3B8] transition-colors hover:text-[#F59E0B]"
            >
              FAQ
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/about')}
              className="font-medium text-[#94A3B8] transition-colors hover:text-[#F1F4F9]"
            >
              About This Project
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/privacy')}
              className="font-medium text-[#94A3B8] transition-colors hover:text-[#F1F4F9]"
            >
              Privacy
            </button>
          </div>

          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] transition-colors hover:text-[#F1F4F9]"
          >
            <span>GitHub</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </footer>

      {/* Player Settings Drawer Modal */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Preferences"
        >
          <div className="flex h-full w-full max-w-md flex-col justify-between border-l border-[#262E3F] bg-[#131722] p-5 sm:p-6 overflow-y-auto">
            <div className="space-y-5">
              <div className="flex items-center justify-between border-b border-[#262E3F] pb-4">
                <div>
                  <h2 className="font-display text-xl uppercase tracking-wide text-[#F1F4F9]">
                    Settings
                  </h2>
                  <p className="text-xs text-[#94A3B8]">
                    Player name, mobile controls &amp; storage
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close settings"
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#262E3F] bg-[#0B0D12] text-[#94A3B8] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-tactical uppercase tracking-wider text-[#94A3B8]">
                  Player Name
                </label>
                <input
                  type="text"
                  maxLength={16}
                  value={playerName}
                  onChange={(e) => onChangePlayerName(e.target.value)}
                  className="w-full rounded-lg border border-[#262E3F] bg-[#0B0D12] px-3 py-2 text-sm text-[#F1F4F9] outline-none focus:border-[#F59E0B]"
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3.5">
                <div>
                  <div className="text-sm font-medium text-[#F1F4F9]">On-Screen Touchpad</div>
                  <div className="text-xs text-[#94A3B8]">
                    Mode: <strong className="uppercase text-[#38BDF8]">{touchMode}</strong>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onCycleTouchMode}
                  className="rounded-md border border-[#262E3F] bg-[#131722] px-3 py-1.5 font-tactical text-xs uppercase tracking-wider text-[#F1F4F9] hover:border-[#0EA5E9]"
                >
                  Switch
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-[#262E3F] bg-[#0B0D12] p-3.5">
                <div>
                  <div className="text-sm font-medium text-[#F1F4F9]">Downloaded Game Files</div>
                  <div className="text-xs text-[#94A3B8]">
                    {cacheCount > 0 ? `${cacheCount} saved blocks on this device` : 'No downloaded files saved'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={cacheCount === 0}
                  onClick={onClearCache}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#262E3F] bg-[#131722] px-3 py-1.5 font-tactical text-xs uppercase tracking-wider text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] disabled:opacity-40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
