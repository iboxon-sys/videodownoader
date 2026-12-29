import type { ServerCapabilities } from '../types/media';

interface CapabilitiesSectionProps {
  capabilities: ServerCapabilities | null;
}

const PLATFORMS = [
  {
    name: 'Qurilmadan yuklangan fayllar',
    formats: 'MP4 · MOV · WebM · MKV · AVI · FLV · M4V · 3GP',
    mode: 'To‘g‘ridan-to‘g‘ri konvertatsiya',
  },
  {
    name: 'Ochiq media havolalari',
    formats: 'To‘g‘ridan-to‘g‘ri .mp4, .webm, .mov, .m4a manzillari',
    mode: 'Avtomatik yuklash va kodlash',
  },
  {
    name: 'YouTube · TikTok · Instagram',
    formats: 'Video, Shorts va Reels oblojkasi hamda ma’lumotlari bilan',
    mode: 'yt-dlp ulangan · Tayyor',
  },
  {
    name: 'Dailymotion · Vimeo · X · SoundCloud · VK',
    formats: 'Reddit, Twitch, Pinterest, Telegram va 1000+ saytlar',
    mode: 'yt-dlp ulangan · Tayyor',
  },
];

const FORMAT_SPECS = [
  { format: 'MP3 Audio', codec: 'libmp3lame', options: '128 / 192 / 256 / 320 kbps', details: '44.1 kHz · Stereo · ID3v2' },
  { format: 'MP4 Video', codec: 'H.264 + AAC', options: 'Asl / 1080p / 720p / 480p / 360p', details: 'yuv420p · Fast-start' },
  { format: 'Vaqt bo‘yicha kesish', codec: 'Aniq qirqish', options: 'MM:SS boshlanish va tugash', details: 'MP3 va MP4 uchun' },
];

export function CapabilitiesSection({ capabilities }: CapabilitiesSectionProps) {
  const socialReady = Boolean(capabilities?.ytDlp);

  return (
    <section
      id="imkoniyatlar"
      className="border-t border-[rgba(20,20,22,0.08)] bg-white py-16 sm:py-20"
    >
      <div className="mx-auto max-w-[1160px] px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          <div className="min-w-0 lg:col-span-5">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-[#141416]" style={{ textWrap: 'balance' }}>
              Qo‘llab-quvvatlanadigan manbalar va sifat darajalari
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-[#5A5D66]">
              Platforma yuklangan har qanday video va audio faylni hamda ochiq media havolalarini serverdagi FFmpeg orqali real vaqtda aylantiradi.
            </p>
            <div className="mt-7 overflow-hidden rounded-2xl border border-[rgba(20,20,22,0.08)] bg-[#ECECE8]">
              <img
                src="/src/assets/images/studio_video_editing_desk_1798527728519.jpg"
                alt="Video va audio montaj jihozlari joylashtirilgan yorug‘ ish stoli"
                referrerPolicy="no-referrer"
                className="aspect-[16/9] w-full object-cover"
              />
            </div>
          </div>

          <div className="min-w-0 lg:col-span-7">
            <div className="divide-y divide-[rgba(20,20,22,0.08)] border-t border-b border-[rgba(20,20,22,0.08)]">
              {PLATFORMS.map((item, idx) => (
                <div key={item.name} className="grid gap-1 py-4 sm:grid-cols-12 sm:items-baseline sm:gap-4">
                  <div className="sm:col-span-5">
                    <p className="text-sm font-semibold text-[#141416]">{item.name}</p>
                    <p className="mt-0.5 text-xs text-[#5A5D66]">{item.formats}</p>
                  </div>
                  <div className="sm:col-span-7 sm:text-right">
                    <span className="text-xs font-medium text-[#5A5D66]">
                      {idx >= 2 && socialReady ? 'Serverda faol' : item.mode}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-10">
              <h3 className="font-display text-lg font-semibold text-[#141416] mb-3">
                Texnik ko‘rsatkichlar
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[460px] text-left text-sm">
                  <thead>
                    <tr className="border-b border-[rgba(20,20,22,0.12)] text-xs font-medium text-[#5A5D66]">
                      <th className="py-2.5 pr-4">Format</th>
                      <th className="py-2.5 pr-4">Kodek</th>
                      <th className="py-2.5 pr-4">Tanlovlar</th>
                      <th className="py-2.5 text-right">Standart</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[rgba(20,20,22,0.07)]">
                    {FORMAT_SPECS.map((row) => (
                      <tr key={row.format}>
                        <td className="py-3 pr-4 font-medium text-[#141416] whitespace-nowrap">{row.format}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-[#5A5D66] whitespace-nowrap">{row.codec}</td>
                        <td className="py-3 pr-4 font-mono text-xs text-[#141416] tabular-nums">{row.options}</td>
                        <td className="py-3 text-right text-xs text-[#5A5D66] whitespace-nowrap">{row.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
