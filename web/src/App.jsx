import React, { useCallback, useEffect, useState } from 'react';
import LobbyView from './components/LobbyView.jsx';
import InfoPages from './components/InfoPages.jsx';
import GameStage from './components/GameStage.jsx';
import ControllerModal from './components/ControllerModal.jsx';
import {
  fetchEnvDefaults,
  loadAudioSettings,
  loadGraphicsSettings,
  loadStoredSettings,
  loadTouchPreference,
  saveAudioSettings,
  saveGraphicsSettings,
  saveStoredSettings,
  saveTouchPreference,
} from './lib/config.js';
import { loadInputProfile, saveInputProfile } from './lib/inputConfig.js';

async function getIdbChunkCount() {
  if (typeof indexedDB === 'undefined') return 0;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('BT3AssetCache', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const stores = ['chunks', 'files'].filter((s) => db.objectStoreNames.contains(s));
          if (stores.length === 0) {
            db.close();
            resolve(0);
            return;
          }
          const tx = db.transaction(stores, 'readonly');
          let total = 0;
          let pending = stores.length;
          for (const name of stores) {
            const cReq = tx.objectStore(name).count();
            cReq.onsuccess = () => {
              total += cReq.result || 0;
              if (--pending === 0) {
                db.close();
                resolve(total);
              }
            };
            cReq.onerror = () => {
              if (--pending === 0) {
                db.close();
                resolve(total);
              }
            };
          }
        } catch {
          db.close();
          resolve(0);
        }
      };
      req.onerror = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}

async function clearIdbDatabase() {
  if (typeof indexedDB === 'undefined') return;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('BT3AssetCache', 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
        if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const stores = ['chunks', 'meta', 'files'].filter((s) => db.objectStoreNames.contains(s));
          if (stores.length === 0) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction(stores, 'readwrite');
          for (const s of stores) tx.objectStore(s).clear();
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

function normalizeRoute(pathname) {
  if (pathname === '/faq' || pathname === '/about' || pathname === '/privacy') {
    return pathname;
  }
  return '/';
}

export default function App() {
  const [route, setRoute] = useState(() =>
    typeof window !== 'undefined' ? normalizeRoute(window.location.pathname) : '/'
  );
  const [config, setConfig] = useState({
    cdnBaseUrl: '',
    netServiceUrl: 'http://localhost:8787',
  });
  const [stored, setStored] = useState(() => loadStoredSettings());
  const [inputProfile, setInputProfile] = useState(() => loadInputProfile());
  const [audio, setAudio] = useState(() => loadAudioSettings());
  const [graphics, setGraphics] = useState(() => loadGraphicsSettings());
  const [touchMode, setTouchMode] = useState(() => loadTouchPreference());
  const [controlsOpen, setControlsOpen] = useState(false);
  const [controlsListening, setControlsListening] = useState(false);
  const [launchRequest, setLaunchRequest] = useState(null);
  const [cacheCount, setCacheCount] = useState(0);

  useEffect(() => {
    let active = true;
    (async () => {
      const [defaults, count] = await Promise.all([fetchEnvDefaults(), getIdbChunkCount()]);
      if (!active) return;
      setConfig(defaults);
      setCacheCount(count);
    })();
    return () => {
      active = false;
    };
  }, []);

  const playerName = stored.playerName ?? 'Warrior';

  const handleChangePlayerName = useCallback((name) => {
    setStored((prev) => {
      const next = { ...prev, playerName: name };
      saveStoredSettings(next);
      return next;
    });
  }, []);

  const handleChangeInputProfile = useCallback((nextProfile) => {
    setInputProfile(nextProfile);
    saveInputProfile(nextProfile);
  }, []);

  const handleChangeAudio = useCallback((nextAudio) => {
    setAudio(nextAudio);
    saveAudioSettings(nextAudio);
  }, []);

  const handleChangeGraphics = useCallback((nextGraphics) => {
    setGraphics(nextGraphics);
    saveGraphicsSettings(nextGraphics);
  }, []);

  const handleCycleTouchMode = useCallback(() => {
    setTouchMode((prev) => {
      const order = ['auto', 'on', 'off'];
      const next = order[(order.indexOf(prev) + 1) % order.length];
      saveTouchPreference(next);
      return next;
    });
  }, []);

  const handleClearCache = useCallback(async () => {
    await clearIdbDatabase();
    setCacheCount(0);
  }, []);

  const handleExitLobby = useCallback(() => {
    window.location.reload();
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(normalizeRoute(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath) => {
    const target = normalizeRoute(nextPath);
    if (window.location.pathname !== target) {
      window.history.pushState({}, '', target);
    }
    setRoute(target);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <div className="min-h-[100dvh] w-full bg-[#07090F]">
      {launchRequest ? (
        <GameStage
          launchRequest={launchRequest}
          config={config}
          playerName={playerName}
          inputProfile={inputProfile}
          audio={audio}
          onChangeAudio={handleChangeAudio}
          graphics={graphics}
          onChangeGraphics={handleChangeGraphics}
          touchMode={touchMode}
          onCycleTouchMode={handleCycleTouchMode}
          modalOpen={controlsOpen || controlsListening}
          onOpenControls={() => setControlsOpen(true)}
          onExitLobby={handleExitLobby}
        />
      ) : route !== '/' ? (
        <InfoPages route={route} onNavigate={navigate} />
      ) : (
        <LobbyView
          config={config}
          playerName={playerName}
          onChangePlayerName={handleChangePlayerName}
          touchMode={touchMode}
          onCycleTouchMode={handleCycleTouchMode}
          inputProfile={inputProfile}
          onOpenControls={() => setControlsOpen(true)}
          onStartMode={(req) => setLaunchRequest(req)}
          cacheCount={cacheCount}
          onClearCache={handleClearCache}
          onNavigate={navigate}
        />
      )}

      <ControllerModal
        open={controlsOpen}
        onClose={() => setControlsOpen(false)}
        profile={inputProfile}
        onChangeProfile={handleChangeInputProfile}
        onListeningChange={setControlsListening}
      />
    </div>
  );
}
