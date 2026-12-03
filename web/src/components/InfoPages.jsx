import React, { useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ExternalLink,
  Gamepad2,
  HelpCircle,
  Info,
  Lock,
} from 'lucide-react';

export const GITHUB_URL = 'https://github.com/Redin00/BT-TagTeam-Web';

const FAQ_ITEMS = [
  {
    q: 'Do I need to install an emulator or upload game files?',
    a: 'No. Everything runs right inside your web browser — just choose Play Solo or join an Online Room and start playing.',
  },
  {
    q: 'How do I play online with friends?',
    a: 'Click Host Room to create a private room code, then share that code with friends so they can join with Join Match. You can also enter a room code and click Watch to join as a spectator.',
  },
  {
    q: 'What is Tag Team mode and how many players can play?',
    a: 'Tag Team lets multiple fighters team up in 2v2 and 3v3 battles where teammates can tag in or fight together depending on the selected battle mode. Up to 4 players can connect in an online room.',
  },
  {
    q: 'Which controllers and keyboards are supported?',
    a: 'PlayStation, Xbox, Nintendo, and generic USB or Bluetooth gamepads are detected automatically. You can also play with Keyboard (WASD + I J K L by default, or switch to the Arrows + ZXC preset) or on-screen touch controls on mobile.',
  },
  {
    q: 'How do I customize or reset my button controls?',
    a: 'Open Controls from the top bar (or inside a match from the top-right controller icon). Click any action button on the controller diagram or list and press a new key or gamepad button. Press Reset Defaults anytime to restore original bindings.',
  },
  {
    q: 'Are my progress, preferences, and custom keybinds saved?',
    a: 'Yes. Your in-game saves, player tag, volume levels, touchpad mode, and custom button mappings stay stored locally in your browser so your setup is preserved between visits.',
  },
  {
    q: 'Why does the very first match take a few seconds to load?',
    a: 'The first time you open a stage or character menu, the required game files download automatically in the background and stay saved on your device afterward so future sessions load much faster.',
  },
  {
    q: 'How do I adjust volume or enable full-screen gameplay?',
    a: 'During a match, use the compact bar in the top-right corner: click the speaker icon to balance Master, Music, and Sound Effects separately, or click the expand icon to switch to true full-screen display.',
  },
  {
    q: 'Does mobile play work in both portrait and landscape?',
    a: 'Yes. Rotating your device to landscape provides the widest game viewport with ergonomic left/right on-screen controls. You can also cycle touch controls between Auto, On, and Off from the top bar or Settings.',
  },
  {
    q: 'What are the recommended device requirements?',
    a: 'A modern desktop or laptop with a 4+ core CPU, at least 8 GB RAM (16 GB recommended for 5v5 Tag Team online battles), a dedicated GPU such as a GTX 960/980 or equivalent (or a modern integrated GPU with the Performance preset), ~1 GB of free browser storage for cached assets, and an up-to-date Chrome, Edge, or Firefox browser. Lighter devices or mobile phones may experience lower frame rates in 5v5 matches.',
  },
  {
    q: 'How can I improve FPS or fix lag during intense battles?',
    a: 'Open the Performance Overlay from the top-right bar during a match and switch the preset to Performance (or enable Light Battle Mode and Flat Fighters in the Advanced tab). For online play, avoid VPNs and keep only one game tab open so your device has enough memory and CPU headroom.',
  },
  {
    q: 'What should I do if the game fails to load or behaves unexpectedly?',
    a: 'Make sure you opened the page in a standard, up-to-date browser tab (Chrome, Edge, or Firefox) with a stable internet connection. If a file download was interrupted, open Settings, clear Downloaded Game Files, and reload the page.',
  },
];

