/** Logotype : le « i » est une antenne qui émet. */
export function Wordmark({ large = false }: { large?: boolean }) {
  return (
    <span className={large ? 'wordmark wordmark-large' : 'wordmark'} aria-label="SinusIoT">
      <svg viewBox="0 0 24 24" aria-hidden="true" className="wordmark-mark">
        <path d="M12 21V11" />
        <circle cx="12" cy="9" r="1.6" />
        <path d="M8.2 5.6a5.4 5.4 0 0 0 0 6.8M15.8 5.6a5.4 5.4 0 0 1 0 6.8" />
        <path d="M5.4 3a9.2 9.2 0 0 0 0 12M18.6 3a9.2 9.2 0 0 1 0 12" />
      </svg>
      <span aria-hidden="true">
        Sinus<b>IoT</b>
      </span>
    </span>
  )
}
