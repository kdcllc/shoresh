// What the person who runs Shoresh can see of an account. The welcome page and Settings both show
// this one text, so the two cannot differ.

export function OwnerView() {
  return (
    <p>
      The person who runs Shoresh can see your email address, when you joined, the last day you used Shoresh, when your last change synced, how many
      sign-ins are active, and how many learners, words, reviews and stories you have. The admin page does not show the words or stories themselves.
    </p>
  );
}
