"use client";

import { GOOGLE_MAPS_LOGO, type PhotoCredit as Credit } from "@showbook/shared";

const external = { target: "_blank", rel: "noopener noreferrer" } as const;

/** Who took the photo above. What each source asks for is in `PhotoCredit`. */
export function PhotoCredit({ credit }: { credit: Credit }) {
  if (credit.source === "google") {
    return (
      <figcaption className="photo-credit" data-testid="photo-credit">
        {credit.author && (
          <span>
            Photo:{" "}
            {credit.authorUrl ? (
              <a href={credit.authorUrl} {...external}>
                {credit.author}
              </a>
            ) : (
              credit.author
            )}
          </span>
        )}
        <a
          href={credit.sourceUrl}
          {...external}
          className="photo-credit__maps"
          aria-label="Google Maps"
          translate="no"
        >
          <svg
            width={GOOGLE_MAPS_LOGO.width}
            height={GOOGLE_MAPS_LOGO.height}
            viewBox={`0 0 ${GOOGLE_MAPS_LOGO.width} ${GOOGLE_MAPS_LOGO.height}`}
            aria-hidden="true"
          >
            {GOOGLE_MAPS_LOGO.paths.map((d) => (
              <path key={d} d={d} />
            ))}
          </svg>
        </a>
      </figcaption>
    );
  }
  return (
    <figcaption className="photo-credit" data-testid="photo-credit">
      <span>
        {/* The licenses ask to say that a photo was changed. */}
        Photo: {credit.author && <>{credit.author} (cropped), </>}
        {credit.license && (
          <>
            {credit.licenseUrl ? (
              <a href={credit.licenseUrl} {...external} className="photo-credit__license">
                {credit.license}
              </a>
            ) : (
              credit.license
            )}
            {", "}
          </>
        )}
        <a href={credit.sourceUrl} {...external}>
          Wikimedia Commons
        </a>
      </span>
    </figcaption>
  );
}
