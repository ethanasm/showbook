/** What a person can choose about alerts, the same on the website and the phone. */

export const REMIND_BEFORE = [15, 60, 1440] as const;
export type RemindBefore = (typeof REMIND_BEFORE)[number];
export const REMIND_BEFORE_DEFAULT: RemindBefore = 60;

/** The most presale programs somebody can name, and how long a name can be. */
export const PRESALE_PROGRAMS = { max: 10, maxLength: 60 } as const;

const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Whether a presale may be for members of a program somebody named. It goes by
 * the names alone, so the screens say that the issuer checks who can buy.
 */
export function isOwnProgram(presale: string | null, programs: readonly string[]): boolean {
  if (!presale) return false;
  const words = ` ${plain(presale)} `;
  return programs.some((program) => plain(program).length > 1 && words.includes(` ${plain(program)} `));
}
