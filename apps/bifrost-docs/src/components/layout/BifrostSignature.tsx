export function BifrostSignature({ markSize = 42, product = "Docs" }: { markSize?: number; product?: string }) {
  return (
    <>
      <svg className="docs-shell__brand-mark" width={markSize} height={markSize} viewBox="0 0 42 42" role="img" aria-label="Bifrost">
        <defs>
          <linearGradient id="bifrost-mark-bridge" x1="7" y1="33" x2="34" y2="8" gradientUnits="userSpaceOnUse">
            <stop stopColor="#ff5a5a" /><stop offset=".2" stopColor="#ffb24d" /><stop offset=".4" stopColor="#ffe24d" />
            <stop offset=".58" stopColor="#3ad17a" /><stop offset=".76" stopColor="#2fd4d4" /><stop offset="1" stopColor="#4d6bff" />
          </linearGradient>
        </defs>
        <rect x="3" y="3" width="36" height="36" rx="5" fill="#15181b" />
        <path d="M3 39C12 34 23 22 39 3V39Z" fill="url(#bifrost-mark-bridge)" />
        <rect x="3.5" y="3.5" width="35" height="35" rx="4.5" fill="none" stroke="white" strokeOpacity=".28" />
      </svg>
      <span className="brand-signature__copy"><strong>Bifrost</strong><small>{product}</small></span>
    </>
  );
}
