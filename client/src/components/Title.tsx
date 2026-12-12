/** The game's wordmark, used on the login screen and the lobby home. */
export function Title({ small = false }: { small?: boolean }) {
  return (
    <div className="select-none text-center">
      <div
        className={`text-stroke inline-block -rotate-3 font-display leading-none text-brand-yellow ${
          small ? 'text-[44px]' : 'text-[64px] sm:text-[88px]'
        }`}
        style={{ textShadow: small ? '4px 4px 0 #111' : '6px 6px 0 #111' }}
      >
        地产大亨
      </div>
      {!small && (
        <div className="mt-3 inline-block rotate-2 bg-ink px-3 py-1 font-latin text-lg tracking-wide text-white">RENTO FORTUNE</div>
      )}
    </div>
  );
}