export default function InfoPages({ route, onNavigate }) {
  const [openFaqIdx, setOpenFaqIdx] = useState(0);

  const navLinkClass = (target) =>
    `text-xs font-medium transition-colors ${
      route === target ? 'text-[#F59E0B]' : 'text-[#94A3B8] hover:text-[#F1F4F9]'
    }`;

  return (
    <div className="relative min-h-[100dvh] w-full overflow-x-hidden flex flex-col bg-[#0B0D12]">
      {/* Consistent Arena Atmospheric Backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <img
          src="/build/web/tbo/ui/db_arena.png"
          alt=""
          className="h-full w-full object-cover object-center opacity-25 saturate-90 scale-105"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 35%, rgba(11,13,18,0.68) 0%, rgba(11,13,18,0.92) 65%, rgba(11,13,18,0.98) 100%)',
          }}
        />
      </div>

      {/* Top Bar */}
      <header className="relative z-10 border-b border-[#262E3F] bg-[#0B0D12]/85 backdrop-blur-xs">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-3 text-left group"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#F59E0B]/50 bg-[#131722]">
              <Gamepad2 className="h-5 w-5 text-[#F59E0B]" />
            </div>
            <div>
              <div className="font-display text-base sm:text-xl tracking-wider uppercase text-[#F1F4F9] group-hover:text-[#F59E0B] transition-colors leading-none">
                BT TagTeam Web
              </div>
              <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                Budokai Tenkaichi · Tag Team Edition
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#262E3F] bg-[#131722] px-3.5 py-1.5 text-xs font-medium text-[#F1F4F9] transition-colors hover:border-[#F59E0B]/60 hover:text-[#F59E0B]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Game</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-4xl flex-1 flex-col justify-center px-4 py-8 sm:px-6 sm:py-12">
        {route === '/faq' && (
          <section className="rounded-xl border border-[#262E3F] bg-[#131722]/90 backdrop-blur-xs p-5 sm:p-8 shadow-xl">
            <div className="mb-6 flex items-center gap-2.5 border-b border-[#262E3F] pb-4">
              <HelpCircle className="h-5 w-5 text-[#F59E0B]" />
              <div>
                <h1 className="font-display text-2xl sm:text-3xl uppercase tracking-wide text-[#F1F4F9]">
                  Frequently Asked Questions
                </h1>
                <p className="mt-0.5 text-xs sm:text-sm text-[#94A3B8]">
                  Common questions about playing solo, hosting rooms, and controls
                </p>
              </div>
            </div>

            <div className="divide-y divide-[#262E3F] overflow-hidden rounded-lg border border-[#262E3F] bg-[#0B0D12]/80">
              {FAQ_ITEMS.map((item, idx) => {
                const isOpen = openFaqIdx === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      aria-expanded={isOpen}
                      onClick={() => setOpenFaqIdx(isOpen ? -1 : idx)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left text-xs sm:text-sm font-semibold text-[#F1F4F9] transition-colors hover:bg-[#131722]"
                    >
                      <span>{item.q}</span>
                      <ChevronDown
                        className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform duration-200 ${
                          isOpen ? 'rotate-180 text-[#F59E0B]' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <div className="border-t border-[#1E2638] bg-[#0E121B]/75 px-4 py-3.5 text-xs sm:text-sm leading-relaxed text-[#94A3B8]">
                        {item.a}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {route === '/about' && (
          <section className="rounded-xl border border-[#262E3F] bg-[#131722]/90 backdrop-blur-xs p-5 sm:p-8 shadow-xl space-y-5">
            <div className="flex items-center gap-2.5 border-b border-[#262E3F] pb-4">
              <Info className="h-5 w-5 text-[#0EA5E9]" />
              <div>
                <h1 className="font-display text-2xl sm:text-3xl uppercase tracking-wide text-[#F1F4F9]">
                  About This Project
                </h1>
                <p className="mt-0.5 text-xs sm:text-sm text-[#94A3B8]">
                  Open-source community preservation &amp; browser multiplayer edition
                </p>
              </div>
            </div>

            <div className="space-y-4 text-sm leading-relaxed text-[#CBD5E1]">
              <p>
                <strong className="text-[#F1F4F9]">BT TagTeam Web</strong> is an open-source fan project
                created to make{' '}
                <strong className="text-[#F1F4F9]">Dragon Ball Z: Budokai Tenkaichi — Tag Team</strong>{' '}
                accessible right in modern web browsers with zero complex setup.
              </p>
              <p>
                You can jump straight into single-player battles, customize keyboard or gamepad layouts,
                play with touch controls on mobile, or create private room codes to fight and spectate
                alongside friends.
              </p>
              <p className="text-xs text-[#94A3B8]">
                This is a non-commercial community project. Dragon Ball Z, Budokai Tenkaichi, and all
                associated characters and trademarks belong to their respective owners.
              </p>
            </div>

            <div className="pt-4 border-t border-[#262E3F] flex flex-wrap items-center justify-between gap-3">
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2.5 rounded-lg bg-[#F59E0B] px-4 py-2.5 font-tactical text-xs sm:text-sm uppercase tracking-wider text-[#0B0D12] transition-colors hover:bg-[#FBBF24]"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
                  <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12Z" />
                </svg>
                <span>View Source on GitHub</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <span className="text-xs font-mono text-[#64748B]">Redin00/BT-TagTeam-Web</span>
            </div>
          </section>
        )}

        {route === '/privacy' && (
          <section className="rounded-xl border border-[#262E3F] bg-[#131722]/90 backdrop-blur-xs p-5 sm:p-8 shadow-xl space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#262E3F] pb-4">
              <div className="flex items-center gap-2.5">
                <Lock className="h-5 w-5 text-[#10B981]" />
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl uppercase tracking-wide text-[#F1F4F9]">
                    Privacy Policy
                  </h1>
                  <p className="mt-0.5 text-xs sm:text-sm text-[#94A3B8]">
                    Notice Regarding Data Processing, Local Storage &amp; Online Sessions
                  </p>
                </div>
              </div>
              <span className="rounded border border-[#262E3F] bg-[#0B0D12] px-2.5 py-1 text-[11px] font-mono text-[#94A3B8]">
                Effective: December 2026
              </span>
            </div>

            <div className="space-y-4 text-xs sm:text-sm leading-relaxed text-[#CBD5E1]">
              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#F1F4F9]">
                  1. Scope &amp; General Principles
                </h2>
                <p className="text-[#94A3B8]">
                  This Privacy Policy governs access to and use of <strong className="text-[#F1F4F9]">BT TagTeam Web</strong>.
                  The application is designed on a data-minimization architecture: core gameplay executes client-side
                  within your web browser, and no user registration, personal profile, or payment information is requested
                  or required to use the service.
                </p>
              </article>

              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#10B981]">
                  2. Information We Do Not Collect
                </h2>
                <p className="text-[#94A3B8]">
                  We do not collect real names, email addresses, telephone numbers, precise geolocation, advertising
                  identifiers, or behavioral profiles. This service does not deploy third-party analytics scripts,
                  advertising networks, cross-site tracking pixels, or profiling cookies.
                </p>
              </article>

              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#F59E0B]">
                  3. Client-Side Browser Storage (Strictly Functional)
                </h2>
                <p className="text-[#94A3B8]">
                  To preserve user settings and avoid redundant file downloads, the application writes strictly functional
                  data locally to your browser&apos;s storage mechanisms (<code className="text-[#CBD5E1]">localStorage</code> and{' '}
                  <code className="text-[#CBD5E1]">IndexedDB</code>). This comprises solely:
                </p>
                <ul className="list-disc pl-5 space-y-1 text-[#94A3B8]">
                  <li>Your voluntarily entered in-game display tag (defaulting to a generic placeholder);</li>
                  <li>Audio mixer settings, on-screen touch mode, and custom keyboard/gamepad mappings;</li>
                  <li>Client-side game save states and locally cached game resource blocks.</li>
                </ul>
                <p className="text-[#94A3B8]">
                  This information remains exclusively on your local device and is not transmitted to our servers for
                  storage or profiling.
                </p>
              </article>

              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#0EA5E9]">
                  4. Online Multiplayer &amp; Transient Session Data
                </h2>
                <p className="text-[#94A3B8]">
                  When you elect to host, join, or spectate an online multiplayer room, your browser establishes a session
                  with the multiplayer signaling/relay service and peer participants. During active room participation,
                  only transient session data—specifically your chosen display tag, room code, latency metrics, and real-time
                  controller state inputs—is processed in volatile memory to synchronize gameplay. Room sessions are temporary
                  and are discarded once all participants disconnect.
                </p>
              </article>

              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#F1F4F9]">
                  5. Network Infrastructure &amp; Standard Server Logs
                </h2>
                <p className="text-[#94A3B8]">
                  As with any internet-delivered application, the web hosting server, edge content delivery network, and
                  multiplayer relay infrastructure automatically receive standard HTTP/WebSocket request metadata (such as
                  your public IP address, browser user-agent header, and request timestamps) strictly to deliver requested
                  application assets, enforce transport security, and prevent network abuse or denial-of-service events.
                </p>
              </article>

              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#F1F4F9]">
                  6. Data Retention, User Control &amp; Erasure
                </h2>
                <p className="text-[#94A3B8]">
                  Local preferences and cached game files remain on your device only until you remove them. You may delete
                  downloaded files directly at any time via <strong className="text-[#F1F4F9]">Settings → Downloaded Game Files (Clear)</strong>,
                  or erase all site storage and permissions through your browser&apos;s site data controls.
                </p>
              </article>

              <article className="rounded-lg border border-[#262E3F] bg-[#0B0D12]/80 p-4 sm:p-5 space-y-2">
                <h2 className="font-tactical text-xs uppercase tracking-wider text-[#F1F4F9]">
                  7. Children&apos;s Privacy, Changes &amp; Contact
                </h2>
                <p className="text-[#94A3B8]">
                  Because no personal accounts or identifying records are collected, we do not knowingly collect personal
                  data from minors. This notice may be updated alongside software releases. Questions or privacy inquiries
                  regarding this open-source project may be submitted via the issue tracker at{' '}
                  <a
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#0EA5E9] underline underline-offset-2 hover:text-[#38BDF8]"
                  >
                    github.com/Redin00/BT-TagTeam-Web
                  </a>.
                </p>
              </article>
            </div>
          </section>
        )}
      </main>

      {/* Shared Footer Navigation */}
      <footer className="relative z-10 border-t border-[#262E3F]/80 bg-[#0B0D12]/85 backdrop-blur-xs">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex flex-wrap items-center gap-4">
            <button type="button" onClick={() => onNavigate('/')} className={navLinkClass('/')}>
              Home
            </button>
            <button type="button" onClick={() => onNavigate('/faq')} className={navLinkClass('/faq')}>
              FAQ
            </button>
            <button type="button" onClick={() => onNavigate('/about')} className={navLinkClass('/about')}>
              About This Project
            </button>
            <button type="button" onClick={() => onNavigate('/privacy')} className={navLinkClass('/privacy')}>
              Privacy
            </button>
          </div>
          <a
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#F1F4F9]"
          >
            <span>GitHub</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </footer>
    </div>
  );
}
