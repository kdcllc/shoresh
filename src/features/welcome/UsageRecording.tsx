// What the app says about Microsoft Clarity. The welcome page and Settings both show this one
// text, so the two cannot differ.

export const PRIVACY_STATEMENT_URL = 'https://privacy.microsoft.com/privacystatement';

export function UsageRecording() {
  return (
    <>
      <p>
        Shoresh uses Microsoft Clarity to see how it is used. Clarity records the pages that are opened, taps, pointer movement and scrolling,
        and details of your browser and device. All text on the screen is hidden. Clarity sends this to Microsoft, and it can set cookies.
      </p>
      <p>
        The addresses of pages and of tapped links are not hidden. They can contain a Hebrew root.{' '}
        <a href={PRIVACY_STATEMENT_URL} target="_blank" rel="noopener noreferrer">
          Microsoft privacy statement (opens in a new tab)
        </a>
      </p>
    </>
  );
}
