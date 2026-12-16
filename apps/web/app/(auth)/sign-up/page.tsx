import { nextPath } from '@/lib/next-path';
import { SignUpForm } from './form';

export const metadata = { title: 'Create account | HookFlow' };

export default async function SignUpPage({ searchParams }: PageProps<'/sign-up'>) {
  return <SignUpForm next={nextPath((await searchParams).next)} />;
}
