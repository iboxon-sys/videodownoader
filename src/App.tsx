import { useCallback, useEffect, useState } from 'react';
import { Snowflake } from 'lucide-react';
import { CapabilitiesSection } from './components/CapabilitiesSection';
import { ConverterStudio } from './components/ConverterStudio';
import { FaqSection } from './components/FaqSection';
import { Header } from './components/Header';
import { HistorySection } from './components/HistorySection';
import { Snowfall } from './components/Snowfall';
import type { HistoryEntry, ServerCapabilities, SourceMode } from './types/media';

const HISTORY_STORAGE_KEY = 'ovozformat_history_v1';
const SNOW_STORAGE_KEY = 'ovozformat_snow_v1';

function loadSavedHistory(): HistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function loadSnowPreference(): boolean {
  try {
    const raw = window.localStorage.getItem(SNOW_STORAGE_KEY);
    if (raw === null) return true;
    return raw === '1';
  } catch {
    return true;
  }
}

export default function App() {
  const [capabilities, setCapabilities] = useState<ServerCapabilities | null>(null);
  const [sourceMode, setSourceMode] = useState<SourceMode>('url');
  const [fileInputTrigger, setFileInputTrigger] = useState(0);
  const [history, setHistory] = useState<HistoryEntry[]>(loadSavedHistory);
  const [snowEnabled, setSnowEnabled] = useState<boolean>(loadSnowPreference);

  useEffect(() => {
    fetch('/api/capabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerCapabilities | null) => {
        if (data) setCapabilities(data);
      })
      .catch(() => {
        // Ignore offline capability probe
      });
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, 30)));
    } catch {
      // Ignore quota errors
    }
  }, [history]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SNOW_STORAGE_KEY, snowEnabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [snowEnabled]);

  const handleToggleSnow = useCallback(() => {
    setSnowEnabled((prev) => !prev);
  }, []);

  const handleJobCompleted = useCallback((entry: HistoryEntry) => {
    setHistory((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 30));
  }, []);

  const handleDeleteEntry = useCallback((id: string) => {
    setHistory((prev) => prev.filter((item) => item.id !== id));
    void fetch(`/api/jobs/${id}`, { method: 'DELETE' }).catch(() => {});
  }, []);

  const handleClearHistory = useCallback(() => {
    setHistory([]);
  }, []);

  const handleHeaderUploadClick = useCallback(() => {
    document.getElementById('konverter')?.scrollIntoView({ behavior: 'smooth' });
    setFileInputTrigger((n) => n + 1);
  }, []);

  const handleGoToConverter = useCallback(() => {
    document.getElementById('konverter')?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  return (
    <div className="relative min-h-screen text-[#132620] flex flex-col">
      <Snowfall enabled={snowEnabled} />
      <Header onUploadClick={handleHeaderUploadClick} />

      <main className="relative z-20 flex-1">
        <ConverterStudio
          capabilities={capabilities}
          sourceMode={sourceMode}
          onSourceModeChange={setSourceMode}
          fileInputTrigger={fileInputTrigger}
          onJobCompleted={handleJobCompleted}
          snowEnabled={snowEnabled}
          onToggleSnow={handleToggleSnow}
        />

        <CapabilitiesSection capabilities={capabilities} />

        <HistorySection
          entries={history}
          onDeleteEntry={handleDeleteEntry}
          onClearAll={handleClearHistory}
          onGoToConverter={handleGoToConverter}
        />

        <FaqSection />
      </main>

      <footer className="relative z-20 border-t border-[#C4932E]/35 bg-[#132620] py-10 text-[#D7E1DD]">
        <div className="mx-auto flex max-w-[1160px] flex-col gap-5 px-4 text-xs sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <Snowflake className="h-3.5 w-3.5 shrink-0 text-[#E6C66E]" aria-hidden="true" />
            <span className="font-display text-sm font-semibold text-white">OvozFormat</span>
            <span aria-hidden="true" className="text-[#8CA39A]">·</span>
            <span className="text-[#E6C66E]">Yangi 2027-yil muborak!</span>
            <span aria-hidden="true" className="text-[#8CA39A]">·</span>
            <span className="text-[#B5C6BF]">Fayllar 30 daqiqadan so‘ng avtomatik o‘chiriladi</span>
          </div>
          <nav aria-label="Pastki menyu" className="flex flex-wrap items-center gap-5 text-[#D7E1DD]">
            <a href="#konverter" className="hover:text-white transition-colors whitespace-nowrap">Konverter</a>
            <a href="#imkoniyatlar" className="hover:text-white transition-colors whitespace-nowrap">Imkoniyatlar</a>
            <a href="#tarix" className="hover:text-white transition-colors whitespace-nowrap">Tarix</a>
            <a href="#savollar" className="hover:text-white transition-colors whitespace-nowrap">Savollar</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
