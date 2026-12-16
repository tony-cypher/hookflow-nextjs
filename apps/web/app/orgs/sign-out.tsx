'use client';

import { buttonClass } from '@/components/ui';
import { authClient } from '@/lib/auth-client';

export function SignOutButton() {
  return (
    <button
      type="button"
      className={`${buttonClass.secondary} shrink-0`}
      onClick={() => {
        // A full page load clears everything the previous user had on screen.
        void authClient.signOut().then(() => window.location.assign('/sign-in'));
      }}
    >
      Sign out
    </button>
  );
}
