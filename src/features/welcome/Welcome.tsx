// The welcome text of the signed-out screen: what Shoresh is, what it does, what the account is
// for and what is kept. The email field sits between the first and the second part so it is
// reachable on a phone without passing a wall of text.

import { Icon, type IconName } from '../../components/Icon';
import { OwnerView } from './OwnerView';
import { UsageRecording } from './UsageRecording';
import './welcome.css';

const POINTS: { icon: IconName; text: string }[] = [
  { icon: 'words', text: 'Your own word list.' },
  { icon: 'review', text: 'Review that brings words back at the right time.' },
  { icon: 'roots', text: 'Roots, so you see which words belong together.' },
  { icon: 'stories', text: 'Stories made from your words.' },
];

/** One sentence on what Shoresh is, above the email field. */
export function WelcomeIntro() {
  return (
    <p className="welcome-intro">
      Shoresh helps you learn Hebrew words and remember them.
    </p>
  );
}

/** The four points and the facts about the account, below the email field. */
export function WelcomeDetails() {
  return (
    <div className="welcome-details">
      <section aria-labelledby="welcome-does">
        <h2 id="welcome-does">What Shoresh does</h2>
        <ul className="welcome-points">
          {POINTS.map((point) => (
            <li key={point.text}>
              <Icon name={point.icon} size={20} />
              <span>{point.text}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="welcome-account">
        <h2 id="welcome-account">What the account is for</h2>
        <p>Your words, reviews and stories stay the same on your phone and your computer. You need an email address only: we email you a code, and there is no password.</p>
      </section>
      <section aria-labelledby="welcome-kept">
        <h2 id="welcome-kept">What we keep</h2>
        <p>
          We keep your email address, your learner names, your words, your reviews and your stories. We also keep the day you joined and the last day you used Shoresh. To limit sign-in attempts we also keep a scrambled
          form of your email address and of your network address. When you look a word up, only that word is sent to Pealim.
        </p>
        <p>
          You can delete your account in Settings. That removes your account, your learner names, words, reviews and stories from our
          server; the words on this device stay here.
        </p>
        <OwnerView />
        <UsageRecording />
      </section>
    </div>
  );
}
