import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

const FAQ_ITEMS = [
  {
    q: 'Qaysi video formatlarini MP3 yoki MP4 ga aylantirish mumkin?',
    a: 'Qurilmangizdan yuklangan MP4, MOV, WebM, MKV, AVI, FLV, WMV, M4V, 3GP fayllari va to‘g‘ridan-to‘g‘ri media havolalari qo‘llab-quvvatlanadi.',
  },
  {
    q: 'YouTube, TikTok yoki Instagram havolalari qanday ishlaydi?',
    a: 'Havolani joylashtirishingiz bilan server yt-dlp, oEmbed va OpenGraph orqali video oblojkasi, nomi, muallifi hamda davomiyligini darhol chiqarib beradi. Ochiq platformalar to‘g‘ridan-to‘g‘ri yuklanib MP3/MP4 ga o‘giriladi; kirish yoki bot-tekshiruv talab qiluvchi sahifalar uchun esa serverda YTDLP_COOKIES_FILE sozlamasi orqali cookies ulash yoki faylni qurilmadan yuklash mumkin.',
  },
  {
    q: 'Yuklangan fayllar serverda qancha vaqt saqlanadi?',
    a: 'Maxfiylik va disk xotirasini tejash maqsadida barcha vaqtinchalik manba va tayyor fayllar serverda 30 daqiqa saqlanadi, so‘ng avtomatik o‘chiriladi.',
  },
  {
    q: 'Videoning faqat ma’lum bir qismini MP3 qilib kesib olish mumkinmi?',
    a: 'Ha. Konverterdagi «Kesish» tugmasini bosib, boshlanish va tugash vaqtini MM:SS formatida kiriting — FFmpeg faqat belgilangan bo‘lakni eksport qiladi.',
  },
  {
    q: 'Maksimal fayl hajmi qancha?',
    a: 'Bir martalik yuklash va havoladan olish uchun 150 MB gacha bo‘lgan fayllar qo‘llab-quvvatlanadi.',
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="savollar" className="border-t border-[rgba(20,20,22,0.08)] bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-[1160px] px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-4">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-[-0.02em] text-[#141416]">
              Ko‘p so‘raladigan savollar
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[#5A5D66]">
              Formatlar, xavfsizlik, maxfiylik va havolalarni aylantirish bo‘yicha asosiy ma’lumotlar.
            </p>
          </div>

          <div className="min-w-0 lg:col-span-8 divide-y divide-[rgba(20,20,22,0.08)] border-t border-b border-[rgba(20,20,22,0.08)]">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openIndex === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenIndex(isOpen ? null : idx)}
                    className="flex w-full items-center justify-between gap-4 py-4 text-left text-[15px] font-medium text-[#141416] hover:text-[#D9381E] transition-colors cursor-pointer"
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-[#787B85] transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <p className="pb-4 text-sm leading-relaxed text-[#5A5D66] max-w-[68ch]">
                      {item.a}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
