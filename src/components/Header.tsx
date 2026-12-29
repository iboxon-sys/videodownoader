import { FestiveGarland } from './FestiveGarland';

interface HeaderProps {
  onUploadClick: () => void;
}

export function Header({ onUploadClick }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[rgba(19,38,32,0.09)] bg-[#F8F7F4]/92 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1160px] items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
        <a
          href="#konverter"
          className="font-display text-xl font-bold tracking-tight text-[#132620] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8282B]"
        >
          OvozFormat
        </a>

        <nav aria-label="Asosiy menyu" className="hidden md:flex items-center gap-7 text-sm font-medium text-[#4E5E58]">
          <a
            href="#konverter"
            className="hover:text-[#132620] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8282B]"
          >
            Konverter
          </a>
          <a
            href="#imkoniyatlar"
            className="hover:text-[#132620] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8282B]"
          >
            Imkoniyatlar
          </a>
          <a
            href="#tarix"
            className="hover:text-[#132620] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8282B]"
          >
            Tarix
          </a>
          <a
            href="#savollar"
            className="hover:text-[#132620] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#C8282B]"
          >
            Savollar
          </a>
        </nav>

        <button
          type="button"
          onClick={onUploadClick}
          className="inline-flex h-10 items-center justify-center rounded-lg bg-[#132620] px-4 text-sm font-medium text-white hover:bg-[#1B4D3E] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C8282B]"
        >
          Fayl yuklash
        </button>
      </div>
      <FestiveGarland />
    </header>
  );
}
