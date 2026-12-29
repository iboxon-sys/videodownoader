import { useState } from 'react';
import { Download, Search, Trash2 } from 'lucide-react';
import type { HistoryEntry, OutputFormat } from '../types/media';
import { filterHistory, formatBytes, formatDuration, formatRelativeDateUz } from '../utils/media';

interface HistorySectionProps {
  entries: HistoryEntry[];
  onDeleteEntry: (id: string) => void;
  onClearAll: () => void;
  onGoToConverter: () => void;
}

export function HistorySection({
  entries,
  onDeleteEntry,
  onClearAll,
  onGoToConverter,
}: HistorySectionProps) {
  const [formatFilter, setFormatFilter] = useState<'all' | OutputFormat>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filtered = filterHistory(entries, formatFilter, searchQuery);

  return (
    <section id="tarix" className="mx-auto max-w-[1160px] px-4 py-16 sm:px-6 sm:py-20 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-[#141416]">
            Oxirgi konvertatsiyalar
          </h2>
          <p className="mt-1.5 text-sm text-[#5A5D66]">
            Brauzeringizda saqlangan fayllar tarixi ({entries.length})
          </p>
        </div>

        {entries.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="inline-flex items-center gap-1 rounded-lg bg-[#ECECE8] p-1">
              {(['all', 'mp3', 'mp4'] as const).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFormatFilter(key)}
                  className={`h-8 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    formatFilter === key
                      ? 'bg-white text-[#141416] shadow-[0_1px_2px_rgba(0,0,0,0.06)]'
                      : 'text-[#5A5D66] hover:text-[#141416]'
                  }`}
                >
                  {key === 'all' ? 'Hammasi' : key.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#787B85]" aria-hidden="true" />
              <label htmlFor="history-search" className="sr-only">
                Tarixdan qidirish
              </label>
              <input
                id="history-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Nomi bo‘yicha qidirish"
                className="h-10 w-52 rounded-lg border border-[rgba(20,20,22,0.14)] bg-white pl-8 pr-3 text-xs text-[#141416] placeholder:text-[#787B85] focus:border-[#D9381E] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={onClearAll}
              className="h-10 px-2 text-xs font-medium text-[#5A5D66] hover:text-[#B91C1C] transition-colors whitespace-nowrap cursor-pointer"
            >
              Tarixni tozalash
            </button>
          </div>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="rounded-2xl border border-[rgba(20,20,22,0.09)] bg-white px-6 py-12 text-center">
          <p className="text-sm font-medium text-[#141416]">
            Hozircha aylantirilgan fayllar yo‘q
          </p>
          <p className="mt-1 text-xs text-[#5A5D66]">
            Birinchi video yoki sinov klipini MP3 yoki MP4 formatiga aylantirganingizda, u shu yerda ko‘rinadi.
          </p>
          <button
            type="button"
            onClick={onGoToConverter}
            className="mt-5 inline-flex h-10 items-center justify-center rounded-lg bg-[#141416] px-4 text-sm font-medium text-white hover:bg-[#2A2A2F] transition-colors cursor-pointer"
          >
            Konverterga qaytish
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[rgba(20,20,22,0.09)] bg-white px-6 py-10 text-center">
          <p className="text-sm text-[#5A5D66]">
            Qidiruv yoki filtr bo‘yicha mos natija topilmadi.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[rgba(20,20,22,0.09)] bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-[rgba(20,20,22,0.09)] text-xs font-medium text-[#5A5D66]">
                <th className="py-3 pl-5 pr-4">Fayl nomi</th>
                <th className="py-3 pr-4">Format va sifat</th>
                <th className="py-3 pr-4">Davomiylik</th>
                <th className="py-3 pr-4">Hajm</th>
                <th className="py-3 pr-4">Vaqt</th>
                <th className="py-3 pl-4 pr-5 text-right">Amallar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[rgba(20,20,22,0.07)]">
              {filtered.map((entry) => (
                <tr key={entry.id} className="hover:bg-[#F7F7F5]/60 transition-colors">
                  <td className="py-3.5 pl-5 pr-4">
                    <p className="font-medium text-[#141416] truncate max-w-[240px]">
                      {entry.sourceTitle}
                    </p>
                    <p className="text-xs text-[#5A5D66]">{entry.sourcePlatform}</p>
                  </td>
                  <td className="py-3.5 pr-4 text-xs text-[#141416] whitespace-nowrap">
                    <span className="font-mono font-medium">{entry.format.toUpperCase()}</span>
                    {' · '}
                    <span className="text-[#5A5D66]">{entry.qualityLabel}</span>
                  </td>
                  <td className="py-3.5 pr-4 font-mono text-xs text-[#5A5D66] tabular-nums whitespace-nowrap">
                    {formatDuration(entry.durationSec)}
                  </td>
                  <td className="py-3.5 pr-4 font-mono text-xs text-[#5A5D66] tabular-nums whitespace-nowrap">
                    {formatBytes(entry.fileSizeBytes)}
                  </td>
                  <td className="py-3.5 pr-4 text-xs text-[#5A5D66] whitespace-nowrap">
                    {formatRelativeDateUz(entry.createdAt)}
                  </td>
                  <td className="py-3.5 pl-4 pr-5">
                    <div className="flex items-center justify-end gap-2">
                      <a
                        href={entry.downloadUrl}
                        download={entry.downloadName}
                        aria-label={`"${entry.sourceTitle}" faylini yuklab olish`}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[rgba(20,20,22,0.14)] bg-white px-2.5 text-xs font-medium text-[#141416] hover:bg-[#F0F0EC] transition-colors whitespace-nowrap"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                        Yuklash
                      </a>
                      <button
                        type="button"
                        onClick={() => onDeleteEntry(entry.id)}
                        aria-label={`"${entry.sourceTitle}" yozuvini o‘chirish`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#787B85] hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
