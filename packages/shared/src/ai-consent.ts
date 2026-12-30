/**
 * The question asked before anything a person types, uploads or saves goes
 * to the AI service. Website and app show the same words. Gmail import and
 * email forwarding ask their own question.
 */
export const AI_CONSENT = {
  title: 'OK to use AI for this?',
  intro:
    'Showbook uses Groq, an outside AI service, to read and write some things for you. If you say yes, we send it:',
  items: [
    'Shows you describe in chat, with a few you added recently',
    'Posters, playbills and PDF tickets you upload',
    'Shows you save, to write a short confirmation',
    'Your name, seats, upcoming shows and new shows for you, to write the start of your daily email',
  ],
  langfuse:
    'Langfuse, a service that records AI requests, also keeps the text so we can fix mistakes. It’s deleted within 30 days, and from Langfuse’s backups within 30 more. It doesn’t get your photos or PDF tickets.',
  accept: 'Yes, use AI',
  decline: 'Not now',
  saveFailed: 'Couldn’t save your answer. Check your connection and try again.',
} as const;

/** What saying no costs, and where to change it. The app calls Settings "Me". */
export function aiConsentFooter(settingsName: 'Settings' | 'Me'): string {
  return `You can add shows by hand without it. Change your answer any time in ${settingsName}.`;
}

export const AI_SETTING = {
  label: 'AI help',
  detail: 'Reads shows you type or upload, writes short messages',
} as const;

/**
 * What an app too old to ask shows, so it says where to answer instead.
 * Under 160 characters: the app cuts longer messages.
 */
export const AI_CONSENT_REQUIRED_MESSAGE =
  'Showbook asks before it sends this to AI. Update the app, or turn on AI help in Settings on the website.';
