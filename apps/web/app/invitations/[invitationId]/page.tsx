import Link from 'next/link';
import { buttonClass, Title } from '@/components/ui';
import { getSession } from '@/lib/api';
import { AcceptInvitation } from './accept';

export const metadata = { title: 'Invitation | HookFlow' };

export default async function InvitationPage({ params }: PageProps<'/invitations/[invitationId]'>) {
  const { invitationId } = await params;
  const session = await getSession();
  const next = encodeURIComponent(`/invitations/${invitationId}`);

  return (
    <main className="mx-auto grid max-w-sm gap-6 px-6 py-20">
      <Title>Join an organization</Title>
      {session ? (
        <AcceptInvitation invitationId={invitationId} email={session.user.email} />
      ) : (
        <>
          <p className="text-sm">Use the email address that received the invitation.</p>
          <div className="flex gap-3">
            <Link className={buttonClass.primary} href={`/sign-up?next=${next}`}>
              Create account
            </Link>
            <Link className={buttonClass.secondary} href={`/sign-in?next=${next}`}>
              Sign in
            </Link>
          </div>
        </>
      )}
    </main>
  );
}
