'use client';

export type ToriMood = 'idle' | 'thinking' | 'happy';

/**
 * Mascotte SVG originale "Tori" : petit esprit hibou-bouclier tressé
 * fidèle à l'identité Toron (Nocturnal Ink / Alabaster / Acid Volt).
 * Les couleurs et micro-animations vivent dans packages/ui/src/styles/assistant.css.
 */
export function ToriMascot({
  size = 36,
  mood = 'idle',
  className = '',
  animated = true,
}: {
  size?: number;
  mood?: ToriMood;
  className?: string;
  animated?: boolean;
}) {
  const classes = [
    'tori-mascot',
    `tori-mascot--${mood}`,
    animated ? 'tori-mascot--anim' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      fill="none"
      className={classes}
      aria-hidden="true"
    >
      <g className="tori-mascot-body-group">
        {/* Petites ailes latérales repliées */}
        <path
          className="tori-mascot-wing"
          d="M11.5 31.5 C7.5 34.5 7.5 43.5 13 47.5 C14.5 44 15 39 14.5 33.5 Z"
        />
        <path
          className="tori-mascot-wing"
          d="M52.5 31.5 C56.5 34.5 56.5 43.5 51 47.5 C49.5 44 49 39 49.5 33.5 Z"
        />

        {/* Silhouette principale : bouclier doux à aigrettes de hibou */}
        <path
          className="tori-mascot-shell"
          d="M17 11.5 L24.5 16.5 C27 15.6 29.4 15.2 32 15.2 C34.6 15.2 37 15.6 39.5 16.5 L47 11.5 C48.4 10.6 50.1 11.7 49.9 13.4 L48.8 22.8 C50.8 26.2 51.8 30.2 51.8 34.6 C51.8 46.8 43.6 54.6 33.3 57.6 C32.4 57.9 31.6 57.9 30.7 57.6 C20.4 54.6 12.2 46.8 12.2 34.6 C12.2 30.2 13.2 26.2 15.2 22.8 L14.1 13.4 C13.9 11.7 15.6 10.6 17 11.5 Z"
        />

        {/* Plume frontale tressée (rappel du toron) */}
        <path
          className="tori-mascot-crest"
          d="M28.5 16.2 L32 20.2 L35.5 16.2"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Masque facial arrondi */}
        <rect
          className="tori-mascot-face"
          x="17.2"
          y="21.5"
          width="29.6"
          height="19.6"
          rx="9.8"
        />

        {/* Motif de tresse géométrique sur le plastron */}
        <path
          className="tori-mascot-braid"
          d="M25 45.2 L29.2 49 L32 46.2 L34.8 49 L39 45.2"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          className="tori-mascot-braid-sub"
          d="M28.4 51.4 L32 54.1 L35.6 51.4"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Expression : yeux lumineux + sourcils */}
        {mood === 'happy' ? (
          <g className="tori-mascot-eyes">
            <path
              className="tori-mascot-eye-arc"
              d="M21.4 31.8 C22.5 28.4 26.9 28.4 28 31.8"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <path
              className="tori-mascot-eye-arc"
              d="M36 31.8 C37.1 28.4 41.5 28.4 42.6 31.8"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <circle className="tori-mascot-cheek" cx="21.2" cy="35.3" r="1.5" />
            <circle className="tori-mascot-cheek" cx="42.8" cy="35.3" r="1.5" />
          </g>
        ) : mood === 'thinking' ? (
          <g className="tori-mascot-eyes">
            {/* Sourcils curieux asymétriques */}
            <path
              className="tori-mascot-brow"
              d="M21.2 26.3 L27.8 25.3"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <path
              className="tori-mascot-brow"
              d="M36.2 24.4 L42.8 26.1"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            {/* Pupilles décalées vers le haut droit */}
            <circle className="tori-mascot-eye" cx="25.4" cy="30.6" r="3.4" />
            <circle className="tori-mascot-eye" cx="40.1" cy="30.2" r="3.4" />
            <circle className="tori-mascot-spark" cx="26.5" cy="29.3" r="1.15" />
            <circle className="tori-mascot-spark" cx="41.2" cy="28.9" r="1.15" />
          </g>
        ) : (
          <g className="tori-mascot-eyes tori-mascot-eyes--blink">
            <circle className="tori-mascot-eye" cx="24.8" cy="31.2" r="3.7" />
            <circle className="tori-mascot-eye" cx="39.2" cy="31.2" r="3.7" />
            <circle className="tori-mascot-spark" cx="26" cy="29.9" r="1.25" />
            <circle className="tori-mascot-spark" cx="40.4" cy="29.9" r="1.25" />
          </g>
        )}

        {/* Petit bec géométrique en losange */}
        <path
          className="tori-mascot-beak"
          d="M32 33.4 L34.2 35.8 L32 38.4 L29.8 35.8 Z"
        />
      </g>
    </svg>
  );
}
