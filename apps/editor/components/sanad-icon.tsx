/** The Sanad icon, drawn in the Planify dot-grid style: an arch (a support, "sanad") of cyan dots with a halftone of small dots inside. No text. Follows the theme colours. */
export function SanadIcon({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" fill="none" height={size} viewBox="0 0 24 24" width={size}>
      <circle cx="7.75" cy="3.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="12" cy="3.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="16.25" cy="3.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="3.5" cy="7.75" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="7.75" cy="7.75" fill="currentColor" opacity="0.55" r="1.1" />
      <circle cx="12" cy="7.75" fill="currentColor" opacity="0.55" r="1.1" />
      <circle cx="16.25" cy="7.75" fill="currentColor" opacity="0.55" r="1.1" />
      <circle cx="20.5" cy="7.75" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="3.5" cy="12" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="7.75" cy="12" fill="currentColor" opacity="0.55" r="0.9" />
      <circle cx="12" cy="12" fill="currentColor" opacity="0.55" r="0.9" />
      <circle cx="16.25" cy="12" fill="currentColor" opacity="0.55" r="0.9" />
      <circle cx="20.5" cy="12" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="3.5" cy="16.25" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="7.75" cy="16.25" fill="currentColor" opacity="0.55" r="0.7" />
      <circle cx="12" cy="16.25" fill="currentColor" opacity="0.55" r="0.7" />
      <circle cx="16.25" cy="16.25" fill="currentColor" opacity="0.55" r="0.7" />
      <circle cx="20.5" cy="16.25" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="3.5" cy="20.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="7.75" cy="20.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="12" cy="20.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="16.25" cy="20.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
      <circle cx="20.5" cy="20.5" fill="var(--sanad-ink, #29a9e1)" r="1.75" />
    </svg>
  )
}
